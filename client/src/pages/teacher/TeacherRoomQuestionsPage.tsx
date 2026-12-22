/**
 * @file TeacherRoomQuestionsPage.tsx
 * @route `/teacher/rooms/:roomId/questions`
 *
 * Vai trò nghiệp vụ:
 * - Giao diện soạn và quản lý nhanh câu hỏi trắc nghiệm gắn với bối cảnh một phòng thi (`room.id`, `room.bankId`, `room.topic`).
 * - Bố cục 2 cột: bên trái là danh sách câu hỏi hiện có (lọc ưu tiên theo `room.topic`), bên phải là form soạn/xem câu hỏi.
 * - Lưu ý kỹ thuật thực tế trong code hiện tại: nút "Lưu câu hỏi vào CSDL" gọi `useCreateQuestionMutation()`
 *   (tạo bản ghi câu hỏi mới trong `room.bankId`), KHÔNG gọi `useUpdateQuestionMutation()` ngay cả khi đang mở một câu có sẵn.
 *
 * API / TanStack Query / Mutation sử dụng:
 * - `useRoomDetailQuery(roomId)` -> tải thông tin phòng (chủ đề, `bankId`, lịch mở phòng; có polling thích ứng mặc định).
 * - `useQuestionsListQuery()` -> tải toàn bộ câu hỏi từ `ROOM_LIST_REQ` (`type: 'questions'`).
 * - `useCreateQuestionMutation()` -> lưu câu hỏi mới vào SQLite qua `ROOM_CREATE_REQ`.
 * - `useDeleteQuestionMutation()` -> xóa câu hỏi đã chọn khỏi SQLite qua `ROOM_CREATE_REQ` (`action: 'delete'`).
 *
 * Sự kiện realtime liên quan:
 * - Không đăng ký broadcast PUSH trực tiếp; đồng bộ lại qua invalidate `queryKeys.questions.all` và `queryKeys.banks.all`.
 */
import { useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { ArrowLeft, Plus, Trash2 } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Form, FormField } from '@/components/ui/Form'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { Textarea } from '@/components/ui/Textarea'
import { Button, ButtonLink, SubmitButton } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { QuestionOptionsFieldset } from './question-banks/QuestionOptionsFieldset'
import {
  DIFFICULTY_OPTIONS,
  addOptionDraft,
  createOptionDrafts,
  removeOptionDraft,
  toEditorDifficulty,
  toEditorQuestionType,
  toggleOptionCorrectState,
  type EditorDifficulty,
  type EditorQuestionType,
  type QuestionOptionDraft,
} from './question-banks/question-editor.utils'
import {
  useCreateQuestionMutation,
  useDeleteQuestionMutation,
  useQuestionsListQuery,
  useRoomDetailQuery,
} from '@/api'
import { formatDateTime } from '@/utils/date'
import type { QuestionResponse } from '@/types'
import { toast } from '@/utils/toast'

/**
 * Cấu trúc state nháp (`draft`) của câu hỏi đang được chọn hoặc tạo mới trên màn hình soạn đề theo phòng.
 */
interface RoomQuestionDraft {
  /** ID câu hỏi trong SQLite (undefined khi đang soạn câu hỏi mới). */
  id?: number
  /** Nội dung đề bài câu hỏi trắc nghiệm. */
  content: string
  /** Chủ đề kiến thức của câu hỏi. */
  topic: string
  /** Mức độ khó chuẩn hóa (`EASY` | `MEDIUM` | `HARD`). */
  difficulty: EditorDifficulty
  /** Dạng câu hỏi (`SINGLE_CHOICE` | `MULTIPLE_CHOICE`). */
  type: EditorQuestionType
  /** Cờ đánh dấu hệ thống vừa tự nâng từ 1 đáp án lên nhiều đáp án do người dùng tick > 1 ô đúng. */
  autoPromotedMulti: boolean
  /** Danh sách phương án trả lời tạm thời (2 đến 8 phương án). */
  options: QuestionOptionDraft[]
}

