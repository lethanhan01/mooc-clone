/**
 * @file StudentExamSummaryPage.tsx
 * @route `/student/rooms/:roomId/summary?attemptId=<id>`
 * (nằm trong `ProtectedRoute(allowedRoles=['student'])` + `DashboardLayout`).
 * @description Trang tóm tắt kết quả / số liệu bài làm sau khi học sinh nộp bài thi hoặc luyện tập.
 *
 * Luồng giao tiếp & trạng thái:
 * - Query sử dụng:
 *   1. `useRoomDetailQuery(roomId === 'PRACTICE' ? '' : roomId, { polling: false })` -> lấy tên và trạng thái phòng.
 *   2. `useAttemptResultQuery(numericAttempt)` -> gửi `EXAM_SUBMIT_REQ` (`0x22`, `action: 'result'`)
 *      lấy điểm số (`score10`), phần trăm đúng (`correctPercent`), tổng câu/đã trả lời/câu đúng.
 * - Component con `AutoGradedScoreCard` chịu trách nhiệm hiển thị bảng điểm chấm tự động
 *   (điểm thang 10 kèm `%`, tổng số câu hỏi, số câu đã trả lời, số câu trả lời đúng).
 * - Side-effect: gọi `useClearCompletedExamSession(result)` để xóa phiên đã hoàn tất khỏi `useExamStore`.
 * - Sự kiện realtime: trang này không đăng ký broadcast/push nào.
 */
import { useState } from 'react'
import { useSearchParams, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading } from '@/components/ui/Typography'
import { AutoGradedScoreCard, InfoRow, useClearCompletedExamSession } from '@/components/exam/AttemptSummaryParts'
import { StudentAttemptLogPanel } from '@/components/exam/StudentAttemptLogPanel'
import { ReportIssueModal, type ReportIssueContext } from '@/components/shared/ReportIssueModal'
import { useRoomDetailQuery, useAttemptResultQuery } from '@/api'
import { useExamStore, useAuthStore } from '@/store'
import { formatDateTime } from '@/utils/date'

/**
 * Component trang báo cáo tóm tắt kết quả một lượt làm bài.
 *
 * @returns Các thẻ thông tin (thông tin học sinh/bài thi, bảng điểm `AutoGradedScoreCard`,
 * và thời điểm báo cáo nếu lượt thi đã nộp) cùng các nút xem lại đáp án và quay về danh sách khóa học.
 */
