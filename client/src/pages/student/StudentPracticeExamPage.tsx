import { useCallback, useEffect, useMemo, useRef } from 'react'
import { ExamRunner } from '@/components/exam/ExamRunner'
import { extractInitialAnswersFromAttempt } from '@/components/exam/exam-session.utils'
import { useAttemptResultQuery, useStartAttemptMutation } from '@/api'
import { useExamStore } from '@/store'
import { toast } from '@/utils/toast'

export default function StudentPracticeExamPage() {
  const startAttemptMutation = useStartAttemptMutation()
  const activeAttemptId = useExamStore((s) => s.activeAttemptId)
  const activeRoomCode = useExamStore((s) => s.activeRoomCode)
  const startSession = useExamStore((s) => s.startSession)

  const startedRef = useRef(false)
  const autoSubmittedRef = useRef(false)
  const hydratedRef = useRef<number | null>(null)

  const meta = useMemo(() => {
    try {
      const raw = sessionStorage.getItem('mooc-practice-meta')
      if (raw) return JSON.parse(raw) as { topic: string; difficulty: string; count: number }
    } catch {
      /* ignore */
    }
    return { topic: 'ALL', difficulty: 'MIXED', count: 5 }
  }, [])

  const practiceAttemptId =
    activeAttemptId && (!activeRoomCode || activeRoomCode === 'PRACTICE') ? activeAttemptId : null

  const { data: attemptData, isLoading } = useAttemptResultQuery(practiceAttemptId)
  const fallbackDuration = (meta.count || 5) * 120

  const resultUrlForAttempt = useCallback((id: number) => `/student/practice/result?attemptId=${id}`, [])

  useEffect(() => {
    if (practiceAttemptId || startedRef.current) return
    startedRef.current = true
    startAttemptMutation
      .mutateAsync({
        mode: 'PRACTICE',
        topic: meta.topic === 'ALL' ? '' : meta.topic,
        difficulty: meta.difficulty === 'MIXED' ? '' : meta.difficulty,
        questionCount: meta.count || 5,
        durationSeconds: fallbackDuration,
      })
      .then((res) => {
        const hydrated = extractInitialAnswersFromAttempt(res)
        startSession({
          attemptId: res.attemptId,
          roomCode: 'PRACTICE',
          durationSeconds: res.durationSeconds ?? fallbackDuration,
          remainingSeconds: res.remainingSeconds,
          endsAt: res.deadlineAt,
          serverNow: res.serverNow,
          ...hydrated,
        })
        hydratedRef.current = res.attemptId
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : 'Không thể khởi tạo phiên luyện tập')
      })
  }, [practiceAttemptId, startAttemptMutation, startSession, meta, fallbackDuration])

  return (
    <ExamRunner
      attemptId={practiceAttemptId}
      attemptData={attemptData}
      isLoading={isLoading}
      roomKey="PRACTICE"
      fallbackDurationSeconds={fallbackDuration}
      title={`Luyện tập · ${meta.topic === 'ALL' ? 'Tổng hợp' : meta.topic}`}
      badgeLabel="Luyện tập"
      badgeTone="info"
      badgeHint="Cùng giao diện thi chính thức — dữ liệu lưu trên SQLite máy chủ"
      loadingMessage="Đang chuẩn bị đề luyện tập từ ngân hàng câu hỏi…"
      backTo="/student/practice"
      backLabel="Chọn lại chủ đề"
      resultUrlForAttempt={resultUrlForAttempt}
      submitLabel="Nộp luyện tập"
      confirmTitle="Nộp bài luyện tập?"
      confirmVariant="primary"
      confirmLabel="Nộp bài"
      autoSubmitMessage="Hết thời gian luyện tập — bài đã được nộp"
      manualSubmitSuccessMessage="Đã nộp bài luyện tập"
      hydratedRef={hydratedRef}
      autoSubmittedRef={autoSubmittedRef}
    />
  )
}
