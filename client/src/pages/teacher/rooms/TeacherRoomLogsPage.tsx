import { useParams } from 'react-router-dom'
import { Card, Badge } from '@/components/ui/data-display'
import { ButtonLink } from '@/components/ui/actions'
import { Heading, Text } from '@/components/ui/typography'
import { useRoomDetailQuery, useRoomLogsQuery } from '@/hooks/queries'
import { formatDateTime } from '@/utils/date'

const EVENT_LABEL: Record<string, string> = {
  CREATE_ROOM: 'Tạo phòng',
  UPDATE_ROOM: 'Cập nhật phòng',
  ASSIGN_ROOM_STUDENTS: 'Phân SV',
  JOIN_ROOM: 'Vào phòng',
  LEAVE_ROOM: 'Thoát phòng',
  START_ROOM: 'Mở phòng',
  START_EXAM: 'Bắt đầu làm bài',
  ANSWER_CHANGE: 'Đổi đáp án',
  SUBMIT_EXAM: 'Nộp bài',
  FINISH_ROOM: 'Đóng phòng',
  AUTO_FINISH_ROOM: 'Hết giờ tự nộp',
}

export default function TeacherRoomLogsPage() {
  const { roomId = '' } = useParams()
  const { data: room, isLoading: isRoomLoading } = useRoomDetailQuery(roomId, { polling: false })
  const { data: logs = [], isLoading: isLogsLoading } = useRoomLogsQuery(roomId, { polling: true })

  if (isRoomLoading || isLogsLoading) {
    return (
      <Card as="section" className="p-6 text-center shadow-none">
        <Text tone="muted">Đang tải nhật ký phòng thi từ máy chủ...</Text>
      </Card>
    )
  }

  if (!room) {
    return (
      <Card as="section" className="p-6 text-center shadow-none">
        <Text tone="muted">Không tìm thấy phòng thi.</Text>
        <ButtonLink to="/teacher/rooms" variant="outline" size="sm" className="mt-3">
          Về danh sách phòng
        </ButtonLink>
      </Card>
    )
  }

  return (
    /* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Page stack] */
    <div className="space-y-4">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Title] */}
        <div>
          <Heading level={1} className="text-lg font-bold">
            Log phòng thi · {room.roomCode}
          </Heading>
          <Text size="sm" tone="muted">
            {room.name} · Nhật ký thời gian thực từ bảng audit_logs SQLite
          </Text>
        </div>
        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Actions] */}
        <div className="flex flex-wrap gap-2">
          <ButtonLink to={`/teacher/rooms/${room.roomCode}/assign`} variant="outline" size="sm">
            Phân SV
          </ButtonLink>
          <ButtonLink to={`/teacher/rooms/${room.roomCode}/results`} variant="outline" size="sm">
            Xem điểm
          </ButtonLink>
        </div>
      </header>

      {logs.length === 0 ? (
        <Card as="section" className="border border-line-subtle bg-surface-card p-6 text-center shadow-none">
          <Text tone="muted">Chưa có sự kiện nào được ghi nhận cho phòng thi này.</Text>
        </Card>
      ) : (
        <ul className="m-0 list-none space-y-2 p-0">
          {logs.map((log) => (
            <li key={log.id}>
              <Card as="article" className="border border-line-subtle bg-surface-card p-3 shadow-none">
                <header className="mb-1 flex flex-wrap items-center gap-2">
                  <Badge tone="info" size="sm">
                    {EVENT_LABEL[log.action] ?? log.action}
                  </Badge>
                  <Text size="xs" tone="muted">
                    {formatDateTime(log.occurredAt)} · IP {log.ipAddress}
                  </Text>
                </header>
                <Text size="sm">
                  <strong>{log.actorDisplayName}</strong> —{' '}
                  <span className="font-mono text-xs text-fg-secondary">{log.metadata || '{}'}</span>
                </Text>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
