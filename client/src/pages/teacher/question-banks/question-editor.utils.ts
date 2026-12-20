/**
 * @file question-editor.utils.ts
 * @route Tiện ích thuần (pure helpers) dùng chung cho `QuestionEditorForm`, `QuestionOptionsFieldset`,
 *        `TeacherRoomQuestionsPage` và `TeacherQuestionBankDetailPage`.
 *
 * Vai trò nghiệp vụ:
 * - Chuẩn hóa dữ liệu giữa DTO API (`QuestionResponse`) và state chỉnh sửa trên giao diện.
 * - Lưu ý thực tế code hiện tại: bộ editor hỗ trợ đúng **2 dạng câu hỏi** (`SINGLE_CHOICE` và `MULTIPLE_CHOICE`).
 *   Nếu dữ liệu thô có giá trị `'MULTI'` hoặc `'MULTIPLE_CHOICE'` thì ánh xạ sang `'MULTIPLE_CHOICE'`; mọi giá trị khác rơi về `'SINGLE_CHOICE'`.
 * - Quản lý giới hạn số phương án trả lời (`MIN_OPTIONS = 2`, `MAX_OPTIONS = 8`), cơ chế tự nâng/hạ dạng câu hỏi
 *   (`autoPromotedMulti`) khi giáo viên tick nhiều hơn 1 đáp án đúng hoặc bỏ chọn lại còn <= 1 đáp án đúng.
 * - Validate toàn diện và đóng gói payload gửi lên API tạo/sửa câu hỏi.
 *
 * API / TanStack Query / Mutation sử dụng: Không gọi API trực tiếp (100% pure functions + 1 biến đếm sinh React key ổn định).
 * Sự kiện realtime liên quan: Không có.
 */
import type { DifficultyLevel, QuestionResponse, QuestionType } from '@/types'

/** Hai dạng câu hỏi trắc nghiệm được bộ soạn thảo hiện tại hỗ trợ. */
export type EditorQuestionType = 'SINGLE_CHOICE' | 'MULTIPLE_CHOICE'
/** Ba mức độ khó chuẩn hóa khớp enum SQLite trên Server C11. */
export type EditorDifficulty = 'EASY' | 'MEDIUM' | 'HARD'
/** Cấu trúc một dòng phương án trả lời trong state nháp của form câu hỏi. */
export interface QuestionOptionDraft {
  /** Khóa duy nhất ổn định dùng làm React `key` (tránh mất focus input khi xóa dòng giữa). */
  key: string
  /** Nội dung văn bản của phương án trả lời. */
  content: string
  /** Đánh dấu phương án này có phải đáp án đúng hay không. */
  isCorrect: boolean
}
/** Tập thông báo lỗi validation hiển thị tương ứng từng vùng của form câu hỏi. */
export interface QuestionFormErrors {
  content?: string
  topic?: string
  options?: string
}

/** Danh sách option cho dropdown chọn loại câu hỏi. */
export const QUESTION_TYPE_OPTIONS: { value: EditorQuestionType; label: string }[] = [
  { value: 'SINGLE_CHOICE', label: 'Trắc nghiệm 1 đáp án' },
  { value: 'MULTIPLE_CHOICE', label: 'Nhiều đáp án' },
]
/** Danh sách option cho dropdown chọn độ khó câu hỏi. */
export const DIFFICULTY_OPTIONS: { value: EditorDifficulty; label: string }[] = [
  { value: 'EASY', label: 'Dễ' }, { value: 'MEDIUM', label: 'Trung bình' }, { value: 'HARD', label: 'Khó' },
]
/** Danh sách chủ đề gợi ý mặc định luôn hiện trong `QuestionTopicFieldset`. */
export const DEFAULT_QUESTION_TOPICS = ['Quy trình', 'Kiểm thử', 'Quản lý dự án', 'Agile', 'UX', 'A11y']

/**
 * Loại bỏ chuỗi rỗng/khoảng trắng thừa và khử trùng lặp giữ nguyên thứ tự xuất hiện đầu tiên.
 *
 * @param values Mảng chuỗi đầu vào.
 * @returns Mảng chuỗi đã trim, khác rỗng và không trùng nhau.
 *
 * Thuật toán: Map `trim()`, lọc phần tử truthy rồi đưa qua `new Set(...)`.
 */
