import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { Users, Activity, Clock, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { StatCard } from '@/components/ui/StatCard'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/Table'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { gatewayClient, useRoomDetailQuery } from '@/api'
import { formatDateTime } from '@/utils/date'
import { formatRoomDuration, roomStatusLabel, roomStatusTone } from '@/utils/room-status'
import { toast } from '@/utils/toast'

const ATTEMPT_BADGE: Record<string, { label: string; tone: 'accent' | 'info' | 'neutral' }> = {
  SUBMITTED: { label: 'Đã nộp bài', tone: 'accent' },
  AUTO_SUBMITTED: { label: 'Tự động nộp', tone: 'accent' },
  IN_PROGRESS: { label: 'Đang làm bài', tone: 'info' },
  WAITING: { label: 'Trong phòng chờ', tone: 'neutral' },
}

const MONITOR_EVENTS = new Set([
  'PARTICIPANT_JOINED', 'STUDENT_LEFT', 'ANSWER_PROGRESS', 'STUDENT_SUBMITTED',
  'TAB_SWITCH', 'ROOM_STARTED', 'EXAM_ENDED', 'FORCE_SUBMIT',
])

export default function TeacherRoomMonitorPage() {
  const { roomId = '' } = useParams()
  const { data: room, isLoading, refetch } = useRoomDetailQuery(roomId)

  useEffect(() => {
    const targetId = room?.id ?? Number(roomId)
    if (!Number.isInteger(targetId) || targetId <= 0) return
    return gatewayClient.onBroadcast((raw) => {
      if (!raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string; roomId?: number; displayName?: string; username?: string }
      if (ev.roomId !== undefined && Number(ev.roomId) !== targetId) return
      if (!ev.eventType || !MONITOR_EVENTS.has(ev.eventType)) return
      if (ev.eventType === 'TAB_SWITCH') toast.warning(`Cảnh báo chuyển tab: ${ev.displayName || ev.username || 'Thí sinh'}`)
      refetch()
    })
  }, [room?.id, roomId, refetch])

  if (isLoading) return <PageStateCard message="Đang tải dữ liệu giám sát phòng thi..." />
  if (!room) {
    return <PageStateCard message={`Không tìm thấy phòng thi #${roomId}`} backTo="/teacher/rooms" backLabel="Quay lại danh sách" />
  }

  const participants = room.participantUsernames ?? []
  const totalQ = room.easyCount + room.mediumCount + room.hardCount
  const monitorRows = room.monitorRows?.length
    ? room.monitorRows
    : participants.map((username, idx) => ({
        userId: idx + 1, username, displayName: username, attemptStatus: 'WAITING',
        answeredCount: 0, totalQuestions: totalQ, score10: 0, tabSwitchCount: 0,
      }))
  const isEnded = room.status?.toUpperCase() === 'ENDED' || room.status === 'finished'
  const serverNowMs = room.serverNow ? Date.parse(room.serverNow) : Date.now()
  const remain = isEnded ? 0 : room.endsAt ? Math.max(0, Math.floor((Date.parse(room.endsAt) - serverNowMs) / 1000)) : room.durationSeconds

  return (
    <div className="space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <Heading level={1} className="text-xl sm:text-2xl font-extrabold">Giám sát phòng thi · #{room.id}</Heading>
          <Text size="sm" tone="muted">
            {room.name} · Chủ phòng: {room.ownerDisplayName || 'Hệ thống'} · Lịch: {formatDateTime(room.startsAt)} – {formatDateTime(room.endsAt)}
          </Text>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <Button type="button" variant="outline" size="sm" leftIcon={<RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} />} onClick={() => refetch()}>
            Cập nhật
          </Button>
          <Badge tone={roomStatusTone(room.status)} size="sm">{roomStatusLabel(room.status)}</Badge>
          <ButtonLink to={`/teacher/rooms/${room.id}/results`} variant="outline" size="sm">Xem kết quả</ButtonLink>
        </div>
      </header>

      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4" aria-label="KPI giám sát">
        <StatCard label="Thí sinh tham gia" value={String(participants.length)} icon={<Users size={20} />} />
        <StatCard label="Tổng câu hỏi đề thi" value={String(totalQ)} icon={<Activity size={20} />} />
        <StatCard label="Thời gian còn lại" value={formatRoomDuration(remain, room.mode)} icon={<Clock size={20} />} />
      </section>

      <Card as="section" className="p-4 sm:p-6 bg-surface border-line-subtle shadow-card rounded-2xl overflow-x-auto">
        <Heading level={2} className="text-lg font-bold mb-3">Danh sách thí sinh trong phòng ({monitorRows.length})</Heading>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>STT</TableHead>
              <TableHead>Thí sinh</TableHead>
              <TableHead className="text-center">Trạng thái</TableHead>
              <TableHead className="text-right">Tiến độ</TableHead>
              <TableHead className="text-center">Rời tab</TableHead>
              <TableHead className="text-right">Điểm / Đồng bộ</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {monitorRows.map((row, idx) => {
              const badge = ATTEMPT_BADGE[row.attemptStatus] ?? ATTEMPT_BADGE.WAITING
              const isSubmitted = row.attemptStatus === 'SUBMITTED' || row.attemptStatus === 'AUTO_SUBMITTED'
              return (
                <TableRow key={row.username}>
                  <TableCell className="font-mono text-sm">{idx + 1}</TableCell>
                  <TableCell>
                    <p className="font-medium">{row.displayName || row.username}</p>
                    <p className="font-mono text-xs text-fg-muted">{row.username}</p>
                  </TableCell>
                  <TableCell className="text-center"><Badge tone={badge.tone} size="sm">{badge.label}</Badge></TableCell>
                  <TableCell className="text-right font-mono text-sm">
                    {row.totalQuestions > 0 ? `${row.answeredCount}/${row.totalQuestions}` : '—'}
                  </TableCell>
                  <TableCell className="text-center">
                    {row.tabSwitchCount > 0 ? <Badge tone="danger" size="sm">{row.tabSwitchCount} lần</Badge> : <span className="text-xs text-fg-muted">0</span>}
                  </TableCell>
                  <TableCell className="text-right text-xs text-fg-muted">
                    {isSubmitted ? <span className="font-bold text-action-primary">{row.score10.toFixed(1)} điểm</span> : 'TCP Realtime'}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        {monitorRows.length === 0 ? (
          <Text size="sm" tone="muted" className="text-center py-6">Chưa có thí sinh tham gia phòng thi này.</Text>
        ) : null}
      </Card>
    </div>
  )
}
