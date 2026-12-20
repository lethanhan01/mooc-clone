/**
 * @file utils/room-status.ts
 * @description Các hàm thuần (pure functions) ánh xạ trạng thái phòng thi sang nhãn tiếng Việt, tone màu và định dạng thời lượng.
 *
 * Tác dụng:
 * - Chuẩn hóa hiển thị trạng thái giữa cả hai quy ước viết hoa (từ Server C11: `WAITING`, `RUNNING`, `ENDED`, `CANCELLED`)
 *   và viết thường legacy (`waiting`, `in_progress`, `finished`, `cancelled`).
 * - Tập trung logic định dạng đồng hồ đếm ngược `MM:SS` và nhãn `'Không giới hạn'` cho chế độ luyện tập (`PRACTICE`).
 */
import type { RoomStatus } from '@/types'

/**
 * Chuyển mã trạng thái phòng thi sang nhãn tiếng Việt thân thiện với người dùng.
 *
 * @param status - Trạng thái phòng thi (`WAITING`/`RUNNING`/`ENDED`/`CANCELLED` hoặc dạng chữ thường tương ứng).
 * @returns Nhãn hiển thị trên badge/bảng; trả về chính giá trị gốc (hoặc chuỗi rỗng) nếu gặp mã lạ.
 */
export function roomStatusLabel(status: RoomStatus): string {
  switch (status?.toLowerCase()) {
    case 'waiting': return 'Chờ mở'
    case 'running':
    case 'in_progress': return 'Đang thi'
    case 'ended':
    case 'finished': return 'Đã đóng'
    case 'cancelled': return 'Đã hủy'
    default: return status ?? ''
  }
}

/**
 * Ánh xạ trạng thái phòng thi sang tone màu ngữ nghĩa (khớp với `TONE_STYLES` trong `tone-styles.ts`).
 *
 * Quy ước màu:
 * - `waiting` -> `'warning'` (vàng: đang chờ mở phòng)
 * - `running` / `in_progress` -> `'accent'` (tím nổi bật: đang diễn ra)
 * - `cancelled` -> `'danger'` (đỏ: đã bị hủy)
 * - còn lại (`ended`/`finished`/khác) -> `'neutral'` (xám trung tính: đã kết thúc)
 *
 * @param status - Trạng thái phòng thi cần lấy màu.
 * @returns Tên tone hợp lệ dùng cho Badge/Status tag.
 */
export function roomStatusTone(status: RoomStatus): 'accent' | 'warning' | 'neutral' | 'danger' {
  switch (status?.toLowerCase()) {
    case 'waiting': return 'warning'
    case 'running':
    case 'in_progress': return 'accent'
    case 'cancelled': return 'danger'
    default: return 'neutral'
  }
}

/**
 * Định dạng số giây thành chuỗi đồng hồ `MM:SS` (ví dụ `90` -> `'01:30'`, `3600` -> `'60:00'`).
 *
 * Ghi chú:
 * - Luôn kẹp giá trị âm về `0` bằng `Math.max(0, seconds)` để đồng hồ không bao giờ hiển thị số âm.
 * - Dùng `padStart(2, '0')` để luôn giữ đủ 2 chữ số cho cả phút và giây.
 *
 * @param seconds - Tổng số giây cần định dạng.
 * @returns Chuỗi định dạng `MM:SS`.
 */
export function formatDuration(seconds: number): string {
  const safe = Math.max(0, seconds)
  const m = Math.floor(safe / 60)
  const s = Math.abs(safe % 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/**
 * Định dạng thời lượng phòng thi, tự nhận diện chế độ luyện tập tự do không giới hạn thời gian.
 *
 * @param seconds - Thời lượng phòng tính bằng giây.
 * @param mode - Chế độ phòng (`'EXAM'` hoặc `'PRACTICE'`); có thể null/undefined.
 * @returns `'Không giới hạn'` nếu là phòng `PRACTICE` hoặc `seconds <= 0`, ngược lại trả về chuỗi `MM:SS`.
 */
export function formatRoomDuration(seconds: number, mode?: string | null): string {
  if (mode?.toUpperCase() === 'PRACTICE' || seconds <= 0) return 'Không giới hạn'
  return formatDuration(seconds)
}
