/**
 * @file utils/excel.ts
 * @description Bộ công cụ đọc, kiểm tra hợp lệ (validate), phân tích cú pháp (parse) và xuất file Excel (`.xlsx`)
 * dùng cho nghiệp vụ nhập sinh viên, nhập ngân hàng câu hỏi và xuất file câu hỏi/file mẫu.
 *
 * Nguyên tắc thiết kế quan trọng:
 * - **CHỈ chấp nhận `.xlsx`, cấm `.csv`**: Sử dụng `read-excel-file/universal` và `write-excel-file/universal`
 *   (hoạt động tốt trên cả trình duyệt/Electron Renderer lẫn Node.js khi chạy unit test `excel.test.ts`).
 * - **Fail loudly (không tự điền dữ liệu giả)**: Nếu thiếu cột bắt buộc, độ khó sai, hoặc đáp án đúng trỏ vào ô trống,
 *   báo lỗi chính xác theo số dòng Excel (bắt đầu từ dòng 2 vì dòng 1 là tiêu đề).
 * - **Nhận diện cột linh hoạt**: `resolveQuestionColumnLayout()` tự dò vị trí các cột `Đáp án A..H` từ hàng tiêu đề,
 *   cho phép hỗ trợ trắc nghiệm từ 2 đến 8 phương án và đảm bảo round-trip Export -> Import không mất dữ liệu.
 */
import { readSheet } from 'read-excel-file/universal'
import writeXlsxFile, { type Row, type Value } from 'write-excel-file/universal'
import type {
  CreateQuestionRequest,
  DifficultyLevel,
  ExcelRowError,
  QuestionExcelParseResult,
  QuestionResponse,
  StudentExcelRow,
} from '@/types'

/**
 * Kiểm tra chặt chẽ đuôi file và MIME type để chặn file CSV hoặc file không phải `.xlsx`.
 *
 * @param file - Đối tượng `File` người dùng chọn từ `<input type="file">`.
 * @throws {Error} Khi file là `.csv` hoặc không kết thúc bằng `.xlsx`.
 */
export function assertExcelFile(file: File): void {
  const lowerName = file.name.trim().toLowerCase()
  const lowerType = (file.type || '').toLowerCase()
  // Chặn rõ ràng CSV trước vì nhiều người hay đổi đuôi hoặc xuất nhầm từ Excel
  if (lowerName.endsWith('.csv') || lowerType.includes('csv')) {
    throw new Error('Không chấp nhận file CSV! Hệ thống chỉ nhận file Excel (.xlsx).')
  }
  if (!lowerName.endsWith('.xlsx')) {
    throw new Error('Chỉ hỗ trợ file Excel (.xlsx). Vui lòng tải file Excel mẫu để nhập đúng chuẩn.')
  }
}

/**
 * Đọc sheet đầu tiên của file `.xlsx` thành ma trận chuỗi 2 chiều đã trim và loại bỏ dòng trống hoàn toàn.
 *
 * @param input - Đầu vào dạng `File` (trên UI), `ArrayBuffer` hoặc `Uint8Array` (khi kiểm thử Node.js).
 * @returns Ma trận chuỗi `string[][]` (hàng 0 thường là dòng tiêu đề cột).
 * @throws {Error} Khi file không đúng chuẩn `.xlsx` hoặc bị hỏng cấu trúc ZIP/XML bên trong (ví dụ file text đổi đuôi).
 */
