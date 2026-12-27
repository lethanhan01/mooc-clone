/**
 * @file room-logs.utils.ts
 * @description Các hàm thuần xử lý luồng log phòng thi giáo viên đọc trực tiếp từ máy chủ:
 * tách dòng thuộc đúng `roomId`, đổi giờ UTC->UTC+7 khi hiển thị (tương thích dòng cũ),
 * nối log mới lên đầu (mới nhất trên cùng), lọc theo token `[ACTION]` + từ khóa và tải tệp `.txt`.
 */
import { downloadTextFile, formatLogLineToVnTime, hasExactLogToken } from '@/utils/student-exam-log'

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
  { value: 'room', label: 'Vào / rời phòng' },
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

/**
 * Kiểm tra một dòng trong luồng `server.log` có thuộc phòng `roomId` hay không.
 * Khớp chính xác biên token `roomId=<id>` để tránh khớp nhầm `roomId=10` khi tìm `roomId=1`.
 */
export function matchLogLineRoom(line: string, roomId: number): boolean {
  if (!Number.isInteger(roomId) || roomId <= 0) return false
  return hasExactLogToken(line, `roomId=${roomId}`)
}

/**
 * Tách từ khối `server.log` thô chỉ các dòng thuộc phòng `roomId` (giữ nguyên thứ tự gốc).
 */
export function extractRoomLogChunk(rawServerChunk: string, roomId: number): string {
  if (!rawServerChunk.trim() || !Number.isInteger(roomId) || roomId <= 0) return ''
  const rawLines = rawServerChunk.split(/\r?\n/)
  const matched: string[] = []
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i]
    if (line.length > 0 && matchLogLineRoom(line, roomId)) {
      matched.push(line)
    }
  }
  return matched.join('\n')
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
