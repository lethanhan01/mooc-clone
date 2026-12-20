/**
 * @file StudentDashboardPage.tsx
 * @route `/student/dashboard` (và là đích điều hướng mặc định của `/student`, `/exams`, `/practice`).
 * Nằm trong `ProtectedRoute(allowedRoles=['student'])` + `DashboardLayout`.
 * @description Trang tổng quan khóa học / danh sách phòng thi dành cho học sinh.
 * Hiển thị toàn bộ phòng thi và phòng luyện tập mà máy chủ trả về cho tài khoản hiện tại.
 *
 * Luồng giao tiếp & trạng thái:
 * - Query sử dụng:
 *   1. `useRoomsListQuery()` -> gửi `ROOM_LIST_REQ` (`0x10`) lấy danh sách `RoomSummaryDto[]`.
 *   2. `useAcademicCatalogQuery()` -> gửi `BANK_LIST_REQ` (`0x30`, `type: 'semesters-subjects'`)
 *      để tra cứu thông tin môn học/khoa theo `room.subjectId`.
 * - Lưu ý thực tế mã nguồn: trang hiện **không** có ô tìm kiếm/lọc cục bộ và **không**
 *   đăng ký `gatewayClient.onBroadcast(...)` trực tiếp; việc làm mới dữ liệu dựa trên
 *   cơ chế cache/refetch của TanStack Query (khi quay lại trang hoặc khi mutation gọi `invalidateQueries`).
 */
import { History } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Heading, Text } from '@/components/ui/Typography'
import { ButtonLink } from '@/components/ui/Button'
import { CourseCard } from '@/components/student/CourseCard'
import { useAcademicCatalogQuery, useRoomsListQuery } from '@/api'
import { useAuthStore } from '@/store'
import { formatDateTime } from '@/utils/date'
import { roomStatusLabel } from '@/utils/room-status'

/**
 * Component trang chủ dành cho học sinh ("Khóa học của tôi").
 *
 * @returns Danh sách các thẻ `CourseCard` tương ứng với từng phòng thi/luyện tập,
 * kèm nút chuyển sang trang Lịch sử làm bài (`/student/history`).
 *
 * Phân loại trạng thái & điều hướng:
 * - Nếu `room.status` (chữ hoa) là `'ENDED'` hoặc `'CANCELLED'` -> coi là đã kết thúc (`ended = true`),
 *   bấm vào thẻ sẽ mở `/student/history` để xem lại lịch sử.
 * - Các trạng thái còn lại (`WAITING`, `RUNNING`...) -> mở phòng chờ `/student/rooms/${room.id}/waiting`.
 */
export default function StudentDashboardPage() {
  // Lấy thông tin học sinh đang đăng nhập để hiển thị lời chào
  const user = useAuthStore((s) => s.user)
  // Tải danh sách phòng thi/luyện tập từ máy chủ qua TanStack Query
  const { data: rooms = [], isLoading } = useRoomsListQuery()
  // Tải danh mục học vụ (học kỳ & môn học) để ghép khoa/mã môn vào mô tả thẻ phòng
  const { data: catalog } = useAcademicCatalogQuery()

  // Mảng môn học dự phòng rỗng khi `catalog` chưa tải xong
  const subjects = catalog?.subjects ?? []

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Tiêu đề trang, lời chào cá nhân hóa và lối tắt sang lịch sử làm bài */}
      <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Heading level={1} className="text-2xl font-bold text-fg-primary">
            Khóa học của tôi
          </Heading>
          <Text size="sm" tone="muted">
            Xin chào {user?.fullName || user?.username || ''} — các kỳ thi trực tuyến từ máy chủ
          </Text>
        </div>
        <ButtonLink to="/student/history" variant="outline" size="sm" leftIcon={<History size={14} />}>
          Lịch sử
        </ButtonLink>
      </header>

      {/* Phân nhánh 3 trạng thái hiển thị: đang tải -> rỗng -> danh sách phòng thi */}
      {isLoading ? (
        <Card as="section" className="border border-line-subtle bg-surface-card p-6 text-center shadow-none">
          <Text tone="muted">Đang tải danh sách phòng thi từ máy chủ...</Text>
        </Card>
      ) : rooms.length === 0 ? (
        <Card as="section" className="border border-line-subtle bg-surface-card p-6 text-center shadow-none">
          <Text tone="muted">Hiện chưa có phòng thi nào được mở.</Text>
        </Card>
      ) : (
        <ul className="m-0 list-none space-y-4 p-0">
          {rooms.map((room) => {
            // Ghép môn học theo `subjectId` để hiển thị tên khoa, mã môn và tên môn
            const subject = subjects.find((s) => s.id === room.subjectId)
            // Chuẩn hóa chữ hoa để so sánh trạng thái không phân biệt hoa/thường
            const upperStatus = room.status.toUpperCase()
            // Phân loại phòng đã đóng (đã kết thúc hoặc đã hủy)
            const ended = upperStatus === 'ENDED' || upperStatus === 'CANCELLED'
            return (
              <li key={room.id}>
                {/* Thẻ phòng: hiển thị chế độ (Luyện tập / Thi chính thức), khung giờ và trạng thái tiếng Việt;
                    phòng đã đóng trỏ về `/student/history`, phòng chưa đóng trỏ vào phòng chờ */}
                <CourseCard
                  title={room.roomName}
                  department={subject?.department ?? ''}
                  code={`#${room.id}${subject ? ` · ${subject.code} (${subject.name})` : room.topic ? ` · ${room.topic}` : ''} · ${formatDateTime(room.startsAt)} – ${formatDateTime(room.endsAt)}`}
                  statusLabel={`${room.mode === 'PRACTICE' ? 'Luyện tập (làm nhiều lần)' : 'Thi chính thức'} · ${roomStatusLabel(room.status)}`}
                  ended={ended}
                  href={ended ? '/student/history' : `/student/rooms/${room.id}/waiting`}
                />
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
