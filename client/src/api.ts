/**
 * @file api.ts
 * @description Tầng giao tiếp RPC và quản lý server state (TanStack Query v5) duy nhất của phía React Renderer.
 *
 * Luồng dữ liệu 3 tầng trong hệ thống MOOC Clone (IT4062):
 * 1. React Component gọi hook `use*Query` / `use*Mutation` (cuối file) hoặc hàm service (`roomService`, `attemptService`...).
 * 2. Service gọi `gatewayClient.request(opcode, payload)` -> tự động đính kèm `username` & `token` từ `sessionStorage`.
 * 3. `window.gatewayApi.request` (do `client/electron/preload.cjs` cung cấp qua `contextBridge`) gửi IPC `gateway:request`
 *    sang Electron Main (`client/electron/main.cjs`), nơi xếp hàng `pending` theo `reqSeq` và ghi lệnh `RPC` qua `stdin`
 *    xuống tiến trình Client Native C11 (`exam_client`).
 * 4. `exam_client` đóng gói khung nhị phân `[4 byte độ dài Big-Endian][MsgBuf UTF-8]` gửi qua TCP Socket tới Server C11.
 *
 * Lưu ý quan trọng:
 * - Tệp này KHÔNG tự triển khai hàng đợi retry/offline hay vòng lặp reconnect; việc đóng khung RPC, theo dõi
 *   `pending` map, timeout và chuyển tiếp sự kiện `SERVER_DISCONNECTED`/`SERVER_RECONNECTED` nằm ở `main.cjs` + `exam_client`.
 * - Mọi mã opcode trong `GATEWAY_OPCODES` PHẢI khớp 1-1 với `server/include/protocol.h` và `client/native/include/protocol.h`.
 */
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { AUTH_STORAGE_KEY, useAuthStore } from '@/store'
import { appendStudentExamLog, quoteLogValue } from '@/utils/student-exam-log'
import type {
  AcademicCatalogResponse,
  AttemptHistoryResponse,
  AttemptResultResponse,
  AuthResponse,
  ChangePasswordRequest,
  CreateBankRequest,
  CreateQuestionRequest,
  CreateReportRequest,
  CreateRoomRequest,
  CreateSemesterRequest,
  CreateSubjectRequest,
  HonorRollResponse,
  ImportQuestionsResponse,
  ImportStudentsResponse,
  LoginRequest,
  QuestionBankDto,
  QuestionResponse,
  RegisterRequest,
  RoomDetailResponse,
  RoomLogsTextResponse,
  RoomResultsResponse,
  RoomStatus,
  RoomSummaryDto,
  SemesterDto,
  StartAttemptRequest,
  StudentAccountDto,
  StudentExcelRow,
  StudentReportDto,
  ScoreSummaryResponse,
  SubjectDto,
  SubmitAnswerRequest,
  UpdateBankRequest,
  UpdateReportRequest,
  UpdateReportResponse,
  UpdateRoomRequest,
  UpdateSemesterRequest,
  UpdateSubjectRequest,
  UserProfileResponse,
} from '@/types'

/**
 * Giao diện cầu nối bảo mật được `client/electron/preload.cjs` gắn vào `window.gatewayApi`.
 *
 * - `request`: Gửi yêu cầu RPC qua IPC `gateway:request` và nhận Promise kết quả.
 * - `onPush`: Đăng ký lắng nghe sự kiện bất đồng bộ `gateway:push` (ví dụ `SERVER_DISCONNECTED`, `SERVER_RECONNECTED`).
 * - `isDesktop`: Cờ nhận diện đang chạy bên trong ứng dụng Desktop Electron.
 * - `readSessionFile` / `writeSessionFile` / `deleteSessionFile`: Các lời gọi IPC đồng bộ để lưu phiên thi xuống đĩa.
 */
export interface ServerConfig {
  host: string
  port: number
  connected: boolean
}

export interface GatewayApi {
  request: <T = unknown>(msgType: number, payload?: unknown) => Promise<T>
  onPush: (callback: (data: unknown) => void) => () => void
  isDesktop: boolean
  readSessionFile: () => string | null
  writeSessionFile: (jsonText: string) => boolean
  deleteSessionFile: () => boolean
  appendRoleLog?: (role: 'student', logKey: string, content: string) => boolean
  readRoleLog?: (role: 'student', logKey: string) => string | null
  getServerConfig?: () => Promise<ServerConfig>
  connectServer?: (config: { host: string; port: number }) => Promise<ServerConfig>
}

// Mở rộng kiểu toàn cục `Window` để TypeScript hiểu `window.gatewayApi`
declare global {
  interface Window { gatewayApi?: GatewayApi }
}

/**
 * Bảng mã opcode giao thức nhị phân TCP giữa Client và Server C11.
 *
 * Phải đồng bộ tuyệt đối với:
 * - `server/include/protocol.h`
 * - `client/native/include/protocol.h`
 *
 * Các opcode dùng chung có thể phân nhánh nghiệp vụ con thông qua trường `action` hoặc `type` trong payload.
 */
