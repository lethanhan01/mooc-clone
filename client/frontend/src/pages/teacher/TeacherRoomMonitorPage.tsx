import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Users, Activity, Clock, Ban, RefreshCw } from 'lucide-react'
import { Card, Badge, StatCard, Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/data-display'
import { Button, ButtonLink } from '@/components/ui/actions'
import { Heading, Text } from '@/components/ui/typography'
import { ConfirmDialog } from '@/components/ui/overlay'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { useRoomDetailQuery, useFinishRoomMutation } from '@/hooks/queries'
import { gatewayClient } from '@/services/gatewayClient'
import { formatDuration, roomStatusLabel, roomStatusTone } from '@/lib/room-status'
import { toast } from '@/lib/toast'

const ATTEMPT_BADGE: Record<string, { label: string; tone: 'accent' | 'info' | 'neutral' }> = {
  SUBMITTED: { label: 'Đã nộp bài', tone: 'accent' },
  AUTO_SUBMITTED: { label: 'Tự động nộp', tone: 'accent' },
  IN_PROGRESS: { label: 'Đang làm bài', tone: 'info' },
  WAITING: { label: 'Trong phòng chờ', tone: 'neutral' },
}

export default function TeacherRoomMonitorPage() {
  const { roomId = '' } = useParams()
  const { data: room, isLoading, refetch } = useRoomDetailQuery(roomId)
  const finishRoomMutation = useFinishRoomMutation()
  const [confirmClose, setConfirmClose] = useState(false)

  useEffect(() => {
    const targetCode = (room?.roomCode ?? roomId).toUpperCase()
    if (!targetCode) return
    return gatewayClient.onBroadcast((raw) => {
      if (!raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string; roomCode?: string; displayName?: string; username?: string }
      if (ev.roomCode && ev.roomCode.toUpperCase() !== targetCode) return
      if (
        ev.eventType === 'PARTICIPANT_JOINED' ||
        ev.eventType === 'STUDENT_LEFT' ||
        ev.eventType === 'ANSWER_PROGRESS' ||
        ev.eventType === 'STUDENT_SUBMITTED' ||
        ev.eventType === 'TAB_SWITCH' ||
        ev.eventType === 'ROOM_STARTED' ||
        ev.eventType === 'EXAM_ENDED' ||
        ev.eventType === 'FORCE_SUBMIT'
      ) {
        if (ev.eventType === 'TAB_SWITCH') {
          toast.warning(`Cảnh báo chuyển tab: ${ev.displayName || ev.username || 'Thí sinh'}`)
        }
        refetch()
      }
    })
  }, [room?.roomCode, roomId, refetch])

  if (isLoading) {
    return <PageStateCard message="Đang tải dữ liệu giám sát phòng thi..." />
  }

  if (!room) {
    return (
      <PageStateCard
        message={`Không tìm thấy phòng thi với mã ${roomId}`}
        backTo="/teacher/rooms"
        backLabel="Quay lại danh sách"
      />
    )
  }

  const participants = room.participantUsernames ?? []
  const monitorRows =
    room.monitorRows && room.monitorRows.length > 0
      ? room.monitorRows
      : participants.map((username, idx) => ({
          userId: idx + 1,
          username,
          displayName: username,
          attemptStatus: 'WAITING',
          answeredCount: 0,
          totalQuestions: room.easyCount + room.mediumCount + room.hardCount,
          score10: 0,
          tabSwitchCount: 0,
        }))
  const isEnded = room.status?.toUpperCase() === 'ENDED' || room.status === 'finished'
  const serverNowMs = room.serverNow ? Date.parse(room.serverNow) : Date.now()
  const remain = isEnded
    ? 0
    : room.endsAt != null
      ? Math.max(0, Math.floor((new Date(room.endsAt).getTime() - serverNowMs) / 1000))
      : room.durationSeconds

  async function handleCloseRoom() {
    if (!room) return
    try {
      await finishRoomMutation.mutateAsync(room.roomCode)
      toast.success('Đã kết thúc phòng thi thành công')
      setConfirmClose(false)
    } catch {
      toast.error('Không thể kết thúc phòng thi')
    }
  }


  return (
    /* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Page stack] */
    <div className="space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Title] */}
        <div>
          <Heading level={1} className="text-xl sm:text-2xl font-extrabold">
            Giám sát phòng thi · {room.roomCode}
          </Heading>
          <Text size="sm" tone="muted">
            {room.name} · Chủ phòng: {room.ownerDisplayName || 'Hệ thống'}
          </Text>
        </div>
        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Header actions] */}
        <div className="flex flex-wrap gap-2 items-center">
          <Button
            type="button"
            variant="outline"
            size="sm"
            leftIcon={<RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} />}
            onClick={() => refetch()}
          >
            Cập nhật
          </Button>
          <Badge tone={roomStatusTone(room.status)} size="sm">
            {roomStatusLabel(room.status)}
          </Badge>
          <ButtonLink to={`/teacher/rooms/${room.roomCode}/results`} variant="outline" size="sm">
            Xem kết quả
          </ButtonLink>
          <Button
            type="button"
            variant="danger"
            size="sm"
            leftIcon={<Ban size={14} />}
            disabled={isEnded}
            onClick={() => setConfirmClose(true)}
          >
            Đóng phòng
          </Button>
        </div>
      </header>

      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4" aria-label="KPI giám sát">
        <StatCard label="Thí sinh tham gia" value={String(participants.length)} icon={<Users size={20} />} />
        <StatCard label="Tổng câu hỏi đề thi" value={String(room.easyCount + room.mediumCount + room.hardCount)} icon={<Activity size={20} />} />
        <StatCard label="Thời gian còn lại" value={formatDuration(remain)} icon={<Clock size={20} />} />
      </section>

      <Card as="section" className="p-4 sm:p-6 bg-surface border-line-subtle shadow-card rounded-2xl overflow-x-auto">
        <Heading level={2} className="text-lg font-bold mb-3">
          Danh sách thí sinh trong phòng ({monitorRows.length})
        </Heading>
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
                  <TableCell className="text-center">
                    <Badge tone={badge.tone} size="sm">
                      {badge.label}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right font-mono text-sm">
                    {row.totalQuestions > 0 ? `${row.answeredCount}/${row.totalQuestions}` : '—'}
                  </TableCell>
                  <TableCell className="text-center">
                    {row.tabSwitchCount > 0 ? (
                      <Badge tone="danger" size="sm">
                        {row.tabSwitchCount} lần
                      </Badge>
                    ) : (
                      <span className="text-xs text-fg-muted">0</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right text-xs text-fg-muted">
                    {isSubmitted ? (
                      <span className="font-bold text-action-primary">{row.score10.toFixed(1)} điểm</span>
                    ) : (
                      'TCP Realtime'
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        {monitorRows.length === 0 ? (
          <Text size="sm" tone="muted" className="text-center py-6">
            Chưa có thí sinh tham gia phòng thi này.
          </Text>
        ) : null}
      </Card>

      <ConfirmDialog
        open={confirmClose}
        onClose={() => setConfirmClose(false)}
        title="Đóng phòng thi?"
        description="Khi đóng phòng, tất cả thí sinh sẽ bị thu bài và chuyển sang chế độ chấm điểm tức thì."
        confirmLabel="Đóng phòng"
        cancelLabel="Hủy"
        variant="danger"
        onConfirm={handleCloseRoom}
      />
    </div>
  )
}
