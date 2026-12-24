/**
 * Tests cho ai/agent.ts (M9): digest buffer, milestone trigger, cooldown,
 * SKIP handling, ask flow, MCP tools wiring, error isolation (pool thoại cũ
 * không bị ảnh hưởng — agent im lặng khi LLM lỗi).
 */
import { describe, expect, it, vi } from "vitest";
import { msg, type AiSettings, type AnyMsg } from "@codepet/shared";
import { AiAgent, type AiState } from "../src/ai/agent";
import type { ChatMessage, LlmConfig, ToolDef, ToolExecutor } from "../src/ai/llm";
import type { McpHubLike, McpToolInfo } from "../src/ai/mcp-client";

const AI_CFG: AiSettings = {
  enabled: true,
  baseURL: "https://api.test/v1",
  model: "test-model",
  apiKey: "sk-x",
  digestSeconds: 300,
  mcpServers: [],
};

interface Harness {
  agent: AiAgent;
  said: { text: string; ms?: number }[];
  statuses: { state: AiState; note?: string }[];
  logs: string[];
  llmCalls: { cfg: LlmConfig; messages: ChatMessage[]; tools?: ToolDef[]; executor?: ToolExecutor }[];
  llmReply: (v: string | Error) => void;
  advance: (ms: number) => void;
}

function makeHarness(llmImpl?: (msgs: ChatMessage[]) => string): Harness {
  const said: Harness["said"] = [];
  const statuses: Harness["statuses"] = [];
  const logs: string[] = [];
  const llmCalls: Harness["llmCalls"] = [];
  let reply: string | Error = "câu thoại AI";
  let now = 1_000_000;

  const agent = new AiAgent({
    say: (text, ms_) => said.push({ text, ms: ms_ }),
    status: (state, note) => statuses.push({ state, note }),
    log: (l) => logs.push(l),
    now: () => now,
    llm: async (_cfg, messages, tools, executor) => {
      llmCalls.push({ cfg: _cfg, messages, tools, executor });
      if (reply instanceof Error) throw reply;
      return llmImpl ? llmImpl(messages) : reply;
    },
  });

  return {
    agent,
    said,
    statuses,
    logs,
    llmCalls,
    llmReply: (v) => (reply = v),
    advance: (ms_) => (now += ms_),
  };
}

const saved = (name = "a.ts") => msg("editor.saved", "extension", { name, lang: "ts" }) as AnyMsg;
const committed = (files = 3) => msg("git.committed", "extension", { files, hash: "abcdef1234567" }) as AnyMsg;

describe("AiAgent — bật/tắt", () => {
  it("chưa configure / enabled=false → không gọi LLM", async () => {
    const h = makeHarness();
    h.agent.onEvent(saved());
    await h.agent.digestNow();
    expect(h.llmCalls.length).toBe(0);

    h.agent.configure({ ...AI_CFG, enabled: false });
    h.agent.onEvent(saved());
    await h.agent.digestNow();
    expect(h.llmCalls.length).toBe(0);
  });

  it("thiếu baseURL/model → coi như tắt", async () => {
    const h = makeHarness();
    h.agent.configure({ ...AI_CFG, model: "" });
    h.agent.onEvent(saved());
    await h.agent.digestNow();
    expect(h.llmCalls.length).toBe(0);
  });
});

describe("AiAgent — digest", () => {
  it("gom event trùng thành (×n), nói câu LLM, xoá buffer sau digest", async () => {
    const h = makeHarness();
    h.agent.configure(AI_CFG);
    h.agent.onEvent(saved("a.ts"));
    h.agent.onEvent(saved("a.ts"));
    h.agent.onEvent(msg("problems.count", "extension", { errors: 2, warnings: 1 }));
    expect(h.agent.renderDigest()).toContain("save a.ts (ts) (×2)");
    expect(h.agent.renderDigest()).toContain("problems: 2 lỗi, 1 cảnh báo");

    await h.agent.digestNow();
    expect(h.llmCalls.length).toBe(1);
    expect(h.said).toEqual([{ text: "câu thoại AI", ms: 6_500 }]);
    expect(h.agent.renderDigest()).toBe(""); // buffer đã tiêu hoá

    // Digest rỗng → không gọi LLM nữa
    await h.agent.digestNow();
    expect(h.llmCalls.length).toBe(1);
  });

  it("LLM trả SKIP → im lặng, không say", async () => {
    const h = makeHarness();
    h.agent.configure(AI_CFG);
    h.llmReply("SKIP");
    h.agent.onEvent(saved());
    await h.agent.digestNow();
    expect(h.said.length).toBe(0);
    expect(h.statuses.at(-1)).toEqual({ state: "idle" });
  });

  it("bỏ qua event ồn (editor.active, idle.tick, user.activity)", async () => {
    const h = makeHarness();
    h.agent.configure(AI_CFG);
    h.agent.onEvent(msg("editor.active", "extension", { name: "x.ts", lang: "ts" }));
    h.agent.onEvent(msg("idle.tick", "extension", { seconds: 60 }));
    h.agent.onEvent(msg("user.activity", "extension", { kind: "scroll" }));
    expect(h.agent.renderDigest()).toBe("");
  });
});

