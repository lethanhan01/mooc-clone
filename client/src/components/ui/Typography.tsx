/**
 * @file Typography.tsx
 * @description Bộ primitive kiểu chữ (`Heading`, `Text`) giúp tách bạch cấp độ ngữ nghĩa HTML (`h1`..`h6`) khỏi kích thước thị giác và chuẩn hóa màu chữ theo design tokens.
 *
 * Thư viện nền:
 * - React (`createElement`, `forwardRef`) + Tailwind CSS thuần (không dùng Radix UI hay CVA).
 * - Ghép/khử xung đột class bằng `cn()` (`clsx` + `tailwind-merge`).
 *
 * Design tokens sử dụng chung:
 * - Văn bản cơ bản: `text-fg-primary`, `text-fg-secondary`, `text-fg-dim`, `text-fg-muted`.
 * - Ngữ nghĩa & trạng thái: `text-action-accent`, `text-status-{success|warning|danger|info}-fg`.
 */

import { createElement, forwardRef, type HTMLAttributes } from 'react'
import { cn } from '@/utils/cn'

/** Cấp độ tiêu đề HTML hợp lệ từ `1` (`<h1>`) đến `6` (`<h6>`). */
export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6
/** Thang kích thước thị giác của tiêu đề (độc lập với cấp thẻ HTML để đảm bảo cấu trúc outline a11y). */
export type HeadingSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl'
/** Bảng 9 tông màu văn bản dùng chung cho `Text` và `Heading` (riêng `Heading` loại bỏ `'dim'` để giữ độ tương phản cao). */
export type TextTone = 'default' | 'muted' | 'dim' | 'accent' | 'success' | 'warning' | 'danger' | 'info' | 'neutral'

/** Ánh xạ thang kích thước tiêu đề sang cỡ chữ và độ đậm đặc biệt cho `xs` (`font-semibold`) và `2xl`/`3xl` (`font-black`). */
const HEADING_SIZES: Record<HeadingSize, string> = {
  xs: 'text-base font-semibold', sm: 'text-lg', md: 'text-xl', lg: 'text-2xl', xl: 'text-3xl', '2xl': 'text-4xl font-black', '3xl': 'text-5xl font-black',
}
/** Cỡ chữ mặc định giảm dần tương ứng khi chỉ truyền `level` (`h1`->`2xl`, `h2`->`xl`, ..., `h6`->`xs`). */
const DEFAULT_H_SIZE: Record<HeadingLevel, HeadingSize> = { 1: '2xl', 2: 'xl', 3: 'lg', 4: 'md', 5: 'sm', 6: 'xs' }
/** Ánh xạ `TextTone` sang class màu chữ design token (lưu ý `muted` dùng `fg-secondary`, còn `neutral` dùng `fg-muted`). */
const TONE_CLS: Record<TextTone, string> = {
  default: 'text-fg-primary', muted: 'text-fg-secondary', dim: 'text-fg-dim', accent: 'text-action-accent',
  success: 'text-status-success-fg', warning: 'text-status-warning-fg', danger: 'text-status-danger-fg',
  info: 'text-status-info-fg', neutral: 'text-fg-muted',
}

/**
 * Props đầu vào cho component `Heading`.
 * Loại bỏ `color` khỏi `HTMLAttributes` để tránh xung đột thuộc tính HTML cũ.
 *
 * @property level - Cấp độ ngữ nghĩa tiêu đề (`1..6`). Mặc định `2` (`<h2>`).
 * @property as - Ghi đè trực tiếp thẻ HTML xuất ra (`'h1'..'h6'`). Nếu không truyền sẽ lấy `` `h${level}` ``.
 * @property size - Kích thước thị giác tùy chỉnh (độc lập với `level`, ví dụ `<Heading level={2} size="sm">` giữ đúng thứ bậc a11y nhưng chữ nhỏ).
 * @property tone - Tông màu tiêu đề; dùng `Exclude<TextTone, 'dim'>` để ngăn dùng màu mờ khó đọc cho tiêu đề. Mặc định `'default'`.
 * @property truncate - Khi `true`, cắt văn bản 1 dòng kèm dấu `...` (`truncate`).
 */
export interface HeadingProps extends Omit<HTMLAttributes<HTMLHeadingElement>, 'color'> {
  level?: HeadingLevel; as?: `h${HeadingLevel}`; size?: HeadingSize; tone?: Exclude<TextTone, 'dim'>; truncate?: boolean
}
/**
 * Component tiêu đề đa hình dùng `createElement` + `forwardRef`.
 */
