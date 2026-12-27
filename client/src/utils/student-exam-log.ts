/**
 * @file student-exam-log.ts
 * @description Tiện ích ghi/đọc/lọc nhật ký cục bộ của sinh viên vào 1 tệp duy nhất
 * `client/data/logs/student/student.log` (fallback `localStorage['mooc_student_exam_log:student']`).
 * Định dạng đồng nhất chuẩn Server C11:
 * `[YYYY-MM-DDTHH:MM:SS.mmm+07:00] [LEVEL] [ACTION] <username> | CLIENT | <logfmt-metadata>`.
 */

export type StudentExamLogAction =
  | 'AUTH_LOGIN_OK'
  | 'AUTH_LOGIN_FAIL'
  | 'AUTH_LOGOUT'
  | 'JOIN_ROOM'
  | 'LEAVE_ROOM'
  | 'SESSION_START'
  | 'ANSWER_SUBMIT_OK'
  | 'ANSWER_SUBMIT_ERROR'
  | 'FLAG_TOGGLE'
  | 'TAB_SWITCH'
  | 'NETWORK_DISCONNECTED'
  | 'NETWORK_RECONNECTED'
  | 'EXAM_SUBMIT_OK'
  | 'EXAM_SUBMIT_ERROR'

export type StudentLogLevel = 'INFO' | 'WARN' | 'ERROR'

export type StudentLogFilterGroup = 'all' | 'answer' | 'error' | 'network' | 'submit'

export const STUDENT_LOG_FILE_KEY = 'student'
export const STUDENT_LOG_STORAGE_KEY = 'mooc_student_exam_log:student'

export const STUDENT_LOG_FILTER_OPTIONS: Array<{ value: StudentLogFilterGroup; label: string }> = [
  { value: 'all', label: 'Tất cả sự kiện' },
  { value: 'answer', label: 'Câu hỏi / Đáp án / Cờ' },
  { value: 'error', label: 'Lỗi / Cảnh báo / Rời tab' },
  { value: 'network', label: 'Đường truyền (Mất / Có mạng)' },
  { value: 'submit', label: 'Phiên thi & Nộp bài' },
]

const GROUP_ACTION_TOKENS: Record<Exclude<StudentLogFilterGroup, 'all'>, readonly string[]> = {
  answer: ['] [ANSWER_SUBMIT_OK] ', '] [ANSWER_SUBMIT_ERROR] ', '] [FLAG_TOGGLE] '],
  error: [
    '] [ANSWER_SUBMIT_ERROR] ',
    '] [NETWORK_DISCONNECTED] ',
    '] [EXAM_SUBMIT_ERROR] ',
    '] [TAB_SWITCH] ',
  ],
  network: ['] [NETWORK_DISCONNECTED] ', '] [NETWORK_RECONNECTED] '],
  submit: ['] [EXAM_SUBMIT_OK] ', '] [EXAM_SUBMIT_ERROR] ', '] [SESSION_START] '],
}

/** Múi giờ Việt Nam (UTC+7) tính theo mili-giây để quy đổi bằng số nguyên, tránh chi phí Intl. */
const VN_OFFSET_MS = 7 * 60 * 60 * 1000

function flattenSingleLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Bọc giá trị chuỗi trong ngoặc kép chuẩn logfmt, loại bỏ xuống dòng và escape `\` / `"`.
 */
export function quoteLogValue(value: string): string {
  const clean = flattenSingleLine(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  return `"${clean || '-'}"`
}

/**
 * Định dạng mốc thời gian ISO-8601 có mili-giây theo giờ Việt Nam (`+07:00`), đồng nhất với Server C11.
 */
export function formatVnLogTimestamp(date: Date = new Date()): string {
  return `${new Date(date.getTime() + VN_OFFSET_MS).toISOString().slice(0, 23)}+07:00`
}

/**
 * Quy đổi tiền tố thời gian ISO UTC cũ `[2026-12-22T08:15:30Z]` sang giờ Việt Nam `[2026-12-22 15:15:30]`.
 * Trả nguyên dòng nếu đã là giờ VN (`+07:00` hoặc `[YYYY-MM-DD HH:mm:ss]`) hay không đúng dạng ISO UTC `Z`.
 */
export function formatLogLineToVnTime(line: string): string {
  if (!line.startsWith('[')) return line
  const closeIdx = line.indexOf(']')
  if (closeIdx <= 1) return line
  const iso = line.slice(1, closeIdx)
  if (!iso.endsWith('Z')) return line
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return line
  const vnStamp = new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 19).replace('T', ' ')
  return `[${vnStamp}${line.slice(closeIdx)}`
}

export function inferStudentLogLevel(action: StudentExamLogAction): StudentLogLevel {
  if (action === 'ANSWER_SUBMIT_ERROR' || action === 'EXAM_SUBMIT_ERROR') return 'ERROR'
  if (action === 'AUTH_LOGIN_FAIL' || action === 'TAB_SWITCH' || action === 'NETWORK_DISCONNECTED') return 'WARN'
  return 'INFO'
}

/**
 * Kiểm tra khớp chính xác biên token `key=value` (tránh `attemptId=1` khớp nhầm `attemptId=10`).
 */
