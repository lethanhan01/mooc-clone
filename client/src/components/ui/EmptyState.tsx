/**
 * @file EmptyState.tsx
 * @description Primitive hiển thị trạng thái rỗng (chưa có dữ liệu, không tìm thấy kết quả) kèm icon, mô tả và nút hành động tùy chọn.
 *
 * Thư viện nền:
 * - React (`forwardRef`) + Tailwind CSS thuần (không dùng Radix UI hay CVA).
 * - Icon mặc định `Inbox` từ `lucide-react`, nút mặc định tái sử dụng `./Button`, ghép class qua `cn()`.
 *
 * Design tokens sử dụng chung:
 * - Bề mặt & viền nét đứt: `bg-surface-sunken`, `border-line-subtle`.
 * - Chữ & icon: `text-fg-primary`, `text-fg-dim`.
 */

import { forwardRef, type HTMLAttributes, type ReactNode } from 'react'
import { Inbox } from 'lucide-react'
import { cn } from '@/utils/cn'
import { Button } from './Button'

/**
 * Bảng cấu hình tỉ lệ kích thước cho 3 mức `sm`, `md` (mặc định), `lg`:
 * - `box`: padding và khoảng cách dọc (`gap`) của khung chứa.
 * - `icon`: kích thước khung bọc icon và độ bo góc.
 * - `iconPx`: kích thước pixel truyền cho icon mặc định `<Inbox />`.
 * - `title` / `desc`: cỡ chữ và độ đậm cho tiêu đề và mô tả.
 */
const SIZES = {
  sm: { box: 'py-6 px-4 gap-1.5', icon: 'h-8 w-8 rounded-lg', iconPx: 16, title: 'text-xs font-semibold', desc: 'text-[11px]' },
  md: { box: 'py-10 px-6 gap-2', icon: 'h-12 w-12 rounded-xl', iconPx: 22, title: 'text-sm font-semibold', desc: 'text-xs' },
  lg: { box: 'py-16 px-8 gap-3', icon: 'h-16 w-16 rounded-2xl', iconPx: 30, title: 'text-base font-bold', desc: 'text-sm' },
}

/**
 * Props đầu vào cho component `EmptyState`.
 * Loại bỏ thuộc tính `title` gốc của `HTMLAttributes` (kiểu `string`) để cho phép truyền `ReactNode`.
 *
 * @property icon - Biểu tượng tùy chỉnh thay thế icon mặc định `<Inbox />`.
 * @property title - Tiêu đề trạng thái rỗng. Mặc định `'Không có dữ liệu'`.
 * @property description - Nội dung gợi ý bước tiếp theo cho người dùng (hiển thị với `max-w-sm` để dễ đọc).
 * @property actionLabel - Nhãn cho nút hành động mặc định (`variant="outline"`). Chỉ render khi đi kèm `onAction`.
 * @property onAction - Callback khi bấm nút hành động mặc định.
 * @property action - Phần tử hành động tùy biến (ví dụ `ButtonLink` hoặc nhiều nút). Được ưu tiên hơn cặp `actionLabel`/`onAction`.
 * @property size - Thang kích thước (`'sm' | 'md' | 'lg'`). Mặc định `'md'`.
 * @property bordered - Khi `true`, bọc khung bằng viền nét đứt `border-dashed` và nền lõm `bg-surface-sunken`.
 */
export interface EmptyStateProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  icon?: ReactNode; title?: ReactNode; description?: ReactNode; actionLabel?: string; onAction?: () => void
  action?: ReactNode; size?: 'sm' | 'md' | 'lg'; bordered?: boolean
}
/**
 * Component `EmptyState` hỗ trợ `forwardRef` tới thẻ `<div>` ngoài cùng.
 *
 * @returns Khối căn giữa gồm hộp icon, tiêu đề, mô tả và vùng nút hành động (nếu được cấu hình).
 *
 * Ghi chú: dùng toán tử 3 ngôi `? (...) : null` cho từng khối tùy chọn nhằm đảm bảo không render giá trị falsy ngoài ý muốn (như `0`).
 */
export const EmptyState = forwardRef<HTMLDivElement, EmptyStateProps>(
  ({ icon, title = 'Không có dữ liệu', description, actionLabel, onAction, action, size = 'md', bordered, className, ...props }, ref) => {
    // Lấy bộ token kích thước tương ứng với prop `size`.
    const s = SIZES[size]
    return (
      <div ref={ref} className={cn('flex flex-col items-center justify-center text-center', s.box, bordered && 'rounded-2xl border border-dashed border-line-subtle bg-surface-sunken', className)} {...props}>
        {/* Ô icon nền lõm: ưu tiên `icon` tùy chỉnh, fallback về `<Inbox />`. */}
        <div className={cn('flex items-center justify-center bg-surface-sunken text-fg-dim', s.icon)}>{icon ?? <Inbox size={s.iconPx} />}</div>
        <div className="max-w-sm space-y-1">
          {title ? <h4 className={cn('text-fg-primary', s.title)}>{title}</h4> : null}
          {description ? <p className={cn('leading-relaxed text-fg-dim', s.desc)}>{description}</p> : null}
        </div>
        {/* Ưu tiên node `action` tùy biến; nếu không có mới kiểm tra đủ cả `actionLabel` và `onAction` để tạo `Button` mặc định. */}
        {action || (actionLabel && onAction) ? <div className="mt-2">{action ?? <Button variant="outline" size={size === 'sm' ? 'xs' : 'sm'} onClick={onAction}>{actionLabel}</Button>}</div> : null}
      </div>
    )
  }
)
// Gán `displayName` phục vụ gỡ lỗi trên React DevTools.
EmptyState.displayName = 'EmptyState'
