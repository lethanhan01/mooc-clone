/**
 * @file TeacherRoomMonitorPage.tsx
 * @route `/teacher/rooms/:roomId/monitor`
 *
 * Vai trò nghiệp vụ:
 * - Màn hình hợp nhất Giám sát trực tuyến & Xem kết quả phòng thi dành cho giáo viên:
 *   - Khi phòng chưa kết thúc: hiển thị tiêu đề Giám sát, 3 KPI live (thí sinh, tổng câu hỏi, thời gian còn lại theo `serverNow`).
 *   - Khi phòng đã kết thúc (`ENDED`): chuyển tiêu đề Kết quả phòng thi, hiển thị 4 KPI tổng kết (đã nộp, điểm TB, cao nhất, tỉ lệ đạt).
 *   - Giữ 1 bảng 9 cột cố định (kết nối, trạng thái, tiến độ/đúng-sai, rời tab, điểm, thời điểm nộp, xem bài làm),
 *     kèm lọc/tìm kiếm và xuất Excel `.xlsx` (`ket-qua-phong-<id>.xlsx`).
 * - Đồng bộ realtime qua polling thích ứng (`useRoomDetailQuery` + `useRoomResultsQuery`) kết hợp TCP PUSH `MONITOR_EVENTS`.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  RefreshCw,
  Trophy,
  Users,
} from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { StatCard } from '@/components/ui/StatCard'
import { Heading, Text } from '@/components/ui/Typography'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { gatewayClient, useRoomDetailQuery, useRoomResultsQuery } from '@/api'
import { downloadExcelFile } from '@/utils/excel'
import { formatDateTime } from '@/utils/date'
import { formatRoomDuration, roomStatusLabel, roomStatusTone } from '@/utils/room-status'
import { toast } from '@/utils/toast'
import { ScoreDistributionChart } from './ScoreDistributionChart'
import { TeacherRoomLogsPanel } from './TeacherRoomLogsPanel'
import { TeacherRoomMonitorTable } from './TeacherRoomMonitorTable'
import {
  buildRoomResultsExcelRows,
  filterRoomMonitorRows,
  isGradedMonitorRow,
  mergeRoomMonitorRows,
  ROOM_RESULTS_EXCEL_COL_WIDTHS,
  ROOM_RESULTS_EXCEL_HEADERS,
  type MonitorFilterKey,
} from './room-monitor.utils'

/** Sự kiện vòng đời phòng ít tần suất -> refetch ngay để đổi trạng thái phòng tức thì. */
const IMMEDIATE_MONITOR_EVENTS = new Set([
  'EXAM_STARTED',
  'EXAM_ENDED',
])

/** Sự kiện giám sát tức thì còn lại từ server -> gom debounce 600ms để tránh bão query SQL. */
const DEBOUNCED_MONITOR_EVENTS = new Set([
  'STUDENT_SUBMITTED',
  'TAB_SWITCH',
])

const MONITOR_REFETCH_DEBOUNCE_MS = 600
const MONITOR_POLLING_INTERVAL_MS = 5000

