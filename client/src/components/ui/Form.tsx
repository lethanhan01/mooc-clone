/**
 * @file Form.tsx
 * @description Bộ khung biểu mẫu gồm `Form`, `FormField`, `FormFieldContextValue` và hook `useFormField()` giúp tự động liên kết `id`, nhãn, trạng thái lỗi, gợi ý, `required` và `disabled` cho các ô nhập liệu con.
 *
 * Thư viện nền:
 * - React Context API (`createContext`, `useContext`, `useMemo`, `useId`, `forwardRef`) + Tailwind CSS thuần.
 * - Không phụ thuộc thư viện form ngoài (React Hook Form/Zod); giữ trung lập để dùng với mọi kiểu state.
 * - Ghép class qua `cn()` (`@/utils/cn`).
 *
 * Design tokens sử dụng chung:
 * - Nhãn trường: `text-fg-secondary`.
 * - Dấu bắt buộc & thông báo lỗi: `text-status-danger-fg`.
 * - Văn bản gợi ý (`hint`): `text-fg-dim`.
 */

import { createContext, forwardRef, useContext, useId, useMemo, type FormHTMLAttributes, type HTMLAttributes, type ReactNode } from 'react'
import { cn } from '@/utils/cn'

/**
 * Giá trị được `FormField` chia sẻ xuống các input con (`Input`, `Textarea`, `Select`, `Checkbox`) qua React Context.
 *
 * @property id - Mã định danh liên kết `<label htmlFor={id}>` với control nhập liệu.
 * @property errorId - Mã DOM của đoạn lỗi (`${id}-error`) để input gắn vào `aria-describedby`.
 * @property hintId - Mã DOM của đoạn gợi ý (`${id}-hint`) để input gắn vào `aria-describedby` khi chưa có lỗi.
 * @property hasError - Cờ boolean (`Boolean(error)`) cho biết trường hiện có lỗi hay không.
 * @property error - Nội dung lỗi gốc (nếu có).
 * @property required - Cờ trường bắt buộc nhập.
 * @property disabled - Cờ vô hiệu hóa trường nhập liệu.
 */
export interface FormFieldContextValue {
  id: string; errorId: string; hintId: string; hasError: boolean; error?: string | null; required?: boolean; disabled?: boolean
}
// Khởi tạo context mặc định `null` để các component input vẫn dùng độc lập ngoài `<FormField>` bình thường.
const FormFieldContext = createContext<FormFieldContextValue | null>(null)
/**
 * Hook đọc ngữ cảnh từ `<FormField>` gần nhất.
 * @returns `FormFieldContextValue` nếu nằm bên trong `FormField`, ngược lại trả về `null`.
 */
export const useFormField = () => useContext(FormFieldContext)

/**
 * Props đầu vào cho component `Form`.
 * Kế thừa toàn bộ thuộc tính HTML gốc của thẻ `<form>`.
 *
 * @property preventEnterSubmit - Khi `true`, chặn hành vi nhấn `Enter` tự submit form trên các thẻ `<input>` nhập văn bản (vẫn giữ nguyên cho nút, checkbox, radio và `<textarea>`). Mặc định `false`.
 */
export interface FormProps extends FormHTMLAttributes<HTMLFormElement> { preventEnterSubmit?: boolean }
/**
 * Component `<form>` chuẩn hóa hành vi SPA/Electron, hỗ trợ `forwardRef`.
 *
 * Hành vi đặc biệt:
 * - `noValidate = true` theo mặc định để tắt popup validate mặc định của trình duyệt, nhường chỗ cho lỗi inline tiếng Việt đồng bộ UI.
 * - Tự động đặt `role="form"` chỉ khi có `aria-label` hoặc `aria-labelledby` (đúng chuẩn ARIA landmark: tránh tạo form landmark vô danh).
 * - Luôn gọi `e.preventDefault()` trong `onSubmit` trước khi chạy callback nhằm ngăn trình duyệt tải lại trang.
 */
export const Form = forwardRef<HTMLFormElement, FormProps>(
  ({ children, className, noValidate = true, preventEnterSubmit = false, role, onKeyDown, onSubmit, ...props }, ref) => (
    <form
      ref={ref}
      className={cn(className)}
      noValidate={noValidate}
      // Chỉ gán landmark `role="form"` khi thẻ form đã có tên trợ năng (`aria-label`/`aria-labelledby`).
      role={role ?? (props['aria-label'] || props['aria-labelledby'] ? 'form' : undefined)}
      onKeyDown={(e) => {
        // Gọi handler của nơi sử dụng trước rồi mới kiểm tra chặn phím Enter.
        onKeyDown?.(e)
        // Chỉ chặn Enter trên `<input>` dạng văn bản/số... để không phá hành vi xuống dòng của `<textarea>` hay kích hoạt của nút/checkbox/radio.
        if (preventEnterSubmit && e.key === 'Enter' && (e.target as HTMLElement)?.tagName === 'INPUT') {
          const t = (e.target as HTMLInputElement).type?.toLowerCase()
          if (!['button', 'submit', 'reset', 'checkbox', 'radio'].includes(t)) e.preventDefault()
        }
      }}
      // Chặn reload trang mặc định của HTML form trong kiến trúc SPA/Electron.
      onSubmit={(e) => { e.preventDefault(); onSubmit?.(e) }}
      {...props}
    >{children}</form>
  )
)
Form.displayName = 'Form'