export async function readExcelMatrix(input: File | ArrayBuffer | Uint8Array): Promise<string[][]> {
  // Dùng `typeof File !== 'undefined'` để hàm vẫn chạy an toàn trong môi trường Node.js cũ không có global File
  if (typeof File !== 'undefined' && input instanceof File) {
    assertExcelFile(input)
  }
  try {
    const rawRows = await readSheet(input)
    return rawRows
      .map((row) =>
        // Chuẩn hóa mọi ô null/undefined thành chuỗi rỗng và cắt khoảng trắng thừa hai đầu
        row.map((cell) => (cell === null || cell === undefined ? '' : String(cell).trim()))
      )
      // Bỏ qua các dòng hoàn toàn trống ở giữa hoặc cuối file Excel
      .filter((row) => row.some(Boolean))
  } catch (err) {
    // Giữ nguyên thông báo lỗi tiếng Việt rõ ràng do `assertExcelFile` ném ra
    if (err instanceof Error && err.message.includes('Excel (.xlsx)')) {
      throw err
    }
    throw new Error('File không phải định dạng Excel (.xlsx) hợp lệ hoặc không đọc được dữ liệu.')
  }
}

/**
 * Phân tích ma trận dữ liệu Excel danh sách sinh viên (bỏ qua dòng tiêu đề ở chỉ số 0).
 *
 * Yêu cầu 3 cột theo thứ tự: `[MSSV / Tên đăng nhập, Họ và tên, Email]`.
 *
 * @param matrix - Ma trận chuỗi đọc từ `readExcelMatrix()`.
 * @returns Mảng `StudentExcelRow` hợp lệ.
 * @throws {Error} Dừng ngay khi gặp dòng thiếu username, họ tên hoặc email không chứa ký tự `@`.
 */
export function parseStudentExcelMatrix(matrix: string[][]): StudentExcelRow[] {
  const out: StudentExcelRow[] = []
  // Bỏ hàng 0 (hàng tiêu đề)
  const rows = matrix.slice(1)
  for (let i = 0; i < rows.length; i++) {
    const [rawUser = '', rawName = '', rawEmail = ''] = rows[i]
    const username = rawUser.trim()
    const fullName = rawName.trim()
    const email = rawEmail.trim()
    // `i + 2` tương ứng số dòng thật trong Excel (bỏ dòng tiêu đề + chỉ số Excel bắt đầu từ 1)
    if (!username || !fullName || !email || !email.includes('@')) {
      throw new Error(`Dòng ${i + 2} trong file Excel thiếu MSSV, họ tên hoặc email hợp lệ (chứa @).`)
    }
    out.push({ username, fullName, email })
  }
  return out
}

/**
 * Đọc trực tiếp một `File` Excel `.xlsx` và trả về danh sách sinh viên đã validate.
 *
 * @param file - File Excel người dùng tải lên.
 * @returns Mảng `StudentExcelRow`.
 */
export async function parseStudentExcelFile(file: File): Promise<StudentExcelRow[]> {
  const matrix = await readExcelMatrix(file)
  return parseStudentExcelMatrix(matrix)
}

/**
 * Chuẩn hóa chuỗi độ khó tiếng Anh hoặc tiếng Việt (có/không dấu, viết tắt) về 3 mã chuẩn của Server C11.
 *
 * @param raw - Giá trị thô trong ô "Độ khó".
 * @returns `'EASY'`, `'MEDIUM'`, `'HARD'`, hoặc `null` nếu không khớp giá trị hợp lệ nào.
 */
function normalizeDifficultyCell(raw: string | undefined): DifficultyLevel | null {
  const up = (raw ?? '').trim().toUpperCase()
  if (up === 'EASY' || up === 'DỄ' || up === 'DE') return 'EASY'
  if (up === 'MEDIUM' || up === 'TRUNG BÌNH' || up === 'TRUNG BINH' || up === 'TB') return 'MEDIUM'
  if (up === 'HARD' || up === 'KHÓ' || up === 'KHO') return 'HARD'
  return null
}

/**
 * Mô tả vị trí chỉ số cột của bảng câu hỏi sau khi phân tích hàng tiêu đề.
 */
interface QuestionColumnLayout {
  contentIdx: number
  optionCols: Array<{ letter: string; idx: number }>
  answerIdx: number
  difficultyIdx: number
  topicIdx: number
}

