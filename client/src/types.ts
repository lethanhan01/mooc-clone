/**
 * @file types.ts
 * @description Tập hợp toàn bộ kiểu dữ liệu TypeScript (DTO, Request, Response, Enum union) phản ánh
 * hợp đồng payload giữa Frontend React, Electron Bridge (`client/electron/main.cjs`), Client Native C11
 * và Server C11 (`server/include/protocol.h`).
 *
 * Lưu ý đồng bộ đa tầng (xem AGENTS.md):
 * - Mỗi khi thêm/sửa khóa payload trong bản tin văn bản `MsgBuf` ở tầng C11, cần cập nhật tương ứng
 *   tại `client/src/types.ts`, `client/src/api.ts` (`GATEWAY_OPCODES`) và `client/electron/main.cjs` (nếu đổi cú pháp).
 */

/** Vai trò người dùng chuẩn hóa phía Frontend (Server C11 trả `STUDENT`/`TEACHER`/`ADMIN` và được ánh xạ về 2 giá trị này trong `store.ts`). */
export type Role = 'student' | 'teacher'

/**
 * Thông tin người dùng đã xác thực lưu trong Zustand `useAuthStore` và `sessionStorage`.
 *
 * @property userId - Mã định danh người dùng dưới dạng chuỗi (để đồng nhất trên giao diện & React Query key).
 * @property username - Tên đăng nhập (được `api.ts` đính kèm tự động vào mỗi gói RPC).
 * @property email - Địa chỉ email liên hệ.
 * @property fullName - Tên hiển thị đầy đủ trên thanh topbar/hồ sơ.
 * @property roles - Danh sách vai trò đã chuẩn hóa (`['teacher']` hoặc `['student']`).
 * @property token - Token phiên đăng nhập do Server C11 cấp (nếu có), tự động gửi kèm mọi RPC.
 * @property avatarUrl - Đường dẫn ảnh đại diện tùy chọn.
 * @property studentId - Mã số sinh viên tùy chọn.
 * @property memberId - Mã thành viên tùy chọn.
 */
export interface AuthUser {
  userId: string
  username?: string
  email: string
  fullName: string
  roles: Role[]
  token?: string
  avatarUrl?: string | null
  studentId?: string | null
  memberId?: string | null
}

/* ============================================================================
 * NHÓM 1: XÁC THỰC, HỒ SƠ CÁ NHÂN & QUẢN LÝ TÀI KHOẢN SINH VIÊN
 * ============================================================================ */

/** Payload gửi kèm opcode `AUTH_LOGIN_REQ` (0x01) để đăng nhập. */
export interface LoginRequest { usernameOrEmail: string; password: string }
/** Payload gửi kèm opcode `AUTH_REGISTER_REQ` (0x03) để đăng ký tài khoản mới. */
export interface RegisterRequest { username: string; email: string; password: string; displayName: string }
/** Payload đổi mật khẩu (`AUTH_LOGIN_REQ`, `action: 'change-password'`). */
export interface ChangePasswordRequest { currentPassword: string; newPassword: string }
/** Một dòng thông tin sinh viên đọc từ file Excel `.xlsx` dùng cho import tài khoản hoặc gán nhanh vào phòng thi. */
export interface StudentExcelRow { username?: string; fullName?: string; displayName?: string; email?: string }

/** Thông tin hồ sơ người dùng trả về từ Server C11 (`me`, `register`). */
export interface UserProfileResponse {
  id: number; username: string; email: string; displayName: string; role: string; status: string; createdAt: string
}
/** Phản hồi đăng nhập thành công từ Server C11, dùng làm đầu vào cho `mapAuthResponseToUser()`. */
export interface AuthResponse {
  userId: number | string; username: string; email: string; displayName: string; role: string; token?: string
}
/** Bản ghi tài khoản sinh viên hiển thị ở màn hình quản trị/import sinh viên (kèm mật khẩu tạm `tempPassword` khi mới tạo). */
export interface StudentAccountDto {
  id: number; username: string; fullName: string; email: string; status: string; tempPassword: string; createdAt: string
  resetPending?: boolean
}
/** Kết quả import hàng loạt tài khoản sinh viên từ file Excel. */
export interface ImportStudentsResponse { createdCount: number; skippedCount: number; students: StudentAccountDto[] }

