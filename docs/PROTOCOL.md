# CodePet — Event Protocol (Extension ↔ Companion)

WebSocket trên `ws://127.0.0.1:{port}`. Mọi message là JSON UTF-8, single-frame.
Type định nghĩa tại `packages/shared/event-protocol`.

## 1. Envelope

```ts
interface Msg<T extends EventType = EventType> {
  v: 1;                 // protocol version
  id: string;           // uuid, để ack/reply
  ts: number;           // epoch ms
  from: "extension" | "companion";
  type: T;
  payload: PayloadMap[T];
}
```

## 2. Lifecycle messages

### `hello` (bắt buộc, đầu tiên từ extension)
```json
{ "v":1, "id":"…", "ts":… , "from":"extension", "type":"hello",
  "payload": { "token": "…", "extVersion": "0.1.0", "vscodeVersion": "1.96", "platform": "darwin" } }
```
Companion trả `hello.ack` hoặc đóng kết nối nếu token sai.

### Heartbeat
`ping` / `pong` mỗi **5s** từ cả hai phía. Im lặng **15s** ⇒ coi như đứt.

### Lifecycle khác
| type | dir | payload | ý nghĩa |
|---|---|---|---|
| `companion.spawn` | ext→cmp | `{ mode: "dev"\|"app" }` | ext yêu cầu OS spawn (thực tế ext tự spawn process) |
| `companion.quit` | ext→cmp | `{ reason }` | graceful shutdown |
| `status` | cmp→ext | `{ state, overlayVisible, port }` | companion báo trạng thái định kỳ + khi connect |

## 3. Editor / workspace events (ext → cmp)

| type | payload | Trigger | Sakura phản ứng |
|---|---|---|---|
| `editor.saved` | `{ name, lang, linesAdded? }` | onDidSaveTextDocument | `work` → bubble "Đã lưu {name}" |
| `editor.active` | `{ name, lang }` | onDidChangeActiveTextEditor | quay đầu nhìn, đổi mood theo lang |
| `editor.closed` | `{ name }` | tab đóng | `idle` |
| `terminal.run` | `{ cmd }` | task started | `run` (chạy theo hướng đi cmd gợi ý) |
| `build.result` | `{ ok: bool, exitCode?, summary? }` | task ended / problems count | ok → `celebrate`; fail → `confused` + bubble lỗi |
| `problems.count` | `{ errors, warnings }` | onDidChangeDiagnostics (debounce 3s) | errors>0 → `worried` |
| `git.committed` | `{ hash?, files }` | (M6+, qua command wrap) | `celebrate` + nhảy |
| `debug.paused` | `{ reason }` | onDidStopDebugging | `sleep` rụt rè |
| `focus.changed` | `{ focused: bool }` | onDidChangeWindowState | mất focus lâu → `sleep`; về → `wake` |
| `idle.tick` | `{ seconds }` | extension-side timer >5p | `sleep` |
| `user.activity` | `{ kind: "scroll"\|"click"\|"typing"\|"focus" }` | scroll/click/gõ/focus (throttle 1/s) | đang đu con trỏ → buông `fall` → `land` → đi tiếp |

## 4. Control messages (ext → cmp)

| type | payload |
|---|---|
| `command.state` | `{ state: CharacterStateId, force?: true }` |
| `command.emote` | `{ emote: "wave"\|"shrug"\|"heart"\|"zzz" }` |
| `command.speech` | `{ text, ms? }` |
| `command.settings` | `{ speed?, size?, sound?, language?, name?, bottomOffset?, followFocus?, statusBarTopY?, vscodeBounds?, cursorHang?, reducedMotion?, debug?, ai?, health? }` → hot-apply, companion persist lại. `vscodeBounds` = rect DIP cửa sổ VS Code (`{x,y,width,height}`) — companion dời overlay sang display chứa rect đó (multi-monitor). `cursorHang = {enabled, idleSeconds}` điều khiển tính năng đu con trỏ; `reducedMotion` tắt chạy/nhảy/đu; `debug` bật HUD overlay; `ai: AiSettings` cấu hình AI brain (M9, xem §5b); `health: HealthSettings` cấu hình Health coach (M10, xem §5c). **Payload bán phần**: field vắng mặt = giữ nguyên giá trị cũ (bounds watcher chỉ gửi `vscodeBounds`) |
| `command.visibility` | `{ visible: bool }` |
| `command.mood` | `{ mood: "happy"\|"neutral"\|"sad"\|"focus" }` |
| `ai.ask` | `{ text }` — user hỏi Sakura trực tiếp (command `codePet.ai.ask`), companion trả lời qua speech bubble |

