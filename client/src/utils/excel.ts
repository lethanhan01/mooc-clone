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

export function assertExcelFile(file: File): void {
  const lowerName = file.name.trim().toLowerCase()
  const lowerType = (file.type || '').toLowerCase()
  if (lowerName.endsWith('.csv') || lowerType.includes('csv')) {
    throw new Error('Không chấp nhận file CSV! Hệ thống chỉ nhận file Excel (.xlsx).')
  }
  if (!lowerName.endsWith('.xlsx')) {
    throw new Error('Chỉ hỗ trợ file Excel (.xlsx). Vui lòng tải file Excel mẫu để nhập đúng chuẩn.')
  }
}

export async function readExcelMatrix(input: File | ArrayBuffer | Uint8Array): Promise<string[][]> {
  if (typeof File !== 'undefined' && input instanceof File) {
    assertExcelFile(input)
  }
  try {
    const rawRows = await readSheet(input)
    return rawRows
      .map((row) =>
        row.map((cell) => (cell === null || cell === undefined ? '' : String(cell).trim()))
      )
      .filter((row) => row.some(Boolean))
  } catch (err) {
    if (err instanceof Error && err.message.includes('Excel (.xlsx)')) {
      throw err
    }
    throw new Error('File không phải định dạng Excel (.xlsx) hợp lệ hoặc không đọc được dữ liệu.')
  }
}

export function parseStudentExcelMatrix(matrix: string[][]): StudentExcelRow[] {
  const out: StudentExcelRow[] = []
  const rows = matrix.slice(1)
  for (let i = 0; i < rows.length; i++) {
    const [rawUser = '', rawName = '', rawEmail = ''] = rows[i]
    const username = rawUser.trim()
    const fullName = rawName.trim()
    const email = rawEmail.trim()
    if (!username || !fullName || !email || !email.includes('@')) {
      throw new Error(`Dòng ${i + 2} trong file Excel thiếu MSSV, họ tên hoặc email hợp lệ (chứa @).`)
    }
    out.push({ username, fullName, email })
  }
  return out
}

export async function parseStudentExcelFile(file: File): Promise<StudentExcelRow[]> {
  const matrix = await readExcelMatrix(file)
  return parseStudentExcelMatrix(matrix)
}

function normalizeDifficultyCell(raw: string | undefined): DifficultyLevel | null {
  const up = (raw ?? '').trim().toUpperCase()
  if (up === 'EASY' || up === 'DỄ' || up === 'DE') return 'EASY'
  if (up === 'MEDIUM' || up === 'TRUNG BÌNH' || up === 'TRUNG BINH' || up === 'TB') return 'MEDIUM'
  if (up === 'HARD' || up === 'KHÓ' || up === 'KHO') return 'HARD'
  return null
}

interface QuestionColumnLayout {
  contentIdx: number
  optionCols: Array<{ letter: string; idx: number }>
  answerIdx: number
  difficultyIdx: number
  topicIdx: number
}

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

  if (detectedOptions.length >= 2) {
    const lastOptIdx = detectedOptions[detectedOptions.length - 1].idx
    return {
      contentIdx,
      optionCols: detectedOptions.slice(0, 8),
      answerIdx: answerIdx >= 0 ? answerIdx : lastOptIdx + 1,
      difficultyIdx: difficultyIdx >= 0 ? difficultyIdx : lastOptIdx + 2,
      topicIdx: topicIdx >= 0 ? topicIdx : lastOptIdx + 3,
    }
  }
  return defaultLayout
}