export const GATEWAY_OPCODES = {
  /** Đăng nhập, lấy thông tin `me`, đổi mật khẩu, cập nhật hồ sơ, đăng xuất */
  AUTH_LOGIN_REQ: 0x01,
  /** Đăng ký tài khoản sinh viên mới */
  AUTH_REGISTER_REQ: 0x03,
  /** Truy vấn danh sách phòng, chi tiết phòng, câu hỏi và lịch sử thi */
  ROOM_LIST_REQ: 0x10,
  /** Tạo/sửa/xóa phòng thi và tạo/xóa câu hỏi lẻ */
  ROOM_CREATE_REQ: 0x12,
  /** Sinh viên tham gia hoặc rời phòng thi */
  ROOM_JOIN_REQ: 0x14,
  /** Bắt đầu hoặc khôi phục lượt làm bài thi/luyện tập */
  EXAM_START_REQ: 0x20,
  /** Lưu đáp án, cắm cờ, báo chuyển tab, nộp bài, xem kết quả hoặc đóng phòng */
  EXAM_SUBMIT_REQ: 0x22,
  /** Truy vấn danh mục học kỳ/môn học, danh sách ngân hàng và chi tiết ngân hàng câu hỏi */
  BANK_LIST_REQ: 0x30,
  /** Thao tác ghi cho học kỳ, môn học, ngân hàng, sửa câu hỏi và import câu hỏi từ Excel */
  BANK_MUTATE_REQ: 0x32,
  /** Quản trị sinh viên: liệt kê, import Excel hàng loạt, xóa tài khoản */
  STUDENT_ADMIN_REQ: 0x34,
  /** Quản trị phòng thi: xem kết quả, xem nhật ký phòng, phân công sinh viên */
  ROOM_ADMIN_REQ: 0x36,
  /** Kiểm tra sống/chết kết nối TCP với Server C11 */
  PING: 0xfe,
} as const

/**
 * Đọc `username` và `token` hiện tại trực tiếp từ `sessionStorage` để tự đính kèm vào mọi gói RPC.
 *
 * Lý do đọc từ `sessionStorage` thay vì import trực tiếp hook store:
 * - An toàn khi gọi ngoài vòng đời component React và tránh phụ thuộc vòng runtime.
 * - Trả về object rỗng `{}` nếu chưa đăng nhập hoặc JSON hỏng.
 */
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

/** Loại bỏ tiền tố kỹ thuật của Electron IPC (nếu có) để chỉ hiển thị thông báo tiếng Việt sạch. */
function stripIpcErrorPrefix(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '')
  return (
    raw
      .replace(/^(?:[A-Za-z]*Error:\s*)?Error invoking remote method '[^']+':\s*/i, '')
      .replace(/^(?:[A-Za-z]*Error:\s*)+/i, '')
      .trim() || 'Đã xảy ra lỗi, vui lòng thử lại'
  )
}

/**
 * Client giao tiếp cấp thấp với tiến trình Electron Main / Client Native C11.
 */
export const gatewayClient = {
  /** Kiểm tra ứng dụng hiện có đang chạy trong môi trường Electron Desktop hay không. */
  isDesktop: () => typeof window !== 'undefined' && !!window.gatewayApi?.isDesktop,
  /**
   * Gửi một yêu cầu RPC xuống tầng native thông qua Electron IPC.
   *
   * - Nếu mở app bằng trình duyệt thường (không có Electron preload): ném lỗi rõ ràng hướng dẫn bật Desktop app.
   * - Nếu `payload` là plain object (không phải mảng/null): tự động trộn thêm `{ username, token }` từ `readAuthCtx()`,
   *   vẫn ưu tiên giá trị tường minh do caller truyền vào (`...payload` đứng sau).
   *
   * @param msgType - Mã opcode thuộc `GATEWAY_OPCODES`.
   * @param payload - Dữ liệu gửi kèm (mặc định `{}`).
   * @returns Promise giải về kiểu `T` do handler C11 phản hồi.
   */
  async request<T = unknown>(msgType: number, payload: unknown = {}): Promise<T> {
    if (!this.isDesktop() || !window.gatewayApi) {
      throw new Error('Không thể kết nối đến server (vui lòng bật server và chạy ứng dụng Desktop)')
    }
    const enriched =
      typeof payload === 'object' && payload !== null && !Array.isArray(payload)
        ? { ...readAuthCtx(), ...(payload as Record<string, unknown>) }
        : payload
    try {
      return await window.gatewayApi.request<T>(msgType, enriched)
    } catch (err) {
      throw new Error(stripIpcErrorPrefix(err))
    }
  },
  /**
   * Đăng ký nhận sự kiện PUSH bất đồng bộ từ Electron main (`SERVER_DISCONNECTED`, `SERVER_RECONNECTED`...).
   *
   * @param cb - Hàm xử lý payload push.
   * @returns Hàm hủy đăng ký listener (no-op nếu không ở môi trường Desktop).
   */
  onBroadcast: (cb: (data: unknown) => void) =>
    typeof window !== 'undefined' && window.gatewayApi ? window.gatewayApi.onPush(cb) : () => {},
  async getServerConfig(): Promise<ServerConfig> {
    if (typeof window !== 'undefined' && window.gatewayApi?.getServerConfig) {
      try {
        return await window.gatewayApi.getServerConfig()
      } catch (err) {
        throw new Error(stripIpcErrorPrefix(err))
      }
    }
    return { host: '127.0.0.1', port: 8080, connected: false }
  },
  async connectServer(config: { host: string; port: number }): Promise<ServerConfig> {
    if (typeof window === 'undefined' || !window.gatewayApi?.connectServer) {
      throw new Error('Chỉ hỗ trợ cấu hình máy chủ trong ứng dụng Desktop')
    }
    try {
      return await window.gatewayApi.connectServer(config)
    } catch (err) {
      throw new Error(stripIpcErrorPrefix(err))
    }
  },
}