/* ============================================================================
 * NHÓM 2: CÂU HỎI, PHƯƠNG ÁN TRẢ LỜI & NHẬP/XUẤT EXCEL
 * ============================================================================ */

/** Mức độ khó của câu hỏi (hỗ trợ cả chữ hoa chuẩn từ server và chữ thường legacy). */
export type DifficultyLevel = 'EASY' | 'MEDIUM' | 'HARD' | 'easy' | 'medium' | 'hard'
/** Loại câu hỏi: chọn 1 đáp án đúng (`SINGLE_CHOICE`) hoặc chọn nhiều đáp án đúng (`MULTIPLE_CHOICE`). */
export type QuestionType = 'SINGLE_CHOICE' | 'MULTIPLE_CHOICE'
/** Trạng thái vòng đời của câu hỏi trong ngân hàng. */
export type QuestionStatus = 'ACTIVE' | 'DRAFT' | 'ARCHIVED'

/** Một phương án trả lời gắn với câu hỏi (`isCorrect` có thể bị ẩn `null`/`undefined` khi gửi cho thí sinh đang thi). */
export interface QuestionOptionResponse { id: number; content: string; position: number; isCorrect?: boolean | null }
/** DTO chi tiết một câu hỏi đầy đủ kèm danh sách phương án trả lời. */
export interface QuestionResponse {
  id: number; bankId?: number | null; topic: string; difficulty: DifficultyLevel; questionType: QuestionType
  content: string; status: QuestionStatus; options: QuestionOptionResponse[]; createdAt?: string
}
/** Payload một phương án khi tạo mới/cập nhật câu hỏi. */
export interface CreateQuestionOptionRequest { content: string; position: number; isCorrect: boolean }
/** Payload tạo mới hoặc cập nhật một câu hỏi (truyền thêm `id` khi sửa câu hỏi). */
export interface CreateQuestionRequest {
  id?: number; bankId?: number | null; topic: string; difficulty: DifficultyLevel; questionType: QuestionType
  content: string; options: CreateQuestionOptionRequest[]
}

/* ============================================================================
 * NHÓM 3: HỌC KỲ, MÔN HỌC & NGÂN HÀNG CÂU HỎI
 * ============================================================================ */

/** Thông tin học kỳ (`isCurrent` đánh dấu học kỳ hiện tại mặc định). */
export interface SemesterDto { id: number; code: string; isCurrent: boolean }
/** Payload tạo mới học kỳ. */
export interface CreateSemesterRequest { code: string; isCurrent?: boolean }
/** Payload cập nhật tên mã học kỳ hoặc đặt làm học kỳ hiện tại. */
export interface UpdateSemesterRequest { semesterId: number; code?: string; isCurrent?: boolean }
/** Thông tin môn học gắn với học kỳ và ngân hàng câu hỏi tương ứng (nếu đã liên kết). */
export interface SubjectDto {
  id: number; code: string; name: string; semesterId: number
  bankId?: number; questionCount?: number
}
/** Danh mục học vụ tổng hợp gồm danh sách học kỳ và môn học. */
export interface AcademicCatalogResponse { semesters: SemesterDto[]; subjects: SubjectDto[] }
/** Payload tạo mới môn học (tùy chọn tạo kèm ngân hàng câu hỏi ở phía server). */
export interface CreateSubjectRequest {
  code: string; name: string; semesterId?: number
  description?: string
}
/** Payload cập nhật thông tin môn học. */
export interface UpdateSubjectRequest {
  subjectId: number; code?: string; name?: string; semesterId?: number
}

/** DTO ngân hàng câu hỏi (có thể kèm mảng `questions` khi lấy chi tiết). */
export interface QuestionBankDto {
  id: number; subjectId: number; subjectCode: string; subjectName: string
  semesterId?: number; semesterCode?: string
  description: string; updatedAt: string; questionCount: number
  easyCount?: number; mediumCount?: number; hardCount?: number
  questions?: QuestionResponse[]
}
/** Payload tạo ngân hàng câu hỏi mới cho một môn học. */
export interface CreateBankRequest { subjectId: number; description?: string }
/** Payload cập nhật mô tả của ngân hàng câu hỏi. */
export interface UpdateBankRequest { id: number; description?: string }
/** Kết quả sau khi import hàng loạt câu hỏi vào ngân hàng. */
export interface ImportQuestionsResponse { importedCount: number; skippedCount: number }
/** Thông tin một lỗi dữ liệu theo số dòng Excel (đánh số bắt đầu từ dòng 2 vì dòng 1 là tiêu đề). */
export interface ExcelRowError { rowNumber: number; message: string }
/** Kết quả phân tích chi tiết file Excel câu hỏi: tách riêng danh sách hợp lệ và danh sách lỗi. */
export interface QuestionExcelParseResult { questions: CreateQuestionRequest[]; errors: ExcelRowError[] }

