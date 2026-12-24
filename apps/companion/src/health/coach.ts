/**
 * Health coach (M10) — Sakura nhắc nhở sức khỏe khi chủ nhân ngồi lì trong VS Code:
 * uống nước · đứng lên đi lại · vươn vai · nghỉ mắt 20-20-20.
 *
 * NGUYÊN TẮC (nhất quán với M9):
 * - Thoại nhắc = LLM sinh (giọng persona, biến hoá theo giờ giấc/thời gian ngồi)
 *   khi có provider; LLM lỗi/thiếu → POOL TĨNH tiếng Việt, không bao giờ im lặng
 *   khi đến hạn — health là tính năng deterministic, khác digest best-effort.
 * - Chỉ nhắc khi user THỰC SỰ đang ngồi (có user.activity/idle.tick gần đây);
 *   rời đi > AWAY_MS → im lặng; vắng lâu > LONG_AWAY_MS → reset bộ đếm
 *   (coi như đã đứng dậy, đã uống nước ở ngoài).
 * - Câu nhắc đi qua command.speech → engine nối vào speech queue (max 3) như M9.
 *
 * Sự kiện đầu vào (extension → companion, có sẵn từ M6):
 * - `user.activity` (throttle 1/s), `editor.saved/active`, `terminal.run` → đang ngồi
 * - `idle.tick {seconds}` mỗi 30s khi ≥60s không hoạt động → suy ra lastActivity
 *   (KHÔNG dùng focus.changed: user có thể ngồi làm việc ở app khác vẫn là "ngồi").
 */
import type { AnyMsg, HealthSettings } from "@codepet/shared";
import { chatCompletion, type ChatMessage, type LlmConfig } from "../ai/llm";
import { sanitizeSpeech } from "../ai/persona";

export type HealthKind = "water" | "stand" | "stretch" | "eye";

export interface HealthCoachDeps {
  /** Nói 1 câu (main gửi command.speech → engine nối vào speech queue). */
  say(text: string, ms?: number): void;
  log(line: string): void;
  /** Cấu hình LLM để sinh thoại biến hoá — null thì dùng pool tĩnh. */
  llmConfig?: () => LlmConfig | null;
  /** Tên nhân vật cho prompt (mặc định Sakura). */
  characterName?: () => string;
  /** Inject cho test — mặc định chatCompletion thật. */
  llm?: (cfg: LlmConfig, messages: ChatMessage[]) => Promise<string>;
  /** Inject cho test — mặc định Date.now. */
  now?: () => number;
  /**
   * Chốt chặn cuối cho lời gọi LLM (ms) — mặc định 25s (> timeout 20s của
   * request). Lý do: `speaking` là cờ chống nói chồng; nếu LLM treo vĩnh viễn
   * (đã từng xảy ra: gateway ngâm response, socket timeout không nổ) thì cờ
   * kẹt → coach CHẾT HẲN. Deadline này đảm bảo generateLine luôn settle →
   * luôn rơi được về pool tĩnh. Test rút ngắn qua dep này.
   */
  llmDeadlineMs?: number;
}

/** Chu kỳ kiểm tra các bộ đếm (ms) — trùng nhịp idle.tick của extension. */
export const TICK_MS = 30_000;
/** Không hoạt động quá ngưỡng này = "rời bàn" → ngừng nhắc. */
export const AWAY_MS = 5 * 60_000;
/** Vắng lâu hơn ngưỡng này → reset bộ đếm (coi như đã nghỉ ngơi bên ngoài). */
export const LONG_AWAY_MS = 15 * 60_000;
/** Hai câu nhắc sức khỏe bất kỳ cách nhau tối thiểu — chống dồn dập. */
export const MIN_GAP_MS = 4 * 60_000;
/** Câu nhắc sức khỏe hiển thị lâu hơn pool một chút. */
export const HEALTH_SPEECH_MS = 6_500;
/** Log chẩn đoán "vì sao chưa nhắc" tối đa 1 lần / khoảng này (chống ồn). */
export const DIAG_GAP_MS = 5 * 60_000;
/** Chốt chặn cuối cho một lời gọi LLM sinh thoại (ms) — xem `llmDeadlineMs`. */
export const LLM_DEADLINE_MS = 25_000;

/**
 * Đảm bảo promise settle trong `ms`. Health là tính năng deterministic: thà
 * dùng pool tĩnh còn hơn im lặng — và quan trọng hơn, cờ `speaking` phải được
 * giải phóng kể cả khi transport LLM treo cứng (bug thật 2026-12-24).
 */
