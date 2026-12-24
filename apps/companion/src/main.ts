import { app, BrowserWindow, ipcMain, screen } from "electron";
import path from "node:path";
import { exec } from "node:child_process";
import { STATUS_BAR_HEIGHT, msg, type AiSettings, type AnyMsg } from "@codepet/shared";
import { startCompanionServer, type CompanionServerHandle } from "./ws-server";
import { createOverlayWindow } from "./overlay-window";
import { AiAgent } from "./ai/agent";
import { HealthCoach } from "./health/coach";

// Single-instance guard: the extension auto-spawns the companion, so a manual
// launch must not render a duplicate pet (2 overlays = 2 Sakuras on screen).
// Electron's lock is keyed on userData (%APPDATA%\CodePet Companion) — identical
// for every launch of this exe regardless of who spawns it. losers must NOT run
// any startup code below (app.quit() alone doesn't cancel whenReady in time).
const gotTheLock = app.requestSingleInstanceLock();

let server: CompanionServerHandle | null = null;
let win: BrowserWindow | null = null;
let agent: AiAgent | null = null;
let coach: HealthCoach | null = null;
/** AI settings cuối cùng nhận được — HealthCoach mượn provider để sinh thoại. */
let aiSettings: AiSettings | null = null;
/** Pet lives "inside" VS Code: overlay follows VS Code focus (ADR-0001 hybrid). */
let vsCodeFocused = true; // assume focused until the extension says otherwise
let followFocus = true; // codePet.followVsCodeFocus — false = pet visible on all apps
let hideTimer: NodeJS.Timeout | undefined;
/** px từ đáy screen lên "sàn" pet đứng (vscode status bar + fine-tune). */
let floorOffset = STATUS_BAR_HEIGHT;
/** Rect DIP của cửa sổ VS Code (extension gửi) — basis chọn display khi multi-monitor. */
let lastVscodeBounds: { x: number; y: number; width: number; height: number } | null = null;
let lastStatusBarTopY: number | null = null;
/** Tên nhân vật (command.settings.name) — dùng cho AI persona. */
let characterName = "Sakura";
/** Orphan guard (xem startOrphanGuard) — không unref, clear ở before-quit. */
let orphanTimer: NodeJS.Timeout | null = null;

/**
 * Orphan guard — bug thật 2026-12-24: user tắt VS Code nhưng pet vẫn đứng trên
 * màn hình. Companion được spawn `detached` (sống qua reload window), đường báo
 * tử duy nhất là frame `companion.quit` lúc extension dispose — nếu extension
 * host bị kill đột ngột (tắt nhanh/crash) frame đó rớt ⇒ companion mồ côi sống mãi.
 *
 * Lưới an toàn: bản packaged LUÔN do extension spawn (manual launch bị chặn bởi
 * single-instance lock hoặc là chủ đích demo ⇒ có CODEPET_STANDALONE=1 để tắt
 * guard). Nếu ORPHAN_GRACE_MS liên tục không có client xác thực nào ⇒ tự thoát.
 * grace 120s ≫ nhịp reconnect của extension (retry ≤15s) nên reload window hay
 * mất kết nối thoáng qua không kích hoạt.
 */
const ORPHAN_GRACE_MS = 120_000;
const ORPHAN_CHECK_MS = 30_000;
function startOrphanGuard(): void {
  if (!app.isPackaged || process.env.CODEPET_STANDALONE === "1") return;
  const serverStartedAt = Date.now();
  orphanTimer = setInterval(() => {
    // max(startedAt, lastAuthedAt): companion spawn lên mà extension CHƯA BAO GIỜ
    // kết nối được (extension host chết giữa chừng) cũng là mồ côi → thoát luôn.
    const last = Math.max(serverStartedAt, server?.lastAuthedAt() ?? 0);
    if (Date.now() - last > ORPHAN_GRACE_MS) {
      console.log(
        `codepet companion: ${Math.round((Date.now() - last) / 1000)}s without extension client — orphan guard, quitting`,
      );
      app.quit();
    }
  }, ORPHAN_CHECK_MS);
}

/** workArea của display CHỨA VS Code (không phải màn hình chính) — sàn phải tính từ đây. */
function overlayWorkArea(): Electron.Rectangle {
  const d = lastVscodeBounds
    ? screen.getDisplayMatching(lastVscodeBounds)
    : screen.getPrimaryDisplay();
  return d.workArea;
}

/** Multi-monitor: dời overlay sang đúng display VS Code đang nằm (no-op nếu đã đúng). */
function syncOverlayToVscodeDisplay(): void {
  if (!win || win.isDestroyed() || !lastVscodeBounds) return;
  const wa = overlayWorkArea();
  const b = win.getBounds();
  const same =
    Math.abs(b.x - wa.x) < 2 &&
    Math.abs(b.y - wa.y) < 2 &&
    Math.abs(b.width - wa.width) < 2 &&
    Math.abs(b.height - wa.height) < 2;
  if (same) return;
  win.setBounds({
    x: Math.round(wa.x),
    y: Math.round(wa.y),
    width: Math.round(wa.width),
    height: Math.round(wa.height),
  });
  notifyGeometry();
}

