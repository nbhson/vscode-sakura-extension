/**
 * Tests cho ai/mcp-client.ts (M9-02): read-only filtering, namespacing,
 * hub routing với transport giả (không spawn process thật).
 */
import { describe, expect, it } from "vitest";
import type { McpServerCfg } from "@codepet/shared";
import {
  extractToolText,
  isReadOnlyTool,
  McpHub,
  namespaced,
  parseHttpResponse,
  toToolDefs,
  toolAllowed,
  type McpTransport,
} from "../src/ai/mcp-client";

function fakeTransport(handlers: Record<string, (params?: unknown) => unknown>) {
  const requests: { method: string; params?: unknown }[] = [];
  const t: McpTransport & { requests: typeof requests; closed: boolean } = {
    requests,
    closed: false,
    async request(method, params) {
      requests.push({ method, params });
      const h = handlers[method];
      if (!h) throw new Error(`no handler: ${method}`);
      return h(params);
    },
    notify() {
      requests.push({ method: "notify" });
    },
    async close() {
      t.closed = true;
    },
    onClose() {
      /* fake không tự chết */
    },
  };
  return t;
}

const TOOLS_LIST = {
  tools: [
    { name: "get_issue", description: "lấy issue Jira", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "list_pullrequests", description: "liệt kê PR", annotations: { readOnlyHint: true } },
    { name: "transition_issue", description: "chuyển trạng thái", annotations: { readOnlyHint: false } },
    { name: "delete_repo", description: "không hint, tên write → heuristic chặn" },
    { name: "search_stuff", description: "không hint, tên read → heuristic cho qua" },
  ],
};

describe("helpers thuần", () => {
  it("namespaced: sanitize ký tự lạ, đúng prefix", () => {
    expect(namespaced("jira", "get_issue")).toBe("mcp__jira__get_issue");
    expect(namespaced("tempo worklog", "log/time")).toBe("mcp__tempo_worklog__log_time");
  });

  it("isReadOnlyTool: hint thắng; không hint → heuristic động từ ghi trong tên", () => {
    expect(isReadOnlyTool({ name: "x", annotations: { readOnlyHint: true } })).toBe(true);
    expect(isReadOnlyTool({ name: "get_issue", annotations: { readOnlyHint: false } })).toBe(false);
    // server nội bộ (tempo/bitbucket) KHÔNG gắn hint → heuristic:
    expect(isReadOnlyTool({ name: "tempo_get_worklogs" })).toBe(true);
    expect(isReadOnlyTool({ name: "tempo_preview_worklog" })).toBe(true);
    expect(isReadOnlyTool({ name: "jira_search_issues" })).toBe(true);
    expect(isReadOnlyTool({ name: "get_settings" })).toBe(true); // "set" ≠ "set_"
    expect(isReadOnlyTool({ name: "tempo_create_worklog" })).toBe(false);
    expect(isReadOnlyTool({ name: "tempo_update_worklog" })).toBe(false);
    expect(isReadOnlyTool({ name: "delete_repo" })).toBe(false);
    expect(isReadOnlyTool({ name: "merge_pull_request" })).toBe(false);
    expect(isReadOnlyTool({ name: "comment_on_pr" })).toBe(false);
    expect(isReadOnlyTool({ name: "manage_comment" })).toBe(false);
    // danh từ giữa tên không được chặn nhầm tool đọc:
    expect(isReadOnlyTool({ name: "get_pull_request_comments" })).toBe(true);
    expect(isReadOnlyTool({ name: "get_repo_commits" })).toBe(true);
    expect(isReadOnlyTool({ name: "list_pr_commits" })).toBe(true);
    expect(isReadOnlyTool({ name: "get_pull_request_merge_status" })).toBe(true);
  });

  it("toolAllowed: denyTools thắng allowTools thắng heuristic", () => {
    const t = { name: "tempo_get_worklogs" };
    expect(toolAllowed(t, {})).toBe(true);
    expect(toolAllowed(t, { denyTools: ["worklog"] })).toBe(false);
    expect(toolAllowed({ name: "tempo_create_worklog" }, { allowTools: ["create_worklog"] })).toBe(true);
    expect(
      toolAllowed({ name: "tempo_create_worklog" }, { allowTools: ["create"], denyTools: ["create"] }),
    ).toBe(false);
  });

  it("toToolDefs: map đúng tên namespace + description gắn nhãn server", () => {
    const defs = toToolDefs([{ server: "jira", name: "get_issue", description: "lấy issue" }]);
    expect(defs[0]).toEqual({
      type: "function",
      function: {
        name: "mcp__jira__get_issue",
        description: "[MCP jira] lấy issue",
        parameters: { type: "object", properties: {} },
      },
    });
  });

  it("extractToolText: ghép content text; isError → throw", () => {
    expect(
      extractToolText({ content: [{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }] }),
    ).toBe("a\nb");
    expect(extractToolText({ content: [] })).toBe("(empty result)");
    expect(() => extractToolText({ isError: true, content: [{ type: "text", text: "sai rồi" }] })).toThrow("sai rồi");
  });

  it("parseHttpResponse: JSON thẳng + SSE data lines", () => {
    expect(parseHttpResponse('{"result":{"ok":1}}')).toEqual({ result: { ok: 1 } });
    const sse = 'event: message\ndata: {"result":{"x":1}}\n\ndata: {"result":{"x":2}}\n\n';
    expect(parseHttpResponse(sse)).toEqual({ result: { x: 2 } }); // lấy message cuối
    expect(() => parseHttpResponse("garbage")).toThrow();
  });
});

