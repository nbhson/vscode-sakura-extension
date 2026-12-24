# CodePet — Animation, Sprite & Movement Engine

## 1. Sprite sheet spec

**Vị trí:** `assets/characters/sakura/`

```
sakura/
├── metadata.json          # frame index, fps, anchors, hitboxes
├── sakura-walk.png        # 8 frames × 64px = 512×64
├── sakura-run.png         # 8 frames × 64px
├── sakura-idle.png        # 4 frames × 64px
├── sakura-jump.png        # 6 frames × 64px (crouch→air→land)
├── sakura-work.png        # 6 frames × 64px
├── sakura-sleep.png       # 4 frames × 64px
├── sakura-confused.png    # 6 frames × 64px
├── sakura-celebrate.png   # 8 frames × 64px
├── sakura-dragged.png     # 3 frames × 64px
├── sakura-petted.png      # 4 frames × 64px
└── faces/                 # mood layer (v1: gộp thẳng vào sheet, thư mục để dành v2)
```

**metadata.json** — nguồn sự thật duy nhất (loader ở `packages/animation-engine`):

```jsonc
{
  "name": "sakura",
  "cell": { "w": 64, "h": 64 },
  "anchor": { "x": 32, "y": 64 },          // gốc chân giữa
  "flipX": true,                           // sheet vẽ mặt phải, trái = mirror
  "states": {
    "idle":     { "sheet": "sakura-idle.png",     "fps": 6,  "loop": true,  "frames": 4 },
    "walk":     { "sheet": "sakura-walk.png",     "fps": 10, "loop": true,  "frames": 8 },
    "run":      { "sheet": "sakura-run.png",      "fps": 16, "loop": true,  "frames": 8 },
    "jump":     { "sheet": "sakura-jump.png",     "fps": 14, "loop": false, "frames": 6, "next": "idle" },
    "work":     { "sheet": "sakura-work.png",     "fps": 8,  "loop": true,  "frames": 6 },
    "sleep":    { "sheet": "sakura-sleep.png",    "fps": 3,  "loop": true,  "frames": 4 },
    "confused": { "sheet": "sakura-confused.png", "fps": 8,  "loop": true,  "frames": 6 },
    "celebrate":{ "sheet": "sakura-celebrate.png","fps": 14, "loop": false, "frames": 8, "next": "idle" },
    "dragged":  { "sheet": "sakura-dragged.png",  "fps": 6,  "loop": true,  "frames": 3 },
    "petted":   { "sheet": "sakura-petted.png",   "fps": 10, "loop": false, "frames": 4, "next": "idle" }
  },
  "hitboxes": {
    "head": { "x": 22, "y": 4,  "w": 20, "h": 18 },   // petted target
    "body": { "x": 16, "y": 22, "w": 32, "h": 40 }    // drag target
  }
}
```

Quy tắc art: palette ≤ 24 màu, outline 1px `#2B2530`, không dùng alpha < 1 trừ anti-alias trong suốt hẳn, export PNG-8 không nén lossy.

**Ảnh tham chiếu format & chất lượng:** xem [`REFERENCES.md`](REFERENCES.md) (sprite sheet mẫu ~96px cell, transparent, outline đậm).

### 1.1 Mirror & frame phase (bài học từ QA sheet)

`flipX: true` nhưng **không mirror cùng index** — với chu kỳ chân trái/phải, mirror naive làm đảo nhịp chân. Mỗi state đối xứng có `mirrorFrameMap` (hoán vị frame khi flip):

```jsonc
// walk 8-frame, frame 0 = chân phải bước tới
"walk": { …, "mirrorFrameMap": [5,4,3,2,1,0,7,6] }
```

Loader áp dụng map khi `facing === "left"`; states đối xứng sẵn (idle, sleep, work) dùng nguyên `mirrorFrameMap: identity`. Test: `sprite-preview.html` có toggle so mirror-vs-nguyên-bản (như ảnh QA `gIp054…`).

## 2. Character State Machine

Triển khai tại `packages/character-engine` — pure TS, không DOM/Electron (test được, chạy được ở Node).

```
                 ┌────────────────────────────┐
   any ──click-drag──▶ dragged ──release──▶ jump(soft-land) │
   any ──click-head──▶ petted ──end──▶ idle │
                 │                            │
  idle ◀──timeout── WORK/CONFUSED/CELEBRATE ◀──event──┐
   │  ▲                                                │
   │  └──────────── next: idle ◀── JUMP ◀─ build.ok / edge-turn
   ▼
 walk ◀──random-schedule──► run (terminal.run)
   │
   ▼ (idle>5min hoặc focus lost)
 sleep ──wake event──▶ idle
```

