/**
 * Tests cho ai/llm.ts (M9-01): chat completion OpenAI-compatible + tool loop.
 */
import { describe, expect, it, vi } from "vitest";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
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

describe("nodePost (transport mặc định, không fetch)", () => {
  const start = async (
    handler: (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void,
  ) => {
    const srv = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += String(c)));
      req.on("end", () => handler(req, res, raw));
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as AddressInfo).port;
    return { url: `http://127.0.0.1:${port}/v1`, close: () => new Promise<void>((r) => srv.close(() => r())) };
  };
  const json = (res: http.ServerResponse, code: number, body: unknown) => {
    const text = JSON.stringify(body);
    res.writeHead(code, { "content-type": "application/json", "content-length": String(Buffer.byteLength(text)) });
    res.end(text);
  };

  it("POST qua node:http, gửi đúng auth + body, parse JSON trả về", async () => {
    let seenAuth = "";
    let seenBody = "";
    const s = await start((_req, res, raw) => {
      seenAuth = String(_req.headers["authorization"] ?? "");
      seenBody = raw;
      json(res, 200, { choices: [{ message: { content: "node post ok" } }] });
    });
    const out = await chatCompletion({ baseURL: s.url, model: "m", apiKey: "sk-node" }, HI);
    expect(out).toBe("node post ok");
    expect(seenAuth).toBe("Bearer sk-node");
    expect(JSON.parse(seenBody).model).toBe("m");
    await s.close();
  });

  it("HTTP 500 → retry 1 lần rồi ném LlmError", async () => {
    let hits = 0;
    const s = await start((_req, res) => {
      hits += 1;
      json(res, 500, { error: { message: "boom" } });
    });
    await expect(
      chatCompletion({ baseURL: s.url, model: "m", apiKey: "k" }, HI),
    ).rejects.toThrow(/HTTP 500/);
    expect(hits).toBe(2);
    await s.close();
  });

  it("server treo không phản hồi → timeout cắt request (không treo vô hạn như Electron fetch)", async () => {
    const srv = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.write("{"); // gửi header rồi im lặng — body không bao giờ kết thúc
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as AddressInfo).port;
    const t0 = Date.now();
    await expect(
      chatCompletion({ baseURL: `http://127.0.0.1:${port}/v1`, model: "m", apiKey: "k", timeoutMs: 300 }, HI),
    ).rejects.toThrow(LlmError);
    expect(Date.now() - t0).toBeLessThan(5_000);
    await new Promise<void>((r) => srv.close(() => r()));
  }, 15_000);

  it("REGRESSION: server nhỏ giọt byte giữ socket active → hard deadline vẫn cắt", async () => {
    // Probe thật 2026-12-24 (companion packaged): vòng 2 POST treo >185s dù
    // timeout 60s — gateway gửi header sớm rồi ngâm body, socket KHÔNG idle
    // nên socket-timeout vô hiệu. Chỉ deadline tuyệt đối mới cứu được.
    const srv = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.write("{");
      const iv = setInterval(() => {
        try {
          res.write(" ");
        } catch {
          /* client đã destroy socket */
        }
      }, 50);
      res.on("error", () => {});
      res.on("close", () => clearInterval(iv));
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as AddressInfo).port;
    const t0 = Date.now();
    await expect(
      chatCompletion({ baseURL: `http://127.0.0.1:${port}/v1`, model: "m", apiKey: "k", timeoutMs: 400 }, HI),
    ).rejects.toThrow(/hard timeout/);
    expect(Date.now() - t0).toBeLessThan(5_000);
    await new Promise<void>((r) => srv.close(() => r()));
  }, 15_000);

  it("server nhận request rồi im lặng (không header) → cắt đúng hạn, promise luôn settle", async () => {
    const srv = http.createServer(() => {
      /* không phản hồi — giữ connection mở */
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as AddressInfo).port;
    const t0 = Date.now();
    await expect(
      chatCompletion({ baseURL: `http://127.0.0.1:${port}/v1`, model: "m", apiKey: "k", timeoutMs: 300 }, HI),
    ).rejects.toThrow(LlmError);
    expect(Date.now() - t0).toBeLessThan(5_000);
    await new Promise<void>((r) => srv.close(() => r()));
  }, 15_000);

  it("baseURL không phải URL → LlmError rõ ràng", async () => {
    await expect(
      chatCompletion({ baseURL: "không-phải-url", model: "m", apiKey: "k" }, HI),
    ).rejects.toThrow(/baseURL hỏng/);
  });
});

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
