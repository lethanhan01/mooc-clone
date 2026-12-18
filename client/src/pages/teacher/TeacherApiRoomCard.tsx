import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Flex, VStack } from '@/components/ui/Layout'
import { Text } from '@/components/ui/Typography'
import { formatRoomDuration, roomStatusLabel, roomStatusTone } from '@/utils/room-status'
import type { RoomStatus, RoomSummaryDto } from '@/types'

export function TeacherApiRoomCard({ room, onCloseRoom, onRequestDelete }: Readonly<{
  room: RoomSummaryDto; onCloseRoom: (roomCode: string) => void; onRequestDelete: (roomId: number) => void
}>) {
  const s = room.status?.toUpperCase()
  const isRunning = s === 'RUNNING' || room.status === 'in_progress'
  const isWaiting = s === 'WAITING' || room.status === 'waiting'
  const isEnded = s === 'ENDED' || room.status === 'finished'

  return (
    <Card as="article" className="border border-line-subtle bg-surface-card p-4 shadow-none transition-colors hover:border-line-default">
      <Flex direction="column" gap={3} className="sm:flex-row sm:items-center sm:justify-between">
        <VStack gap={1}>
          <Flex align="center" gap={2} wrap="wrap">
            <Text className="font-semibold text-fg-primary">{room.roomName}</Text>
            <Badge tone="info" size="sm" className="font-mono">{room.roomCode}</Badge>
            <Badge tone={room.mode === 'PRACTICE' ? 'info' : 'neutral'} size="sm">{room.mode === 'PRACTICE' ? 'Luyện tập' : 'Thi chính thức'}</Badge>
            <Badge tone={roomStatusTone(room.status)} size="sm">{roomStatusLabel(room.status as RoomStatus)}</Badge>
          </Flex>
          <Text size="xs" tone="muted">{room.totalQuestions} câu · Thời gian: {formatRoomDuration(room.durationSeconds, room.mode)} · {room.participantsCount} thí sinh · Chủ phòng: {room.ownerDisplayName || 'Hệ thống'}</Text>
        </VStack>
        <Flex align="center" gap={2} wrap="wrap" className="shrink-0">
          {isRunning ? (<><ButtonLink to={`/teacher/rooms/${room.roomCode}/monitor`} size="sm" variant="primary">Giám sát</ButtonLink><Button type="button" size="sm" variant="danger" onClick={() => onCloseRoom(room.roomCode)}>Đóng</Button></>) : null}
          {isWaiting ? <ButtonLink to={`/teacher/rooms/${room.roomCode}/questions`} size="sm" variant="outline">Sửa đề</ButtonLink> : null}
          {isEnded ? <ButtonLink to={`/teacher/rooms/${room.roomCode}/results`} size="sm" variant="outline">Xem điểm</ButtonLink> : null}
          <ButtonLink to={`/teacher/rooms/${room.roomCode}/edit`} size="sm" variant="ghost">Chỉnh sửa</ButtonLink>
          <ButtonLink to={`/teacher/rooms/${room.roomCode}/assign`} size="sm" variant="ghost">Phân SV</ButtonLink>
          <ButtonLink to={`/teacher/rooms/${room.roomCode}/logs`} size="sm" variant="ghost">Log</ButtonLink>
          {isWaiting || isEnded ? <Button type="button" size="sm" variant="ghost" onClick={() => onRequestDelete(room.id)}>Xóa</Button> : null}
        </Flex>
      </Flex>
    </Card>
  )
}
