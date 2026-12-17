import { useQuery } from '@tanstack/react-query'
import { queryKeys } from '@/lib/query-keys'
import { roomService } from '@/services/room.service'
import type { CreateRoomRequest, RoomStatus, UpdateRoomRequest } from '@/types'
import { useInvalidatingMutation } from './queryHelpers'

/**
 * Tính chu kỳ Adaptive Short Polling theo trạng thái phòng thi:
 * - WAITING: 2000ms (2 giây) để bắt lệnh Bắt đầu phòng thi nhanh.
 * - RUNNING: 3000ms (3 giây) kết hợp đồng hồ nội suy Clock-Offset 1 giây ở Client.
 * - ENDED / CANCELLED: false (tự động ngắt Polling để giải phóng tài nguyên).
 */
export function computeAdaptiveRoomPollingInterval(status?: RoomStatus | string | null): number | false {
  if (!status) return false
  const normalized = status.toUpperCase()
  if (normalized === 'WAITING') return 2000
  if (normalized === 'RUNNING' || status === 'in_progress') return 3000
  return false
}

export function useRoomsListQuery() {
  return useQuery({
    queryKey: queryKeys.rooms.list(),
    queryFn: () => roomService.getRooms(),
  })
}

export function useRoomDetailQuery(roomCode: string, options?: { polling?: boolean }) {
  const enablePolling = options?.polling ?? true
  return useQuery({
    queryKey: queryKeys.rooms.detail(roomCode),
    queryFn: () => roomService.getRoomDetail(roomCode),
    enabled: Boolean(roomCode),
    refetchInterval: enablePolling
      ? (query) => computeAdaptiveRoomPollingInterval(query.state.data?.status)
      : false,
    refetchIntervalInBackground: false,
  })
}

export function useRoomResultsQuery(roomCode: string) {
  return useQuery({
    queryKey: queryKeys.rooms.results(roomCode),
    queryFn: () => roomService.getRoomResults(roomCode),
    enabled: Boolean(roomCode),
  })
}

export function useRoomLogsQuery(roomCode: string, options?: { polling?: boolean }) {
  return useQuery({
    queryKey: queryKeys.rooms.logs(roomCode),
    queryFn: () => roomService.getRoomLogs(roomCode),
    enabled: Boolean(roomCode),
    refetchInterval: options?.polling ? 3000 : false,
    refetchIntervalInBackground: false,
  })
}

export function useCreateRoomMutation() {
  return useInvalidatingMutation((payload: CreateRoomRequest) => roomService.createRoom(payload), [queryKeys.rooms.all])
}

export function useUpdateRoomMutation() {
  return useInvalidatingMutation(
    ({ id, payload }: { id: number; payload: UpdateRoomRequest }) => roomService.updateRoom(id, payload),
    [queryKeys.rooms.all]
  )
}

export function useDeleteRoomMutation() {
  return useInvalidatingMutation((id: number) => roomService.deleteRoom(id), [queryKeys.rooms.all])
}

export function useJoinRoomMutation() {
  return useInvalidatingMutation((roomCode: string) => roomService.joinRoom(roomCode), [queryKeys.rooms.all])
}

export function useLeaveRoomMutation() {
  return useInvalidatingMutation((roomCode: string) => roomService.leaveRoom(roomCode), [queryKeys.rooms.all])
}

export function useStartRoomMutation() {
  return useInvalidatingMutation((roomCode: string) => roomService.startRoom(roomCode), [queryKeys.rooms.all])
}

export function useFinishRoomMutation() {
  return useInvalidatingMutation((roomCode: string) => roomService.finishRoom(roomCode), [queryKeys.rooms.all])
}

export function useAssignRoomStudentsMutation() {
  return useInvalidatingMutation(
    ({ roomCode, studentIds }: { roomCode: string; studentIds: number[] }) =>
      roomService.assignStudentsToRoom(roomCode, studentIds),
    [queryKeys.rooms.all]
  )
}

export function useImportAssignRoomMutation() {
  return useInvalidatingMutation(
    ({
      roomCode,
      students,
    }: {
      roomCode: string
      students: Array<{ username?: string; fullName?: string; displayName?: string; email?: string }>
    }) => roomService.importAssignStudentsToRoom(roomCode, students),
    [queryKeys.rooms.all, queryKeys.students.all]
  )
}
