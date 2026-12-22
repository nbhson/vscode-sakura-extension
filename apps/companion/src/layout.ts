/**
 * Layout của dải overlay — thuần logic, không import Electron (testable bằng vitest).
 * ARCHITECTURE.md §3.2; specs trong docs/DESIGN.md.
 */

/** Chiều cao band mặc định (px) — cũng là chiều cao cửa sổ overlay. */
export const BAND_HEIGHT = 200;

/** MB nhỏ nhất được canh sát mép phải. */
export const MB_RIGHT_EDGE_GAP = 12;

/**
 * Tính "trần" (y cao nhất) mà ký tự không được phép vượt qua,
 * theo kích thước thật của cửa sổ band (width/height) — không hard-code màn hình.
 */
export function computeCeil(width: number, height: number): number {
  return Math.max(0, Math.round(height * 0.22));
}

/**
 * MB bị đẩy khỏi mép phải bao nhiêu khi đứng cạnh status bar (khi VS Code fullscreen
 * hay macOS dock ẩn) — 0 nếu band rộng hơn đáng kể so với VS Code.
 */
export function statusBarInset(bandWidth: number, vscodeWidth: number): number {
  const delta = bandWidth - vscodeWidth;
  return delta <= MB_RIGHT_EDGE_GAP ? MB_RIGHT_EDGE_GAP - delta : 0;
}

/**
 * Vị trí x "neo" cho MB (cạnh trái MB) khi VS Code active, theo bottom-left origin.
 * @param pettedMB true khi vừa được tương tác (xê dịch 40px thay vì 80px)
 */
export function mbAnchorX(
  bandWidth: number,
  mbWidth: number,
  vscodeWidth: number,
  pettedMB: boolean,
): number {
  const inset = statusBarInset(bandWidth, vscodeWidth);
  const gap = pettedMB ? 40 : 80;
  return Math.max(0, bandWidth - inset - gap - mbWidth);
}

/** Clamp x của MB trong band (left edge). */
export function clampMbX(x: number, bandWidth: number, mbWidth: number): number {
  return Math.min(Math.max(0, x), Math.max(0, bandWidth - mbWidth));
}

/** Ngưỡng đi bộ tới mép VS Code: sát hơn 8px → chuyển sang chạy. */
export const WALK_TO_RUN_THRESHOLD = 8;