/**
 * Tự động dò ánh xạ các cột câu hỏi từ hàng tiêu đề Excel (hỗ trợ 2..8 cột phương án `A`–`H`).
 *
 * Cơ chế:
 * - Mặc định fallback về layout 8 cột chuẩn: `[Nội dung, A, B, C, D, Đáp án đúng, Độ khó, Chủ đề]`.
 * - Quét từng ô tiêu đề (chữ thường) bằng regex để nhận diện `Đáp án A..H` / `Phương án A..H` / `Option A..H`
 *   cùng các cột nội dung, đáp án đúng, độ khó, chủ đề (hỗ trợ cả có dấu, không dấu và tiếng Anh).
 * - Nếu tìm được >= 2 cột phương án thì dùng layout động (tự suy luận vị trí `answer/difficulty/topic` ngay sau cột phương án cuối cùng nếu không khớp tên).
 *
 * @param headerRow - Hàng tiêu đề (hàng 0 của ma trận).
 * @returns Đối tượng `QuestionColumnLayout` dùng để trích xuất dữ liệu từng dòng.
 */
function resolveQuestionColumnLayout(headerRow: string[] | undefined): QuestionColumnLayout {
  const defaultLayout: QuestionColumnLayout = {
    contentIdx: 0,
    optionCols: [
      { letter: 'A', idx: 1 },
      { letter: 'B', idx: 2 },
      { letter: 'C', idx: 3 },
      { letter: 'D', idx: 4 },
    ],
    answerIdx: 5,
    difficultyIdx: 6,
    topicIdx: 7,
  }
  if (!headerRow || headerRow.length === 0) return defaultLayout

  const detectedOptions: Array<{ letter: string; idx: number }> = []
  let answerIdx = -1
  let difficultyIdx = -1
  let topicIdx = -1
  let contentIdx = 0

  headerRow.forEach((raw, idx) => {
    const h = raw.trim().toLowerCase()
    // Khớp tiêu đề cột phương án A..H (tiếng Việt có dấu, không dấu hoặc tiếng Anh)
    const optMatch = /^(?:đáp án|dap an|phương án|phuong an|option)\s*([a-h])$/i.exec(h)
    if (optMatch) {
      detectedOptions.push({ letter: optMatch[1].toUpperCase(), idx })
      return
    }
    if (h.includes('nội dung') || h.includes('noi dung') || h === 'câu hỏi' || h === 'cau hoi') {
      contentIdx = idx
    } else if (h.includes('đáp án đúng') || h.includes('dap an dung') || h === 'answer') {
      answerIdx = idx
    } else if (h.includes('độ khó') || h.includes('do kho') || h === 'difficulty') {
      difficultyIdx = idx
    } else if (h.includes('chủ đề') || h.includes('chu de') || h === 'topic') {
      topicIdx = idx
    }
  })

  // Chỉ áp dụng layout động khi phát hiện được ít nhất 2 cột phương án
  if (detectedOptions.length >= 2) {
    const lastOptIdx = detectedOptions[detectedOptions.length - 1].idx
    return {
      contentIdx,
      // Giới hạn tối đa 8 phương án (A..H)
      optionCols: detectedOptions.slice(0, 8),
      answerIdx: answerIdx >= 0 ? answerIdx : lastOptIdx + 1,
      difficultyIdx: difficultyIdx >= 0 ? difficultyIdx : lastOptIdx + 2,
      topicIdx: topicIdx >= 0 ? topicIdx : lastOptIdx + 3,
    }
  }
  return defaultLayout
}

