/**
 * @file room-logs.utils.ts
 * @description Các hàm thuần xử lý luồng log phòng thi giáo viên: đổi giờ UTC->UTC+7 khi hiển thị,
 * nối log mới lên đầu (mới nhất trên cùng), lọc theo token `[ACTION]` + từ khóa, lưu đồng bộ xuống
 * `client/data/logs/teacher/room-<roomId>.txt` (không trùng dòng) và tải tệp `.txt`.
 */
import { downloadTextFile, formatLogLineToVnTime } from '@/utils/student-exam-log'

/** Nhóm lọc sự kiện log trên giao diện giám sát. */
export type LogFilterGroup = 'all' | 'teacher' | 'tab' | 'presence' | 'answer' | 'exam' | 'room'

/** Danh sách tùy chọn cho bộ lọc nhóm sự kiện trên tab Log. */
export const LOG_FILTER_OPTIONS: Array<{ value: LogFilterGroup; label: string }> = [
  { value: 'all', label: 'Tất cả sự kiện' },
  { value: 'teacher', label: 'Quản trị phòng thi (Giáo viên)' },
  { value: 'tab', label: 'Rời cửa sổ thi (TAB_SWITCH)' },
  { value: 'presence', label: 'Kết nối (Online / Offline / Timeout)' },
  { value: 'answer', label: 'Chọn / đổi đáp án' },
  { value: 'exam', label: 'Bắt đầu / Nộp / Thu bài' },
  { value: 'room', label: 'Vào / rời phòng chờ' },
]

/** Token mã sự kiện chính xác sau mốc thời gian (`] [ACTION]`) để tránh khớp nhầm tên sinh viên. */
const GROUP_ACTION_TOKENS: Record<Exclude<LogFilterGroup, 'all'>, readonly string[]> = {
  teacher: [
    '] [ROOM_CREATE] ',
    '] [ROOM_UPDATE] ',
    '] [ROOM_DELETE] ',
    '] [ROOM_ASSIGN] ',
    '] [ROOM_START] ',
    '] [ROOM_END] ',
  ],
  tab: ['] [TAB_SWITCH] '],
  presence: ['] [OFFLINE] ', '] [ONLINE] ', '] [HEARTBEAT_TIMEOUT] '],
  answer: ['] [ANSWER_CHANGE] '],
  exam: ['] [START_EXAM] ', '] [SUBMIT_EXAM] ', '] [FORCE_SUBMIT] ', '] [AUTO_ZERO] '],
  room: ['] [JOIN_ROOM] ', '] [LEAVE_ROOM] '],
}

const TEACHER_LOG_STORAGE_PREFIX = 'mooc_teacher_room_log:'

interface TeacherRoomSyncState {
  gen: number
  lastWrittenOffset: number
}

const teacherSyncState = new Map<number, TeacherRoomSyncState>()

function getOrInitSyncState(roomId: number): TeacherRoomSyncState {
  let state = teacherSyncState.get(roomId)
  if (!state) {
    state = { gen: 0, lastWrittenOffset: 0 }
    teacherSyncState.set(roomId, state)
  }
  return state
}

/** Reset bộ đếm đồng bộ log giáo viên (chỉ dùng trong unit test). */
export function resetTeacherRoomLogSyncState(): void {
  teacherSyncState.clear()
}

/**
 * Tạo khóa tệp log phòng thi cho giáo viên (`room-<roomId>` -> `client/data/logs/teacher/room-<roomId>.txt`).
 */
export function buildTeacherRoomLogKey(roomId: number | null | undefined): string | null {
  if (!Number.isInteger(roomId) || (roomId ?? 0) <= 0) return null
  return `room-${roomId}`
}

function writeTeacherLogStorage(key: string, rawUtcChunk: string, replaceFile: boolean): boolean {
  if (typeof window !== 'undefined') {
    if (replaceFile && window.gatewayApi?.writeRoleLog) {
      return window.gatewayApi.writeRoleLog('teacher', key, rawUtcChunk)
    }
    if (!replaceFile && window.gatewayApi?.appendRoleLog) {
      return window.gatewayApi.appendRoleLog('teacher', key, rawUtcChunk)
    }
  }

  try {
    const storageKey = `${TEACHER_LOG_STORAGE_PREFIX}${key}`
    const normalized = rawUtcChunk
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .join('\n')
    if (!normalized) return false
    if (replaceFile) {
      localStorage.setItem(storageKey, `${normalized}\n`)
    } else {
      const prev = localStorage.getItem(storageKey) ?? ''
      localStorage.setItem(storageKey, `${prev}${normalized}\n`)
    }
    return true
  } catch {
    return false
  }
}