describe("AiAgent — milestone + cooldown", () => {
  it("git.committed trigger LLM ngay không đợi timer", async () => {
    const h = makeHarness();
    h.agent.configure(AI_CFG);
    h.agent.onEvent(committed(5));
    await vi.waitFor(() => expect(h.llmCalls.length).toBe(1));
    const userMsg = h.llmCalls[0]!.messages.at(-1)!.content;
    expect(userMsg).toContain("commit 5 file (abcdef1)");
  });

  it("build OK không trigger ngay (chỉ vào buffer); build FAIL thì có", async () => {
    const h = makeHarness();
    h.agent.configure(AI_CFG);
    h.agent.onEvent(msg("build.result", "extension", { ok: true }));
    await new Promise((r) => setTimeout(r, 10));
    expect(h.llmCalls.length).toBe(0);

    h.advance(60_000); // qua cooldown
    h.agent.onEvent(msg("build.result", "extension", { ok: false, exitCode: 1 }));
    await vi.waitFor(() => expect(h.llmCalls.length).toBe(1));
    expect(h.llmCalls[0]!.messages.at(-1)!.content).toContain("build FAILED (exit 1)");
  });

  it("2 milestone sát nhau → chỉ 1 lần gọi (cooldown 45s)", async () => {
    const h = makeHarness();
    h.agent.configure(AI_CFG);
    h.agent.onEvent(committed(1));
    await vi.waitFor(() => expect(h.llmCalls.length).toBe(1));
    h.agent.onEvent(committed(2));
    await new Promise((r) => setTimeout(r, 10));
    expect(h.llmCalls.length).toBe(1);

    h.advance(46_000);
    h.agent.onEvent(committed(3));
    await vi.waitFor(() => expect(h.llmCalls.length).toBe(2));
  });
});

describe("AiAgent — ask", () => {
  it("ask bỏ qua cooldown + buffer rỗng, prompt chứa câu hỏi", async () => {
    const h = makeHarness();
    h.agent.configure(AI_CFG);
    await h.agent.ask("PR nào đang chờ review?");
    expect(h.llmCalls.length).toBe(1);
    expect(h.llmCalls[0]!.messages.at(-1)!.content).toContain("PR nào đang chờ review?");
    expect(h.said[0]?.text).toBe("câu thoại AI");
  });

  it("ask khi AI tắt → nói câu nhắc bật, không gọi LLM", async () => {
    const h = makeHarness();
    await h.agent.ask("hello?");
    expect(h.llmCalls.length).toBe(0);
    expect(h.said[0]?.text).toContain("chưa bật");
  });
});

describe("AiAgent — lỗi LLM", () => {
  it("LLM ném lỗi → status error, KHÔNG say (pool thoại cũ vẫn chạy)", async () => {
    const h = makeHarness();
    h.agent.configure(AI_CFG);
    h.llmReply(new Error("mạng die"));
    h.agent.onEvent(saved());
    await h.agent.digestNow();
    expect(h.said.length).toBe(0);
    expect(h.statuses.at(-1)).toEqual({ state: "error", note: "mạng die" });
    expect(h.logs.join("\n")).toContain("LLM digest failed");
  });
});

describe("AiAgent — MCP wiring", () => {
  function fakeHub(toolsList: McpToolInfo[]): McpHubLike & { called: { name: string; args: Record<string, unknown> }[] } {
    const called: { name: string; args: Record<string, unknown> }[] = [];
    return {
      called,
      connect: async () => undefined,
      tools: () => toolsList,
      callTool: async (name, args) => {
        called.push({ name, args });
        return `result of ${name}`;
      },
      dispose: async () => undefined,
    };
  }

  it("hub tools → ToolDefs namespace mcp__server__tool, executor gọi đúng hub", async () => {
    let hub: ReturnType<typeof fakeHub> | null = null;
    const h = makeHarness();
    const agent = new AiAgent({
      say: () => undefined,
      status: () => undefined,
      log: () => undefined,
      now: () => 1_000_000,
      hubFactory: (cfgs, _log) => {
        hub = fakeHub([{ server: cfgs[0]!.name, name: "get_issue", description: "lấy issue" }]);
        return hub;
      },
      llm: async (_cfg, _msgs, tools, executor) => {
        expect(tools?.[0]?.function.name).toBe("mcp__jira__get_issue");
        expect(tools?.[0]?.function.description).toContain("[MCP jira]");
        // Giả lập model gọi tool qua executor
        const out = await executor!("mcp__jira__get_issue", '{"key":"ABC-9"}');
        expect(out).toBe("result of mcp__jira__get_issue");
        return "ABC-9 xong rồi";
      },
    });
    agent.configure({ ...AI_CFG, mcpServers: [{ name: "jira", command: "mcp-atlassian" }] });
    await vi.waitFor(() => expect(hub).not.toBeNull());
    await agent.ask("ABC-9 sao rồi?");
    expect(hub!.called).toEqual([{ name: "mcp__jira__get_issue", args: { key: "ABC-9" } }]);
    void h;
  });

  it("configure tắt giữa chừng → dispose hub", async () => {
    let disposed = false;
    const agent = new AiAgent({
      say: () => undefined,
      status: () => undefined,
      log: () => undefined,
      hubFactory: () => ({
        connect: async () => undefined,
        tools: () => [],
        callTool: async () => "",
        dispose: async () => {
          disposed = true;
        },
      }),
    });
    agent.configure({ ...AI_CFG, mcpServers: [{ name: "bb", url: "https://x/mcp" }] });
    await new Promise((r) => setTimeout(r, 5));
    agent.configure(null);
    expect(disposed).toBe(true);
  });

  it("REGRESSION: payload bán phần (ai=undefined, vd bounds watcher) KHÔNG tắt agent", async () => {
    const h = makeHarness();
    h.agent.configure(AI_CFG);
    h.agent.configure(undefined); // command.settings { vscodeBounds } không có field ai
    h.agent.onEvent(saved());
    await h.agent.digestNow();
    expect(h.llmCalls.length).toBe(1); // agent vẫn sống
    // còn null = tắt thật
    h.agent.configure(null);
    h.agent.onEvent(saved());
    await h.agent.digestNow();
    expect(h.llmCalls.length).toBe(1);
  });
});
