#!/usr/bin/env node
// tools/stage-sprites.mjs
// Slice ảnh AI đã duyệt thành sprite sheets 64px-cell + metadata.json THẬT (ART-03b→04).
// - sprite-idle-walk.png : row1 = idle 6f, row2 = walk 8f (separator xanh nhạt, số frame trên đầu)
// - sprite-actions.png   : grid 3×3 key pose, label monospace dưới mỗi tile
// Pipeline: decode → crop label → flood-fill nền trắng → bbox → nearest-scale → strip → encode.
// Chạy: node tools/stage-sprites.mjs

import { inflateSync, deflateSync } from "node:zlib";
import { readFileSync, writeFileSync, copyFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIR = join(ROOT, "assets", "characters", "sakura");
const CELL = 128; // source art 2x → nét trên retina, engine downscales
const PAD = 4;

// ---------------- PNG decode ----------------
function decodePNG(file) {
  const buf = readFileSync(file);
  let pos = 8;
  let w = 0, h = 0, channels = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      const depth = data[8], color = data[9], interlace = data[12];
      if (depth !== 8 || interlace !== 0) throw new Error(`${file}: depth=${depth} interlace=${interlace}`);
      channels = color === 6 ? 4 : color === 2 ? 3 : 0;
      if (!channels) throw new Error(`${file}: color type ${color} unsupported`);
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * channels;
  const px = new Uint8ClampedArray(w * h * 4);
  let prev = new Uint8Array(stride);
  let o = 0;
  for (let y = 0; y < h; y++) {
    const filter = raw[o++];
    const line = raw.subarray(o, o + stride);
    o += stride;
    const cur = new Uint8Array(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 0xff;
    }
    for (let x = 0; x < w; x++) {
      const i = x * channels;
      const j = (y * w + x) * 4;
      px[j] = cur[i];
      px[j + 1] = cur[i + 1];
      px[j + 2] = cur[i + 2];
      px[j + 3] = channels === 4 ? cur[i + 3] : 255;
    }
    prev = cur;
  }
  return { w, h, px };
}

// ---------------- PNG encode ----------------
function crc32(buf) {
  const t = (crc32.t ||= Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  }));
  let c = 0xffffffff;
  for (const b of buf) c = t[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePNG(w, h, rgba) {
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (1 + w * 4) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------- helpers ----------------
const at = (img, x, y) => (y * img.w + x) * 4;
// nền = trắng tinh (255). Ngưỡng cao để KHÔNG ăn trúng ngọn tóc cream / hoodie trắng.
const nearWhite = (img, x, y, thr = 248) => {
  const i = at(img, x, y);
  return img.px[i] > thr && img.px[i + 1] > thr && img.px[i + 2] > thr;
};
const isGreenish = (img, x, y) => {
  const i = at(img, x, y);
  const [r, g, b] = [img.px[i], img.px[i + 1], img.px[i + 2]];
  return g > 170 && g > r + 6 && g > b + 6;
};

/** Crop vùng [x0,y0,x1,y1) thành image mới. */
function crop(img, x0, y0, x1, y1) {
  const w = x1 - x0, h = y1 - y0;
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = at(img, x0 + x, y0 + y);
      const d = (y * w + x) * 4;
      px[d] = img.px[s]; px[d + 1] = img.px[s + 1]; px[d + 2] = img.px[s + 2]; px[d + 3] = img.px[s + 3];
    }
  }
  return { w, h, px };
}

/** Flood-fill từ biên các pixel gần trắng → alpha 0. Giữ trắng_inside (hoodie). */
function removeBackground(img) {
  const seen = new Uint8Array(img.w * img.h);
  const stack = [];
  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= img.w || y >= img.h) return;
    const k = y * img.w + x;
    if (seen[k] || !nearWhite(img, x, y)) return;
    seen[k] = 1;
    stack.push(k);
  };
  for (let x = 0; x < img.w; x++) { push(x, 0); push(x, img.h - 1); }
  for (let y = 0; y < img.h; y++) { push(0, y); push(img.w - 1, y); }
  while (stack.length) {
    const k = stack.pop();
    const x = k % img.w, y = (k / img.w) | 0;
    img.px[k * 4 + 3] = 0;
    push(x + 1, y); push(x - 1, y); push(x, y + 1); push(x, y - 1);
  }
  // anti-halo: pixel sát nền trong suốt mà gần-trắng → mờ dần
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      const i = at(img, x, y);
      if (img.px[i + 3] === 0) continue;
      if (!nearWhite(img, x, y, 246)) continue;
      let touch = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < img.w && ny < img.h && img.px[at(img, nx, ny) + 3] === 0) touch++;
      }
      if (touch >= 2) img.px[i + 3] = 90;
    }
  }
  return img;
}

