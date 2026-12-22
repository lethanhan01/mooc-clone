/**
 * @file TeacherQuestionFormPage.tsx
 * @route `/teacher/question-banks/:bankId/questions/new`
 *
 * Vai trò nghiệp vụ:
 * - Trang bọc (container/route wrapper) dùng để thêm mới một câu hỏi trắc nghiệm vào ngân hàng câu hỏi (`bankId`).
 * - Tải dữ liệu ngân hàng cha và danh sách câu hỏi (lấy gợi ý chủ đề), rồi tái sử dụng `QuestionEditorForm` ở `mode="create"`.
 *
 * API / TanStack Query / Mutation sử dụng:
 * - `useBankDetailQuery(bankId)` -> gọi `BANK_LIST_REQ` lấy thông tin môn/ngân hàng.
 * - `useQuestionsByBankQuery(bankId)` -> gọi `ROOM_LIST_REQ` (`bankId`) để rút trích chủ đề gợi ý của riêng ngân hàng này.
 * - `useCreateQuestionMutation()` -> gọi `ROOM_CREATE_REQ` (`{ question: payload }`) tạo câu hỏi mới.
 *
 * Sự kiện realtime liên quan:
 * - Không đăng ký broadcast PUSH; cập nhật tự động qua invalidate `queryKeys.questions.all` và `queryKeys.banks.all`.
 */
import { useParams } from 'react-router-dom'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { useBankDetailQuery, useCreateQuestionMutation, useQuestionsByBankQuery } from '@/api'
import { QuestionEditorForm } from './QuestionEditorForm'

/**
 * Trang thêm mới câu hỏi trắc nghiệm vào một ngân hàng câu hỏi xác định.
 *
 * @param Không nhận props (đọc `bankId` từ URL params).
 * @returns `PageStateCard` khi đang tải/không tìm thấy ngân hàng, hoặc `QuestionEditorForm` ở chế độ `create`.
 *
 * Thuật toán: Tải thông tin `bank` và câu hỏi thuộc riêng `bankId`, kiểm tra tồn tại rồi chuyển callback `createQuestionMutation.mutateAsync` xuống form dùng chung.
 */
export default function TeacherQuestionFormPage() {
  const { bankId = '' } = useParams()
  // Tải thông tin ngân hàng đích và chỉ lấy câu hỏi trong ngân hàng này (để gợi ý chủ đề không lẫn ngân hàng khác).
  const { data: bank, isLoading: isBankLoading } = useBankDetailQuery(bankId)
  const { data: fetchedQuestions = [] } = useQuestionsByBankQuery(bankId)
  const createQuestionMutation = useCreateQuestionMutation()

  if (isBankLoading) return <PageStateCard message="Đang tải thông tin bộ câu hỏi..." backTo="/teacher/question-banks" />
  if (!bank) return <PageStateCard message="Không tìm thấy bộ câu hỏi." backTo="/teacher/question-banks" />

  const bankQuestions = bank.questions?.length ? bank.questions : fetchedQuestions

  return (
    /* Tái sử dụng QuestionEditorForm ở chế độ tạo mới, chuyển giao mutation tạo câu hỏi */
    <QuestionEditorForm
      mode="create"
      bank={bank}
      bankQuestions={bankQuestions}
      isSubmitting={createQuestionMutation.isPending}
      onSubmitPayload={(payload) => createQuestionMutation.mutateAsync(payload)}
    />
  )
}
