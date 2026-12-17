import { useEffect } from 'react'
import { Card } from '@/components/ui/data-display'
import { Heading, Text } from '@/components/ui/typography'
import { useExamStore } from '@/stores/examStore'
import type { AttemptResultResponse } from '@/types'

/** Xóa phiên làm bài đang lưu trong examStore khi đã xem trang kết quả đã nộp. */
export function useClearCompletedExamSession(result?: AttemptResultResponse) {
  const storeAttemptId = useExamStore((s) => s.activeAttemptId)
  const clearSession = useExamStore((s) => s.clearSession)

  useEffect(() => {
    if (result && result.status !== 'IN_PROGRESS' && storeAttemptId === result.attemptId) {
      clearSession()
    }
  }, [result, storeAttemptId, clearSession])
}

export function InfoRow({ label, value }: Readonly<{ label: string; value: string }>) {
  return (
    <p className="m-0 grid grid-cols-1 gap-1 border-b border-line-subtle px-3 py-3 text-sm odd:bg-surface-sunken sm:grid-cols-[220px_1fr] sm:gap-4">
      <span className="font-medium text-fg-secondary">{label}</span>
      <span className="text-fg-primary">{value}</span>
    </p>
  )
}

/** Khối hiển thị số câu/điểm chấm tự động dùng chung cho kết quả thi và luyện tập. */
export function AutoGradedScoreCard({
  result,
  isLoading = false,
  showScoreRow = false,
}: Readonly<{
  result?: AttemptResultResponse | null
  isLoading?: boolean
  showScoreRow?: boolean
}>) {
  return (
    <Card as="section" className="overflow-hidden border border-line-subtle bg-surface-card p-0 shadow-none">
      <Heading level={2} className="border-b border-line-subtle bg-surface-sunken px-3 py-2 text-sm font-bold text-action-primary">
        Các câu chấm điểm tự động
      </Heading>
      {isLoading ? (
        <Text size="sm" tone="muted" className="block p-3">
          Đang tải kết quả từ máy chủ…
        </Text>
      ) : !result ? (
        <Text size="sm" tone="muted" className="block p-3">
          Chưa có dữ liệu kết quả cho lượt thi này.
        </Text>
      ) : (
        <>
          {showScoreRow ? (
            <InfoRow label="Điểm số (thang 10)" value={`${result.score10.toFixed(1)} / 10 (${result.correctPercent.toFixed(1)}%)`} />
          ) : null}
          <InfoRow label="Tổng số câu hỏi" value={String(result.totalQuestions)} />
          <InfoRow label="Tổng số câu đã trả lời" value={String(result.answeredCount)} />
          <InfoRow label="Tổng số câu trả lời đúng" value={String(result.correctCount)} />
        </>
      )}
    </Card>
  )
}