const uniq = (values: string[]) => Array.from(new Set(values.map((v) => v.trim()).filter(Boolean)))

/**
 * Chuẩn hóa chuỗi chủ đề đơn (chỉ giữ 1 chủ đề đã trim khoảng trắng hai đầu).
 *
 * @param v Chuỗi chủ đề thô có thể `null`/`undefined`.
 * @returns Chuỗi chủ đề sạch hoặc chuỗi rỗng `''`.
 */
export const normalizeSingleTopic = (v?: string | null) => (v ?? '').trim()

/**
 * Hợp nhất danh sách chủ đề khả dụng để hiển thị trên lưới radio `QuestionTopicFieldset`.
 *
 * @param questions Toàn bộ danh sách câu hỏi đã tải từ hệ thống.
 * @param selected Chủ đề hiện tại đang được chọn (đảm bảo chủ đề mới thêm vẫn luôn xuất hiện).
 * @returns Mảng tên chủ đề duy nhất không rỗng.
 *
 * Thuật toán: Gộp `DEFAULT_QUESTION_TOPICS`, chủ đề từ `questions` và `selected` rồi gọi `uniq(...)`.
 */
export const getAvailableTopics = (questions: QuestionResponse[], selected: string) =>
  uniq([...DEFAULT_QUESTION_TOPICS, ...questions.map((q) => normalizeSingleTopic(q.topic)), selected])

/**
 * Chuẩn hóa giá trị loại câu hỏi thô từ API về union `EditorQuestionType`.
 *
 * @param raw Giá trị loại câu hỏi từ backend (ví dụ `'MULTI'`, `'MULTIPLE_CHOICE'`, `'SINGLE_CHOICE'`).
 * @returns `'MULTIPLE_CHOICE'` nếu là `'MULTI'` hoặc `'MULTIPLE_CHOICE'`, ngược lại `'SINGLE_CHOICE'`.
 *
 * Thuật toán: Đưa chuỗi về chữ hoa rồi so sánh alias (fallback mặc định `'SINGLE_CHOICE'`).
 */
export function toEditorQuestionType(raw?: QuestionType | string | null): EditorQuestionType {
  const u = (raw ?? 'SINGLE_CHOICE').toUpperCase()
  return u === 'MULTI' || u === 'MULTIPLE_CHOICE' ? 'MULTIPLE_CHOICE' : 'SINGLE_CHOICE'
}

/**
 * Chuẩn hóa mức độ khó thô từ API về union `EditorDifficulty`.
 *
 * @param raw Giá trị độ khó có thể thiếu hoặc khác hoa/thường.
 * @returns `'MEDIUM'`, `'HARD'`, hoặc fallback `'EASY'`.
 */
export function toEditorDifficulty(raw?: DifficultyLevel | string | null): EditorDifficulty {
  const u = (raw ?? 'EASY').toUpperCase()
  return u === 'MEDIUM' || u === 'HARD' ? u : 'EASY'
}

/** Số phương án trả lời tối thiểu của một câu hỏi trắc nghiệm. */
export const MIN_OPTIONS = 2
/** Số phương án trả lời tối đa của một câu hỏi trắc nghiệm (A..H). */
export const MAX_OPTIONS = 8

/** Bộ đếm tuần tự nội bộ dùng để cấp React `key` duy nhất cho dòng đáp án mới thêm. */
let nextOptionKeySeq = 1
/**
 * Sinh khóa React duy nhất không trùng với các dòng đã xóa trước đó.
 *
 * @returns Chuỗi định dạng `option-row-<số tăng dần>`.
 */
function makeOptionKey(): string {
  nextOptionKeySeq += 1
  return `option-row-${nextOptionKeySeq}`
}

/**
 * Bảo đảm mảng phương án trả lời luôn nằm trong khoảng `[minCount, MAX_OPTIONS]`.
 *
 * @param options Mảng đáp án hiện tại.
 * @param minCount Số dòng tối thiểu mong muốn (mặc định `MIN_OPTIONS = 2`).
 * @returns Mảng mới đã bù thêm dòng rỗng nếu thiếu và cắt tối đa `MAX_OPTIONS = 8` phần tử.
 */