/**
 * Tạo bản nháp câu hỏi rỗng mặc định (4 phương án, đáp án A được tick đúng sẵn).
 *
 * @param topic Chủ đề mặc định (lấy theo `room.topic`, fallback `'Mạng máy tính'`).
 * @returns Đối tượng `RoomQuestionDraft` mới chưa có `id`.
 *
 * Thuật toán: Gọi `createOptionDrafts(undefined)` để khởi tạo 4 đáp án mặc định kèm khóa React ổn định.
 */
const emptyDraft = (topic = 'Mạng máy tính'): RoomQuestionDraft => ({
  content: '',
  topic,
  difficulty: 'EASY',
  type: 'SINGLE_CHOICE',
  autoPromotedMulti: false,
  options: createOptionDrafts(undefined),
})

/**
 * Chuyển đổi một câu hỏi đọc từ API (`QuestionResponse`) sang dạng state nháp có thể chỉnh sửa.
 *
 * @param q Bản ghi câu hỏi từ Server C11.
 * @returns Đối tượng `RoomQuestionDraft` đã chuẩn hóa `difficulty`, `type` và mảng `options`.
 *
 * Thuật toán: Dùng `toEditorQuestionType`, `toEditorDifficulty`, `createOptionDrafts` để đảm bảo dữ liệu hợp lệ cho form.
 */
function toDraft(q: QuestionResponse): RoomQuestionDraft {
  const type = toEditorQuestionType(q.questionType)
  return {
    id: q.id,
    content: q.content,
    topic: q.topic,
    difficulty: toEditorDifficulty(q.difficulty),
    type,
    autoPromotedMulti: false,
    options: createOptionDrafts(q.options),
  }
}

/**
 * Trang quản lý nhanh danh sách câu hỏi và soạn thêm câu hỏi trong ngữ cảnh một phòng thi.
 *
 * @param Không nhận props (đọc `roomId` từ URL params).
 * @returns Giao diện split-view (danh sách câu hỏi bên trái, form nhập/xóa bên phải) kèm `ConfirmDialog`.
 *
 * Thuật toán:
 * 1. Lọc `allQuestions` theo chuỗi con `room.topic` (không phân biệt hoa/thường); nếu không có câu nào khớp thì hiển thị toàn bộ `allQuestions`.
 * 2. Xác định câu đang chỉnh (`selected`): ưu tiên `draft` (người dùng đang sửa dở), nếu chưa có thì chuyển `selectedId` (hoặc phần tử đầu) qua `toDraft`.
 * 3. `patchDraft` gộp từng thay đổi nhỏ vào `draft` mà không làm mất các trường còn lại.
 * 4. Khi bấm lưu (`handleSave`): validate tối thiểu (có nội dung, có ít nhất 1 đáp án có chữ, có ít nhất 1 đáp án đúng) rồi gọi `createQuestionMutation`.
 */
