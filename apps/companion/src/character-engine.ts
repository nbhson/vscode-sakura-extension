/**
 * Character engine (docs/DESIGN.md) — MỘT nhân vật Sakura.
 * Canvas playback của sprite sheets thật (sprites.ts), easing movement,
 * jump/throw physics, click/drag interaction (head/body hitbox, multi-click),
 * speech bubbles có queue, cursor-hang (đu con trỏ chuột khi chuột idle ≥ N giây),
 * reduced-motion fallback và debug HUD (?debug=1).
 */
import type { AnyMsg, CharacterStateId } from "@codepet/shared";
import { clampMbX } from "./layout";
import { frameAt, getSheet, hasRealSprites } from "./sprites";
import {
  CLIMB_SPEED,
  HANG_FOLLOW_LERP,
  canStartHang,
  chaseArrived,
  chaseSide,
  cursorEscaped,
  hangBodyY,
  type CursorPoint,
  type HangPhase,
} from "./cursor-hang";

export type Side = "left" | "right";

interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
  side: Side;
  state: CharacterStateId;
  timer: number;
  cooldown: number;
  ground: boolean;
  dragging: boolean;
  bounceUntil: number;
}

interface DragInfo {
  sx: number;
  sy: number;
  lx: number;
  ly: number;
  lt: number;
  px: number;
  py: number;
  pt: number;
  moved: boolean;
  head: boolean;
  dx: number;
  dy: number;
}

const SPEED_WALK = 55;
const SPEED_RUN = 210;
const GRAVITY = 2600;
const PET_DURATION = 2.5;
const HOVER_PAD = 8;
const ACCEL = 8; // vx ramp (giây⁻¹) — hết kiểu "trượt băng"
const HEAD_RATIO = 0.38; // phần trên cell = hitbox đầu
const CHASE_RUN_DIST = 140; // xa hơn → chạy tới con trỏ

const SPEECH: Record<"vi" | "en", Record<string, string[]>> = {
  vi: {
    build_ok: ["Build ngon rồi! 🎉", "Xanh hết, approve luôn!", "Ship thôi nào~ 🚀"],
    build_fail: ["Ối, lỗi kìa…", "Thử lại nha, được mà!", "Đọc log chưa? Mình chờ~"],
    errors: ["Nhiều lỗi ghê 😵", "Debug đi, mình coi nè!", "Type đỏ lè kìa…"],
    commit: ["Commit đẹp ghê! ✨", "Git log sáng rỡ~", "Một phát ăn ngay! 🎯"],
    petted: ["Hihi, ngứa~ 💗", "Pet nữa đi mà!", "Đầu mình bết tóc rồi nè 😆", "Ưng bụng ghê~"],
    body_poke: ["Ủa? Gọi mình hả~", "Gì dạ gì dạ?", "Poke poke! 👉", "Mình đây mình đây!"],
    saved: ["Save rồi, neat!", "Ctrl+S pro ghê~", "Lưu lại cho chắc!"],
    bored: ["Buồn ngủ quá… 💤", "Chơi với mình chút đi~"],
    poke: ["Ủa? Gọi mình hả~", "Dậy rồi dậy rồi!"],
    dragged: ["Thả mình raaa~", "Nhấc nhẹ thôi mà!", "Bay bay á hả?!"],
    thrown: ["Á Á Á! Bay thật rồi!", "Wheeeee~ 🎢", "Hạ cánh kiểu gì đây!!"],
    fall: ["Rơiii~", "A a a a…", "Trời đất quay cuồng 😵"],
    land: ["Ui… mông ê luôn", "Hạ cánh an toàn… chắc vậy", "Lần sau ném nhẹ thôi!"],
    hang: ["Đu đưa sướng ghê~ 🌤", "View trên này đẹp nha!", "Ngủ trưa trên này luôn!", "Con trỏ là ghế xịn nhất~"],
    climb: ["Lên nào! 💪", "Leo leo leo~", "Bám chắc rồi nha!"],
    too_many: ["Nhột quá đó!! 😖", "Chóng mặt rồi nè…", "Từ từ thôi mà!!"],
    greet_morning: ["Chào buổi sáng! ☀️ Code vui nha~", "Sáng rồi, cà phê trước đã~"],
    greet_noon: ["Trưa rồi, ăn gì chưa? 🍜", "Nghỉ trưa chút đi nè~"],
    greet_afternoon: ["Chiều rồi, ráng lên! 💪", "Gần xong ngày rồi đó~"],
    greet_evening: ["Tối rồi, đừng OT nha! 🌙", "Dạo này code khuya hoài à?"],
    greet_night: ["Khuya rồi… ngủ đi mai code tiếp 🥱", "Cú đêm chính hiệu! 🦉"],
    chatter: [
      "Code gì đó cho mình coi với~",
      "Hôm nay deploy hả? Run ghê 😬",
      "Uống nước chưa đó?",
      "Ngồi lâu quá, vươn vai đi~",
      "Refactor hay viết mới?",
      "Ước gì mình biết gõ phím…",
      "PR chưa ai review hả? 😢",
    ],
    scroll: ["Wheee, thang máy! 🛗"],
  },
  en: {
    build_ok: ["Build passed! 🎉", "All green — ship it!", "Clean build, nice~ 🚀"],
    build_fail: ["Oops, build failed…", "Retry, you got this!", "Read the logs? I'll wait~"],
    errors: ["So many errors 😵", "Time to debug!", "That's a lot of red…"],
    commit: ["Nice commit! ✨", "Git log looking shiny~", "One shot, one commit! 🎯"],
    petted: ["Hehe, tickle~ 💗", "More pets please!", "My hair's a mess now 😆", "So nice~"],
    body_poke: ["Hm? You called me~", "What what?", "Poke poke! 👉", "I'm here I'm here!"],
    saved: ["Saved, neat!", "Ctrl+S master~", "Better save than sorry!"],
    bored: ["So sleepy… 💤", "Play with me a bit~"],
    poke: ["Hm? You called me~", "Awake awake!"],
    dragged: ["Put me dooown~", "Gently, gently!", "Am I flying?!"],
    thrown: ["AAA I'm flying!", "Wheeeee~ 🎢", "How do I land this!!"],
    fall: ["Falliiiing~", "Ahhh…", "Spinning world 😵"],
    land: ["Ouch… my bum", "Landed safely… maybe", "Throw softer next time!"],
    hang: ["Swinging is the best~ 🌤", "Nice view up here!", "Nap time on the cursor!", "Best seat in the editor~"],
    climb: ["Up we go! 💪", "Climb climb climb~", "Hold on tight!"],
    too_many: ["Too ticklish!! 😖", "Getting dizzy…", "Slow down!!"],
    greet_morning: ["Good morning! ☀️ Happy coding~", "Morning! Coffee first~"],
    greet_noon: ["Lunch time, eaten yet? 🍜", "Take a little break~"],
    greet_afternoon: ["Afternoon grind! 💪", "Almost done for the day~"],
    greet_evening: ["It's evening, don't OT! 🌙", "Late-night coding again?"],
    greet_night: ["It's late… sleep, code tomorrow 🥱", "True night owl! 🦉"],
    chatter: [
      "Whatcha coding? Let me see~",
      "Deploying today? Scary 😬",
      "Drink some water, ok?",
      "Sitting too long — stretch!",
      "Refactor or rewrite?",
      "Wish I could type…",
      "PR with no reviewer? 😢",
    ],
    scroll: ["Wheee, elevator! 🛗"],
  },
};

