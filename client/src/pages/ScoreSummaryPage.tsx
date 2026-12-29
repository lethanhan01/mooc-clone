/**
 * @file ScoreSummaryPage.tsx
 * @route `/student/scores`
 * @description Trang hiển thị Bảng điểm tổng hợp theo từng môn học kèm tag lọc theo học kỳ
 * (chỉ tính phòng thi chính thức `EXAM` đã kết thúc và có điểm).
 *
 * Luồng giao tiếp & trạng thái:
 * - Query sử dụng: `useScoreSummaryQuery()` -> gửi `ROOM_LIST_REQ` (`0x10`, `type: 'score-summary'`).
 * - Chỉ dành cho Sinh viên; Server C11 lọc `u.id = uid` để trả điểm của chính sinh viên đó
 *   cùng danh sách học kỳ để lọc nhanh bằng tag.
 */
import { useEffect, useMemo, useState } from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/Table'
import { Heading, Text } from '@/components/ui/Typography'
import { useScoreSummaryQuery } from '@/api'

type SemesterFilter = 'ALL' | number

/**
 * Component trang Bảng điểm tổng hợp chỉ dành cho Sinh viên.
 *
 * @returns Tiêu đề trang, dãy tag lọc theo học kỳ và bảng điểm trung bình theo từng môn.
 */
export default function ScoreSummaryPage() {
  // Tải bảng điểm tổng hợp mọi học kỳ + danh sách học kỳ từ máy chủ C11.
  const { data, isLoading, isError } = useScoreSummaryQuery()
  const items = data?.items ?? []
  const semesters = useMemo(() => {
    if (data?.semesters && data.semesters.length > 0) return data.semesters
    const map = new Map<number, { id: number; code: string; isCurrent: boolean }>()
    for (const it of items) {
      if (!map.has(it.semesterId)) {
        map.set(it.semesterId, { id: it.semesterId, code: it.semesterCode, isCurrent: it.isCurrent })
      }
    }
    return Array.from(map.values())
  }, [data?.semesters, items])

  const [selectedSemester, setSelectedSemester] = useState<SemesterFilter | null>(null)

  // Mặc định chọn học kỳ hiện tại (isCurrent = true) ngay khi nạp dữ liệu xong.
  useEffect(() => {
    if (selectedSemester !== null || semesters.length === 0) return
    const current = semesters.find((s) => s.isCurrent)
    setSelectedSemester(current ? current.id : 'ALL')
  }, [selectedSemester, semesters])

  const activeFilter: SemesterFilter = selectedSemester ?? 'ALL'

  const countBySemester = useMemo(() => {
    const counts = new Map<number, number>()
    for (const it of items) counts.set(it.semesterId, (counts.get(it.semesterId) ?? 0) + 1)
    return counts
  }, [items])

  const visibleItems = useMemo(
    () => (activeFilter === 'ALL' ? items : items.filter((it) => it.semesterId === activeFilter)),
    [items, activeFilter],
  )

  return (
    <div className="space-y-4">
      <header>
        <Heading level={1} className="text-lg font-bold">Bảng điểm tổng hợp</Heading>
        <Text size="sm" tone="muted">Điểm trung bình từng môn đã kết thúc theo học kỳ</Text>
      </header>

      {/* Dãy tag lọc nhanh theo từng học kỳ (kèm tùy chọn xem tất cả). */}
      {semesters.length > 0 && (
        <div role="tablist" aria-label="Lọc bảng điểm theo học kỳ" className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            role="tab"
            size="sm"
            aria-selected={activeFilter === 'ALL'}
            variant={activeFilter === 'ALL' ? 'primary' : 'outline'}
            onClick={() => setSelectedSemester('ALL')}
          >
            Tất cả ({items.length})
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
              {sem.code}{sem.isCurrent ? ' · Hiện tại' : ''} ({countBySemester.get(sem.id) ?? 0})
            </Button>
          ))}
        </div>
      )}

      {/* Khối hiển thị trạng thái tải / lỗi / rỗng hoặc bảng điểm theo môn. */}
      <Card as="section" className="overflow-x-auto border border-line-subtle bg-surface-card p-0 shadow-none">
        {isLoading ? (
          <div className="p-6 text-center"><Text size="sm" tone="muted">Đang tải bảng điểm...</Text></div>
        ) : isError ? (
          <div className="p-6 text-center"><Text size="sm" tone="danger">Không thể tải bảng điểm.</Text></div>
        ) : visibleItems.length === 0 ? (
          <div className="p-6 text-center"><Text size="sm" tone="muted">Chưa có bài thi nào kết thúc trong học kỳ này.</Text></div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Học kỳ</TableHead>
                <TableHead>Môn học</TableHead>
                <TableHead>Số bài</TableHead>
                <TableHead>Điểm TB</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleItems.map((it) => (
                <TableRow key={`${it.semesterId}-${it.subjectId}-${it.userId}`}>
                  <TableCell>
                    <Badge tone={it.isCurrent ? 'accent' : 'neutral'} size="sm">
                      {it.semesterCode}{it.isCurrent ? ' · Hiện tại' : ''}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="font-medium">{it.subjectCode}</div>
                    <div className="text-xs text-fg-muted">{it.subjectName}</div>
                  </TableCell>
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
