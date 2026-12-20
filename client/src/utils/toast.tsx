/**
 * @file utils/toast.tsx
 * @description Bộ bao (wrapper) quanh thư viện `sonner` để chuẩn hóa giao diện thông báo nổi (toast) theo hệ màu `Tone`
 * của ứng dụng và chống hiển thị trùng lặp thông báo giống nhau trong thời gian ngắn.
 *
 * Cơ chế hoạt động:
 * - Dùng `sonnerToast.custom(...)` để render component `<NotificationToast />` thay vì style mặc định của sonner.
 * - Lưu dấu vết thời điểm hiển thị gần nhất trong `Map` `recent` để khử trùng lặp (deduplication) trong cửa sổ 1500ms
 *   khi người dùng bấm nhanh nhiều lần hoặc nhiều truy vấn lỗi cùng bắn ra một thông điệp giống hệt nhau.
 * - Xuất đối tượng `toast` giữ đầy đủ helper tiện dụng (`success`, `error`, `danger`, `warning`, `info`) và
 *   re-export các hàm gốc của sonner (`loading`, `dismiss`, `promise`, `custom`).
 */
import React from 'react'
import { toast as sonnerToast, type ExternalToast } from 'sonner'
import { CheckCircle2, AlertCircle, Info, AlertTriangle } from 'lucide-react'
import { NotificationToast } from '@/components/shared/NotificationUI'
import { Button } from '@/components/ui/Button'
import type { Tone } from './tone-styles'

/**
 * Kiểu tùy chọn mở rộng từ `ExternalToast` của sonner, bổ sung nút hành động tùy biến (`action`)
 * dùng handler click chuẩn React thay vì cấu hình mặc định của sonner.
 */
type ToastOptions = ExternalToast & {
  action?: { label: string; onClick: (event: React.MouseEvent<HTMLButtonElement>) => void }
}

/**
 * Bảng ánh xạ mặc định từ `Tone` ngữ nghĩa sang icon tương ứng của `lucide-react` (kích thước 16px).
 * `neutral` và `accent` không có icon mặc định nên dùng `Partial<Record<Tone, ...>>`.
 */
const ICONS: Partial<Record<Tone, React.ReactNode>> = {
  success: <CheckCircle2 size={16} />,
  danger: <AlertCircle size={16} />,
  warning: <AlertTriangle size={16} />,
  info: <Info size={16} />,
}

/**
 * Bộ nhớ đệm lưu cặp `key -> timestamp (ms)` của các toast vừa phát ra nhằm chống spam trùng lặp trong 1.5 giây.
 */
const recent = new Map<string, number>()

/**
 * Hàm lõi tạo và hiển thị một toast tùy biến qua `sonnerToast.custom`.
 *
 * Quy trình xử lý:
 * 1. Xác định khóa định danh `key`: ưu tiên `options.id` do caller truyền; nếu không có thì ghép `tone:message`.
 * 2. Chống trùng lặp (debounce nhẹ): nếu không có `id` tường minh và cùng `key` vừa hiện cách đây < 1500ms thì bỏ qua.
 * 3. Tách bỏ `description`, `className` và `action` khỏi `options` trước khi truyền phần còn lại (`rest`) cho sonner.
 * 4. Render `<NotificationToast />` với nút đóng (`onClose`) và nút hành động (`action`, bấm xong tự dismiss toast).
 *
 * Side-effect:
 * - Ghi timestamp vào `recent`.
 * - Gọi API toàn cục của `sonner` để thêm toast vào `<Toaster />` đã mount ở `App.tsx`.
 *
 * @param message - Nội dung thông báo (chuỗi hoặc ReactNode).
 * @param tone - Mức độ ngữ nghĩa (`success`, `danger`, `warning`, `info`, `neutral`, `accent`).
 * @param options - Các tùy chọn mở rộng của toast (`duration`, `id`, `icon`, `action`, `className`...).
 * @returns ID của toast trả về từ `sonnerToast.custom` hoặc `key` bị bỏ qua nếu trùng trong 1500ms.
 */
function showToast(message: React.ReactNode, tone: Tone, options?: ToastOptions) {
  // Tạo khóa nhận diện toast để phát hiện trùng lặp thông điệp trong khoảng thời gian ngắn
  const key = options?.id !== undefined ? String(options.id) : `${tone}:${String(message)}`
  const now = Date.now()
  const prev = recent.get(key)
  // Nếu caller không chỉ định id cụ thể và thông báo giống hệt vừa hiện < 1500ms thì bỏ qua để tránh chồng toast
  if (options?.id === undefined && prev && now - prev < 1500) return key
  recent.set(key, now)

  // Gắn thêm class marker `rogym-sonner-toast` để CSS trong globals.css xóa nền/viền mặc định của sonner
  const className = ['rogym-sonner-toast', options?.className].filter(Boolean).join(' ')
  // Loại bỏ `description` không dùng tới và tách `action`, `className` để không ghi đè sai lên props của sonner
  const { description: _d, className: _c, action, ...rest } = options ?? {}
  return sonnerToast.custom(
    (t) => (
      <NotificationToast
        tone={tone}
        message={message}
        icon={options?.icon || ICONS[tone]}
        action={
          action ? (
            <Button
              variant="link"
              tone="accent"
              size="sm"
              // Thực thi callback hành động xong tự đóng toast hiện tại
              onClick={(e) => { action.onClick(e); sonnerToast.dismiss(t) }}
              className="rogym-text-link rogym-text-link--accent text-sm font-semibold h-auto p-0"
            >
              {action.label}
            </Button>
          ) : undefined
        }
        onClose={() => sonnerToast.dismiss(t)}
      />
    ),
    // Mặc định tự ẩn sau 2000ms (2 giây) nếu người dùng không truyền duration riêng
    { ...rest, className, duration: options?.duration ?? 2000 }
  )
}

/**
 * Đối tượng API thông báo dùng chung trên toàn ứng dụng.
 *
 * Cách dùng:
 * - Gọi trực tiếp `toast('Thông tin')` -> tương đương `tone: 'info'`.
 * - Gọi theo mức độ: `toast.success(...)`, `toast.error(...)`, `toast.danger(...)`, `toast.warning(...)`, `toast.info(...)`.
 * - Ngoài ra kế thừa trực tiếp `loading`, `dismiss`, `promise`, `custom` từ `sonner`.
 */
export const toast = Object.assign((msg: React.ReactNode, opt?: ToastOptions) => showToast(msg, 'info', opt), {
  success: (msg: React.ReactNode, opt?: ToastOptions) => showToast(msg, 'success', opt),
  error: (msg: React.ReactNode, opt?: ToastOptions) => showToast(msg, 'danger', opt),
  danger: (msg: React.ReactNode, opt?: ToastOptions) => showToast(msg, 'danger', opt),
  warning: (msg: React.ReactNode, opt?: ToastOptions) => showToast(msg, 'warning', opt),
  info: (msg: React.ReactNode, opt?: ToastOptions) => showToast(msg, 'info', opt),
  loading: sonnerToast.loading,
  dismiss: sonnerToast.dismiss,
  promise: sonnerToast.promise,
  custom: sonnerToast.custom,
})
