/**
 * @file TeacherRoomMonitorPage.tsx
 * @route `/teacher/rooms/:roomId/monitor`
 *
 * Vai trò nghiệp vụ:
 * - Bảng điều khiển giám sát trực tuyến phòng thi theo thời gian thực dành cho giáo viên:
 *   hiển thị 3 KPI (`Thí sinh tham gia`, `Tổng câu hỏi đề thi`, `Thời gian còn lại`) và bảng tiến độ từng thí sinh
 *   (trạng thái làm bài, số câu đã trả lời, số lần rời tab vi phạm, điểm nếu đã nộp).
 * - Kết hợp 2 cơ chế đồng bộ mạng (hybrid sync):
 *   1. Polling thích ứng từ `useRoomDetailQuery(roomId)` (`WAITING`: 2000 ms, `RUNNING`: 3000 ms, `ENDED`: tắt polling).
 *   2. Realtime PUSH từ TCP Server C11 qua `gatewayClient.onBroadcast(...)` để refetch ngay lập tức khi có biến cố.
 * - Thời gian còn lại được tính theo mốc đồng hồ máy chủ `room.serverNow` nhằm hạn chế lệch giờ giữa máy client và server.
 * - Lưu ý thực tế code hiện tại: màn hình này CHƯA gắn nút "Đóng phòng sớm" (`useFinishRoomMutation` không được gọi ở đây);
 *   việc đóng phòng diễn ra theo lịch `endsAt` / sự kiện `EXAM_ENDED` do Server C11 phát.
 *
 * API / TanStack Query / Mutation sử dụng:
 * - `useRoomDetailQuery(roomId)` -> gọi `ROOM_LIST_REQ` (`detail: true`), kèm polling thích ứng theo trạng thái phòng.
 * - `gatewayClient.onBroadcast(...)` -> lắng nghe gói PUSH từ Electron/native client qua IPC.
 *
 * Sự kiện realtime liên quan (`MONITOR_EVENTS`):
 * - `PARTICIPANT_JOINED`, `STUDENT_LEFT`, `ANSWER_PROGRESS`, `STUDENT_SUBMITTED`,
 *   `TAB_SWITCH` (hiện thêm `toast.warning`), `ROOM_STARTED`, `EXAM_ENDED`, `FORCE_SUBMIT`.
 */