/**
 * Phân tích toàn bộ ma trận Excel câu hỏi và thu thập TẤT CẢ lỗi theo từng dòng thay vì dừng sớm ở lỗi đầu tiên.
 *
 * Quy tắc kiểm tra cho mỗi dòng dữ liệu (bắt đầu từ dòng 2):
 * 1. Nội dung câu hỏi không được để trống.
 * 2. Phải có ít nhất 2 phương án có nội dung.
 * 3. Cột "Đáp án đúng" tách theo dấu phẩy/chấm phẩy/khoảng trắng (ví dụ `"A"`, `"A,C"`, `"A B D"`):
 *    mọi chữ cái phải nằm trong `A..H` VÀ phải trỏ tới phương án có nội dung (không trỏ vào ô trống).
 * 4. Cột "Độ khó" phải chuẩn hóa được về `EASY` / `MEDIUM` / `HARD`.
 * 5. Cột "Chủ đề" không được để trống.
 *
 * Tự động suy loại câu hỏi:
 * - Nhiều hơn 1 chữ cái đáp án đúng -> `'MULTIPLE_CHOICE'`.
 * - Đúng 1 chữ cái đáp án đúng -> `'SINGLE_CHOICE'`.
 *
 * @param matrix - Ma trận chuỗi đọc từ file `.xlsx`.
 * @param bankId - ID ngân hàng câu hỏi đích để gắn vào từng đối tượng `CreateQuestionRequest`.
 * @returns `{ questions, errors }`: tách bạch câu hợp lệ và danh sách lỗi từng dòng.
 */
export function parseQuestionExcelMatrixDetailed(matrix: string[][], bankId: number): QuestionExcelParseResult {
  const questions: CreateQuestionRequest[] = []
  const errors: ExcelRowError[] = []

  // Không có dữ liệu sau dòng tiêu đề
  if (matrix.length <= 1) {
    return {
      questions: [],
      errors: [{ rowNumber: 1, message: 'File Excel chưa có dòng câu hỏi nào sau hàng tiêu đề.' }],
    }
  }

  const layout = resolveQuestionColumnLayout(matrix[0])
  const rows = matrix.slice(1)

  for (let r = 0; r < rows.length; r++) {
    // Đánh số dòng giống Excel thực tế (hàng 1 là tiêu đề, dữ liệu bắt đầu từ hàng 2)
    const rowNumber = r + 2
    const cols = rows[r]
    // Gom tất cả vấn đề của dòng hiện tại để giảng viên sửa một lượt thay vì sửa lắt nhắt từng lỗi
    const rowProblems: string[] = []

    const content = (cols[layout.contentIdx] ?? '').trim()
    if (!content) rowProblems.push('trống nội dung câu hỏi')

    // Chỉ giữ lại các phương án có nội dung, đồng thời lưu Map theo chữ cái để kiểm tra đáp án đúng O(1)
    const filledByLetter = new Map<string, string>()
    const filledList: Array<{ letter: string; content: string }> = []
    for (const col of layout.optionCols) {
      const text = (cols[col.idx] ?? '').trim()
      if (text) {
        filledByLetter.set(col.letter, text)
        filledList.push({ letter: col.letter, content: text })
      }
    }
    if (filledList.length < 2) {
      rowProblems.push('cần ít nhất 2 phương án trả lời')
    }

    // Kiểm tra và tách danh sách đáp án đúng (dùng Set để loại trùng nếu người dùng gõ "A, A")
    const answerCell = (cols[layout.answerIdx] ?? '').trim()
    const correctLetters = new Set<string>()
    if (!answerCell) {
      rowProblems.push('thiếu cột Đáp án đúng')
    } else {
      const tokens = answerCell.toUpperCase().split(/[,;\s]+/).filter(Boolean)
      const invalidTokens: string[] = []
      for (const tok of tokens) {
        // Vừa phải đúng định dạng A-H, vừa phải tương ứng với ô phương án KHÔNG bị để trống
        if (!/^[A-H]$/.test(tok) || !filledByLetter.has(tok)) {
          invalidTokens.push(tok)
        } else {
          correctLetters.add(tok)
        }
      }
      if (invalidTokens.length > 0) {
        rowProblems.push(`đáp án đúng không hợp lệ hoặc trỏ vào ô trống (${invalidTokens.join(', ')})`)
      } else if (correctLetters.size === 0) {
        rowProblems.push(`đáp án đúng không hợp lệ (${answerCell})`)
      }
    }

    const difficulty = normalizeDifficultyCell(cols[layout.difficultyIdx])
    if (!difficulty) {
      rowProblems.push('độ khó không hợp lệ (chỉ nhận EASY/MEDIUM/HARD hoặc Dễ/Trung bình/Khó)')
    }

    const topic = (cols[layout.topicIdx] ?? '').trim()
    if (!topic) rowProblems.push('trống cột Chủ đề')

    // Nếu dòng có ít nhất 1 lỗi thì ghi vào mảng errors và bỏ qua không đẩy vào questions
    if (rowProblems.length > 0) {
      errors.push({ rowNumber, message: `Dòng ${rowNumber}: ${rowProblems.join('; ')}.` })
      continue
    }

    // Đánh lại `position` liên tục 1..N cho các phương án có nội dung
    questions.push({
      bankId,
      content,
      topic,
      difficulty: difficulty!,
      questionType: correctLetters.size > 1 ? 'MULTIPLE_CHOICE' : 'SINGLE_CHOICE',
      options: filledList.map((opt, idx) => ({
        content: opt.content,
        position: idx + 1,
        isCorrect: correctLetters.has(opt.letter),
      })),
    })
  }

  return { questions, errors }
}

