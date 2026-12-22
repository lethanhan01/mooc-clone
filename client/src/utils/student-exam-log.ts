/**
 * @file student-exam-log.ts
 * @description Tiện ích ghi/đọc/lọc nhật ký bài làm sinh viên tại client theo định dạng text thuần
 * đồng nhất với log giáo viên (`[YYYY-MM-DD HH:mm:ss] [ACTION] <username> | CLIENT | <detail>`).
 * Ưu tiên lưu tệp `.txt` cục bộ qua Electron IPC (`client/data/exam_logs/`), fallback sang `localStorage`.
 */
import type { AttemptQuestionResponse, SubmitAnswerRequest } from '@/types'

export type StudentExamLogAction =
  | 'SESSION_START'
  | 'SESSION_RESUME'
  | 'ANSWER_SUBMIT_OK'
  | 'ANSWER_SUBMIT_QUEUED'
  | 'ANSWER_SUBMIT_ERROR'
  | 'SYNC_ANSWER_OK'
  | 'SYNC_ANSWER_FAIL'
  | 'NETWORK_DISCONNECTED'
  | 'NETWORK_RECONNECTED'
  | 'EXAM_SUBMIT_OK'
  | 'EXAM_SUBMIT_QUEUED'
  | 'EXAM_SUBMIT_ERROR'

export type StudentLogFilterGroup = 'all' | 'answer' | 'error' | 'sync' | 'network' | 'submit'

export const STUDENT_LOG_FILTER_OPTIONS: Array<{ value: StudentLogFilterGroup; label: string }> = [
  { value: 'all', label: 'Tất cả sự kiện' },
  { value: 'answer', label: 'Submit câu hỏi' },
  { value: 'error', label: 'Lỗi / Offline' },
  { value: 'sync', label: 'Đồng bộ lại' },
  { value: 'network', label: 'Đường truyền (Mất / Có mạng)' },
  { value: 'submit', label: 'Phiên thi & Nộp bài' },
]

const GROUP_ACTION_TOKENS: Record<Exclude<StudentLogFilterGroup, 'all'>, readonly string[]> = {
  answer: ['] [ANSWER_SUBMIT_OK] ', '] [ANSWER_SUBMIT_QUEUED] ', '] [ANSWER_SUBMIT_ERROR] '],
  error: [
    '] [ANSWER_SUBMIT_QUEUED] ',
    '] [ANSWER_SUBMIT_ERROR] ',
    '] [SYNC_ANSWER_FAIL] ',
    '] [NETWORK_DISCONNECTED] ',
    '] [EXAM_SUBMIT_QUEUED] ',
    '] [EXAM_SUBMIT_ERROR] ',
  ],
  sync: ['] [SYNC_ANSWER_OK] ', '] [SYNC_ANSWER_FAIL] '],
  network: ['] [NETWORK_DISCONNECTED] ', '] [NETWORK_RECONNECTED] '],
  submit: [
    '] [EXAM_SUBMIT_OK] ',
    '] [EXAM_SUBMIT_QUEUED] ',
    '] [EXAM_SUBMIT_ERROR] ',
    '] [SESSION_START] ',
    '] [SESSION_RESUME] ',
  ],
}

const LOCAL_STORAGE_PREFIX = 'mooc_student_exam_log:'

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function flattenSingleLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Chuẩn hóa khóa tệp log an toàn (`<safeUsername>_attempt-<attemptId>_<startedAt>`) để chặn
 * path traversal và cô lập tuyệt đối các lượt thi trùng `attemptId` sau khi reset DB hoặc đổi server.
 */
export function buildStudentExamLogKey(
  username: string | null | undefined,
  attemptId: number | null | undefined,
  startedAt: string | null | undefined
): string | null {
  if (!username || !Number.isInteger(attemptId) || (attemptId ?? 0) <= 0 || !startedAt) return null
  const safeUser = username
    .trim()
    .replace(/\.\.+/g, '_')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 64)
  const safeStartedAt = startedAt
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '')
    .slice(0, 24)
  if (!safeUser || !safeStartedAt) return null
  return `${safeUser}_attempt-${attemptId}_${safeStartedAt}`
}

/**
 * Định dạng mốc thời gian cục bộ `YYYY-MM-DD HH:mm:ss` khớp kiểu hiển thị log giáo viên.
 */
export function formatLocalLogTimestamp(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
}

