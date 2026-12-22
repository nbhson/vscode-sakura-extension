/**
 * Character engine (docs/DESIGN.md) — renderer-side simulation + Canvas playback.
 * Fixed-step update driven by requestAnimationFrame; sprite sheets via sprites.ts,
 * placeholder shapes until real art loads.
 */
import type { AnyMsg, CharacterStateId } from "@codepet/shared";
import {
  BAND_HEIGHT,
  WALK_TO_RUN_THRESHOLD,
  clampMbX,
  computeCeil,
  mbAnchorX,
} from "./layout";
import { frameAt, getSheet, hasRealSprites } from "./sprites";

export type Side = "left" | "right";

export interface VsCodeInfo {
  focused: boolean;
  width: number; // VS Code window width (0 = unknown → band width)
}

interface Body {
  name: "sakura" | "mb";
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

const SPEED_WALK = 60;
const SPEED_RUN = 220;
const GRAVITY = 2600;
const PET_DURATION = 2.5;
const HOVER_PAD = 10;

const SPEECH: Record<"vi" | "en", Record<string, string[]>> = {
  vi: {
    build_ok: ["Build ngon rồi! 🎉", "Xanh hết, approve luôn!"],
    build_fail: ["Ối, lỗi kìa…", "Thử lại nha, được mà!"],
    errors: ["Nhiều lỗi ghê 😵", "Debug đi, mình coi nè!"],
    commit: ["Commit đẹp ghê! ✨", "Git log sáng rỡ~"],
    petted: ["Hihi, ngứa~ 💗", "Pet nữa đi mà!"],
    saved: ["Save rồi, neat!"],
    bored: ["Buồn ngủ quá… 💤"],
  },
  en: {
    build_ok: ["Build passed! 🎉", "All green — ship it!"],
    build_fail: ["Oops, build failed…", "Retry, you got this!"],
    errors: ["So many errors 😵", "Time to debug!"],
    commit: ["Nice commit! ✨"],
    petted: ["Hehe, tickle~ 💗", "More pets please!"],
    saved: ["Saved, neat!"],
    bored: ["So sleepy… 💤"],
  },
};

export class CharacterEngine {
  private sakura: Body;
  private mb: Body;
  private ceil = 0;
  private clock = 0;
  private speech: { text: string; until: number } | null = null;
  private lang: "vi" | "en" = "vi";
  private size: "sm" | "md" | "lg" = "md";
  private speed: "calm" | "normal" = "normal";
  private visible = true;
  private hover: "sakura" | "mb" | null = null;
  private vsCode: VsCodeInfo = { focused: false, width: 0 };
  private drag: {
    body: Body;
    sx: number;
    sy: number;
    lx: number;
    lt: number;
    moved: boolean;
    dx: number;
    dy: number;
  } | null = null;
  private interactive = false;

  constructor(
    private canvas: HTMLCanvasElement,
    private bandWidth: number,
  ) {
    this.resize();
    this.sakura = this.makeBody("sakura", bandWidth * 0.35, "right");
    this.mb = this.makeBody("mb", this.anchorX(), "left");
    this.bindPointer();
  }

  private makeBody(name: Body["name"], x: number, side: Side): Body {
    return {
      name,
      x,
      y: 0,
      vx: 0,
      vy: 0,
      side,
      state: name === "mb" ? "sleep" : "idle",
      timer: 3,
      cooldown: 0,
      ground: true,
      dragging: false,
      bounceUntil: 0,
    };
  }

  private cell(): number {
    return this.size === "sm" ? 48 : this.size === "lg" ? 96 : 64;
  }

  private cssHeight(): number {
    return this.size === "lg" ? BAND_HEIGHT + 40 : BAND_HEIGHT;
  }

  private resize(): void {
    this.canvas.width = Math.max(1, Math.floor(this.bandWidth * devicePixelRatio));
    this.canvas.height = Math.max(1, Math.floor(this.cssHeight() * devicePixelRatio));
    this.canvas.style.height = `${this.cssHeight()}px`;
    this.ceil = computeCeil(this.bandWidth, this.cssHeight());
  }

