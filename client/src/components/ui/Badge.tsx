/**
 * @file Badge.tsx
 * @description Primitive hiển thị nhãn trạng thái/thẻ phân loại nhỏ gọn (badge/tag) dùng chung toàn hệ thống.
 *
 * Thư viện nền:
 * - React (`forwardRef`) + Tailwind CSS thuần (không dùng Radix UI hay CVA).
 * - Ghép class qua `cn()` (`clsx` + `tailwind-merge`).
 * - Tái sử dụng hệ thống tông màu tập trung `toneClasses(tone, emphasis)` và các kiểu `Emphasis`, `Size`, `Tone` từ `@/utils/tone-styles`.
 *
 * Design tokens sử dụng chung:
 * - Toàn bộ màu nền/chữ/viền được tra tự động qua `toneClasses()` (`status-*-solid/bg/fg/border`, `surface-elevated`, `surface-card`, `action-accent`, `line-subtle`).
 */

import { forwardRef, type HTMLAttributes } from 'react'
import { cn } from '@/utils/cn'
import { toneClasses, type Emphasis, type Size, type Tone } from '@/utils/tone-styles'

/**
 * Bảng ánh xạ kích thước (`Size`) sang chiều cao, khoảng đệm ngang, cỡ chữ và khoảng cách giữa icon với nhãn.
 * `xs` (h-5) -> `xl` (h-9); mặc định ở component là `'md'`.
 */
const SIZE_CLS: Record<Size, string> = { xs: 'h-5 px-2 text-[10px] gap-1', sm: 'h-6 px-2.5 text-xs gap-1.5', md: 'h-7 px-3 text-xs gap-1.5', lg: 'h-8 px-3.5 text-sm gap-2', xl: 'h-9 px-4 text-sm gap-2' }

/**
 * Props đầu vào cho component `Badge`.
 * Kế thừa toàn bộ thuộc tính HTML của thẻ `<span>` (như `id`, `title`, `aria-*`, `data-*`).
 *
 * @property tone - Tông màu ngữ nghĩa (`success` | `warning` | `danger` | `info` | `neutral` | `accent`). Mặc định `'neutral'`.
 * @property emphasis - Mức độ nhấn mạnh (`solid`: nền đặc | `subtle`: nền nhạt có viền | `outline`: nền trong suốt có viền). Mặc định `'subtle'`.
 * @property size - Kích thước badge theo thang `Size`. Mặc định `'md'`.
 * @property variant - Hình dáng bo góc (`'pill'`: bo tròn tối đa `rounded-full` | `'rounded'`: bo góc vừa `rounded-md`). Mặc định `'pill'`.
 */
export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: Tone; emphasis?: Emphasis; size?: Size; variant?: 'pill' | 'rounded'
}
/**
 * Component `Badge` hỗ trợ `forwardRef` tới thẻ `<span>`.
 *
 * @returns Thẻ `<span>` hiển thị nhãn ngắn không xuống dòng hoặc co méo (`shrink-0`, `select-none`).
 *
 * Ghi chú:
 * - Gọi `cn()` với `className` ở cuối để nơi sử dụng có thể ghi đè padding/margin/bo góc mà không xung đột CSS.
 * - Dùng `toneClasses(tone, emphasis)` giúp giữ đồng bộ bảng màu trạng thái trên mọi màn hình giáo viên & sinh viên.
 */
export const Badge = forwardRef<HTMLSpanElement, BadgeProps>(
  ({ tone = 'neutral', emphasis = 'subtle', size = 'md', variant = 'pill', className, children, ...props }, ref) => (
    <span ref={ref} className={cn('inline-flex items-center justify-center border font-semibold select-none shrink-0 transition-colors', variant === 'rounded' ? 'rounded-md' : 'rounded-full', SIZE_CLS[size], toneClasses(tone, emphasis), className)} {...props}>
      {children}
    </span>
  )
)
// Đặt `displayName` để dễ nhận diện khi gỡ lỗi trong React DevTools.
Badge.displayName = 'Badge'
