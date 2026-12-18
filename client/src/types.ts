export type Role = 'student' | 'teacher'

export interface AuthUser {
  userId: string
  username?: string
  email: string
  fullName: string
  roles: Role[]
  token?: string
  avatarUrl?: string | null
  studentId?: string | null
  department?: string | null
  memberId?: string | null
}

export interface LoginRequest { usernameOrEmail: string; password: string }
export interface RegisterRequest { username: string; email: string; password: string; displayName: string }
export interface ChangePasswordRequest { currentPassword: string; newPassword: string }
export interface UpdateProfileRequest { displayName: string; email: string }
export interface StudentExcelRow { username?: string; fullName?: string; displayName?: string; email?: string }

export interface UserProfileResponse {
  id: number; username: string; email: string; displayName: string; role: string; status: string; createdAt: string
}
export interface AuthResponse {
  userId: number | string; username: string; displayName: string; role: string; token?: string
}
export interface StudentAccountDto {
  id: number; username: string; fullName: string; displayName: string; email: string; status: string; tempPassword: string; createdAt: string
}
export interface ImportStudentsResponse { createdCount: number; skippedCount: number; students: StudentAccountDto[] }

export type DifficultyLevel = 'EASY' | 'MEDIUM' | 'HARD' | 'easy' | 'medium' | 'hard'
export type QuestionType = 'SINGLE_CHOICE' | 'MULTIPLE_CHOICE' | 'TRUE_FALSE' | 'SINGLE' | 'MULTI' | 'FILL'
export type QuestionStatus = 'ACTIVE' | 'DRAFT' | 'ARCHIVED'

export interface QuestionOptionResponse { id: number; content: string; position: number; isCorrect?: boolean | null }
export interface QuestionResponse {
  id: number; bankId?: number | null; topic: string; difficulty: DifficultyLevel; questionType: QuestionType
  content: string; status: QuestionStatus; options: QuestionOptionResponse[]; createdAt?: string
}
export interface CreateQuestionOptionRequest { content: string; position: number; isCorrect: boolean }
export interface CreateQuestionRequest {
  id?: number; bankId?: number | null; topic: string; difficulty: DifficultyLevel; questionType: QuestionType
  content: string; options: CreateQuestionOptionRequest[]
}

export interface SemesterDto { id: number; code: string; label: string; isCurrent: boolean }
export interface SubjectDto { id: number; code: string; name: string; semesterId: number; department: string }
export interface AcademicCatalogResponse { semesters: SemesterDto[]; subjects: SubjectDto[] }
export interface CreateSubjectRequest { code: string; name: string; department?: string; semesterId?: number }

export interface QuestionBankDto {
  id: number; name: string; subjectId: number; subjectCode: string; subjectName: string
  description: string; tags: string[]; updatedAt: string; questionCount: number; questions?: QuestionResponse[]
}
export interface CreateBankRequest { name: string; subjectId: number; description?: string; tags?: string[] | string }
export interface UpdateBankRequest { id: number; name?: string; subjectName?: string; description?: string; tags?: string[] | string }
export interface ImportQuestionsResponse { importedCount: number; skippedCount: number }

export type RoomStatus = 'WAITING' | 'RUNNING' | 'ENDED' | 'CANCELLED' | 'waiting' | 'in_progress' | 'finished' | 'cancelled'
export type RoomVisibility = 'PUBLIC' | 'PRIVATE' | 'public' | 'private'
export type RoomMode = 'EXAM' | 'PRACTICE'

export interface AssignedStudentInfo { id: number; username: string; displayName: string; email: string }

export interface RoomSummaryDto {
  id: number; roomCode: string; roomName: string; status: RoomStatus; durationSeconds: number
  totalQuestions: number; participantsCount: number; ownerId?: number; ownerDisplayName?: string
  subjectId?: number | null; bankId?: number | null; mode?: RoomMode | string; topic?: string
  subjectName?: string; visibility?: RoomVisibility
}

export interface RoomMonitorRow {
  userId: number; username: string; displayName: string; attemptStatus: string
  answeredCount: number; totalQuestions: number; score10: number; tabSwitchCount: number
}

export interface RoomDetailResponse {
  id: number; roomCode: string; name: string; description?: string; topic?: string
  easyCount: number; mediumCount: number; hardCount: number; visibility: RoomVisibility; status: RoomStatus
  durationSeconds: number; maxParticipants?: number | null
  startedAt?: string | null; endsAt?: string | null; serverNow?: string | null; ownerId?: number
  ownerDisplayName?: string; subjectId?: number | null; bankId?: number | null; mode?: RoomMode | string
  subjectName?: string; subjectCode?: string; participantUsernames?: string[]; assignedStudentIds?: number[]
  assignedStudents?: AssignedStudentInfo[]; monitorRows?: RoomMonitorRow[]
}

