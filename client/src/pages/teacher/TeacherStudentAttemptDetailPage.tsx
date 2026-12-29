/**
 * @file TeacherStudentAttemptDetailPage.tsx
 * @route `/teacher/rooms/:roomId/monitor/:attemptId`
 * @description Trang xem chi tiết từng câu Đúng / Sai / Bỏ trống của một thí sinh trong phòng thi phía Giáo viên.
 */
import { useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, MinusCircle, Trophy, XCircle } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { StatCard } from '@/components/ui/StatCard'
import { Heading, Text } from '@/components/ui/Typography'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { AttemptQuestionReviewCard, classifyAttemptQuestion, type QuestionOutcome } from '@/components/exam/AttemptQuestionReviewCard'
import { useAttemptResultQuery, useRoomDetailQuery } from '@/api'
import { formatDateTime } from '@/utils/date'
import { cn } from '@/utils/cn'

type DetailFilter = 'all' | QuestionOutcome

const STATUS_META: Record<string, { label: string; tone: 'accent' | 'info' | 'neutral' }> = {
  SUBMITTED: { label: 'Đã nộp bài', tone: 'accent' },
  AUTO_SUBMITTED: { label: 'Tự động thu bài', tone: 'accent' },
  IN_PROGRESS: { label: 'Đang làm bài', tone: 'info' },
}

const GRID_BTN: Record<QuestionOutcome, string> = {
  correct: 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700',
  wrong: 'border-rose-600 bg-rose-600 text-white hover:bg-rose-700',
  unanswered: 'border-line-default bg-white text-fg-secondary hover:border-action-primary',
}

/**
 * Trang chi tiết bài làm của từng sinh viên trong phòng thi dành cho Giáo viên.
 */
