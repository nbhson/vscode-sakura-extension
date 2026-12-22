/**
 * Character engine (docs/DESIGN.md) — MỘT nhân vật Sakura.
 * Canvas playback của sprite sheets thật (sprites.ts), easing movement,
 * jump/throw physics, click/drag interaction, speech bubbles, protocol plugins.
 */
import type { AnyMsg, CharacterStateId } from "@codepet/shared";
import { clampMbX } from "./layout";
import { frameAt, getSheet, hasRealSprites } from "./sprites";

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

const SPEED_WALK = 55;
const SPEED_RUN = 210;
const GRAVITY = 2600;
const PET_DURATION = 2.5;
const HOVER_PAD = 8;
const ACCEL = 8; // vx ramp (giây⁻¹) — hết kiểu "trượt băng"

const SPEECH: Record<"vi" | "en", Record<string, string[]>> = {
  vi: {
    build_ok: ["Build ngon rồi! 🎉", "Xanh hết, approve luôn!"],
    build_fail: ["Ối, lỗi kìa…", "Thử lại nha, được mà!"],
    errors: ["Nhiều lỗi ghê 😵", "Debug đi, mình coi nè!"],
    commit: ["Commit đẹp ghê! ✨", "Git log sáng rỡ~"],
    petted: ["Hihi, ngứa~ 💗", "Pet nữa đi mà!"],
    saved: ["Save rồi, neat!"],
    bored: ["Buồn ngủ quá… 💤"],
    poke: ["Ủa? Gọi mình hả~"],
  },
  en: {
    build_ok: ["Build passed! 🎉", "All green — ship it!"],
    build_fail: ["Oops, build failed…", "Retry, you got this!"],
    errors: ["So many errors 😵", "Time to debug!"],
    commit: ["Nice commit! ✨"],
    petted: ["Hehe, tickle~ 💗", "More pets please!"],
    saved: ["Saved, neat!"],
    bored: ["So sleepy… 💤"],
    poke: ["Hm? You called me~"],
  },
};

export class CharacterEngine {
  private sakura: Body;
  private clock = 0;
  private viewW: number;
  private viewH: number;
  /** px từ đáy canvas lên mặt sàn pet đứng (vscode status bar + fine-tune). */
  private floor = 24;
  private speech: { text: string; until: number } | null = null;
  private lang: "vi" | "en" = "vi";
  private size: "sm" | "md" | "lg" = "sm";
  private speed: "calm" | "normal" = "normal";
  private visible = true;
  private interactive = false;
  private drag: {
    sx: number;
    sy: number;
    lx: number;
    lt: number;
    moved: boolean;
    dx: number;
    dy: number;
  } | null = null;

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

  // ---------------- protocol ----------------

  onEvent(m: AnyMsg): void {
    switch (m.type) {
      case "build.result":
        if (m.payload.ok) this.react("celebrate", "build_ok");
        else this.react("confused", "build_fail");
        break;
      case "problems.count":
        if (m.payload.errors > 0) this.react("confused", "errors");
        break;
      case "git.committed":
        this.react("celebrate", "commit");
        break;
      case "editor.saved":
        if (Math.random() < 0.25) this.say(this.pick("saved"));
        this.react("work", null, 4);
        break;
      case "command.state":
        this.setState(m.payload.state, m.payload.force ?? false);
        break;
      case "command.emote":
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
        this.setState(m.payload.mood === "sad" ? "confused" : "idle", true);
        break;
      case "idle.tick":
        if (m.payload.seconds > 300 && this.sakura.state === "idle") this.setState("sleep");
        break;
      default:
        break;
    }
  }

  private react(state: CharacterStateId, speechKey: string | null, dur?: number): void {
    this.setState(state, true, dur);
    if (speechKey) this.say(this.pick(speechKey));
  }

  applySettings(s: {
    speed?: "calm" | "normal" | "hyper";
    size?: "sm" | "md" | "lg";
    language?: "auto" | "vi" | "en";
  }): void {
    if (s.language && s.language !== "auto") this.lang = s.language;
    if (s.size) {
      this.size = s.size;
      this.resize();
    }
    if (s.speed) this.speed = s.speed === "hyper" ? "normal" : s.speed;
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.canvas.style.opacity = v ? "1" : "0";
  }

