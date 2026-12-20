/**
 * @file QuestionRenderer.tsx
 * @description Component hiển thị chi tiết một câu hỏi trong phòng thi hoặc chế độ luyện tập.
 *
 * Hai dạng câu hỏi được hỗ trợ (sau khi chuẩn hóa qua `normalizeQuestionType`):
 * 1. `SINGLE` (`SINGLE_CHOICE` mặc định): dùng `<input type="radio">`, chọn 1 đáp án qua `onSelectSingle`.
 * 2. `MULTI` (`MULTI` / `MULTIPLE_CHOICE`): dùng `<input type="checkbox">`, bật/tắt nhiều đáp án qua `onToggleMulti`.
 *
 * Chế độ xem đáp án luyện tập:
 * - Khi `allowRevealAnswer` là `true` (chỉ bật ở luyện tập, thi chính thức luôn tắt),
 *   người dùng có nút "Xem đáp án" / "Ẩn đáp án".
 * - Khi `isAnswerRevealed` là `true`, phương án có `opt.isCorrect === true` được tô nền xanh kèm
 *   nhãn "Đáp án đúng", còn phương án người dùng chọn nhưng sai được tô nền đỏ kèm nhãn "Chưa đúng".
 *
 * Luồng dữ liệu: component không tự giữ state cục bộ; mọi thay đổi lựa chọn, cờ đánh dấu,
 * gửi đáp án hay bật/tắt xem đáp án đều báo ngược lên `ExamRunner` qua callback props.
 */
import { Eye, EyeOff, Flag } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { cn } from '@/utils/cn'
import type { AttemptQuestionResponse } from '@/types'
import { normalizeQuestionType } from './exam-session.utils'

/**
 * Thuộc tính đầu vào cho component `QuestionRenderer`.
 */
export interface QuestionRendererProps {
  /** Dữ liệu câu hỏi kèm danh sách lựa chọn (`options`) từ máy chủ. */
  question: AttemptQuestionResponse
  /** Chỉ số 0-based của câu hỏi trong đề (khi hiển thị sẽ cộng 1 thành "Câu 1", "Câu 2"...). */
  questionIndex: number
  /** ID đáp án đang chọn (dùng cho dạng `SINGLE`). */
  selectedOptionId?: number
  /** Danh sách ID đáp án đang tick (dùng cho dạng `MULTI`); mặc định `[]`. */
  selectedOptionIds?: number[]
  /** `true` khi đáp án nháp hiện tại hợp lệ và khác với bản đã `Submit` gần nhất. */
  canSubmit: boolean
  /** `true` khi request gửi câu trả lời của riêng câu hỏi này đang chạy. */
  isSubmitting: boolean
  /** `true` trong 2 giây sau khi câu trả lời vừa được gửi thành công lên server. */
  justSent?: boolean
  /** `true` nếu câu hỏi đang được thí sinh gắn cờ xem lại. */
  isFlagged: boolean
  /** `true` nếu đáp án đã lưu vào hàng đợi cục bộ do mất kết nối server, đang chờ đồng bộ. */
  isPendingOffline?: boolean
  /** Cho phép hiện nút "Xem đáp án" (chỉ bật ở chế độ luyện tập). */
  allowRevealAnswer?: boolean
  /** Trạng thái đang mở hay đang ẩn đáp án đúng (chỉ có ý nghĩa khi `allowRevealAnswer` bật). */
  isAnswerRevealed?: boolean
  /** Callback khi người dùng chọn một phương án radio (dạng `SINGLE`). */
  onSelectSingle: (optionId: number) => void
  /** Callback khi người dùng tick/bỏ tick một phương án checkbox (dạng `MULTI`). */
  onToggleMulti: (optionId: number) => void
  /** Callback khi người dùng bấm nút `Submit` để gửi và lưu chính thức đáp án câu này. */
  onSubmitQuestion: () => void
  /** Callback khi người dùng bấm nút gắn/bỏ cờ đánh dấu câu hỏi. */
  onToggleFlag: () => void
  /** Callback khi người dùng bấm nút bật/tắt hiển thị đáp án đúng trong chế độ luyện tập. */
  onToggleRevealAnswer?: () => void
}

/**
 * Dựng toàn bộ khối giao diện một câu hỏi gồm: thanh tiêu đề + nút đánh dấu cờ, nhãn điểm,
 * nội dung đề bài, danh sách phương án chọn (`radio` hoặc `checkbox`), nút `Submit`, nút xem
 * đáp án luyện tập (tùy chọn) và thông báo chờ đồng bộ offline (nếu có).
 *
 * @param props Các thuộc tính mô tả tại `QuestionRendererProps`.
 * @returns JSX thẻ `<article id="question-{id}">` có `scroll-mt-24` để không bị header sticky che khi cuộn tới.
 */
