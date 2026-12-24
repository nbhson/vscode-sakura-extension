# CodePet — System Architecture

> Baseline đã chốt — xem rationale trong [`DECISIONS.md`](DECISIONS.md).

## 1. Nguyên tắc

1. **Một codebase TypeScript** dùng chung cho macOS và Windows 11. Không Rust/Tauri.
2. **Hybrid**: VS Code Extension lo tích hợp editor; Electron Companion lo hiển thị Sakura full-body + animation. CodePet **không phụ thuộc** webview của VS Code phải luôn mở.

## 2. Stack

| Layer | Technology |
|---|---|
| Desktop runtime | Electron |
| Programming language | TypeScript |
| VS Code integration | VS Code Extension API |
| Character rendering | HTML + Canvas 2D |
| Animation | Sprite Sheet |
| State management | State Machine |
| Communication | Local WebSocket |
| Build | Electron Forge + Vite |
| Package manager | pnpm |

## 3. Component diagram

```mermaid
flowchart LR
  subgraph VSCode["VS Code"]
    EXT["CodePet Extension<br/>(Extension Host)"]
    SB["Status Bar item"]
    EV["Event Listeners<br/>onDidSave / activeEditor / tasks"]
    LM["Companion Lifecycle Manager"]
    EXT --- SB
    EXT --- EV
    EXT --- LM
  end

  subgraph Companion["CodePet Companion (Electron)"]
    MAIN["Main process<br/>window mgmt · tray · WS server"]
    PRE["Preload bridge<br/>contextBridge IPC"]
    subgraph R["Renderer"]
      CV["Canvas 2D Renderer"]
      AN["Animation Engine<br/>(sprite sheets)"]
      MV["Movement Engine<br/>(physics-lite)"]
      IN["Interaction Engine<br/>(click/drag/hover)"]
      BB["Speech Bubble"]
    end
    MAIN --- PRE --- R
  end

  LM -- "ws://127.0.0.1:PORT" --> MAIN
  EV -- "events → protocol msgs" --> MAIN
```

### 3.1 VS Code Extension (`apps/vscode-extension`)

| Module | Trách nhiệm |
|---|---|
| `extension.ts` | activate/deactivate, đăng ký commands + providers |
| `status-bar/` | Icon 🌸 + text state, click → menu (hide/show/sleep) |
| `commands/` | `codePet.start`, `stop`, `toggle`, `rename`, `reaction` |
| `events/` | Lắng nghe `onDidSaveTextDocument`, `onDidChangeActiveTextEditor`, workspace folders, task/build status |
| `companion-manager/` | Phát hiện companion đang chạy? → spawn app / Electron process, health-check, restart, graceful shutdown |

Extension là **WebSocket client**; Companion là **server** (`127.0.0.1`, cổng cố định có fallback + token handshake — xem `PROTOCOL.md §5`).

### 3.2 Electron Companion (`apps/companion`)

| Lớp | Trách nhiệm |
|---|---|
| Main process | Tạo overlay window, always-on-top, click-through toggle, **follow VS Code focus** (ẩn band sau 1.5s grace khi `focus.changed:false`, tắt được bằng `codePet.followVsCodeFocus`), WS server, app lifecycle, autostart tùy chọn |
| Preload | `contextBridge` expose API an toàn cho renderer (không dùng `nodeIntegration`) |
| Renderer | Canvas loop (rAF ~60fps), sprite animation, movement, interaction, speech bubble |

#### Cấu hình overlay window (M2)

```ts
new BrowserWindow({
  transparent: true,
  frame: false,
  resizable: false,
  alwaysOnTop: true,          // level: 'screen-saver' trên macOS
  skipTaskbar: true,
  hasShadow: false,
  focusable: true,            // vẫn nhận click khi hover vùng nhân vật
  width: screenWidth,
  height: OVERLAY_BAND_H,     // ~200px, đáy chạm mép dưới workArea
  x: 0,
  y: workArea.bottom - OVERLAY_BAND_H,
})
// Nền click-through, chỉ vùng nhân vật nhận mouse:
win.setIgnoreMouseEvents(true, { forward: true })
// Renderer báo rect của sprite → main toggle setIgnoreMouseEvents(false) khi hover
```

## 4. Monorepo structure

