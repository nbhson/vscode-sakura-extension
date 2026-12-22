import { app, BrowserWindow, ipcMain, screen } from "electron";
import path from "node:path";
import { exec } from "node:child_process";
import { OVERLAY_BAND_HEIGHT, STATUS_BAR_HEIGHT, type AnyMsg } from "@codepet/shared";
import { startCompanionServer, type CompanionServerHandle } from "./ws-server";
import { createOverlayWindow } from "./overlay-window";

let server: CompanionServerHandle | null = null;
let win: BrowserWindow | null = null;
/** Pet lives "inside" VS Code: band follows VS Code focus (ADR-0001 hybrid). */
let vsCodeFocused = true; // assume focused until the extension says otherwise
let followFocus = true; // codePet.followVsCodeFocus — false = pet visible on all apps
let hideTimer: NodeJS.Timeout | undefined;

function loadRenderer(window: BrowserWindow) {
  if (typeof MAIN_WINDOW_VITE_DEV_SERVER_URL === "string" && MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    void window.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    void window.loadFile(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`));
  }
}

/** Send band geometry to the renderer; focus state comes from extension events. */
function notifyGeometry() {
  if (!win || win.isDestroyed()) return;
  const [w] = win.getSize();
  win.webContents.send("cp:geometry", { width: w });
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

/** Re-anchor the band so its bottom edge sits `offset` px above the work area. */
function repositionBand(offset: number) {
  if (!win || win.isDestroyed()) return;
  const safe = Math.max(0, Math.min(200, Math.round(offset)));
  const { workArea } = screen.getPrimaryDisplay();
  const [w] = win.getSize();
  win.setBounds({
    x: Math.round(workArea.x),
    y: Math.round(workArea.y + workArea.height - OVERLAY_BAND_HEIGHT - safe),
    width: w,
    height: OVERLAY_BAND_HEIGHT,
  });
  win.webContents.send("cp:geometry", { width: w, bottomOffset: safe });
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

app.whenReady().then(async () => {
  win = createOverlayWindow(path.join(__dirname, "preload.js"));
  loadRenderer(win);
  win.on("resized", notifyGeometry);
  win.once("show", notifyGeometry);

  server = await startCompanionServer({
    homeDir: app.getPath("home"),
    version: app.getVersion(),
  });
  console.log(`codepet companion: ws://127.0.0.1:${server.port}`);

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
      if (typeof m.payload.bottomOffset === "number") repositionBand(m.payload.bottomOffset);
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
  void server?.close();
  server = null;
});
