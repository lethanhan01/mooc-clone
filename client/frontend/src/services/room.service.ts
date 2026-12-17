import { gatewayClient, GATEWAY_OPCODES } from './gatewayClient'
import type {
  AuditLogResponse,
  BatchCreateRoomsResponse,
  CreateRoomRequest,
  RoomDetailResponse,
  RoomResultRow,
  RoomSummaryDto,
  UpdateRoomRequest,
} from '@/types'
import type { StudentCsvRow } from './studentAdmin.service'

export const roomService = {
  async getRooms(): Promise<RoomSummaryDto[]> {
    return gatewayClient.request<RoomSummaryDto[]>(GATEWAY_OPCODES.ROOM_LIST_REQ)
  },

  async getRoomById(id: number): Promise<RoomSummaryDto> {
    return gatewayClient.request<RoomSummaryDto>(GATEWAY_OPCODES.ROOM_LIST_REQ, { id })
  },

  async getRoomDetail(roomCode: string): Promise<RoomDetailResponse> {
    return gatewayClient.request<RoomDetailResponse>(GATEWAY_OPCODES.ROOM_LIST_REQ, { roomCode, detail: true })
  },

  async createRoom(payload: CreateRoomRequest): Promise<RoomSummaryDto | BatchCreateRoomsResponse> {
    return gatewayClient.request<RoomSummaryDto | BatchCreateRoomsResponse>(
      GATEWAY_OPCODES.ROOM_CREATE_REQ,
      payload
    )
  },

  async updateRoom(id: number, payload: UpdateRoomRequest): Promise<RoomSummaryDto> {
    return gatewayClient.request<RoomSummaryDto>(GATEWAY_OPCODES.ROOM_CREATE_REQ, { id, ...payload })
  },

  async deleteRoom(id: number): Promise<void> {
    await gatewayClient.request(GATEWAY_OPCODES.ROOM_CREATE_REQ, { id, action: 'delete' })
  },

  async joinRoom(roomCode: string): Promise<RoomSummaryDto> {
    return gatewayClient.request<RoomSummaryDto>(GATEWAY_OPCODES.ROOM_JOIN_REQ, { roomCode })
  },

  async leaveRoom(roomCode: string): Promise<void> {
    await gatewayClient.request(GATEWAY_OPCODES.ROOM_JOIN_REQ, { roomCode, action: 'leave' })
  },

  async startRoom(roomCode: string): Promise<void> {
    await gatewayClient.request(GATEWAY_OPCODES.EXAM_START_REQ, { roomCode })
  },

  async finishRoom(roomCode: string): Promise<Record<string, number>> {
    return gatewayClient.request<Record<string, number>>(GATEWAY_OPCODES.EXAM_SUBMIT_REQ, { roomCode })
  },

  async getRoomResults(roomCode: string): Promise<RoomResultRow[]> {
    return gatewayClient.request<RoomResultRow[]>(GATEWAY_OPCODES.ROOM_ADMIN_REQ, {
      action: 'results',
      roomCode,
    })
  },

  async getRoomLogs(roomCode: string): Promise<AuditLogResponse[]> {
    return gatewayClient.request<AuditLogResponse[]>(GATEWAY_OPCODES.ROOM_ADMIN_REQ, {
      action: 'logs',
      roomCode,
    })
  },

  async assignStudentsToRoom(
    roomCode: string,
    studentIds: number[]
  ): Promise<{ assignedCount: number; assignedStudentIds: number[] }> {
    return gatewayClient.request<{ assignedCount: number; assignedStudentIds: number[] }>(
      GATEWAY_OPCODES.ROOM_ADMIN_REQ,
      {
        action: 'assign',
        roomCode,
        studentIds,
      }
    )
  },

  async importAssignStudentsToRoom(
    roomCode: string,
    students: StudentCsvRow[]
  ): Promise<{ assignedCount: number; createdCount: number; assignedStudentIds: number[] }> {
    return gatewayClient.request<{
      assignedCount: number
      createdCount: number
      assignedStudentIds: number[]
    }>(GATEWAY_OPCODES.ROOM_ADMIN_REQ, {
      action: 'import-assign',
      roomCode,
      students,
    })
  },
}
