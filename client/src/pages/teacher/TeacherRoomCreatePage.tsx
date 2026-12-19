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
  useBanksListQuery,
  useCreateRoomMutation,
  useDeleteRoomMutation,
  useRoomDetailQuery,
  useUpdateRoomMutation,
} from '@/api'
import { fromDateTimeLocalInput, toDateTimeLocalInput } from '@/utils/date'
import { toast } from '@/utils/toast'
import type { RoomMode } from '@/types'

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

function defaultSchedule(durationMinutes: number) {
  const startMs = Math.ceil((Date.now() + 5 * 60_000) / 60_000) * 60_000
  const spanMin = Math.max(Math.ceil(durationMinutes * 1.5) + 15, 60)
  return {
    startsAtLocal: toDateTimeLocalInput(new Date(startMs)),
    endsAtLocal: toDateTimeLocalInput(new Date(startMs + spanMin * 60_000)),
  }
}

const SELECT_CLS = 'min-h-11 w-full rounded-lg border border-line-subtle bg-surface-card px-3'

export default function TeacherRoomCreatePage() {
  const navigate = useNavigate()
  const { roomId = '' } = useParams()
  const isEdit = Boolean(roomId)

  const { data: banks = [] } = useBanksListQuery()
  const { data: existing, isLoading: isExistingLoading } = useRoomDetailQuery(roomId, { polling: false })
  const createRoomMutation = useCreateRoomMutation()
  const updateRoomMutation = useUpdateRoomMutation()
  const deleteRoomMutation = useDeleteRoomMutation()

  const [confirmDelete, setConfirmDelete] = useState(false)
  const [initialized, setInitialized] = useState(false)

  const initialDates = defaultSchedule(45)
  const [name, setName] = useState('')
  const [questionBankId, setQuestionBankId] = useState('')
  const [mode, setMode] = useState<RoomMode>('EXAM')
  const [visibility, setVisibility] = useState<'PUBLIC' | 'PRIVATE'>('PUBLIC')
  const [capacity, setCapacity] = useState(100)
  const [durationMinutes, setDurationMinutes] = useState(45)
  const [totalQuestions, setTotalQuestions] = useState(6)
  const [questionsTouched, setQuestionsTouched] = useState(false)
  const [startsAtLocal, setStartsAtLocal] = useState(initialDates.startsAtLocal)
  const [endsAtLocal, setEndsAtLocal] = useState(initialDates.endsAtLocal)
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})

  useEffect(() => {
    if (!isEdit && !questionBankId && banks.length > 0) {
      setQuestionBankId(String(banks[0].id))
      if (!questionsTouched && banks[0].questionCount > 0) {
        setTotalQuestions(Math.min(64, banks[0].questionCount))
      }
    }
  }, [isEdit, banks, questionBankId, questionsTouched])

  useEffect(() => {
    if (!isEdit || !existing || initialized) return
    setName(existing.name)
    if (existing.bankId) setQuestionBankId(String(existing.bankId))
    setMode(existing.mode === 'PRACTICE' ? 'PRACTICE' : 'EXAM')
    setVisibility(existing.visibility?.toUpperCase() === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC')
    setCapacity(existing.maxParticipants ?? 100)
    setDurationMinutes(existing.durationSeconds > 0 ? Math.max(1, Math.round(existing.durationSeconds / 60)) : 45)
    const existingTotal = (existing.easyCount || 0) + (existing.mediumCount || 0) + (existing.hardCount || 0)
    if (existingTotal > 0) setTotalQuestions(existingTotal)
    setStartsAtLocal(toDateTimeLocalInput(existing.startsAt))
    setEndsAtLocal(toDateTimeLocalInput(existing.endsAt))
    setInitialized(true)
  }, [isEdit, existing, initialized])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const next: Record<string, string | undefined> = {}
    if (!name.trim()) next.name = 'Nhập tên phòng thi'
    if (!questionBankId) next.bank = 'Chọn ngân hàng câu hỏi (môn thi)'
    if (capacity < 1) next.capacity = 'Sức chứa tối thiểu 1'
    if (mode === 'EXAM' && (durationMinutes < 1 || durationMinutes > 120)) {
      next.duration = 'Thời lượng từ 1 đến 120 phút'
    }
    if (totalQuestions < 1 || totalQuestions > 64) next.totalQuestions = 'Số câu hỏi mỗi đề từ 1 đến 64'

    const startsIso = fromDateTimeLocalInput(startsAtLocal)
    const endsIso = fromDateTimeLocalInput(endsAtLocal)
    if (!startsIso) next.startsAt = 'Chọn thời gian bắt đầu'
    if (!endsIso) next.endsAt = 'Chọn thời gian kết thúc'

    if (startsIso && endsIso) {
      const startsMs = Date.parse(startsIso)
      const endsMs = Date.parse(endsIso)
      const nowMs = Date.now()
      const origStartsLocal = existing ? toDateTimeLocalInput(existing.startsAt) : ''
      const isWaitingOrNew = !isEdit || existing?.status?.toUpperCase() === 'WAITING'
      if (isWaitingOrNew && (!isEdit || startsAtLocal !== origStartsLocal) && startsMs <= nowMs) {
        next.startsAt = 'Thời gian bắt đầu phải lớn hơn thời điểm hiện tại'
      }
      if (endsMs <= startsMs) {
        next.endsAt = 'Thời gian kết thúc phải sau thời gian bắt đầu'
      } else if (mode === 'EXAM' && 2 * (endsMs - startsMs) <= 3 * durationMinutes * 60_000) {
        const minSpan = Math.ceil(durationMinutes * 1.5)
        next.endsAt = `Khoảng mở phòng phải lớn hơn 1,5 lần thời lượng làm bài (trên ${minSpan} phút)`
      }
    }

    setErrors(next)
    if (Object.keys(next).length > 0 || !startsIso || !endsIso) return

    const selectedBank = banks.find((b) => String(b.id) === questionBankId)
    const diffSplit = splitEqualDifficulty(totalQuestions)
    const payload = {
      name: name.trim(),
      bankId: Number(questionBankId),
      topic: selectedBank?.subjectName ?? existing?.topic ?? 'Tổng hợp',
      mode,
      visibility,
      totalQuestions,
      ...diffSplit,
      maxParticipants: capacity,
      durationSeconds: mode === 'PRACTICE' ? 0 : durationMinutes * 60,
      startsAt: startsIso,
      endsAt: endsIso,
    }

    try {
      if (isEdit && existing) {
        await updateRoomMutation.mutateAsync({ id: existing.id, payload })
        toast.success('Đã cập nhật thông tin phòng thi')
        navigate('/teacher/rooms')
        return
      }
      const created = await createRoomMutation.mutateAsync(payload)
      toast.success(`Đã tạo phòng thi #${created.id}`)
      navigate(`/teacher/rooms/${created.id}/assign`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu phòng thi')
    }
  }

  if (isEdit && isExistingLoading) return <PageStateCard message="Đang tải cấu hình phòng thi..." />
  if (isEdit && !existing) {
    return <PageStateCard message="Không tìm thấy phòng thi để chỉnh sửa." backTo="/teacher/rooms" backLabel="Quay lại danh sách" />
  }

  const difficultySplit = splitEqualDifficulty(totalQuestions)
  const minWindowHint = mode === 'EXAM'
    ? `Phải cách giờ bắt đầu hơn 1,5× thời lượng (> ${Math.ceil(durationMinutes * 1.5)} phút). SV vào muộn quá 50% thời lượng sẽ không được vào thi.`
    : 'Phòng luyện tập tự động mở tại thời gian bắt đầu và đóng tại thời gian kết thúc.'

  return (
    <Card as="article" className="space-y-6 rounded-2xl border-line-subtle bg-surface-card p-6 shadow-none sm:p-8">
      <header>
        <Heading level={1} className="text-xl font-extrabold sm:text-2xl">
          {isEdit ? `Chỉnh sửa phòng thi · #${existing?.id}` : 'Tạo phòng thi mới'}
        </Heading>
        <Text size="sm" tone="muted" className="mt-1">
          Mã phòng tự động cấp theo ID trong CSDL. Phòng tự động mở đúng thời gian bắt đầu và đóng đúng thời gian kết thúc.
        </Text>
      </header>

      <Form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-5">
        <FormField id="room-name" label="Tên phòng thi" error={errors.name} required>
          <Input
            id="room-name"
            value={name}
            placeholder="Nhập tên phòng thi"
            onChange={(e) => {
              setName(e.target.value)
              setErrors((prev) => ({ ...prev, name: undefined }))
            }}
          />
        </FormField>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField
            id="room-bank"
            label="Ngân hàng câu hỏi (Môn thi)"
            error={errors.bank}
            hint="Mỗi môn học gắn 1–1 với một ngân hàng câu hỏi; đề thi được bốc tự động từ ngân hàng này."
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
              <option value="">— Chọn ngân hàng / môn thi —</option>
              {banks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.subjectCode} — {b.subjectName} · {b.questionCount} câu
                </option>
              ))}
            </select>
          </FormField>

          <FormField id="room-mode" label="Chế độ phòng" required>
            <div className="flex flex-wrap gap-2">
              {(['EXAM', 'PRACTICE'] as const).map((m) => (
                <Button
                  key={m}
                  type="button"
                  size="sm"
                  variant={mode === m ? 'primary' : 'outline'}
                  onClick={() => {
                    setMode(m)
                    setErrors((prev) => ({ ...prev, duration: undefined, endsAt: undefined }))
                  }}
                >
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
            <Input
              id="room-capacity"
              type="number"
              min={1}
              value={capacity}
              onChange={(e) => {
                setCapacity(Number(e.target.value))
                setErrors((prev) => ({ ...prev, capacity: undefined }))
              }}
            />
          </FormField>

          <FormField
            id="room-questions"
            label="Số câu hỏi mỗi đề"
            error={errors.totalQuestions}
            hint={`Chia đều: ${difficultySplit.easyCount} Dễ · ${difficultySplit.mediumCount} Trung bình · ${difficultySplit.hardCount} Khó`}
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

          {mode === 'PRACTICE' ? (
            <FormField id="room-duration" label="Thời lượng làm bài">
              <div className="flex min-h-11 items-center rounded-lg border border-line-subtle bg-surface-sunken px-3 text-sm font-medium text-fg-secondary">
                Không giới hạn thời lượng riêng (làm nhiều lần trong khung giờ phòng mở)
              </div>
            </FormField>
          ) : (
            <FormField id="room-duration" label="Thời lượng làm bài (phút)" error={errors.duration} required>
              <Input
                id="room-duration"
                type="number"
                min={1}
                max={120}
                value={durationMinutes}
                onChange={(e) => {
                  setDurationMinutes(Number(e.target.value))
                  setErrors((prev) => ({ ...prev, duration: undefined, endsAt: undefined }))
                }}
              />
            </FormField>
          )}

          <FormField id="room-starts-at" label="Thời gian bắt đầu" error={errors.startsAt} required>
            <Input
              id="room-starts-at"
              type="datetime-local"
              value={startsAtLocal}
              onChange={(e) => {
                setStartsAtLocal(e.target.value)
                setErrors((prev) => ({ ...prev, startsAt: undefined, endsAt: undefined }))
              }}
            />
          </FormField>

          <FormField id="room-ends-at" label="Thời gian kết thúc" error={errors.endsAt} hint={minWindowHint} required>
            <Input
              id="room-ends-at"
              type="datetime-local"
              value={endsAtLocal}
              onChange={(e) => {
                setEndsAtLocal(e.target.value)
                setErrors((prev) => ({ ...prev, endsAt: undefined }))
              }}
            />
          </FormField>
        </div>

        <footer className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
          <ButtonLink to="/teacher/rooms" variant="outline" size="md">Hủy</ButtonLink>
          <div className="flex flex-wrap gap-2">
            {isEdit && existing ? (
              <ButtonLink to={`/teacher/rooms/${existing.id}/assign`} variant="outline" size="md">
                Phân sinh viên
              </ButtonLink>
            ) : null}
            {isEdit ? <Button type="button" variant="danger" size="md" onClick={() => setConfirmDelete(true)}>Xóa</Button> : null}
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
