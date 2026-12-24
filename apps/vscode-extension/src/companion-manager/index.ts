import * as vscode from "vscode";
import { exec, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import {
  msg,
  parseMsg,
  portFilePath,
  type AiSettings,
  type AnyMsg,
  type CharacterStateId,
  type EventType,
  type HealthSettings,
  type McpServerCfg,
  type PayloadMap,
  type PortFile,
} from "@codepet/shared";
import { startVscodeBoundsWatcher } from "./win-bounds";

type Log = (m: string) => void;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Extension host là Electron → env có ELECTRON_RUN_AS_NODE=1; nếu con kế thừa,
 * binary Electron chạy như Node thường và crash ngay (root cause "did not come up").
 * VSCODE_* cũng vô nghĩa với app ngoài → strip luôn.
 */
function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  for (const k of Object.keys(env)) if (k.startsWith("VSCODE_")) delete env[k];
  return env;
}

/**
 * Lifecycle of the Electron Companion from inside VS Code (ARCHITECTURE.md §3.1):
 * read ~/.codepet/port.json → connect → hello handshake → heartbeat;
 * if absent, spawn (dev: pnpm workspace / prod: installed app), poll, retry ≤3.
 */
export class CompanionManager {
  private ws: WebSocket | null = null;
  private portFile: PortFile | null = null;
  private retries = 0;
  private disposed = false;
  private lastState: CharacterStateId = "idle";
  private lastAiStatus: { state: "thinking" | "idle" | "error"; note?: string } | null = null;
  private listeners = new Set<() => void>();
  private pingTimer: NodeJS.Timeout | undefined;
  private floorTimer: NodeJS.Timeout | undefined;
  private lastFloorY = Number.NaN;
  private lastBoundsKey = "";
  private spawning = false;
  private killBoundsWatcher: (() => void) | null = null;

