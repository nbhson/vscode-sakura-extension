/**
 * Tests cho health/coach.ts (M10): bộ đếm nhắc theo phút, phát hiện ngồi/rời bàn
 * qua user.activity + idle.tick, ưu tiên stand > water > stretch > eye, MIN_GAP
 * chống dồn dập, thoại LLM → fallback pool tĩnh, semantics configure(undefined)
 * = payload bán phần (giống AiAgent — bug M9 không được lặp lại).
 *
 * `sit()` mô phỏng user ngồi gõ thật: mỗi phút một event và CHỜ một nhịp
 * macrotask — vì coach tự đánh nhịp theo event (tick cơ hội, không phụ thuộc
 * setInterval vốn bị nghi không nổ trong Electron main), nên đến hạn là nhắc
 * ngay trong lúc sit(), không cần gọi tickNow() bằng tay.
 */
import { describe, expect, it } from "vitest";
import { msg, type AnyMsg, type HealthSettings } from "@codepet/shared";
import {
  AWAY_MS,
  LONG_AWAY_MS,
  HealthCoach,
  STATIC_LINES,
} from "../src/health/coach";
import type { ChatMessage } from "../src/ai/llm";

const H = (over: Partial<HealthSettings> = {}): HealthSettings => ({
  enabled: true,
  waterMinutes: 45,
  standMinutes: 60,
  stretchMinutes: 30,
  eyeMinutes: 20,
  ...over,
});

const ONLY_WATER = { waterMinutes: 1, standMinutes: 0, stretchMinutes: 0, eyeMinutes: 0 };

interface Harness {
  coach: HealthCoach;
  said: string[];
  logs: string[];
  llmCalls: ChatMessage[][];
  llmReply: (v: string | Error) => void;
  /** LLM treo vĩnh viễn (không settle) — tái hiện bug gateway ngâm response. */
  llmHang: () => void;
  advance: (ms: number) => void;
  /**
   * Ngồi làm việc liên tục N phút (mỗi phút 1 user.activity — như thật), chờ
   * một nhịp macrotask mỗi phút để tick cơ hội settle. `flushMs` > 0 khi cần
   * chờ deadline LLM thật (test llmHang).
   */
  sit: (minutes: number, flushMs?: number) => Promise<void>;
  /** Thứ tự các loại nhắc đã nói, suy từ log: ["stand","water",…]. */
  fired: () => string[];
  withProvider: () => void;
}

function makeHarness(): Harness {
  const said: string[] = [];
  const logs: string[] = [];
  const llmCalls: ChatMessage[][] = [];
  let reply: string | Error = "câu LLM";
  let hang = false;
  let now = 10_000_000;
  let provider = false;

  const coach = new HealthCoach({
    say: (text) => said.push(text),
    log: (l) => logs.push(l),
    now: () => now,
    llmDeadlineMs: 40, // test không chờ 25s thật
    llmConfig: () => (provider ? { baseURL: "https://x/v1", model: "m", apiKey: "k" } : null),
    llm: async (_cfg, messages) => {
      llmCalls.push(messages);
      if (hang) return new Promise<string>(() => {});
      if (reply instanceof Error) throw reply;
      return reply;
    },
  });

  return {
    coach,
    said,
    logs,
    llmCalls,
    llmReply: (v) => {
      hang = false;
      reply = v;
    },
    llmHang: () => (hang = true),
    advance: (ms_) => (now += ms_),
    sit: async (minutes, flushMs = 0) => {
      for (let i = 0; i < minutes; i++) {
        now += 60_000;
        coach.onEvent(msg("user.activity", "extension", { kind: "typing" }) as AnyMsg);
        await new Promise((r) => setTimeout(r, flushMs));
      }
    },
    // Log nhắc có dạng "health <kind>: <câu>"; log chẩn đoán là "health: …".
    fired: () =>
      logs
        .filter((l) => l.startsWith("health "))
        .map((l) => l.slice("health ".length).split(":")[0]!),
    withProvider: () => (provider = true),
  };
}

const typing = () => msg("user.activity", "extension", { kind: "typing" }) as AnyMsg;
const idle = (seconds: number) => msg("idle.tick", "extension", { seconds }) as AnyMsg;
const MIN = 60_000;

