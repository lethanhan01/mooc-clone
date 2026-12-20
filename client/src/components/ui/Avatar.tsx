/**
 * @file Avatar.tsx
 * @description Primitive hiển thị ảnh đại diện hình tròn (avatar) kèm cơ chế tự chuyển sang chữ cái đầu khi thiếu ảnh hoặc ảnh tải lỗi.
 *
 * Thư viện nền:
 * - React (`forwardRef`, `useState`) + Tailwind CSS thuần (không dùng Radix UI hay CVA).
 * - Ghép/khử xung đột class bằng `cn()` (`clsx` + `tailwind-merge` trong `@/utils/cn`).
 * - Dùng chung kiểu `Size` và `Tone` từ `@/utils/tone-styles`.
 *
 * Design tokens sử dụng chung:
 * - Tông nhấn: `bg-action-primary-soft`, `text-action-primary`, `border-action-primary-soft-border`.
 * - Tông trạng thái: `bg-status-{success|warning|danger|info}-bg`, `text-status-*-fg`, `border-status-*-border`.
 * - Tông trung tính: `bg-surface-elevated`, `text-fg-secondary`, `border-line-subtle`.
 */

import { forwardRef, useState, type HTMLAttributes } from 'react'
import { cn } from '@/utils/cn'
import type { Size, Tone } from '@/utils/tone-styles'

/**
 * Bảng ánh xạ kích thước (`Size`) sang chiều rộng, chiều cao và cỡ chữ của chữ cái viết tắt.
 * Viết tường minh từng class chuỗi tĩnh để Tailwind CSS v4 quét được lúc build.
 * - `xs`: 24x24px, chữ 10px
 * - `sm`: 32x32px, chữ 12px
 * - `md`: 40x40px, chữ 14px (mặc định)
 * - `lg`: 48x48px, chữ 16px
 * - `xl`: 64x64px, chữ 18px
 */
const SIZE_CLS: Record<Size, string> = { xs: 'h-6 w-6 text-[10px]', sm: 'h-8 w-8 text-xs', md: 'h-10 w-10 text-sm', lg: 'h-12 w-12 text-base', xl: 'h-16 w-16 text-lg' }
/**
 * Bảng ánh xạ tông màu ngữ nghĩa (`Tone`) sang token nền, chữ và viền của khung avatar fallback.
 * - `accent`: màu nhấn chính (`action-primary-soft`)
 * - `success` | `warning` | `danger` | `info`: màu trạng thái tương ứng
 * - `neutral`: màu trung tính trên nền nổi (`surface-elevated`)
 */
const TONE_CLS: Record<Tone, string> = {
  accent: 'bg-action-primary-soft text-action-primary border-action-primary-soft-border',
  success: 'bg-status-success-bg text-status-success-fg border-status-success-border',
  warning: 'bg-status-warning-bg text-status-warning-fg border-status-warning-border',
  danger: 'bg-status-danger-bg text-status-danger-fg border-status-danger-border',
  info: 'bg-status-info-bg text-status-info-fg border-status-info-border',
  neutral: 'bg-surface-elevated text-fg-secondary border-line-subtle',
}

/**
 * Props đầu vào cho component `Avatar`.
 * Kế thừa toàn bộ thuộc tính HTML hợp lệ của thẻ `<span>` (ví dụ `title`, `aria-*`, `data-*`).
 *
 * @property src - URL ảnh đại diện; chấp nhận `null`/`undefined` khi người dùng chưa có ảnh.
 * @property alt - Văn bản thay thế cho thẻ `<img>` (a11y). Nếu bỏ trống sẽ ưu tiên `name`, cuối cùng là `'Avatar'`.
 * @property name - Tên hiển thị dùng để tự động rút tối đa 2 chữ cái đầu (và làm fallback `alt`).
 * @property fallback - Chuỗi ký tự thay thế chỉ định trực tiếp (ưu tiên cao hơn `name`).
 * @property size - Kích thước hình tròn theo thang `Size`. Mặc định `'md'`.
 * @property tone - Tông màu nền/viền/chữ khi hiển thị chữ cái đầu theo thang `Tone`. Mặc định `'accent'`.
 */
export interface AvatarProps extends HTMLAttributes<HTMLSpanElement> {
  src?: string | null; alt?: string; name?: string; fallback?: string; size?: Size; tone?: Tone
}
/**
 * Component hiển thị avatar tròn hỗ trợ chuyển tiếp `ref` (`forwardRef`) tới thẻ `<span>` ngoài cùng.
 *
 * @returns Thẻ `<span>` tròn chứa `<img>` (nếu có `src` và chưa lỗi) hoặc chữ cái viết tắt `initials`.
 *
 * Hành vi đặc biệt:
 * - Bắt sự kiện `onError` của ảnh để chuyển sang fallback chữ cái đầu thay vì hiện biểu tượng ảnh vỡ.
 * - Lưu ý edge case khi bảo vệ đồ án:
 *   1. `imgErr` không tự reset nếu `src` đổi sang URL mới trên cùng instance (cần `key={src}` ở nơi gọi nếu đổi ảnh động).
 *   2. Nếu `name` chỉ gồm khoảng trắng (`"   "`), `name` vẫn truthy nên kết quả `initials` sẽ là chuỗi rỗng `""` thay vì `'?'`.
 * - Gắn `select-none shrink-0` để không bị bôi đen chữ hay bị bóp méo trong bố cục Flexbox.
 */
export const Avatar = forwardRef<HTMLSpanElement, AvatarProps>(
  ({ src, alt, name, fallback, size = 'md', tone = 'accent', className, ...props }, ref) => {
    // Theo dõi lỗi tải ảnh để fallback sang chữ cái đầu mượt mà.
    const [imgErr, setImgErr] = useState(false)
    // Ưu tiên `fallback`; nếu không có thì tách `name` theo khoảng trắng, lấy chữ cái đầu của tối đa 2 từ rồi viết hoa; mặc định `'?'`.
    const initials = fallback ?? (name ? name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() : '?')
    return (
      <span ref={ref} className={cn('relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border font-semibold select-none', SIZE_CLS[size], TONE_CLS[tone], className)} {...props}>
        {/* Chỉ render `<img>` khi vừa có `src` vừa chưa gặp lỗi tải ảnh; đảm bảo luôn có `alt` cho trình đọc màn hình. */}
        {src && !imgErr ? <img src={src} alt={alt ?? name ?? 'Avatar'} onError={() => setImgErr(true)} className="h-full w-full object-cover" /> : <span>{initials}</span>}
      </span>
    )
  }
)
// Gán `displayName` giúp hiển thị rõ tên component trong React DevTools và thông báo lỗi khi dùng `forwardRef`.
Avatar.displayName = 'Avatar'
