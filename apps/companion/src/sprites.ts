/**
 * Sprite pipeline (docs/ANIMATION.md): loads assets/characters/sakura/metadata.json
 * + PNG sheets. Returns null until art loads → engine draws placeholders.
 */
export interface StateMeta {
  sheet: string;
  fps: number;
  loop?: boolean;
  frames: number;
  /** frames authored facing right; value = source frame index when facing left. */
  mirrorFrameMap?: number[];
}

export interface SpriteMeta {
  name: string;
  cell: { w: number; h: number };
  anchor?: { x: number; y: number };
  flipX?: boolean;
  states: Record<string, StateMeta>;
}

export interface LoadedSheet {
  img: HTMLImageElement;
  cols: number;
  rows: number;
  cellW: number;
  cellH: number;
  frames: number;
  fps: number;
  mirrorFrameMap?: number[];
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
 * @param baseUrl e.g. "/characters/sakura" (vite publicDir → repo assets/)
 */
export async function loadSprites(baseUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/metadata.json`);
    if (!res.ok) return false;
    const j = (await res.json()) as SpriteMeta;
    if (!j?.states || !j?.cell?.w) return false;
    meta = j;

    await Promise.all(
      Object.entries(j.states).map(
        ([state, s]) =>
          new Promise<void>((resolve) => {
            const img = new Image();
            img.onload = () => {
              loaded.set(state, {
                img,
                cols: Math.max(1, Math.floor(img.naturalWidth / s.frames || j.cell.w)),
                rows: Math.max(1, Math.floor(img.naturalHeight / j.cell.h)),
                cellW: j.cell.w,
                cellH: j.cell.h,
                frames: s.frames,
                fps: s.fps || 6,
                mirrorFrameMap: s.mirrorFrameMap,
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

export function getSheet(state: string): LoadedSheet | null {
  return loaded.get(state) ?? null;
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
