import type { CreateQuestionRequest, DifficultyLevel, StudentCsvRow } from '@/types'

export function parseCsvMatrix(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') inQuotes = false
      else cell += ch
      continue
    }
    if (ch === '"') inQuotes = true
    else if (ch === ',') { row.push(cell.trim()); cell = '' }
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i++
      row.push(cell.trim())
      if (row.some(Boolean)) rows.push(row)
      row = []; cell = ''
    } else cell += ch
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim())
    if (row.some(Boolean)) rows.push(row)
  }
  return rows
}

export function parseStudentCsvRows(raw: string): StudentCsvRow[] {
  return parseCsvMatrix(raw).slice(1)
    .map(([username = '', fullName = '', email = '']) => ({ username, fullName, email }))
    .filter((r) => r.username || r.email)
}

export function parseQuestionCsvRows(raw: string, bankId: number): CreateQuestionRequest[] {
  const out: CreateQuestionRequest[] = []
  for (const cols of parseCsvMatrix(raw).slice(1)) {
    const content = cols[0]?.trim() ?? ''
    const rawOpts = [cols[1] ?? '', cols[2] ?? '', cols[3] ?? '', cols[4] ?? ''].filter((s) => s.trim())
    if (!content || rawOpts.length === 0) continue
    const correct = new Set((cols[5] ?? 'A').toUpperCase().split(/[,;\s]+/).filter(Boolean).map((l) => l.charCodeAt(0) - 65).filter((i) => i >= 0 && i < rawOpts.length))
    if (correct.size === 0) correct.add(0)
    const d = (cols[6] ?? 'MEDIUM').toUpperCase()
    const difficulty: DifficultyLevel = d === 'EASY' || d === 'HARD' ? d : 'MEDIUM'
    out.push({
      bankId, content, topic: cols[7]?.trim() || 'Chung', difficulty,
      questionType: correct.size > 1 ? 'MULTI' : 'SINGLE_CHOICE',
      options: rawOpts.map((c, idx) => ({ content: c.trim(), position: idx + 1, isCorrect: correct.has(idx) })),
    })
  }
  return out
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const s = value === null || value === undefined ? '' : String(value)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function buildUtf8BomCsv(headers: string[], rows: Array<Array<string | number | boolean | null | undefined>>): string {
  return '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.map(escapeCsvCell).join(','))].join('\r\n')
}

export function downloadCsvFile(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent.startsWith('\uFEFF') ? csvContent : `\uFEFF${csvContent}`], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
