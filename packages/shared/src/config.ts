/**
 * CodePet shared configuration — pure constants, NO node/browser APIs here
 * (this module is consumed by VS Code extension, Electron main AND renderer).
 */

/** Default WebSocket port; if busy the companion scans up to +PORT_SCAN_RANGE-1. */
export const DEFAULT_WS_PORT = 49310;
export const PORT_SCAN_RANGE = 10;

/** Runtime dir (under user home) holding port.json. */
export const CODEPET_DIR_NAME = ".codepet";
export const PORT_FILE_NAME = "port.json";

export const PROTOCOL_VERSION = 1;

/** Heartbeat cadence (PROTOCOL.md §2). */
export const HEARTBEAT_INTERVAL_MS = 5_000;
export const HEARTBEAT_TIMEOUT_MS = 15_000;

/** Overlay band geometry (ARCHITECTURE.md §3.2). */
export const OVERLAY_BAND_HEIGHT = 200;
export const SPRITE_CELL = 64;

/** VS Code status bar height (px). Band sits ABOVE it; MVP assumes default theme (ADR-0005). */
export const STATUS_BAR_HEIGHT = 24;

export function portFilePath(homeDir: string): string {
  return `${homeDir}/${CODEPET_DIR_NAME}/${PORT_FILE_NAME}`;
}

export interface PortFile {
  port: number;
  token: string;
  pid: number;
  startedAt: number;
  version: string;
}
