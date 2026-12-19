import { useParams } from 'react-router-dom'
import { Download, ArrowLeft, Users, CheckCircle2, Trophy, BarChart3 } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { StatCard } from '@/components/ui/StatCard'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/Table'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { useRoomDetailQuery, useRoomResultsQuery } from '@/api'
import { downloadExcelFile } from '@/utils/excel'
import { formatDateTime } from '@/utils/date'
import { toast } from '@/utils/toast'
import type { Tone } from '@/utils/tone-styles'

const ATTEMPT_STATUS_LABEL: Record<string, string> = {
  SUBMITTED: 'Đã nộp', AUTO_SUBMITTED: 'Tự động thu bài', IN_PROGRESS: 'Đang làm bài', NOT_STARTED: 'Chưa vào thi',
}

const ATTEMPT_STATUS_TONE: Record<string, Tone> = {
  SUBMITTED: 'accent',
  AUTO_SUBMITTED: 'accent',
  IN_PROGRESS: 'info',
}

export default function TeacherRoomResultsPage() {
  const { roomId = '' } = useParams()
  const { data: room, isLoading: isRoomLoading } = useRoomDetailQuery(roomId, { polling: false })
  const { data, isLoading: isResultsLoading } = useRoomResultsQuery(roomId)

  if (isRoomLoading || isResultsLoading) return <PageStateCard message="Đang tải bảng điểm phòng thi từ máy chủ..." />
  if (!room) return <PageStateCard message={`Không tìm thấy phòng thi #${roomId}`} backTo="/teacher/rooms" backLabel="Quay lại danh sách" />

  const rows = data?.rows ?? []
  const summary = data?.summary ?? { submittedCount: 0, totalStudents: rows.length, averageScore10: 0, highestScore10: 0, passRate: 0 }

  async function exportExcel() {
    if (!room) return
    try {
      await downloadExcelFile(
        `ket-qua-phong-${room.id}.xlsx`,
        ['STT', 'MSSV / Tài khoản', 'Họ và tên', 'Email', 'Trạng thái', 'Số câu đúng', 'Tổng số câu', 'Điểm (thang 10)', 'Tỉ lệ (%)', 'Thời điểm nộp'],
        rows.map((r, i) => [
          i + 1,
          r.username,
          r.displayName,
          r.email,
          ATTEMPT_STATUS_LABEL[r.status] ?? r.status,
          r.correctCount,
          r.totalQuestions,
          Number(r.score10.toFixed(2)),
          Number(r.correctPercent.toFixed(1)),
          r.submittedAt ? formatDateTime(r.submittedAt) : '',
        ]),
        { sheetName: `Phong-${room.id}`, colWidths: [6, 18, 24, 28, 18, 14, 14, 16, 12, 22] }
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
          <Heading level={1} className="text-xl font-extrabold sm:text-2xl">Bảng điểm & Kết quả · #{room.id}</Heading>
          <Text size="sm" tone="muted">{room.name} · {rows.length} thí sinh</Text>
        </div>
        <div className="flex flex-wrap gap-2">
          <ButtonLink to="/teacher/rooms" variant="outline" size="sm" leftIcon={<ArrowLeft size={14} />}>Danh sách phòng</ButtonLink>
          <Button type="button" variant="outline" size="sm" leftIcon={<Download size={14} />} onClick={() => void exportExcel()}>Xuất Excel (.xlsx)</Button>
          <ButtonLink to={`/teacher/rooms/${room.id}/monitor`} variant="ghost" size="sm">Giám sát</ButtonLink>
        </div>
      </header>
      {rows.length > 0 && (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Thống kê kết quả">
          <StatCard label="Đã nộp bài" value={`${summary.submittedCount}/${summary.totalStudents}`} icon={<Users size={20} />} />
          <StatCard label="Điểm trung bình" value={summary.averageScore10.toFixed(2)} icon={<BarChart3 size={20} />} />
          <StatCard label="Điểm cao nhất" value={summary.highestScore10.toFixed(1)} icon={<Trophy size={20} />} />
          <StatCard label="Tỉ lệ đạt (≥5)" value={`${summary.passRate}%`} icon={<CheckCircle2 size={20} />} />
        </section>
      )}
      <Card as="section" className="overflow-x-auto rounded-2xl border-line-subtle bg-surface p-4 shadow-card sm:p-6">
        <Table>
          <TableHeader><TableRow><TableHead>#</TableHead><TableHead>Tài khoản</TableHead><TableHead>Họ và tên</TableHead><TableHead className="text-center">Trạng thái</TableHead><TableHead className="text-right">Đúng</TableHead><TableHead className="text-right">Điểm (10)</TableHead><TableHead className="text-right">Thời điểm nộp</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={r.userId}>
                <TableCell>{i + 1}</TableCell>
                <TableCell className="font-mono text-sm">{r.username}</TableCell>
                <TableCell className="font-medium">{r.displayName}</TableCell>
                <TableCell className="text-center"><Badge tone={ATTEMPT_STATUS_TONE[r.status] ?? 'neutral'} size="sm">{ATTEMPT_STATUS_LABEL[r.status] ?? r.status}</Badge></TableCell>
                <TableCell className="text-right">{r.totalQuestions > 0 ? `${r.correctCount}/${r.totalQuestions}` : '—'}</TableCell>
                <TableCell className="text-right font-bold text-action-primary">{r.totalQuestions > 0 ? r.score10.toFixed(1) : '—'}</TableCell>
                <TableCell className="text-right text-xs text-fg-muted">{r.submittedAt ? formatDateTime(r.submittedAt) : '—'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {rows.length === 0 && <Text size="sm" tone="muted" className="py-8 text-center">Chưa có bài thi hoặc thí sinh nào được ghi nhận cho phòng này</Text>}
      </Card>
    </div>
  )
}
