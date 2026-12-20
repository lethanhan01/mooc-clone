/**
 * @file QuestionOptionsFieldset.tsx
 * @route Component con dùng trong `QuestionEditorForm` và `TeacherRoomQuestionsPage`.
 *
 * Vai trò nghiệp vụ:
 * - Hiển thị cụm `<fieldset>` nhập từ `MIN_OPTIONS (2)` đến `MAX_OPTIONS (8)` phương án trả lời (nhãn A..H).
 * - Cho phép sửa nội dung từng đáp án, đánh dấu checkbox "Đúng" (hỗ trợ 1 hoặc nhiều đáp án đúng),
 *   xóa dòng đáp án (khóa nút khi chỉ còn 2 đáp án) và thêm đáp án mới (khóa khi đủ 8 đáp án).
 *
 * API / TanStack Query / Mutation sử dụng: Không có (component có kiểm soát — controlled component thuần).
 * Sự kiện realtime liên quan: Không có.
 */
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Checkbox } from '@/components/ui/Checkbox'
import { Input } from '@/components/ui/Input'
import { Text } from '@/components/ui/Typography'
import { MAX_OPTIONS, MIN_OPTIONS, type QuestionOptionDraft } from './question-editor.utils'

/**
 * Props của component quản lý danh sách các đáp án trắc nghiệm.
 */
interface QuestionOptionsFieldsetProps {
  /** Tiền tố ID HTML dùng tạo `id` duy nhất cho từng checkbox đáp án đúng. */
  idPrefix: string
  /** Mảng phương án trả lời hiện tại (kèm khóa React `key` ổn định). */
  options: QuestionOptionDraft[]
  /** Thông báo lỗi validation (nếu có) từ form cha. */
  error?: string
  /** Callback khi người dùng thay đổi nội dung phương án tại vị trí `index`. */
  onContentChange: (index: number, value: string) => void
  /** Callback khi bật/tắt checkbox "Đúng" tại vị trí `index`. */
  onToggleCorrect: (index: number, checked: boolean) => void
  /** Callback thêm 1 phương án trống vào cuối danh sách. */
  onAddOption: () => void
  /** Callback xóa phương án tại vị trí `index`. */
  onRemoveOption: (index: number) => void
}

/**
 * Cụm trường nhập và đánh dấu đáp án đúng cho câu hỏi trắc nghiệm (tối thiểu 2, tối đa 8 phương án A..H).
 *
 * @param props Đối tượng `QuestionOptionsFieldsetProps`.
 * @returns Thẻ `<fieldset>` chứa thông báo lỗi (nếu có), danh sách dòng input + checkbox + nút xóa, và nút "Thêm đáp án".
 *
 * Thuật toán: Chuyển chỉ số dòng `index` sang chữ cái nhãn bằng mã ASCII `String.fromCodePoint(65 + index)` (0→A, 1→B, ..., 7→H);
 * dùng `option.key` (không dùng `index`) làm React key để bảo toàn trạng thái focus khi xóa dòng bất kỳ.
 */
export function QuestionOptionsFieldset({
  idPrefix,
  options,
  error,
  onContentChange,
  onToggleCorrect,
  onAddOption,
  onRemoveOption,
}: Readonly<QuestionOptionsFieldsetProps>) {
  return (
    <fieldset className="space-y-2 rounded-lg border border-line-subtle p-3">
      <legend className="px-1 text-sm font-medium">Các đáp án ({options.length}/{MAX_OPTIONS})</legend>
      <Text size="xs" tone="muted">
        Nhập từ {MIN_OPTIONS} đến {MAX_OPTIONS} phương án và chọn một hoặc nhiều đáp án đúng.
      </Text>
      {/* Hiển thị thông báo lỗi cấp độ nhóm đáp án (aria role="alert" cho trình đọc màn hình) */}
      {error ? (
        <Text role="alert" size="xs" className="text-status-danger-fg">
          {error}
        </Text>
      ) : null}
      {/* Duyệt danh sách phương án; sinh nhãn A..H từ mã ASCII 65 + index */}
      {options.map((option, index) => {
        const letter = String.fromCodePoint(65 + index)
        return (
          <div key={option.key} className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              aria-label={`Đáp án ${letter}`}
              placeholder={`Đáp án ${letter}`}
              value={option.content}
              onChange={(event) => onContentChange(index, event.target.value)}
            />
            <Checkbox
              id={`${idPrefix}-correct-${index}`}
              label="Đúng"
              checked={option.isCorrect}
              onCheckedChange={(checked) => onToggleCorrect(index, Boolean(checked))}
              className="shrink-0"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0"
              aria-label={`Xóa đáp án ${letter}`}
              disabled={options.length <= MIN_OPTIONS}
              onClick={() => onRemoveOption(index)}
            >
              <Trash2 size={14} />
            </Button>
          </div>
        )
      })}
      <div className="pt-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          leftIcon={<Plus size={14} />}
          disabled={options.length >= MAX_OPTIONS}
          onClick={onAddOption}
        >
          Thêm đáp án
        </Button>
      </div>
    </fieldset>
  )
}