describe("HealthCoach — bật/tắt + semantics payload bán phần", () => {
  it("chưa configure → tick không nói gì", async () => {
    const h = makeHarness();
    h.coach.onEvent(typing());
    await h.coach.tickNow();
    expect(h.said.length).toBe(0);
  });

  it("enabled=false / configure(null) → tắt", async () => {
    const h = makeHarness();
    h.coach.configure(H({ enabled: false }));
    h.coach.onEvent(typing());
    h.advance(120 * MIN);
    await h.coach.tickNow();
    expect(h.said.length).toBe(0);
  });

  it("REGRESSION: configure(undefined) = payload bán phần → giữ nguyên coach", async () => {
    const h = makeHarness();
    h.coach.configure(H(ONLY_WATER));
    h.coach.configure(undefined); // bounds watcher gửi {vscodeBounds} không có health
    h.coach.onEvent(typing());
    await h.sit(2);
    expect(h.said.length).toBe(1); // vẫn hoạt động
    h.coach.configure(null); // null mới là tắt thật
    h.advance(60 * MIN);
    await h.coach.tickNow();
    expect(h.said.length).toBe(1);
  });
});

describe("HealthCoach — bộ đếm nhắc", () => {
  it("chưa có hoạt động nào → không đoán mò, im lặng", async () => {
    const h = makeHarness();
    h.coach.configure(H());
    h.advance(120 * MIN);
    await h.coach.tickNow();
    expect(h.said.length).toBe(0);
    expect(h.logs.some((l) => l.includes("chưa thấy hoạt động"))).toBe(true);
  });

  it("REGRESSION: tick cơ hội theo event — không cần setInterval vẫn nhắc đúng hạn", async () => {
    // Electron main từng bị nghi không chạy timer unref (probe 300s: không một
    // tick nào). Coach phải tự đánh nhịp bằng event thật (user.activity ~1 lần/giây).
    const h = makeHarness();
    h.coach.configure(H(ONLY_WATER));
    h.coach.onEvent(typing());
    await h.sit(2); // CHỈ gửi event — không gọi tickNow() lần nào
    expect(h.said.length).toBe(1);
    expect(h.fired()).toEqual(["water"]);
  });

  it("water: chưa đủ phút → im lặng; đủ phút → nhắc (pool tĩnh khi thiếu provider)", async () => {
    const h = makeHarness();
    h.coach.configure(H({ waterMinutes: 45, standMinutes: 0, stretchMinutes: 0, eyeMinutes: 0 }));
    h.coach.onEvent(typing());
    await h.sit(30);
    expect(h.said.length).toBe(0);
    await h.sit(20); // tổng 50 phút → nhắc ở phút 45
    expect(h.said.length).toBe(1);
    expect(STATIC_LINES.water).toContain(h.said[0]);
  });

  it("stand: ngồi liên tục quá standMinutes → nhắc đứng, ưu tiên trước water; reset mạch ngồi", async () => {
    const h = makeHarness();
    h.coach.configure(H({ waterMinutes: 65, standMinutes: 60, stretchMinutes: 0, eyeMinutes: 0 }));
    h.coach.onEvent(typing());
    await h.sit(61);
    expect(h.fired()).toEqual(["stand"]); // ưu tiên đứng dù water cũng sắp tới hạn
    // stand vừa reset mạch ngồi + MIN_GAP → phút sau không nhắc tiếp
    await h.sit(1);
    expect(h.said.length).toBe(1);
    // qua MIN_GAP và tới hạn water (65p) → nhắc nước; mạch ngồi mới 5p nên không stand lại
    await h.sit(5);
    expect(h.fired()).toEqual(["stand", "water"]);
  });

  it("MIN_GAP: đến hạn liên tục cũng chỉ nhắc mỗi 4 phút, mỗi lần 1 câu", async () => {
    const h = makeHarness();
    h.coach.configure(H(ONLY_WATER)); // water 1 phút → lúc nào cũng "quá hạn"
    h.coach.onEvent(typing());
    await h.sit(10);
    expect(h.fired()).toEqual(["water", "water", "water"]); // phút 1, 5, 9
    await h.coach.tickNow();
    expect(h.said.length).toBe(3); // chưa qua MIN_GAP → không nhắc thêm
  });

  it("interval = 0 → tắt loại đó (tick vẫn chạy, log chẩn đoán 'chưa tới hạn')", async () => {
    const h = makeHarness();
    h.coach.configure(H({ waterMinutes: 0, standMinutes: 0, stretchMinutes: 0, eyeMinutes: 0 }));
    h.coach.onEvent(typing());
    await h.sit(120); // ngồi 2 tiếng
    expect(h.said.length).toBe(0);
    expect(h.logs.some((l) => l.includes("chưa tới hạn"))).toBe(true);
  });

  it("rời bàn (>AWAY_MS không hoạt động) → im lặng; idle.tick suy ra mốc hoạt động", async () => {
    const h = makeHarness();
    h.coach.configure(H(ONLY_WATER));
    h.coach.onEvent(typing());
    // idle.tick báo đã ngồi im 310s → lastActivity = now-310s, quá AWAY_MS(300s)
    h.advance(AWAY_MS + 10_000);
    h.coach.onEvent(idle(Math.round((AWAY_MS + 10_000) / 1000)));
    await h.coach.tickNow();
    expect(h.said.length).toBe(0);
    expect(h.logs.some((l) => l.includes("rời bàn"))).toBe(true);
  });

  it("vắng lâu >LONG_AWAY_MS → reset bộ đếm; quay lại tính từ đầu, không dồn dập", async () => {
    const h = makeHarness();
    h.coach.configure(H({ waterMinutes: 5, standMinutes: 0, stretchMinutes: 0, eyeMinutes: 0 }));
    h.coach.onEvent(typing());
    await h.sit(10);
    expect(h.fired()).toEqual(["water", "water"]); // phút 5 rồi phút 10 (MIN_GAP 4p đã qua)
    // vắng rất lâu (không activity, chỉ idle.tick dài)
    h.advance(LONG_AWAY_MS + MIN);
    h.coach.onEvent(idle(Math.round((LONG_AWAY_MS + MIN) / 1000)));
    await h.coach.tickNow();
    expect(h.said.length).toBe(2); // đang away → im lặng
    expect(h.logs.some((l) => l.includes("reset bộ đếm"))).toBe(true);
    // quay lại làm việc — bộ đếm tính lại từ lúc quay về (coi như đã nghỉ ngơi
    // bên ngoài), đủ waterMinutes(5) mới nhắc
    h.coach.onEvent(typing());
    await h.coach.tickNow();
    expect(h.said.length).toBe(2);
    await h.sit(6);
    expect(h.said.length).toBe(3); // nhắc ở phút 5 sau khi quay lại
    await h.coach.tickNow();
    expect(h.said.length).toBe(3); // không dồn dập
  });
});

