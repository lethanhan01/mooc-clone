/**
 * @file utils/tone-styles.ts
 * @description Định nghĩa hệ kiểu ngữ nghĩa màu sắc (`Tone`), mức độ nhấn mạnh (`Emphasis`), kích thước (`Size`)
 * và bảng ánh xạ sang class Tailwind CSS tham chiếu trực tiếp biến design token trong `styles/tokens.css`.
 *
 * Lợi ích:
 * - Mọi UI component (`Badge`, `Button`, `Alert`, `NotificationToast`...) dùng chung một nguồn chân lý duy nhất.
 * - Nhờ dùng class trỏ vào biến CSS (`bg-status-success-bg`, `text-status-danger-fg`...), màu sắc tự động thích nghi
 *   giữa giao diện tối (`dark`) và sáng (`light`) mà không cần viết điều kiện `dark:` rải rác.
 */

/** Tập 6 tone màu ngữ nghĩa chuẩn của hệ thống thiết kế. */
export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'accent'

/**
 * Mức độ nổi bật thị giác của thành phần UI:
 * - `solid`: Nền đậm nguyên khối, độ tương phản cao nhất (dùng cho nút chính hoặc nhãn quan trọng).
 * - `subtle`: Nền nhạt kèm viền nhẹ và chữ cùng tone (mặc định cho badge/alert).
 * - `outline`: Nền trong suốt, chỉ có viền và chữ mang màu tone.
 */
export type Emphasis = 'solid' | 'subtle' | 'outline'

/** Thang kích thước chuẩn dùng chung cho component (nút, badge, avatar, input...). */
export type Size = 'xs' | 'sm' | 'md' | 'lg' | 'xl'

/**
 * Ma trận ánh xạ 2 chiều `[Tone][Emphasis]` sang bộ class Tailwind (nền, màu chữ, màu viền).
 * Các class như `status-success-*`, `surface-card`, `action-accent` được đăng ký tại `@theme inline` trong `tokens.css`.
 */
export const TONE_STYLES: Record<Tone, Record<Emphasis, string>> = {
  /** Thành công / hoàn tất / đáp án đúng (xanh lục) */
  success: {
    solid: 'bg-status-success-solid text-status-success-on-solid border-transparent',
    subtle: 'bg-status-success-bg text-status-success-fg border-status-success-border',
    outline: 'bg-transparent text-status-success-fg border-status-success-border',
  },
  /** Cảnh báo / chờ xử lý / phòng chờ mở (vàng cam) */
  warning: {
    solid: 'bg-status-warning-solid text-status-warning-on-solid border-transparent',
    subtle: 'bg-status-warning-bg text-status-warning-fg border-status-warning-border',
    outline: 'bg-transparent text-status-warning-fg border-status-warning-border',
  },
  /** Lỗi / hủy / nguy hiểm / đáp án sai (đỏ) */
  danger: {
    solid: 'bg-status-danger-solid text-status-danger-on-solid border-transparent',
    subtle: 'bg-status-danger-bg text-status-danger-fg border-status-danger-border',
    outline: 'bg-transparent text-status-danger-fg border-status-danger-border',
  },
  /** Thông tin hỗ trợ / gợi ý (xanh dương) */
  info: {
    solid: 'bg-status-info-solid text-status-info-on-solid border-transparent',
    subtle: 'bg-status-info-bg text-status-info-fg border-status-info-border',
    outline: 'bg-transparent text-status-info-fg border-status-info-border',
  },
  /** Trung tính / mặc định / trạng thái đã kết thúc (xám) */
  neutral: {
    solid: 'bg-surface-elevated text-fg-primary border-transparent',
    subtle: 'bg-surface-card text-fg-secondary border-line-subtle',
    outline: 'bg-transparent text-fg-muted border-line-subtle',
  },
  /** Điểm nhấn thương hiệu / phòng đang diễn ra / hành động nổi bật (tím indigo/violet) */
  accent: {
    solid: 'bg-action-accent text-fg-on-solid border-transparent',
    subtle: 'bg-status-accent-bg text-status-accent-fg border-status-accent-border',
    outline: 'bg-transparent text-status-accent-fg border-status-accent-border',
  },
}

/**
 * Tra cứu chuỗi class Tailwind tương ứng với cặp `(tone, emphasis)`.
 *
 * @param tone - Tone màu ngữ nghĩa (mặc định `'neutral'`).
 * @param emphasis - Mức độ nhấn mạnh (mặc định `'subtle'`).
 * @returns Chuỗi class CSS ghép sẵn (background, text color, border color).
 */
export function toneClasses(tone: Tone = 'neutral', emphasis: Emphasis = 'subtle'): string {
  return TONE_STYLES[tone][emphasis]
}