/**
 * Phiên bản nghiêm ngặt của `parseQuestionExcelMatrixDetailed`: ném lỗi ngay nếu file có bất kỳ dòng lỗi nào.
 *
 * @param matrix - Ma trận chuỗi từ `readExcelMatrix()`.
 * @param bankId - ID ngân hàng đích.
 * @returns Danh sách câu hỏi hợp lệ.
 * @throws {Error} Chứa thông điệp của lỗi đầu tiên.
 */
export function parseQuestionExcelMatrix(matrix: string[][], bankId: number): CreateQuestionRequest[] {
  const { questions, errors } = parseQuestionExcelMatrixDetailed(matrix, bankId)
  if (errors.length > 0) {
    throw new Error(errors[0].message)
  }
  return questions
}

/**
 * Đọc `File` `.xlsx` và trả về cả danh sách câu hỏi hợp lệ lẫn danh sách lỗi từng dòng để hiển thị trên UI preview.
 */
export async function parseQuestionExcelFileDetailed(file: File, bankId: number): Promise<QuestionExcelParseResult> {
  const matrix = await readExcelMatrix(file)
  return parseQuestionExcelMatrixDetailed(matrix, bankId)
}

/**
 * Đọc `File` `.xlsx` và trả về mảng câu hỏi; ném lỗi nếu có dòng không hợp lệ.
 */
export async function parseQuestionExcelFile(file: File, bankId: number): Promise<CreateQuestionRequest[]> {
  const matrix = await readExcelMatrix(file)
  return parseQuestionExcelMatrix(matrix, bankId)
}

/**
 * Chuyển danh sách `QuestionResponse` thành bảng header/rows/colWidths sẵn sàng xuất ra `.xlsx`.
 *
 * Điểm nổi bật:
 * - Tự co giãn số cột phương án từ tối thiểu 4 (`A..D`) đến tối đa 8 (`A..H`) dựa theo câu hỏi có nhiều phương án nhất.
 * - Sắp xếp lại phương án theo `position` tăng dần và ghép các đáp án đúng thành chuỗi ngăn cách dấu phẩy (ví dụ `"A,B,E"`).
 *
 * @param questions - Danh sách câu hỏi cần xuất.
 * @returns `{ headers, rows, colWidths }` tương thích ngược 100% với bộ parse khi import lại.
 */
