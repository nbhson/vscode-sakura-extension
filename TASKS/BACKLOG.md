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
- [ ] `M2-03` debug sprite ô vuông 64px để test hit region (đã có hitAt + debug lines, chưa HUD) → HUD `?debug=1` vẽ hitbox, xem M3-04
- [x] `M2-04` setting `overlayBottomOffset` + apply hot-reload
- [ ] `M2-05` test ma trận: macOS 1x/2x, Windows 100–150% DPI
- [ ] `M2-06` **Demo + AC checklist M2**

## M3 — Sprite Renderer

- [x] `M3-01` metadata.json loader + validation (zod) — `SpriteMetaSchema` trong `src/sprites.ts`
- [x] `M3-02` SpritePlayer (accumulator time, fps, loop, next) — bản gọn trong `frameAt()`
- [x] `M3-03` OffscreenCanvas pre-decode cache + nearest-neighbor draw (`buildFrameCache` + `imageSmoothingEnabled=false`)
- [x] `M3-04` rAF render loop + debug HUD (`?debug=1` hoặc `codePet.debugOverlay`: fps/state/physics/cursor)
- [x] `M3-05` placeholder sheets (programmer art) đủ 10 states → `tools/gen-placeholder.mjs`
- [ ] `M3-06` `tools/sprite-export.mjs` + `sprite-preview.html`
- [ ] `M3-07` **Demo + AC checklist M3** (≥55fps, CPU <8% — xem qua HUD)

## M4 — Movement & Behavior ✅ phần core

- [x] `M4-01` movement-engine: walk/run + biên + turn (`character-engine.ts` physics)
- [x] `M4-02` jump physics + squash/land (gravity + vy; squash chờ art thật)
- [x] `M4-03*` state machine đơn giản inline — priority table ANIMATION §2 chuẩn hoá ở M5
- [x] `M4-04` autonomous scheduler (weighted random) — roamAI
- [x] `M4-05` unit tests deterministic dt + snapshot — cursor-hang helpers (13 tests, `__tests__/cursor-hang.test.ts`); physics snapshot vẫn nợ
- [x] `M4-06` wire `command.state` / `command.emote` (engine.onEvent)
- [ ] `M4-07` **Demo + AC checklist M4**

## M5 — Interaction & Bubble ✅ (2026-12-24, art thật chờ gen)

- [x] `M5-01` hitbox head/body (38% cell trên = đầu) + hover debounce 80ms khi rời pet
- [x] `M5-02` click → petted (đầu) / nhảy + poke (thân); multi-click ≥3 → chóng mặt; drag → dragged; release physics (NÉM theo vận tốc pointer → fall → land → đi tiếp)
- [x] `M5-03` speech bubble renderer + queue/timing (queue 3, fade in/out, đuôi trỏ pet, word-wrap 3 dòng, tự đổi bên khi sát trần)
- [x] `M5-04` emit interaction events → extension log (Output channel ghi clicked/dragged)
- [x] `M5-05` reduced-motion fallback (`codePet.reducedMotion`: bỏ chạy/nhảy/bounce/đu, ease tức thì)
- [ ] `M5-06` **Demo + AC checklist M5**
- [x] `M5-07` ✨ **cursor-hang**: chuột idle ≥ `codePet.cursorHang.idleSeconds` (mặc định 30s) trong VS Code → Sakura chase→climb→hang vào con trỏ; chuột di chuyển/scroll/gõ (`user.activity`) → fall→land→đi tiếp. Main poll `screen.getCursorScreenPoint()` 2Hz/10Hz(hang-mode), pure logic `src/cursor-hang.ts` + tests. Art 4 state mới ĐÃ stage từ `sprite-hang.png` (ART-06)

## M6 — VS Code Integration ✅ (2026-12-24)

- [x] `M6-01` events: saved (+linesAdded thật theo contentChanges) / active / closed
- [x] `M6-02` tasks start→`terminal.run`, end→`build.result`; diagnostics (debounce 1.5s, chỉ gửi khi đổi) →`problems.count`
- [x] `M6-03` window focus + idle timer (30s tick, `idle.tick` khi ≥60s) + `user.activity` throttle 1/s
- [x] `M6-04` git.committed — watch `.git/logs/HEAD` (không wrap command), parse hash + `git show --name-only` đếm files
- [x] `M6-05` status bar item + menu quick-pick (icon theo state mới: 🪝🧗🍂💫)
- [x] `M6-06` commands + settings hot-apply (thêm cursorHang/reducedMotion/debugOverlay vào pushSettings)
- [x] `M6-07` onboarding flow (globalState, notification + 3 action lần đầu)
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

