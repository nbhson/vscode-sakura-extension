/**
 * CodePet event protocol — docs/PROTOCOL.md
 * Envelope + payload types + light runtime validation. No runtime deps.
 */
import { PROTOCOL_VERSION } from "./config";

export type Side = "extension" | "companion";

export type CharacterStateId =
  | "idle"
  | "walk"
  | "run"
  | "jump"
  | "work"
  | "sleep"
  | "confused"
  | "celebrate"
  | "dragged"
  | "petted"
  | "hang"
  | "climb"
  | "fall"
  | "land";

export type Mood = "happy" | "neutral" | "sad" | "focus";
export type Emote = "wave" | "shrug" | "heart" | "zzz";

/** Một MCP server do user khai báo trong `codePet.ai.mcpServers`. */
export interface McpServerCfg {
  name: string;
  /** stdio transport: lệnh chạy server (vd "mcp-atlassian", "npx"). */
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  /** streamable-http transport (thắng command nếu có cả hai). */
  url?: string;
  /** Chặn thêm tool theo tên (substring, không phân biệt hoa/thường). */
  denyTools?: string[];
  /** Ép cho phép tool dù trúng heuristic chặn write (server gắn nhãn sai). */
  allowTools?: string[];
}

/** Cấu hình Health coach đẩy qua `command.settings.health` (M10).
 *  Mọi interval tính bằng phút; `0` = tắt loại nhắc đó. */
export interface HealthSettings {
  enabled: boolean;
  /** Nhắc uống nước định kỳ (mặc định 45). */
  waterMinutes: number;
  /** Ngồi liên tục quá số phút này → nhắc đứng lên đi lại (mặc định 60). */
  standMinutes: number;
  /** Nhắc vươn vai/giãn cơ định kỳ (mặc định 30). */
  stretchMinutes: number;
  /** Nhắc nghỉ mắt 20-20-20 định kỳ (mặc định 20; 0 = tắt). */
  eyeMinutes: number;
}

/** Cấu hình AI brain đẩy qua `command.settings.ai` (M9). */
export interface AiSettings {
  enabled: boolean;
  /** OpenAI-compatible base URL, vd https://…/compatible-mode/v1 */
  baseURL: string;
  model: string;
  /** Plaintext theo quyết định thiết kế M9 — chỉ đi qua WS localhost + token. */
  apiKey: string;
  /** Chu kỳ digest hoạt động → LLM (giây, ≥60). */
  digestSeconds: number;
  mcpServers: McpServerCfg[];
  /** Danh tính user cho đại từ "tôi/mình" trong câu hỏi (email/slug), vd
   *  "son.nguyen@iconplc.com" — giúp LLM khớp author khi đếm PR/worklog. */
  userHint?: string;
}

export type EventType =
  // lifecycle
  | "hello"
  | "hello.ack"
  | "ping"
  | "pong"
  | "status"
  | "error"
  | "companion.quit"
  // control (extension -> companion)
  | "command.state"
  | "command.emote"
  | "command.speech"
  | "command.settings"
  | "command.visibility"
  | "command.mood"
  // editor events (extension -> companion)
  | "editor.saved"
  | "editor.active"
  | "editor.closed"
  | "terminal.run"
  | "build.result"
  | "problems.count"
  | "git.committed"
  | "debug.paused"
  | "focus.changed"
  | "idle.tick"
  | "user.activity"
  // interaction (companion -> extension)
  | "interaction.clicked"
  | "interaction.dragged"
  | "interaction.stateChanged"
  | "companion.log"
  // AI brain (M9)
  | "ai.ask"
  | "ai.status";

export interface PayloadMap {
  hello: {
    token: string;
    extVersion: string;
    vscodeVersion: string;
    platform: "darwin" | "win32" | "linux" | string;
  };
  "hello.ack": { companionVersion: string; protocol: number };
  ping: Record<string, never>;
  pong: Record<string, never>;
  status: { state: CharacterStateId; overlayVisible: boolean; port: number };
  error: { code: string; message?: string };
  "companion.quit": { reason: string };

  "command.state": { state: CharacterStateId; force?: boolean };
  "command.emote": { emote: Emote };
  "command.speech": { text: string; ms?: number };
  "command.settings": {
    speed?: "calm" | "normal" | "hyper";
    size?: "sm" | "md" | "lg";
    sound?: boolean;
    language?: "auto" | "vi" | "en";
    name?: string;
    /** px to lift the band above the screen bottom (≈ VS Code status bar height). */
    bottomOffset?: number;
    /** Abs screen y (DIP, top-origin) of the VS Code status-bar top edge — extension
     *  polls real window bounds, so the pet stands on the bar even when the window
     *  floats above the screen bottom. Companion converts to its own floor offset. */
    statusBarTopY?: number;
    /** Abs screen rect (DIP, top-origin) of the VS Code window. Multi-monitor: the
     *  companion moves its overlay onto the display containing this rect so the pet
     *  never lags behind on the primary screen. */
    vscodeBounds?: { x: number; y: number; width: number; height: number };
    /** Hide the pet when VS Code loses focus (default true). */
    followFocus?: boolean;
    /** đu con trỏ chuột: bật/tắt + số giây chuột bất động trước khi Sakura leo lên. */
    cursorHang?: { enabled: boolean; idleSeconds: number };
    /** Giảm chuyển động (accessibility): không nhảy/chạy/bounce. */
    reducedMotion?: boolean;
    /** Bật debug HUD trong overlay (fps, state, physics). */
    debug?: boolean;
    /** AI brain (M9): LLM provider inject + MCP servers. Thoại pool cũ VẪN chạy
     *  song song — AI chỉ BỔ SUNG thoại động qua speech queue, không thay thế. */
    ai?: AiSettings;
    /** Health coach (M10): nhắc uống nước / đứng lên / vươn vai / nghỉ mắt.
     *  Thoại sinh từ LLM (nếu có provider) hoặc pool tĩnh — luôn có câu nói. */
    health?: HealthSettings;
  };
  "command.visibility": { visible: boolean };
  "command.mood": { mood: Mood };

