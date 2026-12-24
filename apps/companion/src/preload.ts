import { contextBridge, ipcRenderer } from "electron";

/** Minimal, typed surface for the renderer. No Node APIs leak into the page. */
contextBridge.exposeInMainWorld("codepet", {
  onMessage(cb: (m: unknown) => void) {
    ipcRenderer.on("cp:msg", (_e, m) => cb(m));
  },
  onGeometry(cb: (g: { width: number; height: number; bottomOffset: number }) => void) {
    ipcRenderer.on("cp:geometry", (_e, g) => cb(g));
  },
  onPoke(cb: () => void) {
    ipcRenderer.on("cp:poke", () => cb());
  },
  onCursor(cb: (c: { x: number; y: number; inside: boolean; idleMs: number }) => void) {
    ipcRenderer.on("cp:cursor", (_e, c) => cb(c));
  },
  /** true → main poll con trỏ 10Hz (đang đu, cần phát hiện release nhanh). */
  setHangMode(on: boolean) {
    ipcRenderer.send("cp:hang-mode", on);
  },
  /** true → window accepts clicks (over pet); false → click-through again. */
  setInteractive(interactive: boolean) {
    ipcRenderer.send("cp:interactive", interactive);
  },
  pokeVSCode() {
    ipcRenderer.send("cp:poke-vscode");
  },
  sendInteraction(type: string, payload: unknown) {
    ipcRenderer.send("cp:interaction", {
      v: 1,
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      ts: Date.now(),
      from: "companion",
      type,
      payload,
    });
  },
});
