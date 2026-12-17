import { BookOpen } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/Table'
import { Button, ButtonLink } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Flex, VStack } from '@/components/ui/Layout'
import { Heading, Text } from '@/components/ui/Typography'
import type { Tone } from '@/utils/tone-styles'
import type { AttemptHistoryItem } from '@/types'
import { formatDateTime } from '@/utils/date'
import { ALL_SUBJECTS_VALUE, attemptStatusLabel } from './student-history.utils'

const scoreTone = (s: number): Tone => (s >= 8 ? 'success' : s >= 5 ? 'warning' : 'danger')
function statusTone(status: string): Tone {
  const s = status.toUpperCase()
  if (s === 'SUBMITTED' || s === 'AUTO_SUBMITTED') return 'success'
  if (s === 'IN_PROGRESS') return 'info'
  return s === 'TIMED_OUT' ? 'warning' : 'neutral'
}
const reviewHref = (a: AttemptHistoryItem) =>
  a.mode === 'EXAM' && a.roomCode ? `/student/rooms/${a.roomCode}/summary?attemptId=${a.attemptId}` : `/student/practice/result?attemptId=${a.attemptId}`

export function StudentHistoryTable({ rows, selectedSubject, isLoading, onClearSubject }: Readonly<{
  rows: AttemptHistoryItem[]; selectedSubject: string; isLoading: boolean; onClearSubject: () => void
}>) {
  const isFiltered = selectedSubject !== ALL_SUBJECTS_VALUE
  return (
    <Card as="section">
      <Flex align="center" justify="between" wrap="wrap" gap={2} className="mb-4">
        <Heading level={2} size="sm">Lịch sử bài thi & kết quả điểm ({rows.length})</Heading>
        {isFiltered ? (
          <Flex align="center" gap={2} wrap="wrap">
            <Badge tone="accent">Đang lọc: {selectedSubject}</Badge>
            <Button size="sm" variant="outline" onClick={onClearSubject}>Xem tất cả môn</Button>
          </Flex>
        ) : null}
      </Flex>
      {isLoading ? (
        <VStack align="center" justify="center" className="py-10"><Text tone="muted" size="sm">Đang tải dữ liệu lịch sử bài thi và biểu đồ...</Text></VStack>
      ) : rows.length === 0 ? (
        <EmptyState icon={<BookOpen className="h-6 w-6" />} title="Chưa có lịch sử làm bài" description="Bạn chưa hoàn thành bài thi hoặc bài luyện tập nào khớp với bộ lọc hiện tại." action={<ButtonLink to="/student/practice">Luyện tập ngay</ButtonLink>} />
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
                <TableCell>
                  <VStack gap={1}>
                    <Text size="sm" className="text-fg-secondary">{a.displaySubject || a.subject}</Text>
                    {a.isPartialSubjectScore ? <Text size="xs" tone="muted">Điểm phần môn trong đề tổng hợp ({a.score10.toFixed(2)}/10 toàn bài)</Text> : null}
                  </VStack>
                </TableCell>
                <TableCell><Text size="sm" tone="muted">{formatDateTime(a.submittedAt ?? a.startedAt)}</Text></TableCell>
                <TableCell><Text size="sm" className="font-medium text-fg-primary">{a.effectiveCorrectCount}/{a.effectiveTotalQuestions} ({a.effectivePercent.toFixed(0)}%)</Text></TableCell>
                <TableCell><Badge tone={scoreTone(a.effectiveScore10)}>{a.effectiveScore10.toFixed(2)} / 10</Badge></TableCell>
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
