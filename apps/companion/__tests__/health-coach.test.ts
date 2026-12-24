/**
 * Tests cho health/coach.ts (M10): bộ đếm nhắc theo phút, phát hiện ngồi/rời bàn
 * qua user.activity + idle.tick, ưu tiên stand > water > stretch > eye, MIN_GAP
 * chống dồn dập, thoại LLM → fallback pool tĩnh, semantics configure(undefined)
 * = payload bán phần (giống AiAgent — bug M9 không được lặp lại).
 */
import { describe, expect, it } from "vitest";
import { msg, type AnyMsg, type HealthSettings } from "@codepet/shared";
import {
  AWAY_MS,
  LONG_AWAY_MS,
  MIN_GAP_MS,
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

interface Harness {
  coach: HealthCoach;
  said: string[];
  logs: string[];
  llmCalls: ChatMessage[][];
  llmReply: (v: string | Error) => void;
  /** LLM treo vĩnh viễn (không settle) — tái hiện bug gateway ngâm response. */
  llmHang: () => void;
  advance: (ms: number) => void;
  /** Ngồi làm việc liên tục N phút (mỗi phút 1 user.activity — như thật). */
  sit: (minutes: number) => void;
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
    sit: (minutes) => {
      for (let i = 0; i < minutes; i++) {
        now += 60_000;
        coach.onEvent(msg("user.activity", "extension", { kind: "typing" }) as AnyMsg);
      }
    },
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
    h.coach.configure(H({ waterMinutes: 1, standMinutes: 0, stretchMinutes: 0, eyeMinutes: 0 }));
    h.coach.configure(undefined); // bounds watcher gửi {vscodeBounds} không có health
    h.coach.onEvent(typing());
    h.sit(2);
    await h.coach.tickNow();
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
  });

  it("water: chưa đủ phút → im lặng; đủ phút → nhắc (pool tĩnh khi thiếu provider)", async () => {
    const h = makeHarness();
    h.coach.configure(H({ waterMinutes: 45, standMinutes: 0, stretchMinutes: 0, eyeMinutes: 0 }));
    h.coach.onEvent(typing());
    h.sit(30);
    await h.coach.tickNow();
    expect(h.said.length).toBe(0);
    h.sit(20); // tổng 50 phút
    await h.coach.tickNow();
    expect(h.said.length).toBe(1);
    expect(STATIC_LINES.water).toContain(h.said[0]);
  });

  it("stand: ngồi liên tục quá standMinutes → nhắc đứng, ưu tiên trước water; reset mạch ngồi", async () => {
    const h = makeHarness();
    h.coach.configure(H({ waterMinutes: 30, standMinutes: 60, stretchMinutes: 0, eyeMinutes: 0 }));
    h.coach.onEvent(typing());
    h.sit(61);
    await h.coach.tickNow();
    expect(h.said.length).toBe(1);
    expect(h.logs.some((l) => l.startsWith("health stand"))).toBe(true);
    // stand vừa reset mạch ngồi + MIN_GAP → tick ngay không nhắc tiếp
    h.sit(1);
    await h.coach.tickNow();
    expect(h.said.length).toBe(1);
    // qua MIN_GAP → water (chưa từng fired) mới được nói
    h.sit(5);
    await h.coach.tickNow();
    expect(h.said.length).toBe(2);
    expect(h.logs.filter((l) => l.startsWith("health "))[1]?.startsWith("health water")).toBe(true);
  });

  it("MIN_GAP: nhiều loại đến hạn cùng lúc → mỗi tick chỉ 1 câu", async () => {
    const h = makeHarness();
    h.coach.configure(H({ waterMinutes: 1, standMinutes: 0, stretchMinutes: 1, eyeMinutes: 1 }));
    h.coach.onEvent(typing());
    h.sit(10);
    await h.coach.tickNow();
    await h.coach.tickNow();
    await h.coach.tickNow();
    expect(h.said.length).toBe(1);
    h.sit(5);
    await h.coach.tickNow();
    expect(h.said.length).toBe(2);
  });

  it("interval = 0 → tắt loại đó", async () => {
    const h = makeHarness();
    h.coach.configure(H({ waterMinutes: 0, standMinutes: 0, stretchMinutes: 0, eyeMinutes: 0 }));
    h.coach.onEvent(typing());
    h.advance(500 * MIN);
    await h.coach.tickNow();
    expect(h.said.length).toBe(0);
  });

  it("rời bàn (>AWAY_MS không hoạt động) → im lặng; idle.tick suy ra mốc hoạt động", async () => {
    const h = makeHarness();
    h.coach.configure(H({ waterMinutes: 1, standMinutes: 0, stretchMinutes: 0, eyeMinutes: 0 }));
    h.coach.onEvent(typing());
    // idle.tick báo đã ngồi im 400s → lastActivity = now-400s > AWAY_MS(300s)
    h.advance(AWAY_MS + 10_000);
    h.coach.onEvent(idle(Math.round((AWAY_MS + 10_000) / 1000)));
    await h.coach.tickNow();
    expect(h.said.length).toBe(0);
  });

  it("vắng lâu >LONG_AWAY_MS → reset bộ đếm; quay lại chỉ 1 câu nhẹ nhàng", async () => {
    const h = makeHarness();
    h.coach.configure(H({ waterMinutes: 5, standMinutes: 0, stretchMinutes: 0, eyeMinutes: 0 }));
    h.coach.onEvent(typing());
    h.sit(10);
    await h.coach.tickNow();
    expect(h.said.length).toBe(1); // đã nhắc 1 lần
    // vắng rất lâu (không activity, chỉ idle.tick dài)
    h.advance(LONG_AWAY_MS + MIN);
    h.coach.onEvent(idle(Math.round((LONG_AWAY_MS + MIN) / 1000)));
    await h.coach.tickNow();
    expect(h.said.length).toBe(1); // đang away → im lặng
    // quay lại làm việc — bộ đếm tính lại từ lúc quay về (coi như đã nghỉ ngơi
    // bên ngoài), đủ waterMinutes(5) mới nhắc, và đúng 1 câu không dồn dập
    h.coach.onEvent(typing());
    await h.coach.tickNow();
    expect(h.said.length).toBe(1);
    h.sit(6);
    await h.coach.tickNow();
    expect(h.said.length).toBe(2);
    await h.coach.tickNow();
    expect(h.said.length).toBe(2); // không dồn dập
  });
});

