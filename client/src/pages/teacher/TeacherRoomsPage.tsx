import { useState } from 'react'
import { Plus, RefreshCw, Search } from 'lucide-react'
import { Card } from '@/components/ui/data-display'
import { Input } from '@/components/ui/forms'
import { Button, ButtonLink } from '@/components/ui/actions'
import { Box, Flex, VStack } from '@/components/ui/layout'
import { Heading, Text } from '@/components/ui/typography'
import { ConfirmDialog } from '@/components/ui/overlay'
import { useDeleteRoomMutation, useFinishRoomMutation, useRoomsListQuery } from '@/hooks/queries'
import { toast } from '@/lib/toast'
import { TeacherApiRoomCard } from '@/pages/teacher/rooms/TeacherApiRoomCard'
import {
  TeacherMockRoomsSection,
  type RoomFilterKey,
} from '@/pages/teacher/rooms/TeacherMockRoomsSection'

const FILTERS: Array<{ id: RoomFilterKey; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'waiting', label: 'Chờ thi' },
  { id: 'in_progress', label: 'Đang thi' },
  { id: 'finished', label: 'Đã kết thúc' },
]

export default function TeacherRoomsPage() {
  const { data: rooms = [], isLoading, refetch } = useRoomsListQuery()
  const deleteRoomMutation = useDeleteRoomMutation()
  const finishRoomMutation = useFinishRoomMutation()
  const [filter, setFilter] = useState<RoomFilterKey>('all')
  const [query, setQuery] = useState('')
  const [deleteId, setDeleteId] = useState<number | null>(null)

  const filtered = rooms.filter((r) => {
    const statusUpper = r.status?.toUpperCase()
    if (filter === 'waiting' && statusUpper !== 'WAITING' && r.status !== 'waiting') return false
    if (filter === 'in_progress' && statusUpper !== 'RUNNING' && r.status !== 'in_progress') {
      return false
    }
    if (filter === 'finished' && statusUpper !== 'ENDED' && r.status !== 'finished') return false

    const q = query.trim().toLowerCase()
    if (!q) return true
    return (
      r.roomName.toLowerCase().includes(q) ||
      r.roomCode.toLowerCase().includes(q) ||
      (r.ownerDisplayName ? r.ownerDisplayName.toLowerCase().includes(q) : false)
    )
  })

  async function handleCloseRoom(roomCode: string) {
    try {
      await finishRoomMutation.mutateAsync(roomCode)
      toast.success(`Đã kết thúc phòng thi ${roomCode}`)
    } catch {
      toast.error('Không thể kết thúc phòng thi')
    }
  }

  async function handleDeleteRoom() {
    if (!deleteId) return
    try {
      await deleteRoomMutation.mutateAsync(deleteId)
      toast.success('Đã xóa phòng thi thành công')
      setDeleteId(null)
    } catch {
      toast.error('Không thể xóa phòng thi')
    }
  }

  return (
    <VStack as="section" gap={5}>
      <VStack as="header" gap={3}>
        <VStack gap={1}>
          <Heading level={1} size="lg">
            Quản lý danh sách phòng thi
          </Heading>
          <Text size="sm" tone="muted">
            Quản lý các phòng thi, cấu hình đề thi, phân sinh viên và theo dõi trạng thái làm bài
          </Text>
        </VStack>

        <Flex
          direction="column"
          gap={3}
          className="sm:flex-row sm:items-center sm:justify-between"
        >
          <Flex align="center" gap={2} wrap="wrap">
            <ButtonLink to="/teacher/rooms/create" variant="primary" size="sm" leftIcon={<Plus size={14} />}>
              Tạo phòng thi mới
            </ButtonLink>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isLoading}
              leftIcon={<RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} />}
              onClick={() => void refetch()}
            >
              Làm mới
            </Button>
          </Flex>

          <Box className="w-full sm:w-72">
            <Input
              id="room-search"
              aria-label="Tìm phòng thi"
              placeholder="Tìm theo tên, mã phòng..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              leftIcon={<Search size={14} />}
              className="h-9"
            />
          </Box>
        </Flex>
      </VStack>

      <Flex as="nav" aria-label="Lọc trạng thái" wrap="wrap" gap={2}>
        {FILTERS.map((f) => (
          <Button
            key={f.id}
            type="button"
            size="sm"
            variant={filter === f.id ? 'primary' : 'outline'}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </Button>
        ))}
      </Flex>

      <TeacherMockRoomsSection filter={filter} query={query} />

      <section aria-label="Danh sách phòng thi hệ thống" className="space-y-2.5">
        <Heading level={2} size="xs" className="text-fg-secondary">
          Danh sách phòng thi ({filtered.length})
        </Heading>

        {filtered.length > 0 ? (
          <ul className="m-0 list-none space-y-2.5 p-0">
            {filtered.map((room) => (
              <li key={room.id}>
                <TeacherApiRoomCard
                  room={room}
                  onCloseRoom={(code) => void handleCloseRoom(code)}
                  onRequestDelete={setDeleteId}
                />
              </li>
            ))}
          </ul>
        ) : (
          <Card as="article" className="border border-line-subtle bg-surface-card p-8 text-center shadow-none">
            <Text size="sm" tone="muted">
              Không có phòng thi phù hợp bộ lọc
            </Text>
          </Card>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(deleteId)}
        onClose={() => setDeleteId(null)}
        title="Xóa phòng thi?"
        description="Phòng thi sẽ bị xóa vĩnh viễn khỏi cơ sở dữ liệu."
        confirmLabel="Xóa phòng"
        cancelLabel="Hủy"
        variant="danger"
        onConfirm={handleDeleteRoom}
      />
    </VStack>
  )
}
