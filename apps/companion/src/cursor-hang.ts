/**
 * Cursor-hang (tính năng "đu con trỏ chuột") — pure logic, không DOM/Electron.
 * Khi con trỏ chuột đứng yên ≥ N giây trong VS Code, Sakura chạy tới, leo lên
 * và đu vào con trỏ; chuột di chuyển / user hoạt động (scroll, click, gõ) → rơi.
 * Toàn bộ hàm ở đây thuần để test bằng vitest (M4-05 style).
 */

export interface CursorPoint {
  /** toạ độ trong canvas overlay (top-origin, CSS px). */
  x: number;
  y: number;
  /** con trỏ có nằm trong rect cửa sổ VS Code không. */
  inside: boolean;
  /** ms kể từ lần cuối con trỏ di chuyển. */
  idleMs: number;
}

export type HangPhase = "none" | "chase" | "climb" | "hang";

/** Chuột dịch chuyển quá ngưỡng này (px) khi đang đu → thả rơi. */
export const HANG_BREAK_PX = 4;
/** Con trỏ phải cao hơn sàn ít nhất ngần này × cell để đáng đu (đừng đu sát chân). */
export const HANG_MIN_HEIGHT_CELLS = 1.2;
/** Tốc độ leo (px/s) và tốc độ bám theo con trỏ khi đang đu. */
export const CLIMB_SPEED = 240;
export const HANG_FOLLOW_LERP = 10;
/** Khoảng cách ngang (px) coi như "tới nơi" để bắt đầu leo. */
export const CHASE_ARRIVE_PX = 10;

/**
 * b.y đích (độ cao đáy sprite so với sàn) khi đu: tay (đỉnh sprite) chạm con trỏ.
 * Trả null nếu con trỏ quá thấp — đứng cạnh còn hơn đu sát mặt đất.
 */
export function hangBodyY(
  groundY: number,
  cursorY: number,
  cell: number,
): number | null {
  const y = groundY - cursorY - cell;
  if (y < cell * (HANG_MIN_HEIGHT_CELLS - 1)) return null;
  return y;
}

/** Điều kiện bắt đầu chuỗi đu (kiểm tra mỗi tick, rẻ). */
export function canStartHang(
  cursor: CursorPoint | null,
  opts: { enabled: boolean; idleSeconds: number },
  groundY: number,
  cell: number,
  blockers: { visible: boolean; dragging: boolean; onGround: boolean },
): boolean {
  if (!opts.enabled || !cursor || !cursor.inside) return false;
  if (cursor.idleMs < opts.idleSeconds * 1000) return false;
  if (!blockers.visible || blockers.dragging || !blockers.onGround) return false;
  return hangBodyY(groundY, cursor.y, cell) !== null;
}

/** Phía phải quay về + khoảng cách ngang tới con trỏ. */
export function chaseSide(
  petCenterX: number,
  cursorX: number,
): { side: "left" | "right"; dist: number } {
  const dist = cursorX - petCenterX;
  return { side: dist >= 0 ? "right" : "left", dist: Math.abs(dist) };
}

/** Đã tới vị trí leo chưa (theo phương ngang). */
export function chaseArrived(petCenterX: number, cursorX: number): boolean {
  return Math.abs(cursorX - petCenterX) <= CHASE_ARRIVE_PX;
}

/**
 * Con trỏ vừa di chuyển? (so vị trí hiện tại với vị trí lúc bắt đầu đu/leo).
 * Dùng chung cho cả chase/climb/hang — di chuyển là huỷ, rơi xuống.
 */
export function cursorEscaped(
  anchor: { x: number; y: number },
  cursor: { x: number; y: number },
): boolean {
  return (
    Math.abs(cursor.x - anchor.x) > HANG_BREAK_PX ||
    Math.abs(cursor.y - anchor.y) > HANG_BREAK_PX
  );
}
