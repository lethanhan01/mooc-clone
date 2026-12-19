import { useEffect, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Checkbox } from '@/components/ui/Checkbox'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Form, FormField } from '@/components/ui/Form'
import { Input } from '@/components/ui/Input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/Table'
import { Heading, Text } from '@/components/ui/Typography'
import { PageStateCard } from '@/components/shared/PageStateCard'
import {
  useAcademicCatalogQuery,
  useCreateSemesterMutation,
  useCreateSubjectMutation,
  useDeleteSemesterMutation,
  useDeleteSubjectMutation,
  useUpdateSemesterMutation,
  useUpdateSubjectMutation,
} from '@/api'
import { toast } from '@/utils/toast'
import type { SemesterDto, SubjectDto } from '@/types'

export default function TeacherAcademicPage() {
  const { data: catalog, isLoading } = useAcademicCatalogQuery()
  const createSemesterMutation = useCreateSemesterMutation()
  const updateSemesterMutation = useUpdateSemesterMutation()
  const deleteSemesterMutation = useDeleteSemesterMutation()
  const createSubjectMutation = useCreateSubjectMutation()
  const updateSubjectMutation = useUpdateSubjectMutation()
  const deleteSubjectMutation = useDeleteSubjectMutation()

  const semesters = catalog?.semesters ?? []
  const subjects = catalog?.subjects ?? []

  const [selectedSemesterId, setSelectedSemesterId] = useState<number>(0)

  // Semester form state
  const [showSemForm, setShowSemForm] = useState(false)
  const [editingSemester, setEditingSemester] = useState<SemesterDto | null>(null)
  const [semCode, setSemCode] = useState('')
  const [semLabel, setSemLabel] = useState('')
  const [semIsCurrent, setSemIsCurrent] = useState(false)
  const [deleteSemTarget, setDeleteSemTarget] = useState<SemesterDto | null>(null)

  // Subject form state
  const [showSubForm, setShowSubForm] = useState(false)
  const [editingSubject, setEditingSubject] = useState<SubjectDto | null>(null)
  const [subCode, setSubCode] = useState('')
  const [subName, setSubName] = useState('')
  const [subDept, setSubDept] = useState('CNTT')
  const [subDesc, setSubDesc] = useState('')
  const [deleteSubTarget, setDeleteSubTarget] = useState<SubjectDto | null>(null)

  useEffect(() => {
    if (semesters.length === 0) {
      setSelectedSemesterId(0)
      return
    }
    const stillExists = semesters.some((s) => s.id === selectedSemesterId)
    if (!stillExists) {
      const current = semesters.find((s) => s.isCurrent) ?? semesters[0]
      setSelectedSemesterId(current.id)
    }
  }, [semesters, selectedSemesterId])

  const activeSemester = semesters.find((s) => s.id === selectedSemesterId) ?? null
  const semesterSubjects = subjects.filter((s) => s.semesterId === selectedSemesterId)

  function openCreateSemester() {
    setEditingSemester(null)
    setSemCode('')
    setSemLabel('')
    setSemIsCurrent(semesters.length === 0)
    setShowSemForm(true)
  }

  function openEditSemester(sem: SemesterDto) {
    setEditingSemester(sem)
    setSemCode(sem.code)
    setSemLabel(sem.label)
    setSemIsCurrent(sem.isCurrent)
    setShowSemForm(true)
  }

  async function handleSaveSemester(e: React.FormEvent) {
    e.preventDefault()
    if (!semCode.trim() || !semLabel.trim()) {
      toast.error('Vui lòng nhập đầy đủ mã kỳ học và tên kỳ học')
      return
    }
    try {
      if (editingSemester) {
        const updated = await updateSemesterMutation.mutateAsync({
          semesterId: editingSemester.id,
          code: semCode.trim().toUpperCase(),
          label: semLabel.trim(),
          isCurrent: semIsCurrent,
        })
        toast.success(`Đã cập nhật kỳ học ${updated.code}`)
      } else {
        const created = await createSemesterMutation.mutateAsync({
          code: semCode.trim().toUpperCase(),
          label: semLabel.trim(),
          isCurrent: semIsCurrent,
        })
        setSelectedSemesterId(created.id)
        toast.success(`Đã thêm kỳ học ${created.code}`)
      }
      setShowSemForm(false)
      setEditingSemester(null)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu kỳ học')
    }
  }

  function openCreateSubject() {
    setEditingSubject(null)
    setSubCode('')
    setSubName('')
    setSubDept('CNTT')
    setSubDesc('')
    setShowSubForm(true)
  }

  function openEditSubject(sub: SubjectDto) {
    setEditingSubject(sub)
    setSubCode(sub.code)
    setSubName(sub.name)
    setSubDept(sub.department || 'CNTT')
    setSubDesc('')
    setShowSubForm(true)
  }

  async function handleSaveSubject(e: React.FormEvent) {
    e.preventDefault()
    if (!selectedSemesterId) {
      toast.error('Vui lòng tạo hoặc chọn một kỳ học trước')
      return
    }
    if (!subCode.trim() || !subName.trim()) {
      toast.error('Vui lòng nhập đầy đủ mã môn và tên môn học')
      return
    }
    try {
      if (editingSubject) {
        const updated = await updateSubjectMutation.mutateAsync({
          subjectId: editingSubject.id,
          code: subCode.trim().toUpperCase(),
          name: subName.trim(),
          department: subDept.trim() || 'CNTT',
        })
        toast.success(`Đã cập nhật môn ${updated.code} — ${updated.name}`)
      } else {
        const created = await createSubjectMutation.mutateAsync({
          code: subCode.trim().toUpperCase(),
          name: subName.trim(),
          department: subDept.trim() || 'CNTT',
          semesterId: selectedSemesterId,
          description: subDesc.trim(),
        })
        toast.success(`Đã thêm môn ${created.code} và tự động khởi tạo ngân hàng câu hỏi`)
      }
      setShowSubForm(false)
      setEditingSubject(null)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu môn học')
    }
  }

  if (isLoading) return <PageStateCard message="Đang tải danh mục kỳ học và môn học..." />

  return (
    <div className="space-y-6">
      <header>
        <Heading level={1} className="text-lg font-bold">Kỳ học &amp; Môn học</Heading>
        <Text size="xs" tone="muted">
          Quản lý kỳ học và danh sách môn học trong từng kỳ — mỗi môn học tương ứng duy nhất 1 ngân hàng câu hỏi
        </Text>
      </header>

      {/* Khối 1: Quản lý Kỳ học */}
      <Card as="section" className="space-y-3 border border-line-subtle bg-surface-card p-4 shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <Heading level={2} className="text-base font-bold">Danh sách kỳ học ({semesters.length})</Heading>
            <Text size="xs" tone="muted">Chọn một kỳ học để xem và quản lý toàn bộ môn học trong kỳ đó</Text>
          </div>
          <Button type="button" variant="primary" size="sm" leftIcon={<Plus size={14} />} onClick={openCreateSemester}>
            Thêm kỳ học
          </Button>
        </div>

        {showSemForm && (
          <Form onSubmit={(e) => void handleSaveSemester(e)} noValidate className="rounded-lg border border-line-subtle p-3">
            <Heading level={3} className="mb-2 text-sm font-semibold">
              {editingSemester ? `Chỉnh sửa kỳ học ${editingSemester.code}` : 'Thêm kỳ học mới'}
            </Heading>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <FormField id="sem-code" label="Mã kỳ học" required>
                <Input id="sem-code" value={semCode} onChange={(e) => setSemCode(e.target.value)} placeholder="VD: 2025.2" />
              </FormField>
              <FormField id="sem-label" label="Tên kỳ học" required className="sm:col-span-2">
                <Input id="sem-label" value={semLabel} onChange={(e) => setSemLabel(e.target.value)} placeholder="VD: Học kỳ 2 năm học 2025-2026" />
              </FormField>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <Checkbox
                id="sem-is-current"
                label="Đặt làm kỳ học hiện tại"
                checked={semIsCurrent}
                onCheckedChange={(checked) => setSemIsCurrent(Boolean(checked))}
              />
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => { setShowSemForm(false); setEditingSemester(null) }}>
                  Hủy
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={createSemesterMutation.isPending || updateSemesterMutation.isPending}>
                  {editingSemester ? 'Cập nhật kỳ học' : 'Lưu kỳ học'}
                </Button>
              </div>
            </div>
          </Form>
        )}

        {semesters.length === 0 ? (
          <Text size="sm" tone="muted" className="py-4 text-center">Chưa có kỳ học nào. Hãy bấm “Thêm kỳ học” để bắt đầu.</Text>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {semesters.map((sem) => {
              const count = subjects.filter((s) => s.semesterId === sem.id).length
              const isSelected = sem.id === selectedSemesterId
              return (
                <div
                  key={sem.id}
                  className={`flex flex-col justify-between rounded-lg border p-3 transition-colors ${
                    isSelected ? 'border-action-accent bg-action-accent-soft/30' : 'border-line-subtle bg-surface-card'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedSemesterId(sem.id)}
                    className="mb-2 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-fg-primary">{sem.code}</span>
                      {sem.isCurrent && <Badge tone="success" size="sm">Hiện tại</Badge>}
                      <Badge tone="neutral" size="sm">{count} môn</Badge>
                    </div>
                    <Text size="xs" tone="muted" className="mt-0.5 block">{sem.label}</Text>
                  </button>
                  <div className="flex flex-wrap gap-1.5">
                    <Button type="button" variant="outline" size="sm" leftIcon={<Pencil size={12} />} onClick={() => openEditSemester(sem)}>
                      Sửa
                    </Button>
                    <Button type="button" variant="danger" size="sm" leftIcon={<Trash2 size={12} />} onClick={() => setDeleteSemTarget(sem)}>
                      Xóa
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Card>

      {/* Khối 2: Quản lý Môn học trong kỳ đang chọn */}
      <Card as="section" className="space-y-3 border border-line-subtle bg-surface-card p-4 shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <Heading level={2} className="text-base font-bold">
              Môn học {activeSemester ? `— ${activeSemester.code} (${activeSemester.label})` : ''} ({semesterSubjects.length})
            </Heading>
            <Text size="xs" tone="muted">
              Thêm môn học mới sẽ tự động khởi tạo ngân hàng câu hỏi tương ứng (1-1)
            </Text>
          </div>
          <Button
            type="button"
            variant="primary"
            size="sm"
            leftIcon={<Plus size={14} />}
            disabled={!activeSemester}
            onClick={openCreateSubject}
          >
            Thêm môn học
          </Button>
        </div>

        {showSubForm && activeSemester && (
          <Form onSubmit={(e) => void handleSaveSubject(e)} noValidate className="rounded-lg border border-line-subtle p-3">
            <Heading level={3} className="mb-2 text-sm font-semibold">
              {editingSubject ? `Chỉnh sửa môn ${editingSubject.code}` : `Thêm môn học vào kỳ ${activeSemester.code}`}
            </Heading>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <FormField id="sub-code" label="Mã môn" required>
                <Input id="sub-code" value={subCode} onChange={(e) => setSubCode(e.target.value)} placeholder="VD: IT4062" />
              </FormField>
              <FormField id="sub-name" label="Tên môn học" required>
                <Input id="sub-name" value={subName} onChange={(e) => setSubName(e.target.value)} placeholder="VD: Lập trình mạng" />
              </FormField>
              <FormField id="sub-dept" label="Khoa / Bộ môn">
                <Input id="sub-dept" value={subDept} onChange={(e) => setSubDept(e.target.value)} placeholder="CNTT" />
              </FormField>
            </div>
            {!editingSubject && (
              <div className="mt-3">
                <FormField id="sub-desc" label="Mô tả ngân hàng câu hỏi (tùy chọn)">
                  <Input id="sub-desc" value={subDesc} onChange={(e) => setSubDesc(e.target.value)} placeholder="Mô tả ngắn gọn cho ngân hàng môn học" />
                </FormField>
              </div>
            )}
            <div className="mt-3 flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => { setShowSubForm(false); setEditingSubject(null) }}>
                Hủy
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={createSubjectMutation.isPending || updateSubjectMutation.isPending}>
                {editingSubject ? 'Cập nhật môn học' : 'Lưu môn học'}
              </Button>
            </div>
          </Form>
        )}

        {!activeSemester ? (
          <Text size="sm" tone="muted" className="py-4 text-center">Hãy tạo và chọn một kỳ học ở phía trên.</Text>
        ) : semesterSubjects.length === 0 ? (
          <Text size="sm" tone="muted" className="py-4 text-center">Kỳ {activeSemester.code} chưa có môn học nào.</Text>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Mã môn</TableHead>
                  <TableHead>Tên môn học</TableHead>
                  <TableHead>Khoa / Bộ môn</TableHead>
                  <TableHead>Ngân hàng câu hỏi</TableHead>
                  <TableHead className="text-right">Thao tác</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {semesterSubjects.map((sub) => (
                  <TableRow key={sub.id}>
                    <TableCell className="font-medium">{sub.code}</TableCell>
                    <TableCell>{sub.name}</TableCell>
                    <TableCell>{sub.department}</TableCell>
                    <TableCell>
                      {sub.bankId ? (
                        <ButtonLink to={`/teacher/question-banks/${sub.bankId}`} variant="outline" size="sm">
                          Mở ngân hàng ({sub.questionCount ?? 0} câu)
                        </ButtonLink>
                      ) : (
                        <Badge tone="neutral" size="sm">Chưa có</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        <Button type="button" variant="outline" size="sm" onClick={() => openEditSubject(sub)}>
                          Sửa
                        </Button>
                        <Button type="button" variant="danger" size="sm" onClick={() => setDeleteSubTarget(sub)}>
                          Xóa
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(deleteSemTarget)}
        onClose={() => setDeleteSemTarget(null)}
        title="Xóa kỳ học?"
        description={`Xác nhận xóa kỳ học “${deleteSemTarget?.code ?? ''} — ${deleteSemTarget?.label ?? ''}”. Chỉ xóa được khi kỳ không còn môn học nào.`}
        confirmLabel="Xóa kỳ học"
        cancelLabel="Hủy"
        variant="danger"
        onConfirm={async () => {
          if (!deleteSemTarget) return
          try {
            await deleteSemesterMutation.mutateAsync(deleteSemTarget.id)
            setDeleteSemTarget(null)
            toast.success('Đã xóa kỳ học')
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Không thể xóa kỳ học')
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteSubTarget)}
        onClose={() => setDeleteSubTarget(null)}
        title="Xóa môn học và ngân hàng câu hỏi?"
        description={`Xóa môn “${deleteSubTarget?.code ?? ''} — ${deleteSubTarget?.name ?? ''}” sẽ đồng thời gỡ bỏ ngân hàng câu hỏi tương ứng (chỉ thực hiện được khi chưa gắn với phòng thi nào).`}
        confirmLabel="Xóa môn học"
        cancelLabel="Hủy"
        variant="danger"
        onConfirm={async () => {
          if (!deleteSubTarget) return
          try {
            await deleteSubjectMutation.mutateAsync(deleteSubTarget.id)
            setDeleteSubTarget(null)
            toast.success('Đã xóa môn học và ngân hàng câu hỏi')
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Không thể xóa môn học')
          }
        }}
      />
    </div>
  )
}
