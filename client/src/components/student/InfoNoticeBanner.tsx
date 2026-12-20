/**
 * @file InfoNoticeBanner.tsx
 * @description Hộp thông báo hướng dẫn có thể thu gọn/mở rộng và đóng lại dành cho giao diện sinh viên.
 *
 * Thư viện nền:
 * - React `useState` để quản lý trạng thái hiển thị cục bộ (không dùng Radix UI hay CVA).
 * - Tái sử dụng UI primitive nội bộ (`Card`, `Button`, `Heading`, `Text`) và icon `X` từ `lucide-react`.
 *
 * Design tokens sử dụng chung:
 * - Bề mặt & viền nhấn bên trái: `bg-surface-card`, `border-line-subtle`, `border-l-fg-primary`.
 */

import { useState } from 'react'
import { X } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'

/**
 * Props đầu vào cho component `InfoNoticeBanner`.
 *
 * @property title - Tiêu đề ngắn của hộp hướng dẫn (render bằng `Heading level={2}`).
 * @property children - Nội dung chi tiết của thông báo/hướng dẫn (có thể chứa văn bản, danh sách, liên kết...).
 * @property expandLabel - Nhãn hiển thị trên nút khi nội dung đang thu gọn. Mặc định `'Hiển thị đầy đủ'`.
 */
export interface InfoNoticeBannerProps {
  title: string
  children: React.ReactNode
  expandLabel?: string
}

/**
 * Component hiển thị banner hướng dẫn với 2 thao tác: đóng hoàn toàn và bật/tắt chế độ xem đầy đủ.
 *
 * @param props - Đối tượng `Readonly<InfoNoticeBannerProps>` tránh làm thay đổi props gốc.
 * @returns Phần tử `<section>` bọc bởi `Card`, hoặc `null` nếu người dùng đã bấm nút đóng.
 *
 * Hành vi đặc biệt & lưu ý bảo vệ đồ án:
 * - `open` và `expanded` chỉ lưu trong state bộ nhớ (`useState`), không lưu `localStorage`/server nên tải lại trang banner sẽ hiện lại.
 * - Khi đang thu gọn (`!expanded`), nội dung bị giới hạn chiều cao bằng CSS `max-h-24 overflow-hidden` (nhẹ, không cần đo DOM).
 * - Nút đóng đặt ở góc trên phải (`absolute top-2 right-2`), nên `header` chừa `pr-8` để tiêu đề không đè lên nút.
 * - Nút đóng chỉ có icon `X` nên có `aria-label="Đóng hướng dẫn"` hỗ trợ trình đọc màn hình.
 */
export function InfoNoticeBanner({
  title,
  children,
  expandLabel = 'Hiển thị đầy đủ',
}: Readonly<InfoNoticeBannerProps>) {
  // `open`: cờ kiểm soát việc hiện hay ẩn hẳn banner trong phiên mount hiện tại.
  const [open, setOpen] = useState(true)
  // `expanded`: cờ bật/tắt chiều cao đầy đủ của vùng nội dung `children`.
  const [expanded, setExpanded] = useState(false)

  // Trả về `null` (early return) để gỡ hẳn banner khỏi DOM khi đã đóng.
  if (!open) return null

  return (
    <Card
      as="section"
      className="relative border border-line-subtle border-l-4 border-l-fg-primary bg-surface-card p-4 shadow-none"
    >
      {/* Chừa khoảng đệm phải `pr-8` để chữ tiêu đề không chạm vào nút đóng `X` định vị tuyệt đối ở góc. */}
      <header className="mb-2 flex items-start justify-between gap-2 pr-8">
        <Heading level={2} className="text-sm font-bold">
          {title}
        </Heading>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="absolute top-2 right-2"
          aria-label="Đóng hướng dẫn"
          onClick={() => setOpen(false)}
        >
          <X size={16} />
        </Button>
      </header>
      {/* Khi chưa mở rộng, cắt chiều cao tối đa `max-h-24` bằng CSS để banner gọn gàng trên màn hình. */}
      <div className={expanded ? '' : 'max-h-24 overflow-hidden'}>{children}</div>
      {/* Dùng dạng cập nhật hàm `(v) => !v` để luôn đảo đúng trạng thái mới nhất của `expanded`. */}
      <footer className="mt-3 flex justify-end">
        <Button type="button" variant="primary" size="sm" onClick={() => setExpanded((v) => !v)}>
          {expanded ? 'Thu gọn' : expandLabel}
        </Button>
      </footer>
      {/* Chỉ hiện dòng nhắc rút gọn khi `!expanded`; dùng ternary `? (...) : null` để an toàn khi render có điều kiện. */}
      {!expanded ? (
        <Text size="xs" tone="muted" className="mt-1 block">
          Nội dung đã rút gọn — bấm hiển thị đầy đủ để đọc hết.
        </Text>
      ) : null}
    </Card>
  )
}
