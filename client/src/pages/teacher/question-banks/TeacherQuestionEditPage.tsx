/**
 * @file TeacherQuestionEditPage.tsx
 * @route `/teacher/question-banks/:bankId/questions/:questionId`
 *
 * Vai trò nghiệp vụ:
 * - Trang bọc (container/route wrapper) tải thông tin ngân hàng, dữ liệu câu hỏi cần sửa và danh sách chủ đề gợi ý,
 *   sau đó truyền vào component dùng chung `QuestionEditorForm` với `mode="edit"`.
 *
 * API / TanStack Query / Mutation sử dụng:
 * - `useBankDetailQuery(bankId)` -> gọi `BANK_LIST_REQ` lấy thông tin môn/ngân hàng.
 * - `useQuestionDetailQuery(questionId)` -> gọi `ROOM_LIST_REQ` (`questionId`) lấy nội dung và đáp án gốc.
 * - `useQuestionsByBankQuery(bankId)` -> lấy câu hỏi thuộc riêng ngân hàng này nhằm tổng hợp gợi ý chủ đề.
 * - `useUpdateQuestionMutation()` -> gọi `BANK_MUTATE_REQ` (`action: 'update-question'`) khi người dùng lưu.
 *
 * Sự kiện realtime liên quan:
 * - Không đăng ký broadcast PUSH; cập nhật cache qua invalidate `queryKeys.questions.all` và `queryKeys.banks.all`.
 */
import { useParams } from 'react-router-dom'
import { PageStateCard } from '@/components/shared/PageStateCard'
import {
  useBankDetailQuery,
  useQuestionDetailQuery,
  useQuestionsByBankQuery,
  useUpdateQuestionMutation,
} from '@/api'
import { QuestionEditorForm } from './QuestionEditorForm'

/**
 * Trang chỉnh sửa một câu hỏi có sẵn trong ngân hàng câu hỏi.
 *
 * @param Không nhận props (đọc `bankId` và `questionId` từ URL params).
 * @returns `PageStateCard` khi đang tải/không tìm thấy, hoặc `QuestionEditorForm` (`mode="edit"`) có `key={question.id}`.
 *
 * Thuật toán:
 * 1. Tải song song `bank`, `question`, và danh sách câu hỏi thuộc riêng `bankId`.
 * 2. Gắn `key={question.id}` lên `QuestionEditorForm` để React tự reset toàn bộ state form nếu người dùng chuyển route từ câu hỏi này sang câu hỏi khác.
 * 3. Truyền `updateQuestionMutation.mutateAsync({ id: question.id, payload })` làm callback lưu dữ liệu.
 */
export default function TeacherQuestionEditPage() {
  const { bankId = '', questionId = '' } = useParams()
  // Tải đồng thời ngân hàng cha, câu hỏi mục tiêu và các câu hỏi trong cùng ngân hàng (để gợi ý chủ đề).
  const { data: bank, isLoading: isBankLoading } = useBankDetailQuery(bankId)
  const { data: question, isLoading: isQuestionLoading } = useQuestionDetailQuery(questionId)
  const { data: fetchedQuestions = [] } = useQuestionsByBankQuery(bankId)
  const updateQuestionMutation = useUpdateQuestionMutation()

  if (isBankLoading || isQuestionLoading) {
    return <PageStateCard message="Đang tải thông tin câu hỏi..." backTo={`/teacher/question-banks/${bankId}`} />
  }
  if (!bank || !question) {
    return <PageStateCard message="Không tìm thấy câu hỏi." backTo={`/teacher/question-banks/${bankId}`} />
  }

  const bankQuestions = bank.questions?.length ? bank.questions : fetchedQuestions

  return (
    /* key={question.id} ép mount lại form khi điều hướng sang chỉnh sửa câu hỏi khác */
    <QuestionEditorForm
      key={question.id}
      mode="edit"
      bank={bank}
      bankQuestions={bankQuestions}
      initialQuestion={question}
      isSubmitting={updateQuestionMutation.isPending}
      onSubmitPayload={(payload) => updateQuestionMutation.mutateAsync({ id: question.id, payload })}
    />
  )
}
