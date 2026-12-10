import { BookOpen } from 'lucide-react'
import {
  Badge,
  Card,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/data-display'
import { Button, ButtonLink } from '@/components/ui/actions'
import { EmptyState } from '@/components/ui/feedback'
import { Flex, VStack } from '@/components/ui/layout'
import { Heading, Text } from '@/components/ui/typography'
import type { Tone } from '@/lib/variants'
import type { AttemptHistoryItem } from '@/types'
import { formatDateTime } from '@/utils/date'
import {
  ALL_SUBJECTS_VALUE,
  attemptStatusLabel,
  type FilteredHistoryRow,
} from './student-history.utils'

export interface StudentHistoryTableProps {
  rows: FilteredHistoryRow[]
  selectedSubject: string
  isLoading: boolean
  onClearSubject: () => void
}

function scoreBadgeTone(score10: number): Tone {
  if (score10 >= 8) return 'success'
  if (score10 >= 5) return 'warning'
  return 'danger'
}

function statusBadgeTone(status: string): Tone {
  switch (status.toUpperCase()) {
    case 'SUBMITTED':
    case 'AUTO_SUBMITTED':
      return 'success'
    case 'IN_PROGRESS':
      return 'info'
    case 'TIMED_OUT':
      return 'warning'
    default:
      return 'neutral'
  }
}

function reviewHref(attempt: AttemptHistoryItem): string {
  if (attempt.mode === 'EXAM' && attempt.roomCode) {
    return `/student/rooms/${attempt.roomCode}/summary?attemptId=${attempt.attemptId}`
  }
  return `/student/practice/result?attemptId=${attempt.attemptId}`
}

export function StudentHistoryTable({
  rows,
  selectedSubject,
  isLoading,
  onClearSubject,
}: Readonly<StudentHistoryTableProps>) {
  const isFilteredBySubject = selectedSubject !== ALL_SUBJECTS_VALUE

  return (
    <Card as="section">
      <Flex align="center" justify="between" wrap="wrap" gap={2} className="mb-4">
        <Heading level={2} size="sm">
          Lịch sử bài thi & kết quả điểm ({rows.length})
        </Heading>
        {isFilteredBySubject ? (
          <Flex align="center" gap={2} wrap="wrap">
            <Badge tone="accent">Đang lọc: {selectedSubject}</Badge>
            <Button size="sm" variant="outline" onClick={onClearSubject}>
              Xem tất cả môn
            </Button>
          </Flex>
        ) : null}
      </Flex>

      {isLoading ? (
        <VStack align="center" justify="center" className="py-10">
          <Text tone="muted" size="sm">
            Đang tải dữ liệu lịch sử bài thi và biểu đồ...
          </Text>
        </VStack>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<BookOpen className="h-6 w-6" />}
          title="Chưa có lịch sử làm bài"
          description="Bạn chưa hoàn thành bài thi hoặc bài luyện tập nào khớp với bộ lọc hiện tại."
          action={<ButtonLink to="/student/practice">Luyện tập ngay</ButtonLink>}
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Mã / Chế độ</TableHead>
              <TableHead>Tên bài thi / Luyện tập</TableHead>
              <TableHead>Môn học</TableHead>
              <TableHead>Thời gian nộp</TableHead>
              <TableHead>Số câu đúng</TableHead>
              <TableHead>Điểm thi</TableHead>
              <TableHead>Trạng thái</TableHead>
              <TableHead>Chi tiết</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.attempt.attemptId}>
                <TableCell>
                  <VStack gap={1}>
                    <Badge tone={row.attempt.mode === 'EXAM' ? 'info' : 'accent'}>
                      {row.attempt.mode === 'EXAM' ? 'Thi chính thức' : 'Luyện tập'}
                    </Badge>
                    {row.attempt.roomCode ? (
                      <Text size="xs" className="font-mono text-fg-muted">
                        {row.attempt.roomCode}
                      </Text>
                    ) : null}
                  </VStack>
                </TableCell>
                <TableCell>
                  <Text className="font-medium text-fg-primary">{row.attempt.roomName}</Text>
                </TableCell>
                <TableCell>
                  <VStack gap={1}>
                    <Text size="sm" className="text-fg-secondary">
                      {row.displaySubject}
                    </Text>
                    {row.isPartialSubjectScore ? (
                      <Text size="xs" tone="muted">
                        Điểm phần môn trong đề tổng hợp ({row.attempt.score10.toFixed(2)}/10 toàn bài)
                      </Text>
                    ) : null}
                  </VStack>
                </TableCell>
                <TableCell>
                  <Text size="sm" tone="muted">
                    {formatDateTime(row.attempt.submittedAt ?? row.attempt.startedAt)}
                  </Text>
                </TableCell>
                <TableCell>
                  <Text size="sm" className="font-medium text-fg-primary">
                    {row.effectiveCorrectCount}/{row.effectiveTotalQuestions} ({row.effectivePercent.toFixed(0)}%)
                  </Text>
                </TableCell>
                <TableCell>
                  <Badge tone={scoreBadgeTone(row.effectiveScore10)}>
                    {row.effectiveScore10.toFixed(2)} / 10
                  </Badge>
                </TableCell>
                <TableCell>
                  <Badge tone={statusBadgeTone(row.attempt.status)}>
                    {attemptStatusLabel(row.attempt.status)}
                  </Badge>
                </TableCell>
                <TableCell>
                  <ButtonLink to={reviewHref(row.attempt)} variant="outline" size="sm">
                    Xem lại
                  </ButtonLink>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  )
}