/**
 * Factory sinh khóa cache (Query Key) tập trung cho TanStack Query v5.
 *
 * Lợi ích:
 * - Tránh gõ sai chuỗi key giữa `useQuery` và `invalidateQueries`.
 * - Hỗ trợ invalidate theo nhóm lớn (ví dụ `queryKeys.rooms.all` làm mới đồng loạt cả list, detail, results, logs).
 */
export const queryKeys = {
  rooms: {
    all: ['rooms'] as const,
    list: () => ['rooms', 'list'] as const,
    detail: (id: number | string) => ['rooms', 'detail', String(id)] as const,
    results: (roomId: number | string) => ['rooms', 'results', String(roomId)] as const,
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
  },
  students: { all: ['students'] as const, list: () => ['students', 'list'] as const },
  /** Cache key quản lý danh sách báo cáo sự cố và yêu cầu quên mật khẩu. */
  reports: { all: ['reports'] as const, list: () => ['reports', 'list'] as const },
  /** Cache key Bảng vinh danh Top 5 theo học kỳ (hoặc toàn bộ). */
  honorRoll: (semesterId?: number | 'ALL') => ['honor-roll', semesterId ?? 'ALL'] as const,
  /** Cache key Bảng điểm tổng hợp theo môn học kỳ hiện tại. */
  scoreSummary: () => ['score-summary'] as const,
  attempts: {
    all: ['attempts'] as const,
    list: (userId?: string) => ['attempts', 'list', userId ?? 'anon'] as const,
    detail: (id: string) => ['attempts', 'detail', id] as const,
  },
} as const

/**
 * Helper tạo nhanh React Query `useMutation` kèm tự động làm mới (`invalidateQueries`) các nhóm cache liên quan.
 *
 * @param mutationFn - Hàm service thực hiện thao tác ghi qua `gatewayClient`.
 * @param invalidate - Danh sách `QueryKey` sẽ bị đánh dấu lỗi thời khi thành công.
 * @param onSuccessExtra - Callback mở rộng tùy chọn (ví dụ ghi thẳng dữ liệu vào cache bằng `setQueryData`).
 */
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

/* ============================================================================
 * TẦNG SERVICE THUẦN: Ánh xạ từng nghiệp vụ sang Opcode + Payload chuẩn
 * ============================================================================ */

function getCurrentStudentUsername(): string | null {
  const user = useAuthStore.getState().user
  if (!user || !user.roles?.includes('student')) return null
  return user.username || null
}

/** Dịch vụ xác thực tài khoản và quản lý hồ sơ người dùng. */
export const authService = {
  /** Đăng ký tài khoản mới. */
  register: (p: RegisterRequest) => gatewayClient.request<UserProfileResponse>(GATEWAY_OPCODES.AUTH_REGISTER_REQ, p),
  /** Đăng nhập bằng username hoặc email và mật khẩu. */
  login: async (p: LoginRequest) => {
    try {
      const res = await gatewayClient.request<AuthResponse>(GATEWAY_OPCODES.AUTH_LOGIN_REQ, p)
      if (String(res.role ?? '').toUpperCase() === 'STUDENT') {
        appendStudentExamLog({
          username: res.username || p.usernameOrEmail,
          action: 'AUTH_LOGIN_OK',
          detail: 'role=STUDENT',
        })
      }
      return res
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Đăng nhập thất bại'
      appendStudentExamLog({
        username: p.usernameOrEmail || 'anonymous',
        action: 'AUTH_LOGIN_FAIL',
        detail: `err=${quoteLogValue(errMsg)}`,
      })
      throw err
    }
  },
  /** Lấy thông tin hồ sơ hiện tại của phiên đang đăng nhập. */
  getMe: () => gatewayClient.request<UserProfileResponse>(GATEWAY_OPCODES.AUTH_LOGIN_REQ, { action: 'me' }),
  /** Đổi mật khẩu tài khoản hiện tại. */
  changePassword: (p: ChangePasswordRequest) => gatewayClient.request<{ success: boolean; message: string }>(GATEWAY_OPCODES.AUTH_LOGIN_REQ, { action: 'change-password', ...p }),
  /**
   * Đăng xuất khỏi server và luôn dọn sạch state client ở khối `finally`
   * (kể cả khi server đang mất kết nối thì người dùng vẫn thoát được phiên cục bộ).
   */
  async logout() {
    const stu = getCurrentStudentUsername()
    if (stu) {
      appendStudentExamLog({ username: stu, action: 'AUTH_LOGOUT', detail: '-' })
    }
    try { await gatewayClient.request(GATEWAY_OPCODES.AUTH_LOGIN_REQ, { action: 'logout' }) } catch { /* Bỏ qua lỗi mạng khi đăng xuất để luôn dọn phiên cục bộ */ }
    finally { useAuthStore.getState().clearAuth() }
  },
}

