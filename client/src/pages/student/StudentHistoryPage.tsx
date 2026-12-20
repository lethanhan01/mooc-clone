/**
 * @file StudentHistoryPage.tsx
 * @route `/student/history` (đồng thời `/history` redirect về đây).
 * Nằm trong `ProtectedRoute(allowedRoles=['student'])` + `DashboardLayout`.
 * @description Trang container hiển thị lịch sử tất cả các bài thi chính thức và bài luyện tập
 * mà học sinh đang đăng nhập đã thực hiện.
 *
 * Luồng giao tiếp & trạng thái:
 * - Query sử dụng: `useMyAttemptsQuery()` -> gửi `ROOM_LIST_REQ` (`0x10`, `type: 'my-attempts'`)
 *   và gắn khóa cache theo `userId` (`queryKeys.attempts.list(userId)`).
 * - Lưu ý thực tế mã nguồn: trang hiện **chưa** có bộ lọc/ô tìm kiếm theo chế độ hay tên bài;
 *   toàn bộ mảng `data.items` được truyền trực tiếp xuống `StudentHistoryTable` để hiển thị.
 * - Sự kiện realtime: trang này không đăng ký lắng nghe broadcast/push nào.
 */
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Flex, VStack } from '@/components/ui/Layout'
import { Heading, Text } from '@/components/ui/Typography'
import { useMyAttemptsQuery } from '@/api'
import { StudentHistoryTable } from './StudentHistoryTable'

/**
 * Component trang Lịch sử làm bài của học sinh.
 *
 * @returns Tiêu đề trang, banner lỗi kèm nút "Thử lại" (nếu truy vấn thất bại)
 * và bảng lịch sử `StudentHistoryTable`.
 */
export default function StudentHistoryPage() {
  // Gọi query lấy danh sách lượt làm bài của tài khoản đang đăng nhập
  const { data, isLoading, isError, refetch } = useMyAttemptsQuery()
  // Trích xuất mảng `items`, fallback sang mảng rỗng khi dữ liệu chưa sẵn sàng
  const attempts = data?.items ?? []

  return (
    <VStack as="section" gap={6}>
      {/* Tiêu đề trang và mô tả ngắn */}
      <VStack as="header" gap={1}>
        <Heading level={1} size="lg">Lịch sử làm bài</Heading>
        <Text tone="muted" size="sm">Danh sách các bài thi và bài luyện tập đã thực hiện</Text>
      </VStack>

      {/* Khối báo lỗi khi tải lịch sử thất bại; bấm "Thử lại" gọi lại `refetch()` */}
      {isError ? (
        <Card as="section" className="border-status-danger-border bg-status-danger-bg">
          <Flex align="center" justify="between" wrap="wrap" gap={3}>
            <Text size="sm" className="font-medium text-status-danger-fg">Không thể tải dữ liệu lịch sử làm bài từ máy chủ.</Text>
            <Button size="sm" variant="outline" onClick={() => void refetch()}>Thử lại</Button>
          </Flex>
        </Card>
      ) : null}

      {/* Truyền dữ liệu thô và cờ `isLoading` xuống bảng hiển thị chi tiết */}
      <StudentHistoryTable rows={attempts} isLoading={isLoading} />
    </VStack>
  )
}
