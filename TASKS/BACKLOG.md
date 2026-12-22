# CodePet — Task Backlog

> Quy ước: `- [ ]` chưa làm · `[~]` đang làm · `- [x]` xong. ID dùng trong commit/PR.
> Details: milestone → [`../docs/PLAN.md`](../docs/PLAN.md)

## ✅ Done — Phase 0: Design & Docs

- [x] `DOC-01` ARCHITECTURE.md — kiến trúc hybrid + monorepo
- [x] `DOC-02` DECISIONS.md — ADR-0001→0007
- [x] `DOC-03` PROTOCOL.md — event protocol WebSocket
- [x] `DOC-04` DESIGN.md — nhân vật, states, UX
- [x] `DOC-05` ANIMATION.md — sprite spec, state machine, movement
- [x] `DOC-06` PLAN.md — roadmap M1–M8 + risks
- [x] `DOC-07` SETUP.md — môi trường dev 2 OS
- [x] `DOC-08` REFERENCES.md — phân tích 3 ảnh design-image + áp dụng vào ANIMATION/DESIGN

## 🔜 M1 — Scaffold monorepo, 2 process ✅ (2026-12-22)

- [x] `M1-01` pnpm workspace: `apps/`, `packages/`, `pnpm-workspace.yaml`, tsconfig base
- [x] `M1-02` `packages/shared`: event-protocol types + validator + config (port/token)
- [x] `M1-03` vitest workspace + prettier (eslint để M7; CI stub để M8)
- [x] `M1-04` `apps/companion`: Electron Forge + Vite + TS template, blank window boot
- [x] `M1-05` companion main: WS server 127.0.0.1 + port.json + token handshake + heartbeat
- [x] `M1-06` `apps/vscode-extension`: esbuild bundle + activate/deactivate + Output channel
- [x] `M1-07` companion-manager: spawn (dev/app), health-check, reconnect ≤3 retries
- [x] `M1-08` protocol contract test (21 tests: shared 9 + companion 12, incl. ws handshake)
- [x] `M1-09` **Demo + AC checklist M1** — `tools/smoke-client.mjs` pass toàn vòng hello→events→pong

## M2 — Transparent Overlay ✅ khung chính

- [x] `M2-01` overlay window config (transparent/frameless/aOT/band đáy workArea)
- [x] `M2-02` click-through mặc định + `forward:true` + hover toggle plumbing (IPC `cp:interactive`)
- [ ] `M2-03` debug sprite ô vuông 64px để test hit region (đã có hitAt + debug lines, chưa HUD)
- [ ] `M2-04` setting `overlayBottomOffset` + apply hot-reload
- [ ] `M2-05` test ma trận: macOS 1x/2x, Windows 100–150% DPI
- [ ] `M2-06` **Demo + AC checklist M2**

## M3 — Sprite Renderer

- [ ] `M3-01` metadata.json loader + validation (zod) — loader đã có (`src/sprites.ts`), chưa zod
- [x] `M3-02` SpritePlayer (accumulator time, fps, loop, next) — bản gọn trong `frameAt()`
- [ ] `M3-03` OffscreenCanvas pre-decode cache + nearest-neighbor draw (đã dùng `image-rendering: pixelated`)
- [ ] `M3-04` rAF render loop + debug HUD (`?debug=1`)
- [x] `M3-05` placeholder sheets (programmer art) đủ 10 states → `tools/gen-placeholder.mjs`
- [ ] `M3-06` `tools/sprite-export.mjs` + `sprite-preview.html`
- [ ] `M3-07` **Demo + AC checklist M3** (≥55fps, CPU <8%)

## M4 — Movement & Behavior ✅ phần core

- [x] `M4-01` movement-engine: walk/run + biên + turn (`character-engine.ts` physics)
- [x] `M4-02` jump physics + squash/land (gravity + vy; squash chờ art thật)
- [x] `M4-03*` state machine đơn giản inline — priority table ANIMATION §2 chuẩn hoá ở M5
- [x] `M4-04` autonomous scheduler (weighted random) — roamAI
- [ ] `M4-05` unit tests deterministic dt + snapshot (mới có layout/frameAt tests)
- [x] `M4-06` wire `command.state` / `command.emote` (engine.onEvent)
- [ ] `M4-07` **Demo + AC checklist M4**

## M5 — Interaction & Bubble

- [ ] `M5-01` hitbox head/body + hover debounce 80ms
- [ ] `M5-02` click → petted; drag → dragged; release physics
- [ ] `M5-03` speech bubble renderer + queue/timing
- [ ] `M5-04` emit interaction events → extension log
- [ ] `M5-05` reduced-motion fallback
- [ ] `M5-06` **Demo + AC checklist M5**

## M6 — VS Code Integration

- [ ] `M6-01` events: saved/active/closed + debounce + payload đúng protocol
- [ ] `M6-02` build/task + diagnostics → build.result/problems.count
- [ ] `M6-03` window focus + idle timer
- [ ] `M6-04` git.committed (command wrap `git commit`)
- [ ] `M6-05` status bar item + menu quick-pick
- [ ] `M6-06` 7 commands + settings hot-apply
- [ ] `M6-07` onboarding flow
- [ ] `M6-08` **Demo + AC checklist M6**

## M7 — Window Tracking (spike trước)

- [ ] `M7-00` **SPIKE**: PoC lấy bounds cửa sổ VS Code trên cả 2 OS (go/no-go)
- [ ] `M7-01` platform-adapters/macos (AX API)
- [ ] `M7-02` platform-adapters/windows (GetWindowRect)
- [ ] `M7-03` overlay follow move/resize + multi-monitor attach
- [ ] `M7-04` fallback strategies + docs limitation
- [ ] `M7-05` **Demo + AC checklist M7**

## M8 — Packaging & Release

- [ ] `M8-01` forge makers dmg/zip macOS
- [ ] `M8-02` NSIS Windows installer
- [ ] `M8-03` vsix + companion discovery logic
- [ ] `M8-04` smoke test script on clean VM/máy sạch
- [ ] `M8-05` troubleshooting docs + CHANGELOG 0.1.0
- [ ] `M8-06` **Release v0.1.0** 🌸

## Art track (song song)

- [x] `ART-01` concept + turnaround Sakura — ✅ `concept-sheet.png` (qwen-image-3.0-pro, user duyệt 22/12)
- [ ] `ART-02` palette tokens 24 màu (theo concept được duyệt — swatch có sẵn ở đáy concept-sheet)
- [x] `ART-03a` placeholder sheets đủ 10 states + metadata + preview (`tools/gen-placeholder.mjs`) [= M3-05]
- [x] `ART-03b` sheet art thật: `sprite-idle-walk.png` + `sprite-actions.png` — cần stage slice→cell 64px để thay placeholder
- [ ] `ART-04` sheets event states (work/confused/celebrate/sleep…) — chờ ART-03b staging
- [ ] `ART-05` petal particles + bubble skin

## Icebox (v2+)

- [ ] Nhiều nhân vật / chọn skin
- [ ] VS Code Product Icon theme kèm theo
- [ ] Sound effects (8-bit) + mute theo DND
- [ ] Achievement system (streak commit…)
- [ ] Linux support
- [ ] Publish marketplace
