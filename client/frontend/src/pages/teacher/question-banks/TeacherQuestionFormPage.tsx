import { useParams } from 'react-router-dom'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { useBankDetailQuery, useCreateQuestionMutation, useQuestionsListQuery } from '@/hooks/queries'
import { QuestionEditorForm } from './QuestionEditorForm'

export default function TeacherQuestionFormPage() {
  const { bankId = '' } = useParams()
  const { data: bank, isLoading: isBankLoading } = useBankDetailQuery(bankId)
  const { data: allQuestions = [] } = useQuestionsListQuery()
  const createQuestionMutation = useCreateQuestionMutation()

  if (isBankLoading) return <PageStateCard message="Đang tải thông tin bộ câu hỏi..." />
  if (!bank) return <PageStateCard message="Không tìm thấy bộ câu hỏi." backTo="/teacher/question-banks" />

  return (
    <QuestionEditorForm
      mode="create"
      bank={bank}
      allQuestions={allQuestions}
      isSubmitting={createQuestionMutation.isPending}
      onSubmitPayload={(payload) => createQuestionMutation.mutateAsync(payload)}
    />
  )
}
