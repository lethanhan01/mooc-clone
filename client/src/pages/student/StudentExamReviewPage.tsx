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
import { useNavigate, useSearchParams, useParams } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { useClearCompletedExamSession } from '@/components/exam/AttemptSummaryParts'
import { normalizeQuestionType } from '@/components/exam/exam-session.utils'
import { useRoomDetailQuery, useAttemptResultQuery } from '@/api'
import { useExamStore } from '@/store'

/**
 * Component trang xem lại chi tiết bài làm của một lượt thi (`attemptId`).
 *
 * @returns Danh sách có thứ tự từng câu hỏi kèm màu sắc/nhãn đánh giá (`Đúng` / `Sai` / `Bỏ trống`),
 * danh sách phương án `A.`, `B.`, `C.`... đánh dấu đáp án chuẩn và lựa chọn sai của học sinh,
 * cùng footer điều hướng (làm lại luyện tập nếu đủ điều kiện, về trang kết quả, về dashboard).
 */
export default function StudentExamReviewPage() {
  // Lấy `roomId` từ path param (có thể là số hoặc `'PRACTICE'`)
  const { roomId = '' } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  // Đọc `activeAttemptId` và hàm `clearSession` từ Zustand `useExamStore`
  const storeAttemptId = useExamStore((s) => s.activeAttemptId)
  const clearSession = useExamStore((s) => s.clearSession)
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
    return <PageStateCard message="Đang tải chi tiết bài làm..." />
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
  // Xác định chế độ luyện tập từ kết quả lượt làm hoặc thông tin phòng
  const isPractice = result.mode === 'PRACTICE' || room?.mode === 'PRACTICE'
  // Phòng đã kết thúc hoặc bị hủy thì không cho bấm làm lại luyện tập
  const isRoomClosed = room?.status?.toUpperCase() === 'ENDED' || room?.status?.toUpperCase() === 'CANCELLED'

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Tiêu đề trang kèm điểm thang 10 và tỷ lệ số câu đúng trên tổng số câu */}
      <header className="space-y-1">
        <Heading level={1} className="text-2xl font-extrabold">
          Xem lại bài làm chi tiết
        </Heading>
        <Text size="sm" tone="muted">
          {room?.name ?? result.roomName ?? 'Phòng thi'} · Điểm {result.score10.toFixed(1)}/10 ·{' '}
          {result.correctCount}/{result.totalQuestions} đúng
        </Text>
      </header>

      {/* Danh sách chi tiết từng câu hỏi đã chấm */}
      <ol className="m-0 list-none space-y-4 p-0">
        {questions.map((q, i) => {
          // Tra cứu câu trả lời của học sinh ứng với câu hỏi `q.id`
          const ans = answersMap.get(q.id)
          // Chuẩn hóa loại câu hỏi (`SINGLE`, `MULTI`, `TRUE_FALSE`...) để đọc đúng trường ID đã chọn
          const kind = normalizeQuestionType(q.questionType)
          // Gom các ID phương án học sinh đã chọn về cùng một mảng `selectedIds`:
          // - Câu chọn nhiều (`MULTI`): dùng mảng `selectedOptionIds`
          // - Câu chọn một: bọc `selectedOptionId` thành mảng 1 phần tử (hoặc rỗng nếu chưa chọn)
          const selectedIds =
            kind === 'MULTI'
              ? ans?.selectedOptionIds ?? []
              : ans?.selectedOptionId
                ? [ans.selectedOptionId]
                : []
          // Phân loại trạng thái câu trả lời: bỏ trống / đúng / sai
          const unanswered = selectedIds.length === 0
          const isCorrect = Boolean(ans?.isCorrect)
          // Lọc sẵn danh sách các phương án chuẩn để hiển thị dòng tóm tắt khi làm sai hoặc bỏ trống
          const correctOpts = q.options.filter((o) => Boolean(o.isCorrect))

          // Giá trị mặc định cho trường hợp bỏ trống
          let cardBorderBg = 'border-line-subtle bg-surface'
          let badgeTone: 'neutral' | 'accent' | 'danger' = 'neutral'
          let badgeText = 'Bỏ trống'

          // Nếu học sinh có chọn đáp án thì đổi màu viền/nền và badge sang Đúng hoặc Sai
          if (!unanswered) {
            if (isCorrect) {
              cardBorderBg = 'border-status-success-fg/40 bg-status-success-bg/30'
              badgeTone = 'accent'
              badgeText = 'Đúng'
            } else {
              cardBorderBg = 'border-status-danger-fg/40 bg-status-danger-bg/30'
              badgeTone = 'danger'
              badgeText = 'Sai'
            }
          }

          return (
            <li key={q.id}>
              <Card as="article" className={`space-y-3 rounded-2xl border p-5 shadow-card ${cardBorderBg}`}>
                <header className="flex flex-wrap items-start justify-between gap-2">
                  <Heading level={2} className="text-sm font-semibold leading-relaxed">
                    Câu {i + 1}. {q.content}
                  </Heading>
                  <Badge tone={badgeTone} size="sm">
                    {badgeText}
                  </Badge>
                </header>

                {/* Danh sách phương án: tô xanh cho đáp án chuẩn, tô đỏ nếu học sinh chọn nhầm */}
                <ul className="m-0 list-none space-y-1.5 p-0">
                  {q.options.map((opt, oi) => {
                    // Kiểm tra phương án này có nằm trong lựa chọn của học sinh hay là đáp án đúng không
                    const isSel = selectedIds.includes(opt.id)
                    const isAns = Boolean(opt.isCorrect)
                    let optionClass = 'border-transparent text-text-secondary'
                    // Ưu tiên tô xanh đáp án đúng kể cả khi học sinh có chọn nó
                    if (isAns) {
                      optionClass = 'border-status-success-fg/50 bg-status-success-bg/50 font-medium'
                    } else if (isSel) {
                      optionClass = 'border-status-danger-fg/50 bg-status-danger-bg/40'
                    }
                    return (
                      <li key={opt.id} className={`rounded-xl border px-3 py-2 text-sm ${optionClass}`}>
                        {/* Mã ASCII 65 là chữ `'A'`, tăng dần theo `oi` thành `A.`, `B.`, `C.`, `D.`... */}
                        <strong>{String.fromCodePoint(65 + oi)}.</strong> {opt.content}
                        {isAns ? ' ✓ (Đáp án đúng)' : null}
                        {isSel && !isAns ? ' (Lựa chọn của bạn)' : null}
                      </li>
                    )
                  })}
                </ul>

                {/* Khi làm sai hoặc bỏ trống, in thêm dòng liệt kê đáp án chính xác để học sinh đối chiếu nhanh */}
                {(!isCorrect || unanswered) && correctOpts.length > 0 ? (
                  <p className="text-xs text-text-muted">
                    Đáp án chính xác: {correctOpts.map((o) => o.content).join(', ')}
                  </p>
                ) : null}
              </Card>
            </li>
          )
        })}
      </ol>

      {/* Thanh nút điều hướng cuối trang */}
      <footer className="flex flex-wrap gap-2">
        {/* Chỉ hiện nút làm lại khi là phòng luyện tập có ID số cụ thể và phòng chưa đóng */}
        {isPractice && roomId !== 'PRACTICE' && !isRoomClosed ? (
          <Button
            type="button"
            variant="primary"
            onClick={() => {
              // Xóa phiên cũ để `StudentLiveExamPage` tạo lượt luyện tập mới thay vì resume bài đã nộp
              clearSession()
              navigate(`/student/rooms/${roomId}/exam`)
            }}
          >
            Làm lại bài luyện tập
          </Button>
        ) : null}
        <ButtonLink to={`/student/rooms/${roomId}/summary?attemptId=${attemptId ?? ''}`} variant="outline">
          Về trang kết quả
        </ButtonLink>
        <ButtonLink to="/student/dashboard" variant="ghost">
          Về trang chủ
        </ButtonLink>
      </footer>
    </div>
  )
}
