import { Badge, Card } from '@/components/ui/data-display'
import { ButtonLink } from '@/components/ui/actions'
import { Flex, VStack } from '@/components/ui/layout'
import { Heading, Text } from '@/components/ui/typography'
import type { Tone } from '@/lib/variants'
import type { RoomLifecycle } from '@/mocks/teacher-workflow.fixtures'
import { useMockTeacherStore } from '@/stores/mockTeacherStore'

export type RoomFilterKey = 'all' | 'waiting' | 'in_progress' | 'finished'

export interface TeacherMockRoomsSectionProps {
  filter?: RoomFilterKey
  query?: string
}

function lifecycleLabel(status: RoomLifecycle): string {
  switch (status) {
    case 'RUNNING':
      return 'Đang thi'
    case 'CLOSED':
      return 'Đã đóng'
    case 'DRAFT':
      return 'Nháp'
    case 'OPEN':
    default:
      return 'Sẵn sàng'
  }
}

function lifecycleTone(status: RoomLifecycle): Tone {
  switch (status) {
    case 'RUNNING':
      return 'success'
    case 'CLOSED':
      return 'neutral'
    case 'OPEN':
      return 'warning'
    case 'DRAFT':
    default:
      return 'info'
  }
}

function matchesLifecycleFilter(status: RoomLifecycle, filter: RoomFilterKey): boolean {
  if (filter === 'all') return true
  if (filter === 'waiting') return status === 'OPEN' || status === 'DRAFT'
  if (filter === 'in_progress') return status === 'RUNNING'
  if (filter === 'finished') return status === 'CLOSED'
  return true
}

export function TeacherMockRoomsSection({
  filter = 'all',
  query = '',
}: Readonly<TeacherMockRoomsSectionProps>) {
  const rooms = useMockTeacherStore((s) => s.rooms)
  const banks = useMockTeacherStore((s) => s.banks)

  const normalizedQuery = query.trim().toLowerCase()
  const filteredRooms = rooms.filter((item) => {
    if (!matchesLifecycleFilter(item.status, filter)) return false
    if (!normalizedQuery) return true
    const bank = banks.find((entry) => entry.id === item.questionBankId)
    return (
      item.name.toLowerCase().includes(normalizedQuery) ||
      item.classCode.toLowerCase().includes(normalizedQuery) ||
      (bank ? bank.name.toLowerCase().includes(normalizedQuery) : false)
    )
  })

  if (filteredRooms.length === 0) return null

  return (
    <section aria-label="Phòng thi phân công và lớp học" className="space-y-2.5">
      <Flex align="center" justify="between" gap={2}>
        <Heading level={2} size="xs" className="text-fg-secondary">
          Phòng thi lớp học & phân sinh viên ({filteredRooms.length})
        </Heading>
      </Flex>

      <ul className="m-0 list-none space-y-2.5 p-0">
        {filteredRooms.map((item) => {
          const bank = banks.find((entry) => entry.id === item.questionBankId)
          const modeLabel = item.mode === 'PRACTICE' ? 'Luyện tập' : 'Thi chính thức'
          return (
            <li key={item.id}>
              <Card
                as="article"
                className="border border-line-subtle bg-surface-card p-4 shadow-none transition-colors hover:border-line-default"
              >
                <Flex
                  direction="column"
                  gap={3}
                  className="sm:flex-row sm:items-center sm:justify-between"
                >
                  <VStack gap={1}>
                    <Flex align="center" gap={2} wrap="wrap">
                      <Text className="font-semibold text-fg-primary">{item.name}</Text>
                      <Badge tone="accent" size="sm">
                        {modeLabel}
                      </Badge>
                      <Badge tone={lifecycleTone(item.status)} size="sm">
                        {lifecycleLabel(item.status)}
                      </Badge>
                    </Flex>
                    <Text size="xs" tone="muted">
                      {item.classCode} · {item.assigneeIds.length}/{item.capacity} SV ·{' '}
                      {item.durationMinutes} phút ·{' '}
                      {bank ? `Ngân hàng: ${bank.name}` : 'Chưa chọn ngân hàng'}
                    </Text>
                  </VStack>

                  <Flex align="center" gap={2} wrap="wrap" className="shrink-0">
                    <ButtonLink to={`/teacher/rooms/${item.id}/edit`} variant="outline" size="sm">
                      Chỉnh sửa
                    </ButtonLink>
                    <ButtonLink to={`/teacher/rooms/${item.id}/assign`} variant="outline" size="sm">
                      Phân SV
                    </ButtonLink>
                    <ButtonLink to={`/teacher/rooms/${item.id}/logs`} variant="ghost" size="sm">
                      Log
                    </ButtonLink>
                  </Flex>
                </Flex>
              </Card>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