export function buildQuestionExportTable(questions: QuestionResponse[]): {
  headers: string[]
  rows: string[][]
  colWidths: number[]
} {
  // Kẹp số cột phương án trong đoạn [4, 8] để file luôn có ít nhất A..D và không vượt quá A..H
  const maxOpts = Math.min(8, Math.max(4, ...questions.map((q) => q.options.length)))
  // Mã ASCII 65 là ký tự 'A' -> sinh mảng ['A', 'B', 'C', ...]
  const letters = Array.from({ length: maxOpts }, (_, i) => String.fromCodePoint(65 + i))
  const headers = [
    'Nội dung câu hỏi',
    ...letters.map((l) => `Đáp án ${l}`),
    'Đáp án đúng',
    'Độ khó',
    'Chủ đề',
  ]
  const rows = questions.map((q) => {
    // Sao chép mảng trước khi sort để không làm thay đổi (mutate) dữ liệu gốc trong cache React Query
    const sorted = [...q.options].sort((a, b) => a.position - b.position).slice(0, maxOpts)
    const optionCells = letters.map((_, idx) => sorted[idx]?.content ?? '')
    const correctLetters = sorted
      .map((opt, idx) => (opt.isCorrect ? letters[idx] : null))
      .filter((v): v is string => Boolean(v))
      .join(',')
    const diff = String(q.difficulty || 'EASY').toUpperCase()
    return [q.content, ...optionCells, correctLetters, diff, q.topic]
  })
  const colWidths = [44, ...letters.map(() => 24), 16, 14, 20]
  return { headers, rows, colWidths }
}

/**
 * Xuất danh sách câu hỏi ra file `.xlsx` và kích hoạt tải xuống trình duyệt/Electron.
 *
 * @param filename - Tên file tải về (tự động bổ sung `.xlsx` nếu thiếu).
 * @param questions - Danh sách câu hỏi cần xuất.
 */
export function exportQuestionsToExcel(filename: string, questions: QuestionResponse[]): Promise<void> {
  const { headers, rows, colWidths } = buildQuestionExportTable(questions)
  return downloadExcelFile(filename, headers, rows, { sheetName: 'CauHoi', colWidths })
}

/**
 * Định dạng hàng tiêu đề (in đậm, nền xám nhạt `#F1F5F9`) và chuẩn hóa kiểu ô dữ liệu cho thư viện `write-excel-file`.
 *
 * @param headers - Mảng tên cột.
 * @param dataRows - Ma trận dữ liệu thân bảng.
 * @returns Mảng `Row[]` kèm metadata kiểu (`String`, `Number`, `Boolean`).
 */
function toStyledRows(headers: string[], dataRows: Array<Array<Value | null | undefined>>): Row[] {
  const headerRow: Row = headers.map((text) => ({
    value: text,
    type: String,
    fontWeight: 'bold',
    backgroundColor: '#F1F5F9',
  }))
  const bodyRows: Row[] = dataRows.map((row) =>
    row.map((cell) => {
      if (cell === null || cell === undefined) return { value: '', type: String }
      // Kiểm tra `Number.isFinite` để không ghi `NaN`/`Infinity` vào ô kiểu số của Excel
      if (typeof cell === 'number' && Number.isFinite(cell)) return { value: cell, type: Number }
      if (typeof cell === 'boolean') return { value: cell, type: Boolean }
      return { value: String(cell), type: String }
    })
  )
  return [headerRow, ...bodyRows]
}

/**
 * Sinh file `.xlsx` dưới dạng `ArrayBuffer` trong bộ nhớ (rất hữu ích cho unit test round-trip không cần DOM).
 *
 * @param headers - Mảng tiêu đề cột.
 * @param dataRows - Dữ liệu các hàng.
 * @param options - Tên sheet (`sheetName`) và độ rộng cột (`colWidths`).
 * @returns Promise trả về `ArrayBuffer` của workbook `.xlsx`.
 */
export async function buildExcelBuffer(
  headers: string[],
  dataRows: Array<Array<Value | null | undefined>>,
  options?: { sheetName?: string; colWidths?: number[] }
): Promise<ArrayBuffer> {
  const sheetData = toStyledRows(headers, dataRows)
  return writeXlsxFile(sheetData, {
    sheet: options?.sheetName || 'Sheet1',
    columns: options?.colWidths?.map((width) => ({ width })),
  }).toArrayBuffer()
}

