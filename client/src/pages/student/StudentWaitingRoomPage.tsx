/**
 * @file StudentWaitingRoomPage.tsx
 * @route `/student/rooms/:roomId/waiting`
 * (nằm trong `ProtectedRoute(allowedRoles=['student'])` + `DashboardLayout`).
 * @description Trang phòng chờ trước khi vào làm bài thi chính thức (`EXAM`) hoặc luyện tập (`PRACTICE`).
 * Hiển thị thông tin phòng, quy chế làm bài, trạng thái ghi danh chờ và kiểm tra điều kiện
 * vào thi (trạng thái phòng, giới hạn vào muộn 50% thời lượng dựa trên `serverNow` và `startsAt`).
 *
 * Luồng giao tiếp & trạng thái:
 * - Query sử dụng:
 *   1. `useRoomDetailQuery(roomId, { polling: true })`: tải chi tiết phòng và poll thích nghi
 *      (2 giây khi `WAITING`, 3 giây khi `RUNNING`) để tự động chuyển nút khi phòng mở/đóng.
 *   2. `useAcademicCatalogQuery()`: tra cứu thông tin môn học theo `room.subjectId`.
 *   3. `useMyAttemptsQuery()`: kiểm tra học sinh đã có lượt làm trong phòng này chưa (`existingAttempt`).
 * - Mutation sử dụng:
 *   1. `useJoinRoomMutation()` / `useLeaveRoomMutation()`: ghi danh vào/rời khỏi phòng chờ (`ROOM_JOIN_REQ` `0x14`).
 *   2. `useStartAttemptMutation()`: khởi tạo hoặc tiếp tục lượt thi (`EXAM_START_REQ` `0x20`).
 * - Sự kiện realtime (`gatewayClient.onBroadcast`): lắng nghe `EXAM_STARTED` và `ROOM_OPENED`
 *   của đúng phòng để hiện thông báo ngay và làm mới query `queryKeys.rooms.detail(roomId)`.
 * - Lưu ý thực tế mã nguồn: trang hiện **không** dùng `setInterval` để hiển thị đồng hồ đếm ngược từng giây;
 *   việc cập nhật trạng thái mở/đóng phòng dựa vào broadcast mở phòng và adaptive polling của `useRoomDetailQuery`.
 */
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, CalendarClock, Clock, ListChecks, Shield } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { InfoNoticeBanner } from '@/components/student/InfoNoticeBanner'
import {
  gatewayClient,
  queryKeys,
  roomService,
  useAcademicCatalogQuery,
  useJoinRoomMutation,
  useLeaveRoomMutation,
  useMyAttemptsQuery,
  useRoomDetailQuery,
  useStartAttemptMutation,
} from '@/api'
import { useAuthStore, useExamStore } from '@/store'
import { extractInitialAnswersFromAttempt } from '@/components/exam/exam-session.utils'
import { formatDateTime } from '@/utils/date'
import { formatRoomDuration, roomStatusLabel, roomStatusTone } from '@/utils/room-status'
import { toast } from '@/utils/toast'

/**
 * Component trang Phòng chờ thi của học sinh.
 *
 * @returns Bố cục 2 cột trên màn hình lớn (`lg:`): cột trái hiển thị tiêu đề phòng,
 * nút hành động theo trạng thái (Vào/Rời phòng chờ, Bắt đầu/Tiếp tục làm bài, Xem lịch sử thi),
 * các banner thông báo/hướng dẫn; cột phải hiển thị thông tin cấu hình và badge trạng thái phòng.
 */
