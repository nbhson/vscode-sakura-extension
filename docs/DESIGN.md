# CodePet — Product & Character Design

## 1. Nhân vật: Sakura

**Concept:** cô gái chibi anime pixel, full-body, năng lượng "hoa anh đào" — dễ thương, tinh nghịch, đồng hành khi code.

| Thuộc tính | Spec |
|---|---|
| Phong cách | Pixel art chibi, tỷ lệ đầu : thân = 1 : 1 |
| Kích thước sprite cell | **64 × 64 px** (grid chuẩn), origin chân giữa |
| Scale hiển thị | sm ×1.25 · md ×1.5 · lg ×2.0 (nearest-neighbor, không anti-alias) |
| Tóc | Gradient **tím → cam** (theo sprite ref `Y0H-qT…`, pending xác nhận §1.1) |
| Trang phục | **Hoodie trắng** + quần tối, giày thể thao hồng — cùng hệ "coder girl" |
| Điểm nhấn | Antenna hair (ahoge) đổi theo mood; cánh hoa sakura rơi khi `celebrate` |
| Palette | Xem §5 — thống nhất với theme light VS Code |

### 1.1 Art direction — ĐÃ CHỐT (B+C)

- **Nhân vật gốc (original)** tên Sakura, **không** dùng lại art reference (tránh bản quyền):
  chibi 1:1, tóc gradient **sakura-pink → cream-white**, ahoge antenna, mắt tím-hồng,
  hoodie trắng thêu hoa anh đào + quần shorts navy + giày hồng.
- **Style** theo sát ảnh reference của user: outline plum đậm, cel-shading phẳng, palette ~24 màu, pixel-friendly.
- **Pipeline**: AI-generated sheets (`assets/characters/sakura/`) → user review → slice/chỉnh sửa tay
  → sprite production; engine dev song song trên placeholder (`M3-05`).
- ✅ **AI art đã generate xong (22/12, `box-api/qwen-image-3.0-pro`)** — `concept-sheet.png` (turnaround + 6 expressions + swatch palette), `sprite-actions.png` (grid 9 state kiểu Codex Pet Share), `sprite-idle-walk.png` (idle 6f + walk 8f). User đã duyệt concept. Bước kế: stage ảnh AI → sheet 64px-cell + `metadata.json` thật (ART-04). Lưu ý: API ảnh bị rate-limit (429) — sinh thêm ảnh lẻ phải dãn nhịp.
- ✅ **Placeholder đã xong (M3-05)**: `tools/gen-placeholder.mjs` sinh 10 sheets + `metadata.json` + `preview.html` — mở `assets/characters/sakura/preview.html` để xem. Engine render placeholder circle cho tới khi sheet thật được stage.
- Tham chiếu gốc: [`REFERENCES.md`](REFERENCES.md)

**Persona (voice & tone):**
- Ngắn, vui, không sáo rỗng. Ví dụ saved: `main.ts ✔` · build fail: `Ơ, lỗi gì kìa… 👀` · celebrate: `Yeay! Commit thôi 🌸`
- Ngôn ngữ theo setting `codePet.language` (auto → theo locale VS Code).

## 2. Character states

State machine chi tiết + frames: [`ANIMATION.md`](ANIMATION.md).

| State | Mô tả | Trigger chính |
|---|---|---|
| `idle` | Đứng thở, thi thoảng nghiêng đầu nhìn quanh | mặc định |
| `walk` | Đi bộ chậm trái↔phải, quay đầu đổi hướng ở mép | random timer, `focus.changed` |
| `run` | Chạy nhanh hơn, tóc bay | `terminal.run`, lệnh dài |
| `jump` | Nảy tại chỗ / nảy khi đổi hướng | `build.result.ok`, emote |
| `work` | Ngồi gõ bàn phím mini (pixel laptop) | `editor.saved`, typing activity |
| `sleep` | Cuộn tròn, zZZ bubble | idle >5p, window mất focus lâu |
| `confused` | Nghiêng đầu "?", đi vòng vòng nhỏ | `build.result.fail`, problems.errors>0 |
| `celebrate` | Nhảy + tung cánh hoa | `git.committed`, build pass |
| `dragged` | Treo lơ lửng, chân khuỳnh, mặt bất lực | user click-drag |
| `petted` | Má hồng, nhích người | user click vào đầu |
| `hang` | Đu vào con trỏ chuột, 2 tay bám, lắc lư nhẹ | con trỏ đứng yên ≥ `cursorHang.idleSeconds` |
| `climb` | Leo lên phía con trỏ (bám "không khí" kiểu anime) | trên đường tới `hang` |
| `fall` | Rơi tự do, tay chân quơ, tóc bay | chuột di chuyển/scroll/gõ khi đang đu; bị ném |
| `land` | Tiếp đất khuỵu gối, chóng mặt (squash) | chạm sàn sau `fall` → tự đi tiếp |

