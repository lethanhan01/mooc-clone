/**
 * @file TeacherRoomCreatePage.tsx
 * @route `/teacher/rooms/create` (tạo mới) và `/teacher/rooms/:roomId/edit` (chỉnh sửa / xóa).
 *
 * Vai trò nghiệp vụ:
 * - Tái sử dụng chung 1 trang form cho cả 3 thao tác quản lý vòng đời cấu hình phòng thi (schema v2):
 *   1. Tạo phòng mới: gắn ngân hàng câu hỏi (`bankId`), chế độ (`EXAM`/`PRACTICE`), quyền truy cập (`PUBLIC`/`PRIVATE`),
 *      sức chứa (`maxParticipants`), số câu hỏi mỗi đề (tự chia đều 3 độ khó), thời lượng và khung giờ `startsAt` – `endsAt`.
 *   2. Chỉnh sửa phòng hiện có (`isEdit = true`): nạp sẵn cấu hình hiện tại từ SQLite để giáo viên cập nhật.
 *   3. Xóa phòng thi (khi `isEdit = true`): qua hộp thoại xác nhận `ConfirmDialog`.
 * - Lưu ý nghiệp vụ khung giờ thi chính thức (`EXAM`): bắt buộc thỏa bất đẳng thức `2 * (endsMs - startsMs) > 3 * durationMinutes * 60_000`
 *   (tức khoảng mở phòng phải > 1,5 lần thời lượng làm bài) để khớp luật cho phép sinh viên vào muộn tối đa 50% thời lượng.
 *
 * API / TanStack Query / Mutation sử dụng (qua `ROOM_LIST_REQ`, `BANK_LIST_REQ`, `ROOM_CREATE_REQ`):
 * - `useBanksListQuery()` -> nạp danh sách ngân hàng câu hỏi (mỗi ngân hàng tương ứng 1–1 với môn học).
 * - `useRoomDetailQuery(roomId, { polling: false })` -> lấy cấu hình phòng cần sửa (chỉ bật khi `roomId` hợp lệ).
 * - `useCreateRoomMutation()` -> tạo phòng mới, thành công chuyển thẳng sang `/teacher/rooms/:id/assign`.
 * - `useUpdateRoomMutation()` -> lưu chỉnh sửa, thành công quay về `/teacher/rooms`.
 * - `useDeleteRoomMutation()` -> xóa phòng thi khỏi SQLite, thành công quay về `/teacher/rooms`.
 *
 * Sự kiện realtime liên quan:
 * - Không đăng ký broadcast PUSH trực tiếp; các mutation đều invalidate `queryKeys.rooms.all`.
 */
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

/**
 * Chia đều tổng số câu hỏi của mỗi đề thi cho 3 mức độ khó: Dễ (`easyCount`), Trung bình (`mediumCount`), Khó (`hardCount`).
 *
 * @param total Tổng số câu hỏi mong muốn (sẽ được kẹp trong đoạn `[1, 64]`).
 * @returns Đối tượng `{ easyCount, mediumCount, hardCount }` có tổng đúng bằng `safe`.
 *
 * Thuật toán:
 * 1. Làm tròn xuống và ép giá trị về khoảng an toàn `[1, 64]` (phòng trường hợp input rỗng hoặc NaN thì fallback `1`).
 * 2. Tính phần nguyên `base = floor(safe / 3)` và phần dư `rem = safe % 3`.
 * 3. Phân bổ phần dư theo thứ tự ưu tiên: nếu `rem >= 1` cộng thêm 1 câu Dễ; nếu `rem >= 2` cộng thêm 1 câu Trung bình.
 *    Ví dụ: `total = 8` -> `base = 2, rem = 2` -> `3 Dễ, 3 Trung bình, 2 Khó`.
 */
function splitEqualDifficulty(total: number) {
  // Ép số nguyên và kẹp biên [1, 64] khớp với giới hạn số câu tối đa của backend C11.
  const safe = Math.max(1, Math.min(64, Math.floor(total) || 1))
  const base = Math.floor(safe / 3)
  const rem = safe % 3
  return {
    easyCount: base + (rem >= 1 ? 1 : 0),
    mediumCount: base + (rem >= 2 ? 1 : 0),
    hardCount: base,
  }
}

