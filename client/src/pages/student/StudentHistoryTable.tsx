/**
 * @file StudentHistoryTable.tsx
 * @route Không phải route độc lập; được `StudentHistoryPage` (`/student/history`) sử dụng.
 * @description Bảng hiển thị lịch sử các lượt thi chính thức (`EXAM`) và luyện tập (`PRACTICE`)
 * của học sinh, bao gồm chế độ, môn học, thời gian, số câu đúng/tỷ lệ `%`, điểm thang 10,
 * trạng thái lượt làm và nút dẫn tới trang tóm tắt kết quả.
 *
 * Luồng giao tiếp & trạng thái:
 * - Không gọi API hay mutation trực tiếp; nhận `rows` và `isLoading` từ component cha.
 * - Không lắng nghe sự kiện realtime.
 */
import { BookOpen } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/Table'
import { ButtonLink } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { VStack } from '@/components/ui/Layout'
import { Heading, Text } from '@/components/ui/Typography'
import type { Tone } from '@/utils/tone-styles'
import type { AttemptHistoryItem } from '@/types'
import { formatDateTime } from '@/utils/date'

/**
 * Bảng ánh xạ mã trạng thái lượt làm bài từ server sang nhãn tiếng Việt hiển thị trên UI.
 */
const STATUS_LABELS: Record<string, string> = {
  SUBMITTED: 'Đã nộp',
  AUTO_SUBMITTED: 'Tự động nộp',
  TIMED_OUT: 'Hết giờ',
  IN_PROGRESS: 'Đang làm',
  ABANDONED: 'Vắng thi / Vào muộn',
}

/**
 * Chuyển đổi mã trạng thái lượt làm bài sang nhãn tiếng Việt.
 *
 * @param status - Chuỗi trạng thái từ server (không phân biệt hoa/thường).
 * @returns Nhãn tiếng Việt tương ứng; nếu là mã lạ thì giữ nguyên chuỗi gốc.
 */
const attemptStatusLabel = (status: string) => STATUS_LABELS[status.toUpperCase()] ?? status

/**
 * Chọn tông màu (`Tone`) của badge điểm số theo thang điểm 10.
 *
 * @param s - Điểm số trên thang 10 (`score10`).
 * @returns `'success'` nếu `>= 8`, `'warning'` nếu `>= 5`, ngược lại `'danger'`.
 */
const scoreTone = (s: number): Tone => (s >= 8 ? 'success' : s >= 5 ? 'warning' : 'danger')

/**
 * Chọn tông màu (`Tone`) của badge trạng thái lượt làm bài.
 *
 * @param status - Chuỗi trạng thái lượt làm từ server.
 * @returns `'success'` cho đã nộp/tự nộp, `'info'` cho đang làm, `'warning'` cho hết giờ,
 * và `'neutral'` cho các trạng thái còn lại (ví dụ: `'ABANDONED'`).
 */
function statusTone(status: string): Tone {
  // Chuẩn hóa chữ hoa để so khớp ổn định
  const s = status.toUpperCase()
  if (s === 'SUBMITTED' || s === 'AUTO_SUBMITTED') return 'success'
  if (s === 'IN_PROGRESS') return 'info'
  if (s === 'ABANDONED') return 'danger'
  return s === 'TIMED_OUT' ? 'warning' : 'neutral'
}

/**
 * Tạo đường dẫn mở trang tóm tắt kết quả cho một lượt làm bài.
 *
 * @param a - Phần tử lịch sử `AttemptHistoryItem`.
 * @returns URL `/student/rooms/<roomId hoặc 'PRACTICE'>/summary?attemptId=<attemptId>`.
 */
const reviewHref = (a: AttemptHistoryItem) =>
  `/student/rooms/${a.roomId ?? 'PRACTICE'}/summary?attemptId=${a.attemptId}`

/**
 * Component bảng hiển thị danh sách lịch sử làm bài của học sinh.
 *
 * @param props.rows - Mảng các lượt làm bài đã nhận từ server.
 * @param props.isLoading - Cờ báo đang tải dữ liệu từ server.
 * @returns Thẻ chứa tiêu đề kèm tổng số dòng (`rows.length`), và một trong ba giao diện:
 * thông báo đang tải, `EmptyState` (khi chưa có bài nào), hoặc bảng `<Table>` 8 cột.
 */