/** Hồi sinh các mảnh nhỏ bị flood-fill cắt rời (ngọn ahoge): không-trắng, cách body ≤5px. */
function bridgeGaps(img) {
  const n = img.w * img.h;
  const opaque = new Uint8Array(n);
  const cand = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    const a = img.px[k * 4 + 3];
    if (a > 24) opaque[k] = 1;
    else {
      const r = img.px[k * 4], g = img.px[k * 4 + 1], b = img.px[k * 4 + 2];
      if (!(r > 240 && g > 240 && b > 240)) cand[k] = 1; // từng là nét vẽ (không phải nền trắng)
    }
  }
  let front = Uint8Array.from(opaque);
  for (let iter = 0; iter < 5; iter++) {
    const next = Uint8Array.from(front);
    for (let y = 0; y < img.h; y++)
      for (let x = 0; x < img.w; x++) {
        const k = y * img.w + x;
        if (!front[k]) continue;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < img.w && ny < img.h) next[ny * img.w + nx] = 1;
        }
      }
    front = next;
  }
  for (let k = 0; k < n; k++) {
    if (cand[k] && front[k]) {
      // khôi phục từ chính nó (màu gốc vẫn còn trong px, chỉ alpha=0)
      img.px[k * 4 + 3] = 255;
    }
  }
  return img;
}

/** Dải đáy bbox: xóa bóng đất/thảm AI vẽ (engine tự vẽ shadow riêng).
 *  aggressive=false (chạy SỚM, trước largest-blob): chỉ xám trung tính HẸP — đủ phá sàn
 *   xám cho flood² vào khe chân, nhưng GIỮ thảm tím pose sleep nối giày/quần vào thân.
 *  aggressive=true (chạy CUỐI, sau largest-blob): mở rộng bắt xám-tím (201,183,204)
 *   + kem ấm (252,242,237) của thảm — lúc này body đã an toàn trong blob. */
function removeFootShadow(img, aggressive = false) {
  const bb = bbox(img);
  if (!bb) return img;
  const cut = bb.y1 - (aggressive ? 20 : 14);
  for (let y = Math.max(cut, 0); y < bb.y1; y++)
    for (let x = bb.x0; x < bb.x1; x++) {
      const i = at(img, x, y);
      const r = img.px[i], g = img.px[i + 1], b = img.px[i + 2];
      if (img.px[i + 3] <= 24) continue;
      if (aggressive) {
        // trung tính TƯƠNG ĐỐI: thảm/bóng tím-xám; hoodie (r>244) & da (r-b≈59) không lọt
        if (Math.abs(r - g) < 32 && Math.abs(r - b) < 16 && r > 160 && r < 244) {
          img.px[i + 3] = 0;
          continue;
        }
        // kem ấm nhạt (252,242,237) = viền thảm sleep: 8≤r−b≤24 — hoodie r−b≈0, da r−b>30
        if (r >= 244 && g >= 228 && b >= 218 && r - b >= 8 && r - b <= 24) img.px[i + 3] = 0;
      } else if (Math.abs(r - g) < 14 && Math.abs(g - b) < 14 && r > 160 && r < 244) {
        img.px[i + 3] = 0;
      }
    }
  return img;
}

/** Bounding box các pixel còn alpha. */
function bbox(img) {
  let x0 = img.w, y0 = img.h, x1 = -1, y1 = -1;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++)
      if (img.px[at(img, x, y) + 3] > 24) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
  if (x1 < 0) return null;
  return { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

/** Nearest-neighbor scale vào cell 64, anchor đáy-giữa. */
function toCell(img) {
  const bb = bbox(img);
  const out = new Uint8ClampedArray(CELL * CELL * 4);
  if (!bb) return out;
  const sw = bb.x1 - bb.x0, sh = bb.y1 - bb.y0;
  const scale = Math.min((CELL - PAD * 2) / sw, (CELL - PAD) / sh);
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));
  const ox = Math.round((CELL - dw) / 2);
  const oy = CELL - dh; // chân sát đáy cell
  for (let y = 0; y < dh; y++) {
    const sy = bb.y0 + Math.floor((y / dh) * sh);
    for (let x = 0; x < dw; x++) {
      const sx = bb.x0 + Math.floor((x / dw) * sw);
      const s = at(img, sx, sy);
      const d = ((oy + y) * CELL + (ox + x)) * 4;
      out[d] = img.px[s]; out[d + 1] = img.px[s + 1];
      out[d + 2] = img.px[s + 2]; out[d + 3] = img.px[s + 3];
    }
  }
  return out;
}