export function ensureChoiceOptions(options: QuestionOptionDraft[], minCount = MIN_OPTIONS): QuestionOptionDraft[] {
  const next = [...options]
  while (next.length < minCount) next.push({ key: makeOptionKey(), content: '', isCorrect: false })
  return next.slice(0, MAX_OPTIONS)
}

/**
 * Khởi tạo mảng dòng đáp án nháp cho form tạo mới hoặc chỉnh sửa câu hỏi.
 *
 * @param initial Danh sách đáp án cũ (khi sửa) hoặc `undefined` (khi tạo mới).
 * @returns Mảng `QuestionOptionDraft` sẵn sàng bind vào input.
 *
 * Thuật toán:
 * - Nếu có `initial`: cắt tối đa 8 phần tử, gắn `key = option-init-<i>`, rồi bù cho đủ tối thiểu 2 dòng.
 * - Nếu không có `initial`: tạo sẵn 4 đáp án trống (A–D) và tick sẵn đáp án đầu tiên (`isCorrect: true`).
 */
export function createOptionDrafts(initial?: { content: string; isCorrect?: boolean | null }[]): QuestionOptionDraft[] {
  if (initial && initial.length > 0) {
    const mapped = initial.slice(0, MAX_OPTIONS).map((o, i) => ({
      key: `option-init-${i}`,
      content: o.content,
      isCorrect: Boolean(o.isCorrect),
    }))
    return ensureChoiceOptions(mapped, MIN_OPTIONS)
  }
  // Mặc định 4 phương án A..D cho câu hỏi mới, đánh dấu sẵn A đúng để giáo viên tiết kiệm thao tác.
  return [
    { key: 'option-init-0', content: '', isCorrect: true },
    { key: 'option-init-1', content: '', isCorrect: false },
    { key: 'option-init-2', content: '', isCorrect: false },
    { key: 'option-init-3', content: '', isCorrect: false },
  ]
}

/**
 * Thêm 1 dòng phương án trả lời trống vào cuối danh sách (nếu chưa chạm `MAX_OPTIONS = 8`).
 *
 * @param options Mảng đáp án hiện tại.
 * @returns Mảng mới đã thêm 1 dòng, hoặc giữ nguyên reference cũ nếu đã đạt tối đa 8 dòng.
 */
export function addOptionDraft(options: QuestionOptionDraft[]): QuestionOptionDraft[] {
  if (options.length >= MAX_OPTIONS) return options
  return [...options, { key: makeOptionKey(), content: '', isCorrect: false }]
}

/**
 * Xóa một dòng phương án trả lời theo vị trí `index`, đồng thời tự hạ loại câu hỏi nếu cần.
 *
 * @param params.options Mảng phương án hiện tại.
 * @param params.index Chỉ số dòng cần xóa.
 * @param params.currentType Loại câu hỏi đang chọn.
 * @param params.autoPromotedMulti Cờ cho biết loại `MULTIPLE_CHOICE` hiện tại là do tự nâng lên trước đó.
 * @returns `{ options, nextType, nextAutoPromotedMulti }` mới.
 *
 * Thuật toán:
 * 1. Nếu số phương án đã `<= MIN_OPTIONS (2)` thì không cho xóa, trả về nguyên trạng.
 * 2. Lọc bỏ phần tử tại `index` và đếm lại số đáp án đúng `correctCount`.
 * 3. Nếu đang ở `MULTIPLE_CHOICE` do tự nâng (`autoPromotedMulti === true`) mà sau khi xóa chỉ còn `<= 1` đáp án đúng,
 *    tự động hạ ngược về `'SINGLE_CHOICE'` và tắt cờ `autoPromotedMulti`.
 */