export function QuestionRenderer({
  question,
  questionIndex,
  selectedOptionId,
  selectedOptionIds = [],
  canSubmit,
  isSubmitting,
  justSent = false,
  isFlagged,
  isPendingOffline = false,
  allowRevealAnswer = false,
  isAnswerRevealed = false,
  onSelectSingle,
  onToggleMulti,
  onSubmitQuestion,
  onToggleFlag,
  onToggleRevealAnswer,
}: Readonly<QuestionRendererProps>) {
  // Chuẩn hóa loại câu hỏi để thống nhất cách chọn input (checkbox vs radio) và trạng thái checked
  const kind = normalizeQuestionType(question.questionType)

  return (
    <article id={`question-${question.id}`} className="scroll-mt-24 py-6 first:pt-3">
      {/* Thanh đầu câu hỏi: badge số thứ tự + gợi ý chọn nhiều + nút gắn cờ đánh dấu */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-full bg-action-primary px-3.5 py-1 text-sm font-bold text-white">
            Câu {questionIndex + 1}
          </span>
          {/* Hiển thị nhắc nhở rõ ràng đối với câu hỏi chọn nhiều đáp án */}
          {kind === 'MULTI' ? (
            <span className="text-xs font-medium text-fg-muted">(Chọn nhiều đáp án)</span>
          ) : null}
        </div>

        {/* Nút toggle gắn cờ xem lại; dùng aria-pressed để phản ánh trạng thái cho trình đọc màn hình */}
        <button
          type="button"
          onClick={onToggleFlag}
          aria-pressed={isFlagged}
          className={cn(
            'inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
            isFlagged
              ? 'border-amber-400 bg-amber-50 text-amber-800 hover:bg-amber-100'
              : 'border-line-subtle bg-transparent text-fg-muted hover:border-amber-400 hover:text-amber-700'
          )}
        >
          <Flag size={13} className={isFlagged ? 'fill-amber-500 text-amber-600' : undefined} />
          {isFlagged ? 'Đã đánh dấu' : 'Đánh dấu'}
        </button>
      </div>

      {/* Nhãn quy ước điểm khác nhau giữa chế độ luyện tập và thi chính thức */}
      <p className="mt-2 mb-0 text-sm text-fg-secondary">
        {allowRevealAnswer ? '1 điểm (luyện tập)' : '1 điểm (tính điểm, ẩn kết quả)'}
      </p>

      {/* whitespace-pre-line giữ nguyên các ký tự xuống dòng trong đề bài từ server */}
      <p className="mt-3 mb-4 whitespace-pre-line text-[15px] leading-relaxed text-fg-primary">
        {question.content}
      </p>

      {/* Nhóm phương án bọc trong fieldset/legend (sr-only) để đảm bảo ngữ nghĩa accessibility */}
      <fieldset className="m-0 space-y-2 border-0 p-0">
        <legend className="sr-only">Chọn đáp án cho câu {questionIndex + 1}</legend>
        {question.options.map((opt) => {
          // Xác định option này có đang được chọn không tùy theo dạng MULTI hay SINGLE
          const selected =
            kind === 'MULTI' ? selectedOptionIds.includes(opt.id) : selectedOptionId === opt.id
          // Chỉ hiện đánh dấu đúng/sai khi đang bật xem đáp án trong chế độ luyện tập
          const showCorrect = isAnswerRevealed && Boolean(opt.isCorrect)
          const showWrong = isAnswerRevealed && selected && !opt.isCorrect

          return (
            <label
              key={opt.id}
              className={cn(
                'flex cursor-pointer items-start gap-3 rounded-lg px-2 py-1.5 text-[15px] leading-snug text-fg-primary transition-colors hover:bg-surface-card-hover',
                // Tô nền xanh cho mọi đáp án đúng, tô nền đỏ cho đáp án sai mà người dùng lỡ chọn
                showCorrect && 'bg-status-success-bg/50 font-medium',
                showWrong && 'bg-status-danger-bg/40'
              )}
            >
              <input
                // Câu MULTI dùng checkbox (nhiều lựa chọn); câu SINGLE dùng radio cùng name để loại trừ nhau
                type={kind === 'MULTI' ? 'checkbox' : 'radio'}
                name={`question-${question.id}`}
                checked={selected}
                onChange={() => (kind === 'MULTI' ? onToggleMulti(opt.id) : onSelectSingle(opt.id))}
                className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-action-primary"
              />
              <span className="flex-1">{opt.content}</span>
              {showCorrect ? (
                <span className="shrink-0 text-xs font-semibold text-status-success-fg">✓ Đáp án đúng</span>
              ) : null}
              {showWrong ? (
                <span className="shrink-0 text-xs font-semibold text-status-danger-fg">✗ Chưa đúng</span>
              ) : null}
            </label>
          )
        })}
      </fieldset>

      {/* Thanh hành động cuối câu: Submit đáp án, nút xem/ẩn đáp án (luyện tập) và badge offline */}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        {/* Khóa nút khi chưa có thay đổi mới so với bản đã Submit hoặc khi request đang bay */}
        <button
          type="button"
          disabled={!canSubmit || isSubmitting}
          onClick={onSubmitQuestion}
          className={cn(
            'rounded-md px-5 py-2 text-sm font-medium transition-colors',
            canSubmit && !isSubmitting
              ? 'cursor-pointer bg-action-primary text-white hover:bg-action-primary-hover'
              : 'cursor-not-allowed bg-slate-300 text-slate-500'
          )}
        >
          {isSubmitting ? 'Đang gửi...' : 'Submit'}
        </button>

        {/* Nút bật/tắt đáp án đúng chỉ xuất hiện ở chế độ luyện tập có truyền handler */}
        {allowRevealAnswer && onToggleRevealAnswer ? (
          <Button
            type="button"
            variant={isAnswerRevealed ? 'primary' : 'outline'}
            size="sm"
            leftIcon={isAnswerRevealed ? <EyeOff size={14} /> : <Eye size={14} />}
            onClick={onToggleRevealAnswer}
          >
            {isAnswerRevealed ? 'Ẩn đáp án' : 'Xem đáp án'}
          </Button>
        ) : null}

        {/* Thông báo ngắn "Đã gửi" trong 2 giây sau khi server xác nhận lưu câu trả lời */}
        {justSent && !isPendingOffline ? (
          <span role="status" className="text-sm font-semibold text-amber-700">
            Đã gửi
          </span>
        ) : null}

        {/* Nhắc người dùng biết đáp án đã được đưa vào hàng đợi offline cục bộ */}
        {isPendingOffline ? (
          <span className="text-xs font-medium text-amber-700">Đã lưu trên máy, chờ đồng bộ…</span>
        ) : null}
      </div>
    </article>
  )
}
