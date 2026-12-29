/**
 * @file HonorRollPage.tsx
 * @route `/student/honor-roll` và `/teacher/honor-roll`
 * @description Trang hiển thị Bảng vinh danh Top 5 sinh viên có điểm trung bình cao nhất
 * trong học kỳ hiện tại (`is_current = 1`).
 *
 * Luồng giao tiếp & trạng thái:
 * - Query sử dụng: `useHonorRollQuery()` -> gửi `ROOM_LIST_REQ` (`0x10`, `type: 'honor-roll'`).
 * - Công thức điểm: do Server C11 tính trung bình cộng của điểm trung bình từng môn `EXAM`
 *   đã kết thúc (`ENDED`), xếp hạng giảm dần và giới hạn tối đa 5 sinh viên.
 * - Sự kiện realtime: không đăng ký broadcast/push.
 */
import { Trophy } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/Table'
import { Heading, Text } from '@/components/ui/Typography'
import { useHonorRollQuery } from '@/api'

/**
 * Component trang Bảng vinh danh Top 5 dùng chung cho cả Giáo viên và Sinh viên.
 *
 * @returns Tiêu đề trang kèm bảng 5 cột (Hạng, MSSV, Họ và tên, Số môn, Điểm TB)
 * hoặc trạng thái đang tải / lỗi / chưa có dữ liệu.
 */
export default function HonorRollPage() {
  // Nạp danh sách Top 5 học kỳ hiện tại từ máy chủ C11.
  const { data, isLoading, isError } = useHonorRollQuery()
  const items = data?.items ?? []

  return (
    <div className="space-y-4">
      <header>
        <Heading level={1} className="flex items-center gap-2 text-lg font-bold">
          <Trophy size={20} className="text-action-accent" />
          Bảng vinh danh Top 5
        </Heading>
        <Text size="sm" tone="muted">
          Học kỳ hiện tại — trung bình cộng điểm trung bình các môn đã thi
        </Text>
      </header>

      {/* Khối hiển thị trạng thái tải / lỗi / rỗng hoặc bảng xếp hạng Top 5. */}
      <Card as="section" className="overflow-x-auto border border-line-subtle bg-surface-card p-0 shadow-none">
        {isLoading ? (
          <div className="p-6 text-center"><Text size="sm" tone="muted">Đang tải bảng vinh danh...</Text></div>
        ) : isError ? (
          <div className="p-6 text-center"><Text size="sm" tone="danger">Không thể tải bảng vinh danh.</Text></div>
        ) : items.length === 0 ? (
          <div className="p-6 text-center"><Text size="sm" tone="muted">Chưa có dữ liệu điểm thi học kỳ hiện tại.</Text></div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Hạng</TableHead>
                <TableHead>MSSV</TableHead>
                <TableHead>Họ và tên</TableHead>
                <TableHead>Số môn</TableHead>
                <TableHead>Điểm TB</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.userId}>
                  <TableCell className="font-bold">#{item.rank}</TableCell>
                  <TableCell className="font-mono text-sm">{item.username}</TableCell>
                  <TableCell className="font-medium">{item.displayName}</TableCell>
                  <TableCell>{item.subjectCount}</TableCell>
                  <TableCell className="font-bold text-action-accent">{item.avgScore10.toFixed(2)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  )
}
