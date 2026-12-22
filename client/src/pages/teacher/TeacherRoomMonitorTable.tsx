/**
 * @file TeacherRoomMonitorTable.tsx
 * @description Bảng hợp nhất 9 cột cố định (giám sát realtime + kết quả điểm số) kèm thanh lọc trạng thái và tìm kiếm.
 */
import { useNavigate } from 'react-router-dom'
import { Search } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Input'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/Table'
import { Heading, Text } from '@/components/ui/Typography'
import { formatDateTime } from '@/utils/date'
import {
  MONITOR_FILTERS,
  MONITOR_STATUS_LABEL,
  MONITOR_STATUS_TONE,
  type MonitorFilterKey,
  type UnifiedMonitorRow,
} from './room-monitor.utils'

interface TeacherRoomMonitorTableProps {
  roomId: number
  rows: UnifiedMonitorRow[]
  totalCount: number
  statusFilter: MonitorFilterKey
  onStatusFilterChange: (next: MonitorFilterKey) => void
  query: string
  onQueryChange: (next: string) => void
}

function connectionBadge(status?: string) {
  if (status === 'ONLINE') return { label: 'Online', tone: 'success' as const }
  if (status === 'OFFLINE') return { label: 'Mất kết nối', tone: 'danger' as const }
  return { label: 'Chưa vào', tone: 'neutral' as const }
}

/**
 * Bảng danh sách thí sinh hợp nhất giám sát trực tuyến và kết quả chấm điểm.
 */
export function TeacherRoomMonitorTable({
  roomId,
  rows,
  totalCount,
  statusFilter,
  onStatusFilterChange,
  query,
  onQueryChange,
}: Readonly<TeacherRoomMonitorTableProps>) {
  const navigate = useNavigate()

  return (
    <Card as="section" className="space-y-4 overflow-x-auto rounded-2xl border-line-subtle bg-surface p-4 shadow-card sm:p-6">
      <div className="flex flex-col gap-3">
        <Heading level={2} className="text-lg font-bold">
          Danh sách thí sinh ({rows.length}/{totalCount})
        </Heading>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Lọc theo trạng thái làm bài">
            {MONITOR_FILTERS.map((f) => (
              <Button
                key={f.id}
                type="button"
                size="sm"
                aria-pressed={statusFilter === f.id}
                variant={statusFilter === f.id ? 'primary' : 'outline'}
                onClick={() => onStatusFilterChange(f.id)}
              >
                {f.label}
              </Button>
            ))}
          </div>
          <div className="w-full sm:w-72">
            <Input
              id="monitor-student-search"
              aria-label="Tìm sinh viên trong phòng thi"
              placeholder="Tìm tên, tài khoản hoặc email..."
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              leftIcon={<Search size={14} />}
              className="h-9"
            />
          </div>
        </div>
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>STT</TableHead>
            <TableHead>Thí sinh</TableHead>
            <TableHead className="text-center">Kết nối</TableHead>
            <TableHead className="text-center">Trạng thái</TableHead>
            <TableHead className="text-right">Tiến độ / Đúng-Sai</TableHead>
            <TableHead className="text-center">Rời tab</TableHead>
            <TableHead className="text-right">Điểm</TableHead>
            <TableHead className="text-right">Thời điểm nộp</TableHead>
            <TableHead className="text-right">Chi tiết</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, idx) => {
            const conn = connectionBadge(row.connectionStatus)
            const isSubmittedStatus = row.status === 'SUBMITTED' || row.status === 'AUTO_SUBMITTED'
            const canViewDetail = isSubmittedStatus && row.hasResultDetail && Boolean(row.attemptId && row.attemptId > 0)
            const isAbandoned = row.status === 'ABANDONED'
            const isGraded = isSubmittedStatus || isAbandoned
            const detailHref = canViewDetail ? `/teacher/rooms/${roomId}/monitor/${row.attemptId}` : ''

            return (
              <TableRow
                key={`${row.userId}-${row.username}`}
                className={canViewDetail ? 'cursor-pointer hover:bg-surface-card-hover' : undefined}
                onClick={canViewDetail ? () => navigate(detailHref) : undefined}
              >
                <TableCell className="font-mono text-sm">{idx + 1}</TableCell>
                <TableCell>
                  <p className="font-medium">{row.displayName || row.username}</p>
                  <p className="font-mono text-xs text-fg-muted">{row.username}</p>
                </TableCell>
                <TableCell className="text-center">
                  <Badge tone={conn.tone} size="sm">{conn.label}</Badge>
                  {row.lastSeenAt ? <p className="mt-0.5 text-[11px] text-fg-muted">{formatDateTime(row.lastSeenAt)}</p> : null}
                </TableCell>
                <TableCell className="text-center">
                  <Badge tone={MONITOR_STATUS_TONE[row.status] ?? 'neutral'} size="sm">
                    {MONITOR_STATUS_LABEL[row.status] ?? row.status}
                  </Badge>
                </TableCell>
                <TableCell className="text-right font-mono text-xs">
                  {isAbandoned && row.totalQuestions > 0 ? (
                    <span className="text-fg-muted">0/{row.totalQuestions}</span>
                  ) : isSubmittedStatus && row.hasResultDetail && row.totalQuestions > 0 ? (
                    <span>
                      <span className="text-fg-primary">{row.correctCount}/{row.totalQuestions} đúng</span>
                      {row.wrongCount > 0 ? <span className="text-status-danger-fg"> · {row.wrongCount} sai</span> : null}
                    </span>
                  ) : row.status === 'IN_PROGRESS' && row.totalQuestions > 0 ? (
                    <span className="text-sm text-fg-primary">{row.answeredCount}/{row.totalQuestions}</span>
                  ) : (
                    <span className="text-fg-muted">—</span>
                  )}
                </TableCell>
                <TableCell className="text-center">
                  {row.tabSwitchCount > 0 ? (
                    <Badge tone="danger" size="sm">{row.tabSwitchCount} lần</Badge>
                  ) : (
                    <span className="text-xs text-fg-muted">0</span>
                  )}
                </TableCell>
                <TableCell className="text-right font-mono text-sm">
                  {isGraded ? (
                    <span className={isAbandoned ? 'font-bold text-status-danger-fg' : 'font-bold text-action-primary'}>
                      {row.score10.toFixed(1)}
                    </span>
                  ) : (
                    <span className="text-xs text-fg-muted">—</span>
                  )}
                </TableCell>
                <TableCell className="text-right text-xs text-fg-muted">
                  {row.submittedAt ? formatDateTime(row.submittedAt) : '—'}
                </TableCell>
                <TableCell className="text-right">
                  {canViewDetail ? (
                    <ButtonLink to={detailHref} variant="outline" size="sm" onClick={(e) => e.stopPropagation()}>
                      Xem bài làm
                    </ButtonLink>
                  ) : (
                    <span className="text-xs text-fg-muted">
                      {isAbandoned ? 'Không tham gia' : isSubmittedStatus ? 'Đang đồng bộ' : 'Chưa nộp'}
                    </span>
                  )}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>

      {totalCount === 0 ? (
        <Text size="sm" tone="muted" className="py-6 text-center">
          Chưa có thí sinh tham gia phòng thi này.
        </Text>
      ) : rows.length === 0 ? (
        <Text size="sm" tone="muted" className="py-6 text-center">
          Không tìm thấy sinh viên phù hợp bộ lọc.
        </Text>
      ) : null}
    </Card>
  )
}
