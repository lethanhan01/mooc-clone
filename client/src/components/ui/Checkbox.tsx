/**
 * @file Checkbox.tsx
 * @description Primitive ô đánh dấu (checkbox) tùy biến giao diện nhưng giữ nguyên `<input type="checkbox">` gốc để đảm bảo accessibility.
 *
 * Thư viện nền:
 * - React (`forwardRef`, `useId`) + Tailwind CSS thuần (`peer`, `sr-only`; không dùng Radix UI Checkbox).
 * - Icon dấu tích `Check` từ `lucide-react`.
 * - Tích hợp ngữ cảnh `useFormField()` từ `./Form` và ghép class bằng `cn()`.
 *
 * Design tokens sử dụng chung:
 * - Trạng thái thường & focus: `border-line-strong`, `bg-surface-card`, `ring-focus-ring`.
 * - Trạng thái đã chọn: `border-action-primary`, `bg-action-primary`, `text-action-primary-fg`.
 * - Nhãn & lỗi: `text-fg-primary`, `text-fg-muted`, `text-status-danger-fg`.
 */

import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/utils/cn'
import { useFormField } from './Form'

/**
 * Props đầu vào cho component `Checkbox`.
 * Loại bỏ `'type'` (khóa cố định là `'checkbox'`) và `'size'` (tránh xung đột thuộc tính HTML `size` dạng số).
 *
 * @property label - Nhãn chính đặt cạnh ô đánh dấu (bấm vào nhãn sẽ kích hoạt ô nhờ `<label htmlFor={inputId}>`).
 * @property description - Dòng mô tả phụ nhỏ nằm dưới `label`.
 * @property error - Có thể truyền `boolean` báo lỗi hoặc `string` để hiển thị thông điệp lỗi màu đỏ dưới nhãn.
 * @property onCheckedChange - Callback tiện ích nhận trực tiếp giá trị `checked: boolean` mới bên cạnh sự kiện `onChange` gốc.
 */
export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size'> {
  label?: ReactNode; description?: ReactNode; error?: boolean | string; onCheckedChange?: (checked: boolean) => void
}

/**
 * Component `Checkbox` hỗ trợ `forwardRef` tới thẻ `<input type="checkbox">` gốc.
 *
 * @returns Thẻ `<label>` bọc ô checkbox ẩn (`sr-only`), hộp vuông tùy biến bằng CSS `peer` và khối chữ tùy chọn bên cạnh.
 *
 * Hành vi đặc biệt & lưu ý a11y:
 * - Dùng kỹ thuật `peer sr-only`: `<input>` gốc vẫn nằm trong DOM nên hỗ trợ phím `Tab`/`Space`, trình đọc màn hình và submit form tự nhiên.
 * - `inputId` ưu tiên `id` truyền vào rồi mới tới `useId()`; hiện không lấy `field?.id` từ `FormField` (nhưng có kế thừa `field?.disabled`).
 * - Hỗ trợ cả chế độ controlled (`checked`) lẫn uncontrolled (`defaultChecked`) nhờ kết hợp `checked ? 'opacity-100' : 'opacity-0 peer-checked:opacity-100'`.
 * - Lưu ý trung thực: component hiện chưa có prop/icon trạng thái `indeterminate` sẵn (nếu cần, nơi gọi có thể gán qua `ref.current.indeterminate`).
 */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(
  ({ id, label, description, error, checked, defaultChecked, disabled, onChange, onCheckedChange, className, ...props }, ref) => {
    // Sinh mã định danh duy nhất ổn định giữa các lần render để ghép `<label htmlFor>` với `<input id>`.
    const genId = useId()
    // Đọc ngữ cảnh `FormField` bao ngoài (trả về `null` nếu dùng độc lập).
    const field = useFormField()
    const inputId = id ?? genId
    // Ưu tiên `disabled` cục bộ; nếu không truyền thì kế thừa từ `FormField` cha, cuối cùng là `false`.
    const isDis = disabled ?? field?.disabled ?? false

    return (
      <label htmlFor={inputId} className={cn('inline-flex items-start gap-2 select-none', isDis ? 'cursor-not-allowed opacity-50' : 'cursor-pointer', className)}>
        {/* Khung chứa checkbox thật (ẩn trực quan) và ô vuông giả lập giao diện. */}
        <span className="relative mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
          {/* Gọi song song `onChange` gốc (cho React/form library) và `onCheckedChange` (boolean gọn hơn cho state React). */}
          <input ref={ref} id={inputId} type="checkbox" checked={checked} defaultChecked={defaultChecked} disabled={isDis} onChange={(e) => { onChange?.(e); onCheckedChange?.(e.target.checked) }} className="peer sr-only" {...props} />
          {/* `peer-checked:*` đổi màu khi input tích; `peer-focus-visible:*` hiện vòng focus khi điều hướng bằng bàn phím. */}
          <span className="flex h-4 w-4 items-center justify-center rounded border border-line-strong bg-surface-card text-action-primary-fg transition-colors peer-checked:border-action-primary peer-checked:bg-action-primary peer-focus-visible:ring-2 peer-focus-visible:ring-focus-ring peer-focus-visible:ring-offset-1">
            {/* Kết hợp kiểm tra `checked` (controlled) và `peer-checked:opacity-100` (uncontrolled) để dấu tích luôn đồng bộ. */}
            <Check size={12} strokeWidth={3} className={checked ? 'opacity-100' : 'opacity-0 peer-checked:opacity-100'} />
          </span>
        </span>
        {/* Chỉ tạo cột chữ khi thực sự có `label`, `description` hoặc `error` để tránh dư khoảng trống flexbox. */}
        {label || description || error ? (
          <span className="flex flex-col">
            {label ? <span className="text-sm font-medium text-fg-primary">{label}</span> : null}
            {description ? <span className="text-xs text-fg-muted">{description}</span> : null}
            {/* Chỉ render dòng thông báo lỗi khi `error` là chuỗi khác rỗng; kiểu boolean `true` không in text. */}
            {typeof error === 'string' && error ? <span className="text-xs text-status-danger-fg">{error}</span> : null}
          </span>
        ) : null}
      </label>
    )
  }
)
// Gán `displayName` phục vụ theo dõi trong React DevTools.
Checkbox.displayName = 'Checkbox'