/** Dịch vụ quản lý phòng thi, tham gia/rời phòng, giám sát, kết quả và phân công thí sinh. */
export const roomService = {
  /** Lấy danh sách tất cả phòng thi hiển thị được cho người dùng hiện tại. */
  getRooms: () => gatewayClient.request<RoomSummaryDto[]>(GATEWAY_OPCODES.ROOM_LIST_REQ),
  /** Lấy chi tiết đầy đủ một phòng thi (kèm bảng giám sát và danh sách sinh viên được gán). */
  getRoomDetail: (roomId: number | string) => gatewayClient.request<RoomDetailResponse>(GATEWAY_OPCODES.ROOM_LIST_REQ, { roomId: Number(roomId), detail: true }),
  /** Tạo phòng thi mới. */
  createRoom: (p: CreateRoomRequest) => gatewayClient.request<RoomSummaryDto>(GATEWAY_OPCODES.ROOM_CREATE_REQ, p),
  /** Cập nhật cấu hình phòng thi theo `id`. */
  updateRoom: (id: number, p: UpdateRoomRequest) => gatewayClient.request<RoomSummaryDto>(GATEWAY_OPCODES.ROOM_CREATE_REQ, { id, ...p }),
  /** Xóa phòng thi theo `id`. */
  deleteRoom: (id: number) => gatewayClient.request(GATEWAY_OPCODES.ROOM_CREATE_REQ, { id, action: 'delete' }),
  /** Sinh viên tham gia phòng thi (vào phòng chờ / ghi nhận tham gia). */
  joinRoom: async (roomId: number) => {
    const res = await gatewayClient.request<RoomSummaryDto>(GATEWAY_OPCODES.ROOM_JOIN_REQ, { roomId })
    const stu = getCurrentStudentUsername()
    if (stu) appendStudentExamLog({ username: stu, roomId, action: 'JOIN_ROOM', detail: '-' })
    return res
  },
  /** Sinh viên rời phòng thi. */
  leaveRoom: async (roomId: number) => {
    const res = await gatewayClient.request(GATEWAY_OPCODES.ROOM_JOIN_REQ, { roomId, action: 'leave' })
    const stu = getCurrentStudentUsername()
    if (stu) appendStudentExamLog({ username: stu, roomId, action: 'LEAVE_ROOM', detail: '-' })
    return res
  },
  /** Lấy bảng điểm và thống kê tổng hợp của một phòng thi. */
  getRoomResults: (roomId: number | string) => gatewayClient.request<RoomResultsResponse>(GATEWAY_OPCODES.ROOM_ADMIN_REQ, { action: 'results', roomId: Number(roomId) }),
  /** Lấy nhật ký phòng thi dạng text thuần tăng dần theo `afterId` (tối ưu tốc độ tải & hiển thị). */
  getRoomLogsText: (roomId: number | string, afterId = 0) =>
    gatewayClient.request<RoomLogsTextResponse>(GATEWAY_OPCODES.ROOM_ADMIN_REQ, {
      action: 'logs',
      roomId: Number(roomId),
      format: 'text',
      afterId,
    }),
  /** Gán danh sách sinh viên đã có tài khoản vào phòng thi riêng tư. */
  assignStudentsToRoom: (roomId: number, studentIds: number[]) =>
    gatewayClient.request<{ assignedCount: number; assignedStudentIds: number[] }>(
      GATEWAY_OPCODES.ROOM_ADMIN_REQ,
      { action: 'assign', roomId, studentIds }
    ),
  /** Nhập từ Excel và gán thẳng vào phòng thi (tự tạo tài khoản mới nếu sinh viên chưa tồn tại). */
  importAssignStudentsToRoom: (roomId: number, students: StudentExcelRow[]) =>
    gatewayClient.request<{ assignedCount: number; createdCount: number; assignedStudentIds: number[] }>(
      GATEWAY_OPCODES.ROOM_ADMIN_REQ,
      { action: 'import-assign', roomId, students }
    ),
  /** Gửi heartbeat TCP (OP_PING) cập nhật trạng thái online theo phòng thi. */
  heartbeat: (roomId?: number) =>
    gatewayClient.request<{ status: string; serverNow?: string }>(GATEWAY_OPCODES.PING, roomId ? { roomId } : {}),
}

