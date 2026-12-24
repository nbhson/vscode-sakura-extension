/**
 * LLM client OpenAI-compatible (M9-01) — pure Node module, KHÔNG import electron
 * nên test được bằng vitest với fetchImpl inject.
 *
 * Flow: POST {baseURL}/chat/completions → nếu model trả tool_calls thì thực thi
 * qua ToolExecutor (MCP hub) và lặp lại, tối đa MAX_TOOL_ROUNDS vòng.
 *
 * Transport mặc định: node:https (KHÔNG dùng global fetch). Lý do (đo bằng log
 * thật 2026-12-24): fetch trong Electron main đi qua Chromium network service,
 * có request bị treo vô hạn và AbortController KHÔNG huỷ được (probe: vòng 1
 * POST im lặng >235s dù timeout 60s). node:https + socket timeout diệt dứt điểm,
 * hành vi giống hệt probe standalone (Node fetch/undici — chạy ổn định 45s cả
 * 5 vòng). Test inject `fetchImpl` để đi đường fetch cũ.
 */

import * as nodeHttp from "node:http";
import * as nodeHttps from "node:https";

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolDef {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}

/** Nhận tên tool + arguments JSON thô (model sinh), trả text result cho model đọc. */
export type ToolExecutor = (name: string, argsJson: string) => Promise<string>;

export interface LlmConfig {
  baseURL: string;
  model: string;
  apiKey: string;
  /** Timeout mỗi request (ms) — mặc định 60s. */
  timeoutMs?: number;
  /** Inject cho test; mặc định POST qua node:https (không phải Electron fetch). */
  fetchImpl?: typeof fetch;
  /** Log tiến trình từng vòng (agent nối vào Output channel) — optional. */
  log?: (line: string) => void;
}

export class LlmError extends Error {}

/** Tối đa số vòng tool-call — chống model lặp vô hạn đốt token. */
export const MAX_TOOL_ROUNDS = 5;

interface Choice {
  message?: { content?: string | null; tool_calls?: ToolCall[] };
}
interface ChatResponse {
  choices?: Choice[];
  error?: { message?: string };
}

function endpoint(cfg: LlmConfig): string {
  return `${cfg.baseURL.replace(/\/+$/, "")}/chat/completions`;
}

/**
 * Transport mặc định: node:https/http.
 *
 * HAI lớp timeout (bài học probe thật 2026-12-24, companion packaged):
 * 1. `timeout` option = socket IDLE timeout — chỉ bắt server im lặng hoàn toàn.
 * 2. **Hard deadline** (`setTimeout` độc lập) — bắt cả server "nhỏ giọt" byte
 *    giữ socket active (gateway gửi header sớm rồi ngâm body): probe thật cho
 *    thấy vòng 2 POST treo >185s dù timeout 60s vì lớp (1) không bao giờ nổ.
 *
 * Mọi đường ra đều qua `done()` — promise LUÔN settle, không có nhánh nào để
 * caller (agent / health coach) treo vĩnh viễn.
 */
