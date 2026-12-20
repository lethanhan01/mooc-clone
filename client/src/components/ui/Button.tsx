/**
 * @file Button.tsx
 * @description Bộ primitive nút bấm dùng chung: `Button`, `ButtonLink` (điều hướng SPA) và `SubmitButton` (nút gửi form).
 *
 * Thư viện nền:
 * - React (`forwardRef`) + Tailwind CSS thuần (không dùng Radix UI hay CVA; dùng bảng ánh xạ `Record` + hàm `btnClass()`).
 * - `react-router-dom` (`Link`, `LinkProps`) cho `ButtonLink`.
 * - Icon xoay tải dữ liệu `Loader2` từ `lucide-react`.
 * - Ghép class qua `cn()` (`@/utils/cn`) và tái sử dụng kiểu `Size`, `Tone` (`@/utils/tone-styles`).
 *
 * Design tokens sử dụng chung:
 * - Hành động chính/nhấn: `action-primary`, `action-primary-fg`, `action-primary-hover`, `action-accent`, `action-accent-soft`.
 * - Bề mặt & viền: `surface-elevated`, `surface-card-hover`, `line-subtle`, `line-strong`, `line-accent-subtle`.
 * - Trạng thái: `status-danger-*`, `status-success-*`, `status-warning-*`, và vòng focus `ring-ring`.
 * - Class tùy chỉnh `rogym-sweep`: hiệu ứng ánh sáng quét khi di chuột được định nghĩa trong CSS toàn cục.
 */

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { cn } from '@/utils/cn'
import type { Size, Tone } from '@/utils/tone-styles'

/**
 * Các biến thể hình thức của nút bấm:
 * - `primary`: nút hành động chính nổi bật.
 * - `secondary`: nút phụ trên nền nổi.
 * - `outline` / `outline-white`: nút viền trong suốt (`outline-white` hiện giữ cùng bộ class với `outline` để tương thích ngược).
 * - `ghost`: nút không nền không viền, chỉ hiện nền khi hover.
 * - `danger`: nút hành động nguy hiểm (xóa, hủy...).
 * - `link`: hiển thị dạng liên kết văn bản có gạch chân khi hover.
 * - `plain`: bỏ toàn bộ nền, viền, padding để tùy biến hoàn toàn nhưng vẫn giữ ngữ nghĩa `<button>` và vòng focus bàn phím.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'outline-white' | 'ghost' | 'danger' | 'link' | 'plain'
/** Kích thước nút: kế thừa `Size` (`xs`..`xl`) hoặc `'icon'` (hình vuông 40x40px cho nút chỉ chứa biểu tượng). */
export type ButtonSize = Size | 'icon'

/**
 * Các props thiết kế dùng chung cho `Button`, `ButtonLink` và `SubmitButton`.
 *
 * @property variant - Kiểu hiển thị nút. Mặc định `'primary'`.
 * @property tone - Tông màu bổ trợ; chỉ có tác dụng khi `variant` là `'outline'`, `'ghost'` hoặc `'link'`.
 * @property size - Kích thước nút. Mặc định `'md'`.
 * @property leftIcon - Biểu tượng đặt bên trái nhãn nút (bị thay bởi spinner `Loader2` khi `loading` ở `Button`).
 * @property rightIcon - Biểu tượng đặt bên phải nhãn nút (tạm ẩn khi `loading` ở `Button`).
 * @property loading - Cờ đang xử lý bất đồng bộ (chỉ áp dụng thực tế ở `Button`/`SubmitButton`, chưa dùng trong `ButtonLink`).
 * @property loadingText - Văn bản thay thế nhãn nút khi `loading === true` (ví dụ `'Đang lưu...'`).
 * @property fullWidth - Khi `true`, nút chiếm toàn bộ chiều rộng container cha (`w-full`).
 */
export interface BaseButtonProps {
  variant?: ButtonVariant
  tone?: Tone
  size?: ButtonSize
  leftIcon?: ReactNode
  rightIcon?: ReactNode
  loading?: boolean
  loadingText?: string
  fullWidth?: boolean
}

/** Bảng ánh xạ `ButtonVariant` sang các lớp CSS màu nền, viền, bóng đổ và hiệu ứng hover (`rogym-sweep`). */
const VARIANT_CLS: Record<ButtonVariant, string> = {
  primary: 'bg-action-primary text-action-primary-fg hover:bg-action-primary-hover border border-transparent shadow-xs rogym-sweep',
  secondary: 'bg-surface-elevated text-fg-primary hover:bg-surface-card-hover border border-line-subtle shadow-xs rogym-sweep',
  outline: 'bg-transparent text-fg-primary border border-line-subtle hover:bg-surface-card-hover hover:border-line-strong rogym-sweep',
  'outline-white': 'bg-transparent text-fg-primary border border-line-subtle hover:bg-surface-card-hover hover:border-line-strong rogym-sweep',
  ghost: 'bg-transparent text-fg-secondary hover:bg-surface-card-hover hover:text-fg-primary border-0',
  danger: 'bg-status-danger-solid text-status-danger-on-solid hover:opacity-90 border border-transparent shadow-xs rogym-sweep',
  link: 'bg-transparent text-action-primary underline-offset-4 hover:underline border-0 p-0 h-auto',
  plain: 'bg-transparent p-0 border-0',
}

/** Bảng ánh xạ `ButtonSize` sang chiều cao, padding ngang, cỡ chữ, khoảng cách icon và bán kính bo góc. */
const SIZE_CLS: Record<ButtonSize, string> = {
  xs: 'h-7 px-2.5 text-xs gap-1.5 rounded-lg',
  sm: 'h-8 px-3 text-xs gap-2 rounded-lg',
  md: 'h-10 px-4 text-sm gap-2 rounded-xl',
  lg: 'h-12 px-5 text-base gap-2.5 rounded-xl',
  xl: 'h-14 px-6 text-lg gap-3 rounded-2xl',
  icon: 'h-10 w-10 p-0 rounded-xl',
}