/**
 * Props đầu vào cho component `FormField`.
 *
 * @property label - Nhãn hiển thị phía trên ô nhập liệu.
 * @property required - Khi `true`, hiển thị dấu `*` đỏ (đánh dấu `aria-hidden="true"`) và truyền xuống context cho input con.
 * @property hint - Dòng gợi ý hướng dẫn nhập liệu (chỉ hiện khi không có `error`).
 * @property error - Thông điệp lỗi kiểm tra hợp lệ; khi có giá trị sẽ thay thế `hint` và gắn `role="alert"`.
 * @property id - ID tùy chỉnh cho control con (ưu tiên cao nhất).
 * @property htmlFor - ID liên kết nhãn thay thế khi không truyền `id` (ưu tiên nhì trước `useId()`).
 * @property fullWidth - Khi `true`, trường chiếm 100% chiều rộng (`w-full`). Mặc định `true`.
 * @property disabled - Vô hiệu hóa toàn bộ control con đọc từ `useFormField()`. Mặc định `false`.
 * @property children - Phần tử nhập liệu (`Input`, `Select`, `Textarea`, `Checkbox`...).
 */
export interface FormFieldProps extends HTMLAttributes<HTMLDivElement> {
  label?: ReactNode; required?: boolean; hint?: ReactNode; error?: string | null
  id?: string; htmlFor?: string; fullWidth?: boolean; disabled?: boolean; children: ReactNode
}
/**
 * Component bọc một trường nhập liệu kèm `label`, `hint`/`error` và cung cấp `FormFieldContext` cho control bên trong.
 *
 * Hành vi đặc biệt & a11y:
 * - Tự sinh cặp `errorId = `${id}-error`` và `hintId = `${id}-hint`` để input con gắn `aria-describedby`.
 * - Dùng `useMemo` giữ ổn định tham chiếu `ctx`, hạn chế re-render thừa cho control con khi props trường không đổi.
 * - Đoạn báo lỗi mang `role="alert"` giúp trình đọc màn hình đọc ngay khi lỗi xuất hiện.
 */
export const FormField = forwardRef<HTMLDivElement, FormFieldProps>(
  ({ label, required, hint, error, id: customId, htmlFor, fullWidth = true, disabled = false, className, children, ...props }, ref) => {
    // `useId()` tạo ID duy nhất ổn định giữa các lần render mà không lo trùng lặp trên trang.
    const genId = useId()
    const id = customId ?? htmlFor ?? genId
    // Sinh ID phụ để control con nối vào thuộc tính `aria-describedby`.
    const errorId = `${id}-error`
    const hintId = `${id}-hint`
    const hasError = Boolean(error)
    // Ghi nhớ (memoize) đối tượng context để chỉ tạo mới khi một trong các trường giá trị thay đổi.
    const ctx = useMemo(() => ({ id, errorId, hintId, hasError, error, required, disabled }), [id, errorId, hintId, hasError, error, required, disabled])

    return (
      <FormFieldContext.Provider value={ctx}>
        <div ref={ref} className={cn('flex flex-col gap-1.5', fullWidth && 'w-full', className)} {...props}>
          {label ? (
            <label htmlFor={id} className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-fg-secondary select-none">
              <span>{label}</span>
              {/* Ẩn dấu `*` khỏi trình đọc màn hình vì control con đã nhận thuộc tính `required` ngữ nghĩa riêng. */}
              {required ? <span className="font-bold text-status-danger-fg" aria-hidden="true">*</span> : null}
            </label>
          ) : null}
          {children}
          {/* Ưu tiên hiển thị lỗi (`role="alert"`) thay cho dòng gợi ý `hint` để người dùng thấy rõ lý do cần sửa. */}
          {error ? <p id={errorId} role="alert" className="text-xs font-medium text-status-danger-fg">{error}</p>
            : hint ? <p id={hintId} className="text-xs text-fg-dim">{hint}</p> : null}
        </div>
      </FormFieldContext.Provider>
    )
  }
)
FormField.displayName = 'FormField'
