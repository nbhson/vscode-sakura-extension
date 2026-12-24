# Changelog

Tất cả thay đổi đáng chú ý của CodePet. Format theo [Keep a Changelog](https://keepachangelog.com/), version theo [SemVer](https://semver.org/).

## [Unreleased]

### Added
- 💪 **Health coach (M10)**: Sakura nhắc nhở sức khỏe khi bạn ngồi lì trong VS Code —
  uống nước (`codePet.health.waterMinutes`, mặc định 45), đứng lên đi lại khi ngồi liên tục
  quá `standMinutes` (60), vươn vai giãn cơ mỗi `stretchMinutes` (30) và nghỉ mắt 20-20-20
  mỗi `eyeMinutes` (20). `codePet.health.enabled` (mặc định bật) + command
  `CodePet: Toggle Health Reminders`; `0` = tắt từng loại nhắc. Chỉ nhắc khi thực sự đang
  ngồi (theo `user.activity`/`idle.tick`), rời bàn >5 phút → im lặng, vắng >15 phút → reset
  bộ đếm; hai câu nhắc bất kỳ cách nhau ≥4 phút; ưu tiên đứng > nước > vươn vai > mắt.
  Câu nhắc sinh từ LLM (mượn provider `codePet.ai.*`, prompt kèm giờ + số phút ngồi liên tục,
  timeout 20s) — LLM thiếu/lỗi/SKIP thì fallback pool tĩnh tiếng Việt xoay vòng, không bao giờ
  im lặng khi đến hạn. Protocol `command.settings.health` (`HealthSettings`). 14 tests.
- 🧠 **AI brain (M9)**: inject provider OpenAI-compatible (`codePet.ai.{enabled,baseURL,model,apiKey,digestSeconds}`)
  — Sakura nói **thoại động** sinh từ LLM theo digest hoạt động (mỗi 5 phút) + milestone tức thì
  (commit, build fail, cooldown 45s). MCP client read-only (`codePet.ai.mcpServers`, stdio +
  streamable-http): LLM đọc được Jira/Bitbucket/Tempo qua tool `mcp__server__tool` (chỉ tool có
  `readOnlyHint=true`, auto-restart ≤2). **Không thay thế speech pool có sẵn** — trong lúc chờ
  LLM/MCP pet vẫn nói thoại cũ, câu AI nối tiếp vào speech queue (max 3); lỗi/SKIP → im lặng.
  Command `codePet.ai.toggle`, `codePet.ai.ask` (hỏi thẳng Sakura); status bar 🧠/🤕 + `ai.status`;
  protocol `ai.ask`/`ai.status` + `command.settings.ai`. 31 tests mới (llm/agent/mcp/protocol).
- ✨ **Cursor-hang (đu con trỏ chuột)**: chuột đứng yên ≥ `codePet.cursorHang.idleSeconds` (mặc định 30s)
  trong VS Code → Sakura chạy tới (`chase`), leo lên (`climb`) và đu vào con trỏ (`hang`);
  di chuột/scroll/click/gõ phím (`user.activity`) → buông, rơi (`fall`), tiếp đất (`land`) rồi đi tiếp.
  Main process poll `screen.getCursorScreenPoint()` 2Hz (10Hz khi đang đu), pure logic
  `apps/companion/src/cursor-hang.ts` + 13 unit tests. 4 state mới `hang|climb|fall|land`
  có art thật: `sprite-hang.png` (qwen-image-3.0-pro qua `tools/gen-art.mjs`) → stage §2b
  thành `real-hang/climb/fall/land.png`; `real-dragged/petted.png` cũng lên pose thật.
- M5 Interaction: hitbox đầu/thân (38% cell trên = đầu, petted vs poke), multi-click ≥3 → chóng mặt,
  ném (throw) theo vận tốc con trỏ → fall/land, speech bubble queue (tối đa 3, fade, đuôi trỏ pet,
  word-wrap, tự đổi bên khi sát trần), idle chatter + lời chào theo giờ, hover debounce 80ms.
- M6 VS Code integration: diagnostics → `problems.count` (debounce 1.5s, chỉ gửi khi đổi),
  tasks → `terminal.run`/`build.result`, git commit thật (watch `.git/logs/HEAD`, hash + số files),
  `editor.closed`, `linesAdded` thật theo contentChanges, `idle.tick`, `user.activity` (throttle 1/s),
  onboarding lần đầu (globalState + notification actions), status-bar icons mới 🪝🧗🍂💫.
- M3 Renderer: zod validate `metadata.json`, pre-decode frame cache (OffscreenCanvas/canvas per frame),
  `imageSmoothingEnabled=false` (giữ nét pixel), debug HUD (`?debug=1` hoặc `codePet.debugOverlay`:
  fps/state/physics/cursor/hitbox).
- Settings mới: `codePet.cursorHang.enabled`, `codePet.cursorHang.idleSeconds`,
  `codePet.reducedMotion` (accessibility — bỏ chạy/nhảy/đu), `codePet.debugOverlay`.
- `tools/gen-art.mjs` — tạo art bằng `qwen-image-3.0-pro` gọi thẳng qwen-cloud
  compatible-mode (format DashScope multimodal: `role:"user"` + content array; key đọc từ
  `opencode.jsonc`, không hardcode). OpenCode `generate_image` không gọi được model này
  vì nó chỉ đăng ký dạng chat model.
- Protocol: event `user.activity`, `command.settings` mở rộng (`cursorHang`/`reducedMotion`/`debug`);
  docs DESIGN/ANIMATION/PROTOCOL + BACKLOG cập nhật tương ứng. Bump version 0.2.0.

- M1 scaffold: pnpm monorepo (`apps/companion` Electron Forge+Vite, `apps/vscode-extension` esbuild,
  `packages/shared` protocol/types/config), WS server 127.0.0.1:49310 + token/port.json handshake,
  companion-manager (spawn/reconnect), status bar item + commands, 21 unit tests pass.
- M2/M4 nhân thực: overlay band transparent click-through (hover-interactive qua IPC),
  `character-engine.ts` (state machine + walk/run/jump physics + roam AI + MB layout theo DESIGN §3),
  sprite pipeline `sprites.ts` (metadata.json, fps, mirrorFrameMap), speech bubbles vi/en,
  plugin build→celebrate / problems→confused / commit→celebrate.
- AI art (qwen-image-3.0-pro): `concept-sheet.png`, `sprite-actions.png`, `sprite-idle-walk.png` (đã duyệt).
- `tools/smoke-client.mjs` — E2E test thủ công hello→events→pong.
- Bộ tài liệu thiết kế nền tảng (Phase 0):
  `ARCHITECTURE.md`, `DECISIONS.md` (ADR-0001→0008), `PROTOCOL.md`,
  `DESIGN.md`, `ANIMATION.md`, `PLAN.md` (M1–M8), `SETUP.md`, `TASKS/BACKLOG.md`.

### Fixed
- 👻 **Companion mồ côi**: tắt VS Code rồi mà pet vẫn đứng trên màn hình — companion spawn
  `detached` (sống qua reload window), đường báo tử duy nhất là frame `companion.quit` lúc
  extension dispose; VS Code bị kill đột ngột thì frame rớt ⇒ process sống mãi. Thêm **orphan
  guard** phía companion: bản packaged mà 120s liên tục không có client xác thực nào
  (`ws-server.lastAuthedAt()`, mốc không reset khi client rời đi) ⇒ tự `app.quit()`.
  `CODEPET_STANDALONE=1` tắt guard (demo không cần VS Code). +1 test regression.
- 🧠 AI brain: `command.settings` bán phần (bounds watcher chỉ gửi `vscodeBounds`) không còn
  làm tắt AI brain — `configure(undefined)` = giữ nguyên, `null`/`enabled:false` mới là tắt.
- 🧠 LLM transport mặc định chuyển từ Electron `fetch` sang **`node:https`**: fetch trong
  Electron main (Chromium network service) có request treo vô hạn và AbortController không
  huỷ được (log thật: vòng 1 POST im lặng >235s dù timeout 60s).
- 🧠 `nodePost` có **2 lớp timeout**: socket idle timeout + **hard deadline tuyệt đối**
  (`setTimeout` độc lập). Probe companion packaged 2026-12-24: gateway gửi header sớm rồi
  ngâm body, nhỏ giọt byte giữ socket "active" → vòng 2 POST treo >185s dù timeout 60s vì
  lớp idle không bao giờ nổ; hard deadline cắt đúng hạn. Mọi nhánh đều qua một cổng settle
  duy nhất → promise không còn đường treo. +2 test node:http thật (server nhỏ giọt, server
  im lặng không header) — test nhỏ giọt FAIL với code cũ, PASS với code mới.
- 💪 Health coach: cờ `speaking` (chống nói chồng) từng kẹt vĩnh viễn nếu LLM treo → coach
  chết hẳn, không nhắc thêm câu nào. Nay lời gọi LLM bọc deadline 25s (`llmDeadlineMs`) →
  luôn settle, luôn rơi được về pool tĩnh. +1 test regression.
- 💪 Sửa thoại pool: "đứng dậyStretch tí nha" → "đứng dậy giãn gân tí nha".
- 🧠 Tool loop: `MAX_TOOL_ROUNDS` 3→5; chạm trần thì thực thi nốt lô tool cuối rồi ép model
  trả lời bằng chữ (không còn lỗi "model returned empty content"); tool calls trong một vòng
  chạy **song song** (`Promise.all`) — câu hỏi nhiều repo nhanh hơn hàng chục lần; log tiến
  trình từng vòng (`[ai-llm]`) đẩy về Output channel qua `companion.log`.
- 🔌 MCP read-only gate: server thật (tempo/bitbucket) không gắn `annotations.readOnlyHint`
  → gate 3 tầng: hint (nếu có) → heuristic tên tool (bắt đầu bằng động từ đọc = mở; chứa
  động từ ghi nguyên từ = chặn) → override `denyTools`/`allowTools` per-server. Kết quả thật:
  tempo 7/9, bitbucket 28/39 tool mở, mọi tool ghi vẫn chặn.
- 🔌 Bitbucket TLS: `BITBUCKET_INSECURE_SSL=true` (axios httpsAgent của server chặn
  `NODE_TLS_REJECT_UNAUTHORIZED`) + `codePet.ai.userHint` cho đại từ "tôi/mình"
  (`get_current_user` 404 trên Bitbucket Server bản nội bộ → denyTools).
