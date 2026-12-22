/**
 * @file QuestionEditorForm.tsx
 * @route Component form dùng chung bởi `TeacherQuestionFormPage` (`/teacher/question-banks/:bankId/questions/new`)
 *        và `TeacherQuestionEditPage` (`/teacher/question-banks/:bankId/questions/:questionId`).
 *
 * Vai trò nghiệp vụ:
 * - Form chuẩn hóa duy nhất để tạo mới hoặc chỉnh sửa một câu hỏi trắc nghiệm gắn với một ngân hàng câu hỏi (`bank.id`).
 * - Hỗ trợ 2 dạng câu hỏi (`SINGLE_CHOICE` và `MULTIPLE_CHOICE`), 3 mức độ khó (`EASY`, `MEDIUM`, `HARD`),
 *   chọn 1 chủ đề (`QuestionTopicFieldset`) và 2–8 phương án trả lời (`QuestionOptionsFieldset`).
 * - Tự động đồng bộ loại câu hỏi khi giáo viên tick/bỏ tick nhiều đáp án đúng (`autoPromotedMulti`) thông qua các helper thuần ở `question-editor.utils.ts`.
 *
 * API / TanStack Query / Mutation sử dụng:
 * - Không gọi hook query/mutation trực tiếp; nhận callback `onSubmitPayload(payload)` và cờ `isSubmitting` từ trang cha
 *   (tạo mới dùng `useCreateQuestionMutation`, sửa dùng `useUpdateQuestionMutation`).
 *
 * Sự kiện realtime liên quan: Không có.
 */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { ButtonLink, SubmitButton } from '@/components/ui/Button'
import { Form, FormField } from '@/components/ui/Form'
import { Select } from '@/components/ui/Select'
import { Textarea } from '@/components/ui/Textarea'
import { Heading, Text } from '@/components/ui/Typography'
import { toast } from '@/utils/toast'
import type { CreateQuestionRequest, QuestionBankDto, QuestionResponse } from '@/types'
import { QuestionOptionsFieldset } from './QuestionOptionsFieldset'
import { QuestionTopicFieldset } from './QuestionTopicFieldset'
import {
  DIFFICULTY_OPTIONS,
  QUESTION_TYPE_OPTIONS,
  addOptionDraft,
  changeQuestionTypeState,
  createOptionDrafts,
  getAvailableTopics,
  normalizeSingleTopic,
  removeOptionDraft,
  toEditorDifficulty,
  toEditorQuestionType,
  toggleOptionCorrectState,
  validateAndBuildQuestionPayload,
  type EditorDifficulty,
  type EditorQuestionType,
  type QuestionFormErrors,
} from './question-editor.utils'

/**
 * Props của component form tạo mới / chỉnh sửa câu hỏi `QuestionEditorForm`.
 */
export interface QuestionEditorFormProps {
  /** Chế độ hoạt động: `'create'` (thêm mới) hoặc `'edit'` (chỉnh sửa câu đã có). */
  mode: 'create' | 'edit'
  /** Thông tin ngân hàng câu hỏi (môn học) mà câu hỏi trực thuộc. */
  bank: QuestionBankDto
  /** Danh sách câu hỏi thuộc ngân hàng hiện tại để tổng hợp gợi ý chủ đề cho `QuestionTopicFieldset`. */
  bankQuestions: QuestionResponse[]
  /** Dữ liệu câu hỏi gốc khi ở chế độ `'edit'`. */
  initialQuestion?: QuestionResponse
  /** Trạng thái loading của mutation gửi từ component cha nhằm khóa nút submit. */
  isSubmitting: boolean
  /** Callback nhận payload `CreateQuestionRequest` đã chuẩn hóa để gọi API tương ứng. */
  onSubmitPayload: (payload: CreateQuestionRequest) => Promise<unknown>
}

/**
 * Form soạn thảo câu hỏi trắc nghiệm tái sử dụng cho cả tạo mới và chỉnh sửa.
 *
 * @param props Đối tượng `QuestionEditorFormProps`.
 * @returns Giao diện `<header>`, thẻ `<Card>` chứa `<Form>` với các trường loại/nội dung/độ khó/chủ đề/đáp án và nút điều hướng.
 *
 * Thuật toán:
 * 1. Khởi tạo các state cục bộ từ `initialQuestion` (nếu `edit`) hoặc giá trị mặc định (nếu `create`).
 * 2. Tổng hợp `availableTopics` qua `getAvailableTopics(bankQuestions, topic)` và tách `idPrefix` (`edit-q`/`create-q`).
 * 3. Đảo thứ tự hiển thị 2 khối `typeField` và `contentField`: ở chế độ `edit` ưu tiên hiện nội dung trước, ở `create` hiện loại câu hỏi trước.
 * 4. Khi submit: ủy quyền validate & build payload cho `validateAndBuildQuestionPayload`; nếu hợp lệ thì gắn thêm `bankId` và chỉ số `position = idx + 1` cho từng đáp án rồi gọi `onSubmitPayload`.
 */