export function StudentHistoryTable({ rows, isLoading }: Readonly<{
  rows: AttemptHistoryItem[]; isLoading: boolean
}>) {
  return (
    <Card as="section">
      {/* Tiêu đề bảng kèm tổng số bản ghi lịch sử hiện có */}
      <Heading level={2} size="sm" className="mb-4">Lịch sử bài thi & kết quả điểm ({rows.length})</Heading>
      {/* Ba nhánh hiển thị: đang tải -> trống -> bảng dữ liệu */}
      {isLoading ? (
        <VStack align="center" justify="center" className="py-10"><Text tone="muted" size="sm">Đang tải dữ liệu lịch sử làm bài...</Text></VStack>
      ) : rows.length === 0 ? (
        <EmptyState icon={<BookOpen className="h-6 w-6" />} title="Chưa có lịch sử làm bài" description="Bạn chưa hoàn thành bài thi hoặc bài luyện tập nào." action={<ButtonLink to="/student/dashboard">Về khóa học của tôi</ButtonLink>} />
      ) : (
        <Table>
          {/* Hàng tiêu đề 8 cột của bảng lịch sử làm bài */}
          <TableHeader><TableRow><TableHead>Mã / Chế độ</TableHead><TableHead>Tên bài thi / Luyện tập</TableHead><TableHead>Môn học</TableHead><TableHead>Thời gian nộp</TableHead><TableHead>Số câu đúng</TableHead><TableHead>Điểm thi</TableHead><TableHead>Trạng thái</TableHead><TableHead>Chi tiết</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.map((a) => (
              <TableRow key={a.attemptId}>
                {/* Cột phân loại chế độ (Thi chính thức / Luyện tập) kèm mã phòng nếu có */}
                <TableCell>
                  <VStack gap={1}>
                    <Badge tone={a.mode === 'EXAM' ? 'info' : 'accent'}>{a.mode === 'EXAM' ? 'Thi chính thức' : 'Luyện tập'}</Badge>
                    {a.roomId ? <Text size="xs" className="font-mono text-fg-muted">#{a.roomId}</Text> : null}
                  </VStack>
                </TableCell>
                <TableCell><Text className="font-medium text-fg-primary">{a.roomName}</Text></TableCell>
                <TableCell>
                  <div className="text-sm font-medium text-fg-primary">{a.subjectCode || a.subject || '—'}</div>
                  {a.subjectCode && a.subject ? <div className="text-xs text-fg-muted">{a.subject}</div> : null}
                </TableCell>
                {/* Ưu tiên thời điểm nộp (`submittedAt`); nếu lượt chưa nộp thì dùng thời điểm bắt đầu (`startedAt`) */}
                <TableCell><Text size="sm" tone="muted">{formatDateTime(a.submittedAt ?? a.startedAt)}</Text></TableCell>
                {/* Số câu đúng / tổng số câu kèm phần trăm làm tròn nguyên */}
                <TableCell><Text size="sm" className="font-medium text-fg-primary">{a.correctCount}/{a.totalQuestions} ({a.correctPercent.toFixed(0)}%)</Text></TableCell>
                {/* Điểm thang 10 hiển thị 2 chữ số thập phân với màu theo ngưỡng >= 8 / >= 5 / < 5 */}
                <TableCell><Badge tone={scoreTone(a.score10)}>{a.score10.toFixed(2)} / 10</Badge></TableCell>
                {/* Nhãn và màu sắc trạng thái nộp bài */}
                <TableCell><Badge tone={statusTone(a.status)}>{attemptStatusLabel(a.status)}</Badge></TableCell>
                {/* Nút "Xem lại" điều hướng sang trang summary; SV vắng thi không có đề nên không xem lại */}
                <TableCell>
                  {a.status.toUpperCase() === 'ABANDONED' ? (
                    <Text size="xs" tone="muted">Không tham gia</Text>
                  ) : (
                    <ButtonLink to={reviewHref(a)} variant="outline" size="sm">Xem lại</ButtonLink>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  )
}
