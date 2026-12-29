/**
 * @file room-monitor.utils.ts
 * @description Các hàm thuần hợp nhất dữ liệu giám sát trực tuyến (`monitorRows`) và bảng điểm (`results.rows`),
 * lọc/tìm kiếm thí sinh, chuẩn hóa nút thao tác phòng thi và dựng bảng xuất Excel `.xlsx`.
 */
import { formatDateTime } from '@/utils/date'
import type { Tone } from '@/utils/tone-styles'
import type { RoomMonitorRow, RoomResultRow, RoomStatus } from '@/types'

/** Khóa bộ lọc trạng thái thí sinh trên bảng giám sát & kết quả hợp nhất. */
export type MonitorFilterKey = 'all' | 'submitted' | 'abandoned' | 'in_progress' | 'not_started'

/** Dòng dữ liệu hợp nhất từ bảng giám sát realtime và bảng kết quả phòng thi. */
export interface UnifiedMonitorRow {
  userId: number
  username: string
  displayName: string
  email: string
  attemptId: number | null
  status: string
  connectionStatus?: string
  lastSeenAt?: string | null
  answeredCount: number
  totalQuestions: number
  correctCount: number
  wrongCount: number
  score10: number
  correctPercent: number
  submittedAt: string | null
  hasResultDetail: boolean
}

/** Cấu hình nút điều hướng duy nhất của phòng thi theo trạng thái vòng đời. */
export interface RoomMonitorAction {
  label: 'Giám sát' | 'Xem kết quả'
  variant: 'primary' | 'outline'
}

export const MONITOR_FILTERS: Array<{ id: MonitorFilterKey; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'submitted', label: 'Đã nộp bài' },
  { id: 'abandoned', label: 'Vắng thi / Vào muộn' },
  { id: 'in_progress', label: 'Đang làm bài' },
  { id: 'not_started', label: 'Chưa vào thi' },
]

export const MONITOR_STATUS_LABEL: Record<string, string> = {
  SUBMITTED: 'Đã nộp',
  AUTO_SUBMITTED: 'Tự động thu bài',
  ABANDONED: 'Vắng thi / Vào muộn',
  IN_PROGRESS: 'Đang làm bài',
  NOT_STARTED: 'Chưa vào thi',
  WAITING: 'Trong phòng chờ',
}

export const MONITOR_STATUS_TONE: Record<string, Tone> = {
  SUBMITTED: 'accent',
  AUTO_SUBMITTED: 'accent',
  ABANDONED: 'danger',
  IN_PROGRESS: 'info',
  NOT_STARTED: 'neutral',
  WAITING: 'neutral',
}

export const ROOM_RESULTS_EXCEL_HEADERS = [
  'STT',
  'MSSV / Tài khoản',
  'Họ và tên',
  'Email',
  'Trạng thái',
  'Số câu đúng',
  'Số câu sai',
  'Tổng số câu',
  'Điểm (thang 10)',
  'Tỉ lệ (%)',
  'Thời điểm nộp',
]

export const ROOM_RESULTS_EXCEL_COL_WIDTHS = [6, 18, 24, 28, 18, 14, 12, 14, 16, 12, 22]

/**
 * Xác định nhãn và biến thể nút giám sát/xem kết quả theo trạng thái phòng thi.
 * Trả `null` khi phòng chưa mở (`WAITING`) hoặc đã hủy (`CANCELLED`).
 */
export function getRoomMonitorAction(status?: RoomStatus | string | null): RoomMonitorAction | null {
  const normalized = status?.toUpperCase()
  if (normalized === 'RUNNING' || normalized === 'IN_PROGRESS') {
    return { label: 'Giám sát', variant: 'primary' }
  }
  if (normalized === 'ENDED' || normalized === 'FINISHED') {
    return { label: 'Xem kết quả', variant: 'outline' }
  }
  return null
}

/**
 * Hợp nhất mảng `monitorRows` (chi tiết phòng) và `resultRows` (bảng điểm) theo `userId`.
 * Fallback sang `participantUsernames` khi phòng chưa có dòng dữ liệu từ cả hai nguồn.
 */