import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { Users, Activity, Clock, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { StatCard } from '@/components/ui/StatCard'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/Table'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { gatewayClient, useRoomDetailQuery } from '@/api'
import { formatDateTime } from '@/utils/date'
import { formatRoomDuration, roomStatusLabel, roomStatusTone } from '@/utils/room-status'
import { toast } from '@/utils/toast'

/**
 * Từ điển ánh xạ trạng thái lượt làm bài (`attemptStatus`) sang nhãn tiếng Việt và tông màu Badge.
 */
const ATTEMPT_BADGE: Record<string, { label: string; tone: 'accent' | 'info' | 'neutral' | 'danger' }> = {
  SUBMITTED: { label: 'Đã nộp bài', tone: 'accent' },
  AUTO_SUBMITTED: { label: 'Tự động nộp', tone: 'accent' },
  ABANDONED: { label: 'Vắng thi / Vào muộn', tone: 'danger' },
  IN_PROGRESS: { label: 'Đang làm bài', tone: 'info' },
  WAITING: { label: 'Trong phòng chờ', tone: 'neutral' },
}

/**
 * Tập hợp các mã sự kiện PUSH realtime từ Server C11 khiến bảng giám sát cần gọi `refetch()` ngay.
 */
const MONITOR_EVENTS = new Set([
  'PARTICIPANT_JOINED', 'STUDENT_LEFT', 'ANSWER_PROGRESS', 'STUDENT_SUBMITTED',
  'TAB_SWITCH', 'ROOM_STARTED', 'EXAM_ENDED', 'FORCE_SUBMIT', 'PRESENCE_UPDATED',
])

function connectionBadge(status?: string) {
  if (status === 'ONLINE') return { label: 'Online', tone: 'success' as const }
  if (status === 'OFFLINE') return { label: 'Mất kết nối', tone: 'danger' as const }
  return { label: 'Chưa vào', tone: 'neutral' as const }
}

/**
 * Trang giám sát phòng thi trực tuyến theo cơ chế polling thích ứng + TCP PUSH broadcast.
 *
 * @param Không nhận props (đọc `roomId` từ URL params qua `useParams()`).
 * @returns Giao diện gồm header hành động, 3 `StatCard` KPI và bảng danh sách thí sinh trong phòng.
 *
 * Thuật toán:
 * 1. Tải dữ liệu phòng thi chi tiết (bao gồm `monitorRows`, `participantUsernames`, `serverNow`, `endsAt`).
 * 2. Đăng ký listener `gatewayClient.onBroadcast` lọc đúng `roomId` và đúng `MONITOR_EVENTS`;
 *    nếu gặp `TAB_SWITCH` thì bắn cảnh báo toast tức thì rồi gọi `refetch()`.
 * 3. Nếu server chưa trả `monitorRows` nhưng có `participantUsernames`, dựng fallback rows ở trạng thái `WAITING`.
 * 4. Tính số giây còn lại `remain = max(0, floor((Date.parse(endsAt) - serverNowMs) / 1000))`
 *    (trả 0 nếu phòng đã `ENDED`/`finished`; nếu thiếu `endsAt` thì fallback về `durationSeconds`).
 */
export default function TeacherRoomMonitorPage() {
  const { roomId = '' } = useParams()
  // Polling mặc định = true: tự chạy mỗi 2s khi WAITING, 3s khi RUNNING và dừng khi ENDED.
  const { data: room, isLoading, refetch } = useRoomDetailQuery(roomId)

  // Đăng ký nhận gói PUSH realtime từ Server C11 thông qua cầu nối TCP -> native client -> Electron -> renderer.
  useEffect(() => {
    // Ưu tiên ID chuẩn số nguyên từ object `room`; fallback về param URL khi dữ liệu chưa tải xong.
    const targetId = room?.id ?? Number(roomId)
    if (!Number.isInteger(targetId) || targetId <= 0) return
    return gatewayClient.onBroadcast((raw) => {
      // Bảo vệ kiểu dữ liệu đầu vào vì payload broadcast có kiểu `unknown`.
      if (!raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string; roomId?: number; displayName?: string; username?: string }
      // Bỏ qua sự kiện của các phòng thi khác.
      if (ev.roomId !== undefined && Number(ev.roomId) !== targetId) return
      // Chỉ phản ứng với các sự kiện thuộc tập MONITOR_EVENTS.
      if (!ev.eventType || !MONITOR_EVENTS.has(ev.eventType)) return
      // Riêng vi phạm rời tab: bật thông báo cảnh báo trực quan ngay trên màn hình giám thị.
      if (ev.eventType === 'TAB_SWITCH') toast.warning(`Cảnh báo chuyển tab: ${ev.displayName || ev.username || 'Thí sinh'}`)
      // Gọi làm mới dữ liệu chi tiết phòng để cập nhật tiến độ câu hỏi, số lần rời tab và điểm nộp bài.
      refetch()
    })
  }, [room?.id, roomId, refetch])

  if (isLoading) return <PageStateCard message="Đang tải dữ liệu giám sát phòng thi..." />
  if (!room) {
    return <PageStateCard message={`Không tìm thấy phòng thi #${roomId}`} backTo="/teacher/rooms" backLabel="Quay lại danh sách" />
  }

  // Chuẩn bị dữ liệu hiển thị cho 3 KPI và bảng thí sinh.
  const participants = room.participantUsernames ?? []
  const totalQ = room.easyCount + room.mediumCount + room.hardCount
  // Ưu tiên bảng tiến độ chi tiết `monitorRows` do server tổng hợp; fallback sang danh sách username khi ở phòng chờ.
  const monitorRows = room.monitorRows?.length
    ? room.monitorRows
    : participants.map((username, idx) => ({
        userId: idx + 1, username, displayName: username, attemptStatus: 'WAITING',
        answeredCount: 0, totalQuestions: totalQ, score10: 0, tabSwitchCount: 0,
        connectionStatus: 'ONLINE', lastSeenAt: null,
      }))
  // Xác định phòng đã kết thúc (tương thích cả 'ENDED' mới và 'finished' cũ).
  const isEnded = room.status?.toUpperCase() === 'ENDED' || room.status === 'finished'
  // Neo mốc hiện tại theo đồng hồ server (`room.serverNow`) để tránh lệch giờ hệ thống của máy giáo viên.
  const serverNowMs = room.serverNow ? Date.parse(room.serverNow) : Date.now()
  // Tính số giây còn lại không âm; nếu phòng không có `endsAt` thì fallback sang tổng thời lượng gốc.
  const remain = isEnded ? 0 : room.endsAt ? Math.max(0, Math.floor((Date.parse(room.endsAt) - serverNowMs) / 1000)) : room.durationSeconds

  return (
    <div className="space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <Heading level={1} className="text-xl sm:text-2xl font-extrabold">Giám sát phòng thi · #{room.id}</Heading>
          <Text size="sm" tone="muted">
            {room.name} · Chủ phòng: {room.ownerDisplayName || 'Hệ thống'} · Lịch: {formatDateTime(room.startsAt)} – {formatDateTime(room.endsAt)}
          </Text>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <Button type="button" variant="outline" size="sm" leftIcon={<RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} />} onClick={() => refetch()}>
            Cập nhật
          </Button>
          <Badge tone={roomStatusTone(room.status)} size="sm">{roomStatusLabel(room.status)}</Badge>
          <ButtonLink to={`/teacher/rooms/${room.id}/results`} variant="outline" size="sm">Xem kết quả</ButtonLink>
        </div>
      </header>

      {/* Hàng 3 thẻ KPI tổng quan: số thí sinh, tổng câu hỏi và thời gian còn lại theo serverNow */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4" aria-label="KPI giám sát">
        <StatCard label="Thí sinh tham gia" value={String(participants.length)} icon={<Users size={20} />} />
        <StatCard label="Tổng câu hỏi đề thi" value={String(totalQ)} icon={<Activity size={20} />} />
        <StatCard label="Thời gian còn lại" value={formatRoomDuration(remain, room.mode)} icon={<Clock size={20} />} />
      </section>

      <Card as="section" className="p-4 sm:p-6 bg-surface border-line-subtle shadow-card rounded-2xl overflow-x-auto">
        <Heading level={2} className="text-lg font-bold mb-3">Danh sách thí sinh trong phòng ({monitorRows.length})</Heading>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>STT</TableHead>
              <TableHead>Thí sinh</TableHead>
              <TableHead className="text-center">Kết nối</TableHead>
              <TableHead className="text-center">Trạng thái</TableHead>
              <TableHead className="text-right">Tiến độ</TableHead>
              <TableHead className="text-center">Rời tab</TableHead>
              <TableHead className="text-right">Điểm / Đồng bộ</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {monitorRows.map((row, idx) => {
              // Tra cứu nhãn/tông màu badge; nếu trạng thái lạ thì fallback về WAITING.
              const badge = ATTEMPT_BADGE[row.attemptStatus] ?? ATTEMPT_BADGE.WAITING
              const conn = connectionBadge(row.connectionStatus)
              // Hiển thị điểm số khi thí sinh đã nộp bài hoặc bị chốt 0 điểm (ABANDONED).
              const isAbandoned = row.attemptStatus === 'ABANDONED'
              const isGraded = row.attemptStatus === 'SUBMITTED' || row.attemptStatus === 'AUTO_SUBMITTED' || isAbandoned
              return (
                <TableRow key={row.username}>
                  <TableCell className="font-mono text-sm">{idx + 1}</TableCell>
                  <TableCell>
                    <p className="font-medium">{row.displayName || row.username}</p>
                    <p className="font-mono text-xs text-fg-muted">{row.username}</p>
                  </TableCell>
                  <TableCell className="text-center">
                    <Badge tone={conn.tone} size="sm">{conn.label}</Badge>
                    {row.lastSeenAt ? <p className="mt-0.5 text-[11px] text-fg-muted">{formatDateTime(row.lastSeenAt)}</p> : null}
                  </TableCell>
                  <TableCell className="text-center"><Badge tone={badge.tone} size="sm">{badge.label}</Badge></TableCell>
                  <TableCell className="text-right font-mono text-sm">
                    {row.totalQuestions > 0 ? `${row.answeredCount}/${row.totalQuestions}` : '—'}
                  </TableCell>
                  <TableCell className="text-center">
                    {row.tabSwitchCount > 0 ? <Badge tone="danger" size="sm">{row.tabSwitchCount} lần</Badge> : <span className="text-xs text-fg-muted">0</span>}
                  </TableCell>
                  <TableCell className="text-right text-xs text-fg-muted">
                    {isGraded ? (
                      <span className={isAbandoned ? 'font-bold text-status-danger-fg' : 'font-bold text-action-primary'}>
                        {row.score10.toFixed(1)} điểm
                      </span>
                    ) : 'TCP Realtime'}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        {monitorRows.length === 0 ? (
          <Text size="sm" tone="muted" className="text-center py-6">Chưa có thí sinh tham gia phòng thi này.</Text>
        ) : null}
      </Card>
    </div>
  )
}
