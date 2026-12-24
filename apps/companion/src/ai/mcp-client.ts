/**
 * MCP client tối thiểu (M9-02) — JSON-RPC 2.0 qua stdio (spawn) hoặc
 * streamable-http (fetch). Pure Node, không import electron → test được với
 * transportFactory inject.
 *
 * READ-ONLY: hub chỉ giữ tool có `annotations.readOnlyHint === true` (chuẩn MCP);
 * tool ghi bị loại ngay từ tools/list nên LLM không thể gọi nhầm (M9-03 sẽ mở
 * khoá có kiểm soát với writeMode=propose).
 */
import { spawn, type ChildProcess } from "node:child_process";
import type { McpServerCfg } from "@codepet/shared";
import type { ToolDef } from "./llm";

const MCP_PROTOCOL_VERSION = "2024-11-05";
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RESTARTS = 2;

export interface McpTransport {
  request(method: string, params?: unknown): Promise<unknown>;
  notify(method: string, params?: unknown): void;
  close(): Promise<void>;
  onClose(cb: () => void): void;
}

export interface McpToolInfo {
  server: string;
  /** Tên gốc của tool trên server đó (chưa namespace). */
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpHubLike {
  connect(): Promise<void>;
  /** Tool read-only đã flatten từ mọi server connect thành công. */
  tools(): McpToolInfo[];
  /** Gọi tool theo tên namespace (mcp__server__tool) → text result cho LLM. */
  callTool(namespacedName: string, args: Record<string, unknown>): Promise<string>;
  dispose(): Promise<void>;
}

// ── helpers thuần (export để test) ─────────────────────────────────────────

/** Tên tool cho LLM API: chỉ [A-Za-z0-9_-], ≤64 ký tự. */
export function namespaced(server: string, tool: string): string {
  const clean = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 24);
  return `mcp__${clean(server)}__${clean(tool)}`;
}

/** Tool info → OpenAI function defs (hub đã lọc read-only trước khi gọi). */
export function toToolDefs(infos: McpToolInfo[]): ToolDef[] {
  return infos.map((t) => ({
    type: "function" as const,
    function: {
      name: namespaced(t.server, t.name),
      description: `[MCP ${t.server}] ${t.description ?? t.name}`.slice(0, 500),
      parameters: t.inputSchema ?? { type: "object", properties: {} },
    },
  }));
}

/**
 * Read-only gate (M9, user chốt KHÔNG quyền ghi):
 * 1. Server có gắn `annotations.readOnlyHint` (chuẩn MCP) → theo hint.
 * 2. Server KHÔNG gắn hint (thực tế: tempo/bitbucket nội bộ đều vậy) → heuristic:
 *    tên BẮT ĐẦU bằng động từ đọc (get/list/search/preview/validate/check…) → mở;
 *    còn lại chứa động từ ghi dưới dạng một từ nguyên (create/update/delete/merge/
 *    comment/transition…) → chặn. Chặn substring thô sẽ giết nhầm tool đọc như
 *    get_pull_request_comments / get_repo_commits ("comment"/"commit" là danh từ).
 * 3. Override thủ công per-server: denyTools chặn thêm, allowTools ép mở.
 */
const READ_PREFIX =
  /^(get|list|search|fetch|query|preview|validate|check|count|has|read|view|show|find|grep|describe|lookup|whoami)(_|$)/;
const WRITE_WORD = new Set([
  "create", "update", "upsert", "delete", "remove", "insert", "merge", "approve",
  "unapprove", "decline", "comment", "assign", "transition", "fork", "watch",
  "unwatch", "vote", "upload", "publish", "push", "commit", "edit", "modify",
  "rename", "close", "reopen", "resolve", "label", "link", "attach", "set",
  "add", "move", "manage", "share", "star", "subscribe", "cancel", "revoke",
]);

export function isReadOnlyTool(tool: {
  name: string;
  annotations?: { readOnlyHint?: boolean };
}): boolean {
  const hint = tool.annotations?.readOnlyHint;
  if (hint === true) return true;
  if (hint === false) return false;
  const name = tool.name.toLowerCase();
  if (READ_PREFIX.test(name)) return true;
  return !name.split(/[^a-z0-9]+/).some((seg) => WRITE_WORD.has(seg));
}

/** Gate cuối kèm override per-server (deny thắng allow). */
export function toolAllowed(
  tool: { name: string; annotations?: { readOnlyHint?: boolean } },
  cfg: { denyTools?: string[]; allowTools?: string[] },
): boolean {
  const name = tool.name.toLowerCase();
  if ((cfg.denyTools ?? []).some((d) => name.includes(d.toLowerCase()))) return false;
  if ((cfg.allowTools ?? []).some((a) => name.includes(a.toLowerCase()))) return true;
  return isReadOnlyTool(tool);
}