/** Art thật cho state mới chưa staged → tạm dùng pose gần nhất. */
const SHEET_FALLBACK: Partial<Record<CharacterStateId, CharacterStateId>> = {
  hang: "celebrate", // giơ tay vẫy ~ treo mình giơ 2 tay
  climb: "dragged", // co chân như được nhấc lên
  fall: "jump",
  land: "confused",
};

export class CharacterEngine {
  private sakura: Body;
  private clock = 0;
  private viewW: number;
  private viewH: number;
  /** px từ đáy canvas lên mặt sàn pet đứng (vscode status bar + fine-tune). */
  private floor = 24;
  private speech: { text: string; since: number; until: number } | null = null;
  private speechQueue: { text: string; ms: number }[] = [];
  private lang: "vi" | "en" = "vi";
  private size: "sm" | "md" | "lg" = "sm";
  private speed: "calm" | "normal" = "normal";
  private visible = true;
  private interactive = false;
  private reducedMotion = false;
  private debug = false;
  private drag: DragInfo | null = null;
  private clickTimes: number[] = [];
  private greeted = false;
  private walkAfterLand = false;
  private fpsEma = 60;

  // cursor-hang
  private cursor: CursorPoint | null = null;
  private hangPhase: HangPhase = "none";
  private hangAnchor: { x: number; y: number } | null = null;
  private hangTargetY = 0;
  private hangCfg = { enabled: true, idleSeconds: 30 };

  constructor(
    private canvas: HTMLCanvasElement,
    w: number,
    h: number,
    floor: number,
  ) {
    this.viewW = w;
    this.viewH = h;
    this.floor = floor;
    this.sakura = {
      x: w * 0.4,
      y: 0,
      vx: 0,
      vy: 0,
      side: "right",
      state: "idle",
      timer: 2,
      cooldown: 0,
      ground: true,
      dragging: false,
      bounceUntil: 0,
    };
    if (typeof location !== "undefined" && new URLSearchParams(location.search).get("debug") === "1")
      this.debug = true;
    this.resize();
    this.bindPointer();
  }

  private cell(): number {
    return this.size === "sm" ? 48 : this.size === "lg" ? 96 : 64;
  }

