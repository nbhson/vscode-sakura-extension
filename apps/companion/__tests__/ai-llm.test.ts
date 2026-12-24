/**
 * Tests cho ai/llm.ts (M9-01): chat completion OpenAI-compatible + tool loop.
 */
import { describe, expect, it, vi } from "vitest";
import { chatCompletion, LlmError, MAX_TOOL_ROUNDS, type ChatMessage } from "../src/ai/llm";

interface FakeResponse {
  status?: number;
  body?: unknown;
  text?: string;
}

function fakeFetch(responses: FakeResponse[]) {
  let i = 0;
  const calls: { url: string; body: Record<string, unknown>; auth?: string }[] = [];
  const f = async (url: unknown, init: unknown) => {
    const ini = init as { body: string; headers: Record<string, string> };
    calls.push({
      url: String(url),
      body: JSON.parse(ini.body) as Record<string, unknown>,
      auth: ini.headers?.["authorization"],
    });
    const r = responses[Math.min(i++, responses.length - 1)]!;
    const status = r.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => r.text ?? JSON.stringify(r.body ?? {}),
      json: async () => r.body ?? {},
    } as unknown as Response;
  };
  return { f: f as unknown as typeof fetch, calls };
}

const CFG = { baseURL: "https://api.test/v1/", model: "test-model", apiKey: "sk-x" };
const HI: ChatMessage[] = [{ role: "user", content: "hi" }];

describe("chatCompletion", () => {
  it("trả về content và gọi đúng URL/auth", async () => {
    const { f, calls } = fakeFetch([
      { body: { choices: [{ message: { content: " chào " } }] } },
    ]);
    const out = await chatCompletion({ ...CFG, fetchImpl: f }, HI);
    expect(out).toBe("chào");
    expect(calls[0]!.url).toBe("https://api.test/v1/chat/completions");
    expect(calls[0]!.auth).toBe("Bearer sk-x");
    expect(calls[0]!.body["model"]).toBe("test-model");
  });

  it("tool loop: thực thi tool_call rồi gửi kết quả quay lại model", async () => {
    const { f, calls } = fakeFetch([
      {
        body: {
          choices: [
            {
              message: {
                content: "",
                tool_calls: [
                  {
                    id: "c1",
                    type: "function",
                    function: { name: "mcp__jira__get_issue", arguments: '{"key":"ABC-1"}' },
                  },
                ],
              },
            },
          ],
        },
      },
      { body: { choices: [{ message: { content: "ABC-1 đang In Progress" } }] } },
    ]);
    const onTool = vi.fn(async (name: string, args: string) => `${name}:${args}`);

    const out = await chatCompletion({ ...CFG, fetchImpl: f }, HI, [{ type: "function", function: { name: "mcp__jira__get_issue" } }], onTool);

    expect(out).toBe("ABC-1 đang In Progress");
    expect(onTool).toHaveBeenCalledWith("mcp__jira__get_issue", '{"key":"ABC-1"}');
    // Lượt 2 phải chứa assistant tool_calls + tool result
    const msgs2 = calls[1]!.body["messages"] as ChatMessage[];
    expect(msgs2.some((m) => m.role === "assistant" && m.tool_calls?.length === 1)).toBe(true);
    const toolMsg = msgs2.find((m) => m.role === "tool");
    expect(toolMsg?.tool_call_id).toBe("c1");
    expect(toolMsg?.content).toContain("ABC-1");
  });

  it("tool ném lỗi → result ERROR được trả về model, không crash loop", async () => {
    const { f, calls } = fakeFetch([
      {
        body: {
          choices: [
            {
              message: {
                content: "",
                tool_calls: [{ id: "c1", type: "function", function: { name: "t", arguments: "{}" } }],
              },
            },
          ],
        },
      },
      { body: { choices: [{ message: { content: "thôi bỏ qua" } }] } },
    ]);
    const out = await chatCompletion(
      { ...CFG, fetchImpl: f },
      HI,
      [{ type: "function", function: { name: "t" } }],
      async () => {
        throw new Error("boom");
      },
    );
    expect(out).toBe("thôi bỏ qua");
    const msgs2 = calls[1]!.body["messages"] as ChatMessage[];
    expect(msgs2.find((m) => m.role === "tool")?.content).toContain("ERROR: boom");
  });

  it("chạm trần tool rounds → thực thi nốt lô cuối + ép trả lời bằng chữ", async () => {
    const loopBody = {
      body: {
        choices: [
          {
            message: {
              content: "",
              tool_calls: [{ id: "c", type: "function", function: { name: "t", arguments: "{}" } }],
            },
          },
        ],
      },
    };
    const final = { body: { choices: [{ message: { content: "đủ rồi nè" } }] } };
    const { f, calls } = fakeFetch([...Array(MAX_TOOL_ROUNDS + 1).fill(loopBody), final]);
    const onTool = vi.fn(async () => "ok");

    const out = await chatCompletion(
      { ...CFG, fetchImpl: f },
      HI,
      [{ type: "function", function: { name: "t" } }],
      onTool,
    );

    expect(out).toBe("đủ rồi nè");
    // vòng 0..MAX-1 có tools; vòng MAX (trần) và POST ép cuối KHÔNG gửi tools
    expect(calls[MAX_TOOL_ROUNDS - 1]!.body["tools"]).toBeDefined();
    expect(calls[MAX_TOOL_ROUNDS]!.body["tools"]).toBeUndefined();
    expect(calls.at(-1)!.body["tools"]).toBeUndefined();
    expect(onTool).toHaveBeenCalledTimes(MAX_TOOL_ROUNDS + 1);
  });

  it("ép trả lời sau trần vẫn rỗng → LlmError", async () => {
    const loopBody = {
      body: {
        choices: [
          {
            message: {
              content: "",
              tool_calls: [{ id: "c", type: "function", function: { name: "t", arguments: "{}" } }],
            },
          },
        ],
      },
    };
    const { f, calls } = fakeFetch(Array(MAX_TOOL_ROUNDS + 3).fill(loopBody));
    await expect(
      chatCompletion({ ...CFG, fetchImpl: f }, HI, [{ type: "function", function: { name: "t" } }], async () => "ok"),
    ).rejects.toThrow(/empty content after tool cap/);
    expect(calls.length).toBe(MAX_TOOL_ROUNDS + 2);
  });

  it("HTTP lỗi → retry 1 lần rồi ném", async () => {
    const { f, calls } = fakeFetch([
      { status: 500, text: "oops" },
      { status: 500, text: "oops" },
    ]);
    await expect(chatCompletion({ ...CFG, fetchImpl: f }, HI)).rejects.toThrow(/HTTP 500/);
    expect(calls.length).toBe(2);
  });

  it("lần 1 fail, lần 2 OK → trả content (retry cứu)", async () => {
    const { f } = fakeFetch([
      { status: 502, text: "bad gateway" },
      { body: { choices: [{ message: { content: "hồi phục rồi" } }] } },
    ]);
    await expect(chatCompletion({ ...CFG, fetchImpl: f }, HI)).resolves.toBe("hồi phục rồi");
  });

  it("response rỗng / error field → LlmError", async () => {
    const { f } = fakeFetch([{ body: { error: { message: "quota hết rồi" } } }]);
    await expect(chatCompletion({ ...CFG, fetchImpl: f }, HI)).rejects.toThrow(/quota/);
  });
});
