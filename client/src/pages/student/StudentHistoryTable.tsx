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

const STATUS_LABELS: Record<string, string> = {
  SUBMITTED: 'Đã nộp',
  AUTO_SUBMITTED: 'Tự động nộp',
  TIMED_OUT: 'Hết giờ',
  IN_PROGRESS: 'Đang làm',
  ABANDONED: 'Đã thoát',
}
const attemptStatusLabel = (status: string) => STATUS_LABELS[status.toUpperCase()] ?? status

const scoreTone = (s: number): Tone => (s >= 8 ? 'success' : s >= 5 ? 'warning' : 'danger')
function statusTone(status: string): Tone {
  const s = status.toUpperCase()
  if (s === 'SUBMITTED' || s === 'AUTO_SUBMITTED') return 'success'
  if (s === 'IN_PROGRESS') return 'info'
  return s === 'TIMED_OUT' ? 'warning' : 'neutral'
}
const reviewHref = (a: AttemptHistoryItem) =>
  `/student/rooms/${a.roomCode || 'PRACTICE'}/summary?attemptId=${a.attemptId}`

export function StudentHistoryTable({ rows, isLoading }: Readonly<{
  rows: AttemptHistoryItem[]; isLoading: boolean
}>) {
  return (
    <Card as="section">
      <Heading level={2} size="sm" className="mb-4">Lịch sử bài thi & kết quả điểm ({rows.length})</Heading>
      {isLoading ? (
        <VStack align="center" justify="center" className="py-10"><Text tone="muted" size="sm">Đang tải dữ liệu lịch sử làm bài...</Text></VStack>
      ) : rows.length === 0 ? (
        <EmptyState icon={<BookOpen className="h-6 w-6" />} title="Chưa có lịch sử làm bài" description="Bạn chưa hoàn thành bài thi hoặc bài luyện tập nào." action={<ButtonLink to="/student/dashboard">Về khóa học của tôi</ButtonLink>} />
      ) : (
        <Table>
          <TableHeader><TableRow><TableHead>Mã / Chế độ</TableHead><TableHead>Tên bài thi / Luyện tập</TableHead><TableHead>Môn học</TableHead><TableHead>Thời gian nộp</TableHead><TableHead>Số câu đúng</TableHead><TableHead>Điểm thi</TableHead><TableHead>Trạng thái</TableHead><TableHead>Chi tiết</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.map((a) => (
              <TableRow key={a.attemptId}>
                <TableCell>
                  <VStack gap={1}>
                    <Badge tone={a.mode === 'EXAM' ? 'info' : 'accent'}>{a.mode === 'EXAM' ? 'Thi chính thức' : 'Luyện tập'}</Badge>
                    {a.roomCode ? <Text size="xs" className="font-mono text-fg-muted">{a.roomCode}</Text> : null}
                  </VStack>
                </TableCell>
                <TableCell><Text className="font-medium text-fg-primary">{a.roomName}</Text></TableCell>
                <TableCell><Text size="sm" className="text-fg-secondary">{a.subject}</Text></TableCell>
                <TableCell><Text size="sm" tone="muted">{formatDateTime(a.submittedAt ?? a.startedAt)}</Text></TableCell>
                <TableCell><Text size="sm" className="font-medium text-fg-primary">{a.correctCount}/{a.totalQuestions} ({a.correctPercent.toFixed(0)}%)</Text></TableCell>
                <TableCell><Badge tone={scoreTone(a.score10)}>{a.score10.toFixed(2)} / 10</Badge></TableCell>
                <TableCell><Badge tone={statusTone(a.status)}>{attemptStatusLabel(a.status)}</Badge></TableCell>
                <TableCell><ButtonLink to={reviewHref(a)} variant="outline" size="sm">Xem lại</ButtonLink></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  )
}