  /** y (top-origin, CSS px) của mặt sàn pet đứng. */
  private groundY(): number {
    return this.viewH - this.floor;
  }

  private resize(): void {
    this.canvas.width = Math.max(1, Math.floor(this.viewW * devicePixelRatio));
    this.canvas.height = Math.max(1, Math.floor(this.viewH * devicePixelRatio));
  }

  /** Main gửi geometry lên (full-screen viewport + offset sàn). */
  setViewport(w: number, h: number, floor?: number): void {
    this.viewW = w;
    this.viewH = h;
    if (typeof floor === "number") this.floor = floor;
    this.resize();
    this.sakura.x = clampMbX(this.sakura.x, w, this.cell());
    this.sakura.y = Math.min(this.sakura.y, Math.max(0, this.groundY() - this.cell()));
  }

  setDebug(on: boolean): void {
    this.debug = on;
  }

  // ---------------- protocol ----------------

  onEvent(m: AnyMsg): void {
    switch (m.type) {
      case "build.result":
        this.dropHangForEvent();
        if (m.payload.ok) this.react("celebrate", "build_ok");
        else this.react("confused", "build_fail");
        break;
      case "problems.count":
        if (m.payload.errors > 0) {
          this.dropHangForEvent();
          this.react("confused", "errors");
        }
        break;
      case "git.committed":
        this.dropHangForEvent();
        this.react("celebrate", "commit");
        break;
      case "editor.saved":
        if (Math.random() < 0.25) this.say(this.pick("saved"));
        this.react("work", null, 4);
        break;
      case "terminal.run":
        this.react("run", null, 2);
        break;
      case "debug.paused":
        this.react("sleep", null, 6);
        break;
      case "command.state":
        this.dropHangForEvent();
        this.setState(m.payload.state, m.payload.force ?? false);
        break;
      case "command.emote":
        this.dropHangForEvent();
        this.emote(m.payload.emote);
        break;
      case "command.speech":
        this.say(m.payload.text, m.payload.ms ?? 4000);
        break;
      case "command.settings":
        this.applySettings(m.payload);
        break;
      case "command.visibility":
        this.setVisible(m.payload.visible);
        break;
      case "command.mood":
        this.dropHangForEvent();
        this.setState(m.payload.mood === "sad" ? "confused" : "idle", true);
        break;
      case "idle.tick":
        if (m.payload.seconds > 300 && this.sakura.state === "idle") this.setState("sleep");
        break;
      case "user.activity":
        // Chuột chạm / scroll / gõ phím → thả đu ngay (yêu cầu tính năng).
        if (this.hangPhase !== "none") this.releaseHang("userActivity");
        break;
      default:
        break;
    }
  }

  /** Sự kiện "nghiêm túc" (build/commit/command) ưu tiên hơn đu đưa. */
  private dropHangForEvent(): void {
    if (this.hangPhase !== "none") this.releaseHang("userActivity");
  }

  private react(state: CharacterStateId, speechKey: string | null, dur?: number): void {
    this.setState(state, true, dur);
    if (speechKey) this.say(this.pick(speechKey));
  }

  applySettings(s: {
    speed?: "calm" | "normal" | "hyper";
    size?: "sm" | "md" | "lg";
    language?: "auto" | "vi" | "en";
    cursorHang?: { enabled: boolean; idleSeconds: number };
    reducedMotion?: boolean;
    debug?: boolean;
  }): void {
    if (s.language && s.language !== "auto") this.lang = s.language;
    if (s.size) {
      this.size = s.size;
      this.resize();
    }
    if (s.speed) this.speed = s.speed === "hyper" ? "normal" : s.speed;
    if (s.cursorHang) this.hangCfg = { ...s.cursorHang };
    if (typeof s.reducedMotion === "boolean") {
      this.reducedMotion = s.reducedMotion;
      if (s.reducedMotion && this.hangPhase !== "none") this.releaseHang("userActivity");
    }
    if (typeof s.debug === "boolean") this.debug = s.debug || this.debug;
    if (!this.greeted) {
      this.greeted = true;
      const hour = new Date().getHours();
      const key =
        hour < 5
          ? "greet_night"
          : hour < 11
            ? "greet_morning"
            : hour < 13
              ? "greet_noon"
              : hour < 18
                ? "greet_afternoon"
                : hour < 22
                  ? "greet_evening"
                  : "greet_night";
      this.say(this.pick(key), 5000);
    }
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.canvas.style.opacity = v ? "1" : "0";
    if (!v && this.hangPhase !== "none") this.releaseHang("userActivity");
  }

  /** Speech bubble có queue (M5-03): đang nói thì xếp hàng, tối đa 3. */
  say(text: string, ms = 4000): void {
    if (!text) return;
    if (!this.speech) this.speech = { text, since: this.clock, until: this.clock + ms / 1000 };
    else if (this.speechQueue.length < 3) this.speechQueue.push({ text, ms });
  }