export default function StudentExamSummaryPage() {
  // Lấy `roomId` từ URL (`:roomId` có thể là số ID phòng hoặc chuỗi `'PRACTICE'`)
  const { roomId = '' } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const [reportCtx, setReportCtx] = useState<ReportIssueContext | null>(null)
  // Lấy `activeAttemptId` từ Zustand `useExamStore`
  const storeAttemptId = useExamStore((s) => s.activeAttemptId)
  // Ưu tiên `attemptId` từ query string `?attemptId=...`, fallback về store nếu vừa nộp xong
  const attemptId = searchParams.get('attemptId') || storeAttemptId
  const user = useAuthStore((s) => s.user)

  // Tải thông tin phòng thi (không polling; bỏ qua nếu là path giả `'PRACTICE'`)
  const { data: room } = useRoomDetailQuery(roomId === 'PRACTICE' ? '' : roomId, { polling: false })
  // Chuyển `attemptId` sang số dương hợp lệ trước khi kích hoạt query lấy kết quả
  const numericAttempt = attemptId && Number(attemptId) > 0 ? Number(attemptId) : undefined
  const { data: result, isLoading } = useAttemptResultQuery(numericAttempt)

  // Tự động dọn phiên làm bài trong `useExamStore` nếu kết quả trả về đã ở trạng thái kết thúc
  useClearCompletedExamSession(result)

  const title = room?.name ?? result?.roomName ?? 'Bài thi'
  // Chỉ hiển thị thời điểm báo cáo khi server đã ghi nhận `submittedAt` (không fallback về giờ hiện tại)
  const reportAt = result?.submittedAt ? formatDateTime(new Date(result.submittedAt)) : null
  const canViewClientLog = Boolean(numericAttempt)
  const resolvedRoomId = result?.roomId ?? (Number(roomId) > 0 ? Number(roomId) : 0)
  const activeTab: 'summary' | 'logs' = canViewClientLog && searchParams.get('tab') === 'logs' ? 'logs' : 'summary'
  const logUsername = result?.username ?? user?.username ?? ''

  function switchTab(next: 'summary' | 'logs') {
    const nextParams = new URLSearchParams(searchParams)
    if (next === 'logs') nextParams.set('tab', 'logs')
    else nextParams.delete('tab')
    setSearchParams(nextParams, { replace: true })
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Tiêu đề trang và nút về dashboard */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Heading level={1} className="text-2xl font-bold">
          Số liệu bài làm
        </Heading>
        <ButtonLink to="/student/dashboard" variant="outline" size="sm" leftIcon={<ArrowLeft size={14} />}>
          Quay lại
        </ButtonLink>
      </header>

      {canViewClientLog ? (
        <div role="tablist" aria-label="Chế độ xem số liệu bài làm" className="flex flex-wrap gap-2 border-b border-line-subtle pb-3">
          <Button
            type="button"
            role="tab"
            aria-selected={activeTab === 'summary'}
            size="sm"
            variant={activeTab === 'summary' ? 'primary' : 'outline'}
            onClick={() => switchTab('summary')}
          >
            Số liệu
          </Button>
          <Button
            type="button"
            role="tab"
            aria-selected={activeTab === 'logs'}
            size="sm"
            variant={activeTab === 'logs' ? 'primary' : 'outline'}
            onClick={() => switchTab('logs')}
          >
            Nhật ký bài làm
          </Button>
        </div>
      ) : null}

      {activeTab === 'logs' && numericAttempt ? (
        <StudentAttemptLogPanel
          username={logUsername}
          roomId={resolvedRoomId}
          attemptId={numericAttempt}
          startedAt={result?.startedAt}
        />
      ) : (
        <>
          {/* Bảng 1: Thông tin định danh thí sinh và tên bài thi */}
          <Card as="section" className="overflow-hidden border border-line-subtle bg-surface-card p-0 shadow-none">
            <Heading level={2} className="border-b border-line-subtle bg-surface-sunken px-3 py-2 text-sm font-bold text-action-primary">
              Thông tin
            </Heading>
            <InfoRow label="Họ tên" value={result?.displayName ?? user?.fullName ?? '—'} />
            <InfoRow label="Tên tài khoản" value={result?.username ?? user?.username ?? '—'} />
            <InfoRow label="Email" value={user?.email || '—'} />
            <InfoRow label="Bài thi" value={title} />
          </Card>

          {/* Bảng 2: Số liệu chấm tự động (hiển thị điểm thang 10, %, tổng câu, câu đã trả lời và câu đúng) */}
          <AutoGradedScoreCard result={result} isLoading={isLoading} showScoreRow />

          {/* Bảng 3: Chỉ hiển thị khi lượt thi đã nộp và có `result.submittedAt` từ server */}
          {reportAt ? (
            <Card as="section" className="overflow-hidden border border-line-subtle bg-surface-card p-0 shadow-none">
              <Heading level={2} className="border-b border-line-subtle bg-surface-sunken px-3 py-2 text-sm font-bold text-action-primary">
                Ngày giờ báo cáo
              </Heading>
              <InfoRow label="Thời điểm" value={reportAt} />
            </Card>
          ) : null}
        </>
      )}

      {/* Chân trang: nút xem chi tiết đáp án và quay về trang chủ học sinh */}
      <footer className="flex flex-wrap gap-3">
        {/* Chỉ cho phép mở trang xem lại chi tiết khi có `numericAttempt` hợp lệ và SV thực sự đã thi */}
        {numericAttempt && result?.status !== 'ABANDONED' ? (
          <ButtonLink to={`/student/rooms/${roomId}/review?attemptId=${numericAttempt}`} variant="primary" size="md">
            Xem lại đáp án
          </ButtonLink>
        ) : null}
        {/* Mở modal báo cáo sự cố gắn cứng phòng thi ngay tại chỗ. */}
        {resolvedRoomId > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="md"
            onClick={() =>
              setReportCtx({
                category: 'EXAM',
                roomId: resolvedRoomId,
                roomName: title,
              })
            }
          >
            Báo cáo sự cố
          </Button>
        ) : null}
        <ButtonLink to="/student/dashboard" variant="outline" size="md">
          Về khóa học của tôi
        </ButtonLink>
      </footer>

      {reportCtx ? <ReportIssueModal context={reportCtx} onClose={() => setReportCtx(null)} /> : null}
    </div>
  )
}
