# CodePet — Implementation Plan (M1 → M8)

> Nguyên tắc (ADR-0006): chứng minh render + overlay **trước**, tích hợp VS Code events **sau**.
> Mỗi milestone có Demo + Acceptance Criteria — không đạt không sang bước sau.

## Tổng quan

| Milestone | Nội dung | Kết quả | Estimate |
|---|---|---|---|
| **M1** | Scaffold + 2 process | Extension dev host + Companion Electron cùng chạy, WS handshake OK | 1–2 ngày |
| **M2** | Transparent Overlay | Sakura (placeholder sprite) xuất hiện dải đáy màn hình, click-through | 1–2 ngày |
| **M3** | Sprite Renderer | Full-body Sakura idle/walk đúng fps, pixel-perfect | 2–3 ngày |
| **M4** | Movement Engine | Đi lại, đổi hướng ở mép, nhảy | 2–3 ngày |
| **M5** | Mouse Interaction | Click, drag, hover hitbox, speech bubble | 2–3 ngày |
| **M6** | VS Code Integration | Phản ứng theo editor events (save/build/focus/commit) | 2–3 ngày |
| **M7** | Window Tracking | Bám status bar khi VS Code di chuyển/resize, multi-monitor | 3–5 ngày |
| **M8** | Packaging & Release | Cài đặt hoàn chỉnh macOS + Windows | 2–3 ngày |

---

## M1 — Scaffold monorepo, hai process

**Việc:**
1. Khởi tạo pnpm workspace đúng cấu trúc `ARCHITECTURE.md §4` (apps/, packages/, assets/, docs/).
2. `apps/companion`: Electron Forge + TypeScript template; main process bật WS server (port theo `PROTOCOL.md §6`), ghi `~/.codepet/port.json`.
3. `apps/vscode-extension`: Yo code / template extension; `companion-manager` spawn companion (dev: `pnpm -F companion start`), đọc port.json, connect WS, gửi `hello`.
4. `packages/shared/event-protocol`: envelope types + validator + vitest.

**Demo:** mở Extension Development Host → log Output "CodePet": companion spawn, handshake, ping/pong.
**AC:**
- [ ] `pnpm install && pnpm dev` chạy cả hai từ repo root
- [ ] Handshake token hoạt động; sai token bị từ chối
- [ ] Kill companion → extension phát hiện <15s, retry spawn ≤3 lần

## M2 — Transparent Overlay

**Việc:**
1. `BrowserWindow` theo spec `ARCHITECTURE.md §3.2` (transparent, frameless, always-on-top, workArea bottom band).
2. Click-through mặc định + cơ chế report hover (chưa cần sprite — dùng ô vuông 64px debug).
3. Settings `codePet.overlayBottomOffset` để chỉnh thủ công khớp status bar.

**Demo:** overlay band đáy màn hình, click xuyên qua nền thoải mái, không đổi focus khi VS Code switch tab.
**AC:**
- [ ] Không cản thao tác chuột/phím trên VS Code & app khác
- [ ] Không xuất hiện taskbar/Dock, không alt-tab được
- [ ] macOS + Windows 11 cùng hành vi (ghi chú DPI scaling Windows)

## M3 — Sprite Renderer

**Việc:**
1. Import sprite sheets placeholder hoặc art tạm; loader `animation-engine` đọc `metadata.json`.
2. Canvas render loop + pre-decode OffscreenCanvas; debug HUD fps.
3. State `idle` chạy đúng fps/loop.

**AC:**
- [ ] ≥55fps sustained, CPU < 8% idle-render
- [ ] Pixel-perfect nearest-neighbor ở cả 3 size
- [ ] Sheet thiếu/corrupt → fallback graceful + log

## M4 — Movement Engine

**Việc:**
1. `movement-engine`: walk/run, biên đổi hướng, jump arc, drag physics hook.
2. `character-engine`: state machine + autonomous scheduler theo `DESIGN.md §3`.
3. Wiring protocol: `command.state`, `command.emote`.

**AC:**
- [ ] Sakura đi hết bề rộng workArea, quay đầu đúng ở mép
- [ ] Jump land mượt, không xuyên sàn
- [ ] Unit test movement-engine: snapshot deterministic

## M5 — Mouse Interaction + Bubble

**Việc:**
1. Hitbox head/body, hover → vùng nhận mouse, click → `petted`, drag → `dragged`.
2. Speech bubble renderer + queue theo `DESIGN.md §4.4`.
3. Emit `interaction.*` về extension (Output channel).

**AC:**
- [ ] Drag thả chính xác tại vị trí cursor, release → rơi + squash
- [ ] Không "nháy" mouse-through khi rê qua lại sát hitbox
- [ ] Bubble ≤2 dòng, đúng timing, không tràn overlay

## M6 — VS Code Integration

**Việc:**
1. `events/`: wired 6 events theo bảng `PROTOCOL.md §3` + debounce.
2. Status bar UI + commands + quick-pick menu + onboarding flow (`DESIGN.md §4`).
3. Settings hot-apply qua `command.settings`.

**AC:**
- [ ] save → work bubble · build fail → confused · commit → celebrate (test với fixture task)
- [ ] Đổi status bar text theo state, không flicker
- [ ] `codePet.enabled=false` → giết companion sạch

## M7 — Window Tracking (Advanced)

**Việc:**
1. `platform-adapters/macos` + `windows`: lấy frame cửa sổ VS Code focused.
2. Overlay follow: di chuyển/resize band theo cửa sổ; multi-monitor attach.
3. Fallback strategies khi API blocked (elevated app, Stage Manager…).

**AC:**
- [ ] Sakura "đứng trên status bar" đúng khi cửa sổ VS Code không maximized
- [ ] Kéo cửa sổ giữa 2 monitor → overlay bám theo
- [ ] Performance: poll ≤200ms, CPU adder < 2%

## M8 — Packaging & Release

**Việc:**
1. Electron Forge makers: dmg+zip (macOS, notarize), NSIS (Windows, code-sign optional).
2. Extension `.vsix` bundle kèm hướng dẫn install companion; tự phát hiện companion đã cài.
3. Smoke-test script + troubleshooting doc (`docs/SETUP.md §Release`): Windows admin-app click-through, Retina scaling.

**AC:**
- [ ] From-zero install trên máy sạch ≤5 phút có Sakura chạy nhảy
- [ ] Uninstall không sót process/file
- [ ] CHANGELOG + version 0.1.0 tag

---

## Rủi ro chính & mitigation

| Rủi ro | Xác suất | Mitigation |
|---|---|---|
| Click-through macOS/Windows hành vi khác nhau | Cao | Làm sớm ở M2, spike riêng `forward: true` |
| Không lấy được window bounds VS Code (M7) | Trung bình | Fallback offset setting + tài liệu "giữ maximized" |
| App Windows elevated chặn click-through | Thấp | Document limitation, chạy cùng elevation level |
| Art sprite chưa chốt | Trung bình | Placeholder programmer-art từ M2, thay dần |
| Electron RAM trên máy yếu | Thấp | Renderer 1 window nhỏ, pause render khi hidden |

## Workstream song song

- **Art** (DESIGN §5, ANIMATION §7): độc lập với code — có thể bắt đầu ngay, sheets thật chỉ cần trước M3-AC.
- **Protocol/types**: chốt ở M1, đóng băng semantics tới v2.
