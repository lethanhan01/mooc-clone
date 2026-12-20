/**
 * @file NotificationUI.tsx
 * @description Component hiển thị một thẻ thông báo (toast) chuẩn hóa về màu sắc theo tông (`Tone`)
 * và ngữ nghĩa hỗ trợ truy cập (`ARIA role`).
 *
 * Bố cục CSS Grid 3 cột (`auto | minmax(0, 1fr) | auto`):
 * - Cột 1: biểu tượng (`icon`, tùy chọn).
 * - Cột 2: nội dung thông điệp (`message`) và nút hành động phụ (`action`, xếp ở hàng dưới đúng cột 2).
 * - Cột 3: nút đóng (`onClose`, tùy chọn).
 */
import type { AriaRole, ReactNode } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/utils/cn'
import type { Tone } from '@/utils/tone-styles'

/**
 * Bảng ánh xạ từ `tone` sang bộ class Tailwind (màu viền, màu nền, màu chữ) của thẻ thông báo.
 * Lưu ý: `danger` và `error` dùng chung bộ màu đỏ nguy hiểm; nếu `tone` lạ sẽ fallback về `success`.
 */
const TOAST_TONE_CLASS: Record<string, string> = {
  success: 'border-status-success-border bg-status-success-surface text-status-success-fg',
  danger: 'border-status-danger-border bg-status-danger-surface text-status-danger-fg',
  error: 'border-status-danger-border bg-status-danger-surface text-status-danger-fg',
  warning: 'border-status-warning-border bg-status-warning-surface text-status-warning-fg',
  info: 'border-status-info-border bg-status-info-surface text-status-info-fg',
  accent: 'border-line-accent-subtle bg-surface-card text-fg-primary',
  neutral: 'border-line-subtle bg-surface-elevated text-fg-primary',
}

/**
 * Hiển thị một thẻ thông báo toast có hỗ trợ icon, action phụ và nút đóng.
 *
 * Quy tắc `role` ARIA tự động (khi caller không truyền `role`):
 * - `'danger'` hoặc `'warning'` -> `role="alert"` (ưu tiên đọc ngay).
 * - Các tông còn lại -> `role="status"` (thông báo lịch sự).
 *
 * @param props.tone Tông màu/ngữ nghĩa thông báo (`success`, `danger`, `warning`, `info`, `accent`, `neutral`).
 * @param props.message Nội dung thông báo (chuỗi hoặc JSX).
 * @param props.icon Icon đặt ở cột đầu tiên bên trái (tùy chọn).
 * @param props.action Phần tử hành động phụ đặt dưới `message` ở cột giữa (tùy chọn).
 * @param props.onClose Callback khi người dùng bấm nút đóng (nếu không truyền sẽ ẩn nút X).
 * @param props.role Vai trò ARIA ghi đè mặc định nếu cần.
 * @returns JSX thẻ `<div>` thông báo có `data-tone` để phục vụ CSS/test selector.
 */
export function NotificationToast({ tone, message, icon, action, onClose, role }: Readonly<{
  tone: Tone; message: ReactNode; icon?: ReactNode; action?: ReactNode; onClose?: () => void; role?: AriaRole
}>) {
  return (
    /* isolate tạo stacking context riêng để tránh bị bóng/overlay khác đè mất nội dung toast */
    <div
      className={cn('rogym-notification-toast grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2.5 rounded-lg border p-3 sm:px-4 text-sm font-semibold opacity-100 shadow-card isolate', TOAST_TONE_CLASS[tone] ?? TOAST_TONE_CLASS.success)}
      data-tone={tone}
      role={role ?? (tone === 'danger' || tone === 'warning' ? 'alert' : 'status')}
    >
      {/* Cột 1: icon minh họa trạng thái (tùy chọn) */}
      {icon && <span className="rogym-notification-toast__icon inline-flex shrink-0 items-center justify-center">{icon}</span>}
      {/* Cột 2: nội dung chính, min-w-0 + break-words chống tràn ngang khi chuỗi dài không có dấu cách */}
      <div className="rogym-notification-toast__message min-w-0 break-words">{message}</div>
      {/* Action phụ được ghim vào cột 2 ([grid-column:2]) để thẳng hàng với nội dung thông điệp */}
      {action && <div className="rogym-notification-toast__action [grid-column:2]">{action}</div>}
      {/* Cột 3: nút đóng toast (chỉ render khi caller truyền callback onClose) */}
      {onClose && (
        <button type="button" className="rogym-notification-toast__close inline-flex w-7 h-7 -mt-1.5 -mr-1.5 shrink-0 items-center justify-center rounded-full border-0 bg-transparent text-current cursor-pointer opacity-70 hover:opacity-100 hover:bg-surface-card-hover transition-opacity" onClick={onClose} aria-label="Close notification">
          <X size={14} />
        </button>
      )}
    </div>
  )
}
