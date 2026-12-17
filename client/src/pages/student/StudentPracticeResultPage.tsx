import { useSearchParams } from 'react-router-dom'
import { CheckCircle2, Trophy, XCircle } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { StatCard } from '@/components/ui/StatCard'
import { ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { AutoGradedScoreCard, useClearCompletedExamSession } from '@/components/exam/AttemptSummaryParts'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { useAttemptResultQuery } from '@/api'
import { useExamStore } from '@/store'
import { formatDateTime } from '@/utils/date'

export default function StudentPracticeResultPage() {
  const [searchParams] = useSearchParams()
  const storeAttemptId = useExamStore((s) => s.activeAttemptId)
  const attemptId = searchParams.get('attemptId') || storeAttemptId
  const numericAttempt = attemptId && Number(attemptId) > 0 ? Number(attemptId) : undefined
  const { data: result, isLoading } = useAttemptResultQuery(numericAttempt)

  useClearCompletedExamSession(result)

  if (isLoading) {
    return <PageStateCard message="Đang chấm điểm và tổng hợp kết quả luyện tập..." />
  }

  if (!result) {
    return <PageStateCard message="Chưa có kết quả lượt luyện tập" backTo="/student/practice" backLabel="Bắt đầu luyện tập" />
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-2">
        <Badge tone="info" size="sm">
          Luyện tập
        </Badge>
        <Heading level={1} className="text-2xl font-extrabold">
          Số liệu bài làm
        </Heading>
        <Text size="sm" tone="muted">
          Lượt #{result.attemptId} · {formatDateTime(new Date(result.submittedAt ?? Date.now()))}
        </Text>
      </header>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3" aria-label="Tóm tắt điểm">
        <StatCard label="Điểm số" value={result.score10.toFixed(1)} icon={<Trophy size={20} />} hint="/ 10" />
        <StatCard
          label="Số câu đúng"
          value={`${result.correctCount}/${result.totalQuestions}`}
          icon={<CheckCircle2 size={20} />}
          hint={`Đạt ${result.correctPercent.toFixed(1)}%`}
        />
        <StatCard
          label="Sai / Chưa trả lời"
          value={`${result.wrongCount} / ${result.unansweredCount}`}
          icon={<XCircle size={20} />}
        />
      </section>

      <AutoGradedScoreCard result={result} />

      <footer className="flex flex-wrap gap-2">
        <ButtonLink to="/student/practice" variant="primary">
          Luyện tập chủ đề tiếp theo
        </ButtonLink>
        <ButtonLink to="/student/dashboard" variant="outline">
          Về khóa học của tôi
        </ButtonLink>
      </footer>
    </div>
  )
}
