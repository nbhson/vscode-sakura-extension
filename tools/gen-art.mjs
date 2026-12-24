#!/usr/bin/env node
// tools/gen-art.mjs
// Tạo art sprite mới bằng qwen-image-3.0-pro qua qwen-cloud compatible-mode API.
//
// VÌ SAO KHÔNG DÙNG tools.generate_image CỦA OpenCode: model này chỉ được đăng ký
// dạng CHAT model (catalog image không có), và endpoint chỉ nhận format DashScope
// multimodal: messages = [{ role: "user", content: [{type:"image"|"text", ...}] }]
// (harness gửi system prompt + content chuỗi → 400 validation).
//
// CÁCH DÙNG:
//   1. Sửa PROMPT / REFS / SIZE / OUT bên dưới cho sheet cần tạo.
//   2. node tools/gen-art.mjs   (key đọc từ ~/.config/opencode/opencode.jsonc
//      provider "qwen-cloud" — KHÔNG hardcode secret vào repo)
//   3. Ảnh raw về OUT → chạy `node tools/stage-sprites.mjs` để slice vào cell 128px.
//
// Lưu ý runtime: gen 2K kèm reference mất 2–6 phút; undici fetch của Node timeout
// headers ở 300s → dùng Invoke-WebRequest (PowerShell) hoặc tăng timeout nếu port script.
import { readFileSync, writeFileSync } from "node:fs";
import { inflateSync, deflateSync } from "node:zlib";
// fetch của Node (undici nội bộ) kill request ở headers-timeout 300s — gen 2K chậm hơn
// thế nhiều → dùng undici riêng với Agent timeout dài (devDependency root).
import { Agent, fetch as ufetch } from "undici";
const agent = new Agent({ headersTimeout: 880_000, bodyTimeout: 880_000 });

const BASE = "https://token-plan.maas.qwencloudapi.com/compatible-mode/v1";
const cfg = readFileSync(
  `${process.env.USERPROFILE ?? process.env.HOME}/.config/opencode/opencode.jsonc`,
  "utf8",
);
const KEY = cfg.match(/"qwen-cloud"[\s\S]*?"apiKey":\s*"([^"]+)"/)?.[1];
if (!KEY) throw new Error("không thấy apiKey provider qwen-cloud trong opencode.jsonc");

// ---- cấu hình job ----
const REFS = ["../assets/characters/sakura/sprite-actions.png"]; // style reference (tối đa 2, sẽ downscale 1024)
const SIZE = "2048*1152"; // 16:9; vuông: "2048*2048"
const OUT = "../assets/characters/sakura/sprite-hang.png";
const PROMPT = `Look at the reference image: it shows the EXACT character style to match (chibi anime girl Sakura: big pink hair with one ahoge curl on top, large expressive eyes, cream/white hoodie with pink accents, pink skirt, white sneakers, thick clean dark outline #2B2530, flat cel-shaded pixel-art coloring, crisp chunky pixels).

Create a pixel-art sprite strip: exactly SIX full-body poses of this SAME character, arranged in ONE single horizontal row, evenly spaced, separated by wide pure-white empty gaps. Pure white background (#FFFFFF). No grid lines, no labels, no text, no numbers, no watermark, no ground shadow, no floor line. Character must not touch image edges. Each pose fully visible head to toe, all six the SAME character height.

Poses strictly in this order, left to right:
(1) HANGING — both arms raised straight up overhead, hands gripping an invisible horizontal ledge, body dangling relaxed, legs slightly swung to one side, calm happy closed-eye face;
(2) CLIMBING — body side-on facing right, one arm reaching straight up, other arm bent pulling upward, legs braced against an invisible wall, determined face;
(3) FALLING — mid-air tumble, arms flailing upward, legs kicking, hair flying up, surprised open-mouth face;
(4) LANDING — deep crouch on one knee, head ducked low, one hand touching the ground, dizzy face with small motion arcs;
(5) DRAGGED — being lifted by the back of her hoodie collar, arms and legs dangling limply downward, pouty puffed cheeks;
(6) PETTED — standing upright, eyes closed blissfully, blushing cheeks, both hands clasped in front of chest, two tiny pink hearts floating beside her head.`;

// ---- PNG decode/encode/downscale (chung pipeline với stage-sprites.mjs) ----
function decodePNG(file) {
  const buf = readFileSync(file);
  let pos = 8, w = 0, h = 0, channels = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      const depth = data[8], color = data[9], interlace = data[12];
      if (depth !== 8 || interlace !== 0) throw new Error(`depth=${depth} interlace=${interlace}`);
      channels = color === 6 ? 4 : color === 2 ? 3 : 0;
      if (!channels) throw new Error(`color type ${color} unsupported`);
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
      const i = x * channels, j = (y * w + x) * 4;
      px[j] = cur[i]; px[j + 1] = cur[i + 1]; px[j + 2] = cur[i + 2];
      px[j + 3] = channels === 4 ? cur[i + 3] : 255;
    }
    prev = cur;
  }
  return { w, h, px };
}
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
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePNG(w, h, rgba) {
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++)
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (1 + w * 4) + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]);
}
function downscale(img, maxW) {
  if (img.w <= maxW) return img;
  const w = maxW, h = Math.round(img.h * (maxW / img.w));
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(img.h - 1, Math.floor((y / h) * img.h));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(img.w - 1, Math.floor((x / w) * img.w));
      const s = (sy * img.w + sx) * 4, d = (y * w + x) * 4;
      px[d] = img.px[s]; px[d + 1] = img.px[s + 1]; px[d + 2] = img.px[s + 2]; px[d + 3] = img.px[s + 3];
    }
  }
  return { w, h, px };
}

// ---- build request ----
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const HERE = dirname(fileURLToPath(import.meta.url));

const content = [];
for (const ref of REFS) {
  const img = downscale(decodePNG(resolve(HERE, ref)), 1024);
  content.push({ type: "image", image: `data:image/png;base64,${encodePNG(img.w, img.h, img.px).toString("base64")}` });
}
content.push({ type: "text", text: PROMPT });

const outPath = resolve(HERE, OUT);
console.log(`POST ${BASE}/chat/completions (model qwen-image-3.0-pro, size ${SIZE})…`);
const r = await ufetch(`${BASE}/chat/completions`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
  body: JSON.stringify({ model: "qwen-image-3.0-pro", size: SIZE, messages: [{ role: "user", content }] }),
  dispatcher: agent,
});
const text = await r.text();
if (!r.ok) { console.error("HTTP", r.status, text.slice(0, 1200)); process.exit(1); }
const j = JSON.parse(text);
const parts = j?.output?.choices?.[0]?.message?.content ?? [];
const urls = parts.filter((p) => p.type === "image").map((p) => p.image);
if (!urls.length) { console.error("no image trong response:", text.slice(0, 1200)); process.exit(1); }
console.log("usage:", JSON.stringify(j.usage ?? {}));
const img = await fetch(urls[0]);
if (!img.ok) { console.error("download failed", img.status); process.exit(1); }
const buf = Buffer.from(await img.arrayBuffer());
writeFileSync(outPath, buf);
console.log(`saved ${outPath} — ${(buf.length / 1024) | 0}KB. Tiếp: node tools/stage-sprites.mjs`);
