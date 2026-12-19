import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { AUTH_STORAGE_KEY, useAuthStore } from '@/store'
import type {
  AcademicCatalogResponse,
  AttemptHistoryResponse,
  AttemptResultResponse,
  AuditLogResponse,
  AuthResponse,
  ChangePasswordRequest,
  CreateBankRequest,
  CreateQuestionRequest,
  CreateRoomRequest,
  CreateSemesterRequest,
  CreateSubjectRequest,
  ImportQuestionsResponse,
  ImportStudentsResponse,
  LoginRequest,
  QuestionBankDto,
  QuestionResponse,
  RegisterRequest,
  RoomDetailResponse,
  RoomResultsResponse,
  RoomStatus,
  RoomSummaryDto,
  SemesterDto,
  ServerStatsDto,
  StartAttemptRequest,
  StudentAccountDto,
  StudentExcelRow,
  SubjectDto,
  SubmitAnswerRequest,
  UpdateBankRequest,
  UpdateProfileRequest,
  UpdateRoomRequest,
  UpdateSemesterRequest,
  UpdateSubjectRequest,
  UserProfileResponse,
} from '@/types'

export interface GatewayApi {
  request: <T = unknown>(msgType: number, payload?: unknown) => Promise<T>
  onPush: (callback: (data: unknown) => void) => () => void
  isDesktop: boolean
  readSessionFile: () => string | null
  writeSessionFile: (jsonText: string) => boolean
  deleteSessionFile: () => boolean
}

declare global {
  interface Window { gatewayApi?: GatewayApi }
}

export const GATEWAY_OPCODES = {
  AUTH_LOGIN_REQ: 0x01,
  AUTH_REGISTER_REQ: 0x03,
  ROOM_LIST_REQ: 0x10,
  ROOM_CREATE_REQ: 0x12,
  ROOM_JOIN_REQ: 0x14,
  EXAM_START_REQ: 0x20,
  EXAM_SUBMIT_REQ: 0x22,
  BANK_LIST_REQ: 0x30,
  BANK_MUTATE_REQ: 0x32,
  STUDENT_ADMIN_REQ: 0x34,
  ROOM_ADMIN_REQ: 0x36,
  PING: 0xfe,
} as const

function readAuthCtx() {
  try {
    const raw = sessionStorage.getItem(AUTH_STORAGE_KEY)
    if (!raw) return {}
    const u = (JSON.parse(raw) as { state?: { user?: { username?: string; token?: string } | null } })?.state?.user
    if (!u) return {}
    const username = u.username || undefined
    return { ...(username ? { username } : {}), ...(u.token ? { token: u.token } : {}) }
  } catch { return {} }
}

export const gatewayClient = {
  isDesktop: () => typeof window !== 'undefined' && !!window.gatewayApi?.isDesktop,
  async request<T = unknown>(msgType: number, payload: unknown = {}): Promise<T> {
    if (!this.isDesktop() || !window.gatewayApi) {
      throw new Error('Không thể kết nối đến server (vui lòng bật server và chạy ứng dụng Desktop)')
    }
    const enriched =
      typeof payload === 'object' && payload !== null && !Array.isArray(payload)
        ? { ...readAuthCtx(), ...(payload as Record<string, unknown>) }
        : payload
    return window.gatewayApi.request<T>(msgType, enriched)
  },
  onBroadcast: (cb: (data: unknown) => void) =>
    typeof window !== 'undefined' && window.gatewayApi ? window.gatewayApi.onPush(cb) : () => {},
  getServerStats: () => gatewayClient.request<ServerStatsDto>(GATEWAY_OPCODES.PING, { action: 'stats' }),
}

export const queryKeys = {
  rooms: {
    all: ['rooms'] as const,
    list: () => ['rooms', 'list'] as const,
    detail: (id: number | string) => ['rooms', 'detail', String(id)] as const,
    results: (roomId: number | string) => ['rooms', 'results', String(roomId)] as const,
    logs: (roomId: number | string) => ['rooms', 'logs', String(roomId)] as const,
  },
  academic: { all: ['academic'] as const, catalog: () => ['academic', 'catalog'] as const },
  banks: {
    all: ['banks'] as const,
    list: (filter?: { subjectId?: number; semesterId?: number }) =>
      ['banks', 'list', filter?.semesterId ?? 'all-sem', filter?.subjectId ?? 'all-sub'] as const,
    detail: (id: string) => ['banks', 'detail', id] as const,
  },
  questions: {
    all: ['questions'] as const,
    list: () => ['questions', 'list'] as const,
    detail: (id: string) => ['questions', 'detail', id] as const,
    byBank: (bankId: number | string) => ['questions', 'byBank', String(bankId)] as const,
    byTopic: (topic: string) => ['questions', 'byTopic', topic] as const,
  },
  students: { all: ['students'] as const, list: () => ['students', 'list'] as const },
  attempts: {
    all: ['attempts'] as const,
    list: (userId?: string) => ['attempts', 'list', userId ?? 'anon'] as const,
    detail: (id: string) => ['attempts', 'detail', id] as const,
  },
  auditLogs: { all: ['auditLogs'] as const, list: () => ['auditLogs', 'list'] as const },
} as const

