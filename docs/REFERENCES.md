# CodePet — Design References

Thư mục [`/design-image`](../design-image) chứa các ảnh tham chiếu thiết kế nhân vật & sprite.

| File | Nội dung | Bài học cho CodePet |
|---|---|---|
| `uW_2Zo…jpeg` | Trang **Codex Pet Share** — pet "Arona" (bằng tóc xanh, sailor dress) với grid animations: `Idle · Run right · Run left · Waving · Jumping · Failed · Waiting · Running · Review`. Package cài đặt dạng unzip vào `$HOME/.codex/pets/<name>/`. | **Chuẩn đặt tên state tham chiếu.** Bộ animation của một desktop pet hoàn chỉnh gồm ~9 states. Format package "1 thư mục/pet + sheet" → ta áp dụng cho `assets/characters/<name>/` (đã khớp cấu trúc ANIMATION §1). |
| `Y0H-qT…jpeg` | Sprite sheet đầy đủ của chibi girl **tóc tím cam, hoodie trắng** — các row: idle (6f), run phải (8f), run trái (8f), wave (4f), walk (5f), sleep/failed (8f), walk trái (6f), run nhanh (6f), think/review (7f). | **Target art-quality & format sheet.** Cell ~96px, transparent bg, outline đậm, cùng 1 nhân vật nhiều hướng. Đây là mẫu để đánh giá art của Sakura (đạt/chưa đạt). |
| `gIp054…jpeg` | Bảng **QA walk-cycle mirror**: so sánh `old right` vs `old left` vs `mirror right (same order / reversed)` vs `best aligned mirror`, kèm metrics rough/max/avg diffs. | **Xác nhận chiến lược flipX** trong `metadata.json`: sheet chỉ vẽ 1 hướng, hướng kia mirror. Nhưng ảnh cũng chứng minh: mirror naive bị *lệch pha frame* (chân trái/phải đảo nhau) → movement engine phải chọn **frame offset khi flip** (xem ANIMATION §2.1 mới). |

## Ghi chú áp dụng

1. **State set v1** chốt theo tham chiếu Codex Pet Share + bảng DESIGN §2, ánh xạ:
   `idle ↔ Idle` · `walk ↔ Running` · `run ↔ Run right/left` · `jump ↔ Jumping` ·
   `celebrate ↔ Waving` · `confused ↔ Failed` · `sleep ↔ Waiting` · `work ↔ Review`.
2. **Hướng art**: ứng viên `Y0H-qT…` (hoodie trắng + tóc gradient) gần với mô tả Sakura nhất.
   ⚠️ Cần user xác nhận: giữ nguyên ảnh này làm sprite gốc, hay chỉ là moodboard để vẽ lại?
3. **Pipeline mirror**: khi flip, dùng bảng `mirrorFrameMap` per-state (ví dụ walk 8-frame:
   `[5,4,3,2,1,0,7,6]`) thay vì mirror cùng index — tránh loạn nhịp chân như hàng `mirror right same order` trong ảnh QA.
