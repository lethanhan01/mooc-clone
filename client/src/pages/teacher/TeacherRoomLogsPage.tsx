import { useParams } from 'react-router-dom'
import { Download } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { useRoomDetailQuery, useRoomLogsQuery } from '@/api'
import { downloadExcelFile } from '@/utils/excel'
import { formatDateTime } from '@/utils/date'
import { toast } from '@/utils/toast'

const EVENT_LABEL: Record<string, string> = {
  START_EXAM: 'Bắt đầu làm bài',
  ANSWER_CHANGE: 'Chọn/đổi đáp án',
  TAB_SWITCH: 'Rời cửa sổ thi',
  OFFLINE: 'Mất kết nối (Offline)',
  ONLINE: 'Quay lại (Online)',
  SUBMIT_EXAM: 'Nộp bài thi',
}

export default function TeacherRoomLogsPage() {
  const { roomId = '' } = useParams()
  const { data: room, isLoading: isRoomLoading } = useRoomDetailQuery(roomId, { polling: false })
  const { data: logs = [], isLoading: isLogsLoading } = useRoomLogsQuery(roomId, { polling: true })

  if (isRoomLoading || isLogsLoading) return <PageStateCard message="Đang tải nhật ký phòng thi từ máy chủ..." />
  if (!room) return <PageStateCard message="Không tìm thấy phòng thi." backTo="/teacher/rooms" backLabel="Về danh sách phòng" />

  async function exportLogsExcel() {
    if (!room) return
    try {
      await downloadExcelFile(
        `log-phong-${room.roomCode}.xlsx`,
        ['STT', 'Thời gian', 'Sinh viên', 'Sự kiện', 'Mã sự kiện', 'Địa chỉ IP', 'Chi tiết'],
        logs.map((log, i) => [
          i + 1,
          formatDateTime(log.occurredAt),
          log.actorDisplayName || '',
          EVENT_LABEL[log.action] ?? log.action,
          log.action,
          log.ipAddress || '127.0.0.1',
          log.metadata || '',
        ]),
        { sheetName: room.roomCode, colWidths: [6, 22, 24, 24, 16, 16, 46] }
      )
      toast.success(`Đã xuất log phòng ${room.roomCode} (.xlsx) · ${logs.length} dòng`)
    } catch {
      toast.error('Không thể xuất file log Excel')
    }
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Heading level={1} className="text-lg font-bold">Log phòng thi · {room.roomCode}</Heading>
          <Text size="sm" tone="muted">{room.name} · Chỉ theo dõi sinh viên làm bài thi chính thức (chọn đáp án, rời tab, offline/online, nộp bài)</Text>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={logs.length === 0}
            leftIcon={<Download size={14} />}
            onClick={() => void exportLogsExcel()}
          >
            Xuất Excel (.xlsx)
          </Button>
          <ButtonLink to={`/teacher/rooms/${room.roomCode}/assign`} variant="outline" size="sm">Phân SV</ButtonLink>
          <ButtonLink to={`/teacher/rooms/${room.roomCode}/results`} variant="outline" size="sm">Xem điểm</ButtonLink>
        </div>
      </header>
      {logs.length === 0 ? (
        <Card as="section" className="border border-line-subtle bg-surface-card p-6 text-center shadow-none"><Text tone="muted">Chưa có sự kiện nào được ghi nhận cho phòng thi này.</Text></Card>
      ) : (
        <ul className="m-0 list-none space-y-2 p-0">
          {logs.map((log) => (
            <li key={log.id}>
              <Card as="article" className="border border-line-subtle bg-surface-card p-3 shadow-none">
                <header className="mb-1 flex flex-wrap items-center gap-2">
                  <Badge tone="info" size="sm">{EVENT_LABEL[log.action] ?? log.action}</Badge>
                  <Text size="xs" tone="muted">{formatDateTime(log.occurredAt)} · IP {log.ipAddress}</Text>
                </header>
                <Text size="sm"><strong>{log.actorDisplayName}</strong> — <span className="font-mono text-xs text-fg-secondary">{log.metadata || '{}'}</span></Text>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
