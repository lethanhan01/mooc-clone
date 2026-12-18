import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Clock, ListChecks, Shield } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { InfoNoticeBanner } from '@/components/student/InfoNoticeBanner'
import { gatewayClient, queryKeys, useAcademicCatalogQuery, useJoinRoomMutation, useLeaveRoomMutation, useRoomDetailQuery, useStartAttemptMutation } from '@/api'
import { useAuthStore, useExamStore } from '@/store'
import { extractInitialAnswersFromAttempt } from '@/components/exam/exam-session.utils'
import { formatRoomDuration, roomStatusLabel, roomStatusTone } from '@/utils/room-status'
import { toast } from '@/utils/toast'

export default function StudentWaitingRoomPage() {
  const { roomId = '' } = useParams()
  const queryClient = useQueryClient()
  const currentUsername = useAuthStore((s) => s.user?.username ?? '')
  const { data: room, isLoading } = useRoomDetailQuery(roomId, { polling: true })
  const { data: catalog } = useAcademicCatalogQuery()
  const joinRoomMutation = useJoinRoomMutation()
  const leaveRoomMutation = useLeaveRoomMutation()
  const startAttemptMutation = useStartAttemptMutation()
  const startSession = useExamStore((s) => s.startSession)
  const navigate = useNavigate()
  const [joinedWaiting, setJoinedWaiting] = useState(false)

  useEffect(() => {
    return gatewayClient.onBroadcast((raw) => {
      if (!raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string; roomCode?: string }
      if ((ev.eventType === 'EXAM_STARTED' || ev.eventType === 'ROOM_OPENED') && ev.roomCode?.toUpperCase() === roomId.toUpperCase()) {
        toast.info('Phòng thi đã được mở! Bạn có thể bắt đầu làm bài ngay.')
        void queryClient.invalidateQueries({ queryKey: queryKeys.rooms.detail(roomId) })
      }
    })
  }, [roomId, queryClient])

  if (isLoading) return <PageStateCard message="Đang tải thông tin phòng chờ thi..." />
  if (!room) return <PageStateCard message="Không tìm thấy phòng thi" backTo="/student/dashboard" backLabel="Quay lại khóa học của tôi" />

  const subject = catalog?.subjects.find((s) => s.id === room.subjectId)
  const statusUpper = room.status.toUpperCase()
  const isPractice = room.mode === 'PRACTICE'
  const isEnded = statusUpper === 'ENDED' || statusUpper === 'CANCELLED'
  const isWaiting = statusUpper === 'WAITING'
  const isParticipant = joinedWaiting || Boolean(currentUsername && room.participantUsernames?.includes(currentUsername))

  async function toggleWaitingPresence() {
    if (!room) return
    try {
      if (isParticipant) {
        await leaveRoomMutation.mutateAsync(room.roomCode)
        setJoinedWaiting(false)
        toast.info(`Đã rời phòng chờ ${room.roomCode}`)
      } else {
        await joinRoomMutation.mutateAsync(room.roomCode)
        setJoinedWaiting(true)
        toast.success(`Đã ghi danh vào phòng chờ ${room.roomCode}`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái phòng chờ')
    }
  }

  async function beginNow() {
    if (!room) return
    if (isEnded) return void toast.error('Phòng thi đã kết thúc')
    try {
      await joinRoomMutation.mutateAsync(room.roomCode)
      if (isWaiting) setJoinedWaiting(true)
      const attempt = await startAttemptMutation.mutateAsync({ roomCode: room.roomCode, mode: room.mode === 'PRACTICE' ? 'PRACTICE' : 'EXAM' })
      if (attempt.status && attempt.status !== 'IN_PROGRESS') {
        toast.info('Bạn đã hoàn thành bài thi trong phòng này')
        navigate(`/student/rooms/${room.roomCode}/summary?attemptId=${attempt.attemptId}`)
        return
      }
      startSession({
        attemptId: attempt.attemptId, roomCode: room.roomCode,
        durationSeconds: isPractice ? 0 : (attempt.durationSeconds ?? room.durationSeconds),
        remainingSeconds: isPractice ? 0 : attempt.remainingSeconds,
        endsAt: isPractice ? null : (attempt.deadlineAt ?? room.endsAt),
        serverNow: attempt.serverNow ?? room.serverNow,
        cachedAttempt: attempt,
        ...extractInitialAnswersFromAttempt(attempt),
      })
      toast.success(isPractice ? 'Bắt đầu phiên luyện tập' : isWaiting ? 'Đã ghi danh và chuẩn bị đề thi' : 'Bắt đầu làm bài thi chính thức')
      navigate(`/student/rooms/${room.roomCode}/exam`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể bắt đầu lượt thi. Vui lòng thử lại.')
    }
  }

  return (
    <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6 lg:grid-cols-[1fr_280px]">
      <section className="space-y-4">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <Heading level={1} className="text-xl font-bold sm:text-2xl">{room.name}</Heading>
            <Text size="sm" tone="muted">{subject ? `${subject.code} · ${subject.name}` : room.topic || room.roomCode}</Text>
          </div>
          {isEnded ? (
            <ButtonLink to="/student/history" variant="outline" size="md">Xem lịch sử thi</ButtonLink>
          ) : (
            <div className="flex flex-wrap gap-2">
              {isWaiting ? (
                <Button type="button" variant="outline" size="md" disabled={joinRoomMutation.isPending || leaveRoomMutation.isPending} onClick={() => void toggleWaitingPresence()}>
                  {isParticipant ? 'Rời phòng' : 'Vào phòng chờ'}
                </Button>
              ) : null}
              <Button type="button" variant="primary" size="md" disabled={joinRoomMutation.isPending || startAttemptMutation.isPending} onClick={beginNow}>
                {isPractice ? 'Vào luyện tập →' : isWaiting && !isParticipant ? 'Vào làm bài ngay →' : 'Bắt đầu học →'}
              </Button>
            </div>
          )}
        </header>
        {isPractice ? (
          <InfoNoticeBanner title="Hướng dẫn phòng luyện tập">
            <Text size="sm" className="block space-y-2">
              <span className="block">1. Phòng luyện tập <strong>không giới hạn thời gian</strong> và được <strong>làm lại vô số lần</strong>.</span>
              <span className="block">2. Trong khi làm bài, bạn có thể bấm nút <strong>Xem đáp án</strong> ngay dưới câu hỏi hoặc nộp bài để xem lại chi tiết.</span>
              <span className="block">3. Lịch sử từng lần làm bài đều được lưu vào mục Lịch sử & Biểu đồ.</span>
            </Text>
          </InfoNoticeBanner>
        ) : (
          <InfoNoticeBanner title="Sinh viên đọc kỹ trước khi làm bài thi">
            <Text size="sm" className="block space-y-2">
              <span className="block">1. Chọn đáp án rồi đợi thông báo <strong>Đã ghi nhận đáp án</strong> (Answer submitted).</span>
              <span className="block">2. Ô điều hướng câu sẽ đổi từ <span className="text-status-success-fg">xanh lá</span> sang <span className="text-action-primary">xanh dương</span> khi máy chủ xác nhận.</span>
              <span className="block">3. Nộp bài trước khi hết giờ. Hệ thống tự thu bài khi hết thời gian.</span>
            </Text>
          </InfoNoticeBanner>
        )}
        <Card as="section" className="border border-line-subtle bg-surface-sunken p-4 shadow-none">
          <Button type="button" variant="ghost" className="h-auto w-full justify-between px-0 py-1 text-left text-sm font-semibold">{room.name}<ListChecks size={16} aria-hidden /></Button>
          <ul className="mt-3 m-0 list-none space-y-2 p-0">
            <li><ButtonLink to={`/student/rooms/${roomId}/summary`} variant="ghost" size="sm">Thống kê bài làm</ButtonLink></li>
          </ul>
        </Card>
      </section>
      <aside className="space-y-4">
        <Card as="section" className="space-y-3 border border-line-subtle bg-surface-card p-4 shadow-none">
          <Heading level={2} className="text-sm font-bold">Thông tin khóa học</Heading>
          <ul className="m-0 list-none space-y-2 p-0 text-sm">
            <li className="flex items-center gap-2 text-fg-secondary"><Shield size={14} className="text-action-primary" aria-hidden />Chế độ: {room.mode === 'PRACTICE' ? 'Luyện tập' : 'Thi chính thức'}</li>
            <li className="flex items-center gap-2 text-fg-secondary"><Clock size={14} className="text-action-primary" aria-hidden />Thời gian làm bài: {formatRoomDuration(room.durationSeconds, room.mode)}</li>
          </ul>
          <Badge tone={roomStatusTone(room.status)} size="sm">{roomStatusLabel(room.status)}</Badge>
        </Card>
      </aside>
    </div>
  )
}
