/**
 * AI brain agent (M9) — điều phối: event buffer → digest → LLM (+ MCP tools)
 * → thoại động.
 *
 * NGUYÊN TẮC (chốt với user): KHÔNG thay thế speech pool của character-engine.
 * Pool vẫn phản ứng tức thì như cũ; câu AI sinh ra được gửi qua command.speech
 * và engine tự xếp NỐI TIẾP vào speech queue (max 3) — trong lúc chờ LLM/MCP
 * pet vẫn nói thoại có sẵn, không im lặng, không đè nhau.
 *
 * Lỗi LLM/MCP/offline → im lặng bỏ qua (status "error" cho status bar), pool
 * thoại cũ vẫn chạy — AI là lớp bổ sung best-effort.
 */
import type { AiSettings, AnyMsg, McpServerCfg } from "@codepet/shared";
import {
  chatCompletion,
  type ChatMessage,
  type LlmConfig,
  type ToolDef,
  type ToolExecutor,
} from "./llm";
import { buildAskPrompt, buildDigestPrompt, buildSystemPrompt, sanitizeSpeech } from "./persona";
import { McpHub, toToolDefs, type McpHubLike } from "./mcp-client";

export type AiState = "thinking" | "idle" | "error";

export interface AiAgentDeps {
  /** Nói 1 câu (main gửi command.speech → engine nối vào speech queue). */
  say(text: string, ms?: number): void;
  /** Báo trạng thái về extension (status bar 🧠). */
  status(state: AiState, note?: string): void;
  log(line: string): void;
  /** Tên nhân vật cho persona (mặc định Sakura). */
  characterName?: () => string;
  /** Inject cho test — mặc định chatCompletion thật. */
  llm?: (
    cfg: LlmConfig,
    messages: ChatMessage[],
    tools?: ToolDef[],
    onTool?: ToolExecutor,
  ) => Promise<string>;
  /** Inject cho test — mặc định McpHub thật. */
  hubFactory?: (cfgs: McpServerCfg[], log: (line: string) => void) => McpHubLike;
  /** Inject cho test — mặc định Date.now. */
  now?: () => number;
}

/** Sự kiện đáng đưa vào digest (bỏ qua editor.active/idle.tick — quá ồn). */
const BUFFER_MAX = 60;
/** Hai lần auto-run (digest/milestone) cách nhau tối thiểu — chống spam LLM. */
const AUTO_COOLDOWN_MS = 45_000;
/** Câu thoại AI hiển thị lâu hơn pool một chút (có thông tin thật). */
const AI_SPEECH_MS = 6_500;

export class AiAgent {
  private deps: AiAgentDeps;
  private cfg: AiSettings | null = null;
  private hub: McpHubLike | null = null;
  private buffer: { ts: number; line: string }[] = [];
  private digestTimer: NodeJS.Timeout | null = null;
  private digestMs = 300_000;
  /** Mốc digest gần nhất — để tick cơ hội theo event (xem onEvent). */
  private lastDigestAt = 0;
  private lastAutoRun = 0;
  private running = false;

  constructor(deps: AiAgentDeps) {
    this.deps = deps;
  }

  // ── cấu hình (từ command.settings.ai) ───────────────────────────────────

  /**
   * `undefined` = payload bán phần KHÔNG chứa field ai (vd bounds watcher chỉ gửi
   * vscodeBounds) → giữ nguyên cấu hình hiện tại. `null` / enabled=false / thiếu
   * baseURL·model = tắt agent.
   */
  configure(ai: AiSettings | null | undefined): void {
    if (ai === undefined) return;
    const next = ai && ai.enabled && ai.baseURL && ai.model ? ai : null;
    const prevKey = this.cfg ? JSON.stringify(this.cfg) : "";
    const nextKey = next ? JSON.stringify(next) : "";
    if (prevKey === nextKey) return;

    // Tắt hoặc đổi config → dỡ hub + timer cũ.
    void this.hub?.dispose();
    this.hub = null;
    if (this.digestTimer) clearInterval(this.digestTimer);
    this.digestTimer = null;
    this.cfg = next;

    if (!next) {
      this.buffer = [];
      this.deps.status("idle");
      this.deps.log("AI brain: tắt");
      return;
    }

    this.deps.log(`AI brain: bật (${next.model} @ ${next.baseURL})`);
    const secs = Math.max(60, Math.round(next.digestSeconds || 300));
    this.digestMs = secs * 1_000;
    this.lastDigestAt = this.now();
    // KHÔNG `.unref()`: timer unref trong Electron main từng bị nghi không nổ
    // đúng nhịp (2026-12-24 — probe 300s không thấy digest/health tick nào).
    // dispose() clear khi before-quit nên không ảnh hưởng vòng đời app.
    this.digestTimer = setInterval(() => void this.digestNow(), this.digestMs);

    if (next.mcpServers.length > 0) {
      const factory = this.deps.hubFactory ?? ((c, log) => new McpHub(c, { log }));
      this.hub = factory(next.mcpServers, (l) => this.deps.log(l));
      void this.hub
        .connect()
        .then(() => this.deps.log(`MCP: ${this.hub?.tools().length ?? 0} tool read-only sẵn sàng`))
        .catch((e: Error) => this.deps.log(`MCP connect error: ${e.message}`));
    }
    this.deps.status("idle", "AI brain bật");
  }

  // ── nạp event từ WS ─────────────────────────────────────────────────────

