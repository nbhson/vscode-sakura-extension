import { describe, expect, it } from "vitest";
import {
  HANG_BREAK_PX,
  canStartHang,
  chaseArrived,
  chaseSide,
  cursorEscaped,
  hangBodyY,
  type CursorPoint,
} from "../src/cursor-hang";

const cursor = (over: Partial<CursorPoint> = {}): CursorPoint => ({
  x: 400,
  y: 200,
  inside: true,
  idleMs: 31_000,
  ...over,
});

describe("hangBodyY", () => {
  it("tay chạm con trỏ: đáy sprite = cursorY + cell dưới sàn", () => {
    // groundY 800, cursor 200, cell 48 → đáy sprite ở 248 → b.y = 800-248 = 552
    expect(hangBodyY(800, 200, 48)).toBe(552);
  });

  it("con trỏ sát sàn → null (không đu thấp)", () => {
    // groundY 800, cursor 780 → y = -28 < 48*0.2 → null
    expect(hangBodyY(800, 780, 48)).toBeNull();
  });

  it("con trỏ quá cao vẫn hợp lệ (b.y lớn)", () => {
    expect(hangBodyY(800, 40, 48)).toBe(712);
  });
});

describe("canStartHang", () => {
  const opts = { enabled: true, idleSeconds: 30 };
  const ok = { visible: true, dragging: false, onGround: true };

  it("đủ điều kiện: idle ≥ ngưỡng, trong VS Code, đang đứng", () => {
    expect(canStartHang(cursor(), opts, 800, 48, ok)).toBe(true);
  });
  it("tắt setting → false", () => {
    expect(canStartHang(cursor(), { ...opts, enabled: false }, 800, 48, ok)).toBe(false);
  });
  it("chưa idle đủ 30s → false", () => {
    expect(canStartHang(cursor({ idleMs: 29_000 }), opts, 800, 48, ok)).toBe(false);
  });
  it("con trỏ ngoài cửa sổ VS Code → false", () => {
    expect(canStartHang(cursor({ inside: false }), opts, 800, 48, ok)).toBe(false);
  });
  it("đang bị kéo → false", () => {
    expect(canStartHang(cursor(), opts, 800, 48, { ...ok, dragging: true })).toBe(false);
  });
  it("đang airborne → false", () => {
    expect(canStartHang(cursor(), opts, 800, 48, { ...ok, onGround: false })).toBe(false);
  });
  it("con trỏ sát sàn → false", () => {
    expect(canStartHang(cursor({ y: 790 }), opts, 800, 48, ok)).toBe(false);
  });
});

describe("chase", () => {
  it("con trỏ bên phải → side right", () => {
    expect(chaseSide(100, 400)).toEqual({ side: "right", dist: 300 });
  });
  it("con trỏ bên trái → side left", () => {
    expect(chaseSide(400, 100)).toEqual({ side: "left", dist: 300 });
  });
  it("tới nơi khi |dx| ≤ 10px", () => {
    expect(chaseArrived(395, 400)).toBe(true);
    expect(chaseArrived(380, 400)).toBe(false);
  });
});

describe("cursorEscaped", () => {
  const anchor = { x: 400, y: 200 };
  it("đứng yên → false", () => {
    expect(cursorEscaped(anchor, { x: 402, y: 199 })).toBe(false);
  });
  it(`xê dịch > ${HANG_BREAK_PX}px → true`, () => {
    expect(cursorEscaped(anchor, { x: 400 + HANG_BREAK_PX + 1, y: 200 })).toBe(true);
    expect(cursorEscaped(anchor, { x: 400, y: 200 - HANG_BREAK_PX - 1 })).toBe(true);
  });
});
