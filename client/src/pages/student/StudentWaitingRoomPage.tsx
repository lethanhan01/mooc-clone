import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { CalendarClock, Clock, ListChecks, Shield } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { InfoNoticeBanner } from '@/components/student/InfoNoticeBanner'
import {
  gatewayClient,
  queryKeys,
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

export default function StudentWaitingRoomPage() {
  const { roomId = '' } = useParams()
  const numericRoomId = Number(roomId)
  const queryClient = useQueryClient()
  const currentUsername = useAuthStore((s) => s.user?.username ?? '')
  const { data: room, isLoading } = useRoomDetailQuery(roomId, { polling: true })
  const { data: catalog } = useAcademicCatalogQuery()
  const { data: myAttempts } = useMyAttemptsQuery()
  const joinRoomMutation = useJoinRoomMutation()
  const leaveRoomMutation = useLeaveRoomMutation()
  const startAttemptMutation = useStartAttemptMutation()
  const startSession = useExamStore((s) => s.startSession)
  const navigate = useNavigate()
  const [joinedWaiting, setJoinedWaiting] = useState(false)

  useEffect(() => {
    const targetId = room?.id ?? numericRoomId
    if (!Number.isInteger(targetId) || targetId <= 0) return
    return gatewayClient.onBroadcast((raw) => {
      if (!raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string; roomId?: number }
      if ((ev.eventType === 'EXAM_STARTED' || ev.eventType === 'ROOM_OPENED') && Number(ev.roomId) === targetId) {
        toast.info('Phòng thi đã mở theo lịch! Bạn có thể bắt đầu làm bài ngay.')
        void queryClient.invalidateQueries({ queryKey: queryKeys.rooms.detail(roomId) })
      }
    })
  }, [room?.id, numericRoomId, roomId, queryClient])

  if (isLoading) return <PageStateCard message="Đang tải thông tin phòng chờ thi..." />
  if (!room) return <PageStateCard message="Không tìm thấy phòng thi" backTo="/student/dashboard" backLabel="Quay lại khóa học của tôi" />

  const subject = catalog?.subjects.find((s) => s.id === room.subjectId)
  const statusUpper = room.status.toUpperCase()
  const isPractice = room.mode === 'PRACTICE'
  const isEnded = statusUpper === 'ENDED' || statusUpper === 'CANCELLED'
  const isWaiting = statusUpper === 'WAITING'
  const isParticipant = joinedWaiting || Boolean(currentUsername && room.participantUsernames?.includes(currentUsername))

  const existingAttempt = myAttempts?.items.find((a) => a.roomId === room.id)
  const hasExistingAttempt = Boolean(existingAttempt)
  const startsMs = Date.parse(room.startsAt)
  const serverNowMs = room.serverNow ? Date.parse(room.serverNow) : Date.now()
  const lateCutoffMs = Number.isFinite(startsMs) && room.durationSeconds > 0
    ? startsMs + Math.floor(room.durationSeconds * 500)
    : Number.NaN
  const isLateForExam =
    !isPractice &&
    !hasExistingAttempt &&
    !isWaiting &&
    !isEnded &&
    room.durationSeconds > 0 &&
    Number.isFinite(startsMs) &&
    2 * (serverNowMs - startsMs) > room.durationSeconds * 1000

  async function toggleWaitingPresence() {
    if (!room) return
    try {
      if (isParticipant) {
        await leaveRoomMutation.mutateAsync(room.id)
        setJoinedWaiting(false)
        toast.info(`Đã rời phòng chờ #${room.id}`)
      } else {
        await joinRoomMutation.mutateAsync(room.id)
        setJoinedWaiting(true)
        toast.success(`Đã ghi danh vào phòng chờ #${room.id}`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái phòng chờ')
    }
  }

  async function beginNow() {
    if (!room) return
    if (isEnded) return void toast.error('Phòng thi đã kết thúc')
    if (isWaiting) return void toast.info(`Phòng sẽ tự động mở lúc ${formatDateTime(room.startsAt)}`)
    if (isLateForExam) return void toast.error('Đã quá thời gian cho phép vào thi (vào muộn quá 50% thời lượng bài thi)')
    try {
      await joinRoomMutation.mutateAsync(room.id)
      const attempt = await startAttemptMutation.mutateAsync({ roomId: room.id, mode: isPractice ? 'PRACTICE' : 'EXAM' })
      if (attempt.status && attempt.status !== 'IN_PROGRESS') {
        toast.info('Bạn đã hoàn thành bài thi trong phòng này')
        navigate(`/student/rooms/${room.id}/summary?attemptId=${attempt.attemptId}`)
        return
      }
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

  const actionLabel = isPractice
    ? 'Vào luyện tập →'
    : existingAttempt?.status === 'IN_PROGRESS'
      ? 'Tiếp tục làm bài →'
      : 'Bắt đầu làm bài →'

  return (
    <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6 lg:grid-cols-[1fr_300px]">
      <section className="space-y-4">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <Heading level={1} className="text-xl font-bold sm:text-2xl">{room.name}</Heading>
            <Text size="sm" tone="muted">
              #{room.id} · {subject ? `${subject.code} · ${subject.name}` : room.topic || 'Phòng thi'}
            </Text>
          </div>
          {isEnded ? (
            <ButtonLink to="/student/history" variant="outline" size="md">Xem lịch sử thi</ButtonLink>
          ) : isWaiting ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant={isParticipant ? 'outline' : 'primary'}
                size="md"
                disabled={joinRoomMutation.isPending || leaveRoomMutation.isPending}
                onClick={() => void toggleWaitingPresence()}
              >
                {isParticipant ? 'Rời phòng chờ' : 'Vào phòng chờ'}
              </Button>
            </div>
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
        </header>

        {isWaiting ? (
          <InfoNoticeBanner title="Phòng thi chưa mở">
            <Text size="sm" className="block">
              Phòng thi sẽ tự động mở lúc <strong>{formatDateTime(room.startsAt)}</strong>. Bạn có thể bấm <strong>Vào phòng chờ</strong> trước và chờ đồng hồ tự kích hoạt.
            </Text>
          </InfoNoticeBanner>
        ) : null}

        {isLateForExam ? (
          <InfoNoticeBanner title="Không thể vào thi">
            <Text size="sm" className="block">
              Bạn đã đến muộn quá 50% thời lượng bài thi (hạn cuối vào thi: <strong>{formatDateTime(new Date(lateCutoffMs))}</strong>), nên hệ thống không cho phép bắt đầu lượt thi mới.
            </Text>
          </InfoNoticeBanner>
        ) : null}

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
