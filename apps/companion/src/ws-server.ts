/**
 * CodePet Companion WebSocket server (PROTOCOL.md).
 * Pure Node module — no electron imports, so it is unit-testable (vitest).
 * Binds 127.0.0.1 only. Handshake: first frame must be `hello` with matching token.
 */
import { WebSocketServer, WebSocket } from "ws";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import {
  DEFAULT_WS_PORT,
  PORT_SCAN_RANGE,
  PROTOCOL_VERSION,
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_TIMEOUT_MS,
  portFilePath,
  msg,
  parseMsg,
  isAllowedDirection,
  type AnyMsg,
} from "@codepet/shared";

export interface CompanionServerOptions {
  /** User home; port.json is written to ~/.codepet/port.json (0600). */
  homeDir?: string;
  /** preferPort = 0 → OS-assigned ephemeral port (tests). */
  preferPort?: number;
  version?: string;
  writePortFile?: boolean;
}

export interface CompanionServerHandle {
  port: number;
  token: string;
  broadcast(m: AnyMsg): void;
  onMessage(cb: (m: AnyMsg, reply: (m: AnyMsg) => void) => void): void;
  clientCount(): number;
  /**
   * Mốc thời gian (ms epoch) lần cuối còn client ĐÃ XÁC THỰC; 0 = chưa từng có.
   * Orphan guard ở main.ts so mốc này với now để tự thoát khi extension chết
   * mà không kịp gửi `companion.quit`.
   */
  lastAuthedAt(): number;
  close(): Promise<void>;
}

interface Client {
  ws: WebSocket;
  authed: boolean;
  lastSeen: number;
}

function listen(host: string, port: number): Promise<{ wss: WebSocketServer; port: number }> {
  return new Promise((resolve, reject) => {
    const wss = new WebSocketServer({ host, port });
    wss.once("listening", () => {
      const addr = wss.address();
      const realPort = typeof addr === "object" && addr ? addr.port : port;
      resolve({ wss, port: realPort });
    });
    wss.once("error", reject);
  });
}

export async function startCompanionServer(
  opts: CompanionServerOptions = {},
): Promise<CompanionServerHandle> {
  const prefer = opts.preferPort ?? DEFAULT_WS_PORT;
  const homeDir = opts.homeDir ?? process.env.HOME ?? process.env.USERPROFILE ?? ".";
  const version = opts.version ?? "0.1.0";

  let wss: WebSocketServer | null = null;
  let port = 0;
  if (prefer === 0) {
    ({ wss, port } = await listen("127.0.0.1", 0));
  } else {
    for (let p = prefer; p < prefer + PORT_SCAN_RANGE; p++) {
      try {
        ({ wss, port } = await listen("127.0.0.1", p));
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE") throw e;
      }
    }
  }
  if (!wss) throw new Error(`codepet: no free port in ${prefer}..${prefer + PORT_SCAN_RANGE - 1}`);

  const token = randomBytes(32).toString("hex");
  const portFile = portFilePath(homeDir);
  if (opts.writePortFile ?? true) {
    mkdirSync(dirname(portFile), { recursive: true, mode: 0o700 });
    writeFileSync(
      portFile,
      JSON.stringify({ port, token, pid: process.pid, startedAt: Date.now(), version }),
      { mode: 0o600 },
    );
  }

  const clients = new Map<WebSocket, Client>();
  let messageCb: ((m: AnyMsg, reply: (m: AnyMsg) => void) => void) | null = null;
  /** Mốc cuối còn client đã xác thực — xem `CompanionServerHandle.lastAuthedAt`. */
  let lastAuthedAt = 0;

  const send = (ws: WebSocket, m: AnyMsg) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
  };
  const sendError = (ws: WebSocket, code: string) =>
    send(ws, msg("error", "companion", { code }));

  wss.on("connection", (ws) => {
    const client: Client = { ws, authed: false, lastSeen: Date.now() };
    clients.set(ws, client);
    const helloTimer = setTimeout(() => {
      if (!client.authed) {
        sendError(ws, "HELLO_TIMEOUT");
        ws.close();
      }
    }, 5_000);

    ws.on("message", (data) => {
      client.lastSeen = Date.now();
      const parsed = parseMsg(String(data));
      if (!parsed.ok) {
        sendError(ws, parsed.reason);
        return;
      }
      const m = parsed.msg;

      if (!client.authed) {
        if (m.type !== "hello" || m.payload.token !== token) {
          sendError(ws, "AUTH_FAILED");
          ws.close();
          return;
        }
        client.authed = true;
        lastAuthedAt = Date.now();
        clearTimeout(helloTimer);
        send(ws, msg("hello.ack", "companion", { companionVersion: version, protocol: PROTOCOL_VERSION }));
        send(ws, msg("status", "companion", { state: "idle", overlayVisible: true, port }));
        return;
      }

      if (!isAllowedDirection(m, "companion")) {
        sendError(ws, "DIRECTION_VIOLATION");
        return;
      }
      if (m.type === "ping") {
        send(ws, msg("pong", "companion", {} as never));
        return;
      }
      if (m.type === "pong") return;

      messageCb?.(m, (reply) => send(ws, reply));
    });

    ws.on("close", () => {
      clearTimeout(helloTimer);
      clients.delete(ws);
    });
    ws.on("error", () => ws.close());
  });

  const heartbeat = setInterval(() => {
    const now = Date.now();
    for (const [ws, c] of [...clients]) {
      if (!c.authed) continue;
      if (now - c.lastSeen > HEARTBEAT_TIMEOUT_MS) {
        ws.terminate();
        clients.delete(ws);
        continue;
      }
      lastAuthedAt = now; // client authed còn sống (heartbeat 5s) → gia hạn orphan guard
      send(ws, msg("ping", "companion", {} as never));
    }
  }, HEARTBEAT_INTERVAL_MS);

  return {
    port,
    token,
    broadcast(m) {
      for (const c of clients.values()) send(c.ws, m);
    },
    onMessage(cb) {
      messageCb = cb;
    },
    clientCount() {
      return clients.size;
    },
    lastAuthedAt() {
      return lastAuthedAt;
    },
    async close() {
      clearInterval(heartbeat);
      for (const c of clients.values()) c.ws.close();
      clients.clear();
      await new Promise<void>((res) => wss!.close(() => res()));
      if (opts.writePortFile ?? true) {
        try {
          rmSync(portFile);
        } catch {
          /* already gone */
        }
      }
    },
  };
}
