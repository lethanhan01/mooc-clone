import { useSearchParams, useParams } from 'react-router-dom'
import { Bookmark } from 'lucide-react'
import { Card } from '@/components/ui/data-display'
import { Button, ButtonLink } from '@/components/ui/actions'
import { Heading } from '@/components/ui/typography'
import { AutoGradedScoreCard, InfoRow, useClearCompletedExamSession } from '@/components/exam/AttemptSummaryParts'
import { useRoomDetailQuery, useAttemptResultQuery } from '@/hooks/queries'
import { useExamStore } from '@/stores/examStore'
import { useAuthStore } from '@/stores/authStore'
import { formatDateTime } from '@/utils/date'

export default function StudentExamSummaryPage() {
  const { roomId = '' } = useParams()
  const [searchParams] = useSearchParams()
  const storeAttemptId = useExamStore((s) => s.activeAttemptId)
  const attemptId = searchParams.get('attemptId') || storeAttemptId
  const user = useAuthStore((s) => s.user)

  const { data: room } = useRoomDetailQuery(roomId)
  const numericAttempt = attemptId && Number(attemptId) > 0 ? Number(attemptId) : undefined
  const { data: result, isLoading } = useAttemptResultQuery(numericAttempt)

  useClearCompletedExamSession(result)

  const title = room?.name ?? result?.roomName ?? 'Bài thi'
  const reportAt = result?.submittedAt ? formatDateTime(new Date(result.submittedAt)) : formatDateTime(new Date())

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <Heading level={1} className="text-2xl font-bold">
            Số liệu bài làm
          </Heading>
          <Button type="button" variant="ghost" size="sm" leftIcon={<Bookmark size={14} />} className="mt-1 px-0">
            Đánh dấu trang này
          </Button>
        </div>
        <ButtonLink to="/student/dashboard" variant="primary" size="sm">
          Báo cáo
        </ButtonLink>
      </header>

      <Card as="section" className="overflow-hidden border border-line-subtle bg-surface-card p-0 shadow-none">
        <Heading level={2} className="border-b border-line-subtle bg-surface-sunken px-3 py-2 text-sm font-bold text-action-primary">
          Thông tin
        </Heading>
        <InfoRow label="Họ tên" value={result?.displayName ?? user?.fullName ?? '—'} />
        <InfoRow label="Tên tài khoản" value={result?.username ?? user?.username ?? user?.email ?? '—'} />
        <InfoRow label="Email" value={user?.email ?? '—'} />
        <InfoRow label="Bài thi" value={title} />
      </Card>

      <AutoGradedScoreCard result={result} isLoading={isLoading} showScoreRow />

      <Card as="section" className="overflow-hidden border border-line-subtle bg-surface-card p-0 shadow-none">
        <Heading level={2} className="border-b border-line-subtle bg-surface-sunken px-3 py-2 text-sm font-bold text-action-primary">
          Ngày giờ báo cáo
        </Heading>
        <InfoRow label="Thời điểm" value={reportAt} />
      </Card>

      <footer className="flex flex-wrap gap-3">
        {numericAttempt ? (
          <ButtonLink to={`/student/rooms/${roomId}/review?attemptId=${numericAttempt}`} variant="primary" size="md">
            Xem lại đáp án
          </ButtonLink>
        ) : null}
        <ButtonLink to="/student/dashboard" variant="outline" size="md">
          Về khóa học của tôi
        </ButtonLink>
      </footer>
    </div>
  )
}