export function mergeRoomMonitorRows(
  monitorRows?: RoomMonitorRow[],
  resultRows?: RoomResultRow[],
  participantUsernames?: string[],
  fallbackTotalQuestions = 0
): UnifiedMonitorRow[] {
  const mList = monitorRows ?? []
  const rList = resultRows ?? []

  if (mList.length === 0 && rList.length === 0) {
    return (participantUsernames ?? []).map((username, idx) => ({
      userId: idx + 1,
      username,
      displayName: username,
      email: '',
      attemptId: null,
      status: 'WAITING',
      connectionStatus: 'ONLINE',
      lastSeenAt: null,
      answeredCount: 0,
      totalQuestions: fallbackTotalQuestions,
      correctCount: 0,
      wrongCount: 0,
      score10: 0,
      correctPercent: 0,
      submittedAt: null,
      hasResultDetail: false,
    }))
  }

  const resultsByUser = new Map<number, RoomResultRow>(rList.map((r) => [r.userId, r]))
  const seenUserIds = new Set<number>()
  const merged: UnifiedMonitorRow[] = []

  for (const m of mList) {
    const r = resultsByUser.get(m.userId)
    seenUserIds.add(m.userId)
    const totalQuestions = r?.totalQuestions || m.totalQuestions || fallbackTotalQuestions
    merged.push({
      userId: m.userId,
      username: r?.username || m.username,
      displayName: r?.displayName || m.displayName || m.username,
      email: r?.email ?? '',
      attemptId: r?.attemptId ?? null,
      status: r?.status || m.attemptStatus || 'NOT_STARTED',
      connectionStatus: m.connectionStatus,
      lastSeenAt: m.lastSeenAt ?? null,
      answeredCount: r?.answeredCount ?? m.answeredCount,
      totalQuestions,
      correctCount: r?.correctCount ?? 0,
      wrongCount: r?.wrongCount ?? 0,
      score10: r?.score10 ?? m.score10,
      correctPercent: r?.correctPercent ?? 0,
      submittedAt: r?.submittedAt ?? null,
      hasResultDetail: Boolean(r),
    })
  }

  for (const r of rList) {
    if (seenUserIds.has(r.userId)) continue
    merged.push({
      userId: r.userId,
      username: r.username,
      displayName: r.displayName || r.username,
      email: r.email ?? '',
      attemptId: r.attemptId ?? null,
      status: r.status || 'NOT_STARTED',
      connectionStatus: '',
      lastSeenAt: null,
      answeredCount: r.answeredCount,
      totalQuestions: r.totalQuestions || fallbackTotalQuestions,
      correctCount: r.correctCount,
      wrongCount: r.wrongCount,
      score10: r.score10,
      correctPercent: r.correctPercent,
      submittedAt: r.submittedAt ?? null,
      hasResultDetail: true,
    })
  }

  return merged
}

/**
 * Lọc danh sách thí sinh theo nhóm trạng thái và từ khóa tìm kiếm (tài khoản, họ tên, email).
 */
export function filterRoomMonitorRows(
  rows: UnifiedMonitorRow[],
  statusFilter: MonitorFilterKey,
  query: string
): UnifiedMonitorRow[] {
  const normalizedQuery = query.trim().toLowerCase()
  return rows.filter((r) => {
    const isSubmitted = r.status === 'SUBMITTED' || r.status === 'AUTO_SUBMITTED'
    if (statusFilter === 'submitted' && !isSubmitted) return false
    if (statusFilter === 'abandoned' && r.status !== 'ABANDONED') return false
    if (statusFilter === 'in_progress' && r.status !== 'IN_PROGRESS') return false
    if (statusFilter === 'not_started' && r.status !== 'NOT_STARTED' && r.status !== 'WAITING') return false
    if (!normalizedQuery) return true
    return (
      r.username.toLowerCase().includes(normalizedQuery) ||
      r.displayName.toLowerCase().includes(normalizedQuery) ||
      r.email.toLowerCase().includes(normalizedQuery)
    )
  })
}

/** Một cột trên biểu đồ phổ số câu đúng (hỗ trợ cả cột 1 giá trị lẫn cột gộp khoảng). */
export interface ScoreBucket {
  label: string
  min: number
  max: number
  count: number
}

/** Số cột tối đa trên biểu đồ phổ điểm. */
export const MAX_SCORE_BUCKETS = 15

/** Kiểm tra bài làm đã được chốt điểm (`SUBMITTED`, `AUTO_SUBMITTED`, `ABANDONED`). */
export function isGradedMonitorRow(row: UnifiedMonitorRow): boolean {
  return row.status === 'SUBMITTED' || row.status === 'AUTO_SUBMITTED' || row.status === 'ABANDONED'
}

/**
 * Gom các bài đã chấm theo **số câu đúng** từ `0` đến `maxQ`.
 * Nếu `maxQ + 1 > 15` sẽ tự động chia đều liên tiếp thành đúng **15 cột** (không hở, không chồng).
 */
export function buildCorrectCountBuckets(rows: UnifiedMonitorRow[], totalQuestions = 0): ScoreBucket[] {
  const graded = rows.filter(isGradedMonitorRow)
  const maxQ = Math.max(0, totalQuestions, ...graded.map((r) => r.correctCount))
  const totalValues = maxQ + 1
  const bucketCount = Math.min(MAX_SCORE_BUCKETS, totalValues)

  const buckets: ScoreBucket[] = Array.from({ length: bucketCount }, (_, i) => {
    const min = Math.floor((i * totalValues) / bucketCount)
    const max = Math.floor(((i + 1) * totalValues) / bucketCount) - 1
    return {
      label: min === max ? String(min) : `${min}–${max}`,
      min,
      max,
      count: 0,
    }
  })

  for (const r of graded) {
    const correct = Number.isFinite(r.correctCount)
      ? Math.max(0, Math.min(maxQ, Math.floor(r.correctCount)))
      : 0
    const idx = buckets.findIndex((b) => correct >= b.min && correct <= b.max)
    if (idx >= 0) buckets[idx].count += 1
  }
  return buckets
}

/**
 * Chuyển danh sách dòng hợp nhất thành ma trận 11 cột cho tệp Excel `.xlsx` (giữ kiểu số ở cột điểm và tỉ lệ).
 */
export function buildRoomResultsExcelRows(rows: UnifiedMonitorRow[]): Array<Array<string | number>> {
  return rows.map((r, i) => [
    i + 1,
    r.username,
    r.displayName,
    r.email,
    MONITOR_STATUS_LABEL[r.status] ?? r.status,
    r.correctCount,
    r.wrongCount,
    r.totalQuestions,
    Number(r.score10.toFixed(2)),
    Number(r.correctPercent.toFixed(1)),
    r.submittedAt ? formatDateTime(r.submittedAt) : '',
  ])
}