## M9 — AI Brain (inject LLM + MCP read-only) ✅ core (2026-12-24)

- [x] `M9-01` **LLM client OpenAI-compatible** (`companion/src/ai/llm.ts`): `POST {baseURL}/chat/completions`, tool-call loop ≤3 vòng, timeout 60s + 1 retry. Settings `codePet.ai.{enabled,baseURL,model,apiKey,digestSeconds}` push qua `command.settings.ai`. Thoại động = lớp BỔ SUNG: engine speech pool vẫn chạy như cũ, câu AI nối vào speech queue (max 3) qua `command.speech`; LLM lỗi/trả `SKIP` → im lặng. 7 tests.
- [x] `M9-02` **Agent + digest** (`ai/agent.ts`, `ai/persona.ts`): buffer event (saved/commit/build/problems/terminal/debug.paused) → digest mỗi `digestSeconds` (≥60) + milestone tức thì (commit, build fail) với cooldown 45s; persona system prompt tiếng Việt (≤2 câu, không bịa số liệu). 13 tests.
- [x] `M9-03` **MCP client read-only** (`ai/mcp-client.ts`): JSON-RPC stdio (spawn, newline-delimited) + streamable-http (SSE/JSON, session id); chỉ expose tool `annotations.readOnlyHint===true`, namespace `mcp__server__tool`, auto-restart ≤2 lần, server chết không chặn server khác. Config `codePet.ai.mcpServers`. 9 tests.
- [x] `M9-04` **Extension UI**: `ai.status` → status bar 🧠/🤕 + tooltip note; commands `codePet.ai.toggle`, `codePet.ai.ask` (input box → `ai.ask` → bubble); menu item; protocol `ai.ask`/`ai.status` + direction tests.
- [x] `M9-05` ~~writeMode=propose~~ — **user chốt 2026-12-24: KHÔNG cấp quyền ghi, read-only vĩnh viễn.** Hai lớp bảo vệ: (1) `WORKLOG_WRITE_ENABLED=false` trong env server, (2) hub chỉ expose tool `annotations.readOnlyHint===true`. Phần code M9-03 (hub filter) giữ nguyên làm chốt chặn.
- [ ] `M9-06` **Demo + AC checklist M9** (cấu hình qwen-cloud + tempo/bitbucket MCP thật, verify thoại động + đọc ticket/PR)

## M10 — Health coach (nhắc nhở sức khỏe) ✅ core (2026-12-24)

