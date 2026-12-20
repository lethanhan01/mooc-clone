/**
 * @file Select.tsx
 * @description Component chọn một tùy chọn (dropdown select) xây dựng trên **Radix UI** (`Select` từ `radix-ui`), tích hợp `FormField` và xử lý đặc biệt cho giá trị chuỗi rỗng `''`.
 *
 * Thư viện nền:
 * - **Radix UI** (`Select as RadixSelect` từ gói `radix-ui`): hỗ trợ đầy đủ chuẩn WAI-ARIA listbox, điều hướng phím mũi tên, typeahead, `Escape`, click ngoài để đóng và định vị tự động qua Popper.
 * - Icon `Check`, `ChevronDown` từ `lucide-react`.
 * - Ngữ cảnh `useFormField()` từ `./Form` và hàm ghép class `cn()`.
 *
 * Design tokens sử dụng chung:
 * - Bề mặt & tầng nổi: `bg-surface-card`, `bg-surface-sunken` (disabled), `z-modal`, `shadow-card`.
 * - Viền & focus/lỗi: `border-line-subtle`, `border-action-primary`, `ring-focus-ring`, `border-status-danger-border`.
 * - Chữ & mục chọn: `text-fg-primary`, `text-fg-muted`, `bg-surface-card-hover`, `text-action-primary`.
 */

import { Select as RadixSelect } from 'radix-ui'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '@/utils/cn'
import { useFormField } from './Form'

/**
 * Giá trị sentinel nội bộ thay cho chuỗi rỗng `''`.
 * Lý do kỹ thuật: Radix UI Select cấm `<Select.Item value="">` (vì dành chuỗi rỗng cho trạng thái chưa chọn/placeholder).
 * Component sẽ mã hóa `''` -> `'__empty__'` khi đưa vào Radix và giải mã ngược `'__empty__'` -> `''` khi gọi `onValueChange`.
 */
const EMPTY_VAL = '__empty__'
/** Bảng kích thước đồng bộ chiều cao với `Input` (`sm`: 36px, `md`: 44px, `lg`: 48px). */
const SIZE_CLS = { sm: 'h-9 px-2.5 text-xs', md: 'h-11 px-3.5 text-sm', lg: 'h-12 px-4 text-base' }

/**
 * Cấu trúc một tùy chọn trong danh sách xổ xuống.
 * @property value - Giá trị định danh gửi về `onValueChange` (chấp nhận cả `''` nhờ cơ chế `EMPTY_VAL`).
 * @property label - Nhãn văn bản hiển thị cho người dùng.
 * @property disabled - Vô hiệu hóa riêng tùy chọn này nếu `true`.
 */
export interface SelectOption { value: string; label: string; disabled?: boolean }
/**
 * Props đầu vào cho component `Select`.
 *
 * @property id - ID HTML gắn lên nút Trigger (mặc định kế thừa `field?.id` từ `<FormField>`).
 * @property value - Giá trị controlled hiện tại.
 * @property defaultValue - Giá trị mặc định cho chế độ uncontrolled.
 * @property onValueChange - Callback nhận giá trị chuỗi đã giải mã (`'__empty__'` được đổi lại thành `''`).
 * @property options - Mảng các lựa chọn `SelectOption`. Mặc định `[]`.
 * @property placeholder - Văn bản gợi ý khi chưa chọn giá trị. Mặc định `'Chọn một tùy chọn...'`.
 * @property ariaLabel - Nhãn trợ năng gắn vào `aria-label` của Trigger (hữu ích khi dùng `Select` không kèm `<FormField label=...>`).
 * @property disabled - Vô hiệu hóa toàn bộ dropdown (kế thừa `field?.disabled` nếu không truyền).
 * @property required - Đánh dấu trường bắt buộc (kế thừa `field?.required` nếu không truyền).
 * @property clearable - Thuộc tính dự phòng trong type; lưu ý hiện CHƯA được tách ra hay xử lý trong phần render của component.
 * @property error - Cờ/chuỗi lỗi để bật viền đỏ (`border-status-danger-border`); nội dung lỗi do `<FormField>` hiển thị.
 * @property size - Thang kích thước (`'sm' | 'md' | 'lg'`). Mặc định `'md'`.
 * @property className - Class tùy chỉnh áp thêm lên `RadixSelect.Trigger`.
 */
