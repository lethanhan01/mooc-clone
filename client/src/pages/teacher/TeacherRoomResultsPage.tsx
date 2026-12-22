/**
 * @file TeacherRoomResultsPage.tsx
 * @route `/teacher/rooms/:roomId/results`
 *
 * Vai trò nghiệp vụ:
 * - Hiển thị bảng điểm và kết quả làm bài tổng hợp của một phòng thi (`room.id`).
 * - Trình bày 4 chỉ số tổng kết (`StatCard`) do Server C11 tính toán trong `data.summary`:
 *   (1) Đã nộp bài (`submittedCount/totalStudents`), (2) Điểm trung bình (`averageScore10`),
 *   (3) Điểm cao nhất (`highestScore10`), (4) Tỉ lệ đạt >= 5 (`passRate`).
 * - Hỗ trợ tìm kiếm theo tên/tài khoản, lọc theo trạng thái và bấm vào từng sinh viên đã nộp
 *   để xem chi tiết từng câu đúng/sai tại `/teacher/rooms/:roomId/results/:attemptId`.
 * - Hỗ trợ xuất toàn bộ bảng điểm ra tệp Excel `.xlsx` (`ket-qua-phong-<id>.xlsx`).
 *
 * API / TanStack Query / Mutation sử dụng:
 * - `useRoomDetailQuery(roomId, { polling: false })` -> lấy tiêu đề phòng thi (tắt polling).
 * - `useRoomResultsQuery(roomId)` -> gọi `ROOM_ADMIN_REQ` (`action: 'results'`) để nhận `{ rows, summary }`.
 *
 * Sự kiện realtime liên quan:
 * - Không đăng ký lắng nghe PUSH broadcast; dữ liệu tải một lần theo TanStack Query.
 */
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Download, ArrowLeft, Users, CheckCircle2, Trophy, BarChart3, Search } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Input'
import { StatCard } from '@/components/ui/StatCard'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/Table'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { gatewayClient, useRoomDetailQuery, useRoomResultsQuery } from '@/api'
import { downloadExcelFile } from '@/utils/excel'
import { formatDateTime } from '@/utils/date'
import { toast } from '@/utils/toast'
import type { Tone } from '@/utils/tone-styles'

type ResultFilterKey = 'all' | 'submitted' | 'abandoned' | 'in_progress' | 'not_started'

const RESULT_FILTERS: Array<{ id: ResultFilterKey; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'submitted', label: 'Đã nộp bài' },
  { id: 'abandoned', label: 'Vắng thi / Vào muộn' },
  { id: 'in_progress', label: 'Đang làm bài' },
  { id: 'not_started', label: 'Chưa vào thi' },
]

const RESULTS_EVENTS = new Set(['EXAM_ENDED', 'FORCE_SUBMIT', 'STUDENT_SUBMITTED'])

/**
 * Từ điển ánh xạ trạng thái nộp bài sang nhãn tiếng Việt hiển thị trên bảng và file Excel.
 */
const ATTEMPT_STATUS_LABEL: Record<string, string> = {
  SUBMITTED: 'Đã nộp',
  AUTO_SUBMITTED: 'Tự động thu bài',
  ABANDONED: 'Vắng thi / Vào muộn',
  IN_PROGRESS: 'Đang làm bài',
  NOT_STARTED: 'Chưa vào thi',
}

/**
 * Từ điển ánh xạ trạng thái nộp bài sang tông màu Badge (trạng thái khác rơi về `'neutral'`).
 */
const ATTEMPT_STATUS_TONE: Record<string, Tone> = {
  SUBMITTED: 'accent',
  AUTO_SUBMITTED: 'accent',
  ABANDONED: 'danger',
  IN_PROGRESS: 'info',
}

/**
 * Trang bảng điểm, 4 chỉ số thống kê tổng kết, danh sách SV bấm xem bài làm và xuất Excel kết quả phòng thi.
 */
