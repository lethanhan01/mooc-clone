/**
 * @file student-exam-log.ts
 * @description Tiện ích ghi/đọc/lọc nhật ký bài làm sinh viên tại client theo giờ Việt Nam (`UTC+7`)
 * (`[YYYY-MM-DD HH:mm:ss] [ACTION] <username> | CLIENT | <detail>`), đồng nhất với Server C11 và UI.
 * Lưu cục bộ tại `client/data/logs/student/` qua Electron IPC, fallback `localStorage`.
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

/** Múi giờ Việt Nam (UTC+7) tính theo mili-giây để quy đổi bằng số nguyên, tránh chi phí Intl. */
const VN_OFFSET_MS = 7 * 60 * 60 * 1000

function flattenSingleLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Chuẩn hóa khóa tệp log an toàn (`<safeUsername>_room-<roomId>_attempt-<attemptId>_<startedAt>`)
 * lưu tại `client/data/logs/student/` để mỗi lượt làm bài (kể cả luyện tập lặp lại) là 1 file riêng.
 */
export function buildStudentExamLogKey(
  username: string | null | undefined,
  roomId: number | null | undefined,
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
  const safeRoomId = Number.isInteger(roomId) && (roomId ?? 0) > 0 ? Number(roomId) : 0
  const safeStartedAt = startedAt
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '')
    .slice(0, 24)
  if (!safeUser || !safeStartedAt) return null
  return `${safeUser}_room-${safeRoomId}_attempt-${attemptId}_${safeStartedAt}`
}

/**
 * Định dạng mốc thời gian theo giờ Việt Nam (`UTC+7`, `YYYY-MM-DD HH:mm:ss`) đồng nhất với Server C11.
 */
export function formatVnLogTimestamp(date: Date = new Date()): string {
  return new Date(date.getTime() + VN_OFFSET_MS).toISOString().slice(0, 19).replace('T', ' ')
}

/**
 * Quy đổi tiền tố thời gian ISO UTC cũ `[2026-12-22T08:15:30Z]` sang giờ Việt Nam `[2026-12-22 15:15:30]`.
 * Trả nguyên dòng nếu đã là giờ VN `[YYYY-MM-DD HH:mm:ss]` hoặc không đúng định dạng ISO UTC.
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

/**
 * Định dạng 1 dòng log text thuần theo giờ Việt Nam (`UTC+7`):
 * `[YYYY-MM-DD HH:mm:ss] [ACTION] <username> | CLIENT | <detail>`.
 */
export function formatStudentExamLogLine(params: {
  action: StudentExamLogAction
  username: string
  detail: string
  now?: Date
}): string {
  const actor = flattenSingleLine(params.username) || 'student'
  const detail = flattenSingleLine(params.detail) || '-'
  return `[${formatVnLogTimestamp(params.now)}] [${params.action}] ${actor} | CLIENT | ${detail}`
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
 * Nối 1 dòng log vào tệp `.txt` cục bộ (`client/data/logs/student/`) hoặc `localStorage`.
 */
export function appendStudentExamLog(params: {
  username?: string | null
  roomId?: number | null
  attemptId: number | null | undefined
  startedAt: string | null | undefined
  action: StudentExamLogAction
  detail: string
  now?: Date
}): boolean {
  const key = buildStudentExamLogKey(params.username, params.roomId, params.attemptId, params.startedAt)
  if (!key) return false
  const line = formatStudentExamLogLine({
    action: params.action,
    username: params.username ?? 'student',
    detail: params.detail,
    now: params.now,
  })

  if (typeof window !== 'undefined' && window.gatewayApi?.appendRoleLog) {
    return window.gatewayApi.appendRoleLog('student', key, line)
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
  roomId: number | null | undefined,
  attemptId: number | null | undefined,
  startedAt: string | null | undefined
): string {
  const key = buildStudentExamLogKey(username, roomId, attemptId, startedAt)
  if (!key) return ''
  if (typeof window !== 'undefined' && window.gatewayApi?.readRoleLog) {
    return window.gatewayApi.readRoleLog('student', key) ?? ''
  }
  try {
    return localStorage.getItem(`${LOCAL_STORAGE_PREFIX}${key}`) ?? ''
  } catch {
    return ''
  }
}

/**
 * Đọc toàn bộ dòng log của lượt thi, đổi giờ UTC -> UTC+7 và đảo ngược sang thứ tự **mới nhất trên cùng**.
 */
export function readStudentExamLogLines(
  username: string | null | undefined,
  roomId: number | null | undefined,
  attemptId: number | null | undefined,
  startedAt: string | null | undefined
): string[] {
  const raw = readRawStudentExamLog(username, roomId, attemptId, startedAt)
  if (!raw.trim()) return []
  const split = raw.split(/\r?\n/)
  const newestFirst: string[] = []
  for (let i = split.length - 1; i >= 0; i--) {
    const line = split[i]
    if (line.length > 0) newestFirst.push(formatLogLineToVnTime(line))
  }
  return newestFirst
}

/**
 * Kiểm tra lượt thi đã có dòng log nào trên máy hiện tại chưa (dùng phân biệt `SESSION_START` vs `SESSION_RESUME`).
 */
export function hasStudentExamLog(
  username: string | null | undefined,
  roomId: number | null | undefined,
  attemptId: number | null | undefined,
  startedAt: string | null | undefined
): boolean {
  return readRawStudentExamLog(username, roomId, attemptId, startedAt).trim().length > 0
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