interface RpcTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean };
}

/** tools/call result → text: ghép các phần content type "text". */
export function extractToolText(result: unknown): string {
  const r = result as { content?: { type?: string; text?: string }[]; isError?: boolean };
  const text = (r?.content ?? [])
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text)
    .join("\n")
    .trim();
  if (r?.isError) throw new Error(text || "tool returned error");
  return text || "(empty result)";
}

// ── stdio transport ────────────────────────────────────────────────────────

export function createStdioTransport(cfg: McpServerCfg): McpTransport {
  if (!cfg.command) throw new Error(`MCP ${cfg.name}: thiếu command cho stdio transport`);
  const child: ChildProcess = spawn(cfg.command, cfg.args ?? [], {
    env: { ...process.env, ...(cfg.env ?? {}) },
    stdio: ["pipe", "pipe", "pipe"],
    // Windows spawn qua shell cho lệnh kiểu "mcp-atlassian" (cmd shim của pipx/npm).
    shell: process.platform === "win32",
  });

  let nextId = 1;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let buffer = "";
  let closeCb: (() => void) | null = null;
  let closed = false;

  const failAll = (why: string) => {
    for (const [, p] of pending) p.reject(new Error(why));
    pending.clear();
  };

  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    buffer += chunk;
    let nl: number;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let m: { id?: number; result?: unknown; error?: { message?: string } };
      try {
        m = JSON.parse(line);
      } catch {
        continue; // stderr trộn vào hoặc log rác — bỏ qua
      }
      if (typeof m.id !== "number") continue; // notification từ server — không xử lý
      const p = pending.get(m.id);
      if (!p) continue;
      pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message ?? "rpc error"));
      else p.resolve(m.result);
    }
  });
  child.stderr?.resume(); // nuốt log server, tránh pipe đầy
  const onExit = () => {
    if (closed) return;
    closed = true;
    failAll("transport closed");
    closeCb?.();
  };
  child.on("exit", onExit);
  child.on("error", (e) => {
    failAll(e.message);
    onExit();
  });

  return {
    request(method, params) {
      if (closed) return Promise.reject(new Error("transport closed"));
      const id = nextId++;
      const frame = JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`MCP request timeout: ${method}`));
        }, REQUEST_TIMEOUT_MS);
        pending.set(id, {
          resolve: (v) => {
            clearTimeout(timer);
            resolve(v);
          },
          reject: (e) => {
            clearTimeout(timer);
            reject(e);
          },
        });
        child.stdin?.write(frame, (e) => {
          if (e) {
            clearTimeout(timer);
            pending.delete(id);
            reject(e);
          }
        });
      });
    },
    notify(method, params) {
      if (!closed) child.stdin?.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
    },
    async close() {
      closed = true;
      failAll("closing");
      child.kill();
    },
    onClose(cb) {
      closeCb = cb;
    },
  };
}

// ── streamable-http transport ──────────────────────────────────────────────

/** Response có thể là JSON thẳng hoặc SSE (`data: {…}`) — parse cả hai. */
export function parseHttpResponse(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return JSON.parse(trimmed);
  let last: unknown = null;
  for (const line of trimmed.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    try {
      last = JSON.parse(data);
    } catch {
      /* keep last good */
    }
  }
  if (last === null) throw new Error("unparsable MCP http response");
  return last;
}

export function createHttpTransport(
  cfg: McpServerCfg,
  fetchImpl: typeof fetch = fetch,
): McpTransport {
  if (!cfg.url) throw new Error(`MCP ${cfg.name}: thiếu url cho http transport`);
  let sessionId: string | null = null;
  let nextId = 1;
  let closed = false;
  let closeCb: (() => void) | null = null;

  const rpc = async (payload: Record<string, unknown>): Promise<unknown> => {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(cfg.env ?? {}),
    };
    if (sessionId) headers["mcp-session-id"] = sessionId;
    const res = await fetchImpl(cfg.url!, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    const sid = res.headers.get("mcp-session-id");
    if (sid) sessionId = sid;
    if (res.status === 202) return undefined; // notification accepted
    if (!res.ok) throw new Error(`MCP http ${res.status}`);
    const text = await res.text();
    if (!text.trim()) return undefined;
    const body = parseHttpResponse(text) as {
      result?: unknown;
      error?: { message?: string };
    };
    if (body?.error) throw new Error(body.error.message ?? "rpc error");
    return body?.result;
  };

  return {
    async request(method, params) {
      if (closed) throw new Error("transport closed");
      return rpc({ jsonrpc: "2.0", id: nextId++, method, params });
    },
    notify(method, params) {
      if (!closed) void rpc({ jsonrpc: "2.0", method, params }).catch(() => undefined);
    },
    async close() {
      closed = true;
    },
    onClose(cb) {
      closeCb = cb;
      // http không có connection sống; onClose chỉ fire khi dispose.
      void closeCb;
    },
  };
}