```text
codepet/
│
├── apps/
│   ├── vscode-extension/
│   │   └── src/
│   │       ├── extension.ts
│   │       ├── status-bar/
│   │       ├── commands/
│   │       ├── events/
│   │       └── companion-manager/
│   │
│   └── companion/
│       └── src/
│           ├── main/            # window, ws-server, lifecycle
│           ├── preload/
│           └── renderer/
│               ├── canvas/      # render loop
│               ├── character/   # Sakura entity
│               ├── animation/   # sprite player
│               ├── movement/    # walk/run/jump physics
│               └── interaction/ # hit-test, click, drag
│
├── packages/
│   ├── shared/
│   │   ├── event-protocol/      # message types + validator (xem PROTOCOL.md)
│   │   ├── types/
│   │   └── config/              # ports, defaults, constants
│   ├── character-engine/        # state machine + sprite definition
│   ├── animation-engine/        # timeline, fps, frame interpolation
│   ├── movement-engine/         # velocity, bounds, direction, jump arcs
│   └── platform-adapters/
│       ├── macos/               # window tracking, Dock/workArea facts
│       └── windows/             # taskbar tracking, DPI scaling
│
├── assets/
│   └── characters/
│       └── sakura/              # sprite sheets + metadata.json (xem ANIMATION.md)
│
├── docs/                        # bộ tài liệu này
├── TASKS/BACKLOG.md
├── package.json
└── pnpm-workspace.yaml
```

**Dependency rule:** `apps/*` → `packages/*` một chiều. `packages/shared` không phụ thuộc Electron hay VS Code API.

## 5. Positioning model — Sakura bám Status Bar

Đây là phần khó nhất (ADR-0005). Electron không tự biết vị trí status bar của cửa sổ VS Code khác.

**MVP (M2–M6):**
- Overlay phủ dải dưới cùng của `screen.workArea` (đã trừ Dock/taskbar).
- Chân Sakura = đáy workArea ⇒ trông như đứng trên status bar khi VS Code maximized.
- Click-through phần nền, chỉ nhận tương tác tại vùng nhân vật.

**Advanced (M7) — window tracking:**
- Extension biết `codepet.window` facts gián tiếp: không có API chính thức lấy bounds cửa sổ → platform adapter:
  - macOS: ScreenCaptureKit/AX API lấy frame cửa sổ VS Code.
  - Windows: `GetWindowRect` qua adapter nhỏ.
- Fallback: user giữ maximized, hoặc offset setting `codePet.overlayBottomOffset`.
- Multi-monitor: overlay attach theo monitor chứa VS Code focused window.

**Known limitation:** ứng dụng Windows chạy elevated (Administrator) — Electron click-through có thể bị chặn (UIPI). Ghi nhận, document trong M8.

## 6. Data flow (runtime)

```
User saves file
  → Extension: onDidSaveTextDocument
  → ProtocolMsg { type:"editor.saved", lang:"ts", name:"main.ts" }
  → WS → Companion main → IPC → Renderer
  → CharacterStateMachine.dispatch("SAVED")
  → Sakura chuyển state "work" → speech bubble "Đã lưu main.ts ✅"
```

Heartbeat 2 chiều 5s. Mất heartbeat phía extension → Sakura chuyển `idle` + bubble "VS Code ẩn rồi hả?". Companion crash → extension detect disconnect, retry spawn tối đa 3 lần.

**Orphan guard** (bug thật 2026-12-24): companion spawn `detached` để sống qua reload window, nên nếu extension host bị kill đột ngột (tắt VS Code nhanh/crash) thì frame `companion.quit` lúc dispose có thể rớt → companion mồ côi sống mãi trên màn hình. Lưới an toàn: bản packaged (`app.isPackaged`) kiểm tra mỗi 30s — nếu `max(serverStartedAt, lastAuthedAt)` cách hiện tại >120s (không client xác thực nào, kể cả chưa từng có) thì tự `app.quit()`. `ws-server` duy trì `lastAuthedAt()` (set khi hello.ack + gia hạn mỗi heartbeat 5s, KHÔNG reset khi disconnect). `CODEPET_STANDALONE=1` tắt guard cho kịch bản demo không VS Code. Grace 120s ≫ nhịp reconnect ≤15s nên reload window không kích hoạt.

## 7. Settings surface (VS Code)

```
codePet.enabled              boolean  true
codePet.companion.autoStart  boolean  true
codePet.character.name       string   "Sakura"
codePet.speed                enum     calm | normal | hyper
codePet.size                 enum     sm | md | lg
codePet.sound.enabled        boolean  false
codePet.language             enum     auto | vi | en
```

## 8. Build & packaging

- Dev: `pnpm tauri`-style → `pnpm dev` ( concurrently: extension watch + electron forge start )
- Extension package: `@vscode/vsce` → `.vsix`
- Companion: Electron Forge maker → `squirrel.mac` (dmg/zip macOS) + `squirrel.windows` (nsis) 
- Companion được **bundle & distribute riêng** (electron-builder config trong `apps/companion`), extension chỉ tìm theo: (1) path setting, (2) common install location, (3) dev `node_modules` fallback.

## 9. Non-goals (v1)

- Không render trong panel/sidebar VS Code (đã loại — ADR-0001).
- Không hỗ trợ Linux (chỉ macOS + Windows 11).
- Không cloud sync, không telemetry.
- Không nhiều nhân vật đồng thời (kiến trúc chừa chỗ qua `characters/` map, nhưng v1 một Sakura).
