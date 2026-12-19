import { History } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Heading, Text } from '@/components/ui/Typography'
import { ButtonLink } from '@/components/ui/Button'
import { CourseCard } from '@/components/student/CourseCard'
import { useAcademicCatalogQuery, useRoomsListQuery } from '@/api'
import { useAuthStore } from '@/store'
import { formatDateTime } from '@/utils/date'
import { roomStatusLabel } from '@/utils/room-status'

export default function StudentDashboardPage() {
  const user = useAuthStore((s) => s.user)
  const { data: rooms = [], isLoading } = useRoomsListQuery()
  const { data: catalog } = useAcademicCatalogQuery()

  const subjects = catalog?.subjects ?? []

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Heading level={1} className="text-2xl font-bold text-fg-primary">
            Khóa học của tôi
          </Heading>
          <Text size="sm" tone="muted">
            Xin chào {user?.fullName || user?.username || ''} — các kỳ thi trực tuyến từ máy chủ
          </Text>
        </div>
        <ButtonLink to="/student/history" variant="outline" size="sm" leftIcon={<History size={14} />}>
          Lịch sử
        </ButtonLink>
      </header>

      {isLoading ? (
        <Card as="section" className="border border-line-subtle bg-surface-card p-6 text-center shadow-none">
          <Text tone="muted">Đang tải danh sách phòng thi từ máy chủ...</Text>
        </Card>
      ) : rooms.length === 0 ? (
        <Card as="section" className="border border-line-subtle bg-surface-card p-6 text-center shadow-none">
          <Text tone="muted">Hiện chưa có phòng thi nào được mở.</Text>
        </Card>
      ) : (
        <ul className="m-0 list-none space-y-4 p-0">
          {rooms.map((room) => {
            const subject = subjects.find((s) => s.id === room.subjectId)
            const upperStatus = room.status.toUpperCase()
            const ended = upperStatus === 'ENDED' || upperStatus === 'CANCELLED'
            return (
              <li key={room.id}>
                <CourseCard
                  title={room.roomName}
                  department={subject?.department ?? ''}
                  code={`#${room.id}${subject ? ` · ${subject.code} (${subject.name})` : room.topic ? ` · ${room.topic}` : ''} · ${formatDateTime(room.startsAt)} – ${formatDateTime(room.endsAt)}`}
                  statusLabel={`${room.mode === 'PRACTICE' ? 'Luyện tập (làm nhiều lần)' : 'Thi chính thức'} · ${roomStatusLabel(room.status)}`}
                  ended={ended}
                  href={ended ? '/student/history' : `/student/rooms/${room.id}/waiting`}
                />
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