  emote(emote: string): void {
    const map: Record<string, CharacterStateId> = {
      wave: "celebrate",
      shrug: "confused",
      heart: "petted",
      zzz: "sleep",
    };
    this.setState(map[emote] ?? "celebrate", true);
  }

  onPoke(): void {
    if (this.sakura.state === "sleep") this.say(this.pick("poke"));
    this.setState("idle", true, 2);
  }

  // ---------------- cursor-hang ----------------

  /** Main process gửi vị trí con trỏ (toạ độ canvas overlay, 10Hz khi đu / 2Hz thường). */
  onCursor(c: CursorPoint): void {
    this.cursor = c;
    if (this.hangPhase !== "none") {
      if (this.hangAnchor && cursorEscaped(this.hangAnchor, c)) {
        this.releaseHang("cursorMoved");
        if (Math.random() < 0.3) this.say(this.pick("scroll"));
      }
      return;
    }
    const cell = this.cell();
    const ok = canStartHang(c, this.hangCfg, this.groundY(), cell, {
      visible: this.visible,
      dragging: this.sakura.dragging,
      onGround: this.sakura.ground,
    });
    if (!ok || this.reducedMotion) return;
    this.startHang(c, cell);
  }

  private startHang(c: CursorPoint, cell: number): void {
    const targetY = hangBodyY(this.groundY(), c.y, cell);
    if (targetY === null) return;
    this.hangPhase = "chase";
    this.hangAnchor = { x: c.x, y: c.y };
    this.hangTargetY = targetY;
    window.codepet?.setHangMode(true); // main → poll con trỏ 10Hz để bắt release nhanh
    this.sakura.cooldown = 0;
  }

  private releaseHang(_reason: "cursorMoved" | "userActivity" | "grabbed"): void {
    const wasHanging = this.hangPhase !== "none";
    this.hangPhase = "none";
    this.hangAnchor = null;
    window.codepet?.setHangMode(false);
    if (!wasHanging) return;
    const b = this.sakura;
    if (b.dragging || b.state === "dragged") return; // user grabs → drag handler tự lo
    b.vy = 0;
    b.vx = 0;
    b.ground = false;
    this.setState("fall", true, 10);
    if (Math.random() < 0.7) this.say(this.pick("fall"));
  }

  private updateHang(dt: number): boolean {
    const b = this.sakura;
    const cell = this.cell();
    const c = this.cursor;
    if (!c) {
      this.releaseHang("cursorMoved");
      return false;
    }
    const targetX = clampMbX(c.x - cell / 2, this.viewW, cell);

    if (this.hangPhase === "chase") {
      const { side, dist } = chaseSide(b.x + cell / 2, c.x);
      b.side = side;
      const run = dist > CHASE_RUN_DIST && !this.reducedMotion;
      const st: CharacterStateId = run ? "run" : "walk";
      if (b.state !== st) this.setState(st, false, 30);
      if (!chaseArrived(b.x + cell / 2, c.x)) {
        // update() early-return khi đang hang-phase → physics toàn cục KHÔNG chạy,
        // chase phải tự tích phân vị trí (bug "đi bộ tại chỗ" bản 0.2.0).
        const speed =
          (run ? SPEED_RUN : SPEED_WALK) * (this.speed === "calm" ? 0.6 : 1);
        b.x = clampMbX(b.x + (side === "right" ? speed : -speed) * dt, this.viewW, cell);
        b.y = 0;
        b.ground = true;
        return true;
      }
      const y = hangBodyY(this.groundY(), c.y, cell);
      if (y === null) {
        this.releaseHang("cursorMoved");
        return false;
      }
      this.hangTargetY = y;
      this.hangPhase = "climb";
      b.vx = 0;
      b.vy = 0;
      b.ground = false;
      this.setState("climb", true, 30);
      if (Math.random() < 0.6) this.say(this.pick("climb"), 2500);
      return true;
    }

    if (this.hangPhase === "climb") {
      b.x += (targetX - b.x) * Math.min(1, dt * 12);
      b.y += CLIMB_SPEED * dt;
      if (b.y >= this.hangTargetY) {
        b.y = this.hangTargetY;
        this.hangPhase = "hang";
        this.setState("hang", true, 3600);
        if (Math.random() < 0.8) this.say(this.pick("hang"), 5000);
      }
      return true;
    }

    // hang — neo theo con trỏ, lắc lư nhẹ (sway vẽ ở drawBody)
    b.x += (targetX - b.x) * Math.min(1, dt * HANG_FOLLOW_LERP);
    b.y = this.hangTargetY;
    return true;
  }

  // ---------------- simulation ----------------

