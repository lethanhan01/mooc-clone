/**
 * @file ExamShell.tsx
 * @description Khung bố cục (layout shell) dùng chung cho màn hình thi chính thức và luyện tập.
 *
 * Cấu trúc giao diện:
 * - Header dính đầu trang (`sticky top-0`): hiển thị tiêu đề phòng/bài, badge chế độ (thi/luyện tập),
 *   dòng phụ (ví dụ tiến độ đã Submit), đồng hồ đếm ngược và nút Nộp bài.
 * - Thân trang chia lưới responsive: trên mobile xếp 1 cột; từ breakpoint `lg` chia 2 cột gồm
 *   cột điều hướng câu hỏi cố định `248px` (`navigator`) và vùng nội dung chính (`children`).
 *
 * Luồng dữ liệu: component trình bày thuần túy (presentational), không tự giữ state hay gọi API;
 * mọi giá trị thời gian và callback đều do `ExamRunner` truyền xuống.
 */
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { cn } from '@/utils/cn'

/**
 * Thuộc tính đầu vào cho component khung màn hình làm bài `ExamShell`.
 */
export interface ExamShellProps {
  /** Tiêu đề chính của phòng thi hoặc phiên luyện tập. */
  title: string
  /** Dòng mô tả phụ ngay dưới tiêu đề (thường là "Đã Submit x/y câu"). */
  subtitle?: string
  /** Nhãn ngắn hiển thị bên cạnh tiêu đề (ví dụ: "Thi chính thức" hoặc "Luyện tập"). */
  badgeLabel?: string
  /** Tông màu của badge chế độ (`'accent'` hoặc `'info'`). */
  badgeTone?: 'accent' | 'info'
  /** Chuỗi thời gian còn lại đã được định dạng sẵn (ví dụ `"12:34"` hoặc `"Không giới hạn"`). */
  timerLabel: string
  /** Khi `true`, đồng hồ đổi sang màu cảnh báo đỏ (`text-status-danger-fg`) vì sắp hết giờ. */
  timerUrgent?: boolean
  /** Callback chạy khi người dùng bấm nút nộp bài trên thanh header. */
  onSubmitClick: () => void
  /** Chữ hiển thị trên nút nộp bài; mặc định `"Nộp bài"`. */
  submitLabel?: string
  /** Khối bảng điều hướng danh sách câu hỏi (thường là `<QuestionNavigator />`). */
  navigator: ReactNode
  /** Nội dung chính chứa banner offline (nếu có), danh sách câu hỏi và hộp thoại xác nhận. */
  children: ReactNode
  /** Class CSS bổ sung cho thẻ gốc nếu caller cần tùy biến. */
  className?: string
}

/**
 * Dựng khung layout chuẩn cho phiên làm bài thi/luyện tập với header sticky và lưới 2 cột.
 *
 * Điểm đáng chú ý về UX & Accessibility:
 * - Đồng hồ dùng `font-mono tabular-nums` để độ rộng từng chữ số bằng nhau, tránh giật layout mỗi giây.
 * - Đồng hồ gắn `aria-live="polite"` để trình đọc màn hình thông báo thay đổi mà không ngắt lời đột ngột.
 * - Nền header dùng `bg-surface-card/95 backdrop-blur` để nội dung cuộn bên dưới vẫn có chiều sâu thị giác.
 *
 * @param props Các thuộc tính mô tả tại `ExamShellProps`.
 * @returns JSX khung màn hình làm bài hoàn chỉnh.
 */
export function ExamShell({
  title,
  subtitle,
  badgeLabel,
  badgeTone = 'accent',
  timerLabel,
  timerUrgent = false,
  onSubmitClick,
  submitLabel = 'Nộp bài',
  navigator,
  children,
  className,
}: Readonly<ExamShellProps>) {
  return (
    <div className={cn('min-h-screen bg-surface-base', className)}>
      {/* Header cố định ở đỉnh viewport để luôn thấy đồng hồ và nút nộp bài khi cuộn */}
      <header className="sticky top-0 z-20 border-b border-line-subtle bg-surface-card/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          {/* Cụm bên trái: tiêu đề, badge phân biệt chế độ và dòng phụ tiến độ */}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Heading level={1} className="truncate text-base font-bold sm:text-lg">
                {title}
              </Heading>
              {/* Chỉ render badge khi được truyền nhãn */}
              {badgeLabel ? (
                <Badge tone={badgeTone} size="sm">
                  {badgeLabel}
                </Badge>
              ) : null}
            </div>
            {/* Chỉ render dòng phụ khi có subtitle */}
            {subtitle ? (
              <Text size="xs" tone="muted">
                {subtitle}
              </Text>
            ) : null}
          </div>

          {/* Cụm bên phải: đồng hồ đếm ngược và nút mở dialog xác nhận nộp bài */}
          <div className="flex items-center gap-3">
            <p
              className={cn(
                'm-0 font-mono text-xl font-extrabold tabular-nums',
                timerUrgent ? 'text-status-danger-fg' : 'text-action-primary'
              )}
              aria-live="polite"
            >
              {timerLabel}
            </p>
            <Button type="button" variant="danger" size="sm" onClick={onSubmitClick}>
              {submitLabel}
            </Button>
          </div>
        </div>
      </header>

      {/* Vùng thân: mobile 1 cột xếp dọc; desktop (lg+) gồm cột navigator 248px và vùng câu hỏi */}
      <div className="mx-auto grid max-w-6xl grid-cols-1 items-start gap-6 px-4 py-6 lg:grid-cols-[248px_1fr]">
        {navigator}
        <main className="min-w-0 rounded-xl border border-line-subtle bg-surface-card px-5 py-3 shadow-card sm:px-8">
          {children}
        </main>
      </div>
    </div>
  )
}