export function removeOptionDraft({ options, index, currentType, autoPromotedMulti }: {
  options: QuestionOptionDraft[]; index: number; currentType: EditorQuestionType; autoPromotedMulti: boolean
}) {
  if (options.length <= MIN_OPTIONS) {
    return { options, nextType: currentType, nextAutoPromotedMulti: autoPromotedMulti }
  }
  const next = options.filter((_, i) => i !== index)
  const correctCount = next.filter((o) => o.isCorrect).length
  // Chỉ tự hạ về SINGLE_CHOICE nếu trước đó chính UX tự nâng lên MULTIPLE_CHOICE (tôn trọng lựa chọn thủ công của GV).
  if (currentType === 'MULTIPLE_CHOICE' && autoPromotedMulti && correctCount <= 1) {
    return { options: next, nextType: 'SINGLE_CHOICE' as const, nextAutoPromotedMulti: false }
  }
  return { options: next, nextType: currentType, nextAutoPromotedMulti: autoPromotedMulti }
}

/**
 * Bật/tắt checkbox "Đúng" của một phương án và tự động nâng/hạ loại câu hỏi cho khớp số đáp án đúng.
 *
 * @param params.options Mảng phương án hiện tại.
 * @param params.index Chỉ số phương án vừa toggle.
 * @param params.checked Trạng thái checkbox mới (`true` = đúng, `false` = sai).
 * @param params.currentType Loại câu hỏi hiện tại.
 * @param params.autoPromotedMulti Cờ đánh dấu có phải vừa tự nâng từ `SINGLE_CHOICE` lên `MULTIPLE_CHOICE`.
 * @returns `{ options, nextType, nextAutoPromotedMulti }` sau khi đồng bộ.
 *
 * Thuật toán:
 * 1. Cập nhật `isCorrect` tại `index` (bất biến — trả mảng mới).
 * 2. Đếm tổng số đáp án đúng `n`.
 * 3. Nếu đang `SINGLE_CHOICE` và `n > 1`: tự động nâng lên `MULTIPLE_CHOICE` và bật `autoPromotedMulti = true`.
 * 4. Nếu đang `MULTIPLE_CHOICE` (tự nâng) và `n <= 1`: tự động hạ về `SINGLE_CHOICE` và tắt `autoPromotedMulti`.
 */
export function toggleOptionCorrectState({ options, index, checked, currentType, autoPromotedMulti }: {
  options: QuestionOptionDraft[]; index: number; checked: boolean; currentType: EditorQuestionType; autoPromotedMulti: boolean
}) {
  const next = options.map((item, i) => (i === index ? { ...item, isCorrect: checked } : item))
  const n = next.filter((item) => item.isCorrect).length
  // Tự nâng loại câu hỏi khi giáo viên đánh dấu đáp án đúng thứ 2 trở lên.
  if (currentType === 'SINGLE_CHOICE' && n > 1) return { options: next, nextType: 'MULTIPLE_CHOICE' as const, nextAutoPromotedMulti: true }
  // Tự hạ về 1 đáp án nếu bỏ tick khiến chỉ còn <= 1 đáp án đúng (chỉ khi trước đó được tự nâng).
  if (currentType === 'MULTIPLE_CHOICE' && autoPromotedMulti && n <= 1) return { options: next, nextType: 'SINGLE_CHOICE' as const, nextAutoPromotedMulti: false }
  return { options: next, nextType: currentType, nextAutoPromotedMulti: currentType === 'MULTIPLE_CHOICE' ? autoPromotedMulti : false }
}

/**
 * Xử lý khi giáo viên chủ động đổi dropdown Loại câu hỏi (`SINGLE_CHOICE` <-> `MULTIPLE_CHOICE`).
 *
 * @param params.nextType Loại câu hỏi người dùng vừa chọn.
 * @param params.options Mảng đáp án hiện tại.
 * @returns Trạng thái mới `{ type, options, autoPromotedMulti: false }`.
 *
 * Thuật toán:
 * - Chuẩn hóa số dòng đáp án bằng `ensureChoiceOptions`.
 * - Nếu chuyển về `SINGLE_CHOICE`: chỉ giữ lại đáp án đúng ĐẦU TIÊN (`first`), tắt `isCorrect` ở các đáp án còn lại.
 * - Luôn đặt `autoPromotedMulti = false` vì đây là lựa chọn chủ động của người dùng.
 */
