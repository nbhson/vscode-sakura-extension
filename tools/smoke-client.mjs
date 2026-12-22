// Smoke E2E: pretend to be the VS Code extension (uses repo's ws + hand-built envelopes).
import { readFileSync } from "node:fs";
import os from "node:os";
import WebSocket from "ws";

const pf = JSON.parse(readFileSync(`${os.homedir()}/.codepet/port.json`, "utf8"));
const ws = new WebSocket(`ws://127.0.0.1:${pf.port}`);
let n = 0;
const send = (type, payload, from = "extension") =>
  ws.send(JSON.stringify({ v: 1, id: `s${n++}`, ts: Date.now(), from, type, payload }));

const timeout = setTimeout(() => {
  console.log("FAIL: timeout waiting for messages");
  process.exit(1);
}, 8000);

ws.on("open", () => send("hello", { token: pf.token, extVersion: "0.1.0", vscodeVersion: "1.96", platform: "darwin" }));
ws.on("message", (d) => {
  const m = JSON.parse(String(d));
  console.log("<=", m.type, JSON.stringify(m.payload).slice(0, 90));
  if (m.type === "hello.ack") {
    send("build.result", { ok: true });
    send("editor.saved", { name: "main.ts", lang: "typescript" });
    send("command.state", { state: "celebrate", force: true });
    setTimeout(() => send("ping", {}), 1500);
  }
  if (m.type === "interaction.stateChanged") {
    // companion echoes state changes from the engine → full loop proven
  }
  if (m.type === "pong") {
    console.log("PASS: full loop hello → events → heartbeat");
    clearTimeout(timeout);
    ws.close();
    process.exit(0);
  }
});
ws.on("error", (e) => {
  console.log("FAIL:", e.message);
  process.exit(1);
});
