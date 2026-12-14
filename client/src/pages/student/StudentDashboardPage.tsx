import { History } from 'lucide-react'
import { Card } from '@/components/ui/data-display'
import { Heading, Text } from '@/components/ui/typography'
import { ButtonLink } from '@/components/ui/actions'
import { CourseCard } from '@/components/student/CourseCard'
import { useAcademicCatalogQuery, useRoomsListQuery } from '@/hooks/queries'
import { useAuthStore } from '@/stores/authStore'
import { roomStatusLabel } from '@/lib/room-status'

export default function StudentDashboardPage() {
  const user = useAuthStore((s) => s.user)
  const { data: rooms = [], isLoading } = useRoomsListQuery()
  const { data: catalog } = useAcademicCatalogQuery()

  const subjects = catalog?.subjects ?? []

  return (
    /* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Page stack] */
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Title] */}
        <div>
          <Heading level={1} className="text-2xl font-bold text-fg-primary">
            Khóa học của tôi
          </Heading>
          <Text size="sm" tone="muted">
            Xin chào {user?.fullName ?? user?.email ?? 'sinh viên'} — các kỳ thi trực tuyến từ máy chủ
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
                  department={subject?.department ?? 'Khoa CNTT'}
                  code={`${room.roomCode}${subject ? ` · ${subject.code} (${subject.name})` : room.topic ? ` · ${room.topic}` : ''}`}
                  statusLabel={roomStatusLabel(room.status)}
                  ended={ended}
                  href={ended ? '/student/history' : `/student/rooms/${room.roomCode}/waiting`}
                />
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
