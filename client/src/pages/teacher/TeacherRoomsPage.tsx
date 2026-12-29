/**
 * @file TeacherRoomsPage.tsx
 * @route `/teacher/rooms` (đồng thời là trang đích mặc định khi chuyển hướng từ `/teacher`).
 *
 * Vai trò nghiệp vụ:
 * - Màn hình trung tâm quản lý toàn bộ danh sách phòng thi và phòng luyện tập của giáo viên.
 * - Hỗ trợ tạo phòng mới, làm mới danh sách thủ công, lọc theo trạng thái (`Tất cả`, `Chờ thi`, `Đang thi`, `Đã kết thúc`, `Luyện tập`)
 *   và tìm kiếm nhanh theo tên phòng, mã phòng (`id` hoặc `#id`) hoặc tên chủ phòng.
 * - Mỗi phòng được trình bày qua component con `TeacherApiRoomCard`.
 *
 * API / TanStack Query / Mutation sử dụng:
 * - `useRoomsListQuery()` -> gọi `GATEWAY_OPCODES.ROOM_LIST_REQ` trả về `RoomSummaryDto[]`.
 *
 * Sự kiện realtime liên quan:
 * - Không đăng ký broadcast PUSH trực tiếp; giáo viên có thể bấm nút "Làm mới" (`refetch`) hoặc quay lại để cập nhật cache.
 */
import { useState } from 'react'
import { Plus, RefreshCw, Search } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Input'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Box, Flex, VStack } from '@/components/ui/Layout'
import { Heading, Text } from '@/components/ui/Typography'
import { useRoomsListQuery } from '@/api'
import { TeacherApiRoomCard } from './TeacherApiRoomCard'

/**
 * Khóa bộ lọc trạng thái phòng thi trên thanh điều hướng tab/pill.
 */
export type RoomFilterKey = 'all' | 'waiting' | 'in_progress' | 'finished' | 'practice'

/**
 * Danh sách các nút bộ lọc trạng thái phòng thi hiển thị cho giáo viên.
 */
const FILTERS: Array<{ id: RoomFilterKey; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'waiting', label: 'Chờ thi' },
  { id: 'in_progress', label: 'Đang thi' },
  { id: 'finished', label: 'Đã kết thúc' },
  { id: 'practice', label: 'Luyện tập' },
]

/**
 * Trang danh sách phòng thi của giáo viên kèm thanh tìm kiếm và lọc trạng thái.
 *
 * @param Không nhận props (đọc danh sách phòng qua `useRoomsListQuery`).
 * @returns Giao diện gồm header hành động (Tạo phòng / Làm mới / Tìm kiếm), dãy nút lọc trạng thái và danh sách `TeacherApiRoomCard`.
 *
 * Thuật toán:
 * 1. Tải toàn bộ danh sách phòng từ Server C11.
 * 2. Lọc mảng `rooms` trực tiếp ở client qua 2 bước:
 *    - Khớp trạng thái (`filter`), hỗ trợ cả tên mới (`WAITING`/`RUNNING`/`ENDED`) lẫn giá trị cũ (`waiting`/`in_progress`/`finished`).
 *    - Khớp từ khóa `query` không phân biệt hoa/thường theo `roomName`, `String(id)`, `#id`, hoặc `ownerDisplayName`.
 */
export default function TeacherRoomsPage() {
  const { data: rooms = [], isLoading, refetch } = useRoomsListQuery()
  // Trạng thái bộ lọc tab đang kích hoạt và chuỗi từ khóa tìm kiếm tức thời.
  const [filter, setFilter] = useState<RoomFilterKey>('all')
  const [query, setQuery] = useState('')

  // Kết hợp lọc theo trạng thái phòng và tìm kiếm văn bản trên mảng dữ liệu đã cache.
  const filtered = rooms.filter((r) => {
    // Bước 1: Tách riêng phòng Luyện tập sang tab 'practice'; các tab trạng thái chỉ lọc phòng EXAM.
    const statusUpper = r.status?.toUpperCase()
    const isPractice = String(r.mode || '').toUpperCase() === 'PRACTICE'
    if (filter === 'practice' && !isPractice) return false
    if (filter === 'waiting' && (isPractice || (statusUpper !== 'WAITING' && r.status !== 'waiting'))) return false
    if (filter === 'in_progress' && (isPractice || (statusUpper !== 'RUNNING' && r.status !== 'in_progress'))) {
      return false
    }
    if (filter === 'finished' && (isPractice || (statusUpper !== 'ENDED' && r.status !== 'finished'))) return false

    // Bước 2: Nếu ô tìm kiếm trống thì giữ lại phòng; ngược lại kiểm tra khớp tên, mã phòng hoặc chủ phòng.
    const q = query.trim().toLowerCase()
    if (!q) return true
    return (
      r.roomName.toLowerCase().includes(q) ||
      String(r.id).includes(q) ||
      `#${r.id}`.includes(q) ||
      (r.ownerDisplayName ? r.ownerDisplayName.toLowerCase().includes(q) : false)
    )
  })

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

      {/* Thanh nút lọc nhanh theo trạng thái vòng đời phòng thi */}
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

      {/* Vùng hiển thị danh sách phòng thi sau khi lọc hoặc thẻ trạng thái rỗng */}
      <section aria-label="Danh sách phòng thi hệ thống" className="space-y-2.5">
        <Heading level={2} size="xs" className="text-fg-secondary">
          Danh sách phòng thi ({filtered.length})
        </Heading>

        {filtered.length > 0 ? (
          <ul className="m-0 list-none space-y-2.5 p-0">
            {filtered.map((room) => (
              <li key={room.id}>
                <TeacherApiRoomCard room={room} />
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
    </VStack>
  )
}