  say(text: string, ms = 4000): void {
    if (!text) return;
    this.speech = { text, until: this.clock + ms / 1000 };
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

  // ---------------- simulation ----------------

  update(dt: number): void {
    if (!this.visible) return;
    this.clock += dt;
    const b = this.sakura;

    if (!b.dragging && b.cooldown <= 0) this.roamAI(b, dt);
    else if (b.cooldown > 0) b.cooldown -= dt;

    // easing vận tốc — đi/dừng từ từ
    const target =
      b.state === "walk"
        ? SPEED_WALK * (this.speed === "calm" ? 0.6 : 1) * (b.side === "right" ? 1 : -1)
        : b.state === "run"
          ? SPEED_RUN * (this.speed === "calm" ? 0.7 : 1) * (b.side === "right" ? 1 : -1)
          : 0;
    b.vx += (target - b.vx) * Math.min(1, dt * ACCEL);
    if (Math.abs(b.vx) < 2) b.vx = 0;
    const cell = this.cell();
    b.x = clampMbX(b.x + b.vx * dt, this.viewW, cell);

    // quay đầu tại mép + khựng nhẹ (tự nhiên hơn bật ngược tức thì)
    if ((b.x <= 0 && b.vx < 0) || (b.x >= this.viewW - cell && b.vx > 0)) {
      if (b.state === "walk" || b.state === "run") {
        b.vx = 0;
        b.side = b.side === "right" ? "left" : "right";
        b.cooldown = 0.25;
        b.timer = Math.max(b.timer, 1.5);
      }
    }

    if (b.state === "jump" && b.ground) {
      b.vy = 700;
      b.ground = false;
    }
    if (!b.ground || b.y > 0 || b.vy !== 0) {
      b.vy -= GRAVITY * dt;
      b.y = Math.max(0, b.y + b.vy * dt);
      if (b.y === 0) {
        b.ground = true;
        b.vy = 0;
        if (b.state === "jump" || b.state === "dragged") this.setState("idle", false, 2);
      }
    }
    if (this.speech && this.clock > this.speech.until) this.speech = null;
  }

  /** Weighted-random roaming. */
  private roamAI(b: Body, dt: number): void {
    b.timer -= dt;
    if (b.timer > 0) return;
    const r = Math.random();
    b.side = Math.random() < 0.5 ? "left" : "right";
    if (r < 0.3) this.setState("idle", false, 2 + Math.random() * 3);
    else if (r < 0.62) this.setState("walk", false, 3 + Math.random() * 4);
    else if (r < 0.74) this.setState("run", false, 1.5 + Math.random() * 2);
    else if (r < 0.83) this.setState("jump", false, 1.2);
    else if (r < 0.92) this.setState("work", false, 6 + Math.random() * 6);
    else this.setState("sleep", false, 8 + Math.random() * 10);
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

  private hitAt(x: number, y: number): boolean {
    const cell = this.cell();
    const b = this.sakura;
    const top = this.groundY() - b.y - cell;
    return x >= b.x - HOVER_PAD && x <= b.x + cell + HOVER_PAD && y >= top - HOVER_PAD && y <= top + cell + HOVER_PAD;
  }

  private setInteractive(on: boolean): void {
    if (on === this.interactive) return;
    this.interactive = on;
    window.codepet?.setInteractive(on);
  }

  private bindPointer(): void {
    const el = this.canvas;

    el.addEventListener("pointermove", (e) => {
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const d = this.drag;
      if (!d) {
        this.setInteractive(this.hitAt(x, y));
        return;
      }
      if (Math.abs(x - d.sx) + Math.abs(y - d.sy) > 6) d.moved = true;
      if (!d.moved) return;
      const cell = this.cell();
      const gy = this.groundY();
      this.sakura.x = clampMbX(x - d.dx, this.viewW, cell);
      // top sprite = y - d.dy → b.y tính từ sàn; cho kéo cao tới sát mép trên screen
      this.sakura.y = Math.max(0, Math.min(gy - cell, gy - (y - d.dy) - cell));
      this.sakura.ground = this.sakura.y <= 0;
      d.lx = x;
      d.lt = e.timeStamp;
    });

    el.addEventListener("pointerdown", (e) => {
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (!this.hitAt(x, y)) {
        window.codepet?.pokeVSCode();
        return;
      }
      this.setInteractive(true);
      el.setPointerCapture(e.pointerId);
      const b = this.sakura;
      this.drag = {
        sx: x,
        sy: y,
        lx: x,
        lt: e.timeStamp,
        moved: false,
        dx: x - b.x,
        dy: y - (this.groundY() - b.y - this.cell()),
      };
      b.dragging = true;
      this.setState("dragged", true, 999);
    });

    const release = (e: PointerEvent) => {
      const d = this.drag;
      if (!d) return;
      this.drag = null;
      const b = this.sakura;
      b.dragging = false;
      const rect = this.canvas.getBoundingClientRect();
      if (d.moved) {
        b.side = e.clientX - rect.left >= d.lx ? "right" : "left";
        b.vy = 320;
        b.ground = false;
        this.setState("run", true, 0.9);
      } else {
        this.setState("petted", true, PET_DURATION);
        this.say(this.pick("petted"));
        window.codepet?.sendInteraction("interaction.clicked", {
          where: "body",
          pos: { x: d.sx, y: d.sy },
        });
      }
      this.setInteractive(false);
    };
    el.addEventListener("pointerup", release);
    el.addEventListener("pointercancel", () => {
      this.drag = null;
      this.sakura.dragging = false;
      this.setInteractive(false);
    });
    el.addEventListener("pointerleave", () => {
      if (!this.drag) this.setInteractive(false);
    });
  }

  // ---------------- render ----------------

  render(): void {
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    ctx.clearRect(0, 0, this.viewW, this.viewH);
    if (!this.visible) return;
    const cell = this.cell();
    this.drawBody(ctx, this.sakura, cell);
    if (this.speech) this.drawBubble(ctx, this.speech.text, this.sakura, cell);
  }

  private drawBody(ctx: CanvasRenderingContext2D, b: Body, cell: number): void {
    const gy = this.groundY();
    const top = gy - b.y - cell;
    const facingLeft = b.side === "left";
    const sheet = getSheet(b.state) ?? getSheet("idle");

    if (hasRealSprites() && sheet) {
      const f = frameAt(sheet, this.clock, facingLeft);
      const sw = sheet.img.naturalWidth / sheet.cols;
      const sh = sheet.img.naturalHeight / sheet.rows;
      const col = f % sheet.cols;
      const row = Math.floor(f / sheet.cols);
      const bounce = this.clock < b.bounceUntil ? Math.sin(this.clock * 18) * 3 : 0;
      // bóng đổ — engine vẽ riêng, co giãn theo độ cao
      const shadowW = cell * 0.5 * Math.max(0.4, 1 - b.y / 200);
      ctx.fillStyle = "rgba(43,37,48,.18)";
      ctx.beginPath();
      ctx.ellipse(b.x + cell / 2, gy - 3, shadowW / 2, 4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.save();
      ctx.translate(b.x + cell / 2, top + cell - bounce);
      if (facingLeft) ctx.scale(-1, 1);
      ctx.drawImage(sheet.img, col * sw, row * sh, sw, sh, -cell / 2, -cell + bounce, cell, cell);
      ctx.restore();
      return;
    }

    // fallback: pixel-chibi placeholder (mọi state đều có sheet placeholder)
    ctx.fillStyle = "#F7B7CD";
    ctx.fillRect(b.x, top, cell, cell);
  }

  private drawBubble(
    ctx: CanvasRenderingContext2D,
    text: string,
    b: Body,
    cell: number,
  ): void {
    ctx.font = "12px ui-monospace, -apple-system, sans-serif";
    const w = Math.min(280, ctx.measureText(text).width + 20);
    const x = Math.max(4, Math.min(this.viewW - w - 4, b.x + cell / 2 - w / 2));
    const y = Math.max(4, this.groundY() - b.y - cell - 36);
    ctx.fillStyle = "rgba(255,255,255,.96)";
    ctx.strokeStyle = "#2B2530";
    ctx.lineWidth = 2;
    roundRect(ctx, x, y, w, 26, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#2B2530";
    ctx.fillText(text, x + 10, y + 17, w - 20);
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
