/**
 * room.ts - Kiểu dữ liệu Phòng thi trắc nghiệm trực tuyến đồng bộ với Server DTOs.
 */

export type RoomStatus =
  | 'WAITING'
  | 'RUNNING'
  | 'ENDED'
  | 'CANCELLED'
  | 'waiting'
  | 'in_progress'
  | 'finished'
  | 'cancelled'

export type RoomVisibility = 'PUBLIC' | 'PRIVATE' | 'public' | 'private'
export type RoomMode = 'EXAM' | 'PRACTICE'

export interface AssignedStudentInfo {
  id: number
  username: string
  displayName: string
  email: string
}

export interface RoomSummaryDto {
  id: number
  roomCode: string
  roomName: string
  status: RoomStatus
  durationSeconds: number
  totalQuestions: number
  participantsCount: number
  ownerId?: number
  ownerDisplayName?: string
  subjectId?: number | null
  bankId?: number | null
  mode?: RoomMode | string
  topic?: string
  subjectName?: string
  openAt?: string | null
  closeAt?: string | null
  visibility?: RoomVisibility
}

export interface RoomMonitorRow {
  userId: number
  username: string
  displayName: string
  attemptStatus: string
  answeredCount: number
  totalQuestions: number
  score10: number
  tabSwitchCount: number
}

export interface RoomDetailResponse {
  id: number
  roomCode: string
  name: string
  description?: string
  topic?: string
  easyCount: number
  mediumCount: number
  hardCount: number
  visibility: RoomVisibility
  status: RoomStatus
  durationSeconds: number
  maxParticipants?: number | null
  openAt?: string | null
  closeAt?: string | null
  startedAt?: string | null
  endsAt?: string | null
  serverNow?: string | null
  ownerId?: number
  ownerDisplayName?: string
  subjectId?: number | null
  bankId?: number | null
  mode?: RoomMode | string
  subjectName?: string
  subjectCode?: string
  participantUsernames?: string[]
  assignedStudentIds?: number[]
  assignedStudents?: AssignedStudentInfo[]
  monitorRows?: RoomMonitorRow[]
}

export interface CreateRoomRequest {
  roomCode: string
  name: string
  description?: string
  topic?: string
  subjectId?: number
  bankId?: number
  mode?: RoomMode
  easyCount?: number
  mediumCount?: number
  hardCount?: number
  visibility: RoomVisibility
  durationSeconds: number
  maxParticipants?: number | null
  roomCount?: number
  openAt?: string
  closeAt?: string
  assignedStudentIds?: number[]
}

export interface UpdateRoomRequest {
  name?: string
  description?: string
  topic?: string
  visibility?: RoomVisibility
  mode?: RoomMode
  subjectId?: number
  bankId?: number
  durationSeconds?: number
  maxParticipants?: number | null
  openAt?: string
  closeAt?: string
}

export interface BatchCreateRoomsResponse {
  createdCount: number
  rooms: RoomSummaryDto[]
}

export interface RoomResultRow {
  userId: number
  username: string
  displayName: string
  email: string
  attemptId: number | null
  status: string
  totalQuestions: number
  answeredCount: number
  correctCount: number
  wrongCount: number
  score10: number
  correctPercent: number
  submittedAt: string | null
}