function useMut<TData, TVariables>(
  mutationFn: (v: TVariables) => Promise<TData>,
  invalidate: QueryKey[],
  onSuccessExtra?: (data: TData, qc: ReturnType<typeof useQueryClient>) => void
) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: (data) => {
      invalidate.forEach((key) => void qc.invalidateQueries({ queryKey: key }))
      onSuccessExtra?.(data, qc)
    },
  })
}

export const authService = {
  register: (p: RegisterRequest) => gatewayClient.request<UserProfileResponse>(GATEWAY_OPCODES.AUTH_REGISTER_REQ, p),
  login: (p: LoginRequest) => gatewayClient.request<AuthResponse>(GATEWAY_OPCODES.AUTH_LOGIN_REQ, p),
  getMe: () => gatewayClient.request<UserProfileResponse>(GATEWAY_OPCODES.AUTH_LOGIN_REQ, { action: 'me' }),
  changePassword: (p: ChangePasswordRequest) => gatewayClient.request<{ success: boolean; message: string }>(GATEWAY_OPCODES.AUTH_LOGIN_REQ, { action: 'change-password', ...p }),
  updateProfile: (p: UpdateProfileRequest) => gatewayClient.request<UserProfileResponse>(GATEWAY_OPCODES.AUTH_LOGIN_REQ, { action: 'update-profile', ...p }),
  async logout() {
    try { await gatewayClient.request(GATEWAY_OPCODES.AUTH_LOGIN_REQ, { action: 'logout' }) } catch { /* ignore */ }
    finally { useAuthStore.getState().clearAuth() }
  },
}

export const roomService = {
  getRooms: () => gatewayClient.request<RoomSummaryDto[]>(GATEWAY_OPCODES.ROOM_LIST_REQ),
  getRoomDetail: (roomId: number | string) => gatewayClient.request<RoomDetailResponse>(GATEWAY_OPCODES.ROOM_LIST_REQ, { roomId: Number(roomId), detail: true }),
  createRoom: (p: CreateRoomRequest) => gatewayClient.request<RoomSummaryDto>(GATEWAY_OPCODES.ROOM_CREATE_REQ, p),
  updateRoom: (id: number, p: UpdateRoomRequest) => gatewayClient.request<RoomSummaryDto>(GATEWAY_OPCODES.ROOM_CREATE_REQ, { id, ...p }),
  deleteRoom: (id: number) => gatewayClient.request(GATEWAY_OPCODES.ROOM_CREATE_REQ, { id, action: 'delete' }),
  joinRoom: (roomId: number) => gatewayClient.request<RoomSummaryDto>(GATEWAY_OPCODES.ROOM_JOIN_REQ, { roomId }),
  leaveRoom: (roomId: number) => gatewayClient.request(GATEWAY_OPCODES.ROOM_JOIN_REQ, { roomId, action: 'leave' }),
  finishRoom: (roomId: number) => gatewayClient.request<Record<string, number>>(GATEWAY_OPCODES.EXAM_SUBMIT_REQ, { roomId }),
  getRoomResults: (roomId: number | string) => gatewayClient.request<RoomResultsResponse>(GATEWAY_OPCODES.ROOM_ADMIN_REQ, { action: 'results', roomId: Number(roomId) }),
  getRoomLogs: (roomId: number | string) => gatewayClient.request<AuditLogResponse[]>(GATEWAY_OPCODES.ROOM_ADMIN_REQ, { action: 'logs', roomId: Number(roomId) }),
  assignStudentsToRoom: (roomId: number, studentIds: number[]) =>
    gatewayClient.request<{ assignedCount: number; assignedStudentIds: number[] }>(GATEWAY_OPCODES.ROOM_ADMIN_REQ, { action: 'assign', roomId, studentIds }),
  importAssignStudentsToRoom: (roomId: number, students: StudentExcelRow[]) =>
    gatewayClient.request<{ assignedCount: number; createdCount: number; assignedStudentIds: number[] }>(GATEWAY_OPCODES.ROOM_ADMIN_REQ, { action: 'import-assign', roomId, students }),
}

