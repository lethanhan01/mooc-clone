/**
 * @file Spinner.tsx
 * @description Tập component vòng xoay báo hiệu trạng thái đang tải (CSS `animate-spin`):
 * - `Spinner`: biểu tượng xoay cơ bản dùng nội tuyến trong nút hoặc khối nhỏ.
 * - `PageLoader`: căn giữa `Spinner` cho một vùng trang (mặc định cao tối thiểu `60vh`).
 * - `FullScreenLoader`: phủ toàn chiều cao màn hình `min-h-screen` khi chờ khởi tạo/lazy route.
 */
import { cn } from '@/utils/cn'

/**
 * Biểu tượng vòng tròn xoay bằng viền CSS (`border-t-transparent`) kế thừa màu chữ hiện tại (`border-current`).
 * Gắn `aria-hidden="true"` để tránh trình đọc màn hình đọc lặp khi đã có nhãn ở thẻ bọc ngoài.
 *
 * @param props.size Kích thước chiều rộng và chiều cao (px); mặc định `24`.
 * @param props.className Class CSS bổ sung (ví dụ đổi màu chữ/màu spinner).
 * @returns Thẻ `<span>` hiển thị vòng xoay.
 */
export function Spinner({ size = 24, className }: Readonly<{ size?: number; className?: string }>) {
  return <span aria-hidden="true" className={cn('inline-block shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent', className)} style={{ width: size, height: size }} />
}

/**
 * Khối chờ tải cấp trang, căn giữa `Spinner` bên trong thẻ ngữ nghĩa `<output aria-label="Đang tải...">`.
 *
 * @param props.className Class CSS bổ sung cho vùng chứa.
 * @param props.minHeight Chiều cao tối thiểu CSS; mặc định `'60vh'`.
 * @param props.size Đường kính `Spinner` (px); mặc định `36`.
 * @returns JSX thẻ `<output>` chứa `Spinner`.
 */
export function PageLoader({ className, minHeight = '60vh', size = 36 }: Readonly<{ className?: string; minHeight?: string; size?: number }>) {
  return <output aria-label="Đang tải..." className={cn('flex w-full items-center justify-center text-action-primary', className)} style={{ minHeight }}><Spinner size={size} /></output>
}

/**
 * Khối chờ tải toàn màn hình (`min-h-screen`, nền `bg-surface-base`, spinner `44px`),
 * thường dùng làm `fallback` cho `React.Suspense` ở mức ứng dụng.
 *
 * @returns JSX thẻ `<output>` chiếm trọn viewport.
 */
export function FullScreenLoader() {
  return <output aria-label="Đang tải..." className="flex min-h-screen w-full items-center justify-center bg-surface-base text-action-primary"><Spinner size={44} /></output>
}