## 5. Interaction events (cmp → ext)

| type | payload | Extension làm gì |
|---|---|---|
| `interaction.clicked` | `{ where: "head"\|"body", pos }` | output channel log, optional command |
| `interaction.dragged` | `{ from, to }` | — |
| `interaction.stateChanged` | `{ from, to, reason }` | update status bar text |
| `companion.log` | `{ level, msg }` | ghi vào Output channel "CodePet" |
| `ai.status` | `{ state: "thinking"\|"idle"\|"error", note? }` | status bar 🧠 (thinking) / 🤕 (error), tooltip kèm note |

## 5b. AI brain (M9)

Companion chạy một "AI agent" best-effort trong Electron main:

- `command.settings.ai` (`AiSettings`): `{ enabled, baseURL, model, apiKey, digestSeconds, mcpServers }` — provider OpenAI-compatible do user inject. `apiKey` plaintext trong settings.json (quyết định M9), chỉ đi qua WS loopback + token.
- `mcpServers: McpServerCfg[]`: `{ name, command?, args?, env?, url?, denyTools?, allowTools? }` — stdio hoặc streamable-http. **Read-only vĩnh viễn** (quyết định user): gate 3 tầng — tool có `annotations.readOnlyHint=true` luôn mở, `=false` luôn chặn; không hint (thực tế tempo/bitbucket nội bộ) → heuristic tên: bắt đầu bằng động từ đọc (`get/list/search/preview/validate/check…`) = mở, chứa động từ ghi nguyên từ (`create/update/delete/merge/comment/transition…`) = chặn; override per-server bằng `denyTools`/`allowTools` (substring, deny thắng).
- Agent buffer các event (`editor.saved`, `git.committed`, `build.result`, `problems.count`, `terminal.run`, `debug.paused`) thành digest; mỗi `digestSeconds` (≥60) hoặc ngay khi có milestone (commit / build fail) → gọi LLM kèm tool MCP → câu trả lời đi vào speech bubble qua `command.speech` nội bộ (engine tự xếp queue, **không thay thế speech pool có sẵn**). LLM trả `SKIP` hoặc lỗi → im lặng, pool thoại cũ vẫn chạy.
- LLM POST mặc định qua **`node:https`** (không dùng Electron `fetch` — Chromium network service có request treo vô hạn, AbortController không huỷ được; đo bằng log thật 2026-12-24) với **2 lớp timeout**: socket idle + hard deadline tuyệt đối (gateway có thể gửi header sớm rồi ngâm body, nhỏ giọt byte khiến idle timeout không bao giờ nổ — probe thật: treo >185s dù timeout 60s). Tool loop ≤5 vòng, tool calls trong một vòng chạy song song, chạm trần → ép trả lời bằng chữ. Log tiến trình `[ai-llm]` từng vòng đẩy về Output channel qua `companion.log`.
- Trạng thái agent báo về extension bằng `ai.status` (bảng §5).

## 5c. Health coach (M10)

Companion chạy `HealthCoach` (main process) — nhắc nhở sức khỏe deterministic, **không** best-effort như digest AI:

- `command.settings.health` (`HealthSettings`): `{ enabled, waterMinutes (45), standMinutes (60), stretchMinutes (30), eyeMinutes (20) }` — phút giữa các lần nhắc; `0` = tắt loại đó.
- Hiện diện suy từ `user.activity` / `editor.saved` / `editor.active` / `terminal.run` (đang ngồi) và `idle.tick {seconds}` (suy ra mốc hoạt động thật = now − seconds). Rời bàn >5 phút → im lặng; vắng >15 phút → reset bộ đếm + mạch ngồi (quay lại không bị nhắc dồn).
- Tick 30s: tối đa 1 câu/lần, hai câu bất kỳ cách ≥4 phút, ưu tiên `stand` (ngồi liên tục quá `standMinutes`) > `water` > `stretch` > `eye`. Nhắc `stand` xong reset mạch ngồi. **Event thật tự đánh nhịp**: mỗi `onEvent` mà ≥30s chưa tick thì tick luôn (tick cơ hội) — `setInterval` (không `unref`) chỉ là lưới an toàn, vì timer unref trong Electron main bị nghi không nổ đúng nhịp.
- Mỗi tick CHƯA nhắc đều log lý do về Output channel qua `companion.log` (`health: chưa tới hạn (ngồi 12/60p; nước 33p, …)` / `rời bàn 420s → im lặng` / `đợi giãn cách chống dồn dập (còn 180s)` / `vắng 20p → reset bộ đếm`): 3 tick đầu sau mỗi lần đổi settings, rồi tối đa 1 lần/5 phút.
- Thoại: LLM sinh (mượn provider `codePet.ai.*` kể cả khi `ai.enabled=false`; prompt kèm giờ + số phút ngồi liên tục; timeout 20s, chốt chặn deadline 25s để cờ `speaking` không bao giờ kẹt) → lỗi/thiếu/SKIP thì fallback pool tĩnh 4 câu/loại xoay vòng. Câu nhắc đi qua `command.speech` như thoại AI (queue max 3).
- `configure(undefined)` = payload bán phần → giữ nguyên (semantics giống `ai`, regression M9).

## 6. Handshake & security

- **Port**: mặc định `49310` (`codepet` trên keypad 😄). Nếu bận → scan +49311..49319; extension đọc từ file `~/.codepet/port.json` (quyền 0600).
- **Token**: companion sinh random 32-byte khi start, ghi vào `port.json`. Extension đọc file → gửi trong `hello`. Chỉ nhận kết nối loopback.
- Không bind ngoài 127.0.0.1. Không TLS (loopback + token đủ cho v1).

## 7. Versioning

- `v` trong envelope. Companion nhận `v` khác ⇒ trả `error { code: "VERSION_MISMATCH" }` rồi vẫn xử lý graceful degrade (chỉ lifecycle).
- Thêm event type mới = **không** tăng `v`. Đổi semantics = tăng `v`.

## 8. TS sketch (`packages/shared/event-protocol`)

```ts
export type EventType =
  | "hello" | "hello.ack" | "ping" | "pong" | "status" | "error"
  | "companion.quit" | "command.state" | "command.emote" | "command.speech"
  | "command.settings" | "command.visibility" | "command.mood"
  | "editor.saved" | "editor.active" | "editor.closed" | "terminal.run"
  | "build.result" | "problems.count" | "git.committed" | "debug.paused"
  | "focus.changed" | "idle.tick" | "user.activity"
  | "interaction.clicked" | "interaction.dragged" | "interaction.stateChanged"
  | "companion.log" | "ai.ask" | "ai.status";

export interface PayloadMap { /* per-type interfaces, xem bảng trên */ }

export const msg = <T extends EventType>(type: T, payload: PayloadMap[T]) => …
```

## 9. Test plan

- Unit: validator envelope + từng payload (vitest).
- Contract test: script `packages/shared/event-protocol/__tests__/replay.ts` phát lại fixture JSON qua server mock.
- Golden trace cho scenarios: save-file, build-fail, click-head.