function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`LLM treo quá ${ms}ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/** Pool tĩnh fallback (LLM thiếu/lỗi) — xoay vòng không lặp liền. */
export const STATIC_LINES: Record<HealthKind, string[]> = {
  water: [
    "Uống một ngụm nước đi nè, đủ nước code mới mượt 💧",
    "Nước ơi nước ơi — nhấp một ngụm cho tỉnh táo nhé 🥤",
    "Sakura mời bạn uống nước nè, đừng để môi khô đó 💦",
    "Ngụm nước nhỏ, năng lượng to — uống thôi nào 💧",
  ],
  stand: [
    "Bạn ngồi lâu rồi đó — đứng lên đi lại chút đi 🚶",
    "Dậy đi vài vòng nào, lưng và chân đang biểu tình kia 🧍",
    "Ngồi lì một chỗ không tốt đâu — đứng dậy giãn gân tí nha 🌸",
    "Đi lấy nước hay dạo một vòng đi, chân cần vận động 👣",
  ],
  stretch: [
    "Vươn vai một cái nào — vai gáy đang kêu cứu đó 🙆",
    "Giãn cơ 30 giây thôi: vươn tay lên cao rồi hạ xuống ✨",
    "Xoay cổ tay, nhún vai một chút cho đỡ mỏi nha 🤸",
    "Ngồi thẳng lưng vươn vai cái nào — tư thế đẹp là điểm cộng 🌷",
  ],
  eye: [
    "Nhìn xa 20 giây cho mắt nghỉ nào — quy tắc 20-20-20 👀",
    "Mắt mỏi rồi đó, nhìn ra xa một chút nhé 🌿",
    "Chớp mắt vài cái rồi nhìn vật gì xa xa nha 👁️",
    "Cho mắt nghỉ tí — nhìn xa 6 mét trong 20 giây ấy 👓",
  ],
};

/** Chủ đề cho LLM prompt theo từng loại nhắc. */
const TOPICS: Record<HealthKind, string> = {
  water: "uống đủ nước",
  stand: "đứng dậy đi lại vì đã ngồi quá lâu",
  stretch: "vươn vai giãn cơ khi ngồi lâu",
  eye: "nghỉ mắt nhìn xa theo quy tắc 20-20-20",
};

interface FireState {
  last: number; // 0 = chưa từng
  poolIdx: number;
}

export class HealthCoach {
  private deps: HealthCoachDeps;
  private cfg: HealthSettings | null = null;
  private timer: NodeJS.Timeout | null = null;
  /** Mốc hoạt động gần nhất (0 = chưa có event nào từ khi start). */
  private lastActivity = 0;
  /** Bắt đầu mạch ngồi liên tục hiện tại (0 = chưa xác định). */
  private sittingSince = 0;
  private fired: Record<HealthKind, FireState> = {
    water: { last: 0, poolIdx: 0 },
    stand: { last: 0, poolIdx: 0 },
    stretch: { last: 0, poolIdx: 0 },
    eye: { last: 0, poolIdx: 0 },
  };
  private lastAnyFire = 0;
  private speaking = false;
  /** Mốc tick gần nhất — tick cơ hội theo event so với mốc này. */
  private lastTickAt = 0;
  /** Số tick kể từ lần configure cuối (3 tick đầu log chẩn đoán không giới hạn). */
  private tickCount = 0;
  private lastDiag = 0;

  constructor(deps: HealthCoachDeps) {
    this.deps = deps;
  }

  // ── cấu hình (từ command.settings.health) ────────────────────────────────

  /**
   * `undefined` = payload bán phần KHÔNG chứa field health (vd bounds watcher)
   * → giữ nguyên. `null` / enabled=false = tắt hẳn.
   */
  configure(h: HealthSettings | null | undefined): void {
    if (h === undefined) return;
    const next = h && h.enabled ? h : null;
    const prevKey = this.cfg ? JSON.stringify(this.cfg) : "";
    const nextKey = next ? JSON.stringify(next) : "";
    if (prevKey === nextKey) return;

    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.cfg = next;
    if (!next) {
      this.deps.log("health: tắt");
      return;
    }
    this.deps.log(
      `health: bật (nước ${next.waterMinutes}p, đứng ${next.standMinutes}p, vươn vai ${next.stretchMinutes}p, mắt ${next.eyeMinutes}p)`,
    );
    this.tickCount = 0;
    this.lastTickAt = this.now();
    // KHÔNG `.unref()`: nghi vấn thật 2026-12-24 — timer unref trong Electron
    // main không nổ đúng nhịp (probe 300s không một tick nào). dispose() clear
    // khi before-quit nên bỏ unref không ảnh hưởng vòng đời app.
    this.timer = setInterval(() => void this.tickNow(), TICK_MS);
  }

  // ── nạp event từ WS ─────────────────────────────────────────────────────

  onEvent(m: AnyMsg): void {
    if (!this.cfg) return;
    const now = this.now();
    switch (m.type) {
      case "user.activity":
      case "editor.saved":
      case "editor.active":
      case "terminal.run":
        this.markActive(now);
        break;
      case "idle.tick":
        // Suy ra mốc hoạt động thật từ số giây idle — chính xác hơn "now".
        this.markActive(now - Math.max(0, m.payload.seconds) * 1_000);
        break;
      default:
        break;
    }
    // Tick CƠ HỘI theo event thật: user.activity đến ~1 lần/giây khi đang gõ nên
    // đủ để tự đánh nhịp; setInterval chỉ là lưới an toàn lúc vắng event. Đây là
    // lớp phòng thủ chính cho nghi vấn "timer unref không nổ trong Electron main".
    if (now - this.lastTickAt >= TICK_MS) void this.tickNow();
  }

  private markActive(ts: number): void {
    if (ts > this.lastActivity) this.lastActivity = ts;
    if (this.sittingSince === 0) {
      this.sittingSince = ts;
      // Bộ đếm bắt đầu từ lúc NGỒI XUỐNG (không phải mốc 0 epoch) — nếu không
      // due() thấy now - 0 khổng lồ và nhắc ngay tick đầu bất kể interval.
      for (const k of Object.keys(this.fired) as HealthKind[]) {
        if (this.fired[k].last === 0) this.fired[k].last = ts;
      }
    }
  }

  // ── vòng kiểm tra (30s/lần) ─────────────────────────────────────────────

  /**
   * Một vòng kiểm tra. Public để test trigger tay; timer nội bộ + tick cơ hội
   * theo event (onEvent) đều gọi hàm này.
   *
   * `speaking` được set ĐỒNG BỘ trước `await` đầu tiên nên không thể nói chồng
   * — không cần guard re-entrancy riêng.
   */
  async tickNow(): Promise<void> {
    const cfg = this.cfg;
    if (!cfg || this.speaking) return;
    const now = this.now();
    this.lastTickAt = now;
    this.tickCount += 1;
    // Chưa thấy user từ khi bật → không đoán mò.
    if (this.lastActivity === 0) return this.diag("chưa thấy hoạt động nào — không đoán mò", now);

    const awayMs = now - this.lastActivity;
    if (awayMs > AWAY_MS) {
      if (awayMs > LONG_AWAY_MS) {
        // Vắng lâu: reset toàn bộ — quay lại sẽ không bị "mắng" dồn dập,
        // mạch ngồi cũng tính lại từ đầu.
        for (const k of Object.keys(this.fired) as HealthKind[]) this.fired[k].last = 0;
        this.lastAnyFire = 0;
        this.sittingSince = 0;
        return this.diag(`vắng ${Math.round(awayMs / 60_000)}p → reset bộ đếm`, now);
      }
      return this.diag(`rời bàn ${Math.round(awayMs / 1000)}s → im lặng`, now); // đang rời bàn
    }
    if (this.sittingSince === 0) this.sittingSince = this.lastActivity;

    const gapLeft = MIN_GAP_MS - (now - this.lastAnyFire);
    if (gapLeft > 0) {
      return this.diag(`đợi giãn cách chống dồn dập (còn ${Math.ceil(gapLeft / 1000)}s)`, now);
    }

    const sittingMs = now - this.sittingSince;
    const due = (k: HealthKind, minutes: number): boolean =>
      minutes > 0 && now - this.fired[k].last >= minutes * 60_000;

    // Ưu tiên: đứng lên (quan trọng nhất khi ngồi lì) → nước → vươn vai → mắt.
    let kind: HealthKind | null = null;
    if (cfg.standMinutes > 0 && sittingMs >= cfg.standMinutes * 60_000) kind = "stand";
    else if (due("water", cfg.waterMinutes)) kind = "water";
    else if (due("stretch", cfg.stretchMinutes)) kind = "stretch";
    else if (due("eye", cfg.eyeMinutes)) kind = "eye";
    if (!kind) return this.diag(this.dueSummary(cfg, now, sittingMs), now);

    this.fired[kind].last = now;
    this.lastAnyFire = now;
    if (kind === "stand") this.sittingSince = now; // đã nhắc đứng → tính lại mạch ngồi

    this.speaking = true;
    try {
      const line = await this.generateLine(kind, now, sittingMs);
      this.deps.log(`health ${kind}: ${line}`);
      this.deps.say(line, HEALTH_SPEECH_MS);
    } finally {
      this.speaking = false;
    }
  }

  /** Còn bao lâu từng loại đến hạn — nội dung log chẩn đoán. */
  private dueSummary(cfg: HealthSettings, now: number, sittingMs: number): string {
    const left = (k: HealthKind, minutes: number): string =>
      minutes <= 0
        ? "tắt"
        : `${Math.max(0, Math.ceil((minutes * 60_000 - (now - this.fired[k].last)) / 60_000))}p`;
    return (
      `chưa tới hạn (ngồi ${Math.round(sittingMs / 60_000)}/` +
      `${cfg.standMinutes > 0 ? `${cfg.standMinutes}p` : "tắt"}; ` +
      `nước ${left("water", cfg.waterMinutes)}, vươn vai ${left("stretch", cfg.stretchMinutes)}, ` +
      `mắt ${left("eye", cfg.eyeMinutes)})`
    );
  }

  /**
   * Log lý do CHƯA nhắc — quan sát được từ Output channel "CodePet". 3 tick đầu
   * sau mỗi lần configure thì log thoải mái (debug nhanh), sau đó tối đa
   * 1 lần / DIAG_GAP_MS để không ồn.
   */
  private diag(reason: string, now: number): void {
    if (this.tickCount > 3 && now - this.lastDiag < DIAG_GAP_MS) return;
    this.lastDiag = now;
    this.deps.log(`health: ${reason}`);
  }

  // ── sinh câu nhắc ────────────────────────────────────────────────────────

  private async generateLine(kind: HealthKind, now: number, sittingMs: number): Promise<string> {
    const llmCfg = this.deps.llmConfig?.() ?? null;
    if (llmCfg) {
      try {
        const llm = this.deps.llm ?? chatCompletion;
        const hour = new Date(now).getHours();
        const context = [
          `Bây giờ là ${hour}h (giờ máy user).`,
          sittingMs >= 60_000
            ? `User đã ngồi liên tục ~${Math.round(sittingMs / 60_000)} phút.`
            : "",
        ]
          .filter(Boolean)
          .join(" ");
        const messages: ChatMessage[] = [
          {
            role: "system",
            content: [
              `Bạn là ${this.deps.characterName?.() ?? "Sakura"} — nhân vật anime chibi sống trên status bar của VS Code, quan tâm thật lòng tới chủ nhân.`,
              `Viết ĐÚNG MỘT câu nhắc nhở ngắn về chủ đề: ${TOPICS[kind]}.`,
              "Yêu cầu: tiếng Việt, ≤ 120 ký tự, giọng dễ thương tinh nghịch, tối đa 1 emoji, không markdown, không giải thích.",
              "Mỗi lần một cách nói khác nhau — đừng lặp lại khuôn mẫu.",
              `Bối cảnh: ${context}`,
              "Chỉ output đúng câu nhắc, không thêm gì khác.",
            ].join("\n"),
          },
          { role: "user", content: `Nhắc mình ${TOPICS[kind]} nào.` },
        ];
        const text = sanitizeSpeech(
          await withDeadline(
            llm({ ...llmCfg, timeoutMs: 20_000 }, messages),
            this.deps.llmDeadlineMs ?? LLM_DEADLINE_MS,
          ),
        );
        if (text && text.toUpperCase() !== "SKIP") return text;
      } catch (e) {
        this.deps.log(`health ${kind}: LLM lỗi (${(e as Error).message.slice(0, 80)}) → pool tĩnh`);
      }
    }
    // Fallback: pool tĩnh xoay vòng.
    const pool = STATIC_LINES[kind];
    const st = this.fired[kind];
    const line = pool[st.poolIdx % pool.length]!;
    st.poolIdx += 1;
    return line;
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.cfg = null;
  }
}