/* ============================================================================
 * NHÓM 4: PHÒNG THI, GIÁM SÁT TRỰC TUYẾN & BẢNG KẾT QUẢ
 * ============================================================================ */

/** Trạng thái phòng thi (gồm cả dạng chữ hoa từ Server C11 và chữ thường legacy). */
export type RoomStatus = 'WAITING' | 'RUNNING' | 'ENDED' | 'CANCELLED' | 'waiting' | 'in_progress' | 'finished' | 'cancelled'
/** Chế độ phòng thi: thi chính thức tính giờ (`EXAM`) hoặc luyện tập (`PRACTICE`). */
export type RoomMode = 'EXAM' | 'PRACTICE'

/** Thông tin rút gọn sinh viên được giảng viên phân công vào phòng thi riêng tư. */
export interface AssignedStudentInfo { id: number; username: string; displayName: string; email: string }

/** Thông tin tóm tắt phòng thi hiển thị ở danh sách phòng giảng viên và dashboard sinh viên. */
export interface RoomSummaryDto {
  id: number; roomName: string; status: RoomStatus; durationSeconds: number
  totalQuestions: number; participantsCount: number; ownerId?: number; ownerDisplayName?: string
  subjectId?: number | null; bankId?: number | null; mode?: RoomMode | string; topic?: string
  subjectName?: string
  startsAt: string; endsAt: string; serverNow?: string | null
}

/** Một dòng dữ liệu giám sát trực tiếp thí sinh trong phòng thi (dùng ở `TeacherRoomMonitorPage`). */
export interface RoomMonitorRow {
  userId: number; username: string; displayName: string; attemptStatus: string
  answeredCount: number; totalQuestions: number; score10: number
  connectionStatus?: string; lastSeenAt?: string | null
}

/** Thông tin chi tiết đầy đủ một phòng thi (cấu hình câu hỏi, lịch thi, danh sách thí sinh gán và bảng giám sát). */
export interface RoomDetailResponse {
  id: number; name: string; description?: string; topic?: string
  easyCount: number; mediumCount: number; hardCount: number; status: RoomStatus
  durationSeconds: number; maxParticipants?: number | null
  startsAt: string; endsAt: string; serverNow?: string | null; ownerId?: number
  ownerDisplayName?: string; subjectId?: number | null; bankId?: number | null; mode?: RoomMode | string
  subjectName?: string; subjectCode?: string; participantUsernames?: string[]; assignedStudentIds?: number[]
  assignedStudents?: AssignedStudentInfo[]; monitorRows?: RoomMonitorRow[]
}

/** Payload tạo phòng thi mới (gồm cấu trúc số câu dễ/trung bình/khó, lịch mở-đóng ISO UTC và danh sách sinh viên gán). */
export interface CreateRoomRequest {
  name: string; description?: string; topic?: string; bankId: number
  mode?: RoomMode; totalQuestions?: number; questionCount?: number
  easyCount?: number; mediumCount?: number; hardCount?: number
  durationSeconds: number; maxParticipants?: number | null
  startsAt: string; endsAt: string
  assignedStudentIds?: number[]
}
/** Payload cập nhật cấu hình phòng thi (các trường đều tùy chọn để cập nhật một phần). */
export interface UpdateRoomRequest {
  name?: string; description?: string; topic?: string; mode?: RoomMode
  bankId?: number; totalQuestions?: number; questionCount?: number
  easyCount?: number; mediumCount?: number; hardCount?: number
  durationSeconds?: number; maxParticipants?: number | null
  startsAt?: string; endsAt?: string
}