/**
 * Định dạng 1 dòng log text thuần: `[YYYY-MM-DD HH:mm:ss] [ACTION] <username> | CLIENT | <detail>`.
 */
export function formatStudentExamLogLine(params: {
  action: StudentExamLogAction
  username: string
  detail: string
  now?: Date
}): string {
  const actor = flattenSingleLine(params.username) || 'student'
  const detail = flattenSingleLine(params.detail) || '-'
  return `[${formatLocalLogTimestamp(params.now)}] [${params.action}] ${actor} | CLIENT | ${detail}`
}

/**
 * Chuyển đáp án sinh viên chọn thành chuỗi dễ đối chiếu (`A (id=101)` hoặc `A, C (ids=101,103)`).
 */
export function formatSelectedAnswerDetail(
  question: AttemptQuestionResponse | undefined,
  payload: SubmitAnswerRequest
): string {
  const optionLabel = (optionId: number): string | null => {
    if (!question?.options) return null
    const idx = question.options.findIndex((opt) => opt.id === optionId)
    return idx >= 0 ? String.fromCharCode(65 + idx) : null
  }

  if (Array.isArray(payload.selectedOptionIds)) {
    const ids = payload.selectedOptionIds
    if (ids.length === 0) return 'Chưa chọn'
    const labels = ids.map(optionLabel).filter((lbl): lbl is string => lbl !== null)
    return labels.length === ids.length ? `${labels.join(', ')} (ids=${ids.join(',')})` : `optionIds=${ids.join(',')}`
  }

  if (typeof payload.selectedOptionId === 'number') {
    const label = optionLabel(payload.selectedOptionId)
    return label ? `${label} (id=${payload.selectedOptionId})` : `optionId=${payload.selectedOptionId}`
  }

  return 'Chưa chọn'
}

/**
 * Nối 1 dòng log vào tệp `.txt` cục bộ (Electron IPC) hoặc `localStorage` (khi chạy ngoài Electron).
 */
export function appendStudentExamLog(params: {
  username?: string | null
  attemptId: number | null | undefined
  startedAt: string | null | undefined
  action: StudentExamLogAction
  detail: string
  now?: Date
}): boolean {
  const key = buildStudentExamLogKey(params.username, params.attemptId, params.startedAt)
  if (!key) return false
  const line = formatStudentExamLogLine({
    action: params.action,
    username: params.username ?? 'student',
    detail: params.detail,
    now: params.now,
  })

  if (typeof window !== 'undefined' && window.gatewayApi?.appendExamLog) {
    return window.gatewayApi.appendExamLog(key, line)
  }

  try {
    const storageKey = `${LOCAL_STORAGE_PREFIX}${key}`
    const prev = localStorage.getItem(storageKey) ?? ''
    localStorage.setItem(storageKey, `${prev}${line}\n`)
    return true
  } catch {
    return false
  }
}

function readRawStudentExamLog(
  username: string | null | undefined,
  attemptId: number | null | undefined,
  startedAt: string | null | undefined
): string {
  const key = buildStudentExamLogKey(username, attemptId, startedAt)
  if (!key) return ''
  if (typeof window !== 'undefined' && window.gatewayApi?.readExamLog) {
    return window.gatewayApi.readExamLog(key) ?? ''
  }
  try {
    return localStorage.getItem(`${LOCAL_STORAGE_PREFIX}${key}`) ?? ''
  } catch {
    return ''
  }
}

/**
 * Đọc toàn bộ dòng log của lượt thi và đảo ngược sang thứ tự **mới nhất trên cùng** (giống log Teacher).
 */
export function readStudentExamLogLines(
  username: string | null | undefined,
  attemptId: number | null | undefined,
  startedAt: string | null | undefined
): string[] {
  const raw = readRawStudentExamLog(username, attemptId, startedAt)
  if (!raw.trim()) return []
  const split = raw.split(/\r?\n/)
  const newestFirst: string[] = []
  for (let i = split.length - 1; i >= 0; i--) {
    const line = split[i]
    if (line.length > 0) newestFirst.push(line)
  }
  return newestFirst
}

/**
 * Kiểm tra lượt thi đã có dòng log nào trên máy hiện tại chưa (dùng phân biệt `SESSION_START` vs `SESSION_RESUME`).
 */
export function hasStudentExamLog(
  username: string | null | undefined,
  attemptId: number | null | undefined,
  startedAt: string | null | undefined
): boolean {
  return readRawStudentExamLog(username, attemptId, startedAt).trim().length > 0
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
