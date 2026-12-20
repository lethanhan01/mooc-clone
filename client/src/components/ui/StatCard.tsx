/**
 * @file StatCard.tsx
 * @description Thẻ hiển thị chỉ số thống kê (KPI card) gồm icon màu ngữ nghĩa, giá trị nổi bật, nhãn mô tả, gợi ý phụ, badge xu hướng (`trend`) và trạng thái skeleton `loading`.
 *
 * Thư viện nền:
 * - React (`forwardRef`) + Tailwind CSS thuần (không dùng Radix UI hay CVA).
 * - Tái sử dụng `./Card`, `./Badge`, hàm `cn()` và kiểu `Tone` (`@/utils/tone-styles`).
 *
 * Design tokens sử dụng chung:
 * - Khung icon: `bg-action-accent/15`, `text-action-accent`, `bg-status-*-bg`, `text-status-*-fg`, `bg-surface-sunken`.
 * - Chữ & skeleton: `text-fg-primary`, `text-fg-secondary`, `text-fg-dim`, `bg-surface-card-hover`, `bg-surface-sunken`.
 */

import { forwardRef, type HTMLAttributes, type ReactNode } from 'react'
import { cn } from '@/utils/cn'
import type { Tone } from '@/utils/tone-styles'
import { Badge } from './Badge'
import { Card } from './Card'

/** Bảng ánh xạ tông màu ngữ nghĩa (`Tone`) sang nền và màu chữ của ô vuông chứa icon ở góc trên trái. */
const ICON_BG: Record<Tone, string> = {
  accent: 'bg-action-accent/15 text-action-accent', success: 'bg-status-success-bg text-status-success-fg',
  warning: 'bg-status-warning-bg text-status-warning-fg', danger: 'bg-status-danger-bg text-status-danger-fg',
  info: 'bg-status-info-bg text-status-info-fg', neutral: 'bg-surface-sunken text-fg-secondary',
}

/**
 * Props đầu vào cho component `StatCard`.
 * Kế thừa toàn bộ thuộc tính HTML của `<div>`.
 *
 * @property icon - Biểu tượng minh họa chỉ số (được bọc trong ô `aria-hidden="true"`).
 * @property label - Nhãn ngắn mô tả chỉ số (ví dụ `'Sinh viên'`, `'Bài tập đang mở'`).
 * @property value - Giá trị chính hiển thị cỡ lớn đậm (`text-xl font-bold`). Có thể là số, chuỗi hoặc `ReactNode`.
 * @property hint - Dòng chú thích phụ nhỏ bên dưới nhãn.
 * @property tone - Tông màu ô icon theo `Tone`. Nếu được truyền sẽ ưu tiên hơn prop `accent`.
 * @property accent - Cờ tương thích chọn tông mặc định khi không truyền `tone` (`true` -> `'accent'`, `false` -> `'neutral'`). Mặc định `true`.
 * @property trend - Thông tin biến động hiển thị dạng `Badge` ở góc phải (`value`, `isPositive`). Lưu ý: trường `label` có trong kiểu nhưng hiện chưa được render ra JSX.
 * @property loading - Khi `true`, ẩn số liệu và badge `trend`, thay bằng hiệu ứng skeleton `animate-pulse` kèm `aria-busy="true"`. Mặc định `false`.
 */
export interface StatCardProps extends HTMLAttributes<HTMLDivElement> {
  icon: ReactNode; label: string; value: ReactNode; hint?: string; tone?: Tone; accent?: boolean
  trend?: { value: number | string; isPositive?: boolean; label?: string }; loading?: boolean
}
/**
 * Component `StatCard` hỗ trợ `forwardRef` tới thẻ `<article>` tạo bởi `Card`.
 *
 * Ghi chú:
 * - Ghi đè `variant="compact" padding="none"` và `rounded-lg p-3 shadow-none` để thẻ gọn sắc nét trên dashboard.
 * - Khi `loading === true`, giữ chiều cao xấp xỉ nội dung thật bằng hai thanh skeleton nhằm tránh giật bố cục (CLS).
 */
export const StatCard = forwardRef<HTMLDivElement, StatCardProps>(
  ({ icon, label, value, hint, tone, accent = true, trend, loading = false, className, ...props }, ref) => {
    // Ưu tiên `tone` tường minh; nếu bỏ trống mới suy ra từ cờ boolean `accent`.
    const resolvedTone: Tone = tone ?? (accent ? 'accent' : 'neutral')
    return (
      <Card as="article" variant="compact" padding="none" ref={ref} className={cn('flex flex-col justify-between rounded-lg p-3 shadow-none', className)} {...props}>
        <div className="mb-2 flex items-center justify-between">
          {/* Icon chỉ mang tính trang trí nên ẩn khỏi trình đọc màn hình bằng `aria-hidden="true"`. */}
          <div className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-md', ICON_BG[resolvedTone])} aria-hidden="true">{icon}</div>
          {/* Chỉ hiện badge xu hướng khi có `trend` và đã tải xong dữ liệu (`!loading`). */}
          {trend && !loading ? <Badge tone={trend.isPositive ? 'success' : 'danger'} size="xs">{trend.isPositive ? '+' : ''}{trend.value}</Badge> : null}
        </div>
        {/* Chuyển đổi giữa khung chờ tải (`aria-busy="true"`) và số liệu thật. */}
        {loading ? (
          <div className="space-y-2 animate-pulse" aria-busy="true"><div className="h-8 w-24 rounded-lg bg-surface-card-hover" /><div className="h-4 w-32 rounded-sm bg-surface-sunken" /></div>
        ) : (
          <div>
            <div className="text-xl font-bold tracking-tight text-fg-primary">{value}</div>
            <div className="mt-0.5 text-xs font-medium text-fg-secondary">{label}</div>
            {hint ? <div className="mt-1 text-[11px] leading-snug text-fg-dim">{hint}</div> : null}
          </div>
        )}
      </Card>
    )
  }
)
// Gán `displayName` phục vụ gỡ lỗi trong React DevTools.
StatCard.displayName = 'StatCard'