export function parseQuestionExcelMatrixDetailed(matrix: string[][], bankId: number): QuestionExcelParseResult {
  const questions: CreateQuestionRequest[] = []
  const errors: ExcelRowError[] = []

  if (matrix.length <= 1) {
    return {
      questions: [],
      errors: [{ rowNumber: 1, message: 'File Excel chưa có dòng câu hỏi nào sau hàng tiêu đề.' }],
    }
  }

  const layout = resolveQuestionColumnLayout(matrix[0])
  const rows = matrix.slice(1)

  for (let r = 0; r < rows.length; r++) {
    const rowNumber = r + 2
    const cols = rows[r]
    const rowProblems: string[] = []

    const content = (cols[layout.contentIdx] ?? '').trim()
    if (!content) rowProblems.push('trống nội dung câu hỏi')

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

    const answerCell = (cols[layout.answerIdx] ?? '').trim()
    const correctLetters = new Set<string>()
    if (!answerCell) {
      rowProblems.push('thiếu cột Đáp án đúng')
    } else {
      const tokens = answerCell.toUpperCase().split(/[,;\s]+/).filter(Boolean)
      const invalidTokens: string[] = []
      for (const tok of tokens) {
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

    if (rowProblems.length > 0) {
      errors.push({ rowNumber, message: `Dòng ${rowNumber}: ${rowProblems.join('; ')}.` })
      continue
    }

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

export function parseQuestionExcelMatrix(matrix: string[][], bankId: number): CreateQuestionRequest[] {
  const { questions, errors } = parseQuestionExcelMatrixDetailed(matrix, bankId)
  if (errors.length > 0) {
    throw new Error(errors[0].message)
  }
  return questions
}

export async function parseQuestionExcelFileDetailed(file: File, bankId: number): Promise<QuestionExcelParseResult> {
  const matrix = await readExcelMatrix(file)
  return parseQuestionExcelMatrixDetailed(matrix, bankId)
}

export async function parseQuestionExcelFile(file: File, bankId: number): Promise<CreateQuestionRequest[]> {
  const matrix = await readExcelMatrix(file)
  return parseQuestionExcelMatrix(matrix, bankId)
}

export function buildQuestionExportTable(questions: QuestionResponse[]): {
  headers: string[]
  rows: string[][]
  colWidths: number[]
} {
  const maxOpts = Math.min(8, Math.max(4, ...questions.map((q) => q.options.length)))
  const letters = Array.from({ length: maxOpts }, (_, i) => String.fromCodePoint(65 + i))
  const headers = [
    'Nội dung câu hỏi',
    ...letters.map((l) => `Đáp án ${l}`),
    'Đáp án đúng',
    'Độ khó',
    'Chủ đề',
  ]
  const rows = questions.map((q) => {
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

export function exportQuestionsToExcel(filename: string, questions: QuestionResponse[]): Promise<void> {
  const { headers, rows, colWidths } = buildQuestionExportTable(questions)
  return downloadExcelFile(filename, headers, rows, { sheetName: 'CauHoi', colWidths })
}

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
      if (typeof cell === 'number' && Number.isFinite(cell)) return { value: cell, type: Number }
      if (typeof cell === 'boolean') return { value: cell, type: Boolean }
      return { value: String(cell), type: String }
    })
  )
  return [headerRow, ...bodyRows]
}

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
  URL.revokeObjectURL(url)
}

export function downloadStudentSampleExcel(filename = 'mau-nhap-sinh-vien.xlsx'): Promise<void> {
  return downloadExcelFile(
    filename,
    ['MSSV / Tên đăng nhập', 'Họ và tên', 'Email'],
    [['SV001', 'Nguyễn Văn A', 'sv001@example.com']],
    { sheetName: 'SinhVien', colWidths: [24, 28, 34] }
  )
}

export function downloadQuestionSampleExcel(filename = 'mau-nhap-cau-hoi.xlsx'): Promise<void> {
  return downloadExcelFile(
    filename,
    ['Nội dung câu hỏi', 'Đáp án A', 'Đáp án B', 'Đáp án C', 'Đáp án D', 'Đáp án đúng', 'Độ khó', 'Chủ đề'],
    [
      ['Giao thức nào hoạt động ở tầng Giao vận (Transport) đảm bảo truyền dữ liệu tin cậy?', 'TCP', 'UDP', 'IP', 'ICMP', 'A', 'EASY', 'Tầng Giao vận'],
      ['Những giao thức nào sau đây thuộc tầng Ứng dụng (Application) trong mô hình TCP/IP?', 'HTTP', 'ARP', 'DNS', 'ICMP', 'A,C', 'MEDIUM', 'Tầng Ứng dụng'],
      ['Cơ chế nào giúp TCP kiểm soát tắc nghẽn mạng (Congestion Control)?', 'Slow Start & AIMD', 'CSMA/CD', 'Token Ring', 'ARP Broadcast', 'A', 'HARD', 'Tầng Giao vận'],
      ['Giao thức UDP có thiết lập kết nối bắt tay 3 bước trước khi gửi dữ liệu không?', 'Đúng', 'Sai', '', '', 'B', 'EASY', 'Tầng Giao vận'],
      ['Các đặc điểm nào đúng với giao thức TCP?', 'Hướng kết nối', 'Đảm bảo thứ tự gói tin', 'Không có kiểm soát luồng', 'Có cơ chế truyền lại gói tin mất', 'A,B,D', 'Trung bình', 'Tầng Giao vận'],
    ],
    { sheetName: 'CauHoi', colWidths: [44, 24, 24, 24, 24, 16, 14, 20] }
  )
}
