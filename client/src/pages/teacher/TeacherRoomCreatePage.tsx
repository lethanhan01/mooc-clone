import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Card } from '@/components/ui/Card'
import { Form, FormField } from '@/components/ui/Form'
import { Input } from '@/components/ui/Input'
import { Button, ButtonLink, SubmitButton } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { PageStateCard } from '@/components/shared/PageStateCard'
import {
  useAcademicCatalogQuery,
  useBanksListQuery,
  useCreateRoomMutation,
  useDeleteRoomMutation,
  useRoomDetailQuery,
  useUpdateRoomMutation,
} from '@/api'
import { toast } from '@/utils/toast'
import type { RoomMode, RoomSummaryDto, BatchCreateRoomsResponse } from '@/types'

function splitEqualDifficulty(total: number) {
  const safe = Math.max(1, Math.min(64, Math.floor(total) || 1))
  const base = Math.floor(safe / 3)
  const rem = safe % 3
  return {
    easyCount: base + (rem >= 1 ? 1 : 0),
    mediumCount: base + (rem >= 2 ? 1 : 0),
    hardCount: base,
  }
}

const SELECT_CLS = 'min-h-11 w-full rounded-lg border border-line-subtle bg-surface-card px-3'

export default function TeacherRoomCreatePage() {
  const navigate = useNavigate()
  const { roomId = '' } = useParams()
  const isEdit = Boolean(roomId)

  const { data: catalog } = useAcademicCatalogQuery()
  const { data: banks = [] } = useBanksListQuery()
  const { data: existing, isLoading: isExistingLoading } = useRoomDetailQuery(roomId, { polling: false })
  const createRoomMutation = useCreateRoomMutation()
  const updateRoomMutation = useUpdateRoomMutation()
  const deleteRoomMutation = useDeleteRoomMutation()

  const subjects = catalog?.subjects ?? []
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [initialized, setInitialized] = useState(false)

  const [name, setName] = useState('')
  const [roomCode, setRoomCode] = useState('')
  const [subjectId, setSubjectId] = useState('')
  const [questionBankId, setQuestionBankId] = useState('')
  const [mode, setMode] = useState<RoomMode>('EXAM')
  const [visibility, setVisibility] = useState<'PUBLIC' | 'PRIVATE'>('PUBLIC')
  const [capacity, setCapacity] = useState(100)
  const [durationMinutes, setDurationMinutes] = useState(45)
  const [totalQuestions, setTotalQuestions] = useState(6)
  const [questionsTouched, setQuestionsTouched] = useState(false)
  const [roomCount, setRoomCount] = useState(1)
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})

  useEffect(() => {
    if (!isEdit) {
      if (!subjectId && subjects.length > 0) setSubjectId(String(subjects[0].id))
      if (!questionBankId && banks.length > 0) {
        setQuestionBankId(String(banks[0].id))
        if (!questionsTouched && banks[0].questionCount > 0) {
          setTotalQuestions(Math.min(64, banks[0].questionCount))
        }
      }
    }
  }, [isEdit, subjects, banks, subjectId, questionBankId, questionsTouched])

  useEffect(() => {
    if (!isEdit || !existing || initialized) return
    setName(existing.name)
    setRoomCode(existing.roomCode)
    if (existing.subjectId) setSubjectId(String(existing.subjectId))
    if (existing.bankId) setQuestionBankId(String(existing.bankId))
    setMode(existing.mode === 'PRACTICE' ? 'PRACTICE' : 'EXAM')
    setVisibility(existing.visibility?.toUpperCase() === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC')
    setCapacity(existing.maxParticipants ?? 100)
    setDurationMinutes(existing.durationSeconds > 0 ? Math.max(1, Math.round(existing.durationSeconds / 60)) : 45)
    const existingTotal = (existing.easyCount || 0) + (existing.mediumCount || 0) + (existing.hardCount || 0)
    if (existingTotal > 0) setTotalQuestions(existingTotal)
    setInitialized(true)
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
    if (!isEdit && (roomCount < 1 || roomCount > 20)) next.roomCount = 'Từ 1 đến 20 phòng'
    if (mode === 'EXAM' && (durationMinutes < 1 || durationMinutes > 120)) next.duration = 'Thời lượng từ 1 đến 120 phút'
    if (totalQuestions < 1 || totalQuestions > 64) next.totalQuestions = 'Số câu hỏi mỗi đề từ 1 đến 64'
    if (!questionBankId) next.bank = 'Chọn ngân hàng câu hỏi'
    setErrors(next)
    if (Object.keys(next).length > 0) return

    const selectedSubject = subjects.find((s) => String(s.id) === subjectId)
    const selectedBank = banks.find((b) => String(b.id) === questionBankId)
    const diffSplit = splitEqualDifficulty(totalQuestions)
    const sharedPayload = {
      name: name.trim(),
      bankId: Number(questionBankId),
      topic: selectedSubject?.name ?? selectedBank?.subjectName ?? existing?.topic ?? 'Tổng hợp',
      mode,
      visibility,
      totalQuestions,
      ...diffSplit,
      maxParticipants: capacity,
      durationSeconds: mode === 'PRACTICE' ? 0 : durationMinutes * 60,
    }

    try {
      if (isEdit && existing) {
        await updateRoomMutation.mutateAsync({ id: existing.id, payload: sharedPayload })
        toast.success('Đã cập nhật thông tin phòng thi')
        navigate('/teacher/rooms')
        return
      }
      const res = await createRoomMutation.mutateAsync({ ...sharedPayload, roomCode: trimmedCode, roomCount })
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

  if (isEdit && isExistingLoading) return <PageStateCard message="Đang tải cấu hình phòng thi..." />
  if (isEdit && !existing) {
    return <PageStateCard message="Không tìm thấy phòng thi để chỉnh sửa." backTo="/teacher/rooms" backLabel="Quay lại danh sách" />
  }

  const difficultySplit = splitEqualDifficulty(totalQuestions)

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
          <Input id="room-name" value={name} placeholder="Nhập tên phòng thi" onChange={(e) => setName(e.target.value)} />
        </FormField>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField id="room-code" label="Mã phòng (tối đa 12 ký tự)" error={errors.roomCode} required>
            <Input id="room-code" value={roomCode} placeholder="Nhập mã phòng" disabled={isEdit} onChange={(e) => setRoomCode(e.target.value)} />
          </FormField>
          <FormField id="room-subject" label="Môn thi" error={errors.subjectId} required>
            <select
              id="room-subject"
              className={SELECT_CLS}
              value={subjectId}
              onChange={(e) => {
                const nextSubId = e.target.value
                setSubjectId(nextSubId)
                const matchedBank = banks.find((b) => String(b.subjectId) === nextSubId)
                if (matchedBank) {
                  setQuestionBankId(String(matchedBank.id))
                  setErrors((prev) => ({ ...prev, bank: undefined }))
                  if (!isEdit && !questionsTouched && matchedBank.questionCount > 0) {
                    setTotalQuestions(Math.min(64, matchedBank.questionCount))
                  }
                }
              }}
            >
              <option value="">— Chọn môn thi —</option>
              {subjects.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}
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
              className={SELECT_CLS}
              value={questionBankId}
              onChange={(e) => {
                const val = e.target.value
                setQuestionBankId(val)
                setErrors((prev) => ({ ...prev, bank: undefined }))
                if (!isEdit && !questionsTouched) {
                  const picked = banks.find((b) => String(b.id) === val)
                  if (picked && picked.questionCount > 0) {
                    setTotalQuestions(Math.min(64, picked.questionCount))
                  }
                }
              }}
            >
              <option value="">— Chọn ngân hàng —</option>
              {banks.map((b) => <option key={b.id} value={b.id}>{b.subjectCode} — {b.subjectName} · {b.questionCount} câu</option>)}
            </select>
          </FormField>
          <FormField id="room-mode" label="Chế độ phòng" required>
            <div className="flex flex-wrap gap-2">
              {(['EXAM', 'PRACTICE'] as const).map((m) => (
                <Button key={m} type="button" size="sm" variant={mode === m ? 'primary' : 'outline'} onClick={() => setMode(m)}>
                  {m === 'EXAM' ? 'Thi chính thức' : 'Luyện tập'}
                </Button>
              ))}
            </div>
          </FormField>
          <FormField id="room-visibility" label="Quyền truy cập phòng">
            <div className="flex flex-wrap gap-2">
              {(['PUBLIC', 'PRIVATE'] as const).map((v) => (
                <Button key={v} type="button" size="sm" variant={visibility === v ? 'primary' : 'outline'} onClick={() => setVisibility(v)}>
                  {v === 'PUBLIC' ? 'Công khai' : 'Riêng tư (chỉ SV được gán)'}
                </Button>
              ))}
            </div>
          </FormField>
          <FormField id="room-capacity" label="Sức chứa (số thí sinh)" error={errors.capacity} required>
            <Input id="room-capacity" type="number" min={1} value={capacity} onChange={(e) => setCapacity(Number(e.target.value))} />
          </FormField>
          <FormField
            id="room-questions"
            label="Số câu hỏi mỗi đề"
            error={errors.totalQuestions}
            hint={`Chia đều: ${difficultySplit.easyCount} Dễ · ${difficultySplit.mediumCount} Trung bình · ${difficultySplit.hardCount} Khó (tự random theo từng thí sinh)`}
            required
          >
            <Input
              id="room-questions"
              type="number"
              min={1}
              max={64}
              value={totalQuestions}
              onChange={(e) => {
                setQuestionsTouched(true)
                setTotalQuestions(Number(e.target.value))
                setErrors((prev) => ({ ...prev, totalQuestions: undefined }))
              }}
            />
          </FormField>
          {!isEdit && (
            <FormField id="room-count" label="Số lượng phòng tạo lần này" error={errors.roomCount} required>
              <Input id="room-count" type="number" min={1} max={20} value={roomCount} onChange={(e) => setRoomCount(Number(e.target.value))} />
            </FormField>
          )}
          {mode === 'PRACTICE' ? (
            <FormField id="room-duration" label="Thời lượng làm bài">
              <div className="flex min-h-11 items-center rounded-lg border border-line-subtle bg-surface-sunken px-3 text-sm font-medium text-fg-secondary">
                Không giới hạn thời gian (được làm vô số lần & xem đáp án)
              </div>
            </FormField>
          ) : (
            <FormField id="room-duration" label="Thời lượng làm bài (phút)" error={errors.duration} required>
              <Input id="room-duration" type="number" min={1} max={120} value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value))} />
            </FormField>
          )}
        </div>

        <footer className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
          <ButtonLink to="/teacher/rooms" variant="outline" size="md">Hủy</ButtonLink>
          <div className="flex flex-wrap gap-2">
            {isEdit && <Button type="button" variant="danger" size="md" onClick={() => setConfirmDelete(true)}>Xóa</Button>}
            <SubmitButton variant="primary" size="md" loading={createRoomMutation.isPending || updateRoomMutation.isPending}>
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