/** Ghép các cell [Uint8ClampedArray] thành strip, ghi PNG. */
function writeStrip(file, cells) {
  const w = cells.length * CELL, h = CELL;
  const px = new Uint8ClampedArray(w * h * 4);
  cells.forEach((c, i) => {
    for (let y = 0; y < CELL; y++) {
      for (let x = 0; x < CELL; x++) {
        const s = (y * CELL + x) * 4;
        const d = (y * w + i * CELL + x) * 4;
        px[d] = c[s]; px[d + 1] = c[s + 1]; px[d + 2] = c[s + 2]; px[d + 3] = c[s + 3];
      }
    }
  });
  writeFileSync(file, encodePNG(w, h, px));
  console.log(`${file.replace(DIR + "/", "")}  ${cells.length}f`);
}

/** Chỉ giữ connected component lớn nhất (thân) — vứt số frame sót, gạch bóng đất, sparkle rời. */
/** Giữ blob lớn nhất + mọi blob "nhân vật" cỡ vừa (≥8% blob lớn) — KHÔNG phải màu
 *  nền kem/trắng. Pose nằm (sleep) có thân/chà rời khỏi đầu → giữ lại; mảng trắng
 *  kẹt giữa 2 chân (nền) vẫn bị vứt vì avg màu gần trắng. */
function keepLargestBlob(img) {
  const n = img.w * img.h;
  const label = new Int32Array(n).fill(-1);
  const stack = [];
  let cur = 0;
  const stats = []; // {size, sr, sg, sb}
  for (let k = 0; k < n; k++) {
    if (label[k] >= 0 || img.px[k * 4 + 3] <= 24) continue;
    let size = 0, sr = 0, sg = 0, sb = 0;
    stack.length = 0;
    stack.push(k);
    label[k] = cur;
    while (stack.length) {
      const p = stack.pop();
      size++;
      sr += img.px[p * 4]; sg += img.px[p * 4 + 1]; sb += img.px[p * 4 + 2];
      const x = p % img.w, y = (p / img.w) | 0;
      for (const q of [x > 0 ? p - 1 : -1, x < img.w - 1 ? p + 1 : -1, y > 0 ? p - img.w : -1, y < img.h - 1 ? p + img.w : -1])
        if (q >= 0 && label[q] < 0 && img.px[q * 4 + 3] > 24) {
          label[q] = cur;
          stack.push(q);
        }
    }
    stats.push({ size, sr, sg, sb });
    cur++;
  }
  let largest = 0;
  for (const s of stats) if (s.size > largest) largest = s.size;
  const keep = new Uint8Array(stats.length);
  stats.forEach((s, i) => {
    const ar = s.sr / s.size, ag = s.sg / s.size, ab = s.sb / s.size;
    const nearWhite = ar > 236 && ag > 236 && ab > 230 && Math.max(ar, ag, ab) - Math.min(ar, ag, ab) < 14;
    if (s.size === largest) keep[i] = 1; // thân chính luôn giữ
    else if (!nearWhite && s.size >= Math.max(60, largest * 0.08)) keep[i] = 1; // bộ rời có màu
  });
  for (let k = 0; k < n; k++) if (!keep[label[k]]) img.px[k * 4 + 3] = 0;
  return img;
}

/** Đục thủng 3 dòng đáy bbox — phá "sàn" tối nối chân AI vẽ, vốn nhốt trắng giữa 2 chân
 *  khỏi flood-fill từ biên. Cut 3px đế giày không ai nhìn thấy. */
function punchFloor(img) {  const bb = bbox(img);
  if (!bb) return img;
  for (let y = Math.max(0, bb.y1 - 3); y < bb.y1; y++)
    for (let x = bb.x0; x < bb.x1; x++) {
      const i = at(img, x, y);
      // trắng hoá RGB để flood-fill lần 2 luồn qua được (nó chỉ đi qua pixel gần-trắng)
      img.px[i] = img.px[i + 1] = img.px[i + 2] = 255;
      img.px[i + 3] = 0;
    }
  return img;
}

/** Xoá cột separator mỏng (≤4px) sáng & cao ngất (>45% cell) — sót từ lưới ảnh AI,
 *  dính ngọn tóc nên keepLargestBlob giữ lại (chính là "thanh trắng phía sau" user QA). */