// ── hub: nhiều server, namespace tool, auto-restart ───────────────────────

export type TransportFactory = (cfg: McpServerCfg) => McpTransport;

export const defaultTransportFactory: TransportFactory = (cfg) =>
  cfg.url ? createHttpTransport(cfg) : createStdioTransport(cfg);

interface ServerEntry {
  cfg: McpServerCfg;
  transport: McpTransport | null;
  tools: McpToolInfo[];
  restarts: number;
  disposing: boolean;
}

export class McpHub implements McpHubLike {
  private entries: ServerEntry[];
  private byName = new Map<string, { entry: ServerEntry; tool: McpToolInfo }>();
  private log: (line: string) => void;
  private transportFactory: TransportFactory;

  constructor(
    cfgs: McpServerCfg[],
    opts: { log?: (line: string) => void; transportFactory?: TransportFactory } = {},
  ) {
    this.log = opts.log ?? (() => undefined);
    this.transportFactory = opts.transportFactory ?? defaultTransportFactory;
    this.entries = cfgs.map((cfg) => ({ cfg, transport: null, tools: [], restarts: 0, disposing: false }));
  }

  /** Connect mọi server; server lỗi bị bỏ qua (log) — không chặn các server khác. */
  async connect(): Promise<void> {
    await Promise.all(this.entries.map((e) => this.connectEntry(e)));
  }

  private async connectEntry(entry: ServerEntry): Promise<void> {
    if (entry.disposing) return;
    try {
      const t = this.transportFactory(entry.cfg);
      entry.transport = t;
      t.onClose(() => this.onTransportClosed(entry));
      await t.request("initialize", {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "codepet-companion", version: "0.2.0" },
      });
      t.notify("notifications/initialized", {});
      const res = (await t.request("tools/list", {})) as { tools?: RpcTool[] };
      const all = res?.tools ?? [];
      entry.tools = all.filter((raw) => toolAllowed(raw, entry.cfg)).map((raw) => ({
        server: entry.cfg.name,
        name: raw.name,
        description: raw.description,
        inputSchema: raw.inputSchema,
      }));
      const blocked = all.length - entry.tools.length;
      this.log(
        `MCP ${entry.cfg.name}: ${entry.tools.length} tool read-only` +
          (blocked > 0 ? ` (${blocked} tool write bị chặn)` : ""),
      );
      this.reindex();
    } catch (e) {
      entry.transport = null;
      entry.tools = [];
      this.log(`MCP ${entry.cfg.name} connect failed: ${(e as Error).message}`);
    }
  }

  private onTransportClosed(entry: ServerEntry): void {
    if (entry.disposing) return;
    entry.transport = null;
    entry.tools = [];
    this.reindex();
    if (entry.restarts >= MAX_RESTARTS) {
      this.log(`MCP ${entry.cfg.name}: quá ${MAX_RESTARTS} lần restart — bỏ qua server này`);
      return;
    }
    entry.restarts++;
    this.log(`MCP ${entry.cfg.name}: transport chết, restart lần ${entry.restarts}…`);
    setTimeout(() => void this.connectEntry(entry), 2_000).unref?.();
  }

  private reindex(): void {
    this.byName.clear();
    for (const entry of this.entries) {
      for (const tool of entry.tools) {
        this.byName.set(namespaced(entry.cfg.name, tool.name), { entry, tool });
      }
    }
  }

  tools(): McpToolInfo[] {
    return this.entries.flatMap((e) => e.tools);
  }

  async callTool(namespacedName: string, args: Record<string, unknown>): Promise<string> {
    const hit = this.byName.get(namespacedName);
    if (!hit) throw new Error(`unknown tool: ${namespacedName}`);
    if (!hit.entry.transport) throw new Error(`MCP ${hit.entry.cfg.name} not connected`);
    const result = await hit.entry.transport.request("tools/call", {
      name: hit.tool.name,
      arguments: args,
    });
    return extractToolText(result);
  }

  async dispose(): Promise<void> {
    for (const e of this.entries) {
      e.disposing = true;
      try {
        await e.transport?.close();
      } catch {
        /* best effort */
      }
      e.transport = null;
      e.tools = [];
    }
    this.reindex();
  }
}
