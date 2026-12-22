# Architecture Decision Records (ADR)

Lịch sử các quyết định thiết kế của CodePet. Format: **Bối cảnh → Quyết định → Hệ quả**.

---

## ADR-0001 — Không dùng webview-only VS Code Extension

- **Ngày:** 2026-12-22 · **Trạng thái:** ✅ Accepted
- **Bối cảnh:** Mục tiêu ban đầu là extension VS Code cho phép nhân vật pixel di chuyển tự do. Nhưng webview extension chỉ hiển thị trong một editor/tab/sidebar cụ thể — khi người dùng đổi tab, đóng panel, nhân vật biến mất.
- **Quyết định:** Extension **không** chịu trách nhiệm render nhân vật. Chỉ giữ vai trò điều khiển + bắt sự kiện.
- **Hệ quả:** Cần một runtime hiển thị riêng bên ngoài VS Code → dẫn tới ADR-0002.

## ADR-0002 — Hybrid Architecture: Extension + Desktop Companion

- **Ngày:** 2026-12-22 · **Trạng thái:** ✅ Accepted
- **Bối cảnh:** Muốn Sakura di chuyển liên tục bất kể mở file/panel nào, đồng thời vẫn phản ứng theo VS Code events.
- **Quyết định:** Chia 2 app trong 1 monorepo:
  1. **VS Code Extension** — status bar icon, commands, settings, editor/workspace events, lifecycle manager.
  2. **Electron Companion** — transparent overlay render nhân vật.
  Giao tiếp qua **local WebSocket** (127.0.0.1).
- **Hệ quả:**
  - Extension không gánh FPS/animation → nhẹ, không giật editor.
  - Character engine dev được độc lập, không cần mở VS Code.
  - Phải giải bài toán 2 process + định vị overlay theo VS Code window.

## ADR-0003 — Electron thay vì Tauri

- **Ngày:** 2026-12-22 · **Trạng thái:** ✅ Accepted
- **Bối cảnh:** Từng cân nhắc Tauri cho Milestone 1. Người dùng phản đối Rust: "VS Code chạy được cả 2 OS mà không cần Rust". Ưu tiên TypeScript-first, 1 codebase cho macOS + Windows 11.
- **Quyết định:** Dùng **Electron**. Toàn bộ logic là TypeScript; nếu cần native integration, viết adapter nhỏ theo OS, không xây lại app bằng ngôn ngữ khác.
- **Hệ quả:**
  - + Overlay trong suốt / always-on-top / click-through hỗ trợ tốt cả 2 OS.
  - + Một ngôn ngữ, một toolchain.
  - − Bundle nặng hơn Tauri (~80–100MB). Chấp nhận được cho MVP.
  - − Giới hạn click-through khi app Windows chạy quyền Administrator (ghi nhận, xử lý sau).

## ADR-0004 — Canvas 2D + Sprite Sheet thay vì 3D/DOM

- **Ngày:** 2026-12-22 · **Trạng thái:** ✅ Accepted
- **Bối cảnh:** Nhân vật là chibi pixel 2D, animation frame-based.
- **Quyết định:** Render bằng HTML + Canvas 2D, sprite sheet tĩnh, animation điều khiển bằng state machine, di chuyển bằng movement engine (không dùng CSS transition cho vị trí).
- **Hệ quả:** Kiểm soát chính xác FPS, hit-box tương tác, và physics (đi/chạy/nảy). Đơn giản, không dependency nặng.

## ADR-0005 — MVP giả định VS Code maximized

- **Ngày:** 2026-12-22 · **Trạng thái:** ✅ Accepted
- **Bối cảnh:** Phần khó nhất: Electron overlay không tự biết chính xác vị trí status bar của một cửa sổ VS Code khác.
- **Quyết định:** Chia 2 giai đoạn:
  - **MVP (M2–M5):** overlay bám cạnh dưới vùng làm việc, giả định VS Code maximized trên màn hình chính; chân Sakura chạm đúng line status bar.
  - **Advanced (M7):** window tracking — theo dõi vị trí/size cửa sổ VS Code, hỗ trợ multi-monitor & cửa sổ không maximized, cần platform adapter.
- **Hệ quả:** Chứng minh được giá trị sớm, hoãn phần rủi ro nhất xuống cuối.

## ADR-0006 — Không bắt đầu bằng VS Code integration

- **Ngày:** 2026-12-22 · **Trạng thái:** ✅ Accepted
- **Bối cảnh:** Temptation là wire events (file save, build…) trước.
- **Quyết định:** Roadmap ưu tiên chứng minh Electron render được nhân vật full-body đúng vị trí, click-through, không cản thao tác trên VS Code **trước khi** tích hợp events.
- **Hệ quả:** M2/M3/M4 độc lập với VS Code; M6 mới ghép nối.

## ADR-0007 — pnpm workspace monorepo

- **Ngày:** 2026-12-22 · **Trạng thái:** ✅ Accepted
- **Bối cảnh:** Cần dùng chung types/protocol/engines giữa Extension và Companion.
- **Quyết định:** `pnpm-workspace.yaml` với `apps/` và `packages/` (xem cấu trúc trong `ARCHITECTURE.md §4`).
- **Hệ quả:** Shared `event-protocol` import trực tiếp bằng TS path; build từng app bằng Vite/Electron Forge riêng.

---

## ADR-0008 — pnpm ≥12: `nodeLinker: hoisted` + allowlist build scripts

- **Ngày:** 2026-12-22 · **Trạng thái:** ✅ Accepted (rút từ M1)
- **Bối cảnh:** Electron Forge fail với default isolated linker ("node-linker must be hoisted"); pnpm 12 chặn postinstall (electron binary, esbuild) và move settings từ `package.json#pnpm`/`.npmrc` sang `pnpm-workspace.yaml`.
- **Quyết định:** Cấu hình trong `pnpm-workspace.yaml`: `nodeLinker: hoisted`, `blockExoticSubdeps: false` + override `@electron/node-gyp` (git dep của electron deps), `allowBuilds` cho `electron|esbuild|electron-winstaller`. Không dùng `.npmrc` cho build settings.
- **Hệ quả:** `node_modules` phẳng (Forge vui), install lại nhanh nhờ store. Cần Windows: squirrel maker đã có trong config nhưng chưa test (M8).

---

## Đã loại bỏ (để tránh debates lại)

| Phương án | Lý do loại |
|---|---|
| Tauri + Rust | Trái yêu cầu TypeScript-first (ADR-0003) |
| Webview panel full-screen | Mất nhân vật khi đổi tab (ADR-0001) |
| Render trong status bar bằng text/icon | API không cho phép animation full-body |
| VS Code Decoration API | Chỉ gắn với line text trong editor, không chạy nhảy được |