/** Một dòng điểm số của sinh viên trong bảng kết quả phòng thi. */
export interface RoomResultRow {
  userId: number; username: string; displayName: string; email: string; attemptId: number | null; status: string
  totalQuestions: number; answeredCount: number; correctCount: number; wrongCount: number
  score10: number; correctPercent: number; submittedAt: string | null
}
/** Chỉ số thống kê tổng hợp của một phòng thi (điểm TB, điểm cao nhất, tỉ lệ đạt...). */
export interface RoomResultsSummary {
  submittedCount: number; totalStudents: number; averageScore10: number; highestScore10: number; passRate: number
}
/** Phản hồi đầy đủ bảng kết quả phòng thi gồm từng dòng sinh viên và phần thống kê tổng quan. */
export interface RoomResultsResponse { rows: RoomResultRow[]; summary: RoomResultsSummary }

/* ============================================================================
 * NHÓM 5: LƯỢT LÀM BÀI (ATTEMPT), ĐÁP ÁN, THỐNG KÊ SERVER & NHẬT KÝ HỆ THỐNG
 * ============================================================================ */

/** Chế độ làm bài (`EXAM`: thi tính giờ chính thức, `PRACTICE`: luyện tập). */
export type AttemptMode = 'EXAM' | 'PRACTICE'
/** Trạng thái lượt làm bài: đang làm, đã nộp tay, hệ thống tự nộp khi hết giờ, hoặc bỏ dở. */
export type AttemptStatus = 'IN_PROGRESS' | 'SUBMITTED' | 'AUTO_SUBMITTED' | 'ABANDONED'

/** Payload gửi khi bắt đầu hoặc khôi phục một lượt làm bài (`EXAM_START_REQ`, 0x20). */
export interface StartAttemptRequest {
  roomId?: number; mode: AttemptMode; topic?: string; difficulty?: string
  questionCount?: number; bankId?: number; durationSeconds?: number
}
/** Payload lưu câu trả lời của thí sinh (`selectedOptionId` cho câu chọn 1, `selectedOptionIds` cho câu chọn nhiều). */
export interface SubmitAnswerRequest {
  questionId: number; selectedOptionId?: number | null; selectedOptionIds?: number[]
}
/** Dữ liệu câu trả lời đã lưu trong lượt làm bài (kèm cờ đánh dấu `isFlagged` và kết quả đúng/sai sau khi nộp). */
export interface AttemptAnswerResponse {
  questionId: number; position: number; selectedOptionId?: number | null; selectedOptionIds?: number[]
  answeredAt?: string | null; isCorrect?: boolean; isFlagged?: boolean
}
/** Thống kê kết quả chi tiết phân theo từng chủ đề câu hỏi sau khi chấm bài. */
export interface AttemptTopicBreakdown {
  topic: string; totalQuestions: number; correctCount: number; score10: number; correctPercent: number
}

/** Một mục lịch sử làm bài hiển thị tại trang `StudentHistoryPage`. */
export interface AttemptHistoryItem {
  attemptId: number; roomId?: number | null; roomName: string; subject: string; subjectCode?: string
  mode: AttemptMode | string; status: AttemptStatus | string
  totalQuestions: number; answeredCount: number; correctCount: number; wrongCount: number
  score10: number; correctPercent: number
  startedAt: string; submittedAt?: string | null
}
/** Phản hồi danh sách lịch sử làm bài của sinh viên hiện tại. */
export interface AttemptHistoryResponse {
  items: AttemptHistoryItem[]
}

/** Câu hỏi xuất hiện trong đề thi của lượt làm bài (bổ sung thứ tự hiển thị `position`). */
export interface AttemptQuestionResponse extends QuestionResponse { position?: number }
/**
 * Phản hồi đầy đủ của một lượt làm bài (dùng cho cả lúc mới vào thi `startAttempt`, khi xem tóm tắt,
 * và khi xem lại chi tiết bài đã nộp `getResult`).
 *
 * Trường đồng bộ thời gian chống gian lận đồng hồ máy client:
 * - `deadlineAt`: Mốc giờ kết thúc tuyệt đối theo chuẩn ISO UTC do Server C11 quyết định.
 * - `serverNow`: Giờ hiện tại của Server C11 để client tính độ lệch đồng hồ (`clockOffsetMs`).
 * - `remainingSeconds`: Số giây còn lại tại thời điểm server trả gói tin.
 */
