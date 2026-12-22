# 🌸 CodePet — Sakura, Desktop Pet cho lập trình viên

**CodePet** là một nhân vật anime/chibi pixel tên **Sakura** sống ngay trong VS Code của bạn.
Sakura chạy nhảy trên status bar, phản ứng khi bạn lưu file, build lỗi, hay celebrate khi bạn commit — hoạt động trên cả **macOS** và **Windows 11**.

> Nguồn gốc thiết kế: chốt từ hội thoại ChatGPT "Tạo pixel desktop pet" (xem `docs/DECISIONS.md`).

## Kiến trúc tổng quan

Hai ứng dụng độc lập trong cùng một monorepo, giao tiếp qua **Local WebSocket**:

```
┌─────────────────────────────┐      WebSocket       ┌──────────────────────────────┐
│  ① VS Code Extension        │ ───── 127.0.0.1 ───▶ │ ② CodePet Companion          │
│  TypeScript · Extension API │                      │ Electron · Canvas 2D         │
│  • Status Bar icon          │                      │ • Transparent overlay window │
│  • Commands & Settings      │                      │ • Sprite animation engine    │
│  • Editor/Workspace events  │                      │ • Movement + interaction     │
│  • Companion lifecycle      │                      │ • Speech bubble              │
└─────────────────────────────┘                      └──────────────────────────────┘
```

## Stack công nghệ (đã chốt)

| Layer | Technology |
|---|---|
| Desktop runtime | Electron (không Rust/Tauri) |
| Ngôn ngữ | TypeScript-first |
| VS Code integration | VS Code Extension API |
| Character rendering | HTML + Canvas 2D |
| Animation | Sprite Sheet + State Machine |
| Communication | Local WebSocket |
| Build | Electron Forge + Vite |
| Package manager | pnpm |

## Tài liệu

| File | Nội dung |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Kiến trúc hệ thống, tiến trình, overlay, positioning |
| [`docs/PLAN.md`](docs/PLAN.md) | Plan chi tiết Milestone M1–M8, acceptance criteria |
| [`docs/DESIGN.md`](docs/DESIGN.md) | Thiết kế nhân vật Sakura, UX, states, tương tác |
| [`docs/ANIMATION.md`](docs/ANIMATION.md) | Sprite sheet spec, state machine, movement engine |
| [`docs/PROTOCOL.md`](docs/PROTOCOL.md) | Event protocol giữa Extension ↔ Companion |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Architecture Decision Records (ADR) |
| [`docs/REFERENCES.md`](docs/REFERENCES.md) | Ảnh tham chiếu thiết kế sprite (design-image/) |
| [`docs/SETUP.md`](docs/SETUP.md) | Chuẩn bị môi trường dev trên macOS / Windows |
| [`TASKS/BACKLOG.md`](TASKS/BACKLOG.md) | Backlog task theo milestone |

## Trạng thái dự án

- [x] Thiết kế & tài liệu (folder này)
- [ ] M1 — Scaffold monorepo, Extension + Companion chạy 2 process
- [ ] M2 — Transparent overlay
- [ ] M3 — Sprite renderer
- ... xem `docs/PLAN.md`

## Bắt đầu (sau khi scaffold)

```bash
pnpm install
pnpm dev          # chạy Extension (dev host) + Companion
```

Chi tiết môi trường: [`docs/SETUP.md`](docs/SETUP.md).