**API:**

```ts
class CharacterStateMachine {
  dispatch(event: CharEvent): void   // từ protocol payload hoặc scheduler nội bộ
  tick(dtMs: number): FrameRequest   // trả về { stateId, frame, facing, pos, bubble? }
  get state(): CharacterStateId
}
```

Bảng priority event (cao thắng thấp, có `interruptsCurrent`):

| Event | → state | Priority | Interrupts |
|---|---|---|---|
| `DRAG_START` | dragged | 100 | mọi state |
| `PETTED` | petted | 90 | trừ dragged |
| `BUILD_FAIL` / `ERRORS` | confused | 70 | idle/walk |
| `BUILD_OK` / `COMMIT` | celebrate | 70 | idle/walk |
| `SAVED` / `TYPING` | work | 50 | idle |
| `TERMINAL_RUN` | run | 50 | idle/walk |
| `CURSOR_IDLE` | chase→climb→hang | 40 | idle/walk/sleep |
| `USER_ACTIVITY` (khi đang đu) | fall→land | 80 | hang/climb/chase |
| `SLEEP_TIMER` | sleep | 10 | idle |
| (autonomous) | walk/idle | 1 | — |

## 3. Animation Engine (`packages/animation-engine`)

- `SpritePlayer(sheet, fps, loop)`: tích lũy thời gian thực, `frame = floor(t*fps) % n` — **không** dùng `setInterval`.
- Pre-decode: mỗi sheet → `OffscreenCanvas` cache 1 lần lúc boot.
- `imageSmoothingEnabled = false` (pixel-perfect nearest neighbor).
- Particles: petal system cho `celebrate` (max 24 hạt, pooling, đời 1.2s).

## 4. Movement Engine (`packages/movement-engine`)

Pure logic, deterministic khi cho `dt` cố định → unit test snapshot được.

```ts
interface Body { x: number; y: number; vx: number; vy: number; onGround: boolean }

const G = 1600;            // px/s² gravity (nhảy cảm giác "pixel game" ngắn gọn)
const JUMP_V = -420;       // px/s
const BAND_H = 200;        // chiều cao overlay band
```

- **Walk/Run:** `vx = ±speedSetting`, đổi hướng khi `x ± halfW` chạm biên workArea → trigger turn (2-frame pause + flip).
- **Jump:** arc parabol `vy += G*dt`; land khi `y >= floorY`; state `jump` frame chọn theo phase (crouch/air/fall).
- **Drag:** `onGround=false`, vx=vy=0 neo vào cursor; release → gia tốc rơi + squash frame khi chạm đất.
- **Bám sàn:** `floorY = BAND_H - footerOffset` với `footerOffset` setting (MVP chỉnh tay ±4px cho khớp status bar từng máy).
- Không collision với cửa sổ khác ở MVP (chỉ floor + 2 biên).

## 5. Interaction Engine (renderer)

- Hit-test từ `metadata.hitboxes` nhân scale + facing.
- Hover trong hitbox → main process `setIgnoreMouseEvents(false)`; rời ra → back to `{ ignore: true, forward: true }` (debounce 80ms để không nháy).
- Click: `petted` + emit `interaction.clicked{where}`.
- Drag: pointer capture, emit `dragged{from,to}` khi release > 8px.

## 6. Render loop (renderer)

```
rAF:
  dt = clamp(now - last, 0, 50ms)
  smq = stateMachine.tick(dt)
  body = movement.step(smq, dt)
  canvas.clear()
  drawSprite(frame, body, facing)
  drawParticles(dt)
  drawBubble()
  reportHoverRectToMainIfChanged()
```

Budget/frame: < 8ms @60fps trên máy 2018. Debug HUD (fps, state, body) bật bằng `?debug=1`.

## 7. Công cụ sản xuất sprite

- Vẽ: Aseprite (hoặc LibreSprite miễn phí) — file nguồn `.ase` commit vào `assets/src/`.
- Export: script `tools/sprite-export.mjs` ghép sheet từ tag → PNG + regenerate `metadata.json`.
- QA: `tools/sprite-preview.html` xem từng state + fps slider (mở bằng trình duyệt, không cần Electron).