/** Dịch vụ làm bài thi, nộp đáp án, cắm cờ câu hỏi, báo rời tab và tra cứu kết quả/lịch sử. */
export const attemptService = {
  /** Bắt đầu lượt làm bài mới hoặc khôi phục lượt đang dở (`IN_PROGRESS`). */
  startAttempt: (p: StartAttemptRequest) => gatewayClient.request<AttemptResultResponse>(GATEWAY_OPCODES.EXAM_START_REQ, p),
  /** Lưu đáp án của một câu hỏi trong khi làm bài. */
  submitAnswer: (attemptId: number, p: SubmitAnswerRequest) => gatewayClient.request(GATEWAY_OPCODES.EXAM_SUBMIT_REQ, { attemptId, ...p }),
  /** Nộp bài thi chính thức (hoặc tự nộp khi hết giờ) và nhận kết quả chấm điểm từ Server C11. */
  submitExam: (attemptId: number, opts?: { autoSubmit?: boolean }) =>
    gatewayClient.request<AttemptResultResponse>(GATEWAY_OPCODES.EXAM_SUBMIT_REQ, {
      attemptId,
      ...(opts?.autoSubmit ? { autoSubmit: true } : {}),
    }),
  /** Đồng bộ trạng thái cắm/gỡ cờ xem lại của một câu hỏi lên server. */
  toggleFlag: (attemptId: number, questionId: number, isFlagged: boolean) =>
    gatewayClient.request<{ isFlagged: boolean }>(GATEWAY_OPCODES.EXAM_SUBMIT_REQ, { action: 'toggle-flag', attemptId, questionId, isFlagged }),
  /** Ghi nhận sự kiện thí sinh chuyển tab/mất tiêu điểm cửa sổ để server lưu log phòng thi. */
  reportTabSwitch: (attemptId: number) =>
    gatewayClient.request<{ logged: boolean }>(GATEWAY_OPCODES.EXAM_SUBMIT_REQ, {
      action: 'tab-switch',
      attemptId,
    }),
  /** Lấy chi tiết kết quả và đáp án của một lượt làm bài. */
  getResult: (attemptId: number) => gatewayClient.request<AttemptResultResponse>(GATEWAY_OPCODES.EXAM_SUBMIT_REQ, { attemptId, action: 'result' }),
  /** Lấy danh sách lịch sử các lượt làm bài của sinh viên hiện tại. */
  getMyAttempts: () => gatewayClient.request<AttemptHistoryResponse>(GATEWAY_OPCODES.ROOM_LIST_REQ, { type: 'my-attempts' }),
}

/** Dịch vụ quản lý học kỳ, môn học và ngân hàng câu hỏi. */
export const academicService = {
  /** Lấy danh mục học kỳ và môn học tổng hợp. */
  getCatalog: () => gatewayClient.request<AcademicCatalogResponse>(GATEWAY_OPCODES.BANK_LIST_REQ, { type: 'semesters-subjects' }),
  /** Lấy danh sách ngân hàng câu hỏi có thể lọc theo môn học và/hoặc học kỳ. */
  getBanks: (filter?: { subjectId?: number; semesterId?: number }) =>
    gatewayClient.request<QuestionBankDto[]>(GATEWAY_OPCODES.BANK_LIST_REQ, {
      ...(filter?.subjectId ? { subjectId: filter.subjectId } : {}),
      ...(filter?.semesterId ? { semesterId: filter.semesterId } : {}),
    }),
  /** Lấy chi tiết một ngân hàng câu hỏi theo ID. */
  getBankDetail: (bankId: number | string) => gatewayClient.request<QuestionBankDto>(GATEWAY_OPCODES.BANK_LIST_REQ, { bankId: Number(bankId) }),
  /** Tạo học kỳ mới. */
  createSemester: (p: CreateSemesterRequest) => gatewayClient.request<SemesterDto>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'create-semester', ...p }),
  /** Cập nhật học kỳ. */
  updateSemester: (p: UpdateSemesterRequest) => gatewayClient.request<SemesterDto>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'update-semester', ...p }),
  /** Xóa học kỳ. */
  deleteSemester: (semesterId: number) => gatewayClient.request<{ deleted: boolean }>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'delete-semester', semesterId }),
  /** Tạo ngân hàng câu hỏi mới. */
  createBank: (p: CreateBankRequest) => gatewayClient.request<QuestionBankDto>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'create-bank', ...p }),
  /** Cập nhật thông tin ngân hàng câu hỏi. */
  updateBank: (p: UpdateBankRequest) => gatewayClient.request<QuestionBankDto>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'update-bank', ...p }),
  /** Xóa ngân hàng câu hỏi. */
  deleteBank: (id: number) => gatewayClient.request(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'delete-bank', id }),
  /** Tạo môn học mới (server có thể trả kèm ngân hàng câu hỏi khởi tạo tự động). */
  createSubject: (p: CreateSubjectRequest) => gatewayClient.request<SubjectDto & { bank?: QuestionBankDto }>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'create-subject', ...p }),
  /** Cập nhật thông tin môn học. */
  updateSubject: (p: UpdateSubjectRequest) => gatewayClient.request<SubjectDto>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'update-subject', ...p }),
  /** Xóa môn học. */
  deleteSubject: (subjectId: number) => gatewayClient.request<{ deleted: boolean }>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'delete-subject', subjectId }),
  /** Import hàng loạt câu hỏi đã parse từ Excel vào một ngân hàng cụ thể. */
  importQuestionsToBank: (bankId: number, questions: CreateQuestionRequest[]) =>
    gatewayClient.request<ImportQuestionsResponse>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'import-questions', bankId, questions }),
}