describe("HealthCoach — thoại LLM", () => {
  it("có provider → dùng câu LLM (kèm bối cảnh giờ/ngồi lâu trong prompt)", async () => {
    const h = makeHarness();
    h.withProvider();
    h.llmReply("Ngồi 1 tiếng rồi, dậy rót cốc nước đi bạn ơi 💧");
    h.coach.configure(H({ waterMinutes: 1, standMinutes: 0, stretchMinutes: 0, eyeMinutes: 0 }));
    h.coach.onEvent(typing());
    h.sit(70);
    await h.coach.tickNow();
    expect(h.said[0]).toBe("Ngồi 1 tiếng rồi, dậy rót cốc nước đi bạn ơi 💧");
    const sys = h.llmCalls[0]![0]!.content;
    expect(sys).toContain("uống đủ nước");
    expect(sys).toContain("ngồi liên tục ~70 phút");
  });

  it("LLM lỗi → fallback pool tĩnh, vẫn có câu nhắc", async () => {
    const h = makeHarness();
    h.withProvider();
    h.llmReply(new Error("HTTP 500"));
    h.coach.configure(H({ waterMinutes: 1, standMinutes: 0, stretchMinutes: 0, eyeMinutes: 0 }));
    h.coach.onEvent(typing());
    h.advance(2 * MIN);
    await h.coach.tickNow();
    expect(STATIC_LINES.water).toContain(h.said[0]);
    expect(h.logs.some((l) => l.includes("LLM lỗi"))).toBe(true);
  });

  it("REGRESSION: LLM treo vĩnh viễn → deadline cắt, fallback pool tĩnh, coach không chết", async () => {
    // Bug thật 2026-12-24: gateway ngâm response → chatCompletion không settle
    // → cờ `speaking` kẹt → MỌI tick sau im lặng, health coach chết hẳn.
    const h = makeHarness();
    h.withProvider();
    h.llmHang();
    h.coach.configure(H({ waterMinutes: 1, standMinutes: 0, stretchMinutes: 0, eyeMinutes: 0 }));
    h.coach.onEvent(typing());
    h.sit(2);
    await h.coach.tickNow();
    expect(STATIC_LINES.water).toContain(h.said[0]); // vẫn CÓ câu nhắc
    expect(h.logs.some((l) => l.includes("LLM lỗi"))).toBe(true);
    // LLM sống lại → tick sau chạy tiếp (chứng tỏ cờ speaking đã giải phóng)
    h.llmReply("câu LLM muộn 🌸");
    h.sit(6);
    await h.coach.tickNow();
    expect(h.said[1]).toBe("câu LLM muộn 🌸");
  });

  it("LLM trả SKIP/rỗng → fallback pool tĩnh", async () => {
    const h = makeHarness();
    h.withProvider();
    h.llmReply("SKIP");
    h.coach.configure(H({ waterMinutes: 1, standMinutes: 0, stretchMinutes: 0, eyeMinutes: 0 }));
    h.coach.onEvent(typing());
    h.advance(2 * MIN);
    await h.coach.tickNow();
    expect(STATIC_LINES.water).toContain(h.said[0]);
  });

  it("pool tĩnh xoay vòng không lặp liền", async () => {
    const h = makeHarness();
    h.coach.configure(H({ waterMinutes: 1, standMinutes: 0, stretchMinutes: 0, eyeMinutes: 0 }));
    h.coach.onEvent(typing());
    const lines: string[] = [];
    for (let i = 0; i < 3; i++) {
      h.sit(6); // 2 phút đủ hạn + 4 phút MIN_GAP
      await h.coach.tickNow();
    }
    lines.push(...h.said);
    expect(lines.length).toBe(3);
    expect(new Set(lines).size).toBe(3); // 3 câu khác nhau
  });
});