describe("HealthCoach — thoại LLM", () => {
  it("có provider → dùng câu LLM (kèm bối cảnh giờ/ngồi lâu trong prompt)", async () => {
    const h = makeHarness();
    h.withProvider();
    h.llmReply("Ngồi 1 tiếng rồi, dậy rót cốc nước đi bạn ơi 💧");
    h.coach.configure(H(ONLY_WATER));
    h.coach.onEvent(typing());
    await h.sit(3);
    expect(h.said[0]).toBe("Ngồi 1 tiếng rồi, dậy rót cốc nước đi bạn ơi 💧");
    const sys = h.llmCalls[0]![0]!.content;
    expect(sys).toContain("uống đủ nước");
    expect(sys).toMatch(/ngồi liên tục ~\d+ phút/); // mạch ngồi thật, không bịa
  });

  it("LLM lỗi → fallback pool tĩnh, vẫn có câu nhắc", async () => {
    const h = makeHarness();
    h.withProvider();
    h.llmReply(new Error("HTTP 500"));
    h.coach.configure(H(ONLY_WATER));
    h.coach.onEvent(typing());
    await h.sit(2);
    expect(STATIC_LINES.water).toContain(h.said[0]);
    expect(h.logs.some((l) => l.includes("LLM lỗi"))).toBe(true);
  });

  it("REGRESSION: LLM treo vĩnh viễn → deadline cắt, fallback pool tĩnh, coach không chết", async () => {
    // Bug thật 2026-12-24: gateway ngâm response → chatCompletion không settle
    // → cờ `speaking` kẹt → MỌI tick sau im lặng, health coach chết hẳn.
    const h = makeHarness();
    h.withProvider();
    h.llmHang();
    h.coach.configure(H(ONLY_WATER));
    h.coach.onEvent(typing());
    await h.sit(2, 60); // flush 60ms > deadline 40ms
    expect(STATIC_LINES.water).toContain(h.said[0]); // vẫn CÓ câu nhắc
    expect(h.logs.some((l) => l.includes("LLM lỗi"))).toBe(true);
    // LLM sống lại → lần nhắc sau chạy tiếp (chứng tỏ cờ speaking đã giải phóng)
    h.llmReply("câu LLM muộn 🌸");
    await h.sit(6);
    expect(h.said[1]).toBe("câu LLM muộn 🌸");
  });

  it("LLM trả SKIP/rỗng → fallback pool tĩnh", async () => {
    const h = makeHarness();
    h.withProvider();
    h.llmReply("SKIP");
    h.coach.configure(H(ONLY_WATER));
    h.coach.onEvent(typing());
    await h.sit(2);
    expect(STATIC_LINES.water).toContain(h.said[0]);
  });

  it("pool tĩnh xoay vòng không lặp liền", async () => {
    const h = makeHarness();
    h.coach.configure(H(ONLY_WATER));
    h.coach.onEvent(typing());
    for (let i = 0; i < 3; i++) await h.sit(4); // nhắc ở phút 1, 5, 9 (MIN_GAP 4p)
    expect(h.said.length).toBe(3);
    expect(new Set(h.said).size).toBe(3); // 3 câu khác nhau
  });
});
