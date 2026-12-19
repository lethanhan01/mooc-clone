import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { Download, FileUp, Pencil, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/Table'
import { Button, ButtonLink, SubmitButton } from '@/components/ui/Button'
import { Form, FormField } from '@/components/ui/Form'
import { Input } from '@/components/ui/Input'
import { Heading, Text } from '@/components/ui/Typography'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { SearchFilterBar } from '@/components/shared/SearchFilterBar'
import {
  useBankDetailQuery,
  useDeleteQuestionMutation,
  useQuestionsByBankQuery,
  useUpdateBankMutation,
} from '@/api'
import { exportQuestionsToExcel } from '@/utils/excel'
import { toast } from '@/utils/toast'
import { toEditorQuestionType } from './question-editor.utils'

function formatOptionsSummary(options: Array<{ position: number; isCorrect?: boolean | null }>): string {
  const sorted = [...options].sort((a, b) => a.position - b.position)
  const correct = sorted
    .map((o, idx) => (o.isCorrect ? String.fromCodePoint(65 + idx) : null))
    .filter(Boolean)
    .join(', ')
  return `${sorted.length} đáp án · Đúng: ${correct || '—'}`
}

export default function TeacherQuestionBankDetailPage() {
  const { bankId = '' } = useParams()
  const { data: bank, isLoading: isBankLoading } = useBankDetailQuery(bankId)
  const { data: fetchedQuestions = [], isLoading: isQuestionsLoading } = useQuestionsByBankQuery(bankId)
  const updateBankMutation = useUpdateBankMutation()
  const deleteQuestionMutation = useDeleteQuestionMutation()

  const [keyword, setKeyword] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [difficultyFilter, setDifficultyFilter] = useState('')
  const [topicFilter, setTopicFilter] = useState('')
  const [deleteQuestionId, setDeleteQuestionId] = useState<number | null>(null)
  const [metaDraft, setMetaDraft] = useState<{ bankId: string; description: string; tags: string } | null>(null)

  const bankQuestions = bank?.questions?.length ? bank.questions : fetchedQuestions
  const description = metaDraft?.bankId === bankId ? metaDraft.description : (bank?.description ?? '')
  const tagsText = metaDraft?.bankId === bankId ? metaDraft.tags : (bank?.tags.join(', ') ?? '')

  if (isBankLoading || isQuestionsLoading) return <PageStateCard message="Đang tải chi tiết bộ câu hỏi..." />
  if (!bank) {
    return <PageStateCard message="Không tìm thấy bộ câu hỏi." backTo="/teacher/question-banks" backLabel="Quay lại danh sách" />
  }

  const topics = Array.from(new Set(bankQuestions.map((q) => q.topic).filter(Boolean)))
  const query = appliedQuery.trim().toLowerCase()
  const visibleQuestions = bankQuestions.filter((q) => {
    if (difficultyFilter && q.difficulty.toUpperCase() !== difficultyFilter) return false
    if (topicFilter && q.topic !== topicFilter) return false
    if (!query) return true
    return [q.content, q.topic, q.difficulty, ...q.options.map((o) => o.content)].join(' ').toLowerCase().includes(query)
  })

  async function handleSaveMeta(e: React.FormEvent) {
    e.preventDefault()
    if (!bank) return
    try {
      await updateBankMutation.mutateAsync({
        id: bank.id,
        description: description.trim(),
        tags: tagsText.split(',').map((t) => t.trim()).filter(Boolean),
      })
      setMetaDraft(null)
      toast.success('Đã lưu mô tả và tags của ngân hàng câu hỏi')
    } catch {
      toast.error('Không thể cập nhật thông tin ngân hàng câu hỏi')
    }
  }

  const selectCls = 'min-h-10 rounded-lg border border-line-subtle bg-surface-card px-3 text-sm'

  return (
    <div className="space-y-4">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <Heading level={1} className="text-lg font-bold">{bank.subjectCode} — {bank.subjectName}</Heading>
          <Text size="sm" tone="muted">
            {[bank.semesterCode ? `Học kỳ ${bank.semesterCode}` : null, bank.description].filter(Boolean).join(' · ')}
          </Text>
          <Form className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end" aria-label="Cập nhật mô tả và tags ngân hàng" noValidate onSubmit={(e) => void handleSaveMeta(e)}>
            <FormField id="bank-desc" label="Mô tả ngân hàng" className="sm:min-w-56 sm:flex-1">
              <Input
                id="bank-desc"
                value={description}
                placeholder="Mô tả ngắn gọn về ngân hàng môn học"
                onChange={(e) => setMetaDraft({ bankId, description: e.target.value, tags: tagsText })}
              />
            </FormField>
            <FormField id="bank-tags" label="Tags (cách nhau bởi dấu phẩy)" className="sm:min-w-56 sm:flex-1">
              <Input
                id="bank-tags"
                value={tagsText}
                placeholder="giữa kỳ, cuối kỳ"
                onChange={(e) => setMetaDraft({ bankId, description, tags: e.target.value })}
              />
            </FormField>
            <SubmitButton variant="outline" size="sm" className="min-h-11 shrink-0" loading={updateBankMutation.isPending}>
              Lưu thay đổi
            </SubmitButton>
          </Form>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            leftIcon={<Download size={14} />}
            disabled={visibleQuestions.length === 0}
            onClick={async () => {
              try {
                const safeCode = (bank.subjectCode || `bank-${bank.id}`).toLowerCase().replace(/[^a-z0-9-_]/g, '-')
                await exportQuestionsToExcel(`ngan-hang-${safeCode}.xlsx`, visibleQuestions)
                toast.success(`Đã xuất ${visibleQuestions.length} câu hỏi ra file Excel (.xlsx)`)
              } catch {
                toast.error('Không thể xuất file Excel')
              }
            }}
          >
            Xuất Excel ({visibleQuestions.length} câu)
          </Button>
          <ButtonLink to={`/teacher/question-banks/${bank.id}/import`} variant="outline" size="sm" leftIcon={<FileUp size={14} />}>Nạp Excel</ButtonLink>
          <ButtonLink to={`/teacher/question-banks/${bank.id}/questions/new`} variant="primary" size="sm" leftIcon={<Plus size={14} />}>Thêm câu</ButtonLink>
        </div>
      </header>

      <div className="flex flex-wrap gap-1.5">
        {bank.tags.map((tag) => <Badge key={tag} tone="info" size="sm">{tag}</Badge>)}
      </div>

      <Card as="section" className="border border-line-subtle bg-surface-card p-3 shadow-none sm:p-4">
        <Heading level={2} className="mb-3 text-sm font-bold">Danh sách câu hỏi ({bankQuestions.length})</Heading>
        <SearchFilterBar
          id="question-search"
          ariaLabel="Tìm câu hỏi"
          placeholder="Nội dung, chủ đề hoặc đáp án"
          value={keyword}
          appliedQuery={appliedQuery}
          applyVariant="outline"
          onChange={setKeyword}
          onApply={() => setAppliedQuery(keyword)}
          onClear={() => { setKeyword(''); setAppliedQuery(''); setDifficultyFilter(''); setTopicFilter('') }}
        />
        <div className="mb-3 flex flex-wrap gap-2">
          <select aria-label="Lọc theo độ khó" className={selectCls} value={difficultyFilter} onChange={(e) => setDifficultyFilter(e.target.value)}>
            <option value="">Tất cả độ khó</option>
            <option value="EASY">Dễ</option>
            <option value="MEDIUM">Trung bình</option>
            <option value="HARD">Khó</option>
          </select>
          <select aria-label="Lọc theo chủ đề" className={selectCls} value={topicFilter} onChange={(e) => setTopicFilter(e.target.value)}>
            <option value="">Tất cả chủ đề</option>
            {topics.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Nội dung &amp; Đáp án</TableHead>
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
                    className="h-auto min-h-8 justify-start whitespace-normal px-0 text-left font-normal text-fg-primary"
                  >
                    {q.content}
                  </ButtonLink>
                  <Text size="xs" tone="muted" className="mt-0.5 block">
                    {formatOptionsSummary(q.options)}
                  </Text>
                </TableCell>
                <TableCell>{toEditorQuestionType(q.questionType)}</TableCell>
                <TableCell>{q.difficulty}</TableCell>
                <TableCell>{q.topic}</TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-2">
                    <ButtonLink
                      to={`/teacher/question-banks/${bank.id}/questions/${q.id}`}
                      variant="outline"
                      size="sm"
                      leftIcon={<Pencil size={12} />}
                    >
                      Sửa
                    </ButtonLink>
                    <Button type="button" variant="danger" size="sm" onClick={() => setDeleteQuestionId(q.id)}>Xóa</Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {visibleQuestions.length === 0 && (
          <Text size="sm" tone="muted" className="py-6 text-center">Không có câu hỏi khớp từ khóa.</Text>
        )}
      </Card>
      <ConfirmDialog
        open={Boolean(deleteQuestionId)}
        onClose={() => setDeleteQuestionId(null)}
        title="Xóa câu hỏi?"
        description={visibleQuestions.find((q) => q.id === deleteQuestionId)?.content ?? 'Câu hỏi này sẽ bị xóa khỏi bộ.'}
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