export const Heading = forwardRef<HTMLHeadingElement, HeadingProps>(
  ({ level = 2, as, size, tone = 'default', truncate, className, children, ...props }, ref) =>
    // Ưu tiên thẻ `as`; cỡ chữ ưu tiên `size` rồi mới tra kích thước mặc định theo `level`.
    createElement(as ?? `h${level}`, {
      ref,
      className: cn('font-bold tracking-tight', HEADING_SIZES[size ?? DEFAULT_H_SIZE[level]], TONE_CLS[tone], truncate && 'truncate', className),
      ...props,
    }, children)
)
Heading.displayName = 'Heading'

/** Biến thể ngữ điệu văn bản (`body`, `caption`, `overline`, `lead`, `code`). */
const TEXT_VARIANTS = {
  body: 'text-base leading-relaxed', caption: 'text-xs leading-normal',
  overline: 'text-xs uppercase tracking-wider font-semibold', lead: 'text-lg leading-relaxed', code: 'font-mono text-xs',
}
/** Bảng ghi đè cỡ chữ tường minh (`xs`..`xl`) ưu tiên hơn cỡ chữ mặc định của `TEXT_VARIANTS` nhờ `tailwind-merge`. */
const TEXT_SIZES = { xs: 'text-xs', sm: 'text-sm', md: 'text-base', lg: 'text-lg', xl: 'text-xl' }
/** Bảng ánh xạ độ đậm phông chữ (`normal` | `medium` | `semibold` | `bold`). */
const WEIGHTS = { normal: 'font-normal', medium: 'font-medium', semibold: 'font-semibold', bold: 'font-bold' }
/** Ánh xạ số dòng cắt tĩnh (1..6) để Tailwind CSS v4 sinh đủ class `line-clamp-*`. */
const CLAMP: Record<number, string> = { 1: 'line-clamp-1', 2: 'line-clamp-2', 3: 'line-clamp-3', 4: 'line-clamp-4', 5: 'line-clamp-5', 6: 'line-clamp-6' }

/**
 * Props đầu vào cho component `Text`.
 *
 * @property as - Thẻ HTML xuất ra (`'span' | 'p' | 'strong' | 'em' | 'small' | 'time' | 'code' | 'label'`). Mặc định `'span'`.
 * @property variant - Phong cách văn bản nền (`body` | `caption` | `overline` | `lead` | `code`). Mặc định `'body'`.
 * @property size - Ghi đè cỡ chữ theo `TEXT_SIZES` (tùy chọn).
 * @property weight - Độ đậm chữ. Mặc định `'normal'`. Lưu ý: do `WEIGHTS[weight]` đứng sau `TEXT_VARIANTS[variant]` trong `cn()`, với `variant="overline"` cần truyền thêm `weight="semibold"` nếu muốn giữ chữ bán đậm.
 * @property tone - Tông màu chữ theo `TextTone`. Mặc định `'default'`.
 * @property truncate - Cắt 1 dòng kèm dấu `...` nếu `true`.
 * @property clamp - Giới hạn số dòng hiển thị (từ `1` đến `6`) kèm dấu `...`.
 * @property dateTime - Thuộc tính HTML dùng khi `as="time"` (định dạng ISO 8601).
 */
export interface TextProps extends Omit<HTMLAttributes<HTMLElement>, 'color'> {
  as?: 'span' | 'p' | 'strong' | 'em' | 'small' | 'time' | 'code' | 'label'
  variant?: keyof typeof TEXT_VARIANTS; size?: keyof typeof TEXT_SIZES; weight?: keyof typeof WEIGHTS
  tone?: TextTone; truncate?: boolean; clamp?: 1 | 2 | 3 | 4 | 5 | 6; dateTime?: string
}
/**
 * Component văn bản đa hình hỗ trợ `forwardRef`, cắt dòng (`truncate`/`clamp`) và các thẻ ngữ nghĩa nội tuyến/khối.
 */
export const Text = forwardRef<HTMLElement, TextProps>(
  ({ as = 'span', variant = 'body', size, weight = 'normal', tone = 'default', truncate, clamp, className, children, ...props }, ref) =>
    createElement(as, {
      ref,
      // Thứ tự ưu tiên class trong `cn()`: biến thể gốc -> `size` (ghi đè font-size) -> `weight` (ghi đè font-weight) -> `tone` -> `truncate`/`clamp` -> `className` từ nơi gọi.
      className: cn(TEXT_VARIANTS[variant], size && TEXT_SIZES[size], WEIGHTS[weight], TONE_CLS[tone], truncate && 'truncate', clamp && CLAMP[clamp], className),
      ...props,
    }, children)
)
// Gán `displayName` để dễ nhận diện trên React DevTools.
Text.displayName = 'Text'