/** Dịch vụ CRUD câu hỏi đơn lẻ và truy vấn theo ngân hàng. */
export const questionService = {
  /** Lấy toàn bộ câu hỏi. */
  getQuestions: () => gatewayClient.request<QuestionResponse[]>(GATEWAY_OPCODES.ROOM_LIST_REQ, { type: 'questions' }),
  /** Lấy danh sách câu hỏi thuộc một ngân hàng. */
  getQuestionsByBank: (bankId: number) => gatewayClient.request<QuestionResponse[]>(GATEWAY_OPCODES.ROOM_LIST_REQ, { bankId }),
  /** Lấy chi tiết một câu hỏi theo ID. */
  getQuestionById: (id: number) => gatewayClient.request<QuestionResponse>(GATEWAY_OPCODES.ROOM_LIST_REQ, { questionId: id }),
  /** Tạo mới một câu hỏi. */
  createQuestion: (p: CreateQuestionRequest) => gatewayClient.request<QuestionResponse>(GATEWAY_OPCODES.ROOM_CREATE_REQ, { question: p }),
  /** Cập nhật nội dung/phương án của một câu hỏi hiện có. */
  updateQuestion: (id: number, p: CreateQuestionRequest) => gatewayClient.request<QuestionResponse>(GATEWAY_OPCODES.BANK_MUTATE_REQ, { action: 'update-question', question: { ...p, id } }),
  /** Xóa câu hỏi theo ID. */
  deleteQuestion: (id: number) => gatewayClient.request(GATEWAY_OPCODES.ROOM_CREATE_REQ, { questionId: id, action: 'delete' }),
}

/** Dịch vụ quản trị tài khoản sinh viên dành cho giảng viên. */
export const studentAdminService = {
  /** Liệt kê toàn bộ tài khoản sinh viên. */
  listStudents: () => gatewayClient.request<StudentAccountDto[]>(GATEWAY_OPCODES.STUDENT_ADMIN_REQ, { action: 'list' }),
  /** Import hàng loạt sinh viên từ mảng dòng đã parse từ Excel. */
  importStudents: (students: StudentExcelRow[]) => gatewayClient.request<ImportStudentsResponse>(GATEWAY_OPCODES.STUDENT_ADMIN_REQ, { action: 'import', students }),
  /** Xóa tài khoản sinh viên theo `studentId`. */
  deleteStudent: (studentId: number) => gatewayClient.request(GATEWAY_OPCODES.STUDENT_ADMIN_REQ, { action: 'delete', studentId }),
  /** Gửi yêu cầu quên mật khẩu (không cần đăng nhập). */
  requestPasswordReset: (usernameOrEmail: string) =>
    gatewayClient.request<{ requested: boolean; message: string }>(GATEWAY_OPCODES.AUTH_LOGIN_REQ, { action: 'request-reset', usernameOrEmail }),
  /** Cấp lại mật khẩu tạm mới cho sinh viên ngay trong trang quản lý sinh viên. */
  resetStudentPassword: (studentId: number) =>
    gatewayClient.request<{ studentId: number; tempPassword: string }>(GATEWAY_OPCODES.STUDENT_ADMIN_REQ, { action: 'reset-password', studentId }),
}

/** Dịch vụ 4 tính năng mở rộng (Bảng Vinh danh, Bảng điểm tổng hợp, Quên MK & Báo cáo SV). */
export const extraService = {
  /** Lấy danh sách Top 5 sinh viên theo học kỳ (truyền `semesterId > 0` để lọc; bỏ qua để gộp tất cả). */
  getHonorRoll: (semesterId?: number) =>
    gatewayClient.request<HonorRollResponse>(GATEWAY_OPCODES.ROOM_LIST_REQ, {
      type: 'honor-roll',
      ...(semesterId && semesterId > 0 ? { semesterId } : {}),
    }),
  /** Lấy bảng điểm TB từng môn học kỳ hiện tại (SV chỉ nhận của mình; GV nhận toàn bộ). */
  getScoreSummary: () =>
    gatewayClient.request<ScoreSummaryResponse>(GATEWAY_OPCODES.ROOM_LIST_REQ, { type: 'score-summary' }),
  /** Lấy danh sách báo cáo sự cố (ẩn yêu cầu quên mật khẩu). */
  listReports: () =>
    gatewayClient.request<StudentReportDto[]>(GATEWAY_OPCODES.ROOM_ADMIN_REQ, { action: 'list-reports' }),
  /** Sinh viên gửi báo cáo sự cố mới (SYSTEM / EXAM / QUESTION). */
  createReport: (p: CreateReportRequest) =>
    gatewayClient.request<{ id: number }>(GATEWAY_OPCODES.ROOM_ADMIN_REQ, { action: 'create-report', ...p }),
  /** Giáo viên cập nhật trạng thái (OPEN / RESOLVED / REJECTED) và ghi chú phản hồi. */
  updateReport: (p: UpdateReportRequest) =>
    gatewayClient.request<UpdateReportResponse>(GATEWAY_OPCODES.ROOM_ADMIN_REQ, { action: 'update-report', ...p }),
}

/* ============================================================================
 * CÁC HÀM & HOOK REACT QUERY V5 (Quản lý Cache, Polling & Invalidation)
 * ============================================================================ */