export interface AttemptResultResponse {
  attemptId: number; userId: number; username: string; displayName: string; roomId?: number | null
  roomName?: string | null; mode: AttemptMode; status: AttemptStatus
  startedAt: string; deadlineAt?: string | null; serverNow?: string | null; submittedAt?: string | null
  durationSeconds?: number; remainingSeconds?: number; totalQuestions: number; answeredCount: number
  correctCount: number; wrongCount: number; unansweredCount: number; score10: number; correctPercent: number
  answers: AttemptAnswerResponse[]; questions?: AttemptQuestionResponse[]; topicBreakdowns?: AttemptTopicBreakdown[]
}

/** Phản hồi nhật ký phòng thi dạng text thuần tăng dần theo cursor `afterId` từ Server C11. */
export interface RoomLogsTextResponse {
  text: string
  lastId: number
  count: number
  hasMore: boolean
}

/* ============================================================================
 * NHÓM 6: 4 TÍNH NĂNG MỞ RỘNG (Vinh danh, Bảng điểm, Quên MK, Báo cáo)
 * ============================================================================ */

/** Một dòng xếp hạng trong Bảng vinh danh Top 5 học kỳ hiện tại (`honor-roll`). */
export interface HonorRollItem {
  rank: number
  userId: number
  username: string
  displayName: string
  /** Điểm trung bình cộng của điểm TB từng môn đã thi (thang 10, làm tròn 2 chữ số). */
  avgScore10: number
  /** Số môn học đã có điểm thi `EXAM` kết thúc trong học kỳ hiện tại. */
  subjectCount: number
}
/** Phản hồi danh sách Bảng vinh danh Top 5 từ Server C11 (kèm danh sách học kỳ). */
export interface HonorRollResponse {
  semesters?: ScoreSummarySemester[]
  items: HonorRollItem[]
}

/** Một học kỳ trả về kèm Bảng điểm tổng hợp để hiển thị tag lọc. */
export interface ScoreSummarySemester {
  id: number
  code: string
  isCurrent: boolean
}
/** Một dòng tổng hợp điểm theo cặp (môn học, sinh viên) theo học kỳ (`score-summary`). */
export interface ScoreSummaryItem {
  semesterId: number
  semesterCode: string
  isCurrent: boolean
  subjectId: number
  subjectCode: string
  subjectName: string
  userId: number
  username: string
  displayName: string
  /** Tổng số bài thi chính thức (`EXAM`) đã kết thúc và có điểm thuộc môn này. */
  examCount: number
  avgScore10: number
}
/** Phản hồi danh sách Bảng điểm tổng hợp từ Server C11. */
export interface ScoreSummaryResponse {
  semesters?: ScoreSummarySemester[]
  items: ScoreSummaryItem[]
}

/** Phân loại báo cáo sự cố hiển thị trên trang Báo cáo (ẩn PASSWORD_RESET). */
export type ReportCategory = 'SYSTEM' | 'EXAM' | 'QUESTION'
/** Vòng đời xử lý báo cáo sự cố phía giáo viên. */
export type ReportStatus = 'OPEN' | 'RESOLVED' | 'REJECTED'

/** Giới hạn ký tự UTF-8 đồng bộ với server `student_reports.c`. */
export const REPORT_LIMITS = {
  title: 120,
  content: 1000,
  teacherNote: 500,
} as const

/** Bản ghi báo cáo sự cố sinh viên (không bao gồm yêu cầu quên mật khẩu). */
export interface StudentReportDto {
  id: number
  username: string
  displayName: string
  category: ReportCategory
  roomId: number | null
  roomName: string | null
  questionId: number | null
  bankId: number | null
  title: string
  content: string
  status: ReportStatus
  teacherNote: string
  resolvedAt: string | null
  createdAt: string
}

/** Payload tạo mới một báo cáo sự cố từ phía sinh viên. */
export interface CreateReportRequest {
  category: ReportCategory
  title: string
  content: string
  roomId?: number
  questionId?: number
}

/** Payload giáo viên cập nhật trạng thái và ghi chú phản hồi báo cáo. */
export interface UpdateReportRequest {
  reportId: number
  status: ReportStatus
  teacherNote?: string
}

/** Phản hồi sau khi giáo viên cập nhật trạng thái báo cáo. */
export interface UpdateReportResponse {
  id: number
  status: ReportStatus
  teacherNote: string
  resolvedAt: string | null
}
