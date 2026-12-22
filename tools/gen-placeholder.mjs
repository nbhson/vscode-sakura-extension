#!/usr/bin/env node
// tools/gen-placeholder.mjs
// Sinh sprite sheets placeholder cho Sakura (M3-05) — pure Node, không dependency.
// Output: assets/characters/sakura/*.png + metadata.json + preview.html
//
// Mỗi sheet = 1 hàng, cell 64x64, anchor chân giữa (32,63).
// Chạy: node tools/gen-placeholder.mjs

import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "assets/characters/sakura");
mkdirSync(OUT, { recursive: true });

const CELL = 64;
const P = {
  outline: [43, 37, 48, 255],
  skin: [255, 217, 196, 255],
  skinShade: [242, 185, 160, 255],
  hair: [247, 168, 184, 255],
  hairShade: [232, 139, 161, 255],
  hairTip: [255, 240, 230, 255],
  hoodie: [245, 247, 250, 255],
  hoodieShade: [216, 222, 233, 255],
  shorts: [46, 58, 89, 255],
  shoe: [247, 108, 156, 255],
  eye: [124, 77, 184, 255],
  white: [255, 255, 255, 255],
  blush: [247, 168, 184, 230],
  laptop: [154, 165, 184, 255],
  screen: [190, 227, 248, 255],
  zzz: [139, 147, 167, 255],
  petal: [247, 168, 184, 255],
  heart: [247, 108, 156, 255],
  mark: [124, 77, 184, 255],
};

// ---------- tiny pixel buffer ----------
class Buf {
  constructor(w, h) {
    this.w = w; this.h = h;
    this.d = new Uint8Array(w * h * 4); // transparent
  }
  set(x, y, c) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    this.d[i] = c[0]; this.d[i + 1] = c[1]; this.d[i + 2] = c[2]; this.d[i + 3] = c[3];
  }
  rect(x, y, w, h, c) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c);
  }
  rectOutline(x, y, w, h, c) {
    for (let i = 0; i < w; i++) { this.set(x + i, y, c); this.set(x + i, y + h - 1, c); }
    for (let j = 0; j < h; j++) { this.set(x, y + j, c); this.set(x + w - 1, y + j, c); }
  }
  ellipse(cx, cy, rx, ry, c) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x - cx) / rx, dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1.02) this.set(x, y, c);
      }
  }
  blit(src, ox, oy) {
    for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) {
      const i = (y * src.w + x) * 4;
      if (src.d[i + 3] === 0) continue;
      this.set(x + ox, y + oy, [src.d[i], src.d[i + 1], src.d[i + 2], src.d[i + 3]]);
    }
  }
}