  /** MB anchor: right edge, inset from window edge per DESIGN.md §3. */
  private anchorX(): number {
    return mbAnchorX(this.bandWidth, this.cell(), this.vsCode.width || this.bandWidth, false);
  }

  // ---------------- public API ----------------

  setBandWidth(w: number): void {
    this.bandWidth = w;
    this.resize();
    this.mb.x = clampMbX(this.anchorX(), w, this.cell());
    this.sakura.x = clampMbX(this.sakura.x, w, this.cell());
  }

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
      case "focus.changed":
        this.vsCode.focused = m.payload.focused;
        if (!m.payload.focused && this.mb.state === "sleep" === false) {
          /* VS Code lost focus → MB free to wander (handled in mbAI) */
        }
        break;
      case "command.state":
        this.setState(this.sakura, m.payload.state, m.payload.force ?? false);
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
        this.setState(this.sakura, m.payload.mood === "sad" ? "confused" : "idle", true);
        break;
      case "idle.tick":
        if (m.payload.seconds > 300 && this.sakura.state === "idle")
          this.setState(this.sakura, "sleep");
        break;
      default:
        break;
    }
  }

  private react(state: CharacterStateId, speechKey: string | null, dur?: number): void {
    this.setState(this.sakura, state, true, dur);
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
    this.setState(this.sakura, map[emote] ?? "celebrate", true);
  }

  /** Called by main when the user clicked the band and VS Code was raised. */
  onPoke(): void {
    if (this.mb.state === "sleep") this.setState(this.mb, "idle", true, 3);
  }

  // ---------------- simulation ----------------

  update(dt: number): void {
    if (!this.visible) return;
    this.clock += dt;
    this.roamAI(this.sakura, dt);
    this.mbAI(this.mb, dt);
    this.physics(this.sakura, dt);
    this.physics(this.mb, dt);
    if (this.speech && this.clock > this.speech.until) this.speech = null;
  }

  /** Sakura wanders the whole band; pauses at random. */
  private roamAI(b: Body, dt: number): void {
    if (b.dragging || b.cooldown > 0) {
      b.cooldown -= dt;
      return;
    }
    b.timer -= dt;
    if (b.timer > 0) return;
    const r = Math.random();
    b.side = Math.random() < 0.5 ? "left" : "right";
    if (r < 0.3) this.setState(b, "idle", false, 2 + Math.random() * 3);
    else if (r < 0.65) this.setState(b, "walk", false, 3 + Math.random() * 4);
    else if (r < 0.78) this.setState(b, "run", false, 1.5 + Math.random() * 2);
    else if (r < 0.88) this.setState(b, "jump", false, 1.2);
    else if (r < 0.95) this.setState(b, "work", false, 6 + Math.random() * 6);
    else this.setState(b, "sleep", false, 8 + Math.random() * 10);
  }

  /**
   * MB (DESIGN.md §3): VS Code active → patrol near status bar (anchored right,
   * inset-aware, walk → run near target). Inactive → roam like Sakura.
   */
  private mbAI(b: Body, dt: number): void {
    if (b.dragging) return;
    if (b.cooldown > 0) {
      b.cooldown -= dt;
      return;
    }
    if (this.vsCode.focused) {
      const target = this.anchorX();
      const dist = target - b.x;
      if (Math.abs(dist) < WALK_TO_RUN_THRESHOLD) {
        if (b.state !== "idle") this.setState(b, "idle", false, 2 + Math.random() * 5);
        return;
      }
      const st: CharacterStateId = Math.abs(dist) < 160 ? "walk" : "run";
      const toward: Side = dist > 0 ? "right" : "left";
      if (b.state !== st || b.side !== toward) this.setState(b, st, false, 4);
      b.side = toward;
    } else {
      this.roamAI(b, dt);
    }
  }

  private physics(b: Body, dt: number): void {
    if (b.dragging) return;
    const cell = this.cell();

    b.vx =
      b.state === "walk"
        ? SPEED_WALK * (this.speed === "calm" ? 0.6 : 1) * (b.side === "right" ? 1 : -1)
        : b.state === "run"
          ? SPEED_RUN * (this.speed === "calm" ? 0.7 : 1) * (b.side === "right" ? 1 : -1)
          : 0;
    b.x = clampMbX(b.x + b.vx * dt, this.bandWidth, cell);

    // bounce at band edges while roaming
    if ((b.x <= 0 && b.vx < 0) || (b.x >= this.bandWidth - cell && b.vx > 0)) {
      if (b.state === "walk" || b.state === "run") {
        b.side = b.side === "right" ? "left" : "right";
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
        if (b.state === "jump" || b.state === "dragged") this.setState(b, "idle", false, 2);
      }
    }
  }

  private setState(
    b: Body,
    next: CharacterStateId,
    force = false,
    duration?: number,
  ): void {
    if (b.state === next && !force) return;
    const prev = b.state;
    b.state = next;
    b.timer = duration ?? defaultDuration(next);
    b.cooldown = 0.35;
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

  // ---------------- pointer interaction (M4) ----------------

  private bodyRect(b: Body) {
    const cell = this.cell();
    const h = this.cssHeight();
    return { x: b.x, y: h - b.y - cell, w: cell, h: cell };
  }

  private hitAt(x: number, y: number): Body | null {
    for (const b of [this.sakura, this.mb]) {
      const r = this.bodyRect(b);
      if (x >= r.x - HOVER_PAD && x <= r.x + r.w + HOVER_PAD && y >= r.y - HOVER_PAD && y <= r.y + r.h + HOVER_PAD)
        return b;
    }
    return null;
  }

  private setInteractive(on: boolean): void {
    if (on === this.interactive) return;
    this.interactive = on;
    window.codepet?.setInteractive(on);
  }

  private bindPointer(): void {
    const el = this.canvas;

    // While click-through, forwarded moves still arrive → toggle interactivity on hover.
    el.addEventListener("pointermove", (e) => {
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const d = this.drag;
      if (!d) {
        this.hover = this.hitAt(x, y)?.name ?? null;
        this.setInteractive(this.hover !== null);
        return;
      }
      if (Math.abs(x - d.sx) + Math.abs(y - d.sy) > 6) d.moved = true;
      if (!d.moved) return;
      const cell = this.cell();
      const H = this.cssHeight();
      const now = performance.now();
      const dt = Math.max(16, now - d.lt) / 1000;
      const nx = clampMbX(x - d.dx, this.bandWidth, cell);
      const ny = Math.max(0, Math.min(H - cell - this.ceil, H - y - d.dy));
      d.body.vx = (nx - d.body.x) / dt;
      d.body.x = nx;
      d.body.y = ny;
      d.body.ground = ny <= 0;
      d.lx = x;
      d.lt = now;
    });

    el.addEventListener("pointerdown", (e) => {
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const body = this.hitAt(x, y);
      if (!body) {
        window.codepet?.pokeVSCode();
        return;
      }
      this.setInteractive(true);
      el.setPointerCapture(e.pointerId);
      this.drag = {
        body,
        sx: x,
        sy: y,
        lx: x,
        lt: e.timeStamp,
        moved: false,
        dx: x - body.x,
        dy: y - (this.cssHeight() - body.y - this.cell()),
      };
      body.dragging = true;
      this.setState(body, "dragged", true, 999);
    });

    const release = (e: PointerEvent) => {
      const d = this.drag;
      if (!d) return;
      this.drag = null;
      d.body.dragging = false;
      const rect = this.canvas.getBoundingClientRect();
      if (d.moved) {
        // dragged & released → small hop then run off toward release direction
        d.body.side = e.clientX - rect.left >= d.lx ? "right" : "left";
        d.body.vy = 320;
        d.body.ground = false;
        this.setState(d.body, "run", true, 0.9);
      } else {
        // simple click → pet reaction (hearts from Sakura; MB bounces back to status bar)
        this.say(this.pick("petted"));
        this.setState(this.sakura, "petted", true, PET_DURATION);
        if (d.body.name === "mb") d.body.bounceUntil = this.clock + PET_DURATION;
        window.codepet?.sendInteraction("interaction.clicked", {
          where: "body",
          pos: { x: d.sx, y: d.sy },
        });
      }
      this.setInteractive(false);
    };
    el.addEventListener("pointerup", release);
    el.addEventListener("pointercancel", () => {
      if (this.drag) this.drag.body.dragging = false;
      this.drag = null;
      this.setInteractive(false);
    });

    el.addEventListener("pointerleave", () => {
      if (!this.drag) {
        this.hover = null;
        this.setInteractive(false);
      }
    });
  }

  // ---------------- render ----------------

  render(): void {
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    const H = this.cssHeight();
    ctx.clearRect(0, 0, this.bandWidth, H);
    if (!this.visible) return;

    const cell = this.cell();
    this.drawBody(ctx, this.mb, H, cell);
    this.drawBody(ctx, this.sakura, H, cell);
    if (this.speech) this.drawBubble(ctx, this.speech.text, this.sakura, H, cell);
  }

  private drawBody(ctx: CanvasRenderingContext2D, b: Body, H: number, cell: number): void {
    const top = H - b.y - cell;
    const facingLeft = b.side === "left";
    const sheet = getSheet(b.state) ?? getSheet("idle");

    if (hasRealSprites() && sheet) {
      const f = frameAt(sheet, this.clock, facingLeft);
      const sw = sheet.img.naturalWidth / sheet.cols;
      const sh = sheet.img.naturalHeight / sheet.rows;
      const col = f % sheet.cols;
      const row = Math.floor(f / sheet.cols);
      // bounce squash on petted
      const bounce = this.clock < b.bounceUntil ? Math.sin(this.clock * 18) * 3 : 0;
      ctx.save();
      ctx.translate(b.x + cell / 2, top + cell - bounce);
      if (facingLeft) ctx.scale(-1, 1);
      ctx.drawImage(
        sheet.img,
        col * sw,
        row * sh,
        sw,
        sh,
        -cell / 2,
        -cell + bounce,
        cell,
        cell,
      );
      ctx.restore();
      return;
    }

    // ---------- placeholder (M1 art) ----------
    const pink = b.name === "sakura";
    ctx.save();
    ctx.translate(b.x + cell / 2, top + cell / 2);
    if (this.clock < b.bounceUntil) ctx.rotate(Math.sin(this.clock * 20) * 0.08);
    ctx.fillStyle = pink ? "#F7B7CD" : "#2B2530";
    ctx.strokeStyle = pink ? "#2B2530" : "#F7B7CD";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, cell * 0.38, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pink ? "#2B2530" : "#F7B7CD";
    for (const ex of [-1, 1]) ctx.fillRect(ex * 8 - 2, -6, 4, 8);
    ctx.restore();
    if (b.state === "sleep") {
      ctx.fillStyle = "#5A5160";
      ctx.font = `${Math.round(cell * 0.24)}px ui-monospace, monospace`;
      ctx.fillText("z", b.x + cell * 0.78, top + cell * 0.2);
    }
  }

  private drawBubble(
    ctx: CanvasRenderingContext2D,
    text: string,
    b: Body,
    H: number,
    cell: number,
  ): void {
    ctx.font = "12px ui-monospace, -apple-system, sans-serif";
    const w = Math.min(280, ctx.measureText(text).width + 20);
    const x = Math.max(4, Math.min(this.bandWidth - w - 4, b.x + cell / 2 - w / 2));
    const y = Math.max(this.ceil + 2, H - b.y - cell - 36);
    ctx.fillStyle = "rgba(255,255,255,.96)";
    ctx.strokeStyle = "#2B2530";
    ctx.lineWidth = 2;
    roundRect(ctx, x, y, w, 26, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#2B2530";
    ctx.fillText(text, x + 10, y + 17, w - 20);
  }

  get debugBodies(): { sakura: Body; mb: Body; ceil: number } {
    return { sakura: this.sakura, mb: this.mb, ceil: this.ceil };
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
