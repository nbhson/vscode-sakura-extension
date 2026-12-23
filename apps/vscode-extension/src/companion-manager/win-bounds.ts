import { spawn, type ChildProcess } from "node:child_process";

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Windows multi-monitor: VS Code Extension API không expose vị trí màn hình của
 * cửa sổ → poll qua PowerShell + user32 P/Invoke. Script enumerate cửa sổ thật
 * của process "Code"/"Code - Insiders" (class Chrome_WidgetWin_1), ưu tiên cửa sổ
 * foreground, quy physical rect → DIP (GetDpiForWindow) và in JSON mỗi lần bounds
 * đổi (kèm heartbeat ~3s để companion mới restart cũng nhận được vị trí).
 */
const WATCHER_SCRIPT = `
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class CodePetVscode {
  public struct RECT { public int Left, Top, Right, Bottom; }
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int max);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
  public static string Snapshot() {
    var fg = GetForegroundWindow();
    var items = new List<KeyValuePair<IntPtr, RECT>>();
    var fps = new List<bool>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var cls = new StringBuilder(64);
      GetClassNameW(h, cls, 64);
      if (cls.ToString() != "Chrome_WidgetWin_1") return true;
      var tit = new StringBuilder(4);
      if (GetWindowTextW(h, tit, 4) == 0) return true;
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      string name;
      try { name = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; }
      catch { return true; }
      if (name != "Code" && name != "Code - Insiders") return true;
      RECT r;
      if (!GetWindowRect(h, out r)) return true;
      if (r.Left <= -32000 || r.Top <= -32000) return true; // minimized off-screen
      items.Add(new KeyValuePair<IntPtr, RECT>(h, r));
      fps.Add(h == fg);
      return true;
    }, IntPtr.Zero);
    if (items.Count == 0) return "";
    int pick = -1;
    for (int i = 0; i < items.Count; i++) if (fps[i]) { pick = i; break; }
    if (pick < 0) {
      long best = -1;
      for (int i = 0; i < items.Count; i++) {
        var r = items[i].Value;
        long a = (long)(r.Right - r.Left) * (r.Bottom - r.Top);
        if (a > best) { best = a; pick = i; }
      }
    }
    IntPtr h2 = items[pick].Key;
    var rc = items[pick].Value;
    double dpi = GetDpiForWindow(h2);
    if (dpi <= 0) dpi = 96;
    double s = 96.0 / dpi;
    return "{\\"x\\":" + (int)Math.Round(rc.Left * s) + ",\\"y\\":" + (int)Math.Round(rc.Top * s) +
      ",\\"width\\":" + (int)Math.Round((rc.Right - rc.Left) * s) + ",\\"height\\":" + (int)Math.Round((rc.Bottom - rc.Top) * s) + "}";
  }
}
'@
$prev = ''
$i = 0
while ($true) {
  $s = [CodePetVscode]::Snapshot()
  if ($s -and ($s -ne $prev -or ($i % 3) -eq 0)) {
    $prev = $s
    [Console]::Out.WriteLine($s)
    [Console]::Out.Flush()
  }
  $i++
  Start-Sleep -Milliseconds 1000
}
`;

/** Start watcher; returns kill handle. No-op safety: caller decides platform. */
export function startVscodeBoundsWatcher(
  onBounds: (b: WindowBounds) => void,
  onError: (msg: string) => void,
): () => void {
  const encoded = Buffer.from(WATCHER_SCRIPT, "utf16le").toString("base64");
  let proc: ChildProcess;
  try {
    proc = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      { stdio: ["ignore", "pipe", "ignore"], windowsHide: true },
    );
  } catch (e) {
    onError(`spawn powershell failed: ${(e as Error).message}`);
    return () => {};
  }
  proc.on("error", (e) => onError(`powershell: ${e.message}`));

  let buf = "";
  proc.stdout?.on("data", (d: Buffer) => {
    buf += d.toString();
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        const b = JSON.parse(line) as WindowBounds;
        if (typeof b.x === "number" && typeof b.width === "number") onBounds(b);
      } catch {
        onError(`bad bounds line: ${line.slice(0, 80)}`);
      }
    }
  });

  return () => {
    try {
      proc.kill("SIGKILL");
    } catch {
      /* already dead */
    }
  };
}
