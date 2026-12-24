import { describe, expect, it } from "vitest";
import { BAND_HEIGHT, clampMbX, computeCeil, mbAnchorX, statusBarInset } from "../src/layout";
import { frameAt, type LoadedSheet } from "../src/sprites";

describe("overlay band layout", () => {
  it("ceil scales with band height (lg size adds headroom)", () => {
    expect(computeCeil(1440, BAND_HEIGHT)).toBe(44); // 22% of 200px
    expect(computeCeil(1440, BAND_HEIGHT + 40)).toBe(53);
    expect(computeCeil(0, 0)).toBe(0);
  });

  it("MB hugs status bar with right-edge gap (MVP: band ≈ VS Code width)", () => {
    // band and VS Code same width → inset 12px
    expect(statusBarInset(1440, 1440)).toBe(12);
    const x = mbAnchorX(1440, 64, 1440, false);
    // 1440 - 12 - 80 - 64
    expect(x).toBe(1284);
    // petted MB sits closer (gap 40)
    expect(mbAnchorX(1440, 64, 1440, true)).toBe(1440 - 12 - 40 - 64);
  });

  it("no inset when band is much wider than VS Code (floating window)", () => {
    expect(statusBarInset(2560, 1200)).toBe(0);
    expect(mbAnchorX(2560, 64, 1200, false)).toBe(2560 - 0 - 80 - 64);
  });

  it("anchor and clamp never put MB outside the band", () => {
    const tiny = mbAnchorX(100, 64, 100, false);
    expect(tiny).toBeGreaterThanOrEqual(0);
    expect(clampMbX(-50, 1440, 64)).toBe(0);
    expect(clampMbX(9999, 1440, 64)).toBe(1440 - 64);
  });
});

const fakeSheet = (over: Partial<LoadedSheet>): LoadedSheet => ({
  img: {} as HTMLImageElement,
  cols: 8,
  rows: 1,
  cellW: 64,
  cellH: 64,
  frames: 8,
  fps: 10,
  cache: [],
  ...over,
});

describe("sprite frame lookup", () => {
  it("advances by fps and wraps", () => {
    const s = fakeSheet({});
    expect(frameAt(s, 0, false)).toBe(0);
    expect(frameAt(s, 0.05, false)).toBe(0);
    expect(frameAt(s, 0.15, false)).toBe(1);
    expect(frameAt(s, 0.8, false)).toBe(8 % 8); // wraps to 0
  });

  it("walk cycle uses mirrorFrameMap when facing left (no naive flip bug)", () => {
    const s = fakeSheet({ mirrorFrameMap: [7, 6, 5, 4, 3, 2, 1, 0] });
    expect(frameAt(s, 0, true)).toBe(7);
    expect(frameAt(s, 0.1, true)).toBe(6);
    expect(frameAt(s, 0.7, true)).toBe(0);
    // facing right → identity
    expect(frameAt(s, 0.1, false)).toBe(1);
  });

  it("states without mirrorFrameMap still return valid in-range frames", () => {
    const s = fakeSheet({ frames: 4, cols: 4, mirrorFrameMap: undefined });
    for (const t of [0, 0.13, 0.27, 1.33, 9.9]) {
      const f = frameAt(s, t, true);
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(4);
    }
  });
});