  update(dt: number): void {
    if (!this.visible) return;
    this.clock += dt;
    if (dt > 0) this.fpsEma += (1 / dt - this.fpsEma) * 0.05;
    const b = this.sakura;

    if (this.hangPhase !== "none") {
      const stillHanging = this.updateHang(dt);
      if (stillHanging) {
        if (this.speech && this.clock > this.speech.until) this.nextSpeech();
        return;
      }
    }

    if (!b.dragging && b.cooldown <= 0) this.roamAI(b, dt);
    else if (b.cooldown > 0) b.cooldown -= dt;

    // easing vận tốc — đi/dừng từ từ (trên không khi bị ném thì giữ đà)
    const airborne = b.state === "fall" && !b.ground;
    const target =
      b.state === "walk"
        ? SPEED_WALK * (this.speed === "calm" ? 0.6 : 1) * (b.side === "right" ? 1 : -1)
        : b.state === "run"
          ? SPEED_RUN * (this.speed === "calm" ? 0.7 : 1) * (b.side === "right" ? 1 : -1)
          : 0;
    if (this.reducedMotion) b.vx = target;
    else if (!airborne) {
      b.vx += (target - b.vx) * Math.min(1, dt * ACCEL);
      if (Math.abs(b.vx) < 2) b.vx = 0;
    }
    const cell = this.cell();
    if (!b.dragging) b.x = clampMbX(b.x + b.vx * dt, this.viewW, cell);
    else b.x = clampMbX(b.x, this.viewW, cell);

    // quay đầu tại mép + khựng nhẹ (tự nhiên hơn bật ngược tức thì)
    if ((b.x <= 0 && b.vx < 0) || (b.x >= this.viewW - cell && b.vx > 0)) {
      if (b.state === "walk" || b.state === "run") {
        b.vx = 0;
        b.side = b.side === "right" ? "left" : "right";
        b.cooldown = 0.25;
        b.timer = Math.max(b.timer, 1.5);
      } else if (airborne) {
        b.vx = -b.vx * 0.5; // ném chạm mép → nảy nhẹ
      }
    }

    if (b.state === "jump" && b.ground) {
      b.vy = this.reducedMotion ? 480 : 700;
      b.ground = false;
    }
    if (!b.ground || b.y > 0 || b.vy !== 0) {
      b.vy -= GRAVITY * dt;
      b.y = Math.max(0, b.y + b.vy * dt);
      if (b.y === 0) {
        b.ground = true;
        b.vy = 0;
        if (b.state === "fall") {
          this.setState("land", false, 0.55);
          this.walkAfterLand = true;
        } else if (b.state === "jump" || b.state === "dragged") {
          this.setState("idle", false, 2);
        }
      }
    }
    if (this.speech && this.clock > this.speech.until) this.nextSpeech();
  }

  private nextSpeech(): void {
    const next = this.speechQueue.shift();
    this.speech = next
      ? { text: next.text, since: this.clock, until: this.clock + next.ms / 1000 }
      : null;
  }

  /** Weighted-random roaming. */
  private roamAI(b: Body, dt: number): void {
    b.timer -= dt;
    if (b.timer > 0) return;
    // vừa rơi xuống → "đi tiếp" như spec cursor-hang
    if (this.walkAfterLand) {
      this.walkAfterLand = false;
      b.side = Math.random() < 0.5 ? "left" : "right";
      this.setState("walk", true, 2.5 + Math.random() * 2);
      return;
    }
    const r = Math.random();
    b.side = Math.random() < 0.5 ? "left" : "right";
    if (this.reducedMotion) {
      if (r < 0.45) this.setState("idle", false, 2 + Math.random() * 3);
      else if (r < 0.8) this.setState("walk", false, 3 + Math.random() * 4);
      else this.setState("work", false, 6 + Math.random() * 6);
      return;
    }
    if (r < 0.3) {
      this.setState("idle", false, 2 + Math.random() * 3);
      if (Math.random() < 0.1) this.say(this.pick("chatter"), 5000); // tán gẫu lúc rảnh
    } else if (r < 0.62) this.setState("walk", false, 3 + Math.random() * 4);
    else if (r < 0.74) this.setState("run", false, 1.5 + Math.random() * 2);
    else if (r < 0.83) this.setState("jump", false, 1.2);
    else if (r < 0.92) this.setState("work", false, 6 + Math.random() * 6);
    else {
      this.setState("sleep", false, 8 + Math.random() * 10);
      if (Math.random() < 0.3) this.say(this.pick("bored"), 3000);
    }
  }

  private setState(next: CharacterStateId, force = false, duration?: number): void {
    const b = this.sakura;
    if (b.state === next && !force) return;
    const prev = b.state;
    b.state = next;
    b.timer = duration ?? defaultDuration(next);
    b.cooldown = 0.3;
    if (next === "petted") b.bounceUntil = this.clock + PET_DURATION;
    window.codepet?.sendInteraction("interaction.stateChanged", {
      from: prev,
      to: next,
      reason: "engine",
    });
  }

  private pick(key: string): string {
    const pool = SPEECH[this.lang][key] ?? SPEECH.en[key] ?? [];
    return pool[Math.floor(Math.random() * pool.length)] ?? "";
  }