**Mood overlay** (không phải state, là bộ lọc biểu cảm): `happy | neutral | sad | focus` — đổi face layer trên cùng sprite.

## 3. Hành vi & nhịp sống (behavior loop)

```
tick mỗi frame:
  if userInteraction -> priority behavior (dragged/petted)
  elif pendingEvent  -> event behavior (confused/celebrate/work…) có timeout về idle
  else               -> autonomous schedule:
       weighted random: idle 40% · walk 35% · look-around 10% · jump 5% · sleep (đêm/idle lâu)
```

- **Không cản trởcoding:** mọi animation không steal focus; overlay click-through ngoài vùng nhân vật; không âm thanh mặc định.
- **Biên di chuyển:** chạy trong workArea, mép trái/phải → đổi hướng (không nhảy ra ngoài màn hình).
- **Tốc độ:** calm 24px/s · normal 48px/s · hyper 96px/s (setting `codePet.speed`).
- **Cursor-hang (đu con trỏ):** chuột đứng yên ≥ N giây trong VS Code → Sakura chạy tới (`chase`),
  leo lên (`climb`) rồi đu vào con trỏ (`hang`). Chuột di chuyển >4px, scroll, click, gõ phím
  (`user.activity`) → buông, `fall` → `land` → đi tiếp. Tắt bằng `codePet.cursorHang.enabled`;
  tự vô hiệu khi `codePet.reducedMotion` bật. Companion poll con trỏ 2Hz (10Hz khi đang đu).

## 4. UX trong VS Code

### 4.1 Status Bar item
```
🌸 Sakura   (bên phải, priority thấp — không đẩy info khác đi)
```
- **Click** → quick-pick menu: `Ẩn/Hiện · Ngủ dậy · Đổi tên · Mở bảng cảm xúc (emote) · Settings`
- Text phản ánh state: `🌸 Sakura` / `💤 Sakura` / `⚙️ Sakura đang code`

### 4.2 Commands
| Command | Mô tả |
|---|---|
| `CodePet: Toggle Sakura` | hiện/ẩn overlay |
| `CodePet: Put Sakura to Sleep / Wake Up` | |
| `CodePet: Rename…` | đổi tên, cập nhật bubble |
| `CodePet: Send Emote…` | wave/shrug/heart/zzz |
| `CodePet: Say Something…` | speech bubble tùy ý |
| `CodePet: Open Companion` | spawn/mở app companion |
| `CodePet: Show Logs` | Output channel |

### 4.3 Onboarding (lần activate đầu)
1. Toast: "Sakura đã tỉnh dậy 🌸" 
2. Sakura tự walk từ mép trái vào giữa + wave.
3. Bubble: "Click vào tớ nhé!" (dần tắt sau 3 lần interaction).

### 4.4 Speech bubble
- Bo góc pixel, đuôi chỉ vào đầu Sakura, max 2 dòng × 18 ký tự, tự tắt sau 2.5s, queue tối đa 2.

## 5. Visual tokens

```
--cp-purple-500: #7C4DB8  (accent chính — tóc)
--cp-orange-400: #F59E5B  (highlight tóc gradient)
--cp-pink-300:   #F7A8B8  (giày, má hồng, chi tiết)
--cp-white:      #F5F7FA  (hoodie)
--cp-ink-900:    #2B2530  (outline, chữ)
--cp-sky:        #BEE3F8  (mắt highlight)
shadow bubble: 0 2px 0 rgba(43,37,48,.25) — kiểu pixel drop-shadow
```

Contrast text trong bubble ≥ 4.5:1 trên cả light/dark (dùng `--cp-ink-900` trên nền bubble `#FDE2E9`, hoặc white-on-`#5B3585` dark variant).

## 6. Accessibility & etiquette

- `codePet.enabled=false` → không spawn, không background process.
- Reduced motion: follow OS `prefers-reduced-motion` → tắt jump/run, chỉ idle tĩnh.
- Không bao giờ che menu/dialog VS Code: overlay band cao ≤ 200px đáy màn hình.
- Mọi interaction có đường tắt command (không bắt buộc phải click nhân vật nhỏ).

## 7. Definition of Done (v1 sản phẩm)

- [ ] Sakura chạy nhảy mượt ≥ 55fps trên cả 2 OS, không giật VS Code
- [ ] Click-through tuyệt đối ngoại trừ vùng nhân vật
- [ ] Phản ứng đúng 6 events: save, active-editor, build ok/fail, focus, commit
- [ ] Cài đặt: companion dmg/nsis + extension vsix, ≤ 5 phút từ tải về đến thấy Sakura đi lại
- [ ] Uninstall sạch: không process mồ côi, không file rác

