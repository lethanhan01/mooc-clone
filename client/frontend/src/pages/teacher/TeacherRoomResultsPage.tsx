import { useParams } from 'react-router-dom'
import { Download, ArrowLeft, Users, CheckCircle2, Trophy, BarChart3 } from 'lucide-react'
import {
  Badge,
  Card,
  StatCard,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '@/components/ui/data-display'
import { Button, ButtonLink } from '@/components/ui/actions'
import { Heading, Text } from '@/components/ui/typography'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { useRoomDetailQuery, useRoomResultsQuery } from '@/hooks/queries'
import { buildUtf8BomCsv, downloadCsvFile } from '@/utils/csv'
import { formatDateTime } from '@/utils/date'
import { toast } from '@/lib/toast'

const ATTEMPT_STATUS_LABEL: Record<string, string> = {
  SUBMITTED: 'Đã nộp',
  AUTO_SUBMITTED: 'Tự động thu bài',
  IN_PROGRESS: 'Đang làm bài',
  NOT_STARTED: 'Chưa vào thi',
}

export default function TeacherRoomResultsPage() {
  const { roomId = '' } = useParams()
  const { data: room, isLoading: isRoomLoading } = useRoomDetailQuery(roomId, { polling: false })
  const { data: rows = [], isLoading: isResultsLoading } = useRoomResultsQuery(roomId)

  if (isRoomLoading || isResultsLoading) {
    return <PageStateCard message="Đang tải bảng điểm phòng thi từ máy chủ..." />
  }

  if (!room) {
    return (
      <PageStateCard
        message={`Không tìm thấy phòng thi với mã ${roomId}`}
        backTo="/teacher/rooms"
        backLabel="Quay lại danh sách"
      />
    )
  }

  function exportCsv() {
    if (!room) return
    const csv = buildUtf8BomCsv(
      [
        'STT',
        'MSSV / Tài khoản',
        'Họ và tên',
        'Email',
        'Trạng thái',
        'Số câu đúng',
        'Tổng số câu',
        'Điểm (thang 10)',
        'Tỉ lệ (%)',
        'Thời điểm nộp',
      ],
      rows.map((r, i) => [
        i + 1,
        r.username,
        r.displayName,
        r.email,
        ATTEMPT_STATUS_LABEL[r.status] ?? r.status,
        r.correctCount,
        r.totalQuestions,
        r.score10.toFixed(2),
        r.correctPercent.toFixed(1),
        r.submittedAt ? formatDateTime(r.submittedAt) : '',
      ])
    )
    downloadCsvFile(`ket-qua-${room.roomCode}.csv`, csv)
    toast.success(`Đã xuất CSV (UTF-8 BOM cho Excel) · ${rows.length} thí sinh`)
  }

  return (
    /* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Page stack] */
    <div className="space-y-6">
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Title] */}
        <div>
          <Heading level={1} className="text-xl font-extrabold sm:text-2xl">
            Bảng điểm & Kết quả · {room.roomCode}
          </Heading>
          <Text size="sm" tone="muted">
            {room.name} · {rows.length} thí sinh
          </Text>
        </div>
        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Actions] */}
        <div className="flex flex-wrap gap-2">
          <ButtonLink to="/teacher/rooms" variant="outline" size="sm" leftIcon={<ArrowLeft size={14} />}>
            Danh sách phòng
          </ButtonLink>
          <Button type="button" variant="outline" size="sm" leftIcon={<Download size={14} />} onClick={exportCsv}>
            Xuất CSV (Excel)
          </Button>
          <ButtonLink to={`/teacher/rooms/${room.roomCode}/monitor`} variant="ghost" size="sm">
            Giám sát
          </ButtonLink>
        </div>
      </header>

      {rows.length > 0 ? (() => {
        const submitted = rows.filter((r) => r.status === 'SUBMITTED' || r.status === 'AUTO_SUBMITTED')
        const avg = submitted.length > 0
          ? submitted.reduce((sum, r) => sum + r.score10, 0) / submitted.length
          : 0
        const maxScore = submitted.length > 0 ? Math.max(...submitted.map((r) => r.score10)) : 0
        const passRate = submitted.length > 0
          ? Math.round((submitted.filter((r) => r.score10 >= 5).length * 100) / submitted.length)
          : 0
        return (
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Thống kê kết quả">
            <StatCard label="Đã nộp bài" value={`${submitted.length}/${rows.length}`} icon={<Users size={20} />} />
            <StatCard label="Điểm trung bình" value={avg.toFixed(2)} icon={<BarChart3 size={20} />} />
            <StatCard label="Điểm cao nhất" value={maxScore.toFixed(1)} icon={<Trophy size={20} />} />
            <StatCard label="Tỉ lệ đạt (≥5)" value={`${passRate}%`} icon={<CheckCircle2 size={20} />} />
          </section>
        )
      })() : null}

      <Card as="section" className="overflow-x-auto rounded-2xl border-line-subtle bg-surface p-4 shadow-card sm:p-6">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>#</TableHead>
              <TableHead>Tài khoản</TableHead>
              <TableHead>Họ và tên</TableHead>
              <TableHead className="text-center">Trạng thái</TableHead>
              <TableHead className="text-right">Đúng</TableHead>
              <TableHead className="text-right">Điểm (10)</TableHead>
              <TableHead className="text-right">Thời điểm nộp</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={r.userId}>
                <TableCell>{i + 1}</TableCell>
                <TableCell className="font-mono text-sm">{r.username}</TableCell>
                <TableCell className="font-medium">{r.displayName}</TableCell>
                <TableCell className="text-center">
                  <Badge
                    tone={
                      r.status === 'SUBMITTED' || r.status === 'AUTO_SUBMITTED'
                        ? 'accent'
                        : r.status === 'IN_PROGRESS'
                          ? 'info'
                          : 'neutral'
                    }
                    size="sm"
                  >
                    {ATTEMPT_STATUS_LABEL[r.status] ?? r.status}
                  </Badge>
                </TableCell>
                <TableCell className="text-right">
                  {r.totalQuestions > 0 ? `${r.correctCount}/${r.totalQuestions}` : '—'}
                </TableCell>
                <TableCell className="text-right font-bold text-action-primary">
                  {r.totalQuestions > 0 ? r.score10.toFixed(1) : '—'}
                </TableCell>
                <TableCell className="text-right text-xs text-fg-muted">
                  {r.submittedAt ? formatDateTime(r.submittedAt) : '—'}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {rows.length === 0 ? (
          <Text size="sm" tone="muted" className="py-8 text-center">
            Chưa có bài thi hoặc thí sinh nào được ghi nhận cho phòng này
          </Text>
        ) : null}
      </Card>
    </div>
  )
}