export interface CreateRoomRequest {
  roomCode: string; name: string; description?: string; topic?: string; subjectId?: number; bankId?: number
  mode?: RoomMode; totalQuestions?: number; questionCount?: number
  easyCount?: number; mediumCount?: number; hardCount?: number; visibility: RoomVisibility
  durationSeconds: number; maxParticipants?: number | null; roomCount?: number
  assignedStudentIds?: number[]
}
export interface UpdateRoomRequest {
  name?: string; description?: string; topic?: string; visibility?: RoomVisibility; mode?: RoomMode
  subjectId?: number; bankId?: number; totalQuestions?: number; questionCount?: number
  easyCount?: number; mediumCount?: number; hardCount?: number
  durationSeconds?: number; maxParticipants?: number | null
}
export interface BatchCreateRoomsResponse { createdCount: number; rooms: RoomSummaryDto[] }

export interface RoomResultRow {
  userId: number; username: string; displayName: string; email: string; attemptId: number | null; status: string
  totalQuestions: number; answeredCount: number; correctCount: number; wrongCount: number
  score10: number; correctPercent: number; submittedAt: string | null
}
export interface RoomResultsSummary {
  submittedCount: number; totalStudents: number; averageScore10: number; highestScore10: number; passRate: number
}
export interface RoomResultsResponse { rows: RoomResultRow[]; summary: RoomResultsSummary }

export type AttemptMode = 'EXAM' | 'PRACTICE'
export type AttemptStatus = 'IN_PROGRESS' | 'SUBMITTED' | 'AUTO_SUBMITTED' | 'ABANDONED'

export interface StartAttemptRequest {
  roomCode?: string; mode: AttemptMode; topic?: string; difficulty?: string
  questionCount?: number; bankId?: number; durationSeconds?: number
}
export interface SubmitAnswerRequest {
  questionId: number; selectedOptionId?: number | null; selectedOptionIds?: number[]; answerText?: string
}
export interface AttemptAnswerResponse {
  questionId: number; position: number; selectedOptionId?: number | null; selectedOptionIds?: number[]
  answerText?: string; answeredAt?: string | null; isCorrect?: boolean; isFlagged?: boolean
}
export interface ServerStatsDto { status: string; onlineSockets: number; activeSessions: number; totalAuditLogs: number }
export interface AttemptTopicBreakdown {
  topic: string; totalQuestions: number; correctCount: number; score10: number; correctPercent: number
}

export interface AttemptHistoryItem {
  attemptId: number; roomId?: number | null; roomCode?: string | null; roomName: string; subject: string
  displaySubject: string; topics: string[]; mode: AttemptMode | string; status: AttemptStatus | string
  totalQuestions: number; answeredCount: number; correctCount: number; wrongCount: number
  score10: number; correctPercent: number; effectiveScore10: number; effectiveCorrectCount: number
  effectiveTotalQuestions: number; effectivePercent: number; isPartialSubjectScore: boolean
  startedAt: string; submittedAt?: string | null; topicBreakdowns: AttemptTopicBreakdown[]
}
export interface HistorySummaryStats {
  totalCount: number; examCount: number; practiceCount: number
  averageScore10: number; highestScore10: number; averageAccuracy: number
}
export interface SubjectAveragePoint {
  subject: string; shortSubject: string; averageScore10: number; averageAccuracy: number
  attemptCount: number; totalQuestions: number
}
export interface AttemptHistoryResponse {
  items: AttemptHistoryItem[]
  availableSubjects: string[]
  subjectAverages: SubjectAveragePoint[]
  summary: HistorySummaryStats
}

export interface AttemptQuestionResponse extends QuestionResponse { position?: number }
export interface AttemptResultResponse {
  attemptId: number; userId: number; username: string; displayName: string; roomId?: number | null
  roomCode?: string | null; roomName?: string | null; mode: AttemptMode; status: AttemptStatus
  startedAt: string; deadlineAt?: string | null; serverNow?: string | null; submittedAt?: string | null
  durationSeconds?: number; remainingSeconds?: number; totalQuestions: number; answeredCount: number
  correctCount: number; wrongCount: number; unansweredCount: number; score10: number; correctPercent: number
  answers: AttemptAnswerResponse[]; questions?: AttemptQuestionResponse[]; topicBreakdowns?: AttemptTopicBreakdown[]
}

export interface AuditLogResponse {
  id: number; actorUserId?: number | null; actorDisplayName?: string | null; action: string
  entityType: string; entityId?: number | null; ipAddress?: string | null; metadata?: string | null; occurredAt: string
}