export const attemptService = {
  startAttempt: (p: StartAttemptRequest) => gatewayClient.request<AttemptResultResponse>(GATEWAY_OPCODES.EXAM_START_REQ, p),
  submitAnswer: (attemptId: number, p: SubmitAnswerRequest) => gatewayClient.request(GATEWAY_OPCODES.EXAM_SUBMIT_REQ, { attemptId, ...p }),
  submitExam: (attemptId: number) => gatewayClient.request<AttemptResultResponse>(GATEWAY_OPCODES.EXAM_SUBMIT_REQ, { attemptId }),
  toggleFlag: (attemptId: number, questionId: number, isFlagged: boolean) =>
    gatewayClient.request<{ isFlagged: boolean }>(GATEWAY_OPCODES.EXAM_SUBMIT_REQ, { action: 'toggle-flag', attemptId, questionId, isFlagged }),
  reportTabSwitch: (attemptId: number) => gatewayClient.request(GATEWAY_OPCODES.EXAM_SUBMIT_REQ, { action: 'tab-switch', attemptId }),
  getResult: (attemptId: number) => gatewayClient.request<AttemptResultResponse>(GATEWAY_OPCODES.EXAM_SUBMIT_REQ, { attemptId, action: 'result' }),
  getMyAttempts: () => gatewayClient.request<AttemptHistoryResponse>(GATEWAY_OPCODES.ROOM_LIST_REQ, { type: 'my-attempts' }),
}

export const academicService = {
  getCatalog: () => gatewayClient.request<AcademicCatalogResponse>(GATEWAY_OPCODES.BANK_LIST_REQ, { type: 'semesters-subjects' }),
  getBanks: (filter?: { subjectId?: number; semesterId?: number }) =>
    gatewayClient.request<QuestionBankDto[]>(GATEWAY_OPCODES.BANK_LIST_REQ, {
      ...(filter?.subjectId ? { subjectId: filter.subjectId } : {}),
      ...(filter?.semesterId ? { semesterId: filter.semesterId } : {}),
    }),
  getBankDetail: (bankId: number | string) => gatewayClient.request<QuestionBankDto>(GATEWAY_OPCODES.BANK_LIST_REQ, { bankId: Number(bankId) }),
  createSemester: (p: CreateSemesterRequest) => gatewayClient.request<SemesterDto>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'create-semester', ...p }),
  updateSemester: (p: UpdateSemesterRequest) => gatewayClient.request<SemesterDto>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'update-semester', ...p }),
  deleteSemester: (semesterId: number) => gatewayClient.request<{ deleted: boolean }>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'delete-semester', semesterId }),
  createBank: (p: CreateBankRequest) => gatewayClient.request<QuestionBankDto>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'create-bank', ...p }),
  updateBank: (p: UpdateBankRequest) => gatewayClient.request<QuestionBankDto>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'update-bank', ...p }),
  deleteBank: (id: number) => gatewayClient.request(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'delete-bank', id }),
  createSubject: (p: CreateSubjectRequest) => gatewayClient.request<SubjectDto & { bank?: QuestionBankDto }>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'create-subject', ...p }),
  updateSubject: (p: UpdateSubjectRequest) => gatewayClient.request<SubjectDto>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'update-subject', ...p }),
  deleteSubject: (subjectId: number) => gatewayClient.request<{ deleted: boolean }>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'delete-subject', subjectId }),
  importQuestionsToBank: (bankId: number, questions: CreateQuestionRequest[]) =>
    gatewayClient.request<ImportQuestionsResponse>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'import-questions', bankId, questions }),
}

export const questionService = {
  getQuestions: () => gatewayClient.request<QuestionResponse[]>(GATEWAY_OPCODES.ROOM_LIST_REQ, { type: 'questions' }),
  getQuestionsByBank: (bankId: number) => gatewayClient.request<QuestionResponse[]>(GATEWAY_OPCODES.ROOM_LIST_REQ, { bankId }),
  getQuestionsByTopic: (topic: string) => gatewayClient.request<QuestionResponse[]>(GATEWAY_OPCODES.ROOM_LIST_REQ, { topic }),
  getQuestionById: (id: number) => gatewayClient.request<QuestionResponse>(GATEWAY_OPCODES.ROOM_LIST_REQ, { questionId: id }),
  createQuestion: (p: CreateQuestionRequest) => gatewayClient.request<QuestionResponse>(GATEWAY_OPCODES.ROOM_CREATE_REQ, { question: p }),
  updateQuestion: (id: number, p: CreateQuestionRequest) => gatewayClient.request<QuestionResponse>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'update-question', question: { ...p, id } }),
  deleteQuestion: (id: number) => gatewayClient.request(GATEWAY_OPCODES.ROOM_CREATE_REQ, { questionId: id, action: 'delete' }),
}