- [x] `M10-01` **HealthCoach** (`companion/src/health/coach.ts`): 4 loại nhắc — uống nước (`waterMinutes` 45), đứng lên đi lại khi ngồi liên tục quá `standMinutes` (60), vươn vai (`stretchMinutes` 30), nghỉ mắt 20-20-20 (`eyeMinutes` 20). Hiện diện suy từ `user.activity`/`editor.*`/`idle.tick` (rời bàn >5 phút → im lặng; vắng >15 phút → reset bộ đếm + mạch ngồi); MIN_GAP 4 phút giữa 2 câu nhắc bất kỳ, mỗi tick (30s) tối đa 1 câu, ưu tiên stand > water > stretch > eye; `0` = tắt từng loại. 14 tests.
- [x] `M10-02` **Thoại LLM + fallback pool**: mượn provider `codePet.ai.*` (không cần `ai.enabled`) sinh câu nhắc biến hoá theo giờ + số phút ngồi liên tục (timeout 20s); LLM thiếu/lỗi/SKIP → pool tĩnh 4 câu/loại xoay vòng — đến hạn là CÓ câu nói, không im lặng.
- [x] `M10-03` **Wiring + settings**: protocol `HealthSettings` + `command.settings.health`; extension schema `codePet.health.*` + pushSettings + command `codePet.health.toggle`; main.ts tạo coach, chuyển tiếp event, dispose; `configure(undefined)` = payload bán phần (regression M9 không lặp lại).
- [x] `M10-04` **LLM transport node:https** (fix treo Electron fetch): POST mặc định qua `node:https` + socket timeout cứng (probe thật: Electron fetch treo >235s không abort được); `fetchImpl` chỉ dành cho test; 4 test node:http thật gồm ca server treo.
- [x] `M10-06` **Fix "coach không tick" trong Electron main**: bỏ `.unref()` cho timer của coach + digest AI brain (timer unref trong Electron main bị nghi không nổ — probe 300s không một tick nào dù event vào đều); thêm **tick cơ hội theo event thật** (mỗi `onEvent` mà ≥30s chưa tick thì tick luôn → không phụ thuộc timer); log chẩn đoán lý do chưa nhắc về Output channel (`health: chưa tới hạn (ngồi 12/60p; nước 33p…)`, `rời bàn 420s → im lặng`, `đợi giãn cách…`, `vắng 20p → reset bộ đếm`) — 3 tick đầu sau mỗi lần đổi settings rồi 1 lần/5 phút. Test regression: "không cần setInterval vẫn nhắc đúng hạn".
- [x] `M10-07` **Fix companion mồ côi** (user tắt VS Code mà pet vẫn đứng trên màn hình): companion spawn `detached` (sống qua reload), đường báo tử duy nhất là `companion.quit` lúc extension dispose — VS Code bị kill đột ngột thì frame rớt. Thêm **orphan guard** phía companion (không trông chờ extension hấp hối): `ws-server.lastAuthedAt()` (set khi hello.ack, gia hạn mỗi heartbeat 5s, không reset khi disconnect) + watchdog main.ts mỗi 30s — bản packaged mà `max(serverStartedAt, lastAuthedAt)` cách now >120s ⇒ `app.quit()`. `CODEPET_STANDALONE=1` tắt guard (demo không VS Code). Không đổi code extension ⇒ không cần reinstall VSIX. +1 test regression ws-server.
- [ ] `M10-05` **Demo + AC checklist M10** — đã verify trên companion packaged (probe WS 2026-12-24, 240s): tick nổ đúng nhịp (`health: chưa tới hạn (ngồi 0/tắt; nước 1p…)` ở +31.5s/+61.5s), nhắc nước nổ ở phút ~1.5 với **câu LLM đúng giọng persona** ("Chủ nhân ơi, mới ngồi 1 phút mà quên nước rồi, nhấp một ngụm cho tỉnh táo nha! 💧"), log chẩn đoán + `companion.log` forwarding hoạt động, extension tự push lại settings thật (45/60/30/20) sau khi companion respawn. **Còn lại**: ngồi làm việc thật ≥1h để xác nhận đủ 4 loại nhắc (đứng/vươn vai/mắt) đúng nhịp và im lặng khi rời bàn.

## Art track (song song)

- [x] `ART-01` concept + turnaround Sakura — ✅ `concept-sheet.png` (qwen-image-3.0-pro, user duyệt 22/12)
- [ ] `ART-02` palette tokens 24 màu (theo concept được duyệt — swatch có sẵn ở đáy concept-sheet)
- [x] `ART-03a` placeholder sheets đủ 10 states + metadata + preview (`tools/gen-placeholder.mjs`) [= M3-05]
- [x] `ART-03b` sheet art thật: `sprite-idle-walk.png` + `sprite-actions.png` — cần stage slice→cell 64px để thay placeholder
- [ ] `ART-04` sheets event states (work/confused/celebrate/sleep…) — chờ ART-03b staging
- [x] `ART-06` `sprite-hang.png` (6 pose 1 hàng: hang/climb/fall/land/dragged/petted) — gen bằng `tools/gen-art.mjs` (gọi thẳng qwen-cloud compatible-mode, format DashScope multimodal) + stage §2b → `real-hang/climb/fall/land.png`, `real-dragged/petted.png` thay pose tạm
- [ ] `ART-05` petal particles + bubble skin

## Icebox (v2+)

- [ ] Nhiều nhân vật / chọn skin
- [ ] VS Code Product Icon theme kèm theo
- [ ] Sound effects (8-bit) + mute theo DND
- [ ] Achievement system (streak commit…)
- [ ] Linux support
- [ ] Publish marketplace