export default function TeacherRoomQuestionsPage() {
  const { roomId = '' } = useParams()
  const { data: room, isLoading: isRoomLoading } = useRoomDetailQuery(roomId)
  const { data: allQuestions = [], isLoading: isQuestionsLoading } = useQuestionsListQuery()
  const createQuestionMutation = useCreateQuestionMutation()
  const deleteQuestionMutation = useDeleteQuestionMutation()

  // ID câu hỏi đang chọn ở cột bên trái.
  const [selectedId, setSelectedId] = useState<number | null>(null)
  // State nháp đang chỉnh sửa; khác null khi người dùng đã gõ sửa hoặc bấm "Thêm câu mới".
  const [draft, setDraft] = useState<RoomQuestionDraft | null>(null)
  // ID câu hỏi đang chờ xác nhận xóa vĩnh viễn.
  const [deleteId, setDeleteId] = useState<number | null>(null)

  // Lọc danh sách câu hỏi liên quan đến chủ đề phòng thi (fallback về tất cả nếu chưa có câu khớp).
  const roomTopic = room?.topic
  const questions = useMemo(() => {
    if (!roomTopic) return allQuestions
    const matching = allQuestions.filter((q) => q.topic.toLowerCase().includes(roomTopic.toLowerCase()))
    return matching.length > 0 ? matching : allQuestions
  }, [allQuestions, roomTopic])

  // Xác định dữ liệu hiển thị trong form: ưu tiên bản nháp đang chỉnh, sau đó đến câu đang chọn hoặc câu đầu tiên.
  const selected = useMemo(() => {
    if (draft) return draft
    const found = selectedId ? questions.find((q) => q.id === selectedId) : questions[0]
    return found ? toDraft(found) : null
  }, [draft, questions, selectedId])

  if (isRoomLoading || isQuestionsLoading) return <PageStateCard message="Đang tải dữ liệu phòng thi từ máy chủ..." backTo="/teacher/rooms" backLabel="Quay lại danh sách" />
  if (!room) {
    return <PageStateCard message={`Không tìm thấy phòng thi với mã ${roomId}`} backTo="/teacher/rooms" backLabel="Quay lại danh sách" />
  }

  /**
   * Cập nhật từng phần (shallow merge) vào state `draft` hiện tại.
   *
   * @param patch Các trường muốn cập nhật của `RoomQuestionDraft`.
   * @returns Side-effect: khởi tạo `draft` từ `prev ?? selected ?? emptyDraft(room.topic)` rồi ghi đè `patch`.
   */
  const patchDraft = (patch: Partial<RoomQuestionDraft>) =>
    setDraft((prev) => ({ ...(prev ?? selected ?? emptyDraft(room.topic)), ...patch }))

  /**
   * Validate và gửi câu hỏi từ form lên Server C11 để lưu thành bản ghi mới trong ngân hàng của phòng (`room.bankId`).
   *
   * @param Không có (đọc trực tiếp từ state `selected` và `room`).
   * @returns Promise hoàn tất sau khi lưu thành công và reset `draft` về `null`.
   *
   * Thuật toán:
   * 1. Chặn nếu không có nội dung câu hỏi, không có phương án nào nhập chữ, hoặc chưa tick ít nhất 1 đáp án đúng.
   * 2. Đánh số thứ tự `position = i + 1` và điền tên mặc định `Phương án ${i + 1}` nếu ô đáp án bị để trống.
   * 3. Gửi qua `createQuestionMutation` (tạo mới câu hỏi gắn với `room.bankId`).
   */
  async function handleSave() {
    if (!selected) return
    // Bước 1: Kiểm tra 3 điều kiện bắt buộc trước khi gửi xuống server.
    if (!selected.content.trim()) return void toast.error('Vui lòng nhập nội dung câu hỏi')
    if (!selected.options.some((o) => o.content.trim())) return void toast.error('Vui lòng nhập nội dung cho ít nhất một đáp án')
    if (!selected.options.some((o) => o.isCorrect)) return void toast.error('Vui lòng chọn ít nhất một đáp án đúng')

    try {
      // Bước 2: Gửi payload tạo câu hỏi mới gắn `bankId` của phòng thi hiện tại.
      await createQuestionMutation.mutateAsync({
        bankId: room?.bankId ?? undefined,
        topic: selected.topic || room?.topic || 'Tổng hợp',
        difficulty: selected.difficulty,
        questionType: selected.type,
        content: selected.content.trim(),
        options: selected.options.map((o, i) => ({ content: o.content.trim() || `Phương án ${i + 1}`, position: i + 1, isCorrect: o.isCorrect })),
      })
      toast.success('Đã lưu câu hỏi mới vào ngân hàng câu hỏi')
      setDraft(null)
    } catch {
      toast.error('Không thể lưu câu hỏi vào cơ sở dữ liệu')
    }
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <Heading level={1} className="text-xl font-extrabold">Soạn đề & Quản lý câu hỏi · #{room.id}</Heading>
          <Text size="sm" tone="muted">
            {room.name} · Ngân hàng hiện có {questions.length} câu phù hợp · Tự mở lúc {formatDateTime(room.startsAt)}
          </Text>
        </div>
        <div className="flex flex-wrap gap-2">
          <ButtonLink to="/teacher/rooms" variant="outline" size="sm" leftIcon={<ArrowLeft size={14} />}>Quay lại</ButtonLink>
          <Button type="button" size="sm" variant="primary" leftIcon={<Plus size={14} />} onClick={() => { setDraft(emptyDraft(room.topic)); setSelectedId(null) }}>
            Thêm câu mới
          </Button>
        </div>
      </header>

      {/* Bố cục 2 cột: danh sách câu hỏi cuộn độc lập bên trái và form cấu hình câu hỏi bên phải */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_1fr]">
        <aside className="max-h-[70vh] space-y-2 overflow-y-auto" aria-label="Danh sách câu hỏi">
          {questions.map((q, i) => (
            <Button
              key={q.id}
              type="button"
              variant={selected?.id === q.id ? 'primary' : 'outline'}
              className="h-auto w-full justify-start whitespace-normal py-3 text-left"
              onClick={() => { setSelectedId(q.id); setDraft(null) }}
            >
              {i + 1}. {q.content.slice(0, 56)}{q.content.length > 56 ? '…' : ''}
            </Button>
          ))}
          {questions.length === 0 && <Text size="sm" tone="muted">Chưa có câu hỏi trong CSDL — hãy bấm Thêm câu mới.</Text>}
        </aside>

        <Card as="section" className="rounded-2xl border-line-subtle bg-surface p-5 shadow-card sm:p-6">
          {!selected ? (
            <Text tone="muted">Chọn hoặc thêm câu hỏi để cấu hình</Text>
          ) : (
            <Form onSubmit={handleSave} noValidate className="space-y-4">
              <FormField id="q-content" label="Nội dung câu hỏi trắc nghiệm" required>
                <Textarea id="q-content" rows={3} value={selected.content} onChange={(e) => patchDraft({ content: e.target.value })} />
              </FormField>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormField id="q-topic" label="Chủ đề kiến thức">
                  <Input id="q-topic" value={selected.topic} onChange={(e) => patchDraft({ topic: e.target.value })} />
                </FormField>
                <FormField id="q-diff" label="Độ khó (EASY / MEDIUM / HARD)">
                  <Select id="q-diff" value={selected.difficulty} options={DIFFICULTY_OPTIONS} onValueChange={(v) => patchDraft({ difficulty: v as EditorDifficulty })} />
                </FormField>
              </div>
              <QuestionOptionsFieldset
                idPrefix="room-q"
                options={selected.options}
                onContentChange={(index, value) => patchDraft({ options: selected.options.map((o, i) => (i === index ? { ...o, content: value } : o)) })}
                onToggleCorrect={(index, checked) => {
                  const t = toggleOptionCorrectState({ options: selected.options, index, checked, currentType: selected.type, autoPromotedMulti: selected.autoPromotedMulti })
                  patchDraft({ options: t.options, type: t.nextType, autoPromotedMulti: t.nextAutoPromotedMulti })
                }}
                onAddOption={() => patchDraft({ options: addOptionDraft(selected.options) })}
                onRemoveOption={(index) => {
                  const r = removeOptionDraft({ options: selected.options, index, currentType: selected.type, autoPromotedMulti: selected.autoPromotedMulti })
                  patchDraft({ options: r.options, type: r.nextType, autoPromotedMulti: r.nextAutoPromotedMulti })
                }}
              />
              <footer className="flex flex-wrap gap-2 pt-2">
                <SubmitButton loading={createQuestionMutation.isPending}>Lưu câu hỏi vào CSDL</SubmitButton>
                {selected.id && (
                  <Button type="button" variant="danger" size="md" leftIcon={<Trash2 size={14} />} onClick={() => setDeleteId(selected.id!)}>
                    Xóa câu hỏi
                  </Button>
                )}
              </footer>
            </Form>
          )}
        </Card>
      </div>

      {/* Hộp thoại xác nhận xóa vĩnh viễn câu hỏi đang chọn khỏi SQLite */}
      <ConfirmDialog
        open={Boolean(deleteId)}
        onClose={() => setDeleteId(null)}
        title="Xóa câu hỏi khỏi cơ sở dữ liệu?"
        description="Thao tác này sẽ xóa vĩnh viễn câu hỏi khỏi ngân hàng đề thi."
        variant="danger"
        onConfirm={async () => {
          if (!deleteId) return
          try {
            await deleteQuestionMutation.mutateAsync(deleteId)
            toast.success('Đã xóa câu hỏi khỏi cơ sở dữ liệu')
            setDeleteId(null); setDraft(null); setSelectedId(null)
          } catch {
            toast.error('Không thể xóa câu hỏi')
          }
        }}
      />
    </div>
  )
}
