/**
 * Transparent overlay band at the bottom of the primary display's work area
 * (ARCHITECTURE.md §3.2). Receives mouse events (pointerenter/leave handshake
 * in renderer) but never steals focus from VS Code (showInactive + skipTaskbar).
 */
import { BrowserWindow, screen } from "electron";
import { OVERLAY_BAND_HEIGHT, STATUS_BAR_HEIGHT } from "@codepet/shared";

export function createOverlayWindow(
  preloadPath: string,
  bottomOffset: number = STATUS_BAR_HEIGHT,
): BrowserWindow {
  const { workArea } = screen.getPrimaryDisplay();
  const win = new BrowserWindow({
    x: Math.round(workArea.x),
    // Band sits ABOVE the VS Code status bar (ground line = status bar top edge).
    y: Math.round(workArea.y + workArea.height - OVERLAY_BAND_HEIGHT - bottomOffset),
    width: Math.round(workArea.width),
    height: OVERLAY_BAND_HEIGHT,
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