// ---------- character drawing ----------
// o = { bob, legL, legR, armL, armR, headTilt, blink, eyesClosed, mouth,
//       sitting, lying, lean, showLaptop, zzzFrame, petalFrame, heartFrame, questionFrame }
function drawSakura(b, ox, oy, o = {}) {
  const s = (x, y, c) => b.set(ox + x, oy + y, c);
  const r = (x, y, w, h, c) => b.rect(ox + x, oy + y, w, h, c);
  const e = (cx, cy, rx, ry, c) => b.ellipse(ox + cx, oy + cy, rx, ry, c);
  const bob = o.bob || 0, tilt = o.headTilt || 0, lean = o.lean || 0;

  if (o.lying) {
    // ngủ cuộn: body blob nằm, đầu bên trái
    e(32, 52, 14, 8, P.hoodie);
    e(22, 46, 10, 9, P.skin);
    e(21, 42, 11, 8, P.hair);
    r(12, 44, 3, 8, P.hairTip);
    r(19, 46, 3, 1, P.outline); r(25, 46, 3, 1, P.outline); // mắt nhắm
    if (o.zzzFrame >= 0) {
      const zs = [[28, 34, 1], [31, 30, 2], [35, 25, 3]];
      for (let i = 0; i <= Math.min(o.zzzFrame, 2); i++) {
        const [zx, zy, n] = zs[i];
        r(zx, zy, n + 1, 1, P.zzz); s(zx + n, zy + 1, P.zzz); s(zx, zy + 2, P.zzz); r(zx, zy + 2, n + 1, 1, P.zzz);
      }
    }
    return;
  }

  // --- legs (feet baseline y=62) ---
  const legL = o.legL || 0, legR = o.legR || 0;
  const legY = o.sitting ? 54 : 50;
  if (o.sitting) {
    r(24, 54, 16, 3, P.skin); // chân khoanh
    r(22, 56, 8, 3, P.shoe); r(34, 56, 8, 3, P.shoe);
  } else {
    r(27 + legL, legY, 3, 10, P.skin);
    r(34 + legR, legY, 3, 10, P.skin);
    r(27 + legL, legY + 6, 3, 2, P.white); // tất
    r(34 + legR, legY + 6, 3, 2, P.white);
    r(25 + legL, 60, 6, 3, P.shoe);
    r(33 + legR, 60, 6, 3, P.shoe);
    r(25 + legL, 60, 6, 1, P.outline);
    r(33 + legR, 60, 6, 1, P.outline);
  }

  // --- body: hoodie ---
  const by = 31 + bob + (o.sitting ? 6 : 0);
  r(23 + lean, by, 18, 15, P.hoodie);
  r(23 + lean, by + 13, 18, 2, P.hoodieShade);
  r(25 + lean, by + 15, 14, 4, P.shorts); // quần
  // logo hoa anh đào
  const ex = 32 + lean, ey = by + 6;
  s(ex, ey - 1, P.petal); s(ex, ey + 1, P.petal); s(ex - 1, ey, P.petal); s(ex + 1, ey, P.petal); s(ex, ey, P.heart);

  // --- arms ---
  const armL = o.armL || "down", armR = o.armR || "down";
  const drawArm = (side, pose) => {
    const sx = side === "L" ? 22 + lean : 42 + lean;
    const dir = side === "L" ? -1 : 1;
    if (pose === "down") { r(sx - (dir < 0 ? 2 : 0), by + 3, 3, 8, P.hoodie); r(sx - (dir < 0 ? 2 : 0), by + 11, 3, 2, P.skin); }
    else if (pose === "up") { r(sx - (dir < 0 ? 2 : 0) + dir, by - 6, 3, 8, P.hoodie); r(sx - (dir < 0 ? 2 : 0) + dir * 2, by - 9, 3, 3, P.skin); }
    else if (pose === "type") { r(sx + dir * 2, by + 6, 4, 3, P.hoodie); r(sx + dir * 4, by + 8, 3, 2, P.skin); }
    else if (pose === "dangle") { r(sx - (dir < 0 ? 1 : 1), by - 10, 3, 10, P.hoodie); r(sx - 1, by - 13, 3, 3, P.skin); }
    else if (pose === "scratch") { r(sx + dir * 2, by - 14, 3, 9, P.hoodie); r(sx + dir * 3, by - 17, 3, 3, P.skin); }
  };
  drawArm("L", armL); drawArm("R", armR);

  // --- head ---
  const hy = 19 + bob + tilt * 0 + (o.sitting ? 4 : 0);
  const hx = 32 + lean + tilt;
  if (o.showLaptop) {
    r(24, by + 9, 16, 2, P.laptop);
    r(24, by + 3, 16, 6, P.laptop);
    r(25, by + 4, 14, 4, o.laptopFlicker ? P.white : P.screen);
  }
  e(hx, hy, 12, 11, P.skin);            // mặt
  e(hx, hy - 4, 13, 9, P.hair);         // tóc đỉnh
  r(hx - 13, hy - 4, 26, 4, P.hair);    // fringe
  r(hx - 14, hy - 2, 4, 12, P.hair);    // tóc mai trái
  r(hx + 10, hy - 2, 4, 12, P.hair);    // tóc mai phải
  r(hx - 14, hy + 8, 4, 3, P.hairTip);
  r(hx + 10, hy + 8, 4, 3, P.hairTip);
  // ahoge
  s(hx, hy - 14, P.hair); s(hx + 1, hy - 15, P.hair); s(hx + 2, hy - 14, P.hair); s(hx + 2, hy - 13, P.hair);

  // mắt
  const ey2 = hy + 1;
  if (o.eyesClosed) {
    r(hx - 7, ey2 + 1, 4, 1, P.outline); r(hx + 3, ey2 + 1, 4, 1, P.outline);
  } else if (o.blink) {
    r(hx - 7, ey2 + 1, 4, 1, P.outline); r(hx + 3, ey2 + 1, 4, 1, P.outline);
  } else {
    r(hx - 7, ey2 - 1, 4, 5, P.white); r(hx + 3, ey2 - 1, 4, 5, P.white);
    r(hx - 6, ey2, 3, 3, P.eye); r(hx + 4, ey2, 3, 3, P.eye);
    s(hx - 6, ey2, P.white); s(hx + 4, ey2, P.white);
  }
  // má hồng + miệng
  r(hx - 10, ey2 + 4, 2, 1, P.blush); r(hx + 8, ey2 + 4, 2, 1, P.blush);
  if (o.mouth === "open") { r(hx - 1, ey2 + 5, 3, 2, P.outline); }
  else if (o.mouth === "pout") { r(hx - 1, ey2 + 6, 2, 1, P.outline); }
  else { r(hx - 1, ey2 + 5, 2, 1, P.outline); }

  // fx
  if (o.questionFrame >= 0) {
    const q = [[hx + 10, hy - 16], [hx + 12, hy - 18]];
    for (let i = 0; i <= Math.min(o.questionFrame, 1); i++) {
      const [qx, qy] = q[i];
      r(qx, qy, 3, 1, P.mark); r(qx + 2, qy + 1, 1, 1, P.mark); r(qx + 1, qy + 2, 1, 1, P.mark);
      r(qx + 1, qy + 4, 1, 1, P.mark);
    }
  }
  if (o.petalFrame >= 0) {
    const spots = [[8, 12], [52, 8], [12, 44], [54, 40], [20, 4], [44, 52]];
    for (let i = 0; i <= Math.min(o.petalFrame, 5); i++) {
      const [px, py] = spots[i];
      r(px, py, 2, 1, P.petal); r(px, py + 1, 1, 1, P.petal);
    }
  }
  if (o.heartFrame >= 0) {
    const hx2 = hx + 12, hy2 = hy - 14;
    s(hx2, hy2, P.heart); s(hx2 + 2, hy2, P.heart);
    r(hx2, hy2 + 1, 3, 1, P.heart); s(hx2 + 1, hy2 + 2, P.heart);
  }
}