export function changeQuestionTypeState({ nextType, options }: { nextType: EditorQuestionType; options: QuestionOptionDraft[] }) {
  const norm = ensureChoiceOptions(options)
  if (nextType === 'SINGLE_CHOICE') {
    // Tìm đáp án đúng đầu tiên để giữ duy nhất 1 đáp án đúng khi quay về trắc nghiệm 1 đáp án.
    const first = norm.findIndex((o) => o.isCorrect)
    return { type: 'SINGLE_CHOICE' as const, options: first >= 0 ? norm.map((o, i) => ({ ...o, isCorrect: i === first })) : norm, autoPromotedMulti: false }
  }
  return { type: nextType, options: norm, autoPromotedMulti: false }
}

/**
 * Validate toàn bộ form câu hỏi và dựng payload sạch gửi lên Server C11 (hoặc trả về map lỗi).
 *
 * @param params.type Loại câu hỏi trên UI (`SINGLE_CHOICE` | `MULTIPLE_CHOICE`).
 * @param params.content Nội dung câu hỏi thô.
 * @param params.difficulty Độ khó (`EASY` | `MEDIUM` | `HARD`).
 * @param params.topic Chủ đề thô.
 * @param params.options Mảng phương án trả lời nháp (có thể lẫn các dòng trống chưa điền).
 * @returns `{ errors, payload }` — nếu còn bất kỳ lỗi nào thì `payload = null`.
 *
 * Thuật toán:
 * 1. Trim nội dung câu hỏi và chủ đề; báo lỗi nếu rỗng.
 * 2. Lọc bỏ các dòng phương án trống (`filter((o) => o.content)`) rồi kiểm tra:
 *    - `filled.length < MIN_OPTIONS (2)` -> lỗi thiếu đáp án.
 *    - `filled.length > MAX_OPTIONS (8)` -> lỗi quá số lượng đáp án.
 *    - Không có đáp án nào `isCorrect` -> lỗi chưa chọn đáp án đúng.
 * 3. Nếu hợp lệ, chốt lại `savedType`: hễ có `> 1` đáp án đúng thì ép lưu là `'MULTIPLE_CHOICE'` để nhất quán dữ liệu chấm điểm.
 */
export function validateAndBuildQuestionPayload({ type, content, difficulty, topic, options }: {
  type: EditorQuestionType; content: string; difficulty: EditorDifficulty; topic: string; options: QuestionOptionDraft[]
}) {
  const errors: QuestionFormErrors = {}
  const trimmed = content.trim()
  const cleanTopic = normalizeSingleTopic(topic)
  // Bước 1: Kiểm tra bắt buộc nội dung câu hỏi và chủ đề.
  if (!trimmed) errors.content = 'Nhập nội dung câu hỏi'
  if (!cleanTopic) errors.topic = 'Chọn hoặc nhập một chủ đề'
  // Bước 2: Loại bỏ các phương án để trống trước khi đếm và kiểm tra đáp án đúng.
  const filled = options.map((o) => ({ content: o.content.trim(), isCorrect: o.isCorrect })).filter((o) => o.content)
  if (filled.length < MIN_OPTIONS) errors.options = `Nhập ít nhất ${MIN_OPTIONS} phương án trả lời`
  else if (filled.length > MAX_OPTIONS) errors.options = `Tối đa ${MAX_OPTIONS} phương án trả lời`
  else if (!filled.some((o) => o.isCorrect)) errors.options = 'Chọn ít nhất một đáp án đúng'
  // Dừng ngay khi có ít nhất 1 lỗi validation.
  if (Object.keys(errors).length) return { errors, payload: null }
  // Bước 3: Bảo đảm loại câu hỏi lưu xuống DB khớp thực tế số đáp án đúng (>1 luôn là MULTIPLE_CHOICE).
  const savedType: EditorQuestionType = filled.filter((o) => o.isCorrect).length > 1 ? 'MULTIPLE_CHOICE' : type
  return { errors, payload: { type: savedType, content: trimmed, difficulty, topic: cleanTopic, options: filled } }
}