describe("McpHub", () => {
  const CFGS: McpServerCfg[] = [
    { name: "jira", command: "mcp-atlassian" },
    { name: "bb", url: "https://bb.test/mcp" },
  ];

  it("connect: handshake đủ bước, chỉ giữ tool read-only", async () => {
    const transports: ReturnType<typeof fakeTransport>[] = [];
    const hub = new McpHub(CFGS, {
      transportFactory: (cfg) => {
        const t = fakeTransport({
          initialize: () => ({ protocolVersion: "2024-11-05" }),
          "tools/list": () => TOOLS_LIST,
        });
        transports.push(t);
        void cfg;
        return t;
      },
    });
    await hub.connect();

    const t0 = transports[0]!;
    expect(t0.requests.map((r) => r.method)).toEqual(["initialize", "notify", "tools/list"]);

    const tools = hub.tools();
    expect(tools.map((t) => `${t.server}/${t.name}`).sort()).toEqual([
      "bb/get_issue",
      "bb/list_pullrequests",
      "bb/search_stuff",
      "jira/get_issue",
      "jira/list_pullrequests",
      "jira/search_stuff",
    ]);
    // tool write (hint false + heuristic) bị loại; tool read không hint được qua
    expect(tools.some((t) => t.name === "transition_issue")).toBe(false);
    expect(tools.some((t) => t.name === "delete_repo")).toBe(false);
    expect(tools.some((t) => t.name === "search_stuff")).toBe(true);

    await hub.dispose();
    expect(transports.every((t) => t.closed)).toBe(true);
  });

  it("callTool: route đúng server + dùng tên GỐC (không namespace)", async () => {
    let callParams: unknown = null;
    const hub = new McpHub([CFGS[0]!], {
      transportFactory: () =>
        fakeTransport({
          initialize: () => ({}),
          "tools/list": () => TOOLS_LIST,
          "tools/call": (params) => {
            callParams = params;
            return { content: [{ type: "text", text: "ABC-1: In Progress" }] };
          },
        }),
    });
    await hub.connect();
    const out = await hub.callTool("mcp__jira__get_issue", { key: "ABC-1" });
    expect(out).toBe("ABC-1: In Progress");
    expect(callParams).toEqual({ name: "get_issue", arguments: { key: "ABC-1" } });
  });

  it("callTool tên lạ / tool write → throw, không đụng transport", async () => {
    const hub = new McpHub([CFGS[0]!], {
      transportFactory: () =>
        fakeTransport({ initialize: () => ({}), "tools/list": () => TOOLS_LIST }),
    });
    await hub.connect();
    await expect(hub.callTool("mcp__jira__transition_issue", {})).rejects.toThrow(/unknown tool/);
    await expect(hub.callTool("hack__x__y", {})).rejects.toThrow(/unknown tool/);
  });

  it("1 server chết lúc connect → server kia vẫn dùng được", async () => {
    const logs: string[] = [];
    const hub = new McpHub(CFGS, {
      log: (l) => logs.push(l),
      transportFactory: (cfg) => {
        if (cfg.name === "jira") throw new Error("spawn ENOENT");
        return fakeTransport({ initialize: () => ({}), "tools/list": () => TOOLS_LIST });
      },
    });
    await hub.connect();
    expect(logs.join("\n")).toContain("jira connect failed: spawn ENOENT");
    expect(hub.tools().every((t) => t.server === "bb")).toBe(true);
    expect(hub.tools().length).toBe(3);
  });
});
