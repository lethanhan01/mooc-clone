import { readSheet } from 'read-excel-file/universal'
import writeXlsxFile, { type Row, type Value } from 'write-excel-file/universal'
import type { CreateQuestionRequest, DifficultyLevel, StudentExcelRow } from '@/types'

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
  return matrix
    .slice(1)
    .map(([username = '', fullName = '', email = '']) => ({
      username: username.trim(),
      fullName: fullName.trim(),
      email: email.trim(),
    }))
    .filter((r) => r.username || r.email)
}

export async function parseStudentExcelFile(file: File): Promise<StudentExcelRow[]> {
  const matrix = await readExcelMatrix(file)
  return parseStudentExcelMatrix(matrix)
}

function normalizeDifficultyCell(raw?: string): DifficultyLevel {
  const up = (raw ?? '').trim().toUpperCase()
  if (up === 'EASY' || up === 'DỄ' || up === 'DE') return 'EASY'
  if (up === 'HARD' || up === 'KHÓ' || up === 'KHO') return 'HARD'
  return 'MEDIUM'
}

export function parseQuestionExcelMatrix(matrix: string[][], bankId: number): CreateQuestionRequest[] {
  const out: CreateQuestionRequest[] = []
  for (const cols of matrix.slice(1)) {
    const content = cols[0]?.trim() ?? ''
    if (!content) continue
    const rawOpts = [cols[1] ?? '', cols[2] ?? '', cols[3] ?? '', cols[4] ?? ''].filter((s) => s.trim())
    const answerCell = (cols[5] ?? '').trim()
    const difficulty = normalizeDifficultyCell(cols[6])
    const topic = cols[7]?.trim() || 'Chung'

    if (rawOpts.length <= 1 && (answerCell || rawOpts.length === 1)) {
      const fillText = (rawOpts.length === 1 ? rawOpts[0] : answerCell).trim()
      if (!fillText) continue
      out.push({
        bankId,
        content,
        topic,
        difficulty,
        questionType: 'FILL',
        options: [{ content: fillText, position: 1, isCorrect: true }],
      })
      continue
    }

    if (rawOpts.length === 0) continue
    const correct = new Set(
      (answerCell || 'A')
        .toUpperCase()
        .split(/[,;\s]+/)
        .filter(Boolean)
        .map((l) => l.charCodeAt(0) - 65)
        .filter((i) => i >= 0 && i < rawOpts.length)
    )
    if (correct.size === 0) correct.add(0)
    out.push({
      bankId,
      content,
      topic,
      difficulty,
      questionType: correct.size > 1 ? 'MULTI' : 'SINGLE_CHOICE',
      options: rawOpts.map((c, idx) => ({ content: c.trim(), position: idx + 1, isCorrect: correct.has(idx) })),
    })
  }
  return out
}

export async function parseQuestionExcelFile(file: File, bankId: number): Promise<CreateQuestionRequest[]> {
  const matrix = await readExcelMatrix(file)
  return parseQuestionExcelMatrix(matrix, bankId)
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
      ['Nội dung câu hỏi 1 đáp án...', 'Phương án A', 'Phương án B', 'Phương án C', 'Phương án D', 'A', 'EASY', 'Chủ đề 1'],
      ['Nội dung câu hỏi nhiều đáp án...', 'Phương án A', 'Phương án B', 'Phương án C', 'Phương án D', 'A,B', 'MEDIUM', 'Chủ đề 2'],
    ],
    { sheetName: 'CauHoi', colWidths: [38, 22, 22, 22, 22, 16, 14, 20] }
  )
}
