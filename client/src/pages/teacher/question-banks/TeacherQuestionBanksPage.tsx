import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Copy, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Form, FormField } from '@/components/ui/Form'
import { Input } from '@/components/ui/Input'
import { Textarea } from '@/components/ui/Textarea'
import { Heading, Text } from '@/components/ui/Typography'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { PageStateCard } from '@/components/shared/PageStateCard'
import {
  useAcademicCatalogQuery,
  useBanksListQuery,
  useCloneBankMutation,
  useCreateBankMutation,
  useCreateSubjectMutation,
  useDeleteBankMutation,
} from '@/api'
import { toast } from '@/utils/toast'

export default function TeacherQuestionBanksPage() {
  const [searchParams] = useSearchParams()
  const filterSubjectId = searchParams.get('subjectId')
  const filterSubjectNum = filterSubjectId ? Number(filterSubjectId) : undefined

  const { data: catalog } = useAcademicCatalogQuery()
  const { data: banks = [], isLoading } = useBanksListQuery(
    filterSubjectNum && Number.isFinite(filterSubjectNum) ? filterSubjectNum : undefined
  )
  const createBankMutation = useCreateBankMutation()
  const createSubjectMutation = useCreateSubjectMutation()
  const cloneBankMutation = useCloneBankMutation()
  const deleteBankMutation = useDeleteBankMutation()

  const subjects = catalog?.subjects ?? []
  const [deleteBankId, setDeleteBankId] = useState<number | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [showSubjectForm, setShowSubjectForm] = useState(false)
  const [subjCode, setSubjCode] = useState('')
  const [subjName, setSubjName] = useState('')
  const [name, setName] = useState('')
  const [subjectId, setSubjectId] = useState(filterSubjectId || '')
  const [description, setDescription] = useState('')
  const [tags, setTags] = useState('')
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})

  useEffect(() => {
    if (!subjectId && subjects.length > 0) setSubjectId(filterSubjectId || String(subjects[0].id))
  }, [subjects, subjectId, filterSubjectId])

  async function handleCreateSubject(e: React.FormEvent) {
    e.preventDefault()
    if (!subjCode.trim() || !subjName.trim()) {
      toast.error('Nhập đủ mã môn và tên môn học')
      return
    }
    try {
      const created = await createSubjectMutation.mutateAsync({ code: subjCode.trim().toUpperCase(), name: subjName.trim() })
      setSubjectId(String(created.id))
      setSubjCode(''); setSubjName(''); setShowSubjectForm(false)
      toast.success(`Đã thêm môn ${created.code} — ${created.name}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể thêm môn học')
    }
  }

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
        tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
      })
      toast.success(`Đã tạo bộ “${bank.name}”`)
      setShowCreate(false); setName(''); setDescription(''); setTags('')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể tạo bộ câu hỏi')
    }
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <Heading level={1} className="text-lg font-bold">Ngân hàng câu hỏi</Heading>
          <Text size="xs" tone="muted">Tạo bộ, nhân bản, nạp câu hỏi Excel (.xlsx) — lưu trữ trực tiếp trên máy chủ SQLite</Text>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" leftIcon={<Plus size={14} />} onClick={() => setShowSubjectForm((v) => !v)}>
            {showSubjectForm ? 'Đóng môn' : 'Thêm môn'}
          </Button>
          <Button type="button" variant="primary" size="sm" leftIcon={<Plus size={14} />} onClick={() => setShowCreate((v) => !v)}>
            {showCreate ? 'Đóng form' : 'Tạo bộ mới'}
          </Button>
        </div>
      </header>

      {showSubjectForm && (
        <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
          <Form onSubmit={(e) => void handleCreateSubject(e)} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <FormField id="subj-code" label="Mã môn" required className="sm:w-40">
              <Input id="subj-code" value={subjCode} onChange={(e) => setSubjCode(e.target.value)} placeholder="Mã môn" />
            </FormField>
            <FormField id="subj-name" label="Tên môn học" required className="sm:flex-1">
              <Input id="subj-name" value={subjName} onChange={(e) => setSubjName(e.target.value)} placeholder="Tên môn học" />
            </FormField>
            <Button type="submit" variant="primary" size="sm" className="min-h-11" disabled={createSubjectMutation.isPending}>Lưu môn</Button>
          </Form>
        </Card>
      )}

      {showCreate && (
        <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
          <Form onSubmit={(e) => void handleCreate(e)} noValidate className="space-y-3">
            <FormField id="bank-name" label="Tên bộ câu hỏi" error={errors.name} required>
              <Input id="bank-name" value={name} onChange={(e) => { setName(e.target.value); setErrors((p) => ({ ...p, name: undefined })) }} />
            </FormField>
            <FormField id="bank-subject" label="Môn" error={errors.subjectId} required>
              <select
                id="bank-subject"
                className="min-h-11 w-full rounded-lg border border-line-subtle bg-surface-card px-3"
                value={subjectId}
                onChange={(e) => { setSubjectId(e.target.value); setErrors((p) => ({ ...p, subjectId: undefined })) }}
              >
                {subjects.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}
              </select>
            </FormField>
            <FormField id="bank-desc" label="Mô tả">
              <Textarea id="bank-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
            </FormField>
            <FormField id="bank-tags" label="Tags" hint="Cách nhau bởi dấu phẩy">
              <Input id="bank-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="giữa kỳ, cuối kỳ" />
            </FormField>
            <Button type="submit" variant="primary" size="sm" disabled={createBankMutation.isPending}>Lưu bộ câu hỏi</Button>
          </Form>
        </Card>
      )}

      {isLoading ? (
        <PageStateCard message="Đang tải danh sách ngân hàng câu hỏi..." />
      ) : (
        <ul className="m-0 list-none space-y-3 p-0">
          {banks.map((bank) => (
            <li key={bank.id}>
              <Card as="article" className="border border-line-subtle bg-surface-card p-4 shadow-none">
                <header className="mb-2 flex flex-wrap items-start justify-between gap-2">
                  <Heading level={2} className="text-base font-bold">{bank.name}</Heading>
                  <Badge tone="neutral" size="sm">{bank.questionCount} câu</Badge>
                </header>
                <Text size="sm" tone="muted" className="mb-2 block">
                  {[bank.subjectCode, bank.subjectName, bank.description].filter(Boolean).join(' · ')}
                </Text>
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {bank.tags.map((tag) => <Badge key={tag} tone="info" size="sm">{tag}</Badge>)}
                </div>
                <footer className="flex flex-wrap gap-2">
                  <ButtonLink to={`/teacher/question-banks/${bank.id}`} variant="primary" size="sm">Chi tiết</ButtonLink>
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
                  <Button type="button" variant="danger" size="sm" onClick={() => setDeleteBankId(bank.id)}>Xóa</Button>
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
        description={`Bộ “${banks.find((b) => b.id === deleteBankId)?.name ?? ''}” và các câu hỏi bên trong sẽ bị lưu trữ/gỡ bỏ.`}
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
