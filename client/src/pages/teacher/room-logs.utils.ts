/**
 * @file room-logs.utils.ts
 * @description Các hàm thuần xử lý luồng log text thuần: đổi giờ UTC->UTC+7 một lần khi nhận batch,
 * nối log mới lên đầu (mới nhất trên cùng), lọc theo token `[ACTION]` + từ khóa và tải tệp `.txt`.
 */

/** Nhóm lọc sự kiện log trên giao diện giám sát. */
export type LogFilterGroup = 'all' | 'tab' | 'presence' | 'answer' | 'exam' | 'room'

/** Danh sách tùy chọn cho bộ lọc nhóm sự kiện trên tab Log. */
export const LOG_FILTER_OPTIONS: Array<{ value: LogFilterGroup; label: string }> = [
  { value: 'all', label: 'Tất cả sự kiện' },
  { value: 'tab', label: 'Rời cửa sổ thi (TAB_SWITCH)' },
  { value: 'presence', label: 'Kết nối (Online / Offline / Timeout)' },
  { value: 'answer', label: 'Chọn / đổi đáp án' },
  { value: 'exam', label: 'Bắt đầu / Nộp / Thu bài' },
  { value: 'room', label: 'Vào / rời phòng chờ' },
]

/** Múi giờ Việt Nam (UTC+7) tính theo mili-giây để quy đổi bằng số nguyên, tránh chi phí Intl cho hàng nghìn dòng. */
const VN_OFFSET_MS = 7 * 60 * 60 * 1000

/** Token mã sự kiện chính xác sau mốc thời gian (`] [ACTION]`) để tránh khớp nhầm tên sinh viên. */
const GROUP_ACTION_TOKENS: Record<Exclude<LogFilterGroup, 'all'>, readonly string[]> = {
  tab: ['] [TAB_SWITCH] '],
  presence: ['] [OFFLINE] ', '] [ONLINE] ', '] [HEARTBEAT_TIMEOUT] '],
  answer: ['] [ANSWER_CHANGE] '],
  exam: ['] [START_EXAM] ', '] [SUBMIT_EXAM] ', '] [FORCE_SUBMIT] ', '] [AUTO_ZERO] '],
  room: ['] [JOIN_ROOM] ', '] [LEAVE_ROOM] '],
}

/**
 * Quy đổi tiền tố thời gian ISO UTC `[2026-12-22T08:15:30Z]` sang giờ Việt Nam `[2026-12-22 15:15:30]`.
 * Trả nguyên dòng nếu chuỗi không đúng định dạng để tránh crash UI.
 */
export function formatLogLineToVnTime(line: string): string {
  if (!line.startsWith('[')) return line
  const closeIdx = line.indexOf(']')
  if (closeIdx <= 1) return line
  const iso = line.slice(1, closeIdx)
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return line
  const vnStamp = new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 19).replace('T', ' ')
  return `[${vnStamp}${line.slice(closeIdx)}`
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

/**
 * Tải nội dung log dạng tệp văn bản thuần `.txt` trực tiếp từ trình duyệt/Electron mà không cần thư viện ngoài.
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
