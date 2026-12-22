# Changelog

Tất cả thay đổi đáng chú ý của CodePet. Format theo [Keep a Changelog](https://keepachangelog.com/), version theo [SemVer](https://semver.org/).

## [Unreleased]

### Added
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
