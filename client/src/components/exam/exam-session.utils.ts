/**
 * @file exam-session.utils.ts
 * @description Tập hàm tiện ích thuần túy (pure functions) dùng chung cho phiên làm bài thi và luyện tập.
 *
 * Vai trò trong luồng dữ liệu:
 * - Chuẩn hóa chuỗi loại câu hỏi từ backend C/SQLite về 2 nhóm thống nhất ở UI (`SINGLE` hoặc `MULTI`).
 * - Sinh "chữ ký đáp án" (signature string) chuẩn tắc để so sánh giữa lựa chọn nháp hiện tại với
 *   đáp án đã bấm `Submit`, bất kể thứ tự người dùng tick các checkbox trong câu chọn nhiều.
 * - Chuyển đổi dữ liệu `AttemptResultResponse` trả về từ máy chủ thành cấu trúc dictionary khởi tạo
 *   phù hợp để nạp (hydrate) vào `useExamStore` khi mở lại hoặc tiếp tục lượt thi đang làm dở.
 */
import type { AttemptResultResponse, QuestionType } from '@/types'

/**
 * Chuẩn hóa loại câu hỏi từ dữ liệu API về đúng 2 kiểu xử lý trên giao diện làm bài:
 * - `'MULTI'`: câu hỏi chọn nhiều đáp án (khớp `'MULTI'` hoặc `'MULTIPLE_CHOICE'`, không phân biệt hoa thường).
 * - `'SINGLE'`: câu hỏi chọn một đáp án (mặc định cho mọi giá trị còn lại, kể cả `null`/`undefined`).
 *
 * Lý do cần hàm này: phía backend và dữ liệu lịch sử có thể trả nhiều biến thể tên enum khác nhau.
 *
 * @param qtype Giá trị loại câu hỏi từ đối tượng câu hỏi.
 * @returns `'SINGLE'` hoặc `'MULTI'`.
 */
export function normalizeQuestionType(qtype?: QuestionType | string | null): 'SINGLE' | 'MULTI' {
  // Chuẩn hóa chữ hoa để so sánh không phân biệt hoa/thường; mặc định là SINGLE_CHOICE
  const upper = (qtype ?? 'SINGLE_CHOICE').toUpperCase()
  if (upper === 'MULTI' || upper === 'MULTIPLE_CHOICE') return 'MULTI'
  return 'SINGLE'
}

/**
 * Sinh chuỗi chữ ký chuẩn tắc (canonical signature) đại diện cho trạng thái đáp án của một câu hỏi.
 *
 * Thuật toán:
 * - Nếu là `'MULTI'`: sao chép mảng `multiIds` (tránh mutate mảng gốc trong store),
 *   lọc bỏ giá trị không hợp lệ (`<= 0` hoặc `NaN`/`Infinity`), sắp xếp tăng dần theo số
 *   rồi nối bằng dấu phẩy (ví dụ: `[5, 2]` và `[2, 5]` đều cho ra `'2,5'`).
 * - Nếu là `'SINGLE'`: trả về chuỗi số của `singleId` nếu `singleId > 0`, ngược lại trả về `''`.
 *
 * Ứng dụng: so sánh `draftSig` với `submittedAnswers[questionId]` để biết người dùng đã sửa đáp án
 * so với bản đã gửi lên server hay chưa (quyết định bật/tắt nút `Submit` và đếm số câu nháp chưa nộp).
 *
 * @param qtype Loại câu hỏi (`SINGLE`/`SINGLE_CHOICE`/`MULTI`/`MULTIPLE_CHOICE`).
 * @param singleId ID lựa chọn đang chọn (dùng cho câu chọn một).
 * @param multiIds Danh sách ID lựa chọn đang tick (dùng cho câu chọn nhiều).
 * @returns Chuỗi chữ ký đáp án; chuỗi rỗng `''` nếu chưa chọn đáp án hợp lệ nào.
 */