export interface SelectProps {
  id?: string; value?: string; defaultValue?: string; onValueChange?: (value: string) => void
  options?: SelectOption[]; placeholder?: string; ariaLabel?: string; disabled?: boolean
  required?: boolean; clearable?: boolean; error?: boolean | string; size?: 'sm' | 'md' | 'lg'; className?: string
}

/**
 * Component `Select` dạng function component (`Readonly<SelectProps>`, chưa bọc `forwardRef`).
 *
 * @returns Cây `RadixSelect.Root` gồm nút `Trigger` và menu `Content` render qua `Portal` ở tầng `z-modal`.
 *
 * Hành vi đặc biệt:
 * - Đặt `z-modal` trên `Content` để danh sách xổ xuống vẫn nổi lên trên cả bên trong modal/dialog (`ConfirmDialog`...).
 * - Dùng `min-w-[var(--radix-select-trigger-width)]` để menu luôn rộng tối thiểu bằng đúng nút Trigger.
 * - Dùng `value !== undefined ? encode(value) : undefined` để giữ đúng chế độ uncontrolled khi không truyền `value`, đồng thời vẫn mã hóa được trường hợp controlled `value=""`.
 */
export function Select({ id, value, defaultValue, onValueChange, options = [], placeholder = 'Chọn một tùy chọn...', ariaLabel, disabled, required, error, size = 'md', className }: Readonly<SelectProps>) {
  // Đọc ngữ cảnh `FormField` để đồng bộ `id`, lỗi, `disabled` và `required`.
  const field = useFormField()
  const hasErr = Boolean(error ?? field?.hasError)
  const isDis = disabled ?? field?.disabled ?? false
  // Cặp hàm chuyển đổi hai chiều nhằm vượt ràng buộc cấm chuỗi rỗng `''` của Radix UI Select Item.
  const encode = (v: string) => (v === '' ? EMPTY_VAL : v)
  const decode = (v: string) => (v === EMPTY_VAL ? '' : v)

  return (
    <RadixSelect.Root value={value !== undefined ? encode(value) : undefined} defaultValue={defaultValue !== undefined ? encode(defaultValue) : undefined} onValueChange={(v) => onValueChange?.(decode(v))} disabled={isDis} required={required ?? field?.required}>
      {/* Nút Trigger hiển thị giá trị hiện tại; `data-no-sweep` tắt hiệu ứng quét màu toàn cục. */}
      <RadixSelect.Trigger
        id={id ?? field?.id}
        aria-label={ariaLabel}
        data-no-sweep
        className={cn(
          'inline-flex w-full items-center justify-between gap-2 rounded-xl border bg-surface-card text-left text-fg-primary outline-hidden transition-all focus:ring-2 focus:ring-offset-1 disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:opacity-50',
          hasErr ? 'border-status-danger-border focus:ring-status-danger-border' : 'border-line-subtle focus:border-action-primary focus:ring-focus-ring',
          SIZE_CLS[size], className
        )}
      >
        <RadixSelect.Value placeholder={placeholder} />
        <RadixSelect.Icon><ChevronDown size={15} className="shrink-0 text-fg-muted" /></RadixSelect.Icon>
      </RadixSelect.Trigger>
      {/* Đưa danh sách tùy chọn vào Portal để không bị cắt bởi `overflow-hidden` của container cha (như `Card`/`Table`). */}
      <RadixSelect.Portal>
        <RadixSelect.Content position="popper" sideOffset={4} className="z-modal max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-xl border border-line-subtle bg-surface-card p-1 text-fg-primary shadow-card">
          <RadixSelect.Viewport className="p-0.5">
            {options.map((opt) => (
              // Key dùng `opt.value || EMPTY_VAL` tránh trùng khóa rỗng; `data-[highlighted]` phủ cả hover lẫn phím mũi tên.
              <RadixSelect.Item key={opt.value || EMPTY_VAL} value={encode(opt.value)} disabled={opt.disabled} className="relative flex cursor-pointer select-none items-center rounded-lg py-2 pl-8 pr-3 text-sm text-fg-primary outline-hidden data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-surface-card-hover">
                {/* Chỗ đặt dấu tích `<Check>` cố định bên trái (khớp khoảng đệm `pl-8` của item). */}
                <span className="absolute left-2.5 flex h-4 w-4 items-center justify-center">
                  <RadixSelect.ItemIndicator><Check size={14} className="text-action-primary" /></RadixSelect.ItemIndicator>
                </span>
                <RadixSelect.ItemText>{opt.label}</RadixSelect.ItemText>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  )
}