function nodePost(cfg: LlmConfig, body: unknown): Promise<ChatResponse> {
  const timeoutMs = cfg.timeoutMs ?? 60_000;
  let url: URL;
  try {
    url = new URL(endpoint(cfg));
  } catch (e) {
    return Promise.reject(new LlmError(`baseURL hỏng: ${(e as Error).message}`));
  }
  const payload = Buffer.from(JSON.stringify(body), "utf8");
  const mod = url.protocol === "http:" ? nodeHttp : nodeHttps;

  return new Promise<ChatResponse>((resolve, reject) => {
    let settled = false;
    let hardTimer: NodeJS.Timeout | null = null;
    let req: nodeHttp.ClientRequest | null = null;

    const done = (val: ChatResponse | Error) => {
      if (settled) return;
      settled = true;
      if (hardTimer) clearTimeout(hardTimer);
      if (val instanceof Error) {
        req?.destroy(); // giải phóng socket — retry mở connection mới
        reject(val instanceof LlmError ? val : new LlmError(val.message));
        return;
      }
      resolve(val);
    };
    const fail = (e: unknown) =>
      done(e instanceof Error ? e : new LlmError(String(e)));

    req = mod.request(
      url,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${cfg.apiKey}`,
          "content-length": String(payload.length),
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("error", fail);
        // Kết thúc sớm (server/gateway cắt giữa chừng) mà body chưa đủ → lỗi.
        res.on("close", () => {
          if (!res.complete) fail(new LlmError("connection closed trước khi nhận đủ response"));
        });
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          const code = res.statusCode ?? 0;
          if (code < 200 || code >= 300) {
            done(new LlmError(`HTTP ${code}: ${text.slice(0, 200)}`));
            return;
          }
          try {
            done(JSON.parse(text) as ChatResponse);
          } catch (e) {
            done(new LlmError(`response không phải JSON: ${(e as Error).message}`));
          }
        });
      },
    );
    // (2) Hard deadline tuyệt đối — không phụ thuộc hoạt động của socket.
    hardTimer = setTimeout(
      () => done(new LlmError(`request hard timeout ${timeoutMs}ms`)),
      timeoutMs,
    );
    // (1) Socket idle timeout — cắt sớm hơn khi server im lặng hoàn toàn.
    req.on("timeout", () => done(new LlmError(`socket idle timeout ${timeoutMs}ms`)));
    req.on("error", fail);
    req.end(payload);
  });
}

/** Đường fetch (chỉ dùng khi test inject fetchImpl). */
async function fetchPost(cfg: LlmConfig, body: unknown, f: typeof fetch): Promise<ChatResponse> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs ?? 60_000);
  try {
    const res = await f(endpoint(cfg), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new LlmError(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    return (await res.json()) as ChatResponse;
  } finally {
    clearTimeout(timer);
  }
}

function post(cfg: LlmConfig, body: unknown, f: typeof fetch | null): Promise<ChatResponse> {
  return f ? fetchPost(cfg, body, f) : nodePost(cfg, body);
}

/**
 * Một lượt hội thoại hoàn chỉnh (kèm tool-loop). Trả về text cuối của model.
 * Ném LlmError khi: không gọi được API (sau 1 retry), response rỗng, loop quá vòng.
 */
export async function chatCompletion(
  cfg: LlmConfig,
  messages: ChatMessage[],
  tools?: ToolDef[],
  onTool?: ToolExecutor,
): Promise<string> {
  const f = cfg.fetchImpl ?? null; // null → nodePost (node:https, xem comment đầu file)
  const history: ChatMessage[] = [...messages];
  const log = cfg.log ?? (() => {});
  const t0 = Date.now();
  const el = () => ((Date.now() - t0) / 1000).toFixed(1);

  /** Thực thi một lô tool calls song song, trả text results (cap 4k/call). */
  const runCalls = async (calls: ToolCall[]): Promise<string[]> => {
    const tCall = Date.now();
    const outs = await Promise.all(
      calls.map(async (c) => {
        try {
          return await onTool!(c.function.name, c.function.arguments);
        } catch (e) {
          return `ERROR: ${(e as Error).message}`;
        }
      }),
    );
    log(
      `[ai-llm] +${el()}s: ${calls.length} tool (${calls
        .map((c) => c.function.name.replace(/^mcp__[^_]+__/, ""))
        .join(", ")
        .slice(0, 150)}) xong trong ${((Date.now() - tCall) / 1000).toFixed(1)}s`,
    );
    // Chặn result khổng lồ tràn context — 4k ký tự là đủ cho thoại ngắn.
    return outs.map((o) => o.slice(0, 4_000));
  };

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const withTools = round < MAX_TOOL_ROUNDS;
    const body: Record<string, unknown> = { model: cfg.model, messages: history };
    if (withTools && tools?.length && onTool) {
      body["tools"] = tools;
      body["tool_choice"] = "auto";
    }
    log(
      `[ai-llm] +${el()}s: vòng ${round}/${MAX_TOOL_ROUNDS} POST (history ${Math.round(
        JSON.stringify(history).length / 1024,
      )}KB${withTools && tools?.length ? `, ${tools.length} tools` : ""})`,
    );

    let resp: ChatResponse;
    const tPost = Date.now();
    try {
      resp = await post(cfg, body, f);
    } catch (e) {
      // 1 retry duy nhất cho network/5xx — provider thỉnh thoảng hiccup.
      log(`[ai-llm] +${el()}s: POST lỗi (${(e as Error).message.slice(0, 80)}) → retry`);
      try {
        resp = await post(cfg, body, f);
      } catch {
        throw e;
      }
    }
    log(`[ai-llm] +${el()}s: POST xong trong ${((Date.now() - tPost) / 1000).toFixed(1)}s`);
    if (resp.error?.message) throw new LlmError(resp.error.message);

    const m = resp.choices?.[0]?.message;
    if (!m) throw new LlmError(`empty response: ${JSON.stringify(resp).slice(0, 200)}`);

    const calls = m.tool_calls ?? [];
    if (calls.length > 0 && onTool && withTools) {
      history.push({ role: "assistant", content: m.content ?? "", tool_calls: calls });
      // Song song trong một vòng: model hay gọi get_pull_requests cho ~20 repo
      // một lúc — chạy tuần tự sẽ mất vài phút (probe thật: >140s chưa xong).
      const outs = await runCalls(calls);
      outs.forEach((out, i) =>
        history.push({ role: "tool", tool_call_id: calls[i]!.id, content: out }),
      );
      continue;
    }

    // Chạm trần vòng tool mà model VẪN muốn gọi tiếp: thực thi nốt lô cuối rồi
    // ép trả lời bằng chữ (POST không kèm tools) — thay vì ném "empty content".
    if (calls.length > 0 && onTool && !withTools) {
      history.push({ role: "assistant", content: m.content ?? "", tool_calls: calls });
      const outs = await runCalls(calls);
      outs.forEach((out, i) =>
        history.push({ role: "tool", tool_call_id: calls[i]!.id, content: out }),
      );
      history.push({
        role: "user",
        content: "Dữ liệu đã đủ. Trả lời NGAY theo đúng quy tắc giọng điệu, không gọi tool nữa.",
      });
      const fin = await post(cfg, { model: cfg.model, messages: history }, f);
      if (fin.error?.message) throw new LlmError(fin.error.message);
      const t = (fin.choices?.[0]?.message?.content ?? "").trim();
      if (!t) throw new LlmError("model returned empty content after tool cap");
      return t;
    }

    const text = (m.content ?? "").trim();
    if (!text) throw new LlmError("model returned empty content");
    return text;
  }
  throw new LlmError(`tool loop exceeded ${MAX_TOOL_ROUNDS} rounds`);
}