export const studentAdminService = {
  listStudents: () => gatewayClient.request<StudentAccountDto[]>(GATEWAY_OPCODES.STUDENT_ADMIN_REQ, { action: 'list' }),
  importStudents: (students: StudentExcelRow[]) => gatewayClient.request<ImportStudentsResponse>(GATEWAY_OPCODES.STUDENT_ADMIN_REQ, { action: 'import', students }),
  deleteStudent: (studentId: number) => gatewayClient.request(GATEWAY_OPCODES.STUDENT_ADMIN_REQ, { action: 'delete', studentId }),
}

export const auditService = {
  getLogs: () => gatewayClient.request<AuditLogResponse[]>(GATEWAY_OPCODES.ROOM_LIST_REQ, { type: 'audit-logs' }),
}

export function computeAdaptiveRoomPollingInterval(status?: RoomStatus | string | null): number | false {
  const s = status?.toUpperCase()
  if (s === 'WAITING') return 2000
  if (s === 'RUNNING' || status === 'in_progress') return 3000
  return false
}

export const useRoomsListQuery = () => useQuery({ queryKey: queryKeys.rooms.list(), queryFn: roomService.getRooms })
export const useRoomDetailQuery = (roomId: number | string, options?: { polling?: boolean }) => {
  const numId = Number(roomId)
  return useQuery({
    queryKey: queryKeys.rooms.detail(roomId),
    queryFn: () => roomService.getRoomDetail(numId),
    enabled: Number.isInteger(numId) && numId > 0,
    refetchInterval: (options?.polling ?? true) ? (q) => computeAdaptiveRoomPollingInterval(q.state.data?.status) : false,
    refetchIntervalInBackground: false,
  })
}
export const useRoomResultsQuery = (roomId: number | string) => {
  const numId = Number(roomId)
  return useQuery({ queryKey: queryKeys.rooms.results(roomId), queryFn: () => roomService.getRoomResults(numId), enabled: Number.isInteger(numId) && numId > 0 })
}
export const useRoomLogsQuery = (roomId: number | string, options?: { polling?: boolean }) => {
  const numId = Number(roomId)
  return useQuery({ queryKey: queryKeys.rooms.logs(roomId), queryFn: () => roomService.getRoomLogs(numId), enabled: Number.isInteger(numId) && numId > 0, refetchInterval: options?.polling ? 3000 : false, refetchIntervalInBackground: false })
}

export const useCreateRoomMutation = () => useMut(roomService.createRoom, [queryKeys.rooms.all])
export const useUpdateRoomMutation = () => useMut(({ id, payload }: { id: number; payload: UpdateRoomRequest }) => roomService.updateRoom(id, payload), [queryKeys.rooms.all])
export const useDeleteRoomMutation = () => useMut(roomService.deleteRoom, [queryKeys.rooms.all])
export const useJoinRoomMutation = () => useMut(roomService.joinRoom, [queryKeys.rooms.all])
export const useLeaveRoomMutation = () => useMut(roomService.leaveRoom, [queryKeys.rooms.all])
export const useFinishRoomMutation = () => useMut(roomService.finishRoom, [queryKeys.rooms.all])
export const useAssignRoomStudentsMutation = () => useMut(({ roomId, studentIds }: { roomId: number; studentIds: number[] }) => roomService.assignStudentsToRoom(roomId, studentIds), [queryKeys.rooms.all])
export const useImportAssignRoomMutation = () => useMut(({ roomId, students }: { roomId: number; students: StudentExcelRow[] }) => roomService.importAssignStudentsToRoom(roomId, students), [queryKeys.rooms.all, queryKeys.students.all])

export const useAcademicCatalogQuery = () => useQuery({ queryKey: queryKeys.academic.catalog(), queryFn: academicService.getCatalog })
export const useBanksListQuery = (filter?: { subjectId?: number; semesterId?: number }) =>
  useQuery({ queryKey: queryKeys.banks.list(filter), queryFn: () => academicService.getBanks(filter) })
