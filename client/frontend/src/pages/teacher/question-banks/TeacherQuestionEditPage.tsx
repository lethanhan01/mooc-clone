import { useParams } from 'react-router-dom'
import { PageStateCard } from '@/components/shared/PageStateCard'
import {
  useBankDetailQuery,
  useQuestionDetailQuery,
  useQuestionsListQuery,
  useUpdateQuestionMutation,
} from '@/hooks/queries'
import { QuestionEditorForm } from './QuestionEditorForm'

export default function TeacherQuestionEditPage() {
  const { bankId = '', questionId = '' } = useParams()
  const { data: bank, isLoading: isBankLoading } = useBankDetailQuery(bankId)
  const { data: question, isLoading: isQuestionLoading } = useQuestionDetailQuery(questionId)
  const { data: allQuestions = [] } = useQuestionsListQuery()
  const updateQuestionMutation = useUpdateQuestionMutation()

  if (isBankLoading || isQuestionLoading) return <PageStateCard message="Đang tải thông tin câu hỏi..." />
  if (!bank || !question) {
    return <PageStateCard message="Không tìm thấy câu hỏi." backTo={`/teacher/question-banks/${bankId}`} />
  }

  return (
    <QuestionEditorForm
      key={question.id}
      mode="edit"
      bank={bank}
      allQuestions={allQuestions}
      initialQuestion={question}
      isSubmitting={updateQuestionMutation.isPending}
      onSubmitPayload={(payload) => updateQuestionMutation.mutateAsync({ id: question.id, payload })}
    />
  )
}