  "editor.saved": { name: string; lang: string; linesAdded?: number };
  "editor.active": { name: string; lang: string };
  "editor.closed": { name: string };
  "terminal.run": { cmd: string };
  "build.result": { ok: boolean; exitCode?: number; summary?: string };
  "problems.count": { errors: number; warnings: number };
  "git.committed": { hash?: string; files: number };
  "debug.paused": { reason: string };
  "focus.changed": { focused: boolean };
  "idle.tick": { seconds: number };
  /** Người dùng vừa hoạt động trong VS Code (scroll/click/gõ) — companion thả hang. */
  "user.activity": { kind: "scroll" | "click" | "typing" | "focus" };

  "interaction.clicked": { where: "head" | "body"; pos: { x: number; y: number } };
  "interaction.dragged": { from: { x: number; y: number }; to: { x: number; y: number } };
  "interaction.stateChanged": { from: CharacterStateId; to: CharacterStateId; reason: string };
  "companion.log": { level: "info" | "warn" | "error"; msg: string };

  /** Extension → companion: user hỏi Sakura trực tiếp (command codePet.ai.ask). */
  "ai.ask": { text: string };
  /** Companion → extension: trạng thái AI brain cho status bar / tooltip. */
  "ai.status": { state: "thinking" | "idle" | "error"; note?: string };
}

export interface Msg<T extends EventType = EventType> {
  v: number;
  id: string;
  ts: number;
  from: Side;
  type: T;
  payload: PayloadMap[T];
}

export type AnyMsg = { [T in EventType]: Msg<T> }[EventType];

let counter = 0;
function makeId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `m${Date.now().toString(36)}-${(counter++).toString(36)}`;
}

/** Build a protocol message with fresh id/ts. */
export function msg<T extends EventType>(type: T, from: Side, payload: PayloadMap[T]): Msg<T> {
  return { v: PROTOCOL_VERSION, id: makeId(), ts: Date.now(), from, type, payload };
}

const EVENT_TYPES = new Set<string>([
  "hello",
  "hello.ack",
  "ping",
  "pong",
  "status",
  "error",
  "companion.quit",
  "command.state",
  "command.emote",
  "command.speech",
  "command.settings",
  "command.visibility",
  "command.mood",
  "editor.saved",
  "editor.active",
  "editor.closed",
  "terminal.run",
  "build.result",
  "problems.count",
  "git.committed",
  "debug.paused",
  "focus.changed",
  "idle.tick",
  "user.activity",
  "interaction.clicked",
  "interaction.dragged",
  "interaction.stateChanged",
  "companion.log",
  "ai.ask",
  "ai.status",
]);

/**
 * Parse & validate a raw JSON string into Msg.
 * Returns Msg on success or a discriminated failure reason.
 */
export function parseMsg(raw: string): { ok: true; msg: AnyMsg } | { ok: false; reason: string } {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "INVALID_JSON" };
  }
  if (typeof data !== "object" || data === null) return { ok: false, reason: "NOT_AN_OBJECT" };
  const d = data as Record<string, unknown>;
  if (d["v"] !== PROTOCOL_VERSION) return { ok: false, reason: "VERSION_MISMATCH" };
  if (typeof d["id"] !== "string" || typeof d["ts"] !== "number") {
    return { ok: false, reason: "MISSING_ENVELOPE_FIELDS" };
  }
  if (d["from"] !== "extension" && d["from"] !== "companion") {
    return { ok: false, reason: "BAD_FROM" };
  }
  if (typeof d["type"] !== "string" || !EVENT_TYPES.has(d["type"])) {
    return { ok: false, reason: "UNKNOWN_EVENT_TYPE" };
  }
  if (typeof d["payload"] !== "object" || d["payload"] === null) {
    return { ok: false, reason: "MISSING_PAYLOAD" };
  }
  return { ok: true, msg: d as unknown as AnyMsg };
}

/** Direction table — used by both sides to reject off-role messages. */
const EXTENSION_TO_COMPANION = new Set<string>([
  "hello",
  "command.state",
  "command.emote",
  "command.speech",
  "command.settings",
  "command.visibility",
  "command.mood",
  "editor.saved",
  "editor.active",
  "editor.closed",
  "terminal.run",
  "build.result",
  "problems.count",
  "git.committed",
  "debug.paused",
  "focus.changed",
  "idle.tick",
  "user.activity",
  "ai.ask",
  "companion.quit",
]);
const COMPANION_TO_EXTENSION = new Set<string>([
  "hello.ack",
  "status",
  "error",
  "interaction.clicked",
  "interaction.dragged",
  "interaction.stateChanged",
  "companion.log",
  "ai.status",
]);

/** Ping/pong are bidirectional; everything else must match the direction table. */
export function isAllowedDirection(m: AnyMsg, receiver: Side): boolean {
  if (m.type === "ping" || m.type === "pong") return true;
  const sender: Side = receiver === "companion" ? "extension" : "companion";
  const table = sender === "extension" ? EXTENSION_TO_COMPANION : COMPANION_TO_EXTENSION;
  return table.has(m.type);
}
