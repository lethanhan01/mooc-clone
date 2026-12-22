/**
 * @file TeacherRoomCreatePage.tsx
 * @route `/teacher/rooms/create` (tạo mới) và `/teacher/rooms/:roomId/edit` (chỉnh sửa / xóa).
 *
 * Vai trò nghiệp vụ:
 * - Tái sử dụng chung 1 trang form cho cả 3 thao tác quản lý vòng đời cấu hình phòng thi (schema v2):
 *   1. Tạo phòng mới: gắn ngân hàng câu hỏi (`bankId`), chế độ (`EXAM`/`PRACTICE`),
 *      sức chứa (`maxParticipants`), số câu hỏi mỗi đề (tự chia đều 3 độ khó), thời lượng và khung giờ `startsAt` – `endsAt` (mọi phòng đều riêng tư).
 *   2. Chỉnh sửa phòng hiện có (`isEdit = true`): nạp sẵn cấu hình hiện tại từ SQLite để giáo viên cập nhật.
 *   3. Xóa phòng thi (khi `isEdit = true`): qua hộp thoại xác nhận `ConfirmDialog`.
 * - Lưu ý nghiệp vụ khung giờ thi chính thức (`EXAM`): bắt buộc thỏa bất đẳng thức `2 * (endsMs - startsMs) > 3 * durationMinutes * 60_000`
 *   (tức khoảng mở phòng phải > 1,5 lần thời lượng làm bài) để khớp luật cho phép sinh viên vào muộn tối đa 50% thời lượng.
 *
 * API / TanStack Query / Mutation sử dụng (qua `ROOM_LIST_REQ`, `BANK_LIST_REQ`, `ROOM_CREATE_REQ`):
 * - `useAcademicCatalogQuery()` -> xác định học kỳ hiện tại (`isCurrent`) để lọc ngân hàng khi tạo phòng mới.
 * - `useBanksListQuery()` -> nạp danh sách ngân hàng câu hỏi (mỗi ngân hàng tương ứng 1–1 với môn học).
 * - `useRoomDetailQuery(roomId, { polling: false })` -> lấy cấu hình phòng cần sửa (chỉ bật khi `roomId` hợp lệ).
 * - `useCreateRoomMutation()` -> tạo phòng mới, thành công chuyển thẳng sang `/teacher/rooms/:id/assign`.
 * - `useUpdateRoomMutation()` -> lưu chỉnh sửa, thành công quay về `/teacher/rooms`.
 * - `useDeleteRoomMutation()` -> xóa phòng thi khỏi SQLite, thành công quay về `/teacher/rooms`.
 *
 * Sự kiện realtime liên quan:
 * - Không đăng ký broadcast PUSH trực tiếp; các mutation đều invalidate `queryKeys.rooms.all`.
 */
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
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
import { fromDateTimeLocalInput, toDateTimeLocalInput } from '@/utils/date'
import { toast } from '@/utils/toast'
import type { RoomMode } from '@/types'
import { DifficultyMixControl } from './DifficultyMixControl'
import {
  DEFAULT_DIFFICULTY_PCT,
  rescaleDifficultyCounts,
  splitByDifficultyPercent,
  type DifficultyCounts,
} from './difficulty-mix.utils'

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
/** Giới hạn sức chứa tối đa của mỗi phòng thi (khớp server C11 `MAX_ROOM_PARTICIPANTS`). */
const MAX_ROOM_PARTICIPANTS = 250
/** Giới hạn thời lượng làm bài tối đa của phòng thi chính thức (khớp server C11 `7200` giây = `120` phút). */
const MAX_EXAM_DURATION_MINUTES = 120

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

  // Tải danh mục học vụ (để lấy học kỳ hiện tại), danh sách ngân hàng câu hỏi và (nếu là edit) cấu hình phòng hiện tại.
  const { data: catalog, isLoading: isCatalogLoading } = useAcademicCatalogQuery()
  const { data: banks = [], isLoading: isBanksLoading } = useBanksListQuery()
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
  const [capacity, setCapacity] = useState(100)
  const [durationMinutes, setDurationMinutes] = useState(45)
  const [totalQuestions, setTotalQuestions] = useState(6)
  const [difficultyCounts, setDifficultyCounts] = useState<DifficultyCounts>(() =>
    splitByDifficultyPercent(6, DEFAULT_DIFFICULTY_PCT)
  )
  // Ghi nhận việc giáo viên đã tự sửa số câu hỏi chưa để không tự ghi đè khi đổi ngân hàng.
  const [questionsTouched, setQuestionsTouched] = useState(false)
  const [startsAtLocal, setStartsAtLocal] = useState(initialDates.startsAtLocal)
  const [endsAtLocal, setEndsAtLocal] = useState(initialDates.endsAtLocal)
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})

  const currentSemester = useMemo(
    () => catalog?.semesters.find((s) => s.isCurrent) ?? null,
    [catalog?.semesters]
  )
  // Chỉ lấy ngân hàng thuộc học kỳ hiện tại; khi sửa phòng cũ khác kỳ vẫn giữ lại ngân hàng đang gắn với phòng.
  const bankOptions = useMemo(() => {
    const inCurrent = currentSemester
      ? banks.filter((b) => b.semesterId === currentSemester.id)
      : banks
    if (isEdit && existing?.bankId && !inCurrent.some((b) => b.id === existing.bankId)) {
      return [...banks.filter((b) => b.id === existing.bankId), ...inCurrent]
    }
    return inCurrent
  }, [banks, currentSemester, isEdit, existing?.bankId])

  function applyTotalQuestions(nextTotal: number) {
    setTotalQuestions(nextTotal)
    if (Number.isFinite(nextTotal) && nextTotal >= 1) {
      setDifficultyCounts((prev) => rescaleDifficultyCounts(prev, nextTotal))
    }
  }

  // Ở chế độ tạo mới: tự động chọn ngân hàng đầu tiên của học kỳ hiện tại sau khi tải xong catalog và banks.
  useEffect(() => {
    if (isEdit || isCatalogLoading || isBanksLoading) return
    const isValid = Boolean(questionBankId) && bankOptions.some((b) => String(b.id) === questionBankId)
    if (isValid) return
    if (bankOptions.length > 0) {
      setQuestionBankId(String(bankOptions[0].id))
      // Gợi ý số câu bằng số câu có sẵn trong ngân hàng (tối đa 64) nếu người dùng chưa nhập tay.
      if (!questionsTouched && bankOptions[0].questionCount > 0) {
        applyTotalQuestions(Math.min(64, bankOptions[0].questionCount))
      }
    } else if (questionBankId) {
      setQuestionBankId('')
    }
  }, [isEdit, isCatalogLoading, isBanksLoading, bankOptions, questionBankId, questionsTouched])

  // Ở chế độ chỉnh sửa: đồng bộ dữ liệu phòng `existing` từ SQLite vào các state của form đúng 1 lần.
  useEffect(() => {
    if (!isEdit || !existing || initialized) return
    setName(existing.name)
    if (existing.bankId) setQuestionBankId(String(existing.bankId))
    setMode(existing.mode === 'PRACTICE' ? 'PRACTICE' : 'EXAM')
    setCapacity(existing.maxParticipants ?? 100)
    // Đổi từ giây (backend) sang phút (UI), tối thiểu 1 phút nếu là phòng thi có giới hạn thời gian.
    setDurationMinutes(existing.durationSeconds > 0 ? Math.max(1, Math.round(existing.durationSeconds / 60)) : 45)
    // Nạp trực tiếp 3 bộ đếm easy/medium/hard từ DB (không quy đổi vòng qua %).
    const existingEasy = existing.easyCount || 0
    const existingMed = existing.mediumCount || 0
    const existingHard = existing.hardCount || 0
    const existingTotal = existingEasy + existingMed + existingHard
    if (existingTotal > 0) {
      setTotalQuestions(existingTotal)
      setDifficultyCounts({ easyCount: existingEasy, mediumCount: existingMed, hardCount: existingHard })
    }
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
   * 1. Kiểm tra các ràng buộc cơ bản: tên phòng, ngân hàng câu hỏi, sức chứa `[1, 250]`, thời lượng EXAM `[1, 120]` phút, số câu `[1, 64]`.
   * 2. Đổi `startsAtLocal`/`endsAtLocal` sang ISO string để so sánh theo mốc mili-giây (`Date.parse`).
   * 3. Ràng buộc giờ bắt đầu phải ở tương lai đối với phòng mới hoặc phòng `WAITING` có thay đổi giờ bắt đầu.
   * 4. Ràng buộc `endsMs > startsMs` và với chế độ `EXAM` bắt buộc `2 * (endsMs - startsMs) > 3 * durationMinutes * 60_000`
   *    (dùng phép nhân số nguyên thay vì `1.5 * ...` để tránh sai số dấu phẩy động IEEE-754).
   * 5. Nếu hợp lệ, tự chia đều độ khó bằng `splitEqualDifficulty(totalQuestions)` và gọi API create/update.
   */
  const selectedBank = banks.find((b) => String(b.id) === questionBankId)
  const maxBankQuestions = selectedBank ? Math.min(64, selectedBank.questionCount) : 64
  const safeTotalQuestions = Math.max(1, Math.min(64, Math.floor(totalQuestions) || 1))
  const difficultySplit = rescaleDifficultyCounts(difficultyCounts, safeTotalQuestions)

  const liveCapacityError = (() => {
    if (!Number.isFinite(capacity) || !Number.isInteger(capacity) || capacity < 1) {
      return 'Sức chứa tối thiểu 1 thí sinh'
    }
    if (capacity > MAX_ROOM_PARTICIPANTS) {
      return `Sức chứa tối đa là ${MAX_ROOM_PARTICIPANTS} thí sinh cho mỗi phòng thi`
    }
    return undefined
  })()

  const liveDurationError =
    mode !== 'EXAM'
      ? undefined
      : !Number.isFinite(durationMinutes) || !Number.isInteger(durationMinutes) || durationMinutes < 1
        ? `Thời lượng phải là số nguyên từ 1 đến ${MAX_EXAM_DURATION_MINUTES} phút`
        : durationMinutes > MAX_EXAM_DURATION_MINUTES
          ? `Thời lượng làm bài tối đa là ${MAX_EXAM_DURATION_MINUTES} phút`
          : undefined

  const liveTotalQuestionsError = (() => {
    if (!Number.isFinite(totalQuestions) || !Number.isInteger(totalQuestions) || totalQuestions < 1) {
      return 'Số câu hỏi mỗi đề phải là số nguyên từ 1 đến 64'
    }
    if (totalQuestions > 64) {
      return 'Số câu hỏi mỗi đề tối đa là 64 câu'
    }
    if (selectedBank && selectedBank.questionCount <= 0) {
      return `Ngân hàng ${selectedBank.subjectCode} chưa có câu hỏi nào`
    }
    if (selectedBank && totalQuestions > selectedBank.questionCount) {
      return `Số câu hỏi mỗi đề (${totalQuestions}) không được vượt quá số câu trong ngân hàng (${selectedBank.questionCount} câu)`
    }
    return undefined
  })()

  const liveDifficultyErrors: string[] = []
  if (selectedBank) {
    if (typeof selectedBank.easyCount === 'number' && difficultySplit.easyCount > selectedBank.easyCount) {
      liveDifficultyErrors.push(`Dễ cần ${difficultySplit.easyCount} câu nhưng chỉ có ${selectedBank.easyCount}`)
    }
    if (typeof selectedBank.mediumCount === 'number' && difficultySplit.mediumCount > selectedBank.mediumCount) {
      liveDifficultyErrors.push(`Trung bình cần ${difficultySplit.mediumCount} câu nhưng chỉ có ${selectedBank.mediumCount}`)
    }
    if (typeof selectedBank.hardCount === 'number' && difficultySplit.hardCount > selectedBank.hardCount) {
      liveDifficultyErrors.push(`Khó cần ${difficultySplit.hardCount} câu nhưng chỉ có ${selectedBank.hardCount}`)
    }
  }
  const liveDifficultyErrorText =
    liveDifficultyErrors.length > 0
      ? `Cơ cấu độ khó vượt quá số câu hiện có trong ngân hàng (${liveDifficultyErrors.join('; ')}).`
      : undefined

  const existingStatusUpper = existing?.status?.toUpperCase() ?? ''
  const isLockedRoom = isEdit && Boolean(existing) && existingStatusUpper !== 'WAITING'

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (isLockedRoom) {
      toast.error('Phòng thi đã bắt đầu hoặc đã kết thúc, không thể chỉnh sửa.')
      return
    }
    const next: Record<string, string | undefined> = {}
    // Bước 1: Kiểm tra các trường thông tin cơ bản và giới hạn cấu hình.
    if (!name.trim()) next.name = 'Nhập tên phòng thi'
    if (!questionBankId) {
      next.bank = 'Chọn ngân hàng câu hỏi (môn thi)'
    } else if (!isEdit && currentSemester) {
      if (selectedBank && selectedBank.semesterId !== currentSemester.id) {
        next.bank = `Chỉ được chọn ngân hàng thuộc học kỳ hiện tại (${currentSemester.code})`
      }
    }
    if (liveCapacityError) next.capacity = liveCapacityError
    if (liveDurationError) {
      next.duration = liveDurationError
    }
    if (liveTotalQuestionsError) next.totalQuestions = liveTotalQuestionsError
    if (liveDifficultyErrorText) next.difficulty = liveDifficultyErrorText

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
    const payload = {
      name: name.trim(),
      bankId: Number(questionBankId),
      topic: selectedBank?.subjectName ?? existing?.topic ?? 'Tổng hợp',
      mode,
      totalQuestions,
      ...difficultySplit,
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

  if (isEdit && isExistingLoading) return <PageStateCard message="Đang tải cấu hình phòng thi..." backTo="/teacher/rooms" backLabel="Quay lại danh sách" />
  if (isEdit && !existing) {
    return <PageStateCard message="Không tìm thấy phòng thi để chỉnh sửa." backTo="/teacher/rooms" backLabel="Quay lại danh sách" />
  }
  if (isLockedRoom && existing) {
    const statusLabel =
      existingStatusUpper === 'RUNNING' || existing.status === 'in_progress'
        ? 'đã bắt đầu thi'
        : existingStatusUpper === 'ENDED' || existing.status === 'finished'
          ? 'đã kết thúc'
          : 'đã bị hủy'
    return (
      <PageStateCard
        message={`Phòng thi “${existing.name}” ${statusLabel} nên không thể chỉnh sửa.`}
        backTo="/teacher/rooms"
        backLabel="Quay lại danh sách"
      />
    )
  }

  // Dựng các chuỗi gợi ý ngân hàng và khung giờ hiển thị trực tiếp trong form.
  const bankHint = !isEdit && currentSemester
    ? `Chỉ hiển thị ngân hàng thuộc học kỳ hiện tại (${currentSemester.code}). Mỗi môn học gắn 1–1 với một ngân hàng câu hỏi.`
    : 'Mỗi môn học gắn 1–1 với một ngân hàng câu hỏi; đề thi được bốc tự động từ ngân hàng này.'
  const emptyBankOptionLabel = !isEdit && currentSemester && bankOptions.length === 0
    ? `— Chưa có ngân hàng trong kỳ ${currentSemester.code} —`
    : '— Chọn ngân hàng / môn thi —'
  const minWindowHint = mode === 'EXAM'
    ? `Phải cách giờ bắt đầu hơn 1,5× thời lượng (> ${Math.ceil(durationMinutes * 1.5)} phút). SV vào muộn quá 50% thời lượng sẽ không được vào thi.`
    : 'Phòng luyện tập tự động mở tại thời gian bắt đầu và đóng tại thời gian kết thúc.'

  return (
    <Card as="article" className="space-y-6 rounded-2xl border-line-subtle bg-surface-card p-6 shadow-none sm:p-8">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <Heading level={1} className="text-xl font-extrabold sm:text-2xl">
            {isEdit ? `Chỉnh sửa phòng thi · #${existing?.id}` : 'Tạo phòng thi mới'}
          </Heading>
          <Text size="sm" tone="muted" className="mt-1">
            Mã phòng tự động cấp theo ID trong CSDL. Phòng tự động mở đúng thời gian bắt đầu và đóng đúng thời gian kết thúc.
          </Text>
        </div>
        <ButtonLink to="/teacher/rooms" variant="outline" size="sm" leftIcon={<ArrowLeft size={14} />}>
          Quay lại
        </ButtonLink>
      </header>

      <Form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_auto]">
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

          <FormField id="room-mode" label="Chế độ phòng" fullWidth={false} required>
            <div className="flex flex-wrap gap-2">
              {(['EXAM', 'PRACTICE'] as const).map((m) => (
                <Button
                  key={m}
                  type="button"
                  size="md"
                  variant={mode === m ? 'primary' : 'outline'}
                  className="h-11"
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
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField
            id="room-bank"
            label="Ngân hàng câu hỏi (Môn thi)"
            error={errors.bank}
            hint={bankHint}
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
                  const picked = bankOptions.find((b) => String(b.id) === val)
                  if (picked && picked.questionCount > 0) {
                    applyTotalQuestions(Math.min(64, picked.questionCount))
                  }
                }
              }}
            >
              <option value="">{emptyBankOptionLabel}</option>
              {bankOptions.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.subjectCode} — {b.subjectName} · {b.questionCount} câu
                </option>
              ))}
            </select>
          </FormField>

          <FormField
            id="room-capacity"
            label="Sức chứa (số thí sinh)"
            error={errors.capacity ?? liveCapacityError}
            hint={`Tối đa ${MAX_ROOM_PARTICIPANTS} thí sinh / phòng thi.`}
            required
          >
            <Input
              id="room-capacity"
              type="number"
              min={1}
              max={MAX_ROOM_PARTICIPANTS}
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
            error={errors.totalQuestions ?? liveTotalQuestionsError}
            hint={selectedBank ? `Tối đa ${maxBankQuestions} câu (ngân hàng hiện có ${selectedBank.questionCount} câu).` : undefined}
            required
          >
            <Input
              id="room-questions"
              type="number"
              min={1}
              max={Math.max(1, maxBankQuestions)}
              value={totalQuestions}
              onChange={(e) => {
                setQuestionsTouched(true)
                applyTotalQuestions(Number(e.target.value))
                setErrors((prev) => ({ ...prev, totalQuestions: undefined, difficulty: undefined }))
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
            <FormField
              id="room-duration"
              label="Thời lượng làm bài (phút)"
              error={errors.duration ?? liveDurationError}
              hint={`Tối đa ${MAX_EXAM_DURATION_MINUTES} phút.`}
              required
            >
              <Input
                id="room-duration"
                type="number"
                min={1}
                max={MAX_EXAM_DURATION_MINUTES}
                value={durationMinutes}
                onChange={(e) => {
                  setDurationMinutes(Number(e.target.value))
                  setErrors((prev) => ({ ...prev, duration: undefined, endsAt: undefined }))
                }}
              />
            </FormField>
          )}

          <fieldset className="flex flex-col gap-1.5 border-0 p-0 md:col-span-2">
            <legend className="mb-1.5 flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-fg-secondary select-none">
              <span>Cơ cấu độ khó đề thi</span>
              <span className="font-bold text-status-danger-fg" aria-hidden="true">*</span>
            </legend>
            <DifficultyMixControl
              counts={difficultySplit}
              totalQuestions={safeTotalQuestions}
              stock={selectedBank}
              onChange={(nextCounts) => {
                setDifficultyCounts(nextCounts)
                setErrors((prev) => ({ ...prev, difficulty: undefined }))
              }}
            />
            {errors.difficulty ?? liveDifficultyErrorText ? (
              <p role="alert" className="m-0 mt-1 text-xs font-medium text-status-danger-fg">
                {errors.difficulty ?? liveDifficultyErrorText}
              </p>
            ) : null}
          </fieldset>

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