function removeThinLightColumns(img) {
  const cols = [];
  for (let x = 0; x < img.w; x++) {
    let n = 0, rs = 0, gs = 0, bs = 0;
    for (let y = 0; y < img.h; y++) {
      const i = at(img, x, y);
      if (img.px[i + 3] > 150) {
        n++;
        rs += img.px[i]; gs += img.px[i + 1]; bs += img.px[i + 2];
      }
    }
    cols.push({ n, rgb: n ? [rs / n, gs / n, bs / n] : null });
  }
  const light = (c) => c.n > img.h * 0.45 && c.rgb && Math.min(...c.rgb) > 168;
  for (let x = 0; x < img.w; x++) {
    if (!light(cols[x])) continue;
    let run = 0;
    while (x + run < img.w && light(cols[x + run])) run++;
    if (run <= 4) {
      for (let k = 0; k < run; k++) for (let y = 0; y < img.h; y++) img.px[at(img, x + k, y) + 3] = 0;
      x += run - 1;
    }
  }
  return img;
}

/** Full pipeline cho strip idle/walk (nhiều frame, còn sót vạch separator teal giữa frame). */
function stage(img) {
  return removeFootShadow(
    keepLargestBlob(
      removeThinLightColumns(removeBackground(punchFloor(removeFootShadow(removeBackground(img))))),
    ),
    true,
  );
}

/** Pipeline cho tile action đơn-frame: crop ĐÃ nằm trong grid-line nên không có separator
 *  → bỏ removeThinLightColumns, tránh nó khoét cột trắng giữa thân (seam pose sleep). */
function stageAction(img) {
  return removeFootShadow(
    keepLargestBlob(removeBackground(punchFloor(removeFootShadow(removeBackground(img))))),
    true,
  );
}

// ================= 1) idle-walk sheet =================
const iw = decodePNG(join(DIR, "sprite-idle-walk.png"));
const rowH = Math.floor(iw.h / 2);

/** Tách 1 dải ngang thành các segment nhân vật theo cột "trống" (trắng/separator). */
function splitRowIn(img, y0, y1, expected, label = "") {
  // cột "trống" = ≥94% pixel gần-trắng HOẶC xanh-separator
  const emptyCols = [];
  for (let x = 0; x < img.w; x++) {
    let light = 0, total = 0;
    for (let y = y0; y < y1; y += 4) {
      total++;
      if (nearWhite(img, x, y, 240) || isGreenish(img, x, y)) light++;
    }
    emptyCols.push(light / total > 0.94);
  }
  const segs = [];
  let s = -1;
  for (let x = 0; x <= img.w; x++) {
    const empty = x === img.w || emptyCols[x];
    if (!empty && s < 0) s = x;
    if (empty && s >= 0) {
      if (x - s > 40) segs.push([s, x]);
      s = -1;
    }
  }
  // merge các mảnh rất sát (vụn <25px gap) — frame thật cách nhau bởi separator rộng
  const merged = [];
  for (const s of segs) {
    const last = merged[merged.length - 1];
    if (last && s[0] - last[1] < 25) last[1] = s[1];
    else merged.push([...s]);
  }
  if (merged.length !== expected)
    console.warn(`  ℹ ${label || "row"}: ${merged.length} segment (prompt yêu cầu ${expected}) — dùng hết`);
  return merged;
}

function splitRow(y0, y1, expected) {
  return splitRowIn(iw, y0, y1, expected, `row ${y0}`);
}

// crop 13% đầu row (số frame nhỏ màu đỏ) + 8% cuối (label "idle"/"walk")
const idleSegs = splitRow(Math.round(rowH * 0.13), Math.round(rowH * 0.92), 6);
const walkSegs = splitRow(rowH + Math.round(rowH * 0.13), iw.h - Math.round(rowH * 0.06), 8);

const idleCells = idleSegs.map(([x0, x1]) => toCell(stage(crop(iw, x0, Math.round(rowH * 0.13), x1, Math.round(rowH * 0.92)))));
const walkCells = walkSegs.map(([x0, x1]) => toCell(stage(crop(iw, x0, rowH + Math.round(rowH * 0.13), x1, iw.h - Math.round(rowH * 0.06)))));

writeStrip(join(DIR, "real-idle.png"), idleCells);
writeStrip(join(DIR, "real-walk.png"), walkCells);

