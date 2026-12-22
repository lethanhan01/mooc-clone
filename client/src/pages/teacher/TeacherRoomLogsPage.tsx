/**
 * @file TeacherRoomLogsPage.tsx
 * @route `/teacher/rooms/:roomId/logs`
 * @description Hiển thị, tìm kiếm, lọc và xuất Excel nhật ký sự kiện của một phòng thi chính thức (`EXAM`).
 */
import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { Download, Search } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Input'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { useRoomDetailQuery, useRoomLogsQuery } from '@/api'
import { downloadExcelFile } from '@/utils/excel'
import { formatDateTime } from '@/utils/date'
import { toast } from '@/utils/toast'
import type { Tone } from '@/utils/tone-styles'
import { getRoomMonitorAction } from './room-monitor.utils'

const EVENT_LABEL: Record<string, string> = {
  JOIN_ROOM: 'Vào phòng chờ',
  LEAVE_ROOM: 'Rời phòng chờ',
  START_EXAM: 'Bắt đầu làm bài',
  ANSWER_CHANGE: 'Chọn/đổi đáp án',
  TAB_SWITCH: 'Rời cửa sổ thi',
  OFFLINE: 'Mất kết nối (Offline)',
  ONLINE: 'Quay lại (Online)',
  HEARTBEAT_TIMEOUT: 'Mất heartbeat (Timeout)',
  SUBMIT_EXAM: 'Nộp bài thi',
  FORCE_SUBMIT: 'Thu bài bắt buộc',
}

const EVENT_TONE: Record<string, Tone> = {
  TAB_SWITCH: 'danger',
  OFFLINE: 'danger',
  HEARTBEAT_TIMEOUT: 'danger',
  FORCE_SUBMIT: 'warning',
  ONLINE: 'success',
  SUBMIT_EXAM: 'accent',
  START_EXAM: 'accent',
}

type LogFilterGroup = 'all' | 'tab' | 'presence' | 'answer' | 'exam' | 'room'

function matchEventGroup(action: string, group: LogFilterGroup): boolean {
  if (group === 'all') return true
  if (group === 'tab') return action === 'TAB_SWITCH'
  if (group === 'presence') return action === 'OFFLINE' || action === 'ONLINE' || action === 'HEARTBEAT_TIMEOUT'
  if (group === 'answer') return action === 'ANSWER_CHANGE'
  if (group === 'exam') return action === 'START_EXAM' || action === 'SUBMIT_EXAM' || action === 'FORCE_SUBMIT'
  return action === 'JOIN_ROOM' || action === 'LEAVE_ROOM'
}

/**
 * Trang xem, lọc và xuất Excel nhật ký sự kiện của một phòng thi.
 */
export default function TeacherRoomLogsPage() {
  const { roomId = '' } = useParams()
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState<LogFilterGroup>('all')

  const { data: room, isLoading: isRoomLoading } = useRoomDetailQuery(roomId, { polling: false })
  const { data: logs = [], isLoading: isLogsLoading } = useRoomLogsQuery(roomId, { polling: true })

  if (isRoomLoading || isLogsLoading) return <PageStateCard message="Đang tải nhật ký phòng thi từ máy chủ..." />
  if (!room) return <PageStateCard message="Không tìm thấy phòng thi." backTo="/teacher/rooms" backLabel="Về danh sách phòng" />

  const monitorAction = getRoomMonitorAction(room.status)

  const q = query.trim().toLowerCase()
  const filteredLogs = logs.filter((log) => {
    if (!matchEventGroup(log.action, group)) return false
    if (!q) return true
    return (
      (log.actorDisplayName ?? '').toLowerCase().includes(q) ||
      (log.metadata ?? '').toLowerCase().includes(q) ||
      (EVENT_LABEL[log.action] ?? log.action).toLowerCase().includes(q)
    )
  })

  async function exportLogsExcel() {
    if (!room) return
    try {
      await downloadExcelFile(
        `log-phong-${room.id}.xlsx`,
        ['STT', 'Thời gian', 'Sinh viên', 'Sự kiện', 'Mã sự kiện', 'Địa chỉ IP', 'Chi tiết'],
        filteredLogs.map((log, i) => [
          i + 1,
          formatDateTime(log.occurredAt),
          log.actorDisplayName || '',
          EVENT_LABEL[log.action] ?? log.action,
          log.action,
          log.ipAddress || '127.0.0.1',
          log.metadata || '',
        ]),
        { sheetName: `Phong-${room.id}`, colWidths: [6, 22, 24, 24, 18, 16, 46] }
      )
      toast.success(`Đã xuất log phòng #${room.id} (.xlsx) · ${filteredLogs.length} dòng`)
    } catch {
      toast.error('Không thể xuất file log Excel')
    }
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Heading level={1} className="text-lg font-bold">Log phòng thi · #{room.id}</Heading>
          <Text size="sm" tone="muted">{room.name} · Nhật ký phòng chờ, làm bài, chuyển tab, mất/có kết nối và thu bài</Text>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={filteredLogs.length === 0} leftIcon={<Download size={14} />} onClick={() => void exportLogsExcel()}>
            Xuất Excel (.xlsx)
          </Button>
          {monitorAction ? (
            <ButtonLink to={`/teacher/rooms/${room.id}/monitor`} variant="outline" size="sm">
              {monitorAction.label}
            </ButtonLink>
          ) : null}
        </div>
      </header>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="w-full sm:w-80">
          <Input
            id="room-logs-search"
            aria-label="Tìm sinh viên hoặc nội dung log"
            placeholder="Tìm theo tên sinh viên hoặc chi tiết..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            leftIcon={<Search size={14} />}
            className="h-9"
          />
        </div>
        <select
          aria-label="Lọc theo loại sự kiện"
          className="h-9 rounded-lg border border-line-subtle bg-surface px-3 text-sm text-fg-primary"
          value={group}
          onChange={(e) => setGroup(e.target.value as LogFilterGroup)}
        >
          <option value="all">Tất cả sự kiện ({logs.length})</option>
          <option value="tab">Rời cửa sổ thi (TAB_SWITCH)</option>
          <option value="presence">Kết nối (Online / Offline / Timeout)</option>
          <option value="answer">Chọn / đổi đáp án</option>
          <option value="exam">Bắt đầu / Nộp / Thu bài</option>
          <option value="room">Vào / rời phòng chờ</option>
        </select>
      </div>

      {filteredLogs.length === 0 ? (
        <Card as="section" className="border border-line-subtle bg-surface-card p-6 text-center shadow-none">
          <Text tone="muted">{logs.length === 0 ? 'Chưa có sự kiện nào được ghi nhận cho phòng thi này.' : 'Không có log khớp bộ lọc.'}</Text>
        </Card>
      ) : (
        <ul className="list-none space-y-2 p-0">
          {filteredLogs.map((log) => (
            <li key={log.id}>
              <Card as="article" className="border border-line-subtle bg-surface-card p-3 shadow-none">
                <header className="mb-1 flex flex-wrap items-center gap-2">
                  <Badge tone={EVENT_TONE[log.action] ?? 'info'} size="sm">{EVENT_LABEL[log.action] ?? log.action}</Badge>
                  <Text size="xs" tone="muted">{formatDateTime(log.occurredAt)} · IP {log.ipAddress}</Text>
                </header>
                <Text size="sm"><strong>{log.actorDisplayName || 'Hệ thống'}</strong> — <span className="font-mono text-xs text-fg-secondary">{log.metadata || '{}'}</span></Text>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
