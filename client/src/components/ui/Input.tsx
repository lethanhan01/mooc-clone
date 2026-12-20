/**
 * @file Input.tsx
 * @description Primitive ô nhập liệu một dòng tích hợp sẵn ngữ cảnh `FormField`, icon hai đầu và nút bật/tắt hiển thị mật khẩu.
 *
 * Thư viện nền:
 * - React (`forwardRef`, `useState`) + Tailwind CSS thuần (không dùng Radix UI hay CVA).
 * - Icon `Eye`, `EyeOff` từ `lucide-react`.
 * - Đọc context `useFormField()` từ `./Form` và ghép class qua `cn()`.
 *
 * Design tokens sử dụng chung:
 * - Bề mặt & viền thường: `bg-surface-card`, `border-line-subtle`, `bg-surface-sunken` (khi `disabled`).
 * - Focus & lỗi: `border-action-primary`, `ring-focus-ring`, `border-status-danger-border`.
 * - Văn bản & icon: `text-fg-primary`, `text-fg-muted`, `font-body`.
 */

import { forwardRef, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { cn } from '@/utils/cn'
import { useFormField } from './Form'

/**
 * Bảng kích thước đồng bộ chiều cao với `Select` (`sm`: 36px, `md`: 44px, `lg`: 48px) để thẳng hàng khi xếp chung một dòng form.
 */
const SIZE_CLS = { sm: 'h-9 px-2.5 text-xs gap-1.5', md: 'h-11 px-3.5 text-sm gap-2', lg: 'h-12 px-4 text-base gap-2.5' }

/**
 * Props đầu vào cho component `Input`.
 * Loại bỏ thuộc tính `size` dạng số của HTML `<input>` để thay bằng thang `'sm' | 'md' | 'lg'`.
 *
 * @property size - Chiều cao và cỡ chữ ô nhập. Mặc định `'md'`.
 * @property leftIcon - Icon hoặc tiền tố đặt bên trái bên trong khung viền input.
 * @property rightIcon - Icon hoặc hậu tố đặt bên phải (bị thay bởi nút con mắt khi `type="password"`).
 * @property error - Bật viền đỏ và `aria-invalid` (chuỗi lỗi chỉ được kiểm tra truthy để tô viền; nội dung lỗi hiển thị ở `<FormField error={...}>`).
 * @property fullWidth - Khi `true`, ô nhập chiếm 100% chiều rộng (`w-full`); ngược lại dùng `w-auto inline-flex`. Mặc định `true`.
 */
export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: keyof typeof SIZE_CLS; leftIcon?: ReactNode; rightIcon?: ReactNode; error?: boolean | string; fullWidth?: boolean
}

/**
 * Component `Input` chuyển tiếp `ref` (`forwardRef`) trực tiếp vào thẻ `<input>` bên trong khung bọc `<div>`.
 *
 * Hành vi đặc biệt & a11y:
 * - Khung `<div>` ngoài dùng `focus-within:ring-2` để vòng focus bao trọn cả icon trái/phải lẫn ô nhập.
 * - Tự động kế thừa `id`, `hasError`, `disabled`, `required`, `errorId`/`hintId` từ `<FormField>` nếu có.
 * - `type="password"` tự thêm nút hiện/ẩn mật khẩu (`tabIndex={-1}` để phím `Tab` đi thẳng sang ô kế tiếp — lưu ý đánh đổi là không focus nút con mắt bằng Tab, nhưng vẫn có `aria-label` rõ ràng).
 * - Lưu ý chi tiết nhỏ: nếu nằm trong `FormField` không có `hint` lẫn `error`, `aria-describedby` vẫn trỏ tới `field.hintId` (id không tồn tại trong DOM, vô hại theo HTML nhưng đáng lưu ý khi review).
 */
export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ id, type = 'text', size = 'md', leftIcon, rightIcon, error, fullWidth = true, disabled, required, className, ...props }, ref) => {
    // Lấy thông tin trường từ `<FormField>` gần nhất (nếu có).
    const field = useFormField()
    // Trạng thái hiện/ẩn mật khẩu cục bộ khi `type === 'password'`.
    const [showPwd, setShowPwd] = useState(false)
    const isPwd = type === 'password'
    // Ưu tiên prop trực tiếp trên `Input`; nếu không truyền (`undefined`) thì rơi về ngữ cảnh `FormField`.
    const hasErr = Boolean(error ?? field?.hasError)
    const isDis = disabled ?? field?.disabled ?? false

    return (
      // Khung viền ngoài đảm nhận border, radius, trạng thái focus-within và disabled cho toàn bộ cụm icon + input.
      <div className={cn(
        'relative flex items-center rounded-xl border bg-surface-card text-fg-primary transition-all focus-within:ring-2 focus-within:ring-offset-1',
        hasErr ? 'border-status-danger-border focus-within:ring-status-danger-border' : 'border-line-subtle focus-within:border-action-primary focus-within:ring-focus-ring',
        SIZE_CLS[size], fullWidth ? 'w-full' : 'w-auto inline-flex',
        isDis && 'cursor-not-allowed bg-surface-sunken opacity-50', className
      )}>
        {leftIcon ? <span className="shrink-0 text-fg-muted">{leftIcon}</span> : null}
        {/* Input thực tế bỏ hết viền/nền riêng để hòa nhập liền mạch vào khung `<div>` bọc ngoài. */}
        <input
          ref={ref}
          id={id ?? field?.id}
          // Đảo tạm sang `text` khi người dùng bật xem mật khẩu.
          type={isPwd && showPwd ? 'text' : type}
          disabled={isDis}
          required={required ?? field?.required}
          // Truyền `undefined` khi hợp lệ để không xuất hiện thuộc tính thừa `aria-invalid="false"`.
          aria-invalid={hasErr || undefined}
          aria-describedby={field ? (field.hasError ? field.errorId : field.hintId) : undefined}
          className="h-full w-full border-0 bg-transparent p-0 font-body text-inherit outline-hidden placeholder:text-fg-muted disabled:cursor-not-allowed"
          {...props}
        />
        {/* Nếu là ô mật khẩu thì hiện nút con mắt (`data-no-sweep` tắt hiệu ứng quét); nếu không thì hiện `rightIcon` tùy chọn. */}
        {isPwd ? (
          <button type="button" tabIndex={-1} data-no-sweep aria-label={showPwd ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} onClick={() => setShowPwd((v) => !v)} className="shrink-0 text-fg-muted hover:text-fg-primary">
            {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        ) : rightIcon ? <span className="shrink-0 text-fg-muted">{rightIcon}</span> : null}
      </div>
    )
  }
)
// Gán `displayName` để nhận diện rõ trong React DevTools.
Input.displayName = 'Input'