  constructor(
    private ctx: vscode.ExtensionContext,
    private log: Log,
  ) {}

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }
  get state(): CharacterStateId {
    return this.lastState;
  }
  /** Trạng thái AI brain (M9) từ companion — cho status bar 🧠. */
  get aiStatus(): { state: "thinking" | "idle" | "error"; note?: string } | null {
    return this.lastAiStatus;
  }

  onStatus(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  async ensureRunning(): Promise<boolean> {
    this.portFile = this.readPortFile();
    if (this.portFile && (await this.tryConnect())) return true;
    this.spawnCompanion();
    for (let i = 0; i < 30; i++) {
      await sleep(500);
      const pf = this.readPortFile();
      if (pf) {
        this.portFile = pf;
        if (await this.tryConnect()) return true;
      }
    }
    this.log("Companion did not come up within 15s.");
    this.scheduleReconnect(); // retry nền — cold-start chậm vẫn cứu được
    return false;
  }

  send<T extends EventType>(type: T, payload: PayloadMap[T]): boolean {
    if (!this.connected) {
      this.log(`not connected — dropped ${type}`);
      return false;
    }
    this.ws!.send(JSON.stringify(msg(type, "extension", payload)));
    return true;
  }

  dispose(): void {
    this.disposed = true;
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.floorTimer) clearInterval(this.floorTimer);
    if (this.killBoundsWatcher) this.killBoundsWatcher();
    this.killBoundsWatcher = null;
    if (this.connected) this.send("companion.quit", { reason: "extension deactivated" });
    this.ws?.close();
    this.ws = null;
  }

  // ---------- internals ----------

  private readPortFile(): PortFile | null {
    try {
      const p = portFilePath(os.homedir());
      if (!existsSync(p)) return null;
      return JSON.parse(readFileSync(p, "utf8")) as PortFile;
    } catch {
      return null;
    }
  }

  private spawnCompanion(): void {
    if (this.connected || this.spawning) return;
    this.spawning = true;
    const done = () => (this.spawning = false);

    const override = vscode.workspace.getConfiguration("codePet").get<string>("companion.path", "");
    if (this.ctx.extensionMode === vscode.ExtensionMode.Development) {
      const repoRoot = path.resolve(this.ctx.extensionPath, "..", "..");
      this.log(`spawn (dev): pnpm -F @codepet/companion start — cwd ${repoRoot}`);
      spawn("pnpm", ["-F", "@codepet/companion", "start"], {
        cwd: repoRoot,
        detached: true,
        stdio: "ignore",
        env: cleanEnv(),
      })
        .on("error", (e) => {
          this.log(`spawn failed: ${e.message}`);
          done();
        })
        .unref();
      return;
    }

    const candidates = override
      ? [override]
      : process.platform === "darwin"
        ? ["/Applications/CodePet Companion.app/Contents/MacOS/CodePet Companion"]
        : [
            path.join(
              process.env.LOCALAPPDATA ?? "",
              "Programs",
              "CodePet Companion",
              "CodePet Companion.exe",
            ),
          ];
    const bin = candidates.find((c) => c && existsSync(c));
    if (!bin) {
      this.log(`Companion not installed. Tried: ${candidates.join(", ")}`);
      void vscode.window
        .showWarningMessage(
          "CodePet: chưa tìm thấy app Companion. Hãy cài CodePet Companion hoặc đặt `codePet.companion.path`.",
          "Mở settings",
        )
        .then((s) => {
          if (s === "Mở settings")
            void vscode.commands.executeCommand(
              "workbench.action.openSettings",
              "codePet.companion.path",
            );
        });
      done();
      return;
    }
    spawn(bin, [], { detached: true, stdio: "ignore", env: cleanEnv() })
      .on("error", (e) => this.log(`spawn failed: ${e.message}`))
      .on("spawn", () => this.log("companion spawned ✓"))
      .unref();
    done();
  }

  private tryConnect(): Promise<boolean> {
    return new Promise((resolve) => {
      const pf = this.portFile;
      if (!pf) return resolve(false);
      const ws = new WebSocket(`ws://127.0.0.1:${pf.port}`);
      let settled = false;
      const fail = () => {
        if (settled) return;
        settled = true;
        ws.terminate();
        resolve(false);
      };
      const timer = setTimeout(fail, 3_000);

      ws.on("open", () => {
        ws.send(
          JSON.stringify(
            msg("hello", "extension", {
              token: pf.token,
              extVersion: this.ctx.extension?.packageJSON.version ?? "0.1.0",
              vscodeVersion: vscode.version,
              platform: process.platform,
            }),
          ),
        );
      });
      ws.on("message", (d) => {
        const parsed = parseMsg(String(d));
        if (!parsed.ok) return;
        const m = parsed.msg;
        if (m.type === "hello.ack") {
          settled = true;
          clearTimeout(timer);
          this.onConnected(ws);
          resolve(true);
          return;
        }
        if (m.type === "error") {
          this.log(`companion refused: ${JSON.stringify(m.payload)}`);
          fail();
          return;
        }
        this.handle(m);
      });
      ws.on("error", (e) => {
        this.log(`ws error: ${e.message}`);
        fail();
      });
      ws.on("close", () => {
        if (this.ws === ws) {
          this.ws = null;
          this.scheduleReconnect();
        }
      });
    });
  }

  private onConnected(ws: WebSocket): void {
    this.ws = ws;
    this.retries = 0;
    this.log(`connected to companion :${this.portFile?.port}`);
    this.pushSettings();
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => this.send("ping", {} as never), 5_000);
    this.startFloorTracking();
    this.startBoundsWatcher();
    this.listeners.forEach((l) => l());
  }

  /**
   * win32 multi-monitor: companion không tự biết VS Code đang ở màn hình nào →
   * watcher PowerShell báo rect cửa sổ Code (DIP) mỗi lần đổi, gửi qua
   * command.settings.vscodeBounds để overlay nhảy theo đúng display.
   * (macOS đã có luồng pushFloor riêng.)
   */
  private startBoundsWatcher(): void {
    if (process.platform !== "win32" || this.killBoundsWatcher) return;
    this.killBoundsWatcher = startVscodeBoundsWatcher(
      (b) => {
        if (this.connected) this.send("command.settings", { vscodeBounds: b });
      },
      (m) => this.log(`win-bounds: ${m}`),
    );
  }

  /**
   * Neo sàn theo VỊ TRÍ THẬT của cửa sổ VS Code (không assume window chạm đáy
   * màn hình): poll bounds qua AppleScript mỗi 1s, suy ra mép trên status bar.
   */
  private startFloorTracking(): void {
    if (process.platform !== "darwin") return;
    if (this.floorTimer) clearInterval(this.floorTimer);
    this.floorTimer = setInterval(() => void this.pushFloor(), 1_000);
    void this.pushFloor();
  }

  private pushFloor(): Promise<void> {
    if (!this.connected || this.disposed) return Promise.resolve();
    const script = [
      'tell application "System Events"',
      'tell process "Code"',
      "set p to position of front window",
      "set s to size of front window",
      'return (item 1 of p) & "," & (item 2 of p) & "," & (item 1 of s) & "," & (item 2 of s)',
      "end tell",
      "end tell",
    ].join("\n");
    return new Promise((resolve) => {
      const args = script
        .split("\n")
        .map((l) => `-e ${JSON.stringify(l)}`)
        .join(" ");
      exec(`osascript ${args}`, { timeout: 1500 }, (err, out) => {
        if (err) return resolve(); // chưa grant Automation quyền / không có window → giữ sàn cũ
        const n = out
          .trim()
          .split(/[\s,]+/)
          .map(Number);
        if (n.length !== 4 || n.some(Number.isNaN)) return resolve();
        const winY = n[1] ?? 0;
        const winH = n[3] ?? 0;
        const fine = vscode.workspace
          .getConfiguration("codePet")
          .get<number>("overlayBottomOffset", 40);
        const topY = winY + winH - 24 - fine; // mép trên status bar (+ fine-tune)
        const bounds = { x: n[0] ?? 0, y: winY, width: n[2] ?? 0, height: winH };
        const boundsKey = `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`;
        if (Math.abs(topY - this.lastFloorY) < 2 && boundsKey === this.lastBoundsKey)
          return resolve();
        this.lastFloorY = topY;
        this.lastBoundsKey = boundsKey;
        this.send("command.settings", { statusBarTopY: topY, vscodeBounds: bounds });
        resolve();
      });
    });
  }

  /** Push layout/appearance settings (band offset above the status bar etc). */
  pushSettings(): void {
    const cfg = vscode.workspace.getConfiguration("codePet");
    const ai: AiSettings = {
      enabled: cfg.get<boolean>("ai.enabled", false),
      baseURL: cfg.get<string>("ai.baseURL", ""),
      model: cfg.get<string>("ai.model", ""),
      apiKey: cfg.get<string>("ai.apiKey", ""),
      digestSeconds: Math.max(60, cfg.get<number>("ai.digestSeconds", 300)),
      userHint: cfg.get<string>("ai.userHint", ""),
      mcpServers: (cfg.get<McpServerCfg[]>("ai.mcpServers", []) ?? []).filter(
        (s) => s && typeof s.name === "string" && s.name && (s.command || s.url),
      ),
    };
    const mins = (key: string, dflt: number): number =>
      Math.max(0, Math.round(cfg.get<number>(key, dflt) || 0));
    const health: HealthSettings = {
      enabled: cfg.get<boolean>("health.enabled", true),
      waterMinutes: mins("health.waterMinutes", 45),
      standMinutes: mins("health.standMinutes", 60),
      stretchMinutes: mins("health.stretchMinutes", 30),
      eyeMinutes: mins("health.eyeMinutes", 20),
    };
    this.send("command.settings", {
      bottomOffset: cfg.get<number>("overlayBottomOffset", 40) + 24, // user fine-tune + status bar height
      followFocus: cfg.get<boolean>("followVsCodeFocus", true),
      speed: cfg.get<"calm" | "normal" | "hyper">("speed", "normal"),
      size: cfg.get<"sm" | "md" | "lg">("size", "md"),
      language: cfg.get<"auto" | "vi" | "en">("language", "auto"),
      name: cfg.get<string>("character.name", "Sakura"),
      cursorHang: {
        enabled: cfg.get<boolean>("cursorHang.enabled", true),
        idleSeconds: Math.max(5, cfg.get<number>("cursorHang.idleSeconds", 30)),
      },
      reducedMotion: cfg.get<boolean>("reducedMotion", false),
      debug: cfg.get<boolean>("debugOverlay", false),
      ai,
      health,
    });
  }

  /**
   * Reconnect với backoff — NHƯNG KHÔNG BAO GIỜ bỏ hẳn: app companion có thể
   * được restart tay / auto-update bất cứ lúc nào, extension phải tự bắt lại.
   * 3 lần đầu nhanh (2–6s), sau đó retry chậm vĩnh viễn mỗi 15s.
   */
  private scheduleReconnect(): void {
    this.listeners.forEach((l) => l());
    if (this.disposed) return;
    this.retries += 1;
    const delay = this.retries <= 3 ? 2_000 * this.retries : 15_000;
    if (this.retries === 4) this.log("reconnect: chuyển sang retry chậm mỗi 15s");
    else this.log(`reconnect attempt ${this.retries} in ${delay / 1000}s`);
    setTimeout(() => {
      if (this.disposed || this.connected) return;
      this.portFile = this.readPortFile();
      void this.tryConnect().then((ok) => {
        if (!ok) {
          this.spawnCompanion();
          setTimeout(() => {
            if (!this.connected && !this.disposed) {
              this.portFile = this.readPortFile();
              void this.tryConnect().then((ok2) => {
                if (!ok2) this.scheduleReconnect();
              });
            }
          }, 3_000);
        }
      });
    }, delay);
  }

  private handle(m: AnyMsg): void {
    switch (m.type) {
      case "ping":
        this.send("pong", {} as never);
        break;
      case "status":
        this.lastState = m.payload.state;
        break;
      case "ai.status":
        this.lastAiStatus = m.payload;
        if (m.payload.state === "error") this.log(`AI brain error: ${m.payload.note ?? "?"}`);
        break;
      case "interaction.stateChanged":
        this.lastState = m.payload.to;
        break;
      case "interaction.clicked":
        this.log(`pet ${m.payload.where} clicked at (${m.payload.pos.x}, ${m.payload.pos.y})`);
        break;
      case "interaction.dragged":
        this.log(
          `pet dragged (${m.payload.from.x}, ${m.payload.from.y}) → (${m.payload.to.x}, ${m.payload.to.y})`,
        );
        break;
      case "companion.log":
        this.log(`companion [${m.payload.level}] ${m.payload.msg}`);
        return; // no UI refresh needed
      default:
        break;
    }
    this.listeners.forEach((l) => l());
  }
}