/**
 * Cursor tracking cho tính năng "đu con trỏ chuột":
 * poll vị trí con trỏ toàn cục (screen.getCursorScreenPoint — DIP), quy về toạ độ
 * canvas overlay, đánh dấu `inside` nếu nằm trong rect VS Code, tính idleMs.
 * Nhịp gửi: 500ms bình thường, 100ms khi renderer báo đang đu (hang-mode) để
 * phát hiện chuột di chuyển → thả rơi gần như tức thì.
 */
function startCursorTracking(getWin: () => BrowserWindow | null) {
  let hangMode = false;
  let lastPt = screen.getCursorScreenPoint();
  let lastMoveTs = Date.now();
  let tick = 0;
  ipcMain.on("cp:hang-mode", (_e, on: boolean) => {
    hangMode = !!on;
  });
  setInterval(() => {
    const win = getWin();
    if (!win || win.isDestroyed() || !win.isVisible()) return;
    const p = screen.getCursorScreenPoint();
    if (Math.abs(p.x - lastPt.x) > 2 || Math.abs(p.y - lastPt.y) > 2) {
      lastPt = p;
      lastMoveTs = Date.now();
    }
    tick++;
    if (!hangMode && tick % 5 !== 0) return; // slow: 500ms
    const wb = win.getBounds();
    const vb = lastVscodeBounds;
    const inside = vb
      ? p.x >= vb.x && p.x <= vb.x + vb.width && p.y >= vb.y && p.y <= vb.y + vb.height
      : true; // chưa biết bounds (mới boot) → cứ cho là trong
    win.webContents.send("cp:cursor", {
      x: p.x - wb.x,
      y: p.y - wb.y,
      inside,
      idleMs: Date.now() - lastMoveTs,
    });
  }, 100);
}

