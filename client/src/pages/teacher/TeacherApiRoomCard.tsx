import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { ButtonLink } from '@/components/ui/Button'
import { Flex, VStack } from '@/components/ui/Layout'
import { Text } from '@/components/ui/Typography'
import { formatDateTime } from '@/utils/date'
import { formatRoomDuration, roomStatusLabel, roomStatusTone } from '@/utils/room-status'
import type { RoomStatus, RoomSummaryDto } from '@/types'

export function TeacherApiRoomCard({ room }: Readonly<{ room: RoomSummaryDto }>) {
  const s = room.status?.toUpperCase()
  const isRunning = s === 'RUNNING' || room.status === 'in_progress'
  const isEnded = s === 'ENDED' || room.status === 'finished'

  return (
    <Card as="article" className="border border-line-subtle bg-surface-card p-4 shadow-none transition-colors hover:border-line-default">
      <Flex direction="column" gap={3} className="sm:flex-row sm:items-center sm:justify-between">
        <VStack gap={1}>
          <Flex align="center" gap={2} wrap="wrap">
            <Text className="font-semibold text-fg-primary">{room.roomName}</Text>
            <Badge tone="info" size="sm" className="font-mono">#{room.id}</Badge>
            <Badge tone={room.mode === 'PRACTICE' ? 'info' : 'neutral'} size="sm">{room.mode === 'PRACTICE' ? 'Luyện tập' : 'Thi chính thức'}</Badge>
            <Badge tone={roomStatusTone(room.status)} size="sm">{roomStatusLabel(room.status as RoomStatus)}</Badge>
          </Flex>
          <Text size="xs" tone="muted">
            {room.totalQuestions} câu · Thời lượng: {formatRoomDuration(room.durationSeconds, room.mode)} · {room.participantsCount} thí sinh · Chủ phòng: {room.ownerDisplayName || 'Hệ thống'}
          </Text>
          <Text size="xs" tone="muted">
            Lịch mở phòng: {formatDateTime(room.startsAt)} – {formatDateTime(room.endsAt)}
          </Text>
        </VStack>
        <Flex align="center" gap={2} wrap="wrap" className="shrink-0">
          {isRunning ? <ButtonLink to={`/teacher/rooms/${room.id}/monitor`} size="sm" variant="primary">Giám sát</ButtonLink> : null}
          {isEnded ? <ButtonLink to={`/teacher/rooms/${room.id}/results`} size="sm" variant="outline">Xem điểm</ButtonLink> : null}
          <ButtonLink to={`/teacher/rooms/${room.id}/edit`} size="sm" variant="ghost">Chỉnh sửa</ButtonLink>
          <ButtonLink to={`/teacher/rooms/${room.id}/logs`} size="sm" variant="ghost">Log</ButtonLink>
        </Flex>
      </Flex>
    </Card>
  )
}
