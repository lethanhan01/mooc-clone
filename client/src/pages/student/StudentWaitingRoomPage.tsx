import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Clock, ListChecks, Shield } from 'lucide-react'
import { Card, Badge } from '@/components/ui/data-display'
import { Button, ButtonLink } from '@/components/ui/actions'
import { Heading, Text } from '@/components/ui/typography'
import { InfoNoticeBanner } from '@/components/student/InfoNoticeBanner'
import {
  useAcademicCatalogQuery,
  useJoinRoomMutation,
  useRoomDetailQuery,
  useStartAttemptMutation,
} from '@/hooks/queries'
import { useExamStore } from '@/stores/examStore'
import { extractInitialAnswersFromAttempt } from '@/components/exam/exam-session.utils'
import { gatewayClient } from '@/services/gatewayClient'
import { queryKeys } from '@/lib/query-keys'
import { formatDuration, roomStatusLabel, roomStatusTone } from '@/lib/room-status'
import { toast } from '@/lib/toast'

export default function StudentWaitingRoomPage() {
  const { roomId = '' } = useParams()
  const queryClient = useQueryClient()
  const { data: room, isLoading } = useRoomDetailQuery(roomId, { polling: true })
  const { data: catalog } = useAcademicCatalogQuery()
  const joinRoomMutation = useJoinRoomMutation()
  const startAttemptMutation = useStartAttemptMutation()
  const startSession = useExamStore((s) => s.startSession)
  const navigate = useNavigate()
  const [joinedWaiting, setJoinedWaiting] = useState(false)

  useEffect(() => {
    const unsubscribe = gatewayClient.onBroadcast((raw) => {
      if (!raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string; roomCode?: string }
      if (
        (ev.eventType === 'EXAM_STARTED' || ev.eventType === 'ROOM_OPENED') &&
        ev.roomCode?.toUpperCase() === roomId.toUpperCase()
      ) {
        toast.info('Phòng thi đã được mở! Bạn có thể bắt đầu làm bài ngay.')
        void queryClient.invalidateQueries({ queryKey: queryKeys.rooms.detail(roomId) })
      }
    })
    return unsubscribe
  }, [roomId, queryClient])

  if (isLoading) {
    return (
      <Card as="section" className="space-y-3 rounded-xl border-line-subtle bg-surface-card p-8 text-center shadow-none">
        <Text tone="muted">Đang tải thông tin phòng chờ thi...</Text>
      </Card>
    )
  }

  if (!room) {
    return (
      <Card as="section" className="space-y-3 rounded-xl border-line-subtle bg-surface-card p-8 text-center shadow-none">
        <Heading level={1} className="text-xl font-bold">
          Không tìm thấy phòng thi
        </Heading>
        <ButtonLink to="/student/dashboard" variant="outline">
          Quay lại khóa học của tôi
        </ButtonLink>
      </Card>
    )
  }

  const subject = catalog?.subjects.find((s) => s.id === room.subjectId)
  const statusUpper = room.status.toUpperCase()
  const isEnded = statusUpper === 'ENDED' || statusUpper === 'CANCELLED'
  const isWaiting = statusUpper === 'WAITING'
  const modeLabel = room.mode === 'PRACTICE' ? 'Luyện tập' : 'Thi chính thức'

  async function beginNow() {
    if (!room) return
    if (isEnded) {
      toast.error('Phòng thi đã kết thúc')
      return
    }
    try {
      await joinRoomMutation.mutateAsync(room.roomCode)
      if (isWaiting) {
        setJoinedWaiting(true)
      }
      const attempt = await startAttemptMutation.mutateAsync({
        roomCode: room.roomCode,
        mode: room.mode === 'PRACTICE' ? 'PRACTICE' : 'EXAM',
      })
      if (attempt.status && attempt.status !== 'IN_PROGRESS') {
        toast.info('Bạn đã hoàn thành bài thi trong phòng này')
        navigate(`/student/rooms/${room.roomCode}/summary?attemptId=${attempt.attemptId}`)
        return
      }
      const hydrated = extractInitialAnswersFromAttempt(attempt)
      startSession({
        attemptId: attempt.attemptId,
        roomCode: room.roomCode,
        durationSeconds: attempt.durationSeconds ?? room.durationSeconds,
        endsAt: attempt.deadlineAt ?? room.endsAt,
        serverNow: attempt.serverNow ?? room.serverNow,
        ...hydrated,
      })
      toast.success(isWaiting ? 'Đã ghi danh và chuẩn bị đề thi' : 'Bắt đầu làm bài thi chính thức')
      navigate(`/student/rooms/${room.roomCode}/exam`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể bắt đầu lượt thi. Vui lòng thử lại.'
      toast.error(msg)
    }
  }

  return (
    /* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Waiting layout] */
    <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6 lg:grid-cols-[1fr_280px]">
      <section className="space-y-4">
        <header className="flex flex-wrap items-start justify-between gap-3">
          {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Title] */}
          <div>
            <Heading level={1} className="text-xl font-bold sm:text-2xl">
              {room.name}
            </Heading>
            <Text size="sm" tone="muted">
              {subject ? `${subject.code} · ${subject.name}` : room.topic || room.roomCode}
            </Text>
          </div>
          {isEnded ? (
            <ButtonLink to="/student/history" variant="outline" size="md">
              Xem lịch sử thi
            </ButtonLink>
          ) : (
            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={joinRoomMutation.isPending || startAttemptMutation.isPending}
              onClick={beginNow}
            >
              {isWaiting && !joinedWaiting ? 'Vào làm bài ngay →' : 'Bắt đầu học →'}
            </Button>
          )}
        </header>

        <InfoNoticeBanner title="Sinh viên đọc kỹ trước khi làm bài thi">
          <Text size="sm" className="block space-y-2">
            <span className="block">
              1. Chọn đáp án rồi đợi thông báo <strong>Đã ghi nhận đáp án</strong> (Answer submitted).
            </span>
            <span className="block">
              2. Ô điều hướng câu sẽ đổi từ <span className="text-status-success-fg">xanh lá</span> sang{' '}
              <span className="text-action-primary">xanh dương</span> khi máy chủ xác nhận.
            </span>
            <span className="block">3. Nộp bài trước khi hết giờ. Hệ thống tự thu bài khi hết thời gian.</span>
          </Text>
        </InfoNoticeBanner>

        <Card as="section" className="border border-line-subtle bg-surface-sunken p-4 shadow-none">
          <Button
            type="button"
            variant="ghost"
            className="h-auto w-full justify-between px-0 py-1 text-left text-sm font-semibold"
          >
            {room.name}
            <ListChecks size={16} aria-hidden />
          </Button>
          <ul className="mt-3 m-0 list-none space-y-2 p-0">
            <li>
              <ButtonLink to={`/student/rooms/${roomId}/summary`} variant="ghost" size="sm">
                Thống kê bài làm
              </ButtonLink>
            </li>
          </ul>
        </Card>
      </section>

      <aside className="space-y-4">
        <Card as="section" className="space-y-3 border border-line-subtle bg-surface-card p-4 shadow-none">
          <Heading level={2} className="text-sm font-bold">
            Thông tin khóa học
          </Heading>
          <ul className="m-0 list-none space-y-2 p-0 text-sm">
            <li className="flex items-center gap-2 text-fg-secondary">
              <Shield size={14} className="text-action-primary" aria-hidden />
              Chế độ: {modeLabel}
            </li>
            <li className="flex items-center gap-2 text-fg-secondary">
              <Clock size={14} className="text-action-primary" aria-hidden />
              Thời gian làm bài: {formatDuration(room.durationSeconds)}
            </li>
          </ul>
          <Badge tone={roomStatusTone(room.status)} size="sm">
            {roomStatusLabel(room.status)}
          </Badge>
        </Card>
      </aside>
    </div>
  )
}
