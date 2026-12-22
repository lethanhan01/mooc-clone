/**
 * @file QuestionTopicFieldset.tsx
 * @route Component con dùng trong `QuestionEditorForm`.
 *
 * Vai trò nghiệp vụ:
 * - Cho phép giáo viên chọn **DUY NHẤT 1 chủ đề** kiến thức cho câu hỏi bằng lưới radio button (`input[type="radio"]`).
 * - Hỗ trợ nhập nhanh một chủ đề tùy chỉnh mới qua ô input + nút "Thêm & chọn" (ngay khi bấm, chủ đề mới được truyền
 *   lên form cha và tự động xuất hiện trong danh sách `availableTopics`).
 * - Lưu ý thực tế code hiện tại: component này chọn **1 chủ đề đơn** (`selectedTopic: string`), KHÔNG phải chọn nhiều chủ đề (checkbox).
 *
 * API / TanStack Query / Mutation sử dụng: Không có (chỉ giữ state cục bộ `customTopic` cho ô nhập chủ đề mới).
 * Sự kiện realtime liên quan: Không có.
 */
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Text } from '@/components/ui/Typography'
import { cn } from '@/utils/cn'

/**
 * Props của component chọn 1 chủ đề cho câu hỏi.
 */
interface QuestionTopicFieldsetProps {
  /** Tiền tố ID HTML dùng tạo `id` và nhóm `name` duy nhất cho bộ radio button. */
  idPrefix: string
  /** Danh sách chủ đề có sẵn trong ngân hàng câu hỏi hiện tại và chủ đề tùy chỉnh đang chọn. */
  availableTopics: string[]
  /** Chủ đề đang được chọn hiện tại. */
  selectedTopic: string
  /** Thông báo lỗi validation (nếu chưa chọn chủ đề). */
  error?: string
  /** Callback cập nhật chủ đề được chọn ở form cha. */
  onSelectTopic: (topic: string) => void
}

/**
 * Cụm trường chọn 1 chủ đề (radio button) kèm ô thêm nhanh chủ đề tùy chỉnh mới.
 *
 * @param props Đối tượng `QuestionTopicFieldsetProps`.
 * @returns Thẻ `<fieldset>` gồm lưới radio button các chủ đề và dòng nhập thêm chủ đề mới.
 *
 * Thuật toán: So khớp `selectedTopic === topicName` để làm nổi bật thẻ radio đang chọn;
 * khi bấm "Thêm & chọn", trim chuỗi nhập tay, bỏ qua nếu rỗng, gọi `onSelectTopic(trimmed)` và xóa ô input.
 */
export function QuestionTopicFieldset({
  idPrefix,
  availableTopics,
  selectedTopic,
  error,
  onSelectTopic,
}: Readonly<QuestionTopicFieldsetProps>) {
  // Chuỗi tạm người dùng đang gõ vào ô "Nhập chủ đề mới...".
  const [customTopic, setCustomTopic] = useState('')

  /**
   * Xử lý thêm nhanh chủ đề tùy chỉnh và chọn ngay làm chủ đề của câu hỏi.
   *
   * @param Không có (đọc từ state `customTopic`).
   * @returns Side-effect: gọi `onSelectTopic(trimmed)` và reset `customTopic = ''`.
   *
   * Thuật toán: Trim khoảng trắng hai đầu; nếu rỗng thì thoát sớm để tránh sinh chủ đề trống.
   */
  function handleAdd() {
    const trimmed = customTopic.trim()
    if (!trimmed) return
    onSelectTopic(trimmed)
    setCustomTopic('')
  }

  return (
    <fieldset className="space-y-2 rounded-lg border border-line-subtle p-3">
      <legend className="px-1 text-sm font-medium">
        Chủ đề (chọn 1) <strong aria-hidden="true" className="text-status-danger-fg">*</strong>
      </legend>
      {error ? (
        <Text role="alert" size="xs" className="text-status-danger-fg">
          {error}
        </Text>
      ) : null}
      {/* Lưới radio button cho phép chọn duy nhất 1 chủ đề từ các chủ đề hiện có trong ngân hàng */}
      {availableTopics.length > 0 ? (
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 md:grid-cols-3">
          {availableTopics.map((topicName, index) => {
            // So khớp chính xác tên chủ đề để quyết định trạng thái checked và style viền nổi bật.
            const checked = selectedTopic === topicName
            const inputId = `${idPrefix}-topic-${index}`
            return (
              <label
                key={topicName}
                htmlFor={inputId}
                className={cn(
                  'flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-sm transition-colors',
                  checked
                    ? 'border-brand-primary bg-brand-primary/10 font-medium text-fg-primary'
                    : 'border-line-subtle bg-surface-card text-fg-secondary hover:bg-surface-sunken'
                )}
              >
                <input
                  id={inputId}
                  type="radio"
                  name={`${idPrefix}-topic`}
                  value={topicName}
                  checked={checked}
                  onChange={() => onSelectTopic(topicName)}
                  className="h-4 w-4 accent-brand-primary"
                />
                <span className="truncate">{topicName}</span>
              </label>
            )
          })}
        </div>
      ) : (
        <Text size="xs" tone="muted">
          Ngân hàng này chưa có chủ đề nào. Hãy nhập chủ đề mới bên dưới rồi bấm &quot;Thêm &amp; chọn&quot;.
        </Text>
      )}
      {/* Vùng nhập chủ đề tùy chỉnh ngoài danh sách gợi ý */}
      <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center">
        <Input
          id={`${idPrefix}-custom-topic`}
          aria-label="Thêm chủ đề mới"
          placeholder="Nhập chủ đề mới..."
          value={customTopic}
          onChange={(event) => setCustomTopic(event.target.value)}
        />
        <Button type="button" variant="outline" size="sm" onClick={handleAdd} className="shrink-0">
          Thêm & chọn
        </Button>
      </div>
    </fieldset>
  )
}