export default function TeacherRoomMonitorPage() {
  const { roomId = '' } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab: 'students' | 'logs' = searchParams.get('tab') === 'logs' ? 'logs' : 'students'
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<MonitorFilterKey>('all')
  const [logRefreshSignal, setLogRefreshSignal] = useState(0)

  const { data: room, isLoading: isRoomLoading, isError: isRoomError, refetch: refetchRoom } = useRoomDetailQuery(roomId, {
    polling: MONITOR_POLLING_INTERVAL_MS,
  })
  const isPracticeRoom = String(room?.mode || '').toUpperCase() === 'PRACTICE'
  const {
    data: resultsData,
    isLoading: isResultsLoading,
    isError: isResultsError,
    refetch: refetchResults,
  } = useRoomResultsQuery(isPracticeRoom ? '' : roomId, {
    pollingStatus: room?.status,
    pollingMs: MONITOR_POLLING_INTERVAL_MS,
  })
  const isEnded = Boolean(room && (room.status?.toUpperCase() === 'ENDED' || room.status === 'finished'))
  const prevEndedRef = useRef<boolean | null>(null)

  // Chốt một lần refetch bảng điểm cuối khi phòng chuyển sang ENDED qua polling (tránh sót nếu mất gói PUSH EXAM_ENDED).
  useEffect(() => {
    if (!room) return
    if (prevEndedRef.current === false && isEnded) {
      void refetchResults()
    }
    prevEndedRef.current = isEnded
  }, [room, isEnded, refetchResults])

  useEffect(() => {
    const targetId = room?.id ?? Number(roomId)
    if (!Number.isInteger(targetId) || targetId <= 0) return

    let debounceTimer: number | null = null
    const flushRefetch = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer)
        debounceTimer = null
      }
      void refetchRoom()
      void refetchResults()
    }

    const unsub = gatewayClient.onBroadcast((raw) => {
      if (!raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string; roomId?: number; displayName?: string; username?: string }
      if (!ev.eventType) return

      if (ev.eventType === 'SERVER_RECONNECTED') {
        flushRefetch()
        return
      }
      if (ev.roomId !== undefined && Number(ev.roomId) !== targetId) return

      if (IMMEDIATE_MONITOR_EVENTS.has(ev.eventType)) {
        flushRefetch()
        return
      }
      if (!DEBOUNCED_MONITOR_EVENTS.has(ev.eventType)) return

      if (ev.eventType === 'TAB_SWITCH') {
        toast.warning(`Cảnh báo chuyển tab: ${ev.displayName || ev.username || 'Thí sinh'}`)
      }
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer)
      }
      debounceTimer = window.setTimeout(flushRefetch, MONITOR_REFETCH_DEBOUNCE_MS)
    })

    return () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer)
      }
      unsub()
    }
  }, [room?.id, roomId, refetchRoom, refetchResults])

  const totalQ = room ? room.easyCount + room.mediumCount + room.hardCount : 0
  const mergedRows = useMemo(
    () => mergeRoomMonitorRows(room?.monitorRows, resultsData?.rows, room?.participantUsernames, totalQ),
    [room?.monitorRows, resultsData?.rows, room?.participantUsernames, totalQ]
  )
  const filteredRows = useMemo(
    () => filterRoomMonitorRows(mergedRows, statusFilter, query),
    [mergedRows, statusFilter, query]
  )
  const hasGradedRows = useMemo(
    () => mergedRows.some(isGradedMonitorRow),
    [mergedRows]
  )

  if (isRoomLoading || (!isPracticeRoom && isResultsLoading)) {
    return <PageStateCard message="Đang tải dữ liệu giám sát & kết quả phòng thi..." backTo="/teacher/rooms" backLabel="Quay lại danh sách" />
  }
  if (isRoomError) {
    return <PageStateCard message={`Không thể tải dữ liệu phòng thi #${roomId}. Vui lòng thử lại.`} backTo="/teacher/rooms" backLabel="Quay lại danh sách" />
  }
  if (!room) {
    return <PageStateCard message={`Không tìm thấy phòng thi #${roomId}`} backTo="/teacher/rooms" backLabel="Quay lại danh sách" />
  }
  if (isPracticeRoom) {
    return <PageStateCard message="Phòng luyện tập không hỗ trợ giám sát hoặc xem điểm." backTo="/teacher/rooms" backLabel="Quay lại danh sách" />
  }

  const serverNowMs = room.serverNow ? Date.parse(room.serverNow) : Date.now()
  const remain = isEnded
    ? 0
    : room.endsAt
      ? Math.max(0, Math.floor((Date.parse(room.endsAt) - serverNowMs) / 1000))
      : room.durationSeconds
  const summary = resultsData?.summary ?? {
    submittedCount: 0,
    totalStudents: mergedRows.length,
    averageScore10: 0,
    highestScore10: 0,
    passRate: 0,
  }

  function handleRefresh() {
    void refetchRoom()
    void refetchResults()
    if (activeTab === 'logs') {
      setLogRefreshSignal((n) => n + 1)
    }
  }

  function switchTab(next: 'students' | 'logs') {
    setSearchParams(next === 'logs' ? { tab: 'logs' } : {}, { replace: true })
  }

  async function exportExcel() {
    if (!room) return
    try {
      await downloadExcelFile(
        `ket-qua-phong-${room.id}.xlsx`,
        ROOM_RESULTS_EXCEL_HEADERS,
        buildRoomResultsExcelRows(mergedRows),
        { sheetName: `Phong-${room.id}`, colWidths: ROOM_RESULTS_EXCEL_COL_WIDTHS }
      )
      toast.success(`Đã xuất file Excel (.xlsx) · ${mergedRows.length} thí sinh`)
    } catch {
      toast.error('Không thể xuất file Excel')
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <Heading level={1} className="text-xl font-extrabold sm:text-2xl">
            {isEnded ? 'Kết quả phòng thi' : 'Giám sát phòng thi'} · #{room.id}
          </Heading>
          <Text size="sm" tone="muted">
            {room.name} · Chủ phòng: {room.ownerDisplayName || 'Hệ thống'} · Lịch: {formatDateTime(room.startsAt)} – {formatDateTime(room.endsAt)}
          </Text>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ButtonLink to="/teacher/rooms" variant="outline" size="sm" leftIcon={<ArrowLeft size={14} />}>
            Danh sách phòng
          </ButtonLink>
          <Button
            type="button"
            variant="outline"
            size="sm"
            leftIcon={<RefreshCw size={13} />}
            onClick={handleRefresh}
          >
            Cập nhật
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isResultsError || !resultsData}
            leftIcon={<Download size={14} />}
            onClick={() => void exportExcel()}
          >
            Xuất Excel (.xlsx)
          </Button>
          <Badge tone={roomStatusTone(room.status)} size="sm">{roomStatusLabel(room.status)}</Badge>
        </div>
      </header>

      {isResultsError ? (
        <Card as="section" role="alert" className="flex flex-wrap items-center justify-between gap-3 border border-status-danger-border bg-status-danger-bg px-4 py-3 shadow-none">
          <div className="flex items-center gap-2 text-sm text-status-danger-fg">
            <AlertTriangle size={16} className="shrink-0" />
            <span>Không thể tải dữ liệu bảng điểm chi tiết từ máy chủ. KPI kết quả và xuất Excel tạm thời chưa khả dụng.</span>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void refetchResults()}>
            Thử lại
          </Button>
        </Card>
      ) : null}

      {isEnded ? (
        <section className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="Thống kê kết quả">
          <StatCard label="Đã nộp bài" value={`${summary.submittedCount}/${summary.totalStudents}`} icon={<Users size={20} />} />
          <StatCard label="Điểm trung bình" value={summary.averageScore10.toFixed(2)} icon={<BarChart3 size={20} />} />
          <StatCard label="Điểm cao nhất" value={summary.highestScore10.toFixed(1)} icon={<Trophy size={20} />} />
          <StatCard label="Tỉ lệ đạt (≥5)" value={`${summary.passRate}%`} icon={<CheckCircle2 size={20} />} />
        </section>
      ) : (
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-3" aria-label="KPI giám sát">
          <StatCard label="Thí sinh tham gia" value={String(mergedRows.length)} icon={<Users size={20} />} />
          <StatCard label="Tổng câu hỏi đề thi" value={String(totalQ)} icon={<Activity size={20} />} />
          <StatCard label="Thời gian còn lại" value={formatRoomDuration(remain, room.mode)} icon={<Clock size={20} />} />
        </section>
      )}

      <div role="tablist" aria-label="Chế độ xem giám sát" className="flex flex-wrap gap-2 border-b border-line-subtle pb-3">
        <Button
          type="button"
          role="tab"
          aria-selected={activeTab === 'students'}
          size="sm"
          variant={activeTab === 'students' ? 'primary' : 'outline'}
          onClick={() => switchTab('students')}
        >
          Thí sinh & Điểm
        </Button>
        <Button
          type="button"
          role="tab"
          aria-selected={activeTab === 'logs'}
          size="sm"
          variant={activeTab === 'logs' ? 'primary' : 'outline'}
          onClick={() => switchTab('logs')}
        >
          Log
        </Button>
      </div>

      {activeTab === 'logs' ? (
        <TeacherRoomLogsPanel roomId={room.id} refreshSignal={logRefreshSignal} />
      ) : (
        <div className="space-y-6">
          {!isResultsError && (isEnded || hasGradedRows) ? (
            <ScoreDistributionChart rows={mergedRows} totalQuestions={totalQ} />
          ) : null}
          <TeacherRoomMonitorTable
            roomId={room.id}
            rows={filteredRows}
            totalCount={mergedRows.length}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            query={query}
            onQueryChange={setQuery}
          />
        </div>
      )}
    </div>
  )
}