// ---------- frame builders per state ----------
const TAU = Math.PI * 2;
const states = {
  idle: { fps: 6, loop: true, frames: (n) => Array.from({ length: n }, (_, i) => ({
    bob: [0, 0, 1, 0][i % 4], blink: i === 2,
  })) },
  walk: { fps: 10, loop: true, frames: (n) => Array.from({ length: n }, (_, i) => {
    const ph = (i / n) * TAU;
    return { legL: Math.round(Math.sin(ph) * 3), legR: Math.round(-Math.sin(ph) * 3), bob: Math.abs(Math.round(Math.sin(ph * 2) * 0.5)) };
  }) },
  run: { fps: 16, loop: true, frames: (n) => Array.from({ length: n }, (_, i) => {
    const ph = (i / n) * TAU;
    return { legL: Math.round(Math.sin(ph) * 4), legR: Math.round(-Math.sin(ph) * 4), lean: 2, bob: i % 4 < 2 ? -1 : 0, armL: "up", armR: "up" };
  }) },
  jump: { fps: 14, loop: false, next: "idle", frames: () => [
    { bob: 2 }, { bob: 3, mouth: "open" }, { bob: -6, legL: -3, legR: -3, armL: "up", armR: "up", mouth: "open" },
    { bob: -4, legL: -2, legR: -2, armL: "up", armR: "up" }, { bob: 1 }, { bob: 2, mouth: "pout" },
  ] },
  work: { fps: 8, loop: true, frames: (n) => Array.from({ length: n }, (_, i) => ({
    sitting: true, showLaptop: true, armL: "type", armR: "type",
    laptopFlicker: i % 3 === 1, headTilt: i % 4 === 2 ? 1 : 0,
  })) },
  sleep: { fps: 3, loop: true, frames: (n) => Array.from({ length: n }, (_, i) => ({
    lying: true, zzzFrame: i % 3,
  })) },
  confused: { fps: 8, loop: true, frames: (n) => Array.from({ length: n }, (_, i) => ({
    headTilt: i % 4 < 2 ? 2 : -2, armR: "scratch", mouth: "pout",
    questionFrame: i >= 2 ? i - 2 : -1,
  })) },
  celebrate: { fps: 14, loop: false, next: "idle", frames: (n) => Array.from({ length: n }, (_, i) => ({
    bob: i % 2 === 0 ? -2 : 0, armL: "up", armR: "up", mouth: "open",
    petalFrame: Math.min(i, 5), heartFrame: i >= 3 ? 0 : -1,
  })) },
  dragged: { fps: 6, loop: true, frames: (n) => Array.from({ length: n }, (_, i) => ({
    armL: "dangle", armR: "dangle", legL: i - 1, legR: 1 - i, mouth: "open",
    headTilt: [1, 0, -1][i % 3],
  })) },
  petted: { fps: 10, loop: false, next: "idle", frames: (n) => Array.from({ length: n }, (_, i) => ({
    eyesClosed: true, mouth: "open", heartFrame: i, bob: i % 2,
  })) },
};

