import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { FileUp, Plus, Search } from 'lucide-react'
import {
  Card,
  Badge,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '@/components/ui/data-display'
import { Button, ButtonLink, SubmitButton } from '@/components/ui/actions'
import { Form, FormField, Input } from '@/components/ui/forms'
import { Heading, Text } from '@/components/ui/typography'
import { ConfirmDialog } from '@/components/ui/overlay'
import {
  useBankDetailQuery,
  useDeleteQuestionMutation,
  useQuestionsByBankQuery,
  useUpdateBankMutation,
  useUpdateSubjectMutation,
} from '@/hooks/queries'
import { toast } from '@/lib/toast'
import { toEditorQuestionType } from './question-editor.utils'

export default function TeacherQuestionBankDetailPage() {
  const { bankId = '' } = useParams()
  const { data: bank, isLoading: isBankLoading } = useBankDetailQuery(bankId)
  const { data: fetchedQuestions = [], isLoading: isQuestionsLoading } = useQuestionsByBankQuery(bankId)
  const updateBankMutation = useUpdateBankMutation()
  const updateSubjectMutation = useUpdateSubjectMutation()
  const deleteQuestionMutation = useDeleteQuestionMutation()

  const [keyword, setKeyword] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [deleteQuestionId, setDeleteQuestionId] = useState<number | null>(null)
  const [metaDraft, setMetaDraft] = useState<{
    bankId: string
    bankName: string
    subjectName: string
  } | null>(null)
  const [metaErrors, setMetaErrors] = useState<{ bankName?: string; subjectName?: string }>({})

  const bankQuestions = bank?.questions && bank.questions.length > 0 ? bank.questions : fetchedQuestions
  const bankName = metaDraft?.bankId === bankId ? metaDraft.bankName : (bank?.name ?? '')
  const subjectName = metaDraft?.bankId === bankId ? metaDraft.subjectName : (bank?.subjectName ?? '')

  if (isBankLoading || isQuestionsLoading) {
    return (
      <Card as="section" className="border border-line-subtle p-6 text-center shadow-none">
        <Text tone="muted">Đang tải chi tiết bộ câu hỏi...</Text>
      </Card>
    )
  }

  if (!bank) {
    return (
      <Card as="section" className="border border-line-subtle p-6 text-center shadow-none">
        <Text tone="muted">Không tìm thấy bộ câu hỏi.</Text>
        <ButtonLink to="/teacher/question-banks" variant="outline" size="sm" className="mt-3">
          Quay lại danh sách
        </ButtonLink>
      </Card>
    )
  }

  const query = appliedQuery.trim().toLowerCase()
  const visibleQuestions = bankQuestions.filter((question) => {
    if (!query) return true
    const haystack = [
      question.content,
      question.topic,
      question.difficulty,
      ...question.options.map((option) => option.content),
    ]
      .join(' ')
      .toLowerCase()
    return haystack.includes(query)
  })
  const bankMetaLine = [bank.subjectCode, bank.subjectName, bank.description].filter(Boolean).join(' · ')

  return (
    /* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Page stack] */
    <div className="space-y-4">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Title] */}
        <div className="min-w-0 flex-1">
          <Heading level={1} className="text-lg font-bold">
            {bank.name}
          </Heading>
          <Text size="sm" tone="muted">
            {bankMetaLine}
          </Text>
          <Form
            className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end"
            aria-label="Cập nhật thông tin bộ đề"
            noValidate
            onSubmit={async (event) => {
              event.preventDefault()
              const nextBankName = bankName.trim()
              const nextSubjectName = subjectName.trim()
              const nextErrors: { bankName?: string; subjectName?: string } = {}
              if (!nextBankName) nextErrors.bankName = 'Nhập tên bộ đề'
              if (!nextSubjectName) nextErrors.subjectName = 'Nhập tên môn học'
              setMetaErrors(nextErrors)
              if (Object.keys(nextErrors).length > 0) return

              try {
                await updateBankMutation.mutateAsync({
                  id: bank.id,
                  name: nextBankName,
                  subjectName: nextSubjectName,
                })
                if (bank.subjectId) {
                  await updateSubjectMutation.mutateAsync({
                    subjectId: bank.subjectId,
                    name: nextSubjectName,
                  })
                }
                toast.success('Đã lưu tên bộ đề và môn học')
              } catch {
                toast.error('Không thể cập nhật thông tin bộ đề')
              }
            }}
          >
            <FormField
              id="bank-name"
              label="Tên bộ đề"
              error={metaErrors.bankName}
              required
              className="sm:min-w-56 sm:flex-1"
            >
              <Input
                id="bank-name"
                value={bankName}
                onChange={(event) => {
                  setMetaDraft({
                    bankId,
                    bankName: event.target.value,
                    subjectName,
                  })
                  setMetaErrors((prev) => ({ ...prev, bankName: undefined }))
                }}
                required
              />
            </FormField>
            <FormField
              id="bank-subject-name"
              label="Tên môn học"
              error={metaErrors.subjectName}
              required
              className="sm:min-w-56 sm:flex-1"
            >
              <Input
                id="bank-subject-name"
                value={subjectName}
                onChange={(event) => {
                  setMetaDraft({
                    bankId,
                    bankName,
                    subjectName: event.target.value,
                  })
                  setMetaErrors((prev) => ({ ...prev, subjectName: undefined }))
                }}
                required
              />
            </FormField>
            <SubmitButton variant="outline" size="sm" className="min-h-11 shrink-0" loading={updateBankMutation.isPending}>
              Lưu thay đổi
            </SubmitButton>
          </Form>
        </div>
        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Actions] */}
        <div className="flex flex-wrap gap-2">
          <ButtonLink to={`/teacher/question-banks/${bank.id}/import`} variant="outline" size="sm" leftIcon={<FileUp size={14} />}>
            Nạp CSV
          </ButtonLink>
          <ButtonLink to={`/teacher/question-banks/${bank.id}/questions/new`} variant="outline" size="sm" leftIcon={<Plus size={14} />}>
            Thêm câu
          </ButtonLink>
        </div>
      </header>

      {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Tags] */}
      <div className="flex flex-wrap gap-1.5">
        {bank.tags.map((tag) => (
          <Badge key={tag} tone="info" size="sm">
            {tag}
          </Badge>
        ))}
      </div>

      <Card as="section" className="border border-line-subtle bg-surface-card p-3 shadow-none sm:p-4">
        <Heading level={2} className="mb-3 text-sm font-bold">
          Danh sách câu hỏi ({bankQuestions.length})
        </Heading>
        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Question search row] */}
        <div className="mb-3 flex flex-col gap-2 sm:flex-row">
          <Input
            id="question-search"
            aria-label="Tìm câu hỏi"
            placeholder="Nội dung, chủ đề hoặc đáp án"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            leftIcon={<Search size={14} />}
            className="min-h-11 sm:flex-1"
          />
          <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => setAppliedQuery(keyword)}>
            Tìm kiếm
          </Button>
          {appliedQuery ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11"
              onClick={() => {
                setKeyword('')
                setAppliedQuery('')
              }}
            >
              Xóa lọc
            </Button>
          ) : null}
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Nội dung</TableHead>
              <TableHead>Loại</TableHead>
              <TableHead>Độ khó</TableHead>
              <TableHead>Chủ đề</TableHead>
              <TableHead className="text-right">Thao tác</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visibleQuestions.map((q) => (
              <TableRow key={q.id}>
                <TableCell className="max-w-md">
                  <ButtonLink
                    to={`/teacher/question-banks/${bank.id}/questions/${q.id}`}
                    variant="ghost"
                    size="sm"
                    className="h-auto min-h-11 justify-start whitespace-normal px-0 text-left font-normal text-fg-primary"
                  >
                    {q.content}
                  </ButtonLink>
                </TableCell>
                <TableCell>{toEditorQuestionType(q.questionType)}</TableCell>
                <TableCell>{q.difficulty}</TableCell>
                <TableCell>{q.topic}</TableCell>
                <TableCell className="text-right">
                  <Button type="button" variant="danger" size="sm" onClick={() => setDeleteQuestionId(q.id)}>
                    Xóa
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {visibleQuestions.length === 0 ? (
          <Text size="sm" tone="muted" className="py-6 text-center">
            Không có câu hỏi khớp từ khóa.
          </Text>
        ) : null}
      </Card>
      <ConfirmDialog
        open={Boolean(deleteQuestionId)}
        onClose={() => setDeleteQuestionId(null)}
        title="Xóa câu hỏi?"
        description={
          visibleQuestions.find((question) => question.id === deleteQuestionId)?.content ??
          'Câu hỏi này sẽ bị xóa khỏi bộ.'
        }
        confirmLabel="Xóa câu hỏi"
        cancelLabel="Hủy"
        variant="danger"
        onConfirm={async () => {
          if (!deleteQuestionId) return
          try {
            await deleteQuestionMutation.mutateAsync(deleteQuestionId)
            setDeleteQuestionId(null)
            toast.success('Đã xóa câu hỏi')
          } catch {
            toast.error('Không thể xóa câu hỏi')
          }
        }}
      />
    </div>
  )
}