export function answerSignature(
  qtype: QuestionType | string | undefined,
  singleId?: number,
  multiIds?: number[]
): string {
  const kind = normalizeQuestionType(qtype)
  if (kind === 'MULTI') {
    // Sắp xếp tăng dần để việc tick A rồi B hay B rồi A đều tạo ra cùng một chữ ký
    return [...(multiIds ?? [])]
      .filter((n) => Number.isFinite(n) && n > 0)
      .sort((a, b) => a - b)
      .join(',')
  }
  // Câu chọn một: chỉ chấp nhận optionId dương hợp lệ
  return singleId && singleId > 0 ? String(singleId) : ''
}

/**
 * Bóc tách đáp án đã lưu, chữ ký các câu đã Submit và danh sách câu gắn cờ từ dữ liệu lượt thi
 * do server trả về (`AttemptResultResponse`) để nạp khởi tạo vào `useExamStore`.
 *
 * Thuật toán:
 * 1. Xây dựng `qMap` (questionId -> `'SINGLE' | 'MULTI'`) từ `attempt.questions` để tra cứu `O(1)`.
 * 2. Duyệt từng phần tử `ans` trong `attempt.answers`:
 *    - Nếu `ans.isFlagged` là truthy thì đưa `questionId` vào `initialFlags`.
 *    - Với câu `MULTI`: ưu tiên mảng `ans.selectedOptionIds` nếu có phần tử; fallback về
 *      `[ans.selectedOptionId]` để tương thích payload cũ chỉ có một ID.
 *    - Với câu `SINGLE`: ghi nhận `ans.selectedOptionId` vào `initialAnswers`.
 *    - Nếu có `ans.answeredAt` (server đã ghi nhận lượt Submit câu đó), tính chữ ký bằng
 *      `answerSignature` và lưu vào `initialSubmitted` để giao diện biết câu này đã nộp trước đó.
 *
 * @param attempt Dữ liệu chi tiết lượt làm bài nhận từ server.
 * @returns Đối tượng gồm 4 trường tương ứng trực tiếp với tham số `initial*` của `startSession()`.
 */
export function extractInitialAnswersFromAttempt(attempt: AttemptResultResponse): {
  initialAnswers: Record<number, number>
  initialMultiAnswers: Record<number, number[]>
  initialSubmitted: Record<number, string>
  initialFlags: number[]
} {
  const initialAnswers: Record<number, number> = {}
  const initialMultiAnswers: Record<number, number[]> = {}
  const initialSubmitted: Record<number, string> = {}
  const initialFlags: number[] = []

  // Tạo bản đồ questionId -> loại câu hỏi đã chuẩn hóa để tránh quét mảng lặp lại ở vòng sau
  const qMap = new Map<number, 'SINGLE' | 'MULTI'>()
  attempt.questions?.forEach((q) => {
    qMap.set(q.id, normalizeQuestionType(q.questionType))
  })

  for (const ans of attempt.answers ?? []) {
    // Khôi phục trạng thái đánh dấu cờ xem lại từ server
    if (ans.isFlagged) initialFlags.push(ans.questionId)
    // Mặc định coi là SINGLE nếu không tìm thấy questionId trong danh sách câu hỏi
    const qtype = qMap.get(ans.questionId) ?? 'SINGLE'
    if (qtype === 'MULTI') {
      // Ưu tiên mảng nhiều ID; nếu server trả dạng đơn cũ thì bọc vào mảng 1 phần tử
      if (ans.selectedOptionIds && ans.selectedOptionIds.length > 0) {
        initialMultiAnswers[ans.questionId] = ans.selectedOptionIds
      } else if (ans.selectedOptionId) {
        initialMultiAnswers[ans.questionId] = [ans.selectedOptionId]
      }
    } else if (ans.selectedOptionId) {
      initialAnswers[ans.questionId] = ans.selectedOptionId
    }

    // Chỉ đánh dấu câu là "đã Submit" khi server có dấu thời gian answeredAt
    if (ans.answeredAt) {
      const sig = answerSignature(
        qtype,
        initialAnswers[ans.questionId],
        initialMultiAnswers[ans.questionId]
      )
      if (sig) initialSubmitted[ans.questionId] = sig
    }
  }

  return { initialAnswers, initialMultiAnswers, initialSubmitted, initialFlags }
}
