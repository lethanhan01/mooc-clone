/**
 * @file Card.tsx
 * @description Primitive thẻ chứa nội dung (container card) đa hình qua prop `as` với các biến thể độ nổi, padding và tông màu.
 *
 * Thư viện nền:
 * - React (`createElement`, `forwardRef`) + Tailwind CSS thuần (không dùng Radix UI hay CVA).
 * - Ghép class qua `cn()` (`clsx` + `tailwind-merge`).
 * - Dùng kiểu `Tone` từ `@/utils/tone-styles`.
 *
 * Design tokens sử dụng chung:
 * - Bề mặt: `bg-surface-card`, `bg-surface-card-hover`, `bg-surface-overlay`.
 * - Đường viền: `border-line-accent-subtle`, `border-line-accent-hover`, `border-line-subtle`.
 * - Màu chữ & nhấn/trạng thái: `text-fg-primary`, `border-action-accent`, `border-status-*-border`, `bg-status-*-bg`.
 */

import { createElement, forwardRef, type HTMLAttributes } from 'react'
import { cn } from '@/utils/cn'
import type { Tone } from '@/utils/tone-styles'

/**
 * Bảng ánh xạ biến thể hình thức của thẻ:
 * - `default`: bo tròn lớn, viền mảnh nhấn nhẹ, bóng đổ vừa (mặc định).
 * - `compact`: bo góc vừa, bóng nhỏ cho widget/thẻ thống kê.
 * - `interactive`: giống `compact` nhưng nhích lên `-translate-y-0.5`, đổi màu viền/nền và `cursor-pointer` khi hover.
 * - `glass`: nền bán trong suốt kết hợp làm mờ hậu cảnh (`backdrop-blur-xl`, `shadow-glass`).
 * - `bordered`: viền dày 2px nhấn rõ khung thẻ.
 * - `elevated`: bóng đổ sâu (`shadow-2xl`) tạo cảm giác nổi cao.
 */
const VARIANT_CLS = {
  default: 'rounded-2xl md:rounded-[24px] border border-line-accent-subtle bg-surface-card shadow-md',
  compact: 'rounded-xl md:rounded-2xl border border-line-accent-subtle bg-surface-card shadow-xs',
  interactive: 'rounded-xl md:rounded-2xl border border-line-accent-subtle bg-surface-card shadow-xs hover:-translate-y-0.5 hover:border-line-accent-hover hover:bg-surface-card-hover cursor-pointer',
  glass: 'rounded-2xl md:rounded-[24px] border border-line-subtle bg-surface-overlay shadow-glass backdrop-blur-xl',
  bordered: 'rounded-2xl md:rounded-[24px] border-2 border-line-accent-subtle bg-surface-card shadow-md',
  elevated: 'rounded-2xl md:rounded-[24px] border border-line-subtle bg-surface-card shadow-2xl',
}
/** Bảng ánh xạ khoảng đệm trong (`padding`) co giãn responsive từ mobile tới `md`. */
const PAD_CLS = { none: 'p-0', xs: 'p-2.5 sm:p-3', sm: 'p-3.5 sm:p-4 md:p-5', md: 'p-4 sm:p-5 md:p-6', lg: 'p-5 sm:p-6 md:p-8' }
/** Bảng ánh xạ tông màu nền/viền nhạt theo `Tone`; `'neutral'` để rỗng nhằm giữ nguyên style của `variant`. */
const TONE_CLS: Record<Tone, string> = {
  neutral: '', accent: 'border-action-accent/40 bg-action-accent/[0.04]',
  success: 'border-status-success-border bg-status-success-bg/15', warning: 'border-status-warning-border bg-status-warning-bg/15',
  danger: 'border-status-danger-border bg-status-danger-bg/15', info: 'border-status-info-border bg-status-info-bg/15',
}

/**
 * Props đầu vào cho component `Card`.
 * Kế thừa toàn bộ thuộc tính HTML chung của `HTMLElement` (`onClick`, `aria-*`, `id`, `style`...).
 *
 * @property as - Thẻ HTML ngữ nghĩa được xuất ra (`'div' | 'article' | 'section' | 'li' | 'aside'`). Mặc định `'div'`.
 * @property variant - Kiểu bề mặt và độ nổi của thẻ (`keyof typeof VARIANT_CLS`). Mặc định `'default'`.
 * @property padding - Mức khoảng đệm trong (`none` | `xs` | `sm` | `md` | `lg`). Mặc định `'md'`.
 * @property tone - Tông màu nhấn nhẹ cho nền/viền thẻ theo `Tone`. Mặc định `'neutral'`.
 */
export interface CardProps extends HTMLAttributes<HTMLElement> {
  as?: 'div' | 'article' | 'section' | 'li' | 'aside'
  variant?: keyof typeof VARIANT_CLS; padding?: keyof typeof PAD_CLS; tone?: Tone
}
/**
 * Component `Card` đa hình dùng `createElement(as, ...)` kết hợp `forwardRef`.
 *
 * @returns Phần tử HTML tương ứng với `as` có sẵn `overflow-hidden` để cắt gọn ảnh/viền con theo góc bo tròn.
 *
 * Ghi chú:
 * - Không dùng Radix `Slot`/`asChild`; thay vào đó chọn thẻ HTML ngữ nghĩa trực tiếp qua `as` để tránh lồng thêm DOM dư thừa.
 * - `className` đặt cuối trong `cn()` giúp các component con (như `CourseCard`, `StatCard`) ghi đè `shadow-none`, `p-3`, `rounded-lg` mượt mà.
 */
export const Card = forwardRef<HTMLElement, CardProps>(
  ({ as = 'div', variant = 'default', padding = 'md', tone = 'neutral', className, children, ...props }, ref) =>
    // Tạo phần tử động theo prop `as`, chuyển tiếp nguyên vẹn `ref`, `props` và `children`.
    createElement(as, { ref, className: cn('relative overflow-hidden text-fg-primary transition-all duration-200', VARIANT_CLS[variant], PAD_CLS[padding], TONE_CLS[tone], className), ...props }, children)
)
// Gán `displayName` phục vụ gỡ lỗi trong React DevTools.
Card.displayName = 'Card'
