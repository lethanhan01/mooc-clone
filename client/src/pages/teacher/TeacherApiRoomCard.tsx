/**
 * @file TeacherApiRoomCard.tsx
 * @route Component con (được dùng bởi `TeacherRoomsPage` tại `/teacher/rooms`).
 *
 * Vai trò nghiệp vụ:
 * - Hiển thị thẻ tóm tắt cho một phòng thi/luyện tập (`RoomSummaryDto`) theo schema v2:
 *   sử dụng `room.id`, khung giờ `startsAt` – `endsAt`, chế độ `EXAM`/`PRACTICE`, số câu và số thí sinh.
 * - Điều hướng nhanh tới các màn hình nghiệp vụ tùy trạng thái phòng (`monitor`, `results`, `edit`, `logs`).
 *
 * API / TanStack Query / Mutation sử dụng:
 * - Không gọi API trực tiếp (component trình bày thuần — presentational component nhận prop `room`).
 *
 * Sự kiện realtime liên quan:
 * - Không đăng ký broadcast PUSH; dữ liệu được cập nhật từ danh sách phòng ở component cha.
 */
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { ButtonLink } from '@/components/ui/Button'
import { Flex, VStack } from '@/components/ui/Layout'
import { Text } from '@/components/ui/Typography'
import { formatDateTime } from '@/utils/date'
import { formatRoomDuration, roomStatusLabel, roomStatusTone } from '@/utils/room-status'
import type { RoomStatus, RoomSummaryDto } from '@/types'

/**
 * Thẻ hiển thị thông tin tổng quan và các nút thao tác nhanh cho một phòng thi của giáo viên.
 *
 * @param props.room Đối tượng tóm tắt phòng thi (`RoomSummaryDto`) nhận từ danh sách phòng server trả về.
 * @returns Thẻ `<Card as="article">` gồm tiêu đề, badge mã `#room.id`, chế độ, trạng thái, lịch mở phòng và nhóm nút hành động.
 *
 * Thuật toán:
 * 1. Chuẩn hóa trạng thái về chữ hoa (`toUpperCase()`) để tương thích cả enum mới (`RUNNING`/`ENDED`) lẫn giá trị cũ (`in_progress`/`finished`).
 * 2. Chỉ hiển thị nút "Giám sát" khi phòng đang chạy (`isRunning`) và nút "Xem điểm" khi phòng đã kết thúc (`isEnded`).
 * 3. Luôn hiển thị 2 liên kết "Chỉnh sửa" (`/teacher/rooms/:id/edit`) và "Log" (`/teacher/rooms/:id/logs`).
 */
export function TeacherApiRoomCard({ room }: Readonly<{ room: RoomSummaryDto }>) {
  // Chuẩn hóa chuỗi trạng thái phòng nhằm so sánh không phân biệt chữ hoa/thường giữa các phiên bản protocol.
  const s = room.status?.toUpperCase()
  const isRunning = s === 'RUNNING' || room.status === 'in_progress'
  const isEnded = s === 'ENDED' || room.status === 'finished'

  return (
    <Card as="article" className="border border-line-subtle bg-surface-card p-4 shadow-none transition-colors hover:border-line-default">
      <Flex direction="column" gap={3} className="sm:flex-row sm:items-center sm:justify-between">
        {/* Cột trái: tên phòng, các huy hiệu định danh/trạng thái và thông tin lịch mở phòng */}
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
        {/* Cột phải: các nút điều hướng nghiệp vụ theo đúng trạng thái vòng đời phòng thi */}
        <Flex align="center" gap={2} wrap="wrap" className="shrink-0">
          {isRunning ? <ButtonLink to={`/teacher/rooms/${room.id}/monitor`} size="sm" variant="primary">Giám sát</ButtonLink> : null}
          {isRunning || isEnded ? <ButtonLink to={`/teacher/rooms/${room.id}/results`} size="sm" variant="outline">Xem điểm</ButtonLink> : null}
          <ButtonLink to={`/teacher/rooms/${room.id}/edit`} size="sm" variant="ghost">Chỉnh sửa</ButtonLink>
          <ButtonLink to={`/teacher/rooms/${room.id}/logs`} size="sm" variant="ghost">Log</ButtonLink>
        </Flex>
      </Flex>
    </Card>
  )
}
