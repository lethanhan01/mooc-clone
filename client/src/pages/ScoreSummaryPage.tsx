/**
 * @file ScoreSummaryPage.tsx
 * @route `/student/scores` và `/teacher/scores`
 * @description Trang hiển thị Bảng điểm tổng hợp theo từng môn học trong học kỳ hiện tại
 * (`is_current = 1`, chỉ tính phòng thi chính thức `EXAM` đã kết thúc và có điểm).
 *
 * Luồng giao tiếp & trạng thái:
 * - Query sử dụng: `useScoreSummaryQuery()` -> gửi `ROOM_LIST_REQ` (`0x10`, `type: 'score-summary'`).
 * - Phân quyền dữ liệu tại Server C11: Sinh viên chỉ nhận điểm của chính mình;
 *   Giáo viên nhận toàn bộ sinh viên (giao diện hiện thêm cột "Sinh viên").
 * - Không có bộ lọc hay nút xuất Excel để giữ màn hình gọn nhẹ.
 */
import { Card } from '@/components/ui/Card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/Table'
import { Heading, Text } from '@/components/ui/Typography'
import { useScoreSummaryQuery } from '@/api'
import { useAuthStore } from '@/store'

/**
 * Component trang Bảng điểm tổng hợp dùng chung cho cả Giáo viên và Sinh viên.
 *
 * @returns Tiêu đề trang và bảng tổng hợp theo cặp `(môn học, sinh viên)`
 * (tự ẩn cột Sinh viên khi người xem là học sinh).
 */
export default function ScoreSummaryPage() {
  // Xác định vai trò để quyết định hiển thị cột thông tin sinh viên.
  const isTeacher = useAuthStore((s) => s.user?.roles?.includes('teacher') ?? false)
  // Tải bảng điểm tổng hợp học kỳ hiện tại từ máy chủ C11.
  const { data, isLoading, isError } = useScoreSummaryQuery()
  const items = data?.items ?? []

  return (
    <div className="space-y-4">
      <header>
        <Heading level={1} className="text-lg font-bold">Bảng điểm tổng hợp</Heading>
        <Text size="sm" tone="muted">Học kỳ hiện tại — điểm trung bình từng môn đã kết thúc</Text>
      </header>

      {/* Khối hiển thị trạng thái tải / lỗi / rỗng hoặc bảng điểm theo môn. */}
      <Card as="section" className="overflow-x-auto border border-line-subtle bg-surface-card p-0 shadow-none">
        {isLoading ? (
          <div className="p-6 text-center"><Text size="sm" tone="muted">Đang tải bảng điểm...</Text></div>
        ) : isError ? (
          <div className="p-6 text-center"><Text size="sm" tone="danger">Không thể tải bảng điểm.</Text></div>
        ) : items.length === 0 ? (
          <div className="p-6 text-center"><Text size="sm" tone="muted">Chưa có bài thi nào kết thúc trong học kỳ hiện tại.</Text></div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Học kỳ</TableHead>
                <TableHead>Môn học</TableHead>
                {isTeacher && <TableHead>Sinh viên</TableHead>}
                <TableHead>Số bài</TableHead>
                <TableHead>Điểm TB</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((it) => (
                <TableRow key={`${it.subjectId}-${it.userId}`}>
                  <TableCell>{it.semesterCode}</TableCell>
                  <TableCell>
                    <div className="font-medium">{it.subjectCode}</div>
                    <div className="text-xs text-fg-muted">{it.subjectName}</div>
                  </TableCell>
                  {isTeacher && (
                    <TableCell>
                      <div className="font-medium">{it.displayName}</div>
                      <div className="font-mono text-xs text-fg-muted">{it.username}</div>
                    </TableCell>
                  )}
                  <TableCell>{it.examCount}</TableCell>
                  <TableCell className="font-bold text-action-accent">{it.avgScore10.toFixed(2)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  )
}
