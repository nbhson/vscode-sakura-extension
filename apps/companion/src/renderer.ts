/**
 * Overlay renderer: bootstraps CharacterEngine (M2+), loads sprite pipeline (M3),
 * forwards protocol events (M6) and geometry updates from main.
 */
import { CharacterEngine } from "./character-engine";
import { loadSprites } from "./sprites";

const canvas = document.createElement("canvas");
canvas.id = "pet-canvas";
document.body.appendChild(canvas);

const style = document.createElement("style");
style.textContent = `
  html, body { margin: 0; padding: 0; background: transparent; overflow: hidden; }
  #pet-canvas { position: absolute; inset: 0; width: 100%; height: 100%; }`;
document.head.appendChild(style);

const engine = new CharacterEngine(canvas, window.innerWidth, window.innerHeight, 24);

// Boot: try loading real sprites; placeholder art renders until then.
void loadSprites("characters/sakura").then((ok) => {
  console.log("[companion] sprites:", ok ? "loaded" : "placeholder mode");
});

window.codepet?.onMessage((m) => engine.onEvent(m as never));
window.codepet?.onGeometry(({ width, height, bottomOffset }) =>
  engine.setViewport(width, height, bottomOffset),
);
window.codepet?.onPoke(() => engine.onPoke());
window.codepet?.onCursor((c) => engine.onCursor(c));

let last = performance.now();
function loop(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  engine.update(dt);
  engine.render();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

declare global {
  interface Window {
    codepet?: {
      onMessage(cb: (m: unknown) => void): void;
      onGeometry(cb: (g: { width: number; height: number; bottomOffset: number }) => void): void;
      onPoke(cb: () => void): void;
      onCursor(cb: (c: { x: number; y: number; inside: boolean; idleMs: number }) => void): void;
      setHangMode(on: boolean): void;
      setInteractive(interactive: boolean): void;
      pokeVSCode(): void;
      sendInteraction(type: string, payload: unknown): void;
    };
  }
}
