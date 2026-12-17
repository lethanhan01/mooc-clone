import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Card } from '@/components/ui/data-display'
import { Form, FormField, Input } from '@/components/ui/forms'
import { Button, ButtonLink, SubmitButton } from '@/components/ui/actions'
import { Heading, Text } from '@/components/ui/typography'
import { ConfirmDialog } from '@/components/ui/overlay'
import { PageStateCard } from '@/components/shared/PageStateCard'
import {
  useAcademicCatalogQuery,
  useBanksListQuery,
  useCreateRoomMutation,
  useDeleteRoomMutation,
  useRoomDetailQuery,
  useUpdateRoomMutation,
} from '@/hooks/queries'
import { toast } from '@/lib/toast'
import type { RoomMode, RoomSummaryDto, BatchCreateRoomsResponse } from '@/types'

function toDatetimeLocal(iso?: string | null) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export default function TeacherRoomCreatePage() {
  const navigate = useNavigate()
  const { roomId = '' } = useParams()
  const isEdit = Boolean(roomId)

  const { data: catalog } = useAcademicCatalogQuery()
  const { data: banks = [] } = useBanksListQuery()
  const { data: existing, isLoading: isExistingLoading } = useRoomDetailQuery(roomId, {
    polling: false,
  })

  const createRoomMutation = useCreateRoomMutation()
  const updateRoomMutation = useUpdateRoomMutation()
  const deleteRoomMutation = useDeleteRoomMutation()

  const subjects = catalog?.subjects ?? []
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [initialized, setInitialized] = useState(false)

  const [name, setName] = useState('Phòng thi trực tuyến mới')
  const [roomCode, setRoomCode] = useState(`RM${String(Date.now()).slice(-4)}`)
  const [subjectId, setSubjectId] = useState<string>('')
  const [questionBankId, setQuestionBankId] = useState<string>('')
  const [mode, setMode] = useState<RoomMode>('EXAM')
  const [visibility, setVisibility] = useState<'PUBLIC' | 'PRIVATE'>('PUBLIC')
  const [capacity, setCapacity] = useState(100)
  const [durationMinutes, setDurationMinutes] = useState(45)
  const [roomCount, setRoomCount] = useState(1)
  const [openAt, setOpenAt] = useState(() => new Date().toISOString().slice(0, 16))
  const [closeAt, setCloseAt] = useState(() => {
    const d = new Date()
    d.setHours(d.getHours() + 3)
    return d.toISOString().slice(0, 16)
  })
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})

  useEffect(() => {
    if (!isEdit) {
      if (!subjectId && subjects.length > 0) setSubjectId(String(subjects[0].id))
      if (!questionBankId && banks.length > 0) setQuestionBankId(String(banks[0].id))
    }
  }, [isEdit, subjects, banks, subjectId, questionBankId])

  useEffect(() => {
    if (isEdit && existing && !initialized) {
      setName(existing.name)
      setRoomCode(existing.roomCode)
      if (existing.subjectId) setSubjectId(String(existing.subjectId))
      if (existing.bankId) setQuestionBankId(String(existing.bankId))
      setMode(existing.mode === 'PRACTICE' ? 'PRACTICE' : 'EXAM')
      setVisibility(existing.visibility?.toUpperCase() === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC')
      setCapacity(existing.maxParticipants ?? 100)
      setDurationMinutes(Math.max(1, Math.round(existing.durationSeconds / 60)))
      if (existing.openAt) setOpenAt(toDatetimeLocal(existing.openAt))
      if (existing.closeAt) setCloseAt(toDatetimeLocal(existing.closeAt))
      setInitialized(true)
    }
  }, [isEdit, existing, initialized])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const next: Record<string, string | undefined> = {}
    const trimmedCode = roomCode.trim().toUpperCase()
    if (!name.trim()) next.name = 'Nhập tên phòng'
    if (!trimmedCode) next.roomCode = 'Nhập mã phòng'
    else if (trimmedCode.length > 12) next.roomCode = 'Mã phòng tối đa 12 ký tự'
    if (!subjectId) next.subjectId = 'Chọn môn'
    if (capacity < 1) next.capacity = 'Sức chứa tối thiểu 1'
    if (durationMinutes < 1 || durationMinutes > 120) next.duration = 'Thời lượng từ 1 đến 120 phút'
    if (!isEdit && (roomCount < 1 || roomCount > 20)) next.roomCount = 'Từ 1 đến 20 phòng'
    if (!questionBankId) next.bank = 'Chọn ngân hàng câu hỏi'
    setErrors(next)
    if (Object.keys(next).length > 0) return

    const selectedSubject = subjects.find((s) => String(s.id) === subjectId)
    const selectedBank = banks.find((b) => String(b.id) === questionBankId)
    const durationSeconds = durationMinutes * 60

    try {
      if (isEdit && existing) {
        await updateRoomMutation.mutateAsync({
          id: existing.id,
          payload: {
            name: name.trim(),
            subjectId: Number(subjectId),
            bankId: Number(questionBankId),
            topic: selectedSubject?.name ?? selectedBank?.subjectName ?? existing.topic ?? 'Tổng hợp',
            mode,
            visibility,
            maxParticipants: capacity,
            durationSeconds,
            openAt: openAt ? new Date(openAt).toISOString() : undefined,
            closeAt: closeAt ? new Date(closeAt).toISOString() : undefined,
          },
        })
        toast.success('Đã cập nhật thông tin phòng thi')
        navigate('/teacher/rooms')
        return
      }

      const res = await createRoomMutation.mutateAsync({
        roomCode: trimmedCode,
        name: name.trim(),
        subjectId: Number(subjectId),
        bankId: Number(questionBankId),
        topic: selectedSubject?.name ?? selectedBank?.subjectName ?? 'Tổng hợp',
        mode,
        visibility,
        maxParticipants: capacity,
        durationSeconds,
        roomCount,
        openAt: openAt ? new Date(openAt).toISOString() : undefined,
        closeAt: closeAt ? new Date(closeAt).toISOString() : undefined,
      })

      const firstCode =
        'rooms' in (res as BatchCreateRoomsResponse)
          ? (res as BatchCreateRoomsResponse).rooms[0]?.roomCode
          : (res as RoomSummaryDto).roomCode

      toast.success(roomCount > 1 ? `Đã tạo ${roomCount} phòng thi trên máy chủ` : 'Đã tạo phòng thi mới')
      navigate(firstCode ? `/teacher/rooms/${firstCode}/assign` : '/teacher/rooms')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu phòng thi')
    }
  }

  if (isEdit && isExistingLoading) {
    return <PageStateCard message="Đang tải cấu hình phòng thi..." />
  }

  if (isEdit && !existing) {
    return (
      <PageStateCard
        message="Không tìm thấy phòng thi để chỉnh sửa."
        backTo="/teacher/rooms"
        backLabel="Quay lại danh sách"
      />
    )
  }

  return (
    <Card as="article" className="space-y-6 rounded-2xl border-line-subtle bg-surface-card p-6 shadow-none sm:p-8">
      <header>
        <Heading level={1} className="text-xl font-extrabold sm:text-2xl">
          {isEdit ? `Chỉnh sửa phòng thi · ${existing?.roomCode}` : 'Tạo phòng thi mới'}
        </Heading>
        <Text size="sm" tone="muted" className="mt-1">
          Chọn ngân hàng câu hỏi. Server C11 tự động lấy câu hỏi từ bộ đề và giữ phân bố độ khó.
        </Text>
      </header>

      <Form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-5">
        <FormField id="room-name" label="Tên phòng thi" error={errors.name} required>
          <Input id="room-name" value={name} onChange={(e) => setName(e.target.value)} />
        </FormField>

        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Create-room meta grid] */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField id="room-code" label="Mã phòng (tối đa 12 ký tự)" error={errors.roomCode} required>
            <Input
              id="room-code"
              value={roomCode}
              disabled={isEdit}
              onChange={(e) => setRoomCode(e.target.value)}
            />
          </FormField>
          <FormField id="room-subject" label="Môn thi" error={errors.subjectId} required>
            <select
              id="room-subject"
              className="min-h-11 w-full rounded-lg border border-line-subtle bg-surface-card px-3"
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
            >
              <option value="">— Chọn môn thi —</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField
            id="room-bank"
            label="Ngân hàng câu hỏi"
            error={errors.bank}
            hint="Câu hỏi sẽ được lấy tự động từ ngân hàng đã chọn khi sinh viên bắt đầu làm bài."
            required
          >
            <select
              id="room-bank"
              className="min-h-11 w-full rounded-lg border border-line-subtle bg-surface-card px-3"
              value={questionBankId}
              onChange={(e) => {
                setQuestionBankId(e.target.value)
                setErrors((prev) => ({ ...prev, bank: undefined }))
              }}
            >
              <option value="">— Chọn ngân hàng —</option>
              {banks.map((bank) => (
                <option key={bank.id} value={bank.id}>
                  {bank.name} · {bank.questionCount} câu
                </option>
              ))}
            </select>
          </FormField>
          <FormField id="room-mode" label="Chế độ phòng" required>
            {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Mode toggle] */}
            <div className="flex flex-wrap gap-2">
              {(['EXAM', 'PRACTICE'] as const).map((m) => (
                <Button
                  key={m}
                  type="button"
                  size="sm"
                  variant={mode === m ? 'primary' : 'outline'}
                  onClick={() => setMode(m)}
                >
                  {m === 'EXAM' ? 'Thi chính thức' : 'Luyện tập'}
                </Button>
              ))}
            </div>
          </FormField>
          <FormField id="room-visibility" label="Quyền truy cập phòng">
            {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Visibility toggle] */}
            <div className="flex flex-wrap gap-2">
              {(['PUBLIC', 'PRIVATE'] as const).map((v) => (
                <Button
                  key={v}
                  type="button"
                  size="sm"
                  variant={visibility === v ? 'primary' : 'outline'}
                  onClick={() => setVisibility(v)}
                >
                  {v === 'PUBLIC' ? 'Công khai' : 'Riêng tư (chỉ SV được gán)'}
                </Button>
              ))}
            </div>
          </FormField>
          <FormField id="room-capacity" label="Sức chứa (số thí sinh)" error={errors.capacity} required>
            <Input
              id="room-capacity"
              type="number"
              min={1}
              value={capacity}
              onChange={(e) => setCapacity(Number(e.target.value))}
            />
          </FormField>
          {isEdit ? null : (
            <FormField id="room-count" label="Số lượng phòng tạo lần này" error={errors.roomCount} required>
              <Input
                id="room-count"
                type="number"
                min={1}
                max={20}
                value={roomCount}
                onChange={(e) => setRoomCount(Number(e.target.value))}
              />
            </FormField>
          )}
          <FormField id="room-duration" label="Thời lượng làm bài (phút)" error={errors.duration} required>
            <Input
              id="room-duration"
              type="number"
              min={1}
              max={120}
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value))}
            />
          </FormField>
          <FormField id="room-open" label="Mở phòng từ">
            <Input id="room-open" type="datetime-local" value={openAt} onChange={(e) => setOpenAt(e.target.value)} />
          </FormField>
          <FormField id="room-close" label="Đóng phòng lúc">
            <Input id="room-close" type="datetime-local" value={closeAt} onChange={(e) => setCloseAt(e.target.value)} />
          </FormField>
        </div>

        <footer className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
          <ButtonLink to="/teacher/rooms" variant="outline" size="md">
            Hủy
          </ButtonLink>
          {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Save and delete actions] */}
          <div className="flex flex-wrap gap-2">
            {isEdit ? (
              <Button type="button" variant="danger" size="md" onClick={() => setConfirmDelete(true)}>
                Xóa
              </Button>
            ) : null}
            <SubmitButton
              variant="primary"
              size="md"
              loading={createRoomMutation.isPending || updateRoomMutation.isPending}
            >
              {isEdit ? 'Lưu chỉnh sửa' : 'Lưu phòng thi »'}
            </SubmitButton>
          </div>
        </footer>
      </Form>
      <ConfirmDialog
        open={confirmDelete && Boolean(existing)}
        onClose={() => setConfirmDelete(false)}
        title="Xóa phòng thi?"
        description={existing ? `Phòng “${existing.name}” sẽ bị xóa khỏi cơ sở dữ liệu SQLite.` : ''}
        confirmLabel="Xóa phòng"
        cancelLabel="Hủy"
        variant="danger"
        onConfirm={async () => {
          if (!existing) return
          try {
            await deleteRoomMutation.mutateAsync(existing.id)
            toast.success('Đã xóa phòng thi')
            navigate('/teacher/rooms')
          } catch {
            toast.error('Không thể xóa phòng thi')
          }
        }}
      />
    </Card>
  )
}
