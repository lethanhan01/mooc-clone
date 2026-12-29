/**
 * @file HonorRollPage.tsx
 * @route `/student/honor-roll`
 * @description Trang hiển thị Bảng vinh danh Top 5 sinh viên có điểm trung bình cao nhất
 * kèm dãy tag lọc theo từng học kỳ hoặc xem tất cả học kỳ.
 *
 * Luồng giao tiếp & trạng thái:
 * - Query sử dụng: `useHonorRollQuery(activeFilter)` -> gửi `ROOM_LIST_REQ` (`0x10`, `type: 'honor-roll'`,
 *   tùy chọn `semesterId`).
 * - Công thức điểm: do Server C11 tính trung bình cộng của điểm trung bình từng môn `EXAM`
 *   đã kết thúc (`ENDED`), xếp hạng giảm dần và giới hạn tối đa 5 sinh viên.
 */
import { useEffect, useState } from 'react'
import { Trophy } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/Table'
import { Heading, Text } from '@/components/ui/Typography'
import { useHonorRollQuery } from '@/api'

type SemesterFilter = 'ALL' | number

/**
 * Component trang Bảng vinh danh Top 5 chỉ dành cho Sinh viên.
 *
 * @returns Tiêu đề trang, dãy tag lọc theo học kỳ và bảng 5 cột (Hạng, Tên đăng nhập, Họ và tên, Số môn, Điểm TB).
 */
export default function HonorRollPage() {
  const [selectedSemester, setSelectedSemester] = useState<SemesterFilter | null>(null)
  const activeFilter: SemesterFilter = selectedSemester ?? 'ALL'

  // Nạp danh sách học kỳ và Top 5 theo học kỳ đang chọn từ máy chủ C11.
  const { data, isLoading, isError } = useHonorRollQuery(activeFilter)
  const semesters = data?.semesters ?? []
  const items = data?.items ?? []

  // Mặc định chọn học kỳ hiện tại (isCurrent = true) ngay khi nạp danh sách học kỳ lần đầu.
  useEffect(() => {
    if (selectedSemester !== null || semesters.length === 0) return
    const current = semesters.find((s) => s.isCurrent)
    setSelectedSemester(current ? current.id : 'ALL')
  }, [selectedSemester, semesters])

  const currentSemObj = typeof activeFilter === 'number' ? semesters.find((s) => s.id === activeFilter) : undefined
  const subtitle = currentSemObj
    ? `Học kỳ ${currentSemObj.code}${currentSemObj.isCurrent ? ' (Hiện tại)' : ''} — trung bình cộng điểm trung bình các môn đã thi`
    : 'Tất cả học kỳ — trung bình cộng điểm trung bình các môn đã thi'

  return (
    <div className="space-y-4">
      <header>
        <Heading level={1} className="flex items-center gap-2 text-lg font-bold">
          <Trophy size={20} className="text-action-accent" />
          Bảng vinh danh Top 5
        </Heading>
        <Text size="sm" tone="muted">{subtitle}</Text>
      </header>

      {/* Dãy tag lọc theo từng học kỳ (kèm tùy chọn xem tất cả). */}
      {semesters.length > 0 && (
        <div role="tablist" aria-label="Lọc bảng vinh danh theo học kỳ" className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            role="tab"
            size="sm"
            aria-selected={activeFilter === 'ALL'}
            variant={activeFilter === 'ALL' ? 'primary' : 'outline'}
            onClick={() => setSelectedSemester('ALL')}
          >
            Tất cả
          </Button>
          {semesters.map((sem) => (
            <Button
              key={sem.id}
              type="button"
              role="tab"
              size="sm"
              aria-selected={activeFilter === sem.id}
              variant={activeFilter === sem.id ? 'primary' : 'outline'}
              onClick={() => setSelectedSemester(sem.id)}
            >
              {sem.code}{sem.isCurrent ? ' · Hiện tại' : ''}
            </Button>
          ))}
        </div>
      )}

      {/* Khối hiển thị trạng thái tải / lỗi / rỗng hoặc bảng xếp hạng Top 5. */}
      <Card as="section" className="overflow-x-auto border border-line-subtle bg-surface-card p-0 shadow-none">
        {isLoading ? (
          <div className="p-6 text-center"><Text size="sm" tone="muted">Đang tải bảng vinh danh...</Text></div>
        ) : isError ? (
          <div className="p-6 text-center"><Text size="sm" tone="danger">Không thể tải bảng vinh danh.</Text></div>
        ) : items.length === 0 ? (
          <div className="p-6 text-center"><Text size="sm" tone="muted">Chưa có dữ liệu điểm thi phù hợp.</Text></div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Hạng</TableHead>
                <TableHead>Tên đăng nhập</TableHead>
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