export default function TeacherStudentAttemptDetailPage() {
  const { roomId = '', attemptId = '' } = useParams()
  const backUrl = `/teacher/rooms/${roomId}/monitor`
  const [filter, setFilter] = useState<DetailFilter>('all')

  const { data: room, isLoading: isRoomLoading } = useRoomDetailQuery(roomId, { polling: false })
  const { data: result, isLoading: isResultLoading } = useAttemptResultQuery(attemptId)

  const items = useMemo(() => {
    if (!result) return []
    const answersMap = new Map(result.answers.map((ans) => [ans.questionId, ans]))
    return (result.questions ?? []).map((question, idx) => {
      const answer = answersMap.get(question.id)
      return { question, questionNumber: idx + 1, answer, ...classifyAttemptQuestion(question, answer) }
    })
  }, [result])

  if (isRoomLoading || isResultLoading) return <PageStateCard message="Đang tải chi tiết bài làm của sinh viên..." backTo={backUrl} backLabel="Quay lại bảng điểm" />
  if (String(room?.mode || '').toUpperCase() === 'PRACTICE' || result?.mode === 'PRACTICE') {
    return <PageStateCard message="Phòng luyện tập không hỗ trợ giám sát hoặc xem điểm của sinh viên." backTo="/teacher/rooms" backLabel="Quay lại danh sách" />
  }
  if (!result) return <PageStateCard message="Không tìm thấy kết quả bài làm của sinh viên." backTo={backUrl} backLabel="Quay lại bảng điểm" />
  if (result.roomId && Number(roomId) > 0 && result.roomId !== Number(roomId)) {
    return <PageStateCard message="Bài làm này không thuộc phòng thi hiện tại." backTo={backUrl} backLabel="Quay lại bảng điểm" />
  }
  if (result.status === 'IN_PROGRESS') {
    return <PageStateCard message="Sinh viên đang làm bài và chưa nộp nên chưa có kết quả chấm điểm chi tiết." backTo={backUrl} backLabel="Quay lại bảng điểm" />
  }

  // Đếm số câu theo từng trạng thái trong 1 lượt duyệt để làm nhãn bộ lọc.
  const counts = { correct: 0, wrong: 0, unanswered: 0 }
  items.forEach((it) => { counts[it.outcome]++ })
  const visibleItems = filter === 'all' ? items : items.filter((it) => it.outcome === filter)
  const statusMeta = STATUS_META[result.status] ?? { label: result.status, tone: 'neutral' as const }

  function jumpToQuestion(questionId: number, outcome: QuestionOutcome) {
    if (filter !== 'all' && filter !== outcome) setFilter('all')
    window.setTimeout(() => {
      document.getElementById(`review-question-${questionId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 0)
  }

  return (
    <div className="flex flex-col gap-6 pb-2">
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Heading level={1} className="text-xl font-extrabold sm:text-2xl">
              Bài làm · {result.displayName || result.username}
            </Heading>
            <Badge tone="neutral" size="sm">Thi chính thức</Badge>
            <Badge tone={statusMeta.tone} size="sm">{statusMeta.label}</Badge>
          </div>
          <Text size="sm" tone="muted">
            Tài khoản: <span className="font-mono">{result.username}</span> · Phòng #{roomId} ({room?.name ?? result.roomName ?? 'Phòng thi'})
            {result.submittedAt ? ` · Nộp lúc: ${formatDateTime(result.submittedAt)}` : ''}
          </Text>
        </div>
        <ButtonLink to={backUrl} variant="outline" size="sm" leftIcon={<ArrowLeft size={14} />}>Bảng điểm phòng</ButtonLink>
      </header>

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="Tóm tắt kết quả sinh viên">
        <StatCard label="Điểm số (thang 10)" value={result.score10.toFixed(1)} hint={`${result.correctPercent.toFixed(1)}% chính xác`} tone="accent" icon={<Trophy size={20} />} />
        <StatCard label="Số câu đúng" value={`${result.correctCount}/${result.totalQuestions}`} tone="success" icon={<CheckCircle2 size={20} />} />
        <StatCard label="Số câu sai" value={result.wrongCount} tone="danger" icon={<XCircle size={20} />} />
        <StatCard label="Bỏ trống" value={result.unansweredCount} tone="neutral" icon={<MinusCircle size={20} />} />
      </section>

      {result.topicBreakdowns && result.topicBreakdowns.length > 0 ? (
        <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
          <Heading level={2} className="mb-2.5 text-sm font-bold">Kết quả theo chủ đề</Heading>
          <div className="flex flex-wrap gap-2">
            {result.topicBreakdowns.map((tb) => (
              <Badge key={tb.topic} tone={tb.correctPercent >= 50 ? 'success' : 'warning'} size="sm">
                {tb.topic}: {tb.correctCount}/{tb.totalQuestions} đúng ({tb.correctPercent.toFixed(0)}%)
              </Badge>
            ))}
          </div>
        </Card>
      ) : null}

      <Card as="section" className="space-y-4 border border-line-subtle bg-surface-card p-4 shadow-none sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Heading level={2} className="text-sm font-bold">Lưới câu hỏi ({items.length} câu)</Heading>
          <div className="flex flex-wrap items-center gap-3 text-xs text-fg-muted">
            <span className="inline-flex items-center gap-1.5"><span className="inline-block h-3 w-3 rounded-[3px] bg-emerald-600" aria-hidden />Đúng ({counts.correct})</span>
            <span className="inline-flex items-center gap-1.5"><span className="inline-block h-3 w-3 rounded-[3px] bg-rose-600" aria-hidden />Sai ({counts.wrong})</span>
            <span className="inline-flex items-center gap-1.5"><span className="inline-block h-3 w-3 rounded-[3px] border border-line-default bg-white" aria-hidden />Bỏ trống ({counts.unanswered})</span>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {items.map((item) => (
            <button
              key={item.question.id}
              type="button"
              onClick={() => jumpToQuestion(item.question.id, item.outcome)}
              aria-label={`Câu ${item.questionNumber}`}
              className={cn(
                'flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-[4px] border px-2 text-xs font-semibold transition-colors',
                GRID_BTN[item.outcome],
                item.isFlagged && 'ring-2 ring-amber-400 ring-offset-1'
              )}
            >
              {item.questionNumber}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2 border-t border-line-subtle pt-3" role="tablist" aria-label="Lọc câu hỏi theo kết quả">
          {([
            { id: 'all', label: `Tất cả (${items.length})` },
            { id: 'correct', label: `Đúng (${counts.correct})` },
            { id: 'wrong', label: `Sai (${counts.wrong})` },
            { id: 'unanswered', label: `Bỏ trống (${counts.unanswered})` },
          ] as const).map((tab) => (
            <Button key={tab.id} type="button" size="sm" variant={filter === tab.id ? 'primary' : 'outline'} onClick={() => setFilter(tab.id)}>
              {tab.label}
            </Button>
          ))}
        </div>
      </Card>

      {visibleItems.length === 0 ? (
        <Card as="section" className="border border-line-subtle bg-surface-card p-8 text-center shadow-none">
          <Text size="sm" tone="muted">Không có câu hỏi nào thuộc mục đang lọc.</Text>
        </Card>
      ) : (
        <ol className="list-none space-y-4 p-0">
          {visibleItems.map((item) => (
            <li key={item.question.id} id={`review-question-${item.question.id}`} className="scroll-mt-24">
              <AttemptQuestionReviewCard question={item.question} questionNumber={item.questionNumber} answer={item.answer} wrongSelectionLabel=" (Sinh viên chọn)" showMetadata />
            </li>
          ))}
        </ol>
      )}

      <div className="flex justify-end">
        <ButtonLink to={backUrl} variant="primary" size="md" className="px-6">Quay lại</ButtonLink>
      </div>
    </div>
  )
}