export function QuestionEditorForm({
  mode,
  bank,
  bankQuestions,
  initialQuestion,
  isSubmitting,
  onSubmitPayload,
}: Readonly<QuestionEditorFormProps>) {
  const navigate = useNavigate()
  const isEdit = mode === 'edit'
  // Chuẩn hóa loại câu hỏi ban đầu từ dữ liệu server (fallback SINGLE_CHOICE khi tạo mới).
  const initType = toEditorQuestionType(initialQuestion?.questionType)

  const [type, setType] = useState<EditorQuestionType>(initType)
  // Cờ theo dõi việc form có vừa tự nâng loại câu hỏi từ SINGLE_CHOICE lên MULTIPLE_CHOICE hay không.
  const [autoPromotedMulti, setAutoPromotedMulti] = useState(false)
  const [content, setContent] = useState(initialQuestion?.content ?? '')
  // Dùng lazy initializer để tránh tính lại khi re-render các lần sau.
  const [difficulty, setDifficulty] = useState<EditorDifficulty>(() => toEditorDifficulty(initialQuestion?.difficulty))
  const [topic, setTopic] = useState<string>(() => normalizeSingleTopic(initialQuestion?.topic))
  const [options, setOptions] = useState(() => createOptionDrafts(initialQuestion?.options))
  const [errors, setErrors] = useState<QuestionFormErrors>({})

  // Tính tập chủ đề gợi ý từ các câu hỏi trong riêng ngân hàng hiện tại + chủ đề đang chọn.
  const availableTopics = getAvailableTopics(bankQuestions, topic)
  // Tiền tố ID HTML để đảm bảo không trùng `id`/`name` giữa chế độ tạo và sửa.
  const idPrefix = isEdit ? 'edit-q' : 'create-q'

  /**
   * Kiểm tra dữ liệu form, dựng payload chuẩn `CreateQuestionRequest` và chuyển giao cho `onSubmitPayload`.
   *
   * @param event Sự kiện submit form.
   * @returns Promise hoàn tất sau khi hiện toast và điều hướng quay lại `/teacher/question-banks/:bankId`.
   *
   * Thuật toán:
   * 1. Gọi `validateAndBuildQuestionPayload` kiểm tra nội dung, chủ đề, 2–8 phương án khác rỗng và >= 1 đáp án đúng.
   * 2. Hiển thị lỗi trực tiếp từng field nếu `payload === null`.
   * 3. Gắn `bankId: bank.id` và đánh số `position: idx + 1` (1-indexed khớp schema SQLite), sau đó await `onSubmitPayload`.
   */
  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    // Bước 1: Validate và chuẩn hóa payload (đồng thời ép MULTIPLE_CHOICE nếu có >1 đáp án đúng).
    const { errors: nextErrors, payload } = validateAndBuildQuestionPayload({ type, content, difficulty, topic, options })
    setErrors(nextErrors)
    if (!payload) return

    try {
      // Bước 2: Gọi callback mutation do trang cha cung cấp (POST create hoặc UPDATE).
      await onSubmitPayload({
        bankId: bank.id,
        topic: payload.topic,
        difficulty: payload.difficulty,
        questionType: payload.type,
        content: payload.content,
        options: payload.options.map((opt, idx) => ({ content: opt.content, position: idx + 1, isCorrect: opt.isCorrect })),
      })
      toast.success(isEdit ? 'Đã cập nhật câu hỏi' : 'Đã thêm câu hỏi vào ngân hàng câu hỏi')
      navigate(`/teacher/question-banks/${bank.id}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : isEdit ? 'Không thể cập nhật câu hỏi' : 'Không thể lưu câu hỏi')
    }
  }

  // Tách trường "Loại câu hỏi" thành biến JSX để dễ đổi vị trí trên/dưới giữa mode create và mode edit.
  const typeField = (
    <FormField id="q-type" label="Loại câu hỏi" required>
      <Select
        id="q-type"
        value={type}
        options={QUESTION_TYPE_OPTIONS}
        onValueChange={(value) => {
          const changed = changeQuestionTypeState({ nextType: value as EditorQuestionType, options })
          setType(changed.type)
          setOptions(changed.options)
          setAutoPromotedMulti(changed.autoPromotedMulti)
          setErrors((p) => ({ ...p, options: undefined }))
        }}
      />
    </FormField>
  )

  // Tách trường "Nội dung câu hỏi" để hiển thị lên đầu khi chỉnh sửa câu cũ.
  const contentField = (
    <FormField id="q-content" label="Nội dung câu hỏi" error={errors.content} required>
      <Textarea
        id="q-content"
        value={content}
        rows={3}
        onChange={(e) => { setContent(e.target.value); setErrors((p) => ({ ...p, content: undefined })) }}
      />
    </FormField>
  )

  return (
    <div className="space-y-4">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Heading level={1} className="text-lg font-bold">{isEdit ? 'Chi tiết câu hỏi' : 'Thêm câu hỏi'}</Heading>
            {isEdit && (
              <>
                <Badge tone="info" size="sm">{type}</Badge>
                <Badge tone="neutral" size="sm">{difficulty}</Badge>
              </>
            )}
          </div>
          <Text size="sm" tone="muted">
            {isEdit
              ? `${bank.subjectCode} — ${bank.subjectName} · sửa nội dung câu hỏi và đáp án rồi lưu.`
              : `Ngân hàng môn ${bank.subjectCode} — ${bank.subjectName}`}
          </Text>
        </div>
        <ButtonLink to={`/teacher/question-banks/${bank.id}`} variant="outline" size="sm" leftIcon={<ArrowLeft size={14} />}>
          Quay lại
        </ButtonLink>
      </header>

      <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
        <Form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-3">
          {/* Ở chế độ chỉnh sửa ưu tiên hiện nội dung câu hỏi trước loại câu hỏi; tạo mới làm ngược lại */}
          {isEdit ? contentField : typeField}
          {isEdit ? typeField : contentField}

          <FormField id="q-diff" label="Độ khó" required>
            <Select id="q-diff" value={difficulty} options={DIFFICULTY_OPTIONS} onValueChange={(v) => setDifficulty(v as EditorDifficulty)} />
          </FormField>

          {/* Khối chọn 1 chủ đề kiến thức (radio) hoặc nhập thêm chủ đề mới */}
          <QuestionTopicFieldset
            idPrefix={idPrefix}
            availableTopics={availableTopics}
            selectedTopic={topic}
            error={errors.topic}
            onSelectTopic={(selected) => {
              setTopic(selected)
              setErrors((p) => ({ ...p, topic: undefined }))
            }}
          />

          {/* Khối nhập 2–8 phương án trả lời và đánh dấu đáp án đúng (tự đồng bộ autoPromotedMulti) */}
          <QuestionOptionsFieldset
            idPrefix={idPrefix}
            options={options}
            error={errors.options}
            onContentChange={(index, value) => {
              setOptions((prev) => prev.map((item, i) => (i === index ? { ...item, content: value } : item)))
              setErrors((p) => ({ ...p, options: undefined }))
            }}
            onToggleCorrect={(index, checked) => {
              const t = toggleOptionCorrectState({ options, index, checked, currentType: type, autoPromotedMulti })
              setOptions(t.options)
              setType(t.nextType)
              setAutoPromotedMulti(t.nextAutoPromotedMulti)
              setErrors((p) => ({ ...p, options: undefined }))
            }}
            onAddOption={() => {
              setOptions((prev) => addOptionDraft(prev))
              setErrors((p) => ({ ...p, options: undefined }))
            }}
            onRemoveOption={(index) => {
              const r = removeOptionDraft({ options, index, currentType: type, autoPromotedMulti })
              setOptions(r.options)
              setType(r.nextType)
              setAutoPromotedMulti(r.nextAutoPromotedMulti)
              setErrors((p) => ({ ...p, options: undefined }))
            }}
          />

          <footer className="flex flex-wrap gap-2">
            <SubmitButton loading={isSubmitting}>{isEdit ? 'Lưu chỉnh sửa' : 'Lưu câu hỏi'}</SubmitButton>
            <ButtonLink to={`/teacher/question-banks/${bank.id}`} variant="outline" size="md">
              {isEdit ? 'Quay lại ngân hàng' : 'Hủy'}
            </ButtonLink>
          </footer>
        </Form>
      </Card>
    </div>
  )
}