/**
 * Tính chu kỳ polling cho phòng thi dựa trên trạng thái hiện tại.
 *
 * - `WAITING` / `RUNNING` / `in_progress`: trả `intervalMs` (mặc định `20000ms`; màn hình giám sát GV truyền `5000ms`).
 * - `ENDED` / `CANCELLED` / không rõ: `false` (dừng hẳn polling vì phòng không còn thay đổi).
 *
 * @param status - Trạng thái phòng thi hiện tại.
 * @param intervalMs - Chu kỳ polling mong muốn (ms) khi phòng còn hoạt động.
 * @returns Khoảng thời gian polling tính bằng ms, hoặc `false` để tắt.
 */
export function computeAdaptiveRoomPollingInterval(
  status?: RoomStatus | string | null,
  intervalMs = 20000
): number | false {
  const s = status?.toUpperCase()
  if (s === 'WAITING' || s === 'RUNNING' || status === 'in_progress') return intervalMs
  return false
}

/** Lấy danh sách phòng thi. */
export const useRoomsListQuery = () => useQuery({ queryKey: queryKeys.rooms.list(), queryFn: roomService.getRooms })

/**
 * Lấy chi tiết một phòng thi; polling mặc định tắt (opt-in qua `{ polling: true }` cho 20s hoặc `{ polling: 5000 }` cho chu kỳ tùy chỉnh).
 * Chu kỳ số vẫn luôn đi qua `computeAdaptiveRoomPollingInterval` để dừng hẳn khi phòng `ENDED`/`CANCELLED`.
 * Tắt `refetchIntervalInBackground` để không gửi gói tin TCP nền khi cửa sổ bị ẩn.
 */
export const useRoomDetailQuery = (roomId: number | string, options?: { polling?: boolean | number }) => {
  const numId = Number(roomId)
  const intervalMs = typeof options?.polling === 'number' ? options.polling : 20000
  return useQuery({
    queryKey: queryKeys.rooms.detail(roomId),
    queryFn: () => roomService.getRoomDetail(numId),
    enabled: Number.isInteger(numId) && numId > 0,
    refetchInterval: options?.polling
      ? (q) => computeAdaptiveRoomPollingInterval(q.state.data?.status, intervalMs)
      : false,
    refetchIntervalInBackground: false,
  })
}

/** Lấy bảng kết quả phòng thi (chỉ chạy khi `roomId` là số nguyên dương hợp lệ; hỗ trợ polling theo trạng thái phòng). */
export const useRoomResultsQuery = (
  roomId: number | string,
  options?: { pollingStatus?: RoomStatus | string | null; pollingMs?: number }
) => {
  const numId = Number(roomId)
  return useQuery({
    queryKey: queryKeys.rooms.results(roomId),
    queryFn: () => roomService.getRoomResults(numId),
    enabled: Number.isInteger(numId) && numId > 0,
    refetchInterval: options?.pollingStatus
      ? computeAdaptiveRoomPollingInterval(options.pollingStatus, options.pollingMs ?? 20000)
      : false,
    refetchIntervalInBackground: false,
  })
}

// Nhóm mutation phòng thi — tự invalidate `queryKeys.rooms.all` sau mỗi thao tác thành công
export const useCreateRoomMutation = () => useMut(roomService.createRoom, [queryKeys.rooms.all])
export const useUpdateRoomMutation = () => useMut(({ id, payload }: { id: number; payload: UpdateRoomRequest }) => roomService.updateRoom(id, payload), [queryKeys.rooms.all])
export const useDeleteRoomMutation = () => useMut(roomService.deleteRoom, [queryKeys.rooms.all])
export const useJoinRoomMutation = () => useMut(roomService.joinRoom, [queryKeys.rooms.all])
export const useLeaveRoomMutation = () => useMut(roomService.leaveRoom, [queryKeys.rooms.all])
export const useAssignRoomStudentsMutation = () => useMut(({ roomId, studentIds }: { roomId: number; studentIds: number[] }) => roomService.assignStudentsToRoom(roomId, studentIds), [queryKeys.rooms.all])
// Import & gán có thể tạo thêm tài khoản sinh viên mới nên invalidate cả `rooms.all` lẫn `students.all`
export const useImportAssignRoomMutation = () => useMut(({ roomId, students }: { roomId: number; students: StudentExcelRow[] }) => roomService.importAssignStudentsToRoom(roomId, students), [queryKeys.rooms.all, queryKeys.students.all])

// Nhóm query & mutation học kỳ, môn học và ngân hàng câu hỏi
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

// Nhóm query & mutation câu hỏi lẻ
export const useQuestionsListQuery = () => useQuery({ queryKey: queryKeys.questions.list(), queryFn: questionService.getQuestions })
export const useQuestionsByBankQuery = (bankId: number | string) => {
  const idNum = Number(bankId)
  return useQuery({ queryKey: queryKeys.questions.byBank(bankId), queryFn: () => questionService.getQuestionsByBank(idNum), enabled: Boolean(bankId) && Number.isFinite(idNum) && idNum > 0 })
}
export const useQuestionDetailQuery = (questionId: number | string) => {
  const idNum = Number(questionId)
  return useQuery({ queryKey: queryKeys.questions.detail(String(questionId)), queryFn: () => questionService.getQuestionById(idNum), enabled: Boolean(questionId) && Number.isFinite(idNum) && idNum > 0 })
}
export const useCreateQuestionMutation = () => useMut(questionService.createQuestion, [queryKeys.questions.all, queryKeys.banks.all])
export const useUpdateQuestionMutation = () => useMut(({ id, payload }: { id: number; payload: CreateQuestionRequest }) => questionService.updateQuestion(id, payload), [queryKeys.questions.all, queryKeys.banks.all])
export const useDeleteQuestionMutation = () => useMut(questionService.deleteQuestion, [queryKeys.questions.all, queryKeys.banks.all])

