/**
 * Sprite pipeline (docs/ANIMATION.md): loads assets/characters/sakura/metadata.json
 * + PNG sheets, validates bằng zod (M3-01), pre-decode từng frame ra OffscreenCanvas
 * cache (M3-03) để render loop chỉ blit 1 phát, không crop lại mỗi frame.
 * Returns null until art loads → engine draws placeholders.
 */
import { z } from "zod";

export const StateMetaSchema = z.object({
  sheet: z.string().min(1),
  fps: z.number().positive().max(60),
  loop: z.boolean().optional(),
  frames: z.number().int().positive().max(256),
  mirrorFrameMap: z.array(z.number().int().nonnegative()).optional(),
});

export const SpriteMetaSchema = z.object({
  name: z.string().min(1),
  cell: z.object({ w: z.number().int().positive(), h: z.number().int().positive() }),
  anchor: z.object({ x: z.number(), y: z.number() }).optional(),
  flipX: z.boolean().optional(),
  note: z.string().optional(),
  states: z.record(z.string(), StateMetaSchema).refine((s) => Object.keys(s).length > 0),
});

export type StateMeta = z.infer<typeof StateMetaSchema>;
export type SpriteMeta = z.infer<typeof SpriteMetaSchema>;

export type FrameCanvas = OffscreenCanvas | HTMLCanvasElement;

export interface LoadedSheet {
  img: HTMLImageElement;
  cols: number;
  rows: number;
  cellW: number;
  cellH: number;
  frames: number;
  fps: number;
  mirrorFrameMap?: number[];
  /** Pre-decoded frame cells (index = source frame index). */
  cache: FrameCanvas[];
}

let meta: SpriteMeta | null = null;
let ready = false;
const loaded = new Map<string, LoadedSheet>();

export function hasRealSprites(): boolean {
  return ready;
}

export function spriteMeta(): SpriteMeta | null {
  return meta;
}

/**
 * @param baseUrl e.g. "characters/sakura" — PHẢI relative: dev served từ http root,
 * prod loadFile → file:// mà path tuyệt đối "/..." trỏ ra gốc đĩa (fallback hồng).
 */
export async function loadSprites(baseUrl: string): Promise<boolean> {
  try {
    const text = await getText(`${baseUrl}/metadata.json`);
    if (!text) return false;
    const parsed = SpriteMetaSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      console.warn("[companion] metadata.json invalid:", parsed.error.issues.slice(0, 3));
      return false;
    }
    meta = parsed.data;

    await Promise.all(
      Object.entries(meta.states).map(
        ([state, s]) =>
          new Promise<void>((resolve) => {
            const img = new Image();
            img.onload = () => {
              const cols = Math.max(1, Math.round(img.naturalWidth / meta!.cell.w));
              const rows = Math.max(1, Math.round(img.naturalHeight / meta!.cell.h));
              loaded.set(state, {
                img,
                cols,
                rows,
                cellW: meta!.cell.w,
                cellH: meta!.cell.h,
                frames: s.frames,
                fps: s.fps || 6,
                mirrorFrameMap: s.mirrorFrameMap,
                cache: buildFrameCache(img, cols, meta!.cell.w, meta!.cell.h, s.frames),
              });
              resolve();
            };
            img.onerror = () => resolve();
            img.src = `${baseUrl}/${s.sheet}`;
          }),
      ),
    );
    ready = loaded.size > 0;
    return ready;
  } catch {
    return false;
  }
}

/** Decode sẵn từng cell ra canvas riêng — nearest-neighbor, render loop chỉ drawImage. */
function buildFrameCache(
  img: HTMLImageElement,
  cols: number,
  cellW: number,
  cellH: number,
  frames: number,
): FrameCanvas[] {
  const out: FrameCanvas[] = [];
  for (let f = 0; f < frames; f++) {
    const col = f % cols;
    const row = Math.floor(f / cols);
    const c: FrameCanvas =
      typeof OffscreenCanvas !== "undefined"
        ? new OffscreenCanvas(cellW, cellH)
        : document.createElement("canvas");
    if (!(c instanceof OffscreenCanvas)) {
      c.width = cellW;
      c.height = cellH;
    }
    const ctx = c.getContext("2d") as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!ctx) continue;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, col * cellW, row * cellH, cellW, cellH, 0, 0, cellW, cellH);
    out.push(c);
  }
  return out;
}

export function getSheet(state: string): LoadedSheet | null {
  return loaded.get(state) ?? null;
}

/** fetch() bị Chromium cấm trên file:// → XHR (Electron cho phép). */
function getText(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", url, true);
    xhr.onload = () =>
      resolve(xhr.status === 200 || (xhr.status === 0 && xhr.responseText) ? xhr.responseText : null);
    xhr.onerror = () => resolve(null);
    xhr.send();
  });
}

/** Source frame index at time t (fps + mirrorFrameMap applied). */
export function frameAt(sheet: LoadedSheet, t: number, facingLeft: boolean): number {
  const n = sheet.frames;
  if (n <= 0) return 0;
  let idx = Math.floor(t * sheet.fps) % n;
  if (idx < 0) idx += n;
  if (facingLeft && sheet.mirrorFrameMap?.length) {
    idx = sheet.mirrorFrameMap[idx % sheet.mirrorFrameMap.length] ?? idx;
  }
  return idx;
}
