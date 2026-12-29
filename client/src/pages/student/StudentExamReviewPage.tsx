/**
 * @file StudentExamReviewPage.tsx
 * @route `/student/rooms/:roomId/review?attemptId=<id>`
 * (nằm trong `ProtectedRoute(allowedRoles=['student'])` + `DashboardLayout`).
 * @description Trang xem lại bài làm chi tiết từng câu hỏi sau khi đã nộp bài thi/luyện tập.
 * Hiển thị lựa chọn của học sinh, trạng thái Đúng / Sai / Bỏ trống và đáp án chuẩn của từng câu.
 *
 * Luồng giao tiếp & trạng thái:
 * - Query sử dụng:
 *   1. `useRoomDetailQuery(roomId === 'PRACTICE' ? '' : roomId, { polling: false })` -> lấy metadata phòng
 *      (tắt polling vì chỉ xem kết quả cũ; bỏ qua nếu `roomId === 'PRACTICE'`).
 *   2. `useAttemptResultQuery(attemptId)` -> gửi `EXAM_SUBMIT_REQ` (`0x22`, `action: 'result'`)
 *      lấy toàn bộ câu hỏi, đáp án học sinh chọn và cờ `isCorrect` từ server.
 * - Side-effect: gọi `useClearCompletedExamSession(result)` để xóa phiên làm bài đang kẹt trong
 *   `useExamStore` nếu lượt thi đã nộp xong.
 * - Sự kiện realtime: trang này không đăng ký broadcast/push nào.
 */
import { useState } from 'react'
import { useSearchParams, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { ReportIssueModal, type ReportIssueContext } from '@/components/shared/ReportIssueModal'
import { useClearCompletedExamSession } from '@/components/exam/AttemptSummaryParts'
import { AttemptQuestionReviewCard } from '@/components/exam/AttemptQuestionReviewCard'
import { useRoomDetailQuery, useAttemptResultQuery } from '@/api'
import { useExamStore } from '@/store'

/**
 * Component trang xem lại chi tiết bài làm của một lượt thi (`attemptId`).
 *
 * @returns Danh sách có thứ tự từng câu hỏi kèm màu sắc/nhãn đánh giá (`Đúng` / `Sai` / `Bỏ trống`),
 * danh sách phương án `A.`, `B.`, `C.`... đánh dấu đáp án chuẩn và lựa chọn sai của học sinh,
 * cùng footer điều hướng về trang kết quả và về dashboard.
 */
export default function StudentExamReviewPage() {
  // Lấy `roomId` từ path param (có thể là số hoặc `'PRACTICE'`)
  const { roomId = '' } = useParams()
  const [searchParams] = useSearchParams()
  const [reportCtx, setReportCtx] = useState<ReportIssueContext | null>(null)
  // Đọc `activeAttemptId` từ Zustand `useExamStore`
  const storeAttemptId = useExamStore((s) => s.activeAttemptId)
  // Ưu tiên `attemptId` trên URL query string; nếu không có thì fallback về phiên gần nhất trong store
  const attemptId = searchParams.get('attemptId') || storeAttemptId

  // Tải thông tin phòng thi (không polling; bỏ qua gọi API nếu path là `'PRACTICE'`)
  const { data: room } = useRoomDetailQuery(roomId === 'PRACTICE' ? '' : roomId, { polling: false })
  // Tải chi tiết kết quả lượt làm bài (bao gồm danh sách câu hỏi và mảng câu trả lời đã chấm)
  const { data: result, isLoading: isResultLoading } = useAttemptResultQuery(attemptId)

  // Nếu lượt này đã hoàn thành và trùng với phiên đang lưu trong store, tự động dọn `useExamStore`
  useClearCompletedExamSession(result)

  // Trạng thái đang tải dữ liệu từ server
  if (isResultLoading) {
    return (
      <PageStateCard
        message="Đang tải chi tiết bài làm..."
        backTo={`/student/rooms/${roomId}/summary?attemptId=${attemptId ?? ''}`}
        backLabel="Quay lại"
      />
    )
  }

  // Không có dữ liệu kết quả (thiếu `attemptId`, lỗi hoặc server không tìm thấy)
  if (!result) {
    return (
      <PageStateCard
        message="Chưa có kết quả bài nộp để xem lại"
        backTo={`/student/rooms/${roomId}/summary`}
        backLabel="Về trang kết quả"
      />
    )
  }

  // Đưa mảng câu trả lời về `Map<questionId, answer>` để tra cứu O(1) khi duyệt từng câu hỏi
  const answersMap = new Map(result.answers.map((ans) => [ans.questionId, ans]))
  const questions = result.questions ?? []
  const resolvedRoomId = result.roomId ?? (Number(roomId) > 0 ? Number(roomId) : 0)
  const resolvedRoomName = room?.name ?? result.roomName ?? undefined

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 pb-2">
      {/* Tiêu đề trang kèm điểm thang 10 và tỷ lệ số câu đúng trên tổng số câu */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <Heading level={1} className="text-2xl font-extrabold">
            Xem lại bài làm chi tiết
          </Heading>
          <Text size="sm" tone="muted">
            {room?.name ?? result.roomName ?? 'Phòng thi'} · Điểm {result.score10.toFixed(1)}/10 ·{' '}
            {result.correctCount}/{result.totalQuestions} đúng
          </Text>
        </div>
        <ButtonLink
          to={`/student/rooms/${roomId}/summary?attemptId=${attemptId ?? ''}`}
          variant="outline"
          size="sm"
          leftIcon={<ArrowLeft size={14} />}
        >
          Quay lại
        </ButtonLink>
      </header>

      {/* Danh sách chi tiết từng câu hỏi đã chấm */}
      <ol className="list-none space-y-4 p-0">
        {questions.map((q, i) => (
          <li key={q.id} id={`review-question-${q.id}`} className="scroll-mt-24 space-y-1.5">
            <AttemptQuestionReviewCard
              question={q}
              questionNumber={i + 1}
              answer={answersMap.get(q.id)}
              wrongSelectionLabel=" (Lựa chọn của bạn)"
            />
            {/* Mở modal báo cáo lỗi gắn cứng câu hỏi và phòng thi ngay tại chỗ. */}
            {resolvedRoomId > 0 ? (
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    setReportCtx({
                      category: 'QUESTION',
                      roomId: resolvedRoomId,
                      roomName: resolvedRoomName,
                      questionId: q.id,
                      questionNumber: i + 1,
                    })
                  }
                >
                  Báo cáo câu hỏi này
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ol>

      {/* Thanh nút điều hướng cuối trang */}
      <footer className="flex flex-wrap gap-2">
        <ButtonLink to={`/student/rooms/${roomId}/summary?attemptId=${attemptId ?? ''}`} variant="outline">
          Về trang kết quả
        </ButtonLink>
        {/* Mở modal báo cáo sự cố chung cho phòng thi ngay tại chỗ. */}
        {resolvedRoomId > 0 ? (
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              setReportCtx({
                category: 'EXAM',
                roomId: resolvedRoomId,
                roomName: resolvedRoomName,
              })
            }
          >
            Báo cáo sự cố
          </Button>
        ) : null}
        <ButtonLink to="/student/dashboard" variant="ghost">
          Về trang chủ
        </ButtonLink>
      </footer>

      {reportCtx ? <ReportIssueModal context={reportCtx} onClose={() => setReportCtx(null)} /> : null}
    </div>
  )
}