/**
 * Tạo file `.xlsx` dạng Blob và kích hoạt tải xuống phía client thông qua thẻ `<a>` tạm thời.
 *
 * Side-effect:
 * - Tạo Object URL, chèn/xóa phần tử `<a>` trong `document.body`, rồi gọi `URL.revokeObjectURL` để tránh rò rỉ bộ nhớ.
 *
 * @param filename - Tên file xuất ra (tự thêm `.xlsx` nếu chưa có).
 * @param headers - Danh sách tiêu đề cột.
 * @param dataRows - Các dòng dữ liệu.
 * @param options - Cấu hình tên sheet và độ rộng từng cột.
 */
export async function downloadExcelFile(
  filename: string,
  headers: string[],
  dataRows: Array<Array<Value | null | undefined>>,
  options?: { sheetName?: string; colWidths?: number[] }
): Promise<void> {
  const safeName = filename.toLowerCase().endsWith('.xlsx') ? filename : `${filename}.xlsx`
  const sheetData = toStyledRows(headers, dataRows)
  const blob = await writeXlsxFile(sheetData, {
    sheet: options?.sheetName || 'Sheet1',
    columns: options?.colWidths?.map((width) => ({ width })),
  }).toBlob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = safeName
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  // Giải phóng URL tạm ngay sau khi trình duyệt nhận lệnh tải
  URL.revokeObjectURL(url)
}

/**
 * Đặc tả nguồn duy nhất (Single Source of Truth) cho một tệp Excel mẫu (`.xlsx`) trong hệ thống.
 */
export interface ExcelTemplateSpec {
  filename: string
  sheetName: string
  headers: string[]
  rows: string[][]
  colWidths: number[]
}

/**
 * Khóa định danh 3 bộ tệp mẫu tương ứng 1-1 với 3 nút tải mẫu trên giao diện.
 */
export type ExcelTemplateKey = 'students' | 'roomAssign' | 'questions'

/**
 * Bộ định nghĩa dữ liệu mẫu chuẩn dùng chung cho cả nút tải trên UI và script sinh `templates/*.xlsx`.
 */
