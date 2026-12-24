import { describe, expect, it } from "vitest";
import { msg, parseMsg, isAllowedDirection, type AnyMsg } from "../src/protocol";
import { PROTOCOL_VERSION } from "../src/config";

describe("protocol envelope", () => {
  it("round-trips a message through JSON", () => {
    const m = msg("editor.saved", "extension", { name: "main.ts", lang: "typescript" });
    const parsed = parseMsg(JSON.stringify(m));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.msg.type).toBe("editor.saved");
      expect(parsed.msg.payload).toEqual({ name: "main.ts", lang: "typescript" });
      expect(parsed.msg.id).toBe(m.id);
    }
  });

  it("rejects invalid JSON", () => {
    expect(parseMsg("{nope").ok).toBe(false);
  });

  it("rejects version mismatch", () => {
    const bad = { ...msg("ping", "extension", {}), v: PROTOCOL_VERSION + 99 };
    const r = parseMsg(JSON.stringify(bad));
    expect(!r.ok && r.reason).toBe("VERSION_MISMATCH");
  });

  it("rejects unknown event type", () => {
    const bad = { ...msg("ping", "extension", {}), type: "hacker.attacked" };
    const r = parseMsg(JSON.stringify(bad));
    expect(!r.ok && r.reason).toBe("UNKNOWN_EVENT_TYPE");
  });

  it("rejects missing payload", () => {
    const bad = { ...msg("ping", "extension", {}) } as Record<string, unknown>;
    delete bad["payload"];
    const r = parseMsg(JSON.stringify(bad));
    expect(!r.ok && r.reason).toBe("MISSING_PAYLOAD");
  });
});

describe("direction table", () => {
  const asMsg = (type: string, from: "extension" | "companion"): AnyMsg =>
    ({ ...msg("ping", from, {}), type }) as AnyMsg;

  it("editor events allowed at companion", () => {
    expect(isAllowedDirection(asMsg("editor.saved", "extension"), "companion")).toBe(true);
  });
  it("user.activity allowed at companion", () => {
    expect(isAllowedDirection(asMsg("user.activity", "extension"), "companion")).toBe(true);
  });
  it("editor events rejected at extension side", () => {
    expect(isAllowedDirection(asMsg("editor.saved", "extension"), "extension")).toBe(false);
  });
  it("interaction events allowed at extension", () => {
    expect(isAllowedDirection(asMsg("interaction.clicked", "companion"), "extension")).toBe(true);
  });
  it("ai.ask chỉ đi extension→companion, ai.status chỉ đi companion→extension (M9)", () => {
    expect(isAllowedDirection(asMsg("ai.ask", "extension"), "companion")).toBe(true);
    expect(isAllowedDirection(asMsg("ai.ask", "companion"), "extension")).toBe(false);
    expect(isAllowedDirection(asMsg("ai.status", "companion"), "extension")).toBe(true);
    expect(isAllowedDirection(asMsg("ai.status", "extension"), "companion")).toBe(false);
  });
  it("ai.ask/ai.status được parseMsg chấp nhận", () => {
    const raw = JSON.stringify(msg("ai.status", "companion", { state: "thinking" }));
    const parsed = parseMsg(raw);
    expect(parsed.ok).toBe(true);
  });
  it("ping/pong bidirectional", () => {
    expect(isAllowedDirection(asMsg("ping", "companion"), "extension")).toBe(true);
    expect(isAllowedDirection(asMsg("pong", "extension"), "companion")).toBe(true);
  });
});