/**
 * Bắt đầu 1 lượt đồng bộ toàn bộ snapshot từ Server cho `roomId` và trả mã thế hệ `gen`
 * để loại bỏ lượt đồng bộ cũ nếu có mutation/sync mới hơn chen vào.
 */
export function beginTeacherRoomSnapshot(roomId: number): number {
  const state = getOrInitSyncState(roomId)
  state.gen += 1
  return state.gen
}

/**
 * Ghi nguyên tử toàn bộ nội dung snapshot vào `client/data/logs/teacher/room-<roomId>.txt`
 * nếu `gen` vẫn là mới nhất, đồng thời cập nhật `lastWrittenOffset` để chặn append trùng.
 */
export function commitTeacherRoomSnapshot(
  roomId: number,
  gen: number,
  fullUtcText: string,
  finalOffset: number
): boolean {
  const key = buildTeacherRoomLogKey(roomId)
  if (!key || !fullUtcText.trim()) return false
  const state = teacherSyncState.get(roomId)
  if (!state || state.gen !== gen) return false
  const ok = writeTeacherLogStorage(key, fullUtcText, true)
  if (ok) {
    state.lastWrittenOffset = Math.max(0, finalOffset)
  }
  return ok
}

/**
 * Lưu khối log chuẩn ISO UTC nhận từ Server xuống tệp cục bộ `client/data/logs/teacher/room-<roomId>.txt`.
 * Khi `replaceFile === true` (lần kéo đầu từ offset 0) sẽ tăng `gen` hủy snapshot nền cũ và ghi đè sạch;
 * khi `replaceFile === false` sẽ bỏ qua nếu `newLastId <= lastWrittenOffset` để chống trùng dòng tuyệt đối.
 */
export function persistTeacherRoomLogChunk(
  roomId: number | null | undefined,
  rawUtcChunk: string,
  replaceFile: boolean,
  newLastId?: number
): boolean {
  const key = buildTeacherRoomLogKey(roomId)
  if (!key || !rawUtcChunk.trim() || !roomId) return false

  const state = getOrInitSyncState(roomId)
  if (replaceFile) {
    state.gen += 1
    const ok = writeTeacherLogStorage(key, rawUtcChunk, true)
    if (ok && typeof newLastId === 'number') {
      state.lastWrittenOffset = Math.max(0, newLastId)
    }
    return ok
  }

  if (typeof newLastId === 'number' && newLastId <= state.lastWrittenOffset) {
    return false
  }
  const ok = writeTeacherLogStorage(key, rawUtcChunk, false)
  if (ok && typeof newLastId === 'number') {
    state.lastWrittenOffset = Math.max(state.lastWrittenOffset, newLastId)
  }
  return ok
}

/**
 * Tách batch log tăng dần từ server, đổi giờ UTC+7, đảo ngược sang thứ tự mới nhất lên trên
 * rồi nối vào đầu mảng hiện có. Trả nguyên tham chiếu cũ nếu batch rỗng để tránh re-render thừa.
 */
export function prependNewLogChunk(existingNewestFirst: string[], rawChunkText: string): string[] {
  if (!rawChunkText.trim()) return existingNewestFirst
  const rawLines = rawChunkText.split('\n')
  const incomingNewestFirst: string[] = []
  for (let i = rawLines.length - 1; i >= 0; i--) {
    const line = rawLines[i]
    if (line.length > 0) {
      incomingNewestFirst.push(formatLogLineToVnTime(line))
    }
  }
  if (incomingNewestFirst.length === 0) return existingNewestFirst
  return existingNewestFirst.length === 0 ? incomingNewestFirst : [...incomingNewestFirst, ...existingNewestFirst]
}

/**
 * Kiểm tra một dòng log text thuần có thuộc nhóm sự kiện `group` hay không.
 */
export function matchLogLineGroup(line: string, group: LogFilterGroup): boolean {
  if (group === 'all') return true
  const tokens = GROUP_ACTION_TOKENS[group]
  for (let i = 0; i < tokens.length; i++) {
    if (line.includes(tokens[i])) return true
  }
  return false
}

/**
 * Lọc danh sách dòng log theo nhóm sự kiện và từ khóa tìm kiếm (không phân biệt hoa thường).
 */
export function filterLogLines(lines: string[], group: LogFilterGroup, query: string): string[] {
  const q = query.trim().toLowerCase()
  if (group === 'all' && !q) return lines
  return lines.filter((line) => {
    if (!matchLogLineGroup(line, group)) return false
    return !q || line.toLowerCase().includes(q)
  })
}

export { downloadTextFile, formatLogLineToVnTime }
