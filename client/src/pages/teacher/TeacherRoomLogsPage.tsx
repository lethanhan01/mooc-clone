/**
 * @file TeacherRoomLogsPage.tsx
 * @route `/teacher/rooms/:roomId/logs`
 *
 * Vai trò nghiệp vụ:
 * - Hiển thị nhật ký sự kiện chi tiết của một phòng thi chính thức (`room.id`) nhằm phục vụ hậu kiểm/chống gian lận:
 *   bắt đầu làm bài (`START_EXAM`), đổi đáp án (`ANSWER_CHANGE`), rời cửa sổ thi (`TAB_SWITCH`),
 *   mất/có lại kết nối (`OFFLINE`/`ONLINE`), và nộp bài (`SUBMIT_EXAM`).
 * - Hỗ trợ xuất toàn bộ nhật ký phòng hiện tại ra tệp Excel `.xlsx` (`log-phong-<id>.xlsx`).
 * - Lưu ý thực tế code hiện tại: trang này KHÔNG có ô lọc/tìm kiếm phía client; danh sách hiển thị trực tiếp
 *   dữ liệu audit logs của phòng do Server C11 trả về.
 *
 * API / TanStack Query / Mutation sử dụng:
 * - `useRoomDetailQuery(roomId, { polling: false })` -> lấy tên và mã phòng thi (không cần polling).
 * - `useRoomLogsQuery(roomId, { polling: true })` -> gọi `ROOM_ADMIN_REQ` (`action: 'logs'`) và tự polling mỗi `3000 ms`
 *   khi cửa sổ đang mở (`refetchIntervalInBackground: false`).
 *
 * Sự kiện realtime liên quan:
 * - Không đăng ký broadcast PUSH trực tiếp; sử dụng cơ chế polling định kỳ 3 giây để cập nhật nhật ký.
 */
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

/**
 * Từ điển ánh xạ mã hành động audit log từ Server C11 sang nhãn tiếng Việt dễ hiểu cho giao diện và file Excel.
 */
const EVENT_LABEL: Record<string, string> = {
  START_EXAM: 'Bắt đầu làm bài',
  ANSWER_CHANGE: 'Chọn/đổi đáp án',
  TAB_SWITCH: 'Rời cửa sổ thi',
  OFFLINE: 'Mất kết nối (Offline)',
  ONLINE: 'Quay lại (Online)',
  SUBMIT_EXAM: 'Nộp bài thi',
}

/**
 * Trang xem và xuất Excel nhật ký sự kiện của một phòng thi.
 *
 * @param Không nhận props (đọc `roomId` từ URL params qua `useParams()`).
 * @returns Giao diện `<header>` (tiêu đề + nút xuất `.xlsx` + link điều hướng) và danh sách thẻ sự kiện `<Card>`.
 *
 * Thuật toán:
 * 1. Tải song song metadata phòng (`polling: false`) và log phòng (`polling: true`, chu kỳ 3 giây).
 * 2. Hiển thị màn hình chờ hoặc lỗi không tìm thấy phòng trước khi render danh sách.
 * 3. Ánh xạ từng `log.action` qua `EVENT_LABEL` (fallback về mã gốc nếu gặp loại sự kiện mới từ server).
 * 4. Khi giáo viên bấm "Xuất Excel (.xlsx)", chuẩn hóa dữ liệu thành bảng 7 cột và gọi `downloadExcelFile`.
 */
export default function TeacherRoomLogsPage() {
  const { roomId = '' } = useParams()
  // Tắt polling thông tin tĩnh của phòng; chỉ bật polling 3 giây cho luồng nhật ký sự kiện.
  const { data: room, isLoading: isRoomLoading } = useRoomDetailQuery(roomId, { polling: false })
  const { data: logs = [], isLoading: isLogsLoading } = useRoomLogsQuery(roomId, { polling: true })

  if (isRoomLoading || isLogsLoading) return <PageStateCard message="Đang tải nhật ký phòng thi từ máy chủ..." />
  if (!room) return <PageStateCard message="Không tìm thấy phòng thi." backTo="/teacher/rooms" backLabel="Về danh sách phòng" />

  /**
   * Xuất toàn bộ nhật ký sự kiện đang hiển thị của phòng thi ra file Excel (`.xlsx`).
   *
   * @param Không có (sử dụng `room.id` và mảng `logs` hiện tại).
   * @returns Promise hoàn tất quá trình tạo và tải file `.xlsx`, hiển thị toast thành công/lỗi.
   *
   * Thuật toán:
   * 1. Định nghĩa 7 tiêu đề cột chuẩn tiếng Việt (STT, Thời gian, Sinh viên, Sự kiện, Mã sự kiện, Địa chỉ IP, Chi tiết).
   * 2. Map mỗi bản ghi `AuditLogResponse` sang một mảng giá trị dòng, format thời gian qua `formatDateTime`,
   *    giữ cả nhãn tiếng Việt lẫn mã gốc `log.action` để thuận tiện tra cứu/lọc trong Excel.
   * 3. Truyền `sheetName` và `colWidths` cố định vào `downloadExcelFile` để file xuất ra dễ đọc ngay khi mở.
   */
  async function exportLogsExcel() {
    if (!room) return
    try {
      await downloadExcelFile(
        `log-phong-${room.id}.xlsx`,
        ['STT', 'Thời gian', 'Sinh viên', 'Sự kiện', 'Mã sự kiện', 'Địa chỉ IP', 'Chi tiết'],
        logs.map((log, i) => [
          i + 1,
          formatDateTime(log.occurredAt),
          log.actorDisplayName || '',
          // Fallback về mã gốc nếu server sinh thêm sự kiện chưa khai báo trong EVENT_LABEL.
          EVENT_LABEL[log.action] ?? log.action,
          log.action,
          log.ipAddress || '127.0.0.1',
          log.metadata || '',
        ]),
        { sheetName: `Phong-${room.id}`, colWidths: [6, 22, 24, 24, 16, 16, 46] }
      )
      toast.success(`Đã xuất log phòng #${room.id} (.xlsx) · ${logs.length} dòng`)
    } catch {
      toast.error('Không thể xuất file log Excel')
    }
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Heading level={1} className="text-lg font-bold">Log phòng thi · #{room.id}</Heading>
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
          <ButtonLink to={`/teacher/rooms/${room.id}/assign`} variant="outline" size="sm">Phân SV</ButtonLink>
          <ButtonLink to={`/teacher/rooms/${room.id}/results`} variant="outline" size="sm">Xem điểm</ButtonLink>
        </div>
      </header>
      {/* Hiển thị thông báo rỗng nếu phòng chưa ghi nhận sự kiện nào; ngược lại liệt kê theo từng thẻ log */}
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
