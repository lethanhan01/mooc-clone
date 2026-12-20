/**
 * @file CourseCard.tsx
 * @description Thẻ hiển thị tóm tắt một khóa học ở phía sinh viên (tên môn, khoa/mã lớp, trạng thái và nút điều hướng).
 *
 * Thư viện nền:
 * - Không dùng Radix UI hay CVA; xây dựng bằng React + Tailwind CSS từ các UI primitive nội bộ (`Card`, `Button`, `ButtonLink`, `Heading`, `Text`).
 * - Icon từ `lucide-react` (`Building2`, `CalendarDays`, `Settings`).
 *
 * Design tokens sử dụng chung:
 * - Bề mặt & viền: `bg-surface-card`, `border-line-subtle`.
 * - Màu hành động & nhấn: `bg-action-primary-soft`, `text-action-primary`.
 * - Màu chữ: `text-fg-primary`, `text-fg-muted`.
 */

import { Building2, CalendarDays, Settings } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'

/**
 * Props đầu vào cho component `CourseCard`.
 *
 * @property title - Tên đầy đủ của khóa học (hiển thị bằng thẻ tiêu đề cấp 2 `Heading level={2}`).
 * @property department - Tên khoa/viện phụ trách. Nếu truyền chuỗi rỗng, thẻ chỉ hiển thị `code` để tránh thừa dấu `·`.
 * @property code - Mã khóa học/lớp học phần (vừa dùng làm nhãn trang trí trên ô ảnh đại diện bên trái, vừa ghép ở dòng mô tả).
 * @property statusLabel - Chuỗi mô tả trạng thái/thời gian khóa học (ví dụ: đang mở, học kỳ, ngày kết thúc).
 * @property ended - Cờ cho biết khóa học đã kết thúc hay chưa. Mặc định `false`; khi `true` nút hành động đổi nhãn thành `'Xem khóa học cũ'`.
 * @property href - Đường dẫn đích (route nội bộ SPA) truyền vào `ButtonLink` khi bấm nút xem khóa học.
 * @property onSettingsClick - Callback tùy chọn mở cài đặt khóa học. Khi được truyền vào, thẻ sẽ hiện nút icon bánh răng kèm `aria-label="Cài đặt khóa học"`.
 */
export interface CourseCardProps {
  title: string
  department: string
  code: string
  statusLabel: string
  ended?: boolean
  href: string
  onSettingsClick?: () => void
}

/**
 * Hiển thị thẻ khóa học responsive (xếp dọc trên màn hình nhỏ, nằm ngang từ breakpoint `sm` trở lên).
 *
 * @param props - Đối tượng `Readonly<CourseCardProps>` (bọc `Readonly` để ngăn chỉnh sửa trực tiếp props trong thân hàm).
 * @returns Phần tử `<article>` được bọc bởi `Card`, gồm ô mã học phần trang trí, thông tin chính và nút điều hướng ở chân thẻ.
 *
 * Ghi chú kỹ thuật & a11y:
 * - `shadow-none` và `p-4 ... sm:p-5` ghi đè bóng đổ/padding mặc định của `Card` nhờ `tailwind-merge` bên trong `cn()`.
 * - Ô bên trái đặt `aria-hidden` vì mã môn đã có ở phần văn bản bên phải, tránh trình đọc màn hình đọc lặp 2 lần.
 * - Các icon trang trí (`Building2`, `CalendarDays`) cũng gắn `aria-hidden`.
 * - Nút cài đặt chỉ có icon nên bắt buộc có `aria-label="Cài đặt khóa học"` để đảm bảo khả năng tiếp cận.
 */
export function CourseCard({
  title,
  department,
  code,
  statusLabel,
  ended = false,
  href,
  onSettingsClick,
}: Readonly<CourseCardProps>) {
  return (
    <Card
      as="article"
      className="flex flex-col gap-4 border border-line-subtle bg-surface-card p-4 shadow-none sm:flex-row sm:items-stretch sm:gap-5 sm:p-5"
    >
      {/* Ô khối màu bên trái đóng vai trò ảnh bìa/thumbnail rút gọn chứa mã khóa học (ẩn khỏi trình đọc màn hình để tránh đọc trùng). */}
      <div
        className="flex h-28 w-full shrink-0 items-center justify-center rounded-lg bg-action-primary-soft text-center sm:h-auto sm:w-44"
        aria-hidden
      >
        <Text size="xs" className="px-2 font-semibold text-action-primary">
          {code}
        </Text>
      </div>

      {/* `min-w-0 flex-1` cho phép cột nội dung co lại và xuống dòng đúng trong flex container, tránh tràn ngang thẻ. */}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <header className="flex items-start justify-between gap-2">
          <Heading level={2} className="text-base font-bold text-fg-primary sm:text-lg">
            {title}
          </Heading>
          {/* Render có điều kiện bằng toán tử 3 ngôi `? (...) : null` để rõ ràng và tránh rủi ro render giá trị falsy. */}
          {onSettingsClick ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Cài đặt khóa học"
              onClick={onSettingsClick}
            >
              <Settings size={16} />
            </Button>
          ) : null}
        </header>

        {/* Dòng đơn vị phụ trách và mã môn: nếu `department` rỗng thì chỉ in `code`, không sinh dấu phân cách `·` thừa. */}
        <p className="m-0 flex items-center gap-2 text-sm text-fg-muted">
          <Building2 size={14} aria-hidden />
          <span>
            {department ? `${department} · ${code}` : code}
          </span>
        </p>
        {/* Dòng hiển thị trạng thái hoặc thời gian diễn ra khóa học. */}
        <p className="m-0 flex items-center gap-2 text-sm text-fg-muted">
          <CalendarDays size={14} aria-hidden />
          <span>{statusLabel}</span>
        </p>

        {/* `mt-auto` đẩy nút hành động xuống sát cạnh dưới của thẻ, giữ các thẻ cùng hàng thẳng nút nhau khi tiêu đề dài/ngắn khác nhau. */}
        <footer className="mt-auto pt-2">
          <ButtonLink to={href} variant="primary" size="sm">
            {ended ? 'Xem khóa học cũ' : 'Xem khóa học'}
          </ButtonLink>
        </footer>
      </div>
    </Card>
  )
}
