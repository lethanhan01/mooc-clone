/**
 * @file ConfirmDialog.tsx
 * @description Hộp thoại xác nhận dạng modal (xóa, cảnh báo, xác nhận thao tác) dùng chung cho toàn ứng dụng.
 *
 * Thư viện nền:
 * - Cài đặt thuần bằng React (`useEffect`) + Tailwind CSS (không dùng Radix Dialog).
 * - Tái sử dụng `./Button` và icon `AlertTriangle`, `Info`, `X` từ `lucide-react`.
 *
 * Design tokens sử dụng chung:
 * - Tầng nổi: `z-modal`, `bg-surface-card`, `border-line-subtle`, `shadow-xl`.
 * - Chữ: `text-fg-primary`, `text-fg-secondary`, `text-fg-muted`, `hover:bg-surface-card-hover`.
 * - Biến thể trạng thái: `status-danger-*`, `status-warning-*`, `action-accent-soft`, `action-accent`.
 */

import { useEffect, type ReactNode } from 'react'
import { AlertTriangle, Info, X } from 'lucide-react'
import { Button } from './Button'

/**
 * Props đầu vào cho component `ConfirmDialog`.
 *
 * @property open - Cờ điều khiển mở (`true`) hay đóng (`false`) hộp thoại.
 * @property onClose - Callback đóng hộp thoại (được gọi khi bấm `Hủy`, nút `X`, click nền mờ hoặc nhấn phím `Escape`).
 * @property onConfirm - Callback thực thi khi xác nhận; hỗ trợ cả hàm đồng bộ (`void`) lẫn bất đồng bộ (`Promise<void>`).
 * @property title - Tiêu đề ngắn gọn của hộp thoại (đồng thời gán vào `aria-label` của `role="dialog"`).
 * @property description - Nội dung mô tả chi tiết/hệ quả của thao tác.
 * @property confirmLabel - Nhãn nút xác nhận. Mặc định `'Xóa'` nếu `variant === 'danger'`, ngược lại `'Xác nhận'`.
 * @property cancelLabel - Nhãn nút hủy. Mặc định `'Hủy'`.
 * @property variant - Mức độ cảnh báo (`'primary' | 'warning' | 'danger'`). Mặc định `'primary'`.
 * @property loading - Khi `true`, khóa mọi đường đóng (backdrop, `Escape`, nút `X`, nút `Hủy`) và hiện spinner ở nút xác nhận. Mặc định `false`.
 * @property icon - Phần tử icon tùy chỉnh thay thế khung icon mặc định bên trái `description`.
 */
export interface ConfirmDialogProps {
  open: boolean; onClose: () => void; onConfirm: () => void | Promise<void>
  title: string; description: ReactNode; confirmLabel?: string; cancelLabel?: string
  variant?: 'danger' | 'primary' | 'warning'; loading?: boolean; icon?: ReactNode
}

/**
 * Hiển thị hộp thoại xác nhận với hỗ trợ đóng bằng phím `Escape` và click ra ngoài backdrop.
 *
 * @param props - Đối tượng `Readonly<ConfirmDialogProps>`.
 * @returns Lớp phủ modal ở tầng `z-modal`, hoặc `null` khi `open === false`.
 *
 * Lưu ý a11y & giới hạn hiện tại (cần nắm rõ khi bảo vệ đồ án):
 * - Đã có `role="dialog"`, `aria-modal="true"`, `aria-label={title}` và lắng nghe phím `Escape`.
 * - Đã dọn dẹp listener `keydown` trong hàm cleanup của `useEffect` để tránh rò rỉ bộ nhớ.
 * - Phiên bản tự viết gọn nhẹ này CHƯA có focus trap (giữ `Tab` bên trong dialog), auto-focus khi mở hay khóa cuộn nền (`overflow: hidden`).
 */
export function ConfirmDialog({ open, onClose, onConfirm, title, description, confirmLabel, cancelLabel = 'Hủy', variant = 'primary', loading = false, icon }: Readonly<ConfirmDialogProps>) {
  // Đăng ký phím tắt `Escape` trên `window` chỉ khi hộp thoại đang mở; bỏ qua nếu `loading` để tránh ngắt thao tác đang gửi.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !loading) onClose() }
    window.addEventListener('keydown', onKey)
    // Cleanup: gỡ listener khi đóng modal, đổi dependency hoặc unmount component.
    return () => window.removeEventListener('keydown', onKey)
  }, [open, loading, onClose])

  // Không mount lớp phủ vào DOM khi hộp thoại đang đóng.
  if (!open) return null
  // Suy diễn cờ biến thể để chọn bảng màu khung icon, loại icon và style nút xác nhận.
  const isDanger = variant === 'danger'
  const isWarning = variant === 'warning'
  const iconWrap = isDanger ? 'bg-status-danger-bg text-status-danger-fg' : isWarning ? 'bg-status-warning-bg text-status-warning-fg' : 'bg-action-accent-soft text-action-accent'

  return (
    // Lớp backdrop mờ phủ toàn màn hình: bấm ra ngoài nền sẽ đóng hộp thoại trừ khi đang `loading`.
    <div className="fixed inset-0 z-modal flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]" onClick={() => !loading && onClose()}>
      {/* Chặn nổi bọt `stopPropagation()` để thao tác click bên trong hộp thoại không kích hoạt `onClose` của backdrop. */}
      <div role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-md rounded-2xl border border-line-subtle bg-surface-card shadow-xl" onClick={(e) => e.stopPropagation()}>
        {/* Phần tiêu đề modal kèm nút đóng `X`; `data-no-sweep` tắt hiệu ứng ánh sáng quét của nút icon. */}
        <div className="flex items-center justify-between border-b border-line-subtle px-5 py-3.5">
          <h3 className="text-base font-bold text-fg-primary">{title}</h3>
          <button type="button" onClick={onClose} disabled={loading} aria-label="Đóng" data-no-sweep className="rounded-lg p-1 text-fg-muted hover:bg-surface-card-hover hover:text-fg-primary"><X size={18} /></button>
        </div>
        {/* Thân modal responsive: căn giữa xếp dọc trên mobile, xếp ngang căn trái từ `sm` trở lên. */}
        <div className="flex flex-col items-center gap-4 px-5 py-5 text-center sm:flex-row sm:items-start sm:text-left">
          {/* Nếu nơi gọi truyền `icon` riêng thì ưu tiên dùng; ngược lại dùng icon mặc định theo mức cảnh báo. */}
          {icon ?? <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${iconWrap}`}>{isDanger || isWarning ? <AlertTriangle size={24} /> : <Info size={24} />}</div>}
          <div className="text-sm leading-relaxed text-fg-secondary">{description}</div>
        </div>
        {/* Thanh nút hành động dưới cùng: nút hủy và nút xác nhận (ghi đè nền vàng cho biến thể `warning` vì `Button` không có variant `warning`). */}
        <div className="flex justify-end gap-2 border-t border-line-subtle px-5 py-3.5">
          <Button variant="outline" onClick={onClose} disabled={loading}>{cancelLabel}</Button>
          <Button variant={isDanger ? 'danger' : 'primary'} className={isWarning ? 'bg-status-warning-solid text-status-warning-on-solid hover:opacity-90 border-transparent' : undefined} loading={loading} onClick={onConfirm}>
            {confirmLabel ?? (isDanger ? 'Xóa' : 'Xác nhận')}
          </Button>
        </div>
      </div>
    </div>
  )
}
