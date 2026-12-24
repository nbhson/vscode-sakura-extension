import { afterAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { msg, parseMsg, type AnyMsg } from "@codepet/shared";
import { startCompanionServer } from "../src/ws-server";

const server = await startCompanionServer({ preferPort: 0, writePortFile: false });
afterAll(async () => {
  await server.close();
});

function connect(): Promise<{ ws: WebSocket; next: (filter?: (m: AnyMsg) => boolean) => Promise<AnyMsg> }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}`);
    const queue: AnyMsg[] = [];
    const waiters: Array<{ test: (m: AnyMsg) => boolean; res: (m: AnyMsg) => void }> = [];
    ws.on("message", (d) => {
      const p = parseMsg(String(d));
      if (!p.ok) return;
      const idx = waiters.findIndex((w) => w.test(p.msg));
      if (idx >= 0) waiters.splice(idx, 1)[0]!.res(p.msg);
      else queue.push(p.msg);
    });
    const next = (filter?: (m: AnyMsg) => boolean) =>
      new Promise<AnyMsg>((res) => {
        const test = filter ?? (() => true);
        const qi = queue.findIndex(test);
        if (qi >= 0) res(queue.splice(qi, 1)[0]!);
        else waiters.push({ test, res });
      });
    ws.on("open", () => resolve({ ws, next }));
  });
}

describe("ws-server handshake", () => {
  it("rejects non-hello first message", async () => {
    const { ws, next } = await connect();
    ws.send(JSON.stringify(msg("editor.saved", "extension", { name: "a.ts", lang: "ts" })));
    const err = await next((m) => m.type === "error");
    expect(err.payload).toMatchObject({ code: "AUTH_FAILED" });
    ws.close();
  });

  it("rejects wrong token", async () => {
    const { ws, next } = await connect();
    ws.send(JSON.stringify(msg("hello", "extension", { token: "WRONG", extVersion: "0.0.0", vscodeVersion: "1.96", platform: "darwin" })));
    const err = await next((m) => m.type === "error");
    expect(err.payload).toMatchObject({ code: "AUTH_FAILED" });
    ws.close();
  });

  it("completes hello → hello.ack + status", async () => {
    const { ws, next } = await connect();
    ws.send(JSON.stringify(msg("hello", "extension", { token: server.token, extVersion: "0.1.0", vscodeVersion: "1.96", platform: "darwin" })));
    const ack = await next((m) => m.type === "hello.ack");
    expect(ack.payload).toMatchObject({ protocol: 1 });
    const st = await next((m) => m.type === "status");
    expect(st.payload).toMatchObject({ state: "idle", port: server.port });
    ws.close();
  });
});

describe("ws-server messaging", () => {
  it("routes editor events to onMessage and answers ping with pong", async () => {
    const received: AnyMsg[] = [];
    server.onMessage((m, reply) => {
      received.push(m);
      if (m.type === "build.result") reply(msg("interaction.stateChanged", "companion", { from: "idle", to: "celebrate", reason: "build.ok" }));
    });
    const { ws, next } = await connect();
    ws.send(JSON.stringify(msg("hello", "extension", { token: server.token, extVersion: "0.1.0", vscodeVersion: "1.96", platform: "darwin" })));
    await next((m) => m.type === "hello.ack");

    ws.send(JSON.stringify(msg("build.result", "extension", { ok: true })));
    const reply = await next((m) => m.type === "interaction.stateChanged");
    expect(reply.payload).toMatchObject({ to: "celebrate" });
    expect(received.some((m) => m.type === "build.result")).toBe(true);

    ws.send(JSON.stringify(msg("ping", "extension", {} as never)));
    const pong = await next((m) => m.type === "pong");
    expect(pong.from).toBe("companion");
    ws.close();
  });

  it("rejects companion-side events sent by extension (direction table)", async () => {
    const { ws, next } = await connect();
    ws.send(JSON.stringify(msg("hello", "extension", { token: server.token, extVersion: "0.1.0", vscodeVersion: "1.96", platform: "darwin" })));
    await next((m) => m.type === "hello.ack");
    ws.send(JSON.stringify(msg("interaction.clicked", "extension", { where: "head", pos: { x: 1, y: 2 } })));
    const err = await next((m) => m.type === "error");
    expect(err.payload).toMatchObject({ code: "DIRECTION_VIOLATION" });
    ws.close();
  });
});

describe("ws-server lastAuthedAt (orphan guard)", () => {
  it("REGRESSION: 0 khi chưa ai auth; >0 sau hello.ack; giữ nguyên mốc khi client rời đi", async () => {
    // Bug thật 2026-12-24: tắt VS Code đột ngột → frame companion.quit rớt →
    // companion mồ côi sống mãi. main.ts watchdog cần mốc "lần cuối còn client
    // xác thực" để tự thoát sau 120s vắng khách.
    const s2 = await startCompanionServer({ preferPort: 0, writePortFile: false });
    try {
      expect(s2.lastAuthedAt()).toBe(0); // chưa từng có client auth
      const ws = new WebSocket(`ws://127.0.0.1:${s2.port}`);
      await new Promise<void>((res) => ws.on("open", () => res()));
      ws.send(
        JSON.stringify(
          msg("hello", "extension", { token: s2.token, extVersion: "0.1.0", vscodeVersion: "1.96", platform: "win32" }),
        ),
      );
      await new Promise<void>((res) =>
        ws.on("message", (d) => {
          const p = parseMsg(String(d));
          if (p.ok && p.msg.type === "hello.ack") res();
        }),
      );
      const atAuth = s2.lastAuthedAt();
      expect(atAuth).toBeGreaterThan(0);
      // Client disconnect (VS Code bị kill) → mốc KHÔNG reset về 0 — watchdog
      // đo "đã bao lâu kể từ lần cuối còn khách" bằng chính mốc này.
      ws.close();
      await new Promise((r) => setTimeout(r, 50));
      expect(s2.clientCount()).toBe(0);
      expect(s2.lastAuthedAt()).toBe(atAuth);
    } finally {
      await s2.close();
    }
  });
});
