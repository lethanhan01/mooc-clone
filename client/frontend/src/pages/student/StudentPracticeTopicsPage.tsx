import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Card } from '@/components/ui/Card'
import { Form, FormField } from '@/components/ui/Form'
import { Select } from '@/components/ui/Select'
import { Input } from '@/components/ui/Input'
import { ButtonLink, SubmitButton } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { useQuestionsListQuery, useStartAttemptMutation } from '@/api'
import { useExamStore } from '@/store'
import { extractInitialAnswersFromAttempt } from '@/components/exam/exam-session.utils'
import { toast } from '@/utils/toast'

const DIFFS = [
  { value: 'MIXED', label: 'Hỗn hợp' },
  { value: 'EASY', label: 'Dễ (EASY)' },
  { value: 'MEDIUM', label: 'Trung bình (MEDIUM)' },
  { value: 'HARD', label: 'Khó (HARD)' },
]

export default function StudentPracticeTopicsPage() {
  const { data: allQuestions = [], isLoading: isQuestionsLoading } = useQuestionsListQuery()
  const startAttemptMutation = useStartAttemptMutation()
  const startSession = useExamStore((s) => s.startSession)
  const navigate = useNavigate()

  const availableTopics = useMemo(
    () => Array.from(new Set(allQuestions.map((q) => q.topic).filter(Boolean))),
    [allQuestions]
  )

  const [topic, setTopic] = useState<string>('ALL')
  const [difficulty, setDifficulty] = useState<string>('MIXED')
  const [count, setCount] = useState(5)
  const [loading, setLoading] = useState(false)
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})

  useEffect(() => {
    if (topic === 'ALL' && availableTopics.length > 0) {
      setTopic(availableTopics[0])
    }
  }, [availableTopics, topic])

  async function handleStart() {
    const next: Record<string, string> = {}
    if (!topic) next.topic = 'Vui lòng chọn chủ đề luyện tập'
    if (count < 1 || count > 20) next.count = 'Số câu hỏi từ 1 đến 20'
    if (Object.keys(next).length > 0) {
      setErrors(next)
      return
    }

    setLoading(true)
    try {
      const attempt = await startAttemptMutation.mutateAsync({
        mode: 'PRACTICE',
        topic: topic === 'ALL' ? '' : topic,
        difficulty: difficulty === 'MIXED' ? '' : difficulty,
        questionCount: count,
        durationSeconds: count * 120,
      })
      const hydrated = extractInitialAnswersFromAttempt(attempt)
      startSession({
        attemptId: attempt.attemptId,
        roomCode: 'PRACTICE',
        durationSeconds: attempt.durationSeconds ?? count * 120,
        remainingSeconds: attempt.remainingSeconds,
        endsAt: attempt.deadlineAt,
        serverNow: attempt.serverNow,
        ...hydrated,
      })
      sessionStorage.setItem('mooc-practice-meta', JSON.stringify({ topic, difficulty, count }))
      toast.success('Bắt đầu phiên luyện tập')
      navigate('/student/practice/exam')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể khởi tạo phiên luyện tập')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <header className="space-y-1">
        <Heading level={1} className="text-2xl font-extrabold">
          Luyện tập theo chủ đề
        </Heading>
        <Text size="sm" tone="muted">
          Chọn chủ đề, độ khó và số câu hỏi trực tiếp từ ngân hàng câu hỏi SQLite
        </Text>
      </header>

      <Card as="section" className="rounded-2xl border-line-subtle bg-surface p-6 shadow-card">
        <Form onSubmit={handleStart} noValidate className="space-y-4">
          <FormField id="prac-topic" label="Chủ đề kiến thức" error={errors.topic} required>
            <Select
              id="prac-topic"
              value={topic}
              onValueChange={(v) => {
                setTopic(v)
                setErrors((p) => ({ ...p, topic: undefined }))
              }}
              placeholder={isQuestionsLoading ? 'Đang tải chủ đề...' : 'Chọn chủ đề'}
              options={[
                { value: 'ALL', label: 'Tổng hợp tất cả chủ đề' },
                ...availableTopics.map((t) => ({ value: t, label: t })),
              ]}
            />
          </FormField>

          <FormField id="prac-diff" label="Mức độ khó" required>
            <Select
              id="prac-diff"
              value={difficulty}
              onValueChange={(v) => setDifficulty(v)}
              placeholder="Độ khó"
              options={DIFFS.map((d) => ({ value: d.value, label: d.label }))}
            />
          </FormField>

          <FormField id="prac-count" label="Số lượng câu hỏi (1 - 20)" error={errors.count} required>
            <Input
              id="prac-count"
              type="number"
              min={1}
              max={20}
              value={String(count)}
              onChange={(e) => {
                setCount(Number(e.target.value) || 0)
                setErrors((p) => ({ ...p, count: undefined }))
              }}
            />
          </FormField>

          <footer className="flex flex-col gap-3 pt-2 sm:flex-row sm:justify-between">
            <ButtonLink to="/student/dashboard" variant="outline">
              Quay lại
            </ButtonLink>
            <SubmitButton loading={loading} variant="primary" disabled={availableTopics.length === 0 && !isQuestionsLoading}>
              Bắt đầu luyện tập »
            </SubmitButton>
          </footer>
        </Form>
      </Card>
    </div>
  )
}