// Nhóm query & mutation lượt làm bài thi
export const useStartAttemptMutation = () =>
  useMut(
    attemptService.startAttempt,
    [queryKeys.attempts.all],
    (d, qc) => qc.setQueryData(queryKeys.attempts.detail(String(d.attemptId)), d)
  )
/** Lưu đáp án từng câu: cố ý KHÔNG invalidate cache để tránh refetch cả đề thi mỗi lần sinh viên tick chọn. */
export const useSubmitAnswerMutation = () => useMutation({ mutationFn: ({ attemptId, payload }: { attemptId: number; payload: SubmitAnswerRequest }) => attemptService.submitAnswer(attemptId, payload) })
/** Nộp bài thi: hỗ trợ truyền attemptId hoặc { attemptId, autoSubmit } và ghi thẳng kết quả vào cache chi tiết. */
export const useSubmitExamMutation = () =>
  useMut(
    (input: number | { attemptId: number; autoSubmit?: boolean }) =>
      typeof input === 'number'
        ? attemptService.submitExam(input)
        : attemptService.submitExam(input.attemptId, { autoSubmit: input.autoSubmit }),
    [queryKeys.attempts.all],
    (d, qc) => qc.setQueryData(queryKeys.attempts.detail(String(d.attemptId)), d)
  )
export const useAttemptResultQuery = (attemptId: number | string | null | undefined) => {
  const idNum = attemptId ? Number(attemptId) : null
  return useQuery({ queryKey: queryKeys.attempts.detail(String(attemptId)), queryFn: () => attemptService.getResult(idNum!), enabled: Boolean(idNum && !Number.isNaN(idNum)) })
}
/** Lấy lịch sử làm bài của đúng tài khoản đang đăng nhập (gắn `userId` vào query key để tách cache theo người dùng). */
export const useMyAttemptsQuery = () => {
  const userId = useAuthStore((s) => s.user?.userId)
  return useQuery({ queryKey: queryKeys.attempts.list(userId), queryFn: () => attemptService.getMyAttempts(), enabled: Boolean(userId) })
}

// Nhóm query & mutation quản trị sinh viên
export const useStudentsListQuery = () => useQuery({ queryKey: queryKeys.students.list(), queryFn: studentAdminService.listStudents })
export const useImportStudentsMutation = () => useMut(studentAdminService.importStudents, [queryKeys.students.all])
/** Xóa sinh viên cũng có thể ảnh hưởng số thí sinh đã gán trong phòng thi nên invalidate thêm `queryKeys.rooms.all`. */
export const useDeleteStudentMutation = () => useMut(studentAdminService.deleteStudent, [queryKeys.students.all, queryKeys.rooms.all])
/** Mutation gửi yêu cầu quên mật khẩu từ trang đăng nhập (không cần invalidate cache). */
export const useRequestPasswordResetMutation = () =>
  useMutation({ mutationFn: studentAdminService.requestPasswordReset })
/** Mutation reset mật khẩu về `password123`; tự tải lại danh sách sinh viên để xóa nhãn `Chờ reset MK`. */
export const useResetStudentPasswordMutation = () =>
  useMut((studentId: number) => studentAdminService.resetStudentPassword(studentId), [queryKeys.students.all])

/** Hook truy vấn Bảng vinh danh Top 5 theo học kỳ (hoặc toàn bộ). */
export const useHonorRollQuery = (semesterId?: number | 'ALL') =>
  useQuery({
    queryKey: queryKeys.honorRoll(semesterId),
    queryFn: () => extraService.getHonorRoll(typeof semesterId === 'number' ? semesterId : undefined),
  })
/** Hook truy vấn Bảng điểm tổng hợp theo môn học kỳ hiện tại. */
export const useScoreSummaryQuery = () =>
  useQuery({ queryKey: queryKeys.scoreSummary(), queryFn: extraService.getScoreSummary })
/** Hook truy vấn danh sách báo cáo sự cố (SV xem báo cáo của mình; GV xem toàn bộ; ẩn yêu cầu quên mật khẩu). */
export const useReportsQuery = (options?: { enabled?: boolean }) =>
  useQuery({
    queryKey: queryKeys.reports.list(),
    queryFn: extraService.listReports,
    enabled: options?.enabled ?? true,
  })
/** Mutation tạo báo cáo sự cố mới; tự làm mới danh sách báo cáo. */
export const useCreateReportMutation = () => useMut(extraService.createReport, [queryKeys.reports.all])
/** Mutation giáo viên cập nhật trạng thái và ghi chú phản hồi báo cáo; tự làm mới danh sách. */
export const useUpdateReportMutation = () =>
  useMut((p: UpdateReportRequest) => extraService.updateReport(p), [queryKeys.reports.all])
