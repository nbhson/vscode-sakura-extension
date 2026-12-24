/**
 * LLM client OpenAI-compatible (M9-01) — pure Node module, KHÔNG import electron
 * nên test được bằng vitest với fetchImpl inject.
 *
 * Flow: POST {baseURL}/chat/completions → nếu model trả tool_calls thì thực thi
 * qua ToolExecutor (MCP hub) và lặp lại, tối đa MAX_TOOL_ROUNDS vòng.
 */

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
  /** Inject cho test; mặc định dùng fetch global (Electron main có sẵn). */
  fetchImpl?: typeof fetch;
}

export class LlmError extends Error {}

/** Tối đa số vòng tool-call — chống model lặp vô hạn đốt token. */
export const MAX_TOOL_ROUNDS = 3;

interface Choice {
  message?: { content?: string | null; tool_calls?: ToolCall[] };
}
interface ChatResponse {
  choices?: Choice[];
  error?: { message?: string };
}

async function post(cfg: LlmConfig, body: unknown, f: typeof fetch): Promise<ChatResponse> {
  const url = `${cfg.baseURL.replace(/\/+$/, "")}/chat/completions`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs ?? 60_000);
  try {
    const res = await f(url, {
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
  const f = cfg.fetchImpl ?? fetch;
  if (typeof f !== "function") throw new LlmError("no fetch available");
  const history: ChatMessage[] = [...messages];

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const body: Record<string, unknown> = { model: cfg.model, messages: history };
    if (tools?.length && onTool) {
      body["tools"] = tools;
      body["tool_choice"] = "auto";
    }

    let resp: ChatResponse;
    try {
      resp = await post(cfg, body, f);
    } catch (e) {
      // 1 retry duy nhất cho network/5xx — provider thỉnh thoảng hiccup.
      try {
        resp = await post(cfg, body, f);
      } catch {
        throw e;
      }
    }
    if (resp.error?.message) throw new LlmError(resp.error.message);

    const m = resp.choices?.[0]?.message;
    if (!m) throw new LlmError(`empty response: ${JSON.stringify(resp).slice(0, 200)}`);

    const calls = m.tool_calls ?? [];
    if (calls.length > 0 && onTool && round < MAX_TOOL_ROUNDS) {
      history.push({ role: "assistant", content: m.content ?? "", tool_calls: calls });
      for (const c of calls) {
        let out: string;
        try {
          out = await onTool(c.function.name, c.function.arguments);
        } catch (e) {
          out = `ERROR: ${(e as Error).message}`;
        }
        // Chặn result khổng lồ tràn context — 4k ký tự là đủ cho thoại ngắn.
        history.push({ role: "tool", tool_call_id: c.id, content: out.slice(0, 4_000) });
      }
      continue;
    }

    const text = (m.content ?? "").trim();
    if (!text) throw new LlmError("model returned empty content");
    return text;
  }
  throw new LlmError(`tool loop exceeded ${MAX_TOOL_ROUNDS} rounds`);
}