export default function TeacherRoomResultsPage() {
  const { roomId = '' } = useParams()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<ResultFilterKey>('all')

  // Tắt polling chi tiết phòng; tự động refetch khi nhận sự kiện đóng phòng hoặc SV nộp bài.
  const { data: room, isLoading: isRoomLoading, refetch: refetchRoom } = useRoomDetailQuery(roomId, { polling: false })
  const { data, isLoading: isResultsLoading, refetch: refetchResults } = useRoomResultsQuery(roomId)

  useEffect(() => {
    const targetId = room?.id ?? Number(roomId)
    if (!Number.isInteger(targetId) || targetId <= 0) return
    return gatewayClient.onBroadcast((raw) => {
      if (!raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string; roomId?: number }
      if (ev.roomId !== undefined && Number(ev.roomId) !== targetId) return
      if (!ev.eventType || !RESULTS_EVENTS.has(ev.eventType)) return
      void refetchResults()
      void refetchRoom()
    })
  }, [room?.id, roomId, refetchResults, refetchRoom])

  if (isRoomLoading || isResultsLoading) return <PageStateCard message="Đang tải bảng điểm phòng thi từ máy chủ..." />
  if (!room) return <PageStateCard message={`Không tìm thấy phòng thi #${roomId}`} backTo="/teacher/rooms" backLabel="Quay lại danh sách" />

  // Chuẩn hóa danh sách dòng điểm và 4 chỉ số thống kê tổng kết từ backend C11.
  const rows = data?.rows ?? []
  const summary = data?.summary ?? { submittedCount: 0, totalStudents: rows.length, averageScore10: 0, highestScore10: 0, passRate: 0 }

  const normalizedQuery = query.trim().toLowerCase()
  const filteredRows = rows.filter((r) => {
    const isSubmitted = r.status === 'SUBMITTED' || r.status === 'AUTO_SUBMITTED'
    if (statusFilter === 'submitted' && !isSubmitted) return false
    if (statusFilter === 'abandoned' && r.status !== 'ABANDONED') return false
    if (statusFilter === 'in_progress' && r.status !== 'IN_PROGRESS') return false
    if (statusFilter === 'not_started' && r.status !== 'NOT_STARTED') return false
    if (!normalizedQuery) return true
    return (
      r.username.toLowerCase().includes(normalizedQuery) ||
      r.displayName.toLowerCase().includes(normalizedQuery) ||
      r.email.toLowerCase().includes(normalizedQuery)
    )
  })

  /**
   * Xuất bảng điểm chi tiết của phòng thi ra tệp Excel `.xlsx` (`ket-qua-phong-<room.id>.xlsx`).
   */
  async function exportExcel() {
    if (!room) return
    try {
      await downloadExcelFile(
        `ket-qua-phong-${room.id}.xlsx`,
        ['STT', 'MSSV / Tài khoản', 'Họ và tên', 'Email', 'Trạng thái', 'Số câu đúng', 'Số câu sai', 'Tổng số câu', 'Điểm (thang 10)', 'Tỉ lệ (%)', 'Thời điểm nộp'],
        rows.map((r, i) => [
          i + 1,
          r.username,
          r.displayName,
          r.email,
          ATTEMPT_STATUS_LABEL[r.status] ?? r.status,
          r.correctCount,
          r.wrongCount,
          r.totalQuestions,
          // Giữ kiểu number thay vì string để giáo viên dùng công thức Excel trực tiếp trên cột điểm/tỉ lệ.
          Number(r.score10.toFixed(2)),
          Number(r.correctPercent.toFixed(1)),
          r.submittedAt ? formatDateTime(r.submittedAt) : '',
        ]),
        { sheetName: `Phong-${room.id}`, colWidths: [6, 18, 24, 28, 18, 14, 12, 14, 16, 12, 22] }
      )
      toast.success(`Đã xuất file Excel (.xlsx) · ${rows.length} thí sinh`)
    } catch {
      toast.error('Không thể xuất file Excel')
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <Heading level={1} className="text-xl font-extrabold sm:text-2xl">Bảng điểm &amp; Kết quả · #{room.id}</Heading>
          <Text size="sm" tone="muted">{room.name} · {rows.length} thí sinh · Bấm vào sinh viên đã nộp để xem từng câu đúng/sai</Text>
        </div>
        <div className="flex flex-wrap gap-2">
          <ButtonLink to="/teacher/rooms" variant="outline" size="sm" leftIcon={<ArrowLeft size={14} />}>Danh sách phòng</ButtonLink>
          <Button type="button" variant="outline" size="sm" leftIcon={<Download size={14} />} onClick={() => void exportExcel()}>Xuất Excel (.xlsx)</Button>
          <ButtonLink to={`/teacher/rooms/${room.id}/monitor`} variant="ghost" size="sm">Giám sát</ButtonLink>
        </div>
      </header>
      {/* 4 chỉ số tổng kết phòng thi (chỉ hiển thị khi có ít nhất 1 thí sinh trong kết quả) */}
      {rows.length > 0 && (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Thống kê kết quả">
          <StatCard label="Đã nộp bài" value={`${summary.submittedCount}/${summary.totalStudents}`} icon={<Users size={20} />} />
          <StatCard label="Điểm trung bình" value={summary.averageScore10.toFixed(2)} icon={<BarChart3 size={20} />} />
          <StatCard label="Điểm cao nhất" value={summary.highestScore10.toFixed(1)} icon={<Trophy size={20} />} />
          <StatCard label="Tỉ lệ đạt (≥5)" value={`${summary.passRate}%`} icon={<CheckCircle2 size={20} />} />
        </section>
      )}
      {/* Bảng điểm chi tiết từng thí sinh; bấm vào sinh viên đã nộp để mở chi tiết câu đúng/sai */}
      <Card as="section" className="space-y-4 overflow-x-auto rounded-2xl border-line-subtle bg-surface p-4 shadow-card sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Lọc theo trạng thái làm bài">
            {RESULT_FILTERS.map((f) => (
              <Button key={f.id} type="button" size="sm" variant={statusFilter === f.id ? 'primary' : 'outline'} onClick={() => setStatusFilter(f.id)}>
                {f.label}
              </Button>
            ))}
          </div>
          <div className="w-full sm:w-72">
            <Input
              id="results-student-search"
              aria-label="Tìm sinh viên trong bảng điểm"
              placeholder="Tìm tên, tài khoản hoặc email..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              leftIcon={<Search size={14} />}
              className="h-9"
            />
          </div>
        </div>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>#</TableHead>
              <TableHead>Tài khoản</TableHead>
              <TableHead>Họ và tên</TableHead>
              <TableHead className="text-center">Trạng thái</TableHead>
              <TableHead className="text-right">Đúng</TableHead>
              <TableHead className="text-right">Sai</TableHead>
              <TableHead className="text-right">Điểm (10)</TableHead>
              <TableHead className="text-right">Thời điểm nộp</TableHead>
              <TableHead className="text-right">Chi tiết</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredRows.map((r, i) => {
              const isSubmitted = (r.status === 'SUBMITTED' || r.status === 'AUTO_SUBMITTED') && Boolean(r.attemptId && r.attemptId > 0)
              const isAbandoned = r.status === 'ABANDONED'
              const isGraded = isSubmitted || isAbandoned
              const detailHref = isSubmitted ? `/teacher/rooms/${room.id}/results/${r.attemptId}` : ''
              return (
                <TableRow key={r.userId} className={isSubmitted ? 'cursor-pointer hover:bg-surface-card-hover' : undefined} onClick={isSubmitted ? () => navigate(detailHref) : undefined}>
                  <TableCell>{i + 1}</TableCell>
                  <TableCell className="font-mono text-sm">{r.username}</TableCell>
                  <TableCell className="font-medium">{r.displayName}</TableCell>
                  <TableCell className="text-center">
                    <Badge tone={ATTEMPT_STATUS_TONE[r.status] ?? 'neutral'} size="sm">{ATTEMPT_STATUS_LABEL[r.status] ?? r.status}</Badge>
                  </TableCell>
                  <TableCell className="text-right">{isGraded && r.totalQuestions > 0 ? `${r.correctCount}/${r.totalQuestions}` : '—'}</TableCell>
                  <TableCell className={`text-right ${isSubmitted && r.wrongCount > 0 ? 'font-semibold text-status-danger-fg' : 'text-fg-muted'}`}>
                    {isGraded && r.totalQuestions > 0 ? r.wrongCount : '—'}
                  </TableCell>
                  <TableCell className={`text-right font-bold ${isAbandoned ? 'text-status-danger-fg' : 'text-action-primary'}`}>
                    {isGraded && r.totalQuestions > 0 ? r.score10.toFixed(1) : '—'}
                  </TableCell>
                  <TableCell className="text-right text-xs text-fg-muted">{r.submittedAt ? formatDateTime(r.submittedAt) : '—'}</TableCell>
                  <TableCell className="text-right">
                    {isSubmitted ? (
                      <ButtonLink to={detailHref} variant="outline" size="sm" onClick={(e) => e.stopPropagation()}>Xem bài làm</ButtonLink>
                    ) : (
                      <span className="text-xs text-fg-muted">{isAbandoned ? 'Không tham gia' : 'Chưa nộp'}</span>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        {rows.length === 0 ? (
          <Text size="sm" tone="muted" className="py-8 text-center">Chưa có bài thi hoặc thí sinh nào được ghi nhận cho phòng này</Text>
        ) : filteredRows.length === 0 ? (
          <Text size="sm" tone="muted" className="py-8 text-center">Không tìm thấy sinh viên phù hợp bộ lọc</Text>
        ) : null}
      </Card>
    </div>
  )
}