/**
 * Sinh khung thời gian mở/đóng phòng mặc định hợp lệ cho ô input `datetime-local`.
 *
 * @param durationMinutes Thời lượng làm bài dự kiến tính bằng phút (ví dụ: 45).
 * @returns Đối tượng `{ startsAtLocal, endsAtLocal }` định dạng `YYYY-MM-DDTHH:mm` theo múi giờ máy local.
 *
 * Thuật toán:
 * 1. Đặt giờ bắt đầu sau thời điểm hiện tại 5 phút và làm tròn lên mốc phút chẵn (`Math.ceil(... / 60_000) * 60_000`).
 * 2. Tính độ rộng khung giờ `spanMin = max(ceil(durationMinutes * 1.5) + 15, 60)` để luôn lớn hơn hẳn ngưỡng 1,5× thời lượng
 *    và tối thiểu 60 phút, giúp người dùng tạo phòng nhanh không bị dính lỗi validation khung giờ.
 * 3. Chuyển đổi sang chuỗi `datetime-local` qua helper `toDateTimeLocalInput`.
 */
function defaultSchedule(durationMinutes: number) {
  // Đẩy giờ mở phòng lên +5 phút và làm tròn lên đầu phút kế tiếp.
  const startMs = Math.ceil((Date.now() + 5 * 60_000) / 60_000) * 60_000
  // Bảo đảm khoảng mở phòng > 1.5× thời lượng (+15 phút đệm an toàn) và ít nhất 60 phút.
  const spanMin = Math.max(Math.ceil(durationMinutes * 1.5) + 15, 60)
  return {
    startsAtLocal: toDateTimeLocalInput(new Date(startMs)),
    endsAtLocal: toDateTimeLocalInput(new Date(startMs + spanMin * 60_000)),
  }
}

/** Chuỗi class Tailwind dùng chung cho thẻ `<select>` chọn ngân hàng câu hỏi. */
const SELECT_CLS = 'min-h-11 w-full rounded-lg border border-line-subtle bg-surface-card px-3'

/**
 * Trang form tạo mới, chỉnh sửa và xóa phòng thi (dùng chung cho 2 route create & edit).
 *
 * @param Không nhận props (tự xác định chế độ tạo mới hay chỉnh sửa qua param `roomId` trên URL).
 * @returns Giao diện `<Card>` chứa form cấu hình phòng thi và `ConfirmDialog` xóa phòng (chỉ hiện khi `isEdit`).
 *
 * Thuật toán:
 * 1. Nếu `!isEdit`: tự chọn ngân hàng đầu tiên và gợi ý `totalQuestions = min(64, bank.questionCount)` khi giáo viên chưa tự chỉnh.
 * 2. Nếu `isEdit`: dùng cờ `initialized` để nạp dữ liệu phòng `existing` vào state form đúng 1 lần duy nhất.
 * 3. Khi submit (`handleSubmit`): validate tất cả ràng buộc -> tính `splitEqualDifficulty` -> gọi create hoặc update mutation.
 * 4. Với chế độ `PRACTICE`, gửi `durationSeconds = 0` (không giới hạn thời gian riêng mỗi lượt làm bài).
 */
