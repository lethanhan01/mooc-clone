/**
 * RFC-4180 CSV parser & UTF-8 BOM CSV exporter (Excel compatible with Vietnamese).
 */

export function parseCsvMatrix(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
      continue
    }

    if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(cell.trim())
      cell = ''
    } else if (ch === '\r') {
      // handled on \n or standalone \r
      if (clean[i + 1] !== '\n') {
        row.push(cell.trim())
        if (row.some((c) => c.length > 0)) rows.push(row)
        row = []
        cell = ''
      }
    } else if (ch === '\n') {
      row.push(cell.trim())
      if (row.some((c) => c.length > 0)) rows.push(row)
      row = []
      cell = ''
    } else {
      cell += ch
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim())
    if (row.some((c) => c.length > 0)) rows.push(row)
  }

  return rows
}

export interface ParsedStudentCsvRow {
  username: string
  fullName: string
  email: string
}

/** Parse CSV dạng username,fullName,email (bỏ dòng tiêu đề và dòng rỗng). */
export function parseStudentCsvRows(raw: string): ParsedStudentCsvRow[] {
  const matrix = parseCsvMatrix(raw)
  if (matrix.length <= 1) return []
  return matrix
    .slice(1)
    .map((cols) => ({
      username: cols[0] ?? '',
      fullName: cols[1] ?? '',
      email: cols[2] ?? '',
    }))
    .filter((row) => row.username || row.email)
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value)
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

export function buildUtf8BomCsv(
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>
): string {
  const headerLine = headers.map(escapeCsvCell).join(',')
  const bodyLines = rows.map((row) => row.map(escapeCsvCell).join(','))
  return '\uFEFF' + [headerLine, ...bodyLines].join('\r\n')
}

export function downloadCsvFile(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent.startsWith('\uFEFF') ? csvContent : `\uFEFF${csvContent}`], {
    type: 'text/csv;charset=utf-8;',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