export default function StudentWaitingRoomPage() {
  // Lấy `roomId` từ URL và ép kiểu số để so sánh với `room.id` trong broadcast
  const { roomId = '' } = useParams()
  const numericRoomId = Number(roomId)
  const queryClient = useQueryClient()
  // Dùng `username` hiện tại để kiểm tra thí sinh đã nằm trong `participantUsernames` của phòng chưa
  const currentUsername = useAuthStore((s) => s.user?.username ?? '')
  // Query chi tiết phòng kèm adaptive polling (2s ở WAITING, 3s ở RUNNING)
  const { data: room, isLoading } = useRoomDetailQuery(roomId, { polling: true })
  const { data: catalog } = useAcademicCatalogQuery()
  const { data: myAttempts } = useMyAttemptsQuery()
  const joinRoomMutation = useJoinRoomMutation()
  const leaveRoomMutation = useLeaveRoomMutation()
  const startAttemptMutation = useStartAttemptMutation()
  const startSession = useExamStore((s) => s.startSession)
  const navigate = useNavigate()
  // Cờ cục bộ giúp UI đổi nhãn nút Vào/Rời phòng chờ tức thì trước khi query kịp refetch xong
  const [joinedWaiting, setJoinedWaiting] = useState(false)

  // Gửi heartbeat định kỳ 15s khi thí sinh đã ghi danh phòng chờ/phòng thi EXAM
  const canPing = Boolean(room?.id && room.mode !== 'PRACTICE' && room.status.toUpperCase() !== 'ENDED' && (joinedWaiting || (currentUsername && room.participantUsernames?.includes(currentUsername))))
  useEffect(() => {
    const rid = room?.id ?? numericRoomId
    if (!canPing || !Number.isInteger(rid) || rid <= 0) return
    void roomService.heartbeat(rid).catch(() => {})
    const id = window.setInterval(() => {
      void roomService.heartbeat(rid).catch(() => {})
    }, 15000)
    return () => window.clearInterval(id)
  }, [canPing, room?.id, numericRoomId])

  // Effect lắng nghe broadcast realtime từ server C khi phòng mở theo lịch hoặc giáo viên bấm bắt đầu
  useEffect(() => {
    const targetId = room?.id ?? numericRoomId
    // Bỏ qua nếu chưa xác định được ID phòng số nguyên dương hợp lệ
    if (!Number.isInteger(targetId) || targetId <= 0) return
    return gatewayClient.onBroadcast((raw) => {
      if (!raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string; roomId?: number }
      // Khi nhận `EXAM_STARTED` hoặc `ROOM_OPENED` cho đúng phòng -> báo toast và invalidate cache phòng
      if ((ev.eventType === 'EXAM_STARTED' || ev.eventType === 'ROOM_OPENED') && Number(ev.roomId) === targetId) {
        toast.info('Phòng thi đã mở theo lịch! Bạn có thể bắt đầu làm bài ngay.')
        void queryClient.invalidateQueries({ queryKey: queryKeys.rooms.detail(roomId) })
      }
    })
  }, [room?.id, numericRoomId, roomId, queryClient])

  // Trạng thái đang tải hoặc không tìm thấy phòng thi
  if (isLoading) return <PageStateCard message="Đang tải thông tin phòng chờ thi..." backTo="/student/dashboard" backLabel="Quay lại" />
  if (!room) return <PageStateCard message="Không tìm thấy phòng thi" backTo="/student/dashboard" backLabel="Quay lại khóa học của tôi" />

  // Suy dẫn các cờ trạng thái và quyền vào thi từ dữ liệu phòng + lịch sử làm bài của học sinh
  const subject = catalog?.subjects.find((s) => s.id === room.subjectId)
  const statusUpper = room.status.toUpperCase()
  const isPractice = room.mode === 'PRACTICE'
  const isEnded = statusUpper === 'ENDED' || statusUpper === 'CANCELLED'
  const isWaiting = statusUpper === 'WAITING'
  // Học sinh được xem là đã có mặt trong phòng chờ nếu cờ local bật hoặc username có trong danh sách server trả về
  const isParticipant = joinedWaiting || Boolean(currentUsername && room.participantUsernames?.includes(currentUsername))

  // Kiểm tra học sinh đã từng bắt đầu/nộp bài trong phòng này chưa (dùng cho quy tắc vào muộn và nhãn nút)
  const existingAttempt = myAttempts?.items.find((a) => a.roomId === room.id)
  const hasExistingAttempt = Boolean(existingAttempt)
  // Chuyển giờ mở phòng (`startsAt`) và giờ máy chủ (`serverNow`, fallback `Date.now()`) sang mili-giây
  const startsMs = Date.parse(room.startsAt)
  const serverNowMs = room.serverNow ? Date.parse(room.serverNow) : Date.now()
  // Hạn chót vào thi mới = `startsAt` + 50% thời lượng bài thi (`durationSeconds * 1000 / 2 = durationSeconds * 500`)
  const lateCutoffMs = Number.isFinite(startsMs) && room.durationSeconds > 0
    ? startsMs + Math.floor(room.durationSeconds * 500)
    : Number.NaN
  // Kiểm tra vào muộn quá 50% thời lượng: chỉ áp dụng cho bài thi chính thức đang mở
  // khi học sinh CHƯA có lượt làm nào (`!hasExistingAttempt`).
  // Nhân 2 thay vì chia 2 để tránh sai số số thực dấu phẩy động: `2 * (serverNowMs - startsMs) > durationMs`.
  const isLateForExam =
    !isPractice &&
    !hasExistingAttempt &&
    !isWaiting &&
    !isEnded &&
    room.durationSeconds > 0 &&
    Number.isFinite(startsMs) &&
    2 * (serverNowMs - startsMs) > room.durationSeconds * 1000

  /**
   * Bật/tắt trạng thái ghi danh có mặt trong phòng chờ khi phòng đang ở trạng thái `WAITING`.
   *
   * @returns `Promise<void>` (gọi `leaveRoomMutation` nếu đã tham gia, ngược lại `joinRoomMutation`,
   * cập nhật cờ local `joinedWaiting` và hiển thị toast).
   */
  async function toggleWaitingPresence() {
    if (!room) return
    try {
      if (isParticipant) {
        // Đã ghi danh -> gửi yêu cầu rời phòng chờ (`ROOM_JOIN_REQ` kèm `action: 'leave'`)
        await leaveRoomMutation.mutateAsync(room.id)
        setJoinedWaiting(false)
        toast.info(`Đã rời phòng chờ #${room.id}`)
      } else {
        // Chưa ghi danh -> gửi yêu cầu vào phòng chờ (`ROOM_JOIN_REQ`)
        await joinRoomMutation.mutateAsync(room.id)
        setJoinedWaiting(true)
        toast.success(`Đã ghi danh vào phòng chờ #${room.id}`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái phòng chờ')
    }
  }

  /**
   * Xử lý bấm nút vào làm bài thi / tiếp tục làm bài / vào luyện tập.
   *
   * @returns `Promise<void>` (kiểm tra điều kiện, gọi API join + start attempt,
   * nạp phiên vào `useExamStore` rồi điều hướng sang `/exam` hoặc `/summary`).
   *
   * Các bước thực hiện:
   * 1. Chặn sớm ở client nếu phòng đã đóng, chưa mở (`WAITING`), hoặc đã quá hạn vào muộn 50%.
   * 2. Gọi `joinRoomMutation` để đảm bảo học sinh đã được ghi danh trong phòng phía server.
   * 3. Gọi `startAttemptMutation` để server tạo mới hoặc trả về lượt làm bài hiện có.
   * 4. Nếu server trả về lượt thi đã hoàn thành (`status !== 'IN_PROGRESS'`), chuyển sang trang `/summary`.
   * 5. Ngược lại, khôi phục đáp án ban đầu bằng `extractInitialAnswersFromAttempt`, lưu phiên vào
   *    `useExamStore.startSession(...)` (luyện tập để thời lượng/hạn = `0`/`null`) rồi chuyển sang `/exam`.
   */
  async function beginNow() {
    if (!room) return
    // Bước 1: Kiểm tra lại 3 rào chắn trạng thái trước khi gửi gói tin bắt đầu thi
    if (isEnded) return void toast.error('Phòng thi đã kết thúc')
    if (isWaiting) return void toast.info(`Phòng sẽ tự động mở lúc ${formatDateTime(room.startsAt)}`)
    if (isLateForExam) return void toast.error('Đã quá thời gian cho phép vào thi (vào muộn quá 50% thời lượng bài thi)')
    try {
      // Bước 2: Ghi danh vào phòng (idempotent phía server) trước khi khởi tạo lượt làm
      await joinRoomMutation.mutateAsync(room.id)
      // Bước 3: Khởi tạo hoặc lấy lại lượt làm đang mở từ server C
      const attempt = await startAttemptMutation.mutateAsync({ roomId: room.id, mode: isPractice ? 'PRACTICE' : 'EXAM' })
      // Bước 4: Nếu học sinh đã nộp xong trước đó, đưa thẳng tới trang xem kết quả
      if (attempt.status && attempt.status !== 'IN_PROGRESS') {
        toast.info('Bạn đã hoàn thành bài thi trong phòng này')
        navigate(`/student/rooms/${room.id}/summary?attemptId=${attempt.attemptId}`)
        return
      }
      // Bước 5: Lưu phiên thi vào `useExamStore` (phòng luyện tập không giới hạn thời gian riêng)
      startSession({
        attemptId: attempt.attemptId,
        roomId: room.id,
        durationSeconds: isPractice ? 0 : (attempt.durationSeconds ?? room.durationSeconds),
        remainingSeconds: isPractice ? 0 : attempt.remainingSeconds,
        endsAt: isPractice ? null : (attempt.deadlineAt ?? room.endsAt),
        serverNow: attempt.serverNow ?? room.serverNow,
        cachedAttempt: attempt,
        ...extractInitialAnswersFromAttempt(attempt),
      })
      toast.success(isPractice ? 'Bắt đầu phiên luyện tập' : 'Bắt đầu làm bài thi chính thức')
      navigate(`/student/rooms/${room.id}/exam`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể bắt đầu lượt thi. Vui lòng thử lại.')
    }
  }

  // Nhãn động của nút vào làm bài theo chế độ phòng và trạng thái lượt thi cũ
  const actionLabel = isPractice
    ? 'Vào luyện tập →'
    : existingAttempt?.status === 'IN_PROGRESS'
      ? 'Tiếp tục làm bài →'
      : 'Bắt đầu làm bài →'

  return (
    <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6 lg:grid-cols-[1fr_300px]">
      {/* Cột chính (trái): tiêu đề, nút thao tác theo trạng thái, thông báo và quy chế làm bài */}
      <section className="space-y-4">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <Heading level={1} className="text-xl font-bold sm:text-2xl">{room.name}</Heading>
            <Text size="sm" tone="muted">
              #{room.id} · {subject ? `${subject.code} · ${subject.name}` : room.topic || 'Phòng thi'}
            </Text>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ButtonLink to="/student/dashboard" variant="outline" size="sm" leftIcon={<ArrowLeft size={14} />}>
              Quay lại
            </ButtonLink>
            {/* Chuỗi điều kiện chọn nút hành động: Đã đóng -> Xem lịch sử; Đang chờ -> Vào/Rời phòng chờ; Quá hạn -> Badge cảnh báo; Hợp lệ -> Vào làm bài */}
            {isEnded ? (
              <ButtonLink to="/student/history" variant="outline" size="md">Xem lịch sử thi</ButtonLink>
            ) : isWaiting ? (
              <Button
                type="button"
                variant={isParticipant ? 'outline' : 'primary'}
                size="md"
                disabled={joinRoomMutation.isPending || leaveRoomMutation.isPending}
                onClick={() => void toggleWaitingPresence()}
              >
                {isParticipant ? 'Rời phòng chờ' : 'Vào phòng chờ'}
              </Button>
            ) : isLateForExam ? (
              <Badge tone="danger" size="md">Đã quá hạn vào thi</Badge>
            ) : (
              <Button
                type="button"
                variant="primary"
                size="md"
                disabled={joinRoomMutation.isPending || startAttemptMutation.isPending}
                onClick={() => void beginNow()}
              >
                {actionLabel}
              </Button>
            )}
          </div>
        </header>

        {/* Banner báo phòng chưa tới giờ mở */}
        {isWaiting ? (
          <InfoNoticeBanner title="Phòng thi chưa mở">
            <Text size="sm" className="block">
              Phòng thi sẽ tự động mở lúc <strong>{formatDateTime(room.startsAt)}</strong>. Bạn có thể bấm <strong>Vào phòng chờ</strong> trước và chờ đồng hồ tự kích hoạt.
            </Text>
          </InfoNoticeBanner>
        ) : null}

        {/* Banner chặn vào thi nếu đã trễ hơn 50% thời lượng (chỉ áp dụng cho thi chính thức chưa có lượt làm) */}
        {isLateForExam ? (
          <InfoNoticeBanner title="Không thể vào thi">
            <Text size="sm" className="block">
              Bạn đã đến muộn quá 50% thời lượng bài thi (hạn cuối vào thi: <strong>{formatDateTime(new Date(lateCutoffMs))}</strong>), nên hệ thống không cho phép bắt đầu lượt thi mới.
            </Text>
          </InfoNoticeBanner>
        ) : null}

        {/* Nội dung hướng dẫn khác nhau tùy chế độ Luyện tập hay Thi chính thức */}
        {isPractice ? (
          <InfoNoticeBanner title="Hướng dẫn phòng luyện tập">
            <Text size="sm" className="block space-y-2">
              <span className="block">1. Phòng luyện tập <strong>không giới hạn thời lượng riêng</strong> và được <strong>làm lại nhiều lần</strong> trong khung giờ phòng mở.</span>
              <span className="block">2. Trong khi làm bài, bạn có thể bấm nút <strong>Xem đáp án</strong> ngay dưới câu hỏi hoặc nộp bài để xem lại chi tiết.</span>
              <span className="block">3. Lịch sử từng lần làm bài đều được lưu vào mục Lịch sử làm bài.</span>
            </Text>
          </InfoNoticeBanner>
        ) : (
          <InfoNoticeBanner title="Sinh viên đọc kỹ trước khi làm bài thi">
            <Text size="sm" className="block space-y-2">
              <span className="block">1. Chọn đáp án rồi đợi thông báo <strong>Đã đồng bộ đáp án lên server</strong>.</span>
              <span className="block">2. Chỉ được vào thi mới trong nửa đầu thời lượng bài thi tính từ giờ mở phòng để đảm bảo đủ trọn thời gian làm bài.</span>
              <span className="block">3. Nộp bài trước khi hết giờ. Hệ thống tự thu bài khi hết thời lượng cá nhân hoặc khi đóng phòng.</span>
            </Text>
          </InfoNoticeBanner>
        )}

        {/* Khối lối tắt xem thống kê bài làm của phòng hiện tại */}
        <Card as="section" className="border border-line-subtle bg-surface-sunken p-4 shadow-none">
          <Button type="button" variant="ghost" className="h-auto w-full justify-between px-0 py-1 text-left text-sm font-semibold">
            {room.name}
            <ListChecks size={16} aria-hidden />
          </Button>
          <ul className="mt-3 m-0 list-none space-y-2 p-0">
            <li><ButtonLink to={`/student/rooms/${room.id}/summary`} variant="ghost" size="sm">Thống kê bài làm</ButtonLink></li>
          </ul>
        </Card>
      </section>

      {/* Cột phụ (phải): tóm tắt chế độ, thời lượng, giờ mở/đóng, hạn vào muộn và badge trạng thái */}
      <aside className="space-y-4">
        <Card as="section" className="space-y-3 border border-line-subtle bg-surface-card p-4 shadow-none">
          <Heading level={2} className="text-sm font-bold">Thông tin phòng thi</Heading>
          <ul className="m-0 list-none space-y-2 p-0 text-sm">
            <li className="flex items-center gap-2 text-fg-secondary">
              <Shield size={14} className="shrink-0 text-action-primary" aria-hidden />
              Chế độ: {isPractice ? 'Luyện tập' : 'Thi chính thức'}
            </li>
            <li className="flex items-center gap-2 text-fg-secondary">
              <Clock size={14} className="shrink-0 text-action-primary" aria-hidden />
              Thời lượng: {formatRoomDuration(room.durationSeconds, room.mode)}
            </li>
            <li className="flex items-start gap-2 text-fg-secondary">
              <CalendarClock size={14} className="mt-0.5 shrink-0 text-action-primary" aria-hidden />
              <span>Mở: {formatDateTime(room.startsAt)}<br />Đóng: {formatDateTime(room.endsAt)}</span>
            </li>
            {!isPractice && Number.isFinite(lateCutoffMs) ? (
              <li className="flex items-start gap-2 text-fg-secondary">
                <Clock size={14} className="mt-0.5 shrink-0 text-action-primary" aria-hidden />
                <span>Hạn vào thi: {formatDateTime(new Date(lateCutoffMs))}</span>
              </li>
            ) : null}
          </ul>
          <Badge tone={roomStatusTone(room.status)} size="sm">{roomStatusLabel(room.status)}</Badge>
        </Card>
      </aside>
    </div>
  )
}