// ================= 2) actions grid 3×3 =================
const ac = decodePNG(join(DIR, "sprite-actions.png"));
const TW = ac.w / 3, TH = ac.h / 3;
const tiles = [];
for (let r = 0; r < 3; r++)
  for (let c = 0; c < 3; c++) {
    const x0 = Math.round(c * TW + TW * 0.02), x1 = Math.round((c + 1) * TW - TW * 0.02);
    const y0 = Math.round(r * TH + TH * 0.04), y1 = Math.round((r + 1) * TH - TH * 0.13); // cắt grid-line trên + label dưới
    tiles.push(toCell(stageAction(crop(ac, x0, y0, x1, y1))));
  }
// thứ tự tile theo prompt: 0 idle,1 run right,2 run left,3 waving,4 jumping,5 failed,6 waiting,7 sleeping,8 working
const map = {
  run: 1,
  celebrate: 3,
  jump: 4,
  confused: 5,
  sleep: 7,
  work: 8,
  dragged: 4, // tạm: pose co chân trông như đang bị nhấc (real-dragged từ sprite-hang nếu có)
  petted: 3, // tạm: vẫy tay happy (real-petted từ sprite-hang nếu có)
};
for (const [state, tile] of Object.entries(map)) writeStrip(join(DIR, `real-${state}.png`), [tiles[tile]]);

// ================= 2b) hang strip — cursor-hang + pose tương tác thật =================
// sprite-hang.png: 1 hàng ngang 6 pose trên nền trắng (AI gen, không label/grid):
// thứ tự: hang, climb, fall, land, dragged, petted. Không có file → engine tự fallback sheet.
const HANG_FILE = join(DIR, "sprite-hang.png");
const extraStates = {};
if (existsSync(HANG_FILE)) {
  const hg = decodePNG(HANG_FILE);
  const y0 = Math.round(hg.h * 0.02), y1 = Math.round(hg.h * 0.98);
  const segs = splitRowIn(hg, y0, y1, 6, "sprite-hang");
  const order = ["hang", "climb", "fall", "land", "dragged", "petted"];
  segs.forEach(([x0, x1], i) => {
    const state = order[i];
    if (!state) return;
    const cell = toCell(stageAction(crop(hg, x0, y0, x1, y1)));
    writeStrip(join(DIR, `real-${state}.png`), [cell]);
    extraStates[state] = {
      sheet: `real-${state}.png`,
      fps: 1,
      loop: state !== "fall" && state !== "petted",
      frames: 1,
    };
  });
} else {
  console.log("  ℹ chưa có sprite-hang.png — giữ pose tạm cho hang/climb/fall/land (engine fallback)");
}

// ================= 3) metadata =================
if (existsSync(join(DIR, "metadata.json"))) {
  copyFileSync(join(DIR, "metadata.json"), join(DIR, "metadata-placeholder.json"));
}
const meta = {
  name: "sakura",
  cell: { w: CELL, h: CELL },
  anchor: { x: CELL / 2, y: CELL },
  flipX: true,
  note: "AI-staged sprites (qwen-image-3.0-pro) — slice từ sprite-idle-walk + sprite-actions",
  states: {
    idle: { sheet: "real-idle.png", fps: 5, loop: true, frames: idleCells.length },
    walk: {
      sheet: "real-walk.png", fps: 10, loop: true, frames: walkCells.length,
      mirrorFrameMap: Array.from({ length: walkCells.length }, (_, i) => walkCells.length - 1 - i),
    },
    run: { sheet: "real-run.png", fps: 1, loop: true, frames: 1 },
    jump: { sheet: "real-jump.png", fps: 1, loop: false, frames: 1 },
    work: { sheet: "real-work.png", fps: 1, loop: true, frames: 1 },
    sleep: { sheet: "real-sleep.png", fps: 1, loop: true, frames: 1 },
    confused: { sheet: "real-confused.png", fps: 1, loop: true, frames: 1 },
    celebrate: { sheet: "real-celebrate.png", fps: 1, loop: false, frames: 1 },
    dragged: { sheet: "real-dragged.png", fps: 1, loop: true, frames: 1 },
    petted: { sheet: "real-petted.png", fps: 1, loop: false, frames: 1 },
    // cursor-hang states (sheet thật từ sprite-hang.png nếu đã stage — extraStates
    // ghi đè dragged/petted tạm ở trên; thiếu thì engine fallback SHEET_FALLBACK)
    ...extraStates,
  },
};
writeFileSync(join(DIR, "metadata.json"), JSON.stringify(meta, null, 2));
console.log("metadata.json (real) OK");