export const EXCEL_TEMPLATES: Record<ExcelTemplateKey, ExcelTemplateSpec> = {
  students: {
    filename: 'mau-nhap-sinh-vien.xlsx',
    sheetName: 'SinhVien',
    headers: ['MSSV / Tên đăng nhập', 'Họ và tên', 'Email'],
    rows: [
      ['20236001', 'Lê Văn Cường', 'cuong.lv236001@sis.hust.edu.vn'],
      ['20236002', 'Phạm Thị Dung', 'dung.pt236002@sis.hust.edu.vn'],
      ['20236003', 'Hoàng Minh Đức', 'duc.hm236003@sis.hust.edu.vn'],
      ['20236004', 'Vũ Ngọc Hà', 'ha.vn236004@sis.hust.edu.vn'],
      ['20236005', 'Đặng Quốc Khánh', 'khanh.dq236005@sis.hust.edu.vn'],
    ],
    colWidths: [24, 28, 34],
  },
  roomAssign: {
    filename: 'mau-phan-cong-sinh-vien.xlsx',
    sheetName: 'PhanCongSinhVien',
    headers: ['MSSV / Tên đăng nhập', 'Họ và tên', 'Email'],
    rows: [
      ['20235760', 'Nguyễn Văn A', 'a.nv235760@sis.hust.edu.vn'],
      ['20235761', 'Trần Thị B', 'b.tt235761@sis.hust.edu.vn'],
      ['20236006', 'Bùi Thị Lan', 'lan.bt236006@sis.hust.edu.vn'],
      ['20236007', 'Ngô Tiến Minh', 'minh.nt236007@sis.hust.edu.vn'],
      ['20236008', 'Đỗ Hải Nam', 'nam.dh236008@sis.hust.edu.vn'],
    ],
    colWidths: [24, 28, 34],
  },
  questions: {
    filename: 'mau-nhap-cau-hoi.xlsx',
    sheetName: 'CauHoi',
    headers: ['Nội dung câu hỏi', 'Đáp án A', 'Đáp án B', 'Đáp án C', 'Đáp án D', 'Đáp án đúng', 'Độ khó', 'Chủ đề'],
    rows: [
      ['Giao thức nào hoạt động ở tầng Giao vận (Transport) đảm bảo truyền dữ liệu tin cậy?', 'TCP', 'UDP', 'IP', 'ICMP', 'A', 'EASY', 'Tầng Giao vận'],
      ['Những giao thức nào sau đây thuộc tầng Ứng dụng (Application) trong mô hình TCP/IP?', 'HTTP', 'ARP', 'DNS', 'ICMP', 'A,C', 'MEDIUM', 'Tầng Ứng dụng'],
      ['Cơ chế nào giúp TCP kiểm soát tắc nghẽn mạng (Congestion Control)?', 'Slow Start & AIMD', 'CSMA/CD', 'Token Ring', 'ARP Broadcast', 'A', 'HARD', 'Tầng Giao vận'],
      ['Giao thức UDP có thiết lập kết nối bắt tay 3 bước trước khi gửi dữ liệu không?', 'Đúng', 'Sai', '', '', 'B', 'EASY', 'Tầng Giao vận'],
      ['Các đặc điểm nào đúng với giao thức TCP?', 'Hướng kết nối', 'Đảm bảo thứ tự gói tin', 'Không có kiểm soát luồng', 'Có cơ chế truyền lại gói tin mất', 'A,B,D', 'Trung bình', 'Tầng Giao vận'],
    ],
    colWidths: [44, 24, 24, 24, 24, 16, 14, 20],
  },
}

/**
 * Tải xuống tệp Excel mẫu theo đặc tả `ExcelTemplateSpec`.
 */
function downloadTemplateSpec(spec: ExcelTemplateSpec, filename?: string): Promise<void> {
  return downloadExcelFile(filename ?? spec.filename, spec.headers, spec.rows, {
    sheetName: spec.sheetName,
    colWidths: spec.colWidths,
  })
}

/**
 * Tải xuống file Excel mẫu dùng cho nghiệp vụ nhập danh sách sinh viên mới.
 *
 * @param filename - Tên file mẫu (mặc định `'mau-nhap-sinh-vien.xlsx'`).
 */
export function downloadStudentSampleExcel(filename = EXCEL_TEMPLATES.students.filename): Promise<void> {
  return downloadTemplateSpec(EXCEL_TEMPLATES.students, filename)
}

/**
 * Tải xuống file Excel mẫu dùng cho nghiệp vụ phân công sinh viên vào phòng thi
 * (trộn tài khoản đã có trong seed và tài khoản mới).
 *
 * @param filename - Tên file mẫu (mặc định `'mau-phan-cong-sinh-vien.xlsx'`).
 */
export function downloadRoomAssignSampleExcel(filename = EXCEL_TEMPLATES.roomAssign.filename): Promise<void> {
  return downloadTemplateSpec(EXCEL_TEMPLATES.roomAssign, filename)
}

/**
 * Tải xuống file Excel mẫu câu hỏi (gồm đầy đủ mẫu đơn lựa chọn, nhiều lựa chọn, câu Đúng/Sai 2 phương án
 * và độ khó tiếng Việt `'Trung bình'`).
 *
 * @param filename - Tên file mẫu (mặc định `'mau-nhap-cau-hoi.xlsx'`).
 */
export function downloadQuestionSampleExcel(filename = EXCEL_TEMPLATES.questions.filename): Promise<void> {
  return downloadTemplateSpec(EXCEL_TEMPLATES.questions, filename)
}