## 8. AI brain (M9) — thoại động + MCP read-only

**Nguyên tắc số 1: AI là lớp BỔ SUNG, không thay thế.** Speech pool có sẵn (§3) vẫn phản ứng
tức thì mọi event; AI brain chỉ nối thêm câu thoại sinh từ LLM vào speech queue (max 3) — trong
lúc chờ LLM/MCP pet không im lặng, và khi AI lỗi thì pet vẫn "sống" bình thường.

- **Provider inject**: user tự khai `codePet.ai.{baseURL, model, apiKey}` (OpenAI-compatible,
  phải hỗ trợ function calling). Không hardcode provider nào.
- **Nhịp gọi LLM** (tiết kiệm token): digest gộp hoạt động mỗi `digestSeconds` (≥60s, mặc định
  300s) + milestone tức thì (commit / build fail) với cooldown 45s giữa 2 lần auto. Không bao
  giờ gọi theo từng keystroke.
- **Giọng điệu**: system prompt theo đúng §1 — tiếng Việt, ≤2 câu ngắn, 1 emoji, KHÔNG bịa số
  liệu; không có gì đáng nói → trả `SKIP` và im lặng.
- **MCP read-only**: gate 3 tầng — `annotations.readOnlyHint=true` luôn mở / `=false` luôn chặn
  (chuẩn MCP); server không gắn hint (thực tế: tempo/bitbucket nội bộ) → heuristic tên tool
  (bắt đầu bằng động từ đọc = mở, chứa động từ ghi nguyên từ = chặn); override per-server
  `denyTools`/`allowTools`. Tên namespace `mcp__server__tool` để pet nêu được nguồn
  ("PR #42 trên Bitbucket"). **Read-only vĩnh viễn** (quyết định user 2026-12-24): không có
  write mode, không đề xuất ghi.
- **Trạng thái**: `ai.status` (thinking/idle/error) → status bar 🧠/🤕; user hỏi thẳng qua
  command `codePet.ai.ask`.

## 9. Health coach (M10) — nhắc nhở sức khỏe

Sakura để ý sức khỏe chủ nhân: **uống nước · đứng lên đi lại · vươn vai · nghỉ mắt 20-20-20**.
Khác digest AI (best-effort, im lặng khi lỗi), nhắc sức khỏe là **deterministic**: đến hạn là
có câu nói — LLM chỉ làm câu nhắc biến hoá đúng ngữ cảnh (giờ giấc, số phút ngồi liên tục),
LLM thiếu/lỗi thì fallback pool tĩnh tiếng Việt.

- **Settings** `codePet.health.*`: `enabled` (mặc định bật), `waterMinutes` 45, `standMinutes`
  60 (ngồi liên tục), `stretchMinutes` 30, `eyeMinutes` 20; `0` = tắt từng loại. Command
  `CodePet: Toggle Health Reminders`.
- **Hiện diện**: suy từ `user.activity`/`editor.*`/`terminal.run` + `idle.tick {seconds}`.
  Rời bàn >5 phút → im lặng (không nhắc người vắng mặt); vắng >15 phút → reset bộ đếm và
  mạch ngồi (coi như đã nghỉ ngơi, quay lại không bị "mắng" dồn dập).
- **Nhịp tick**: 30s — nhưng **event thật tự đánh nhịp** (`user.activity` ~1 lần/giây khi đang
  gõ ⇒ tick cơ hội mỗi ≥30s), `setInterval` chỉ là lưới an toàn lúc vắng event. Lý do: timer
  `unref()` trong Electron main bị nghi không nổ đúng nhịp (probe 300s không một tick); cả
  health coach lẫn digest của AI brain đều bỏ `unref` + có đường tick cơ hội theo event.
- **Chống dồn dập**: tối đa 1 câu/lần, hai câu nhắc bất kỳ cách ≥4 phút; ưu tiên
  đứng lên > nước > vươn vai > mắt; nhắc đứng xong reset mạch ngồi.
- **Quan sát được**: mỗi tick chưa nhắc đều log lý do về Output channel "CodePet"
  (`health: chưa tới hạn (ngồi 12/60p; nước 33p, vươn vai 8p, mắt tắt)`, `rời bàn 420s → im lặng`,
  `đợi giãn cách chống dồn dập…`) — 3 tick đầu sau mỗi lần đổi settings thì log ngay, sau đó
  tối đa 1 lần/5 phút cho đỡ ồn.
- **Etiquette (§6)**: câu nhắc đi qua speech queue (max 3) như mọi thoại khác — không dialog,
  không notification, không chặn thao tác; giọng quan tâm tinh nghịch, không dạy đời.