export default function TeacherRoomCreatePage() {
  const navigate = useNavigate()
  // Lấy `roomId` từ URL; có giá trị -> chế độ chỉnh sửa (`isEdit = true`), rỗng -> chế độ tạo mới.
  const { roomId = '' } = useParams()
  const isEdit = Boolean(roomId)

  // Tải danh sách ngân hàng câu hỏi và (nếu là edit) cấu hình phòng thi hiện tại (tắt polling để không đè form).
  const { data: banks = [] } = useBanksListQuery()
  const { data: existing, isLoading: isExistingLoading } = useRoomDetailQuery(roomId, { polling: false })
  const createRoomMutation = useCreateRoomMutation()
  const updateRoomMutation = useUpdateRoomMutation()
  const deleteRoomMutation = useDeleteRoomMutation()

  const [confirmDelete, setConfirmDelete] = useState(false)
  // Cờ khóa đảm bảo chỉ nạp dữ liệu phòng cũ vào state form 1 lần khi mở trang sửa.
  const [initialized, setInitialized] = useState(false)

  // Tính lịch mặc định 1 lần dựa trên thời lượng ban đầu 45 phút.
  const initialDates = defaultSchedule(45)
  const [name, setName] = useState('')
  const [questionBankId, setQuestionBankId] = useState('')
  const [mode, setMode] = useState<RoomMode>('EXAM')
  const [visibility, setVisibility] = useState<'PUBLIC' | 'PRIVATE'>('PUBLIC')
  const [capacity, setCapacity] = useState(100)
  const [durationMinutes, setDurationMinutes] = useState(45)
  const [totalQuestions, setTotalQuestions] = useState(6)
  // Ghi nhận việc giáo viên đã tự sửa số câu hỏi chưa để không tự ghi đè khi đổi ngân hàng.
  const [questionsTouched, setQuestionsTouched] = useState(false)
  const [startsAtLocal, setStartsAtLocal] = useState(initialDates.startsAtLocal)
  const [endsAtLocal, setEndsAtLocal] = useState(initialDates.endsAtLocal)
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})

  // Ở chế độ tạo mới: tự động chọn ngân hàng đầu tiên ngay khi tải xong danh sách `banks`.
  useEffect(() => {
    if (!isEdit && !questionBankId && banks.length > 0) {
      setQuestionBankId(String(banks[0].id))
      // Gợi ý số câu bằng số câu có sẵn trong ngân hàng (tối đa 64) nếu người dùng chưa nhập tay.
      if (!questionsTouched && banks[0].questionCount > 0) {
        setTotalQuestions(Math.min(64, banks[0].questionCount))
      }
    }
  }, [isEdit, banks, questionBankId, questionsTouched])

  // Ở chế độ chỉnh sửa: đồng bộ dữ liệu phòng `existing` từ SQLite vào các state của form đúng 1 lần.
  useEffect(() => {
    if (!isEdit || !existing || initialized) return
    setName(existing.name)
    if (existing.bankId) setQuestionBankId(String(existing.bankId))
    setMode(existing.mode === 'PRACTICE' ? 'PRACTICE' : 'EXAM')
    setVisibility(existing.visibility?.toUpperCase() === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC')
    setCapacity(existing.maxParticipants ?? 100)
    // Đổi từ giây (backend) sang phút (UI), tối thiểu 1 phút nếu là phòng thi có giới hạn thời gian.
    setDurationMinutes(existing.durationSeconds > 0 ? Math.max(1, Math.round(existing.durationSeconds / 60)) : 45)
    // Tổng hợp lại tổng số câu hỏi mỗi đề từ 3 bộ đếm easy/medium/hard lưu trong DB.
    const existingTotal = (existing.easyCount || 0) + (existing.mediumCount || 0) + (existing.hardCount || 0)
    if (existingTotal > 0) setTotalQuestions(existingTotal)
    setStartsAtLocal(toDateTimeLocalInput(existing.startsAt))
    setEndsAtLocal(toDateTimeLocalInput(existing.endsAt))
    setInitialized(true)
  }, [isEdit, existing, initialized])

  /**
   * Kiểm tra toàn bộ hợp lệ form, dựng payload chuẩn schema v2 và gửi request tạo mới hoặc cập nhật phòng thi.
   *
   * @param e Sự kiện submit form.
   * @returns Promise hoàn tất sau khi hiển thị toast và điều hướng sang trang tiếp theo (assign hoặc rooms).
   *
   * Thuật toán:
   * 1. Kiểm tra các ràng buộc cơ bản: tên phòng, ngân hàng câu hỏi, sức chứa >= 1, thời lượng EXAM `[1, 120]` phút, số câu `[1, 64]`.
   * 2. Đổi `startsAtLocal`/`endsAtLocal` sang ISO string để so sánh theo mốc mili-giây (`Date.parse`).
   * 3. Ràng buộc giờ bắt đầu phải ở tương lai đối với phòng mới hoặc phòng `WAITING` có thay đổi giờ bắt đầu.
   * 4. Ràng buộc `endsMs > startsMs` và với chế độ `EXAM` bắt buộc `2 * (endsMs - startsMs) > 3 * durationMinutes * 60_000`
   *    (dùng phép nhân số nguyên thay vì `1.5 * ...` để tránh sai số dấu phẩy động IEEE-754).
   * 5. Nếu hợp lệ, tự chia đều độ khó bằng `splitEqualDifficulty(totalQuestions)` và gọi API create/update.
   */
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const next: Record<string, string | undefined> = {}
    // Bước 1: Kiểm tra các trường thông tin cơ bản và giới hạn cấu hình.
    if (!name.trim()) next.name = 'Nhập tên phòng thi'
    if (!questionBankId) next.bank = 'Chọn ngân hàng câu hỏi (môn thi)'
    if (capacity < 1) next.capacity = 'Sức chứa tối thiểu 1'
    if (mode === 'EXAM' && (durationMinutes < 1 || durationMinutes > 120)) {
      next.duration = 'Thời lượng từ 1 đến 120 phút'
    }
    if (totalQuestions < 1 || totalQuestions > 64) next.totalQuestions = 'Số câu hỏi mỗi đề từ 1 đến 64'

    // Bước 2: Chuyển giá trị `datetime-local` sang chuỗi ISO UTC để so sánh chính xác và gửi xuống backend.
    const startsIso = fromDateTimeLocalInput(startsAtLocal)
    const endsIso = fromDateTimeLocalInput(endsAtLocal)
    if (!startsIso) next.startsAt = 'Chọn thời gian bắt đầu'
    if (!endsIso) next.endsAt = 'Chọn thời gian kết thúc'

    // Bước 3: Kiểm tra nghiệp vụ khung giờ mở/đóng phòng.
    if (startsIso && endsIso) {
      const startsMs = Date.parse(startsIso)
      const endsMs = Date.parse(endsIso)
      const nowMs = Date.now()
      const origStartsLocal = existing ? toDateTimeLocalInput(existing.startsAt) : ''
      // Cho phép sửa các trường khác của phòng đã RUNNING/ENDED hoặc phòng WAITING giữ nguyên giờ bắt đầu cũ.
      const isWaitingOrNew = !isEdit || existing?.status?.toUpperCase() === 'WAITING'
      if (isWaitingOrNew && (!isEdit || startsAtLocal !== origStartsLocal) && startsMs <= nowMs) {
        next.startsAt = 'Thời gian bắt đầu phải lớn hơn thời điểm hiện tại'
      }
      if (endsMs <= startsMs) {
        next.endsAt = 'Thời gian kết thúc phải sau thời gian bắt đầu'
      } else if (mode === 'EXAM' && 2 * (endsMs - startsMs) <= 3 * durationMinutes * 60_000) {
        // Kiểm tra tương đương: (endsMs - startsMs) > 1.5 * durationMinutes * 60_000 (tránh sai số số thực).
        const minSpan = Math.ceil(durationMinutes * 1.5)
        next.endsAt = `Khoảng mở phòng phải lớn hơn 1,5 lần thời lượng làm bài (trên ${minSpan} phút)`
      }
    }

    setErrors(next)
    // Nếu còn bất kỳ lỗi nào thì dừng lại, giữ nguyên form để giáo viên sửa.
    if (Object.keys(next).length > 0 || !startsIso || !endsIso) return

    // Bước 4: Đóng gói payload tạo/cập nhật phòng khớp DTO schema v2 gửi xuống Server C11.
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
      // Phòng luyện tập gửi 0 giây để backend hiểu là không giới hạn thời lượng riêng cho từng lượt.
      durationSeconds: mode === 'PRACTICE' ? 0 : durationMinutes * 60,
      startsAt: startsIso,
      endsAt: endsIso,
    }

    // Bước 5: Phân nhánh gọi API cập nhật (EDIT) hoặc tạo mới (CREATE).
    try {
      if (isEdit && existing) {
        await updateRoomMutation.mutateAsync({ id: existing.id, payload })
        toast.success('Đã cập nhật thông tin phòng thi')
        navigate('/teacher/rooms')
        return
      }
      // Tạo phòng mới xong điều hướng ngay sang bước phân công sinh viên vào phòng.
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

  // Tính sẵn tỉ lệ chia độ khó và dòng gợi ý khung giờ để hiển thị trực tiếp bên dưới input.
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
      {/* Hộp thoại xác nhận xóa phòng thi khỏi CSDL SQLite (chỉ mở được ở chế độ chỉnh sửa) */}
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