// ---------- PNG encode ----------
function crc32(buf) {
  let c, table = crc32.t || (crc32.t = Array.from({ length: 256 }, (_, n) => {
    c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0;
  }));
  c = 0xffffffff;
  for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePNG(b) {
  const raw = Buffer.alloc(b.h * (1 + b.w * 4));
  for (let y = 0; y < b.h; y++) {
    raw[y * (1 + b.w * 4)] = 0;
    Buffer.from(b.d.buffer, b.d.byteOffset + y * b.w * 4, b.w * 4).copy(raw, y * (1 + b.w * 4) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(b.w, 0); ihdr.writeUInt32BE(b.h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- render all ----------
const meta = {
  name: "sakura", cell: { w: CELL, h: CELL }, anchor: { x: 32, y: 64 }, flipX: true,
  note: "PLACEHOLDER programmer-art — thay bằng art duyệt qua AI/artist ở ART-03/04",
  states: {},
  hitboxes: {
    head: { x: 20, y: 6, w: 24, h: 18 },
    body: { x: 18, y: 28, w: 28, h: 34 },
  },
  mirrorFrameMap: { walk: [7, 6, 5, 4, 3, 2, 1, 0], run: [7, 6, 5, 4, 3, 2, 1, 0] },
};

for (const [name, def] of Object.entries(states)) {
  const n = def.frames(8).length || def.frames(6).length;
  const count = def.frames(8).length; // các state dùng n mặc định 8, jump=6 fixed
  const opts = def.frames(name === "jump" ? 6 : 8);
  const b = new Buf(CELL * opts.length, CELL);
  opts.forEach((o, i) => drawSakura(b, i * CELL, 0, o));
  const file = `sakura-${name}.png`;
  writeFileSync(join(OUT, file), encodePNG(b));
  meta.states[name] = {
    sheet: file, fps: def.fps, loop: def.loop, frames: opts.length,
    ...(def.next ? { next: def.next } : {}),
    ...(meta.mirrorFrameMap[name] ? { mirrorFrameMap: meta.mirrorFrameMap[name] } : {}),
  };
  console.log(`${file}  ${opts.length}f × ${CELL}px`);
}
delete meta.note && 0;
writeFileSync(join(OUT, "metadata.json"), JSON.stringify(meta, null, 2));

// preview html
const rows = Object.keys(states).map(k =>
  `<h3>${k}</h3><img src="${meta.states[k].sheet}" style="image-rendering:pixelated;height:192px;background:repeating-conic-gradient(#e8e8ee 0 25%,#fff 0 50%) 0/24px 24px">`
).join("\n");
writeFileSync(join(OUT, "preview.html"),
`<!doctype html><meta charset=utf-8><title>Sakura placeholder preview</title>
<body style="font-family:ui-monospace,monospace;background:#18181f;color:#eee;padding:24px">
<h1>Sakura — placeholder sprites (x3)</h1>${rows}`);
console.log("metadata.json + preview.html OK →", OUT);