export const useBankDetailQuery = (bankId: number | string) => {
  const num = Number(bankId)
  return useQuery({ queryKey: queryKeys.banks.detail(String(bankId)), queryFn: () => academicService.getBankDetail(bankId), enabled: Boolean(bankId) && Number.isFinite(num) && num > 0 })
}
export const useCreateSemesterMutation = () => useMut(academicService.createSemester, [queryKeys.academic.all, queryKeys.banks.all])
export const useUpdateSemesterMutation = () => useMut(academicService.updateSemester, [queryKeys.academic.all, queryKeys.banks.all])
export const useDeleteSemesterMutation = () => useMut(academicService.deleteSemester, [queryKeys.academic.all, queryKeys.banks.all])
export const useCreateBankMutation = () => useMut(academicService.createBank, [queryKeys.banks.all, queryKeys.academic.all])
export const useUpdateBankMutation = () => useMut(academicService.updateBank, [queryKeys.banks.all, queryKeys.academic.all])
export const useDeleteBankMutation = () => useMut(academicService.deleteBank, [queryKeys.banks.all, queryKeys.academic.all, queryKeys.questions.all])
export const useCreateSubjectMutation = () => useMut(academicService.createSubject, [queryKeys.academic.all, queryKeys.banks.all])
export const useUpdateSubjectMutation = () => useMut(academicService.updateSubject, [queryKeys.academic.all, queryKeys.banks.all])
export const useDeleteSubjectMutation = () => useMut(academicService.deleteSubject, [queryKeys.academic.all, queryKeys.banks.all, queryKeys.questions.all])
export const useImportBankQuestionsMutation = () => useMut(({ bankId, questions }: { bankId: number; questions: CreateQuestionRequest[] }) => academicService.importQuestionsToBank(bankId, questions), [queryKeys.banks.all, queryKeys.questions.all, queryKeys.academic.all])

export const useQuestionsListQuery = () => useQuery({ queryKey: queryKeys.questions.list(), queryFn: questionService.getQuestions })
export const useQuestionsByBankQuery = (bankId: number | string) => {
  const idNum = Number(bankId)
  return useQuery({ queryKey: queryKeys.questions.byBank(bankId), queryFn: () => questionService.getQuestionsByBank(idNum), enabled: Boolean(bankId) && Number.isFinite(idNum) && idNum > 0 })
}
export const useQuestionsByTopicQuery = (topic: string) => useQuery({ queryKey: queryKeys.questions.byTopic(topic), queryFn: () => questionService.getQuestionsByTopic(topic), enabled: Boolean(topic) })
export const useQuestionDetailQuery = (questionId: number | string) => {
  const idNum = Number(questionId)
  return useQuery({ queryKey: queryKeys.questions.detail(String(questionId)), queryFn: () => questionService.getQuestionById(idNum), enabled: Boolean(questionId) && Number.isFinite(idNum) && idNum > 0 })
}
export const useCreateQuestionMutation = () => useMut(questionService.createQuestion, [queryKeys.questions.all, queryKeys.banks.all])
export const useUpdateQuestionMutation = () => useMut(({ id, payload }: { id: number; payload: CreateQuestionRequest }) => questionService.updateQuestion(id, payload), [queryKeys.questions.all, queryKeys.banks.all])
export const useDeleteQuestionMutation = () => useMut(questionService.deleteQuestion, [queryKeys.questions.all, queryKeys.banks.all])

export const useStartAttemptMutation = () => useMut(attemptService.startAttempt, [queryKeys.attempts.all])
export const useSubmitAnswerMutation = () => useMutation({ mutationFn: ({ attemptId, payload }: { attemptId: number; payload: SubmitAnswerRequest }) => attemptService.submitAnswer(attemptId, payload) })
export const useSubmitExamMutation = () => useMut(attemptService.submitExam, [queryKeys.attempts.all], (d, qc) => qc.setQueryData(queryKeys.attempts.detail(String(d.attemptId)), d))
export const useAttemptResultQuery = (attemptId: number | string | null | undefined) => {
  const idNum = attemptId ? Number(attemptId) : null
  return useQuery({ queryKey: queryKeys.attempts.detail(String(attemptId)), queryFn: () => attemptService.getResult(idNum!), enabled: Boolean(idNum && !Number.isNaN(idNum)) })
}
export const useMyAttemptsQuery = () => {
  const userId = useAuthStore((s) => s.user?.userId)
  return useQuery({ queryKey: queryKeys.attempts.list(userId), queryFn: () => attemptService.getMyAttempts(), enabled: Boolean(userId) })
}

export const useStudentsListQuery = () => useQuery({ queryKey: queryKeys.students.list(), queryFn: studentAdminService.listStudents })
export const useImportStudentsMutation = () => useMut(studentAdminService.importStudents, [queryKeys.students.all])
export const useDeleteStudentMutation = () => useMut(studentAdminService.deleteStudent, [queryKeys.students.all, queryKeys.rooms.all])
export const useAuditLogsQuery = () => useQuery({ queryKey: queryKeys.auditLogs.list(), queryFn: auditService.getLogs })
