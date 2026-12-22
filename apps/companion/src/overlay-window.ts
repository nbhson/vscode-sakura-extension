/**
 * Full-screen transparent overlay (toàn bộ work area display chính).
 * Pet đứng trên "sàn" = đáy màn hình − bottomOffset (status bar VS Code) —
 * offset xử lý TRONG canvas, không cắt window thành band nữa.
 * Click-through mặc định; renderer bật interactive khi hover trúng pet.
 */
import { BrowserWindow, screen } from "electron";
import { STATUS_BAR_HEIGHT } from "@codepet/shared";

export function createOverlayWindow(preloadPath: string): BrowserWindow {
  const { workArea } = screen.getPrimaryDisplay();
  const win = new BrowserWindow({
    x: Math.round(workArea.x),
    y: Math.round(workArea.y),
    width: Math.round(workArea.width),
    height: Math.round(workArea.height),
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: true,
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  // Above normal windows but below the OS-level UI we must not cover (menus stay reachable).
  win.setAlwaysOnTop(true, "screen-saver");
  // Click-through with mouse-move forwarded; renderer toggles interactivity on hover.
  win.setIgnoreMouseEvents(true, { forward: true });

  win.once("ready-to-show", () => win.showInactive());
  win.on("close", () => appQuitHook?.());

  return win;
}

/** App quit callback registered by main (server cleanup). */
let appQuitHook: (() => void) | null = null;
export function onOverlayClose(cb: () => void): void {
  appQuitHook = cb;
}
