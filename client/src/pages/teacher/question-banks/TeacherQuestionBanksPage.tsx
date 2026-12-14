import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Copy, Plus } from 'lucide-react'
import { Card, Badge } from '@/components/ui/data-display'
import { Button, ButtonLink } from '@/components/ui/actions'
import { Form, FormField, Input, Textarea } from '@/components/ui/forms'
import { Heading, Text } from '@/components/ui/typography'
import { ConfirmDialog } from '@/components/ui/overlay'
import {
  useAcademicCatalogQuery,
  useBanksListQuery,
  useCloneBankMutation,
  useCreateBankMutation,
  useDeleteBankMutation,
} from '@/hooks/queries'
import { toast } from '@/lib/toast'

export default function TeacherQuestionBanksPage() {
  const [searchParams] = useSearchParams()
  const filterSubjectId = searchParams.get('subjectId')
  const filterSubjectNum = filterSubjectId ? Number(filterSubjectId) : undefined

  const { data: catalog } = useAcademicCatalogQuery()
  const { data: banks = [], isLoading } = useBanksListQuery(
    filterSubjectNum && Number.isFinite(filterSubjectNum) ? filterSubjectNum : undefined
  )
  const createBankMutation = useCreateBankMutation()
  const cloneBankMutation = useCloneBankMutation()
  const deleteBankMutation = useDeleteBankMutation()

  const subjects = catalog?.subjects ?? []
  const [deleteBankId, setDeleteBankId] = useState<number | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [name, setName] = useState('')
  const [subjectId, setSubjectId] = useState(filterSubjectId || '')
  const [description, setDescription] = useState('')
  const [tags, setTags] = useState('')
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})

  useEffect(() => {
    if (!subjectId && subjects.length > 0) {
      setSubjectId(filterSubjectId || String(subjects[0].id))
    }
  }, [subjects, subjectId, filterSubjectId])

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    const next: Record<string, string | undefined> = {}
    if (!name.trim()) next.name = 'Nhập tên bộ câu hỏi'
    if (!subjectId) next.subjectId = 'Chọn môn'
    setErrors(next)
    if (Object.keys(next).length > 0) return

    try {
      const bank = await createBankMutation.mutateAsync({
        name: name.trim(),
        subjectId: Number(subjectId),
        description: description.trim(),
        tags: tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      })
      toast.success(`Đã tạo bộ “${bank.name}”`)
      setShowCreate(false)
      setName('')
      setDescription('')
      setTags('')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể tạo bộ câu hỏi')
    }
  }

  return (
    /* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Page stack] */
    <div className="space-y-4">
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Title] */}
        <div>
          <Heading level={1} className="text-lg font-bold">
            Ngân hàng câu hỏi
          </Heading>
          <Text size="xs" tone="muted">
            Tạo bộ, nhân bản, nạp câu hỏi CSV — lưu trữ trực tiếp trên máy chủ SQLite
          </Text>
        </div>
        <Button type="button" variant="primary" size="sm" leftIcon={<Plus size={14} />} onClick={() => setShowCreate((v) => !v)}>
          {showCreate ? 'Đóng form' : 'Tạo bộ mới'}
        </Button>
      </header>

      {showCreate ? (
        <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
          <Form onSubmit={(e) => void handleCreate(e)} noValidate className="space-y-3">
            <FormField id="bank-name" label="Tên bộ câu hỏi" error={errors.name} required>
              <Input
                id="bank-name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  setErrors((prev) => ({ ...prev, name: undefined }))
                }}
              />
            </FormField>
            <FormField id="bank-subject" label="Môn" error={errors.subjectId} required>
              <select
                id="bank-subject"
                className="min-h-11 w-full rounded-lg border border-line-subtle bg-surface-card px-3"
                value={subjectId}
                onChange={(e) => {
                  setSubjectId(e.target.value)
                  setErrors((prev) => ({ ...prev, subjectId: undefined }))
                }}
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField id="bank-desc" label="Mô tả">
              <Textarea id="bank-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
            </FormField>
            <FormField id="bank-tags" label="Tags" hint="Cách nhau bởi dấu phẩy">
              <Input id="bank-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="cuối kỳ, IT4062" />
            </FormField>
            <Button type="submit" variant="primary" size="sm" disabled={createBankMutation.isPending}>
              Lưu bộ câu hỏi
            </Button>
          </Form>
        </Card>
      ) : null}

      {isLoading ? (
        <Card as="section" className="border border-line-subtle bg-surface-card p-6 text-center shadow-none">
          <Text tone="muted">Đang tải danh sách ngân hàng câu hỏi...</Text>
        </Card>
      ) : (
        <ul className="m-0 list-none space-y-3 p-0">
          {banks.map((bank) => (
            <li key={bank.id}>
              <Card as="article" className="border border-line-subtle bg-surface-card p-4 shadow-none">
                <header className="mb-2 flex flex-wrap items-start justify-between gap-2">
                  <Heading level={2} className="text-base font-bold">
                    {bank.name}
                  </Heading>
                  <Badge tone="neutral" size="sm">
                    {bank.questionCount} câu
                  </Badge>
                </header>
                <Text size="sm" tone="muted" className="mb-2 block">
                  {[bank.subjectCode, bank.subjectName, bank.description].filter(Boolean).join(' · ')}
                </Text>
                {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Tag row] */}
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {bank.tags.map((tag) => (
                    <Badge key={tag} tone="info" size="sm">
                      {tag}
                    </Badge>
                  ))}
                </div>
                <footer className="flex flex-wrap gap-2">
                  <ButtonLink to={`/teacher/question-banks/${bank.id}`} variant="primary" size="sm">
                    Chi tiết
                  </ButtonLink>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    leftIcon={<Copy size={14} />}
                    disabled={cloneBankMutation.isPending}
                    onClick={async () => {
                      try {
                        const cloned = await cloneBankMutation.mutateAsync(bank.id)
                        toast.success(`Đã nhân bản “${cloned.name}”`)
                      } catch {
                        toast.error('Không thể nhân bản bộ câu hỏi')
                      }
                    }}
                  >
                    Nhân bản
                  </Button>
                  <Button type="button" variant="danger" size="sm" onClick={() => setDeleteBankId(bank.id)}>
                    Xóa
                  </Button>
                </footer>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={Boolean(deleteBankId)}
        onClose={() => setDeleteBankId(null)}
        title="Xóa bộ câu hỏi?"
        description={`Bộ “${banks.find((bank) => bank.id === deleteBankId)?.name ?? ''}” và các câu hỏi bên trong sẽ bị lưu trữ/gỡ bỏ.`}
        confirmLabel="Xóa bộ"
        cancelLabel="Hủy"
        variant="danger"
        onConfirm={async () => {
          if (!deleteBankId) return
          try {
            await deleteBankMutation.mutateAsync(deleteBankId)
            setDeleteBankId(null)
            toast.success('Đã xóa bộ câu hỏi')
          } catch {
            toast.error('Không thể xóa bộ câu hỏi')
          }
        }}
      />
    </div>
  )
}