export function hasExactLogToken(line: string, token: string): boolean {
  let idx = line.indexOf(token)
  while (idx !== -1) {
    const beforeOk = idx === 0 || line[idx - 1] === ' ' || line[idx - 1] === '|'
    const afterIdx = idx + token.length
    const afterOk = afterIdx === line.length || line[afterIdx] === ' ' || line[afterIdx] === '\r'
    if (beforeOk && afterOk) return true
    idx = line.indexOf(token, idx + 1)
  }
  return false
}

/**
 * Định dạng 1 dòng log chuẩn đồng nhất Server:
 * `[YYYY-MM-DDTHH:MM:SS.mmm+07:00] [LEVEL] [ACTION] <username> | CLIENT | <metadata>`.
 */
export function formatStudentExamLogLine(params: {
  action: StudentExamLogAction
  username?: string | null
  roomId?: number | null
  attemptId?: number | null
  detail?: string
  now?: Date
}): string {
  const actor = flattenSingleLine(params.username ?? '') || 'student'
  const rawDetail = flattenSingleLine(params.detail ?? '')
  const parts: string[] = []
  if (typeof params.roomId === 'number' && Number.isInteger(params.roomId) && params.roomId > 0) {
    const token = `roomId=${params.roomId}`
    if (!hasExactLogToken(rawDetail, token)) parts.push(token)
  }
  if (typeof params.attemptId === 'number' && Number.isInteger(params.attemptId) && params.attemptId > 0) {
    const token = `attemptId=${params.attemptId}`
    if (!hasExactLogToken(rawDetail, token)) parts.push(token)
  }
  if (rawDetail && rawDetail !== '-') parts.push(rawDetail)
  const meta = parts.length > 0 ? parts.join(' ') : '-'
  const level = inferStudentLogLevel(params.action)
  return `[${formatVnLogTimestamp(params.now)}] [${level}] [${params.action}] ${actor} | CLIENT | ${meta}`
}

/**
 * Nối trực tiếp 1 dòng sự kiện vào tệp `client/data/logs/student/student.log` (hoặc `localStorage`).
 */
export function appendStudentExamLog(params: {
  username?: string | null
  roomId?: number | null
  attemptId?: number | null
  startedAt?: string | null
  action: StudentExamLogAction
  detail?: string
  now?: Date
}): boolean {
  const line = formatStudentExamLogLine(params)
  if (typeof window !== 'undefined' && window.gatewayApi?.appendRoleLog) {
    return window.gatewayApi.appendRoleLog('student', STUDENT_LOG_FILE_KEY, line)
  }
  try {
    const prev = localStorage.getItem(STUDENT_LOG_STORAGE_KEY) ?? ''
    localStorage.setItem(STUDENT_LOG_STORAGE_KEY, `${prev}${line}\n`)
    return true
  } catch {
    return false
  }
}

function readRawStudentLog(): string {
  if (typeof window !== 'undefined' && window.gatewayApi?.readRoleLog) {
    return window.gatewayApi.readRoleLog('student', STUDENT_LOG_FILE_KEY) ?? ''
  }
  try {
    return localStorage.getItem(STUDENT_LOG_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

/**
 * Đọc `student.log`, lọc các dòng thuộc đúng bộ 3 `(username + roomId + attemptId)`
 * và trả mảng theo thứ tự **mới nhất trên cùng**.
 */
export function readStudentExamLogLines(
  username: string | null | undefined,
  roomId: number | null | undefined,
  attemptId: number | null | undefined,
  _startedAt?: string | null
): string[] {
  if (!Number.isInteger(attemptId) || (attemptId ?? 0) <= 0) return []
  const raw = readRawStudentLog()
  if (!raw.trim()) return []

  const cleanUser = flattenSingleLine(username ?? '')
  const userMarker = cleanUser ? `] ${cleanUser} | CLIENT |` : null
  const roomToken = Number.isInteger(roomId) && (roomId ?? 0) > 0 ? `roomId=${roomId}` : null
  const attemptToken = `attemptId=${attemptId}`

  const split = raw.split(/\r?\n/)
  const newestFirst: string[] = []
  for (let i = split.length - 1; i >= 0; i--) {
    const line = split[i]
    if (line.length === 0) continue
    if (!hasExactLogToken(line, attemptToken)) continue
    if (roomToken && !hasExactLogToken(line, roomToken)) continue
    if (userMarker && !line.includes(userMarker)) continue
    newestFirst.push(formatLogLineToVnTime(line))
  }
  return newestFirst
}

/**
 * Lọc danh sách dòng log theo nhóm sự kiện (khớp chính xác token `] [ACTION] `) và từ khóa không phân biệt hoa thường.
 */
export function filterStudentLogLines(
  lines: string[],
  group: StudentLogFilterGroup,
  query: string
): string[] {
  const q = query.trim().toLowerCase()
  if (group === 'all' && !q) return lines
  const tokens = group === 'all' ? null : GROUP_ACTION_TOKENS[group]
  return lines.filter((line) => {
    if (tokens && !tokens.some((token) => line.includes(token))) return false
    return !q || line.toLowerCase().includes(q)
  })
}

/**
 * Tải nội dung log dạng tệp văn bản thuần `.txt` trực tiếp từ trình duyệt/Electron.
 */
export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}
