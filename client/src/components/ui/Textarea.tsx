/**
 * @file Textarea.tsx
 * @description Primitive ô nhập văn bản nhiều dòng tích hợp tự động với ngữ cảnh `<FormField>`.
 *
 * Thư viện nền:
 * - React (`forwardRef`) + Tailwind CSS thuần (không dùng Radix UI hay CVA).
 * - Đọc context `useFormField()` từ `./Form` và ghép class qua `cn()`.
 *
 * Design tokens sử dụng chung:
 * - Bề mặt & viền thường: `bg-surface-card`, `border-line-subtle`, `bg-surface-sunken` (khi `disabled`).
 * - Focus & lỗi: `border-action-primary`, `ring-focus-ring`, `border-status-danger-border`.
 * - Chữ & placeholder: `text-fg-primary`, `placeholder:text-fg-muted`.
 */

import { forwardRef, type TextareaHTMLAttributes } from 'react'
import { cn } from '@/utils/cn'
import { useFormField } from './Form'

/**
 * Props đầu vào cho component `Textarea`.
 * Kế thừa toàn bộ thuộc tính HTML gốc của `<textarea>`.
 *
 * @property error - Cờ `boolean` hoặc chuỗi báo lỗi; khi truthy sẽ bật viền đỏ và `aria-invalid="true"`. Nội dung chữ của lỗi được hiển thị bởi `<FormField error={...}>`.
 */
export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> { error?: boolean | string }

/**
 * Component `Textarea` hỗ trợ `forwardRef` tới thẻ `<textarea>`.
 *
 * Hành vi đặc biệt & a11y:
 * - Mặc định hiển thị `rows = 3`.
 * - Tự động kế thừa `id`, `hasError`, `disabled`, `required` và `aria-describedby` (`errorId` hoặc `hintId`) từ `<FormField>` bao ngoài.
 * - Gán `aria-invalid={hasErr || undefined}` để bỏ hẳn thuộc tính này khỏi DOM khi ô nhập hợp lệ.
 */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ id, error, disabled, required, className, rows = 3, ...props }, ref) => {
    // Lấy thông tin trường từ `<FormField>` gần nhất (nếu có).
    const field = useFormField()
    // Prop trực tiếp trên `Textarea` luôn được ưu tiên trước giá trị kế thừa từ context.
    const hasErr = Boolean(error ?? field?.hasError)
    const isDis = disabled ?? field?.disabled ?? false
    return (
      <textarea
        ref={ref}
        id={id ?? field?.id}
        rows={rows}
        disabled={isDis}
        required={required ?? field?.required}
        // Không ghi `aria-invalid="false"` khi không có lỗi; chỉ bật khi `hasErr === true`.
        aria-invalid={hasErr || undefined}
        aria-describedby={field ? (field.hasError ? field.errorId : field.hintId) : undefined}
        className={cn(
          'w-full rounded-xl border bg-surface-card px-3.5 py-2.5 text-sm text-fg-primary outline-hidden transition-all placeholder:text-fg-muted focus:ring-2 focus:ring-offset-1 disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:opacity-50',
          hasErr ? 'border-status-danger-border focus:ring-status-danger-border' : 'border-line-subtle focus:border-action-primary focus:ring-focus-ring',
          className
        )}
        {...props}
      />
    )
  }
)
// Gán `displayName` phục vụ theo dõi trong React DevTools.
Textarea.displayName = 'Textarea'
