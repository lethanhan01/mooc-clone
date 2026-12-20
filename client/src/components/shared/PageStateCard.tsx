/**
 * @file PageStateCard.tsx
 * @description Thẻ hiển thị trạng thái đang tải (loading), dữ liệu rỗng (empty) hoặc thông báo lỗi
 * dùng chung cho các trang cần chờ dữ liệu từ máy chủ (ví dụ `ExamRunner` khi chưa có câu hỏi).
 */
import { ButtonLink } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Text } from '@/components/ui/Typography'

/**
 * Thuộc tính đầu vào cho component `PageStateCard`.
 */
export interface PageStateCardProps {
  /** Thông điệp trạng thái hiển thị căn giữa trong thẻ. */
  message: string
  /** Đường dẫn nút quay lại (nếu bỏ trống sẽ ẩn nút, thường dùng khi đang loading). */
  backTo?: string
  /** Nhãn trên nút quay lại; mặc định `'Quay lại'`. */
  backLabel?: string
}

/**
 * Thẻ trạng thái loading/empty dùng chung cho các trang cần tải dữ liệu từ máy chủ.
 *
 * @param props Các thuộc tính mô tả tại `PageStateCardProps`.
 * @returns JSX thẻ `Card` dạng `<section>` chứa thông điệp và nút `ButtonLink` tùy chọn.
 */
export function PageStateCard({ message, backTo, backLabel = 'Quay lại' }: Readonly<PageStateCardProps>) {
  return (
    <Card as="section" className="space-y-3 rounded-xl border border-line-subtle bg-surface-card p-6 text-center shadow-none">
      {/* Thông điệp trạng thái chính */}
      <Text tone="muted">{message}</Text>
      {/* Chỉ hiển thị nút điều hướng quay lại khi caller truyền đường dẫn backTo */}
      {backTo ? (
        <ButtonLink to={backTo} variant="outline" size="sm" className="mt-2">
          {backLabel}
        </ButtonLink>
      ) : null}
    </Card>
  )
}