/**
 * Bảng ghi đè màu chữ/viền/hover theo `Tone`.
 * Dùng `Partial<Record<Tone, string>>` vì hiện chỉ định nghĩa 4 tông (`accent`, `danger`, `success`, `warning`), bỏ qua `info` và `neutral`.
 */
const TONE_CLS: Partial<Record<Tone, string>> = {
  accent: 'text-action-accent border-line-accent-subtle hover:bg-action-accent-soft',
  danger: 'text-status-danger-fg border-status-danger-border hover:bg-status-danger-surface',
  success: 'text-status-success-fg border-status-success-border hover:bg-status-success-surface',
  warning: 'text-status-warning-fg border-status-warning-border hover:bg-status-warning-surface',
}

/**
 * Hàm helper tổng hợp chuỗi class Tailwind cho mọi biến thể nút và liên kết dạng nút.
 *
 * @param opts - Cấu hình `variant`, `tone`, `size`, `fullWidth` (mặc định `variant='primary'`, `size='md'`).
 * @param className - Class bổ sung từ nơi gọi để ghi đè an toàn nhờ `tailwind-merge` trong `cn()`.
 * @returns Chuỗi class CSS hoàn chỉnh kèm focus ring bàn phím (`focus-visible:ring-2`) và trạng thái vô hiệu hóa (`disabled:`).
 */
function btnClass({ variant = 'primary', tone, size = 'md', fullWidth }: BaseButtonProps, className?: string) {
  return cn(
    'relative inline-flex items-center justify-center font-medium select-none shrink-0 transition-all duration-150 cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50',
    VARIANT_CLS[variant],
    SIZE_CLS[size],
    // Chỉ áp dụng bảng màu `TONE_CLS` cho các variant trong suốt/đường viền để không phá vỡ độ tương phản nền đặc của `primary`/`danger`.
    tone && (variant === 'outline' || variant === 'ghost' || variant === 'link') && TONE_CLS[tone],
    fullWidth && 'w-full',
    className
  )
}

/**
 * Props đầy đủ cho `Button`: kết hợp thuộc tính gốc của `<button>` và `BaseButtonProps`.
 * Lưu ý: nếu nút chỉ chứa icon, nơi gọi nên truyền `aria-label` để hỗ trợ trình đọc màn hình.
 */
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, BaseButtonProps {}

/**
 * Component nút bấm chuẩn hỗ trợ `forwardRef`, icon hai đầu và trạng thái `loading`.
 *
 * @returns Phần tử `<button>` với `type` mặc định là `'button'` (tránh vô tình submit form khi đặt bên trong `<form>`).
 *
 * Hành vi đặc biệt:
 * - Tự động khóa bấm khi `disabled || loading` để chống gửi trùng request.
 * - Khi `loading === true`: hiện spinner `<Loader2 className="animate-spin shrink-0" />`, thay nhãn bằng `loadingText` nếu có và ẩn `rightIcon`.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = 'primary', tone, size = 'md', leftIcon, rightIcon, loading, loadingText, fullWidth, disabled, className, children, type = 'button', ...props }, ref) => (
    <button ref={ref} type={type} disabled={disabled || loading} className={btnClass({ variant, tone, size, fullWidth }, className)} {...props}>
      {/* Trong lúc đang tải, hoán đổi `leftIcon` bằng biểu tượng xoay để báo hiệu trạng thái cho người dùng. */}
      {loading ? <Loader2 size={16} className="animate-spin shrink-0" /> : leftIcon}
      {loading && loadingText ? loadingText : children}
      {!loading && rightIcon}
    </button>
  )
)
Button.displayName = 'Button'

/**
 * Props cho `ButtonLink`: kế thừa `LinkProps` của `react-router-dom` (loại bỏ `color` để tránh xung đột kiểu) và `BaseButtonProps`.
 * Lưu ý: hiện component chỉ áp dụng style + `leftIcon`/`rightIcon`, chưa xử lý `loading` hoặc `loadingText`.
 */
export interface ButtonLinkProps extends Omit<LinkProps, 'color'>, BaseButtonProps {}

/**
 * Component liên kết điều hướng SPA có ngoại hình giống hệt `Button`.
 * Sử dụng `<Link>` của `react-router-dom` để chuyển route không tải lại toàn bộ trang.
 */
export const ButtonLink = forwardRef<HTMLAnchorElement, ButtonLinkProps>(
  ({ variant = 'primary', tone, size = 'md', leftIcon, rightIcon, fullWidth, className, children, ...props }, ref) => (
    <Link ref={ref} className={btnClass({ variant, tone, size, fullWidth }, className)} {...props}>
      {leftIcon}{children}{rightIcon}
    </Link>
  )
)
ButtonLink.displayName = 'ButtonLink'

/**
 * Component tiện ích chuyên dùng làm nút gửi biểu mẫu (`type="submit"`).
 * Nhận toàn bộ `ButtonProps` trừ `type` (bị khóa cứng `'submit'`) và mặc định `loading = false`.
 */
export const SubmitButton = forwardRef<HTMLButtonElement, Omit<ButtonProps, 'type'>>(
  ({ loading = false, disabled, children, ...props }, ref) => (
    <Button ref={ref} type="submit" loading={loading} disabled={disabled || loading} {...props}>{children}</Button>
  )
)
SubmitButton.displayName = 'SubmitButton'