  onEvent(m: AnyMsg): void {
    if (!this.cfg) return;
    const line = this.eventLine(m);
    if (!line) return;
    this.buffer.push({ ts: this.now(), line });
    if (this.buffer.length > BUFFER_MAX) this.buffer.splice(0, this.buffer.length - BUFFER_MAX);

    // Milestone đáng nói ngay (không đợi digest): commit + build fail.
    const milestone =
      m.type === "git.committed" || (m.type === "build.result" && !m.payload.ok);
    if (milestone) void this.run("milestone");

    // Digest cơ hội theo event thật: event đến liên tục khi user làm việc nên
    // đủ để tự đánh nhịp; setInterval chỉ là lưới an toàn lúc vắng event.
    // (run() đã có guard `running` + cooldown 45s nên không thể spam.)
    if (this.now() - this.lastDigestAt >= this.digestMs) void this.digestNow();
  }

  private eventLine(m: AnyMsg): string | null {
    switch (m.type) {
      case "editor.saved":
        return `save ${m.payload.name} (${m.payload.lang})`;
      case "git.committed":
        return `commit ${m.payload.files} file${m.payload.hash ? ` (${m.payload.hash.slice(0, 7)})` : ""}`;
      case "build.result":
        return m.payload.ok
          ? "build thành công"
          : `build FAILED (exit ${m.payload.exitCode ?? "?"})`;
      case "problems.count":
        return `problems: ${m.payload.errors} lỗi, ${m.payload.warnings} cảnh báo`;
      case "terminal.run":
        return `chạy lệnh: ${m.payload.cmd.slice(0, 60)}`;
      case "debug.paused":
        return `debugger dừng (${m.payload.reason})`;
      default:
        return null;
    }
  }

  /** Gộp dòng trùng (save cùng file 5 lần) → "line (×5)". */
  renderDigest(): string {
    const counts = new Map<string, number>();
    for (const e of this.buffer) counts.set(e.line, (counts.get(e.line) ?? 0) + 1);
    return [...counts.entries()].map(([line, n]) => (n > 1 ? `- ${line} (×${n})` : `- ${line}`)).join("\n");
  }

  // ── các lối vào LLM ─────────────────────────────────────────────────────

  /** Digest định kỳ (timer + tick cơ hội theo event gọi) — public để test trigger tay. */
  async digestNow(): Promise<void> {
    this.lastDigestAt = this.now();
    await this.run("digest");
  }

  /** User hỏi thẳng (command codePet.ai.ask → event ai.ask). */
  async ask(question: string): Promise<void> {
    if (!this.cfg) {
      this.deps.say("AI brain chưa bật — mở settings codePet.ai đã nhé 🌸");
      return;
    }
    await this.run("ask", question);
  }

  private async run(trigger: "digest" | "milestone" | "ask", question?: string): Promise<void> {
    if (!this.cfg || this.running) return;
    const now = this.now();
    if (trigger !== "ask") {
      if (this.buffer.length === 0) return;
      if (now - this.lastAutoRun < AUTO_COOLDOWN_MS) return;
    }
    this.running = true;
    this.deps.status("thinking", trigger);

    const llm = this.deps.llm ?? chatCompletion;
    const llmCfg: LlmConfig = {
      baseURL: this.cfg.baseURL,
      model: this.cfg.model,
      apiKey: this.cfg.apiKey,
      log: (l) => this.deps.log(l),
    };
    const digest = this.renderDigest();
    const tools = this.hub ? toToolDefs(this.hub.tools()) : undefined;
    const executor: ToolExecutor | undefined = this.hub
      ? async (name, argsJson) => {
          let args: Record<string, unknown> = {};
          try {
            args = argsJson ? (JSON.parse(argsJson) as Record<string, unknown>) : {};
          } catch {
            /* model gửi args hỏng → gọi rỗng, tool tự báo lỗi */
          }
          return this.hub!.callTool(name, args);
        }
      : undefined;

    const messages: ChatMessage[] = [
      {
        role: "system",
        content: buildSystemPrompt({
          name: this.deps.characterName?.() ?? "Sakura",
          toolNames: (tools ?? []).map((t) => t.function.name),
          userHint: this.cfg.userHint,
        }),
      },
      {
        role: "user",
        content:
          trigger === "ask"
            ? buildAskPrompt(question ?? "", digest)
            : buildDigestPrompt(digest, this.digestWindowMinutes()),
      },
    ];

    try {
      const reply = sanitizeSpeech(await llm(llmCfg, messages, tools, executor));
      this.lastAutoRun = this.now();
      if (trigger !== "ask") this.buffer = []; // digest đã "tiêu hoá" xong
      if (reply && reply.toUpperCase() !== "SKIP") {
        this.deps.say(reply, AI_SPEECH_MS);
        this.deps.status("idle");
      } else {
        this.deps.status("idle");
      }
    } catch (e) {
      const note = (e as Error).message.slice(0, 120);
      this.deps.log(`LLM ${trigger} failed: ${note}`);
      this.deps.status("error", note);
      // KHÔNG fallback nói gì thêm — pool thoại cũ trong engine vẫn chạy bình thường.
    } finally {
      this.running = false;
    }
  }

  private digestWindowMinutes(): number {
    if (!this.cfg) return 5;
    return Math.max(1, Math.round(Math.max(60, this.cfg.digestSeconds) / 60));
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  async dispose(): Promise<void> {
    if (this.digestTimer) clearInterval(this.digestTimer);
    this.digestTimer = null;
    this.cfg = null;
    await this.hub?.dispose();
    this.hub = null;
  }
}