  // ---------------- pointer ----------------

  /** head = 38% trên của cell (M5-01). */
  private hitRegion(x: number, y: number): "head" | "body" | null {
    const cell = this.cell();
    const b = this.sakura;
    const top = this.groundY() - b.y - cell;
    const inBox =
      x >= b.x - HOVER_PAD &&
      x <= b.x + cell + HOVER_PAD &&
      y >= top - HOVER_PAD &&
      y <= top + cell + HOVER_PAD;
    if (!inBox) return null;
    return y <= top + cell * HEAD_RATIO ? "head" : "body";
  }

  private hitAt(x: number, y: number): boolean {
    return this.hitRegion(x, y) !== null;
  }

  private setInteractive(on: boolean): void {
    if (on === this.interactive) return;
    this.interactive = on;
    window.codepet?.setInteractive(on);
  }

  /** Hover debounce 80ms khi RỜI pet (M5-01) — tránh click-through flicker ở rìa. */
  private hoverOffTimer: ReturnType<typeof setTimeout> | undefined;

  private setInteractiveDebounced(on: boolean): void {
    if (on) {
      if (this.hoverOffTimer !== undefined) {
        clearTimeout(this.hoverOffTimer);
        this.hoverOffTimer = undefined;
      }
      this.setInteractive(true);
      return;
    }
    if (this.hoverOffTimer !== undefined) return;
    this.hoverOffTimer = setTimeout(() => {
      this.hoverOffTimer = undefined;
      if (!this.drag) this.setInteractive(false);
    }, 80);
  }

  private setInteractiveNow(on: boolean): void {
    if (this.hoverOffTimer !== undefined) {
      clearTimeout(this.hoverOffTimer);
      this.hoverOffTimer = undefined;
    }
    this.setInteractive(on);
  }

  private bindPointer(): void {
    const el = this.canvas;

    el.addEventListener("pointermove", (e) => {
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const d = this.drag;
      if (!d) {
        this.setInteractiveDebounced(this.hitAt(x, y));
        return;
      }
      if (Math.abs(x - d.sx) + Math.abs(y - d.sy) > 6) d.moved = true;
      if (!d.moved) return;
      const cell = this.cell();
      const gy = this.groundY();
      d.px = d.lx;
      d.py = d.ly;
      d.pt = d.lt;
      d.lx = x;
      d.ly = y;
      d.lt = e.timeStamp;
      this.sakura.x = clampMbX(x - d.dx, this.viewW, cell);
      // top sprite = y - d.dy → b.y tính từ sàn; cho kéo cao tới sát mép trên screen
      this.sakura.y = Math.max(0, Math.min(gy - cell, gy - (y - d.dy) - cell));
      this.sakura.ground = this.sakura.y <= 0;
    });

    el.addEventListener("pointerdown", (e) => {
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const region = this.hitRegion(x, y);
      if (!region) {
        window.codepet?.pokeVSCode();
        return;
      }
      this.setInteractiveNow(true);
      el.setPointerCapture(e.pointerId);
      // đang đu mà bị tóm → buông con trỏ, chuyển sang drag
      if (this.hangPhase !== "none") this.releaseHang("grabbed");
      const b = this.sakura;
      this.drag = {
        sx: x,
        sy: y,
        lx: x,
        ly: y,
        lt: e.timeStamp,
        px: x,
        py: y,
        pt: e.timeStamp,
        moved: false,
        head: region === "head",
        dx: x - b.x,
        dy: y - (this.groundY() - b.y - this.cell()),
      };
      b.dragging = true;
      b.vx = 0;
      b.vy = 0;
      this.setState("dragged", true, 999);
      if (Math.random() < 0.5) this.say(this.pick("dragged"), 2500);
    });

    const release = (e: PointerEvent) => {
      const d = this.drag;
      if (!d) return;
      this.drag = null;
      const b = this.sakura;
      b.dragging = false;
      const rect = this.canvas.getBoundingClientRect();
      if (d.moved) {
        // NÉM: vận tốc theo pointer sample cuối (M5-02 release physics)
        const dtm = Math.max(16, d.lt - d.pt) / 1000;
        const tvx = (d.lx - d.px) / dtm;
        const tvy = -(d.ly - d.py) / dtm; // screen y xuống → ném lên là dương
        b.vx = Math.max(-520, Math.min(520, tvx * 0.8));
        b.vy = Math.max(240, Math.min(780, 320 + tvy * 0.3));
        b.side = b.vx >= 0 ? "right" : "left";
        b.ground = false;
        this.setState("fall", true, 10);
        if (Math.random() < 0.55) this.say(this.pick("thrown"));
        window.codepet?.sendInteraction("interaction.dragged", {
          from: { x: d.sx, y: d.sy },
          to: { x: e.clientX - rect.left, y: e.clientY - rect.top },
        });
      } else {
        // multi-click trong 1.5s → chóng mặt (M5-02)
        const now = e.timeStamp;
        this.clickTimes = this.clickTimes.filter((t) => now - t < 1500);
        this.clickTimes.push(now);
        if (this.clickTimes.length >= 3) {
          this.clickTimes = [];
          this.setState("confused", true, 2);
          this.say(this.pick("too_many"));
        } else if (d.head) {
          this.setState("petted", true, PET_DURATION);
          this.say(this.pick("petted"));
        } else {
          this.setState("jump", true, 0.9);
          if (Math.random() < 0.7) this.say(this.pick("body_poke"));
        }
        window.codepet?.sendInteraction("interaction.clicked", {
          where: d.head ? "head" : "body",
          pos: { x: d.sx, y: d.sy },
        });
      }
      this.setInteractiveNow(false);
    };
    el.addEventListener("pointerup", release);
    el.addEventListener("pointercancel", () => {
      this.drag = null;
      this.sakura.dragging = false;
      this.setInteractiveNow(false);
    });
    el.addEventListener("pointerleave", () => {
      if (!this.drag) this.setInteractiveDebounced(false);
    });
  }

