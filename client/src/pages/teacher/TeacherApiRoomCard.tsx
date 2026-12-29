/**
 * @file TeacherApiRoomCard.tsx
 * @route Component con (được dùng bởi `TeacherRoomsPage` tại `/teacher/rooms`).
 *
 * Vai trò nghiệp vụ:
 * - Hiển thị thẻ tóm tắt cho một phòng thi/luyện tập (`RoomSummaryDto`) theo schema v2:
 *   sử dụng `room.id`, khung giờ `startsAt` – `endsAt`, chế độ `EXAM`/`PRACTICE`, số câu và số thí sinh.
 * - Điều hướng nhanh tới các màn hình nghiệp vụ tùy trạng thái phòng (`monitor`, `results`, `edit`).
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
import { getRoomMonitorAction } from './room-monitor.utils'

/**
 * Thẻ hiển thị thông tin tổng quan và các nút thao tác nhanh cho một phòng thi của giáo viên.
 *
 * @param props.room Đối tượng tóm tắt phòng thi (`RoomSummaryDto`) nhận từ danh sách phòng server trả về.
 * @returns Thẻ `<Card as="article">` gồm tiêu đề, badge mã `#room.id`, chế độ, trạng thái, lịch mở phòng và nhóm nút hành động.
 *
 * Thuật toán:
 * 1. Xác định nút điều hướng duy nhất qua `getRoomMonitorAction(room.status)`:
 *    ẩn khi `WAITING`/`CANCELLED`, hiện "Giám sát" khi `RUNNING`, chuyển thành "Xem kết quả" khi `ENDED`.
 * 2. Chỉ hiển thị liên kết "Chỉnh sửa" (`/teacher/rooms/:id/edit`) khi phòng chưa bắt đầu (`WAITING`);
 *    phòng đã bắt đầu, kết thúc hoặc bị hủy sẽ ẩn nút chỉnh sửa. Nhật ký phòng tích hợp trong tab Log của `/monitor`.
 */
export function TeacherApiRoomCard({ room }: Readonly<{ room: RoomSummaryDto }>) {
  const isPractice = String(room.mode || '').toUpperCase() === 'PRACTICE'
  const monitorAction = isPractice ? null : getRoomMonitorAction(room.status)
  const canEdit = room.status.toUpperCase() === 'WAITING'

  return (
    <Card as="article" className="border border-line-subtle bg-surface-card p-4 shadow-none transition-colors hover:border-line-default">
      <Flex direction="column" gap={3} className="sm:flex-row sm:items-center sm:justify-between">
        {/* Cột trái: tên phòng, các huy hiệu định danh/trạng thái và thông tin lịch mở phòng */}
        <VStack gap={1}>
          <Flex align="center" gap={2} wrap="wrap">
            <Text className="font-semibold text-fg-primary">{room.roomName}</Text>
            <Badge tone="info" size="sm" className="font-mono">#{room.id}</Badge>
            <Badge tone={room.mode === 'PRACTICE' ? 'info' : 'neutral'} size="sm">{room.mode === 'PRACTICE' ? 'Luyện tập' : 'Thi chính thức'}</Badge>
            {!isPractice ? (
              <Badge tone={roomStatusTone(room.status)} size="sm">{roomStatusLabel(room.status as RoomStatus)}</Badge>
            ) : null}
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
          {monitorAction ? (
            <ButtonLink to={`/teacher/rooms/${room.id}/monitor`} size="sm" variant={monitorAction.variant}>
              {monitorAction.label}
            </ButtonLink>
          ) : null}
          {canEdit ? (
            <ButtonLink to={`/teacher/rooms/${room.id}/edit`} size="sm" variant="ghost">Chỉnh sửa</ButtonLink>
          ) : null}
        </Flex>
      </Flex>
    </Card>
  )
}