function loadRenderer(window: BrowserWindow) {
  if (typeof MAIN_WINDOW_VITE_DEV_SERVER_URL === "string" && MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    void window.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    void window.loadFile(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`));
  }
}

/** Send viewport geometry to the renderer; focus state comes from extension events. */
function notifyGeometry() {
  if (!win || win.isDestroyed()) return;
  const [width, height] = win.getSize();
  win.webContents.send("cp:geometry", { width, height, bottomOffset: floorOffset });
}

/**
 * VS Code unfocused → hide band after a grace period so quick Alt+Tab
 * doesn't make the pet flicker. Cancelled if user is interacting with overlay.
 */
function scheduleHideWhenIdle() {
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    if (followFocus && !vsCodeFocused && win && !win.isDestroyed() && !win.isFocused()) win.hide();
  }, 1_500);
}

/** Overlay luôn full-screen; bottomOffset chỉ nâng "sàn" của pet trong canvas.
 *  Cho phép tới ~2000px vì sàn neo theo cửa sổ VS Code (window có thể nổi giữa màn hình). */
function applyFloorOffset(offset: number) {
  floorOffset = Math.max(0, Math.min(2000, Math.round(offset)));
  notifyGeometry();
}

/**
 * "Click band → VS Code front" (DESIGN.md §3). macOS: AppleScript, fallback `open -a`.
 * Windows: no-op until M7 window tracking.
 */
function activateVsCode() {
  if (process.platform !== "darwin") return;
  exec(
    `osascript -e 'tell application "System Events" to set frontmost of (first process whose name is "Code") to true'`,
    (e) => {
      if (e) exec(`open -a "Visual Studio Code"`);
    },
  );
}

if (!gotTheLock) {
  app.quit();
} else {
  // Second launch attempt → wake the existing overlay instead of duplicating it.
  app.on("second-instance", () => {
    if (win && !win.isDestroyed()) win.showInactive();
  });

  app.whenReady().then(async () => {
    // Dev host (Electron chạy thẳng từ forge start) không có LSUIElement trong
    // Info.plist → ẩn Dock runtime để giống bản packaged: không icon trên Dock.
    if (process.platform === "darwin") app.dock?.hide();
    win = createOverlayWindow(path.join(__dirname, "preload.js"));
    loadRenderer(win);
    win.on("resized", notifyGeometry);
    win.once("show", notifyGeometry);
    startCursorTracking(() => win);

    server = await startCompanionServer({
      homeDir: app.getPath("home"),
      version: app.getVersion(),
    });
    console.log(`codepet companion: ws://127.0.0.1:${server.port}`);
    startOrphanGuard();

    // AI brain (M9): thoại động sinh từ LLM + MCP read-only. KHÔNG thay speech
    // pool của engine — câu AI đi qua command.speech, engine nối vào queue (max 3).
    agent = new AiAgent({
      say: (text, ms_) =>
        win?.webContents.send("cp:msg", msg("command.speech", "companion", { text, ms: ms_ })),
      status: (state, note) => server?.broadcast(msg("ai.status", "companion", { state, note })),
      log: (line) => {
        console.log(`[ai] ${line}`);
        server?.broadcast(msg("companion.log", "companion", { level: "info", msg: line }));
      },
      characterName: () => characterName,
    });

    // Health coach (M10): nhắc uống nước / đứng lên / vươn vai / nghỉ mắt.
    // Mượn provider của AI brain để sinh thoại biến hoá; thiếu provider hoặc
    // LLM lỗi thì tự rơi về pool tĩnh tiếng Việt (không bao giờ im lặng).
    coach = new HealthCoach({
      say: (text, ms_) =>
        win?.webContents.send("cp:msg", msg("command.speech", "companion", { text, ms: ms_ })),
      log: (line) => {
        console.log(`[health] ${line}`);
        server?.broadcast(msg("companion.log", "companion", { level: "info", msg: line }));
      },
      characterName: () => characterName,
      llmConfig: () =>
        aiSettings && aiSettings.baseURL && aiSettings.model && aiSettings.apiKey
          ? {
              baseURL: aiSettings.baseURL,
              model: aiSettings.model,
              apiKey: aiSettings.apiKey,
            }
          : null,
    });

    server.onMessage((m: AnyMsg) => {
      win?.webContents.send("cp:msg", m);
      if (m.type === "companion.quit") app.quit();
      if (m.type === "command.visibility") {
        if (m.payload.visible) {
          win?.showInactive();
          notifyGeometry();
        } else win?.hide();
      }
      if (m.type === "command.settings") {
        if (m.payload.ai !== undefined) aiSettings = m.payload.ai;
        agent?.configure(m.payload.ai);
        coach?.configure(m.payload.health);
        if (typeof m.payload.name === "string" && m.payload.name) characterName = m.payload.name;
        if (
          m.payload.vscodeBounds &&
          typeof m.payload.vscodeBounds.width === "number" &&
          typeof m.payload.vscodeBounds.height === "number"
        ) {
          lastVscodeBounds = m.payload.vscodeBounds;
          syncOverlayToVscodeDisplay();
          if (lastStatusBarTopY !== null) {
            //Display đổi → đáy sàn đổi, tính lại offset theo workArea mới.
            const wa = overlayWorkArea();
            applyFloorOffset(wa.y + wa.height - lastStatusBarTopY);
          }
        }
        if (typeof m.payload.statusBarTopY === "number") {
          // Sàn = mép trên status bar VS Code, quy về offset từ đáy overlay window
          // của display chứa VS Code (multi-monitor).
          lastStatusBarTopY = m.payload.statusBarTopY;
          const wa = overlayWorkArea();
          applyFloorOffset(wa.y + wa.height - m.payload.statusBarTopY);
        } else if (typeof m.payload.bottomOffset === "number") {
          applyFloorOffset(m.payload.bottomOffset);
        }
        if (typeof m.payload.followFocus === "boolean") {
          followFocus = m.payload.followFocus;
          if (followFocus && !vsCodeFocused) scheduleHideWhenIdle();
          if (!followFocus && win && !win.isVisible()) {
            win.showInactive();
            notifyGeometry();
          }
        }
      }
      if (m.type === "focus.changed") {
        vsCodeFocused = m.payload.focused;
        if (vsCodeFocused) {
          if (hideTimer) clearTimeout(hideTimer);
          if (win && !win.isVisible()) {
            win.showInactive();
            notifyGeometry();
          }
        } else {
          scheduleHideWhenIdle();
        }
      }
      // AI brain (M9): user hỏi trực tiếp (codePet.ai.ask) + buffer mọi event vào digest.
      if (m.type === "ai.ask") void agent?.ask(m.payload.text);
      agent?.onEvent(m);
      // Health coach (M10): theo dõi mạch ngồi / hoạt động để nhắc đúng lúc.
      coach?.onEvent(m);
    });

    // Overlay itself focused (user grabbing the pet) counts as "still in VS Code context".
    win.on("blur", () => {
      if (!vsCodeFocused) scheduleHideWhenIdle();
    });

    // Renderer → extension (interaction events), forwarded over WS.
    ipcMain.on("cp:interaction", (_e, m: AnyMsg) => server?.broadcast(m));

    // Pointer hover handoff: renderer asks main to enable/disable click-through.
    ipcMain.on("cp:interactive", (e, interactive: boolean) => {
      const bw = BrowserWindow.fromWebContents(e.sender);
      if (!bw) return;
      if (interactive) bw.setIgnoreMouseEvents(false);
      else bw.setIgnoreMouseEvents(true, { forward: true });
    });

    ipcMain.on("cp:poke-vscode", () => {
      win?.webContents.send("cp:poke");
      activateVsCode();
    });
  });

  app.on("window-all-closed", () => app.quit());

  app.on("before-quit", () => {
    if (orphanTimer) clearInterval(orphanTimer);
    orphanTimer = null;
    void agent?.dispose();
    agent = null;
    coach?.dispose();
    coach = null;
    void server?.close();
    server = null;
  });
}