  // ---------------- render ----------------

  render(): void {
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    ctx.clearRect(0, 0, this.viewW, this.viewH);
    if (!this.visible) return;
    ctx.imageSmoothingEnabled = false; // nearest-neighbor, giữ nét pixel (M3-03)
    const cell = this.cell();
    this.drawBody(ctx, this.sakura, cell);
    if (this.speech) this.drawBubble(ctx, this.speech, cell);
    if (this.debug) this.drawHUD(ctx, cell);
  }

  private drawBody(ctx: CanvasRenderingContext2D, b: Body, cell: number): void {
    const gy = this.groundY();
    const top = gy - b.y - cell;
    const facingLeft = b.side === "left";
    const sheet =
      getSheet(b.state) ?? getSheet(SHEET_FALLBACK[b.state] ?? "") ?? getSheet("idle");

    if (hasRealSprites() && sheet) {
      const f = frameAt(sheet, this.clock, facingLeft);
      // đu đưa: lắc nhẹ như con lắc khi hang; squash khi land
      const sway = b.state === "hang" ? Math.sin(this.clock * 2.2) * 2.5 : 0;
      const bounce =
        !this.reducedMotion && this.clock < b.bounceUntil ? Math.sin(this.clock * 18) * 3 : 0;
      const squash = b.state === "land" ? { x: 1.15, y: 0.82 } : { x: 1, y: 1 };
      // bóng đổ — engine vẽ riêng, co giãn theo độ cao; quá cao thì bỏ
      if (b.y < 300) {
        const shadowW = cell * 0.5 * Math.max(0.4, 1 - b.y / 200);
        ctx.fillStyle = "rgba(43,37,48,.18)";
        ctx.beginPath();
        ctx.ellipse(b.x + cell / 2, gy - 3, shadowW / 2, 4, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.save();
      ctx.translate(b.x + cell / 2 + sway, top + cell - bounce);
      if (facingLeft) ctx.scale(-1, 1);
      ctx.scale(squash.x, squash.y);
      const src = sheet.cache[f];
      if (src) {
        ctx.drawImage(src, -cell / 2, -cell + bounce, cell, cell);
      } else {
        const sw = sheet.img.naturalWidth / sheet.cols;
        const sh = sheet.img.naturalHeight / sheet.rows;
        const col = f % sheet.cols;
        const row = Math.floor(f / sheet.cols);
        ctx.drawImage(sheet.img, col * sw, row * sh, sw, sh, -cell / 2, -cell + bounce, cell, cell);
      }
      ctx.restore();
      return;
    }

    // fallback: pixel-chibi placeholder (mọi state đều có sheet placeholder)
    ctx.fillStyle = "#F7B7CD";
    ctx.fillRect(b.x, top, cell, cell);
  }

  /** Bubble có queue + fade + đuôi trỏ pet + word-wrap (M5-03). */
  private drawBubble(
    ctx: CanvasRenderingContext2D,
    s: { text: string; since: number; until: number },
    cell: number,
  ): void {
    const b = this.sakura;
    ctx.save();
    const fadeIn = Math.min(1, (this.clock - s.since) / 0.18);
    const fadeOut = Math.min(1, (s.until - this.clock) / 0.3);
    ctx.globalAlpha = this.reducedMotion ? 1 : Math.max(0, Math.min(fadeIn, fadeOut));

    ctx.font = "12px ui-monospace, -apple-system, sans-serif";
    const maxW = 240;
    const words = s.text.split(/\s+/);
    const lines: string[] = [];
    let line = "";
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxW - 24 && line) {
        lines.push(line);
        line = w;
      } else line = test;
    }
    if (line) lines.push(line);
    if (lines.length > 3) lines.length = 3;

    const w = Math.min(maxW, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 24);
    const h = lines.length * 16 + 10;
    const petTop = this.groundY() - b.y - cell;
    const below = petTop - h - 14 < 0; // pet sát trần (đang đu cao) → bong bóng dưới chân
    const x = Math.max(4, Math.min(this.viewW - w - 4, b.x + cell / 2 - w / 2));
    const y = below ? Math.min(this.viewH - h - 4, petTop + cell + 10) : petTop - h - 10;
    const tailX = Math.max(x + 12, Math.min(x + w - 12, b.x + cell / 2));

    ctx.fillStyle = "rgba(255,255,255,.96)";
    ctx.strokeStyle = "#2B2530";
    ctx.lineWidth = 2;
    roundRect(ctx, x, y, w, h, 10);
    ctx.fill();
    ctx.stroke();
    // đuôi bong bóng
    ctx.beginPath();
    if (!below) {
      ctx.moveTo(tailX - 6, y + h);
      ctx.lineTo(tailX, y + h + 8);
      ctx.lineTo(tailX + 6, y + h);
    } else {
      ctx.moveTo(tailX - 6, y);
      ctx.lineTo(tailX, y - 8);
      ctx.lineTo(tailX + 6, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // che nét stroke chỗ nối đuôi
    ctx.strokeStyle = "rgba(255,255,255,.96)";
    ctx.beginPath();
    ctx.moveTo(tailX - 5, below ? y + 1 : y + h - 1);
    ctx.lineTo(tailX + 5, below ? y + 1 : y + h - 1);
    ctx.stroke();

    ctx.fillStyle = "#2B2530";
    lines.forEach((l, i) => ctx.fillText(l, x + 12, y + 18 + i * 16, w - 24));
    ctx.restore();
  }

  /** Debug HUD (M3-04): ?debug=1 hoặc setting codePet.debugOverlay. */
  private drawHUD(ctx: CanvasRenderingContext2D, cell: number): void {
    const b = this.sakura;
    ctx.save();
    ctx.globalAlpha = 1;
    // hitbox + crosshair con trỏ
    ctx.strokeStyle = "rgba(0,255,120,.8)";
    ctx.lineWidth = 1;
    const top = this.groundY() - b.y - cell;
    ctx.strokeRect(b.x - HOVER_PAD, top - HOVER_PAD, cell + HOVER_PAD * 2, cell + HOVER_PAD * 2);
    ctx.strokeStyle = "rgba(255,80,80,.9)";
    ctx.beginPath();
    ctx.moveTo(0, this.groundY());
    ctx.lineTo(this.viewW, this.groundY());
    ctx.stroke();
    if (this.cursor) {
      ctx.beginPath();
      ctx.moveTo(this.cursor.x - 8, this.cursor.y);
      ctx.lineTo(this.cursor.x + 8, this.cursor.y);
      ctx.moveTo(this.cursor.x, this.cursor.y - 8);
      ctx.lineTo(this.cursor.x, this.cursor.y + 8);
      ctx.stroke();
    }
    const lines = [
      `state=${b.state} phase=${this.hangPhase} timer=${b.timer.toFixed(1)}`,
      `pos=(${b.x.toFixed(0)},${b.y.toFixed(0)}) v=(${b.vx.toFixed(0)},${b.vy.toFixed(0)}) ground=${b.ground}`,
      `fps=${this.fpsEma.toFixed(0)} sprites=${hasRealSprites() ? "real" : "placeholder"} size=${this.size}`,
      `view=${this.viewW}x${this.viewH} floor=${this.floor} lang=${this.lang} rm=${this.reducedMotion}`,
      `cursor=${this.cursor ? `${this.cursor.x.toFixed(0)},${this.cursor.y.toFixed(0)} in=${this.cursor.inside} idle=${(this.cursor.idleMs / 1000).toFixed(0)}s` : "n/a"}`,
      `hangCfg=${this.hangCfg.enabled ? `${this.hangCfg.idleSeconds}s` : "off"} speechQ=${this.speechQueue.length}`,
    ];
    ctx.font = "11px ui-monospace, monospace";
    const bw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 12;
    ctx.fillStyle = "rgba(0,0,0,.6)";
    ctx.fillRect(4, 4, bw, lines.length * 14 + 8);
    ctx.fillStyle = "#7CFC9A";
    lines.forEach((l, i) => ctx.fillText(l, 10, 18 + i * 14));
    ctx.restore();
  }

  get debugBody(): Body {
    return this.sakura;
  }
}

function defaultDuration(s: CharacterStateId): number {
  switch (s) {
    case "celebrate":
      return 3;
    case "confused":
      return 2.5;
    case "petted":
      return PET_DURATION;
    case "work":
      return 8;
    case "sleep":
      return 10;
    case "jump":
      return 1.2;
    case "fall":
      return 10;
    case "land":
      return 0.55;
    case "hang":
      return 3600;
    case "climb":
      return 30;
    default:
      return 3;
  }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
