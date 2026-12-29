/**
 * @file routes.tsx
 * @description Bảng định tuyến (routing table) trung tâm của ứng dụng React, tổ chức theo layout và phân quyền vai trò.
 *
 * Kiến trúc & kỹ thuật áp dụng:
 * - **Code Splitting (`React.lazy`)**: Toàn bộ layout và page được tải động (lazy load) thành từng chunk riêng,
 *   giúp giảm kích thước gói JS khởi động ban đầu; `<Suspense>` ở `App.tsx` và các layout hiển thị loader khi chờ chunk.
 * - **Bảo vệ theo đăng nhập & vai trò (`ProtectedRoute`)**:
 *   1. Lớp ngoài kiểm tra đã đăng nhập hay chưa (`<ProtectedRoute />`).
 *   2. Lớp trong khóa riêng nhánh `/teacher/*` cho vai trò `teacher` và nhánh `/student/*` cho vai trò `student`.
 * - **Phân tách 3 Layout**:
 *   - `AuthLayout`: Các trang công khai (`/login`, `/register`).
 *   - `DashboardLayout`: Khu vực quản trị giảng viên và dashboard/lịch sử sinh viên.
 *   - `ExamLayout`: Giao diện thi trực tuyến tập trung tối đa, ẩn thanh điều hướng để hạn chế phân tâm.
 */
import { lazy } from 'react'
import { Routes, Route, Navigate, useParams } from 'react-router-dom'
import { ProtectedRoute } from '@/components/shared/ProtectedRoute'
import { useAuthStore, getHomePathForRoles } from '@/store'

// Nhóm Layout được lazy load để tách riêng mã giao diện theo ngữ cảnh sử dụng
/** Layout cho màn hình đăng nhập và đăng ký */
const AuthLayout = lazy(() => import('@/layouts/AuthLayout'))
/** Layout bảng điều khiển (Sidebar + Topbar cho giảng viên, StudentTaskbar cho sinh viên) */
const DashboardLayout = lazy(() => import('@/layouts/DashboardLayout'))
/** Layout tối giản toàn màn hình cho phòng làm bài thi trực tuyến */
const ExamLayout = lazy(() => import('@/layouts/ExamLayout'))

// Nhóm trang xác thực & tài khoản dùng chung
const LoginPage = lazy(() => import('@/pages/auth/LoginPage'))
const RegisterPage = lazy(() => import('@/pages/auth/RegisterPage'))
const ProfilePage = lazy(() => import('@/pages/ProfilePage'))

// Nhóm trang nghiệp vụ dành cho Giảng viên (role: 'teacher')
const TeacherRoomsPage = lazy(() => import('@/pages/teacher/TeacherRoomsPage'))
const TeacherRoomCreatePage = lazy(() => import('@/pages/teacher/TeacherRoomCreatePage'))
const TeacherRoomQuestionsPage = lazy(() => import('@/pages/teacher/TeacherRoomQuestionsPage'))
const TeacherRoomMonitorPage = lazy(() => import('@/pages/teacher/TeacherRoomMonitorPage'))
const TeacherStudentAttemptDetailPage = lazy(() => import('@/pages/teacher/TeacherStudentAttemptDetailPage'))
const TeacherRoomAssignPage = lazy(() => import('@/pages/teacher/TeacherRoomAssignPage'))
const TeacherStudentsImportPage = lazy(() => import('@/pages/teacher/TeacherStudentsImportPage'))
const HonorRollPage = lazy(() => import('@/pages/HonorRollPage'))
const ScoreSummaryPage = lazy(() => import('@/pages/ScoreSummaryPage'))
const ReportsPage = lazy(() => import('@/pages/ReportsPage'))
const TeacherAcademicPage = lazy(() => import('@/pages/teacher/TeacherAcademicPage'))
const TeacherQuestionBanksPage = lazy(() => import('@/pages/teacher/question-banks/TeacherQuestionBanksPage'))
const TeacherQuestionBankDetailPage = lazy(() => import('@/pages/teacher/question-banks/TeacherQuestionBankDetailPage'))
const TeacherQuestionImportPage = lazy(() => import('@/pages/teacher/question-banks/TeacherQuestionImportPage'))
const TeacherQuestionFormPage = lazy(() => import('@/pages/teacher/question-banks/TeacherQuestionFormPage'))
const TeacherQuestionEditPage = lazy(() => import('@/pages/teacher/question-banks/TeacherQuestionEditPage'))

// Nhóm trang nghiệp vụ dành cho Sinh viên (role: 'student')
const StudentDashboardPage = lazy(() => import('@/pages/student/StudentDashboardPage'))
const StudentWaitingRoomPage = lazy(() => import('@/pages/student/StudentWaitingRoomPage'))
const StudentLiveExamPage = lazy(() => import('@/pages/student/StudentLiveExamPage'))
const StudentExamSummaryPage = lazy(() => import('@/pages/student/StudentExamSummaryPage'))
const StudentExamReviewPage = lazy(() => import('@/pages/student/StudentExamReviewPage'))
const StudentHistoryPage = lazy(() => import('@/pages/student/StudentHistoryPage'))

/**
 * Component điều hướng thông minh về trang chủ đúng với vai trò hiện tại của người dùng.
 *
 * Cách hoạt động:
 * - Nếu chưa đăng nhập (`user === null`): chuyển hướng tới `/login` với `replace` để không lưu đường dẫn trung gian vào lịch sử.
 * - Nếu đã đăng nhập: gọi `getHomePathForRoles(user.roles)` (`/teacher/rooms` cho giảng viên, `/student/dashboard` cho sinh viên).
 *
 * @returns Element `<Navigate>` thay thế URL hiện tại bằng trang đích phù hợp.
 */
export function RoleHomeRedirect() {
  // Chỉ subscribe trường `user` trong store để tránh re-render không cần thiết khi các trường khác thay đổi
  const user = useAuthStore((s) => s.user)
  return user ? <Navigate to={getHomePathForRoles(user.roles)} replace /> : <Navigate to="/login" replace />
}

/** Chuyển hướng route `/teacher/rooms/:roomId/logs` cũ sang tab Log trong màn hình Giám sát. */
function TeacherRoomLogsRedirect() {
  const { roomId } = useParams()
  return roomId ? <Navigate to={`/teacher/rooms/${roomId}/monitor?tab=logs`} replace /> : <Navigate to="/teacher/rooms" replace />
}

/**
 * Cây định tuyến chính của toàn bộ ứng dụng.
 *
 * Ghi chú về các route alias cũ ở cuối file (`/dashboard`, `/exams`, `/questions`, `/practice`, `/history`):
 * - Giữ tương thích ngược nếu người dùng mở bookmark hoặc URL cũ, tự chuyển hướng sang đường dẫn mới chuẩn hóa.
 * - Route `*` bắt mọi đường dẫn không tồn tại và đưa về `RoleHomeRedirect`.
 *
 * @returns Cấu trúc `<Routes>` lồng nhau theo Layout và `ProtectedRoute`.
 */
export function AppRoutes() {
  return (
    <Routes>
      {/* Nhóm 1: Các trang công khai (chưa đăng nhập) dùng AuthLayout */}
      <Route element={<AuthLayout />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
      </Route>

      {/* Nhóm 2: Các trang yêu cầu đăng nhập (kiểm tra bởi ProtectedRoute lớp ngoài) */}
      <Route element={<ProtectedRoute />}>
        {/* Nhánh dùng DashboardLayout (Sidebar/Topbar hoặc StudentTaskbar) */}
        <Route element={<DashboardLayout />}>
          {/* Hồ sơ cá nhân: dùng chung cho cả giảng viên và sinh viên */}
          <Route path="/profile" element={<ProfilePage />} />

          {/* Phân khu Giảng viên: chỉ cho phép vai trò `teacher` */}
          <Route element={<ProtectedRoute allowedRoles={['teacher']} />}>
            <Route path="/teacher" element={<Navigate to="/teacher/rooms" replace />} />
            <Route path="/teacher/academic" element={<TeacherAcademicPage />} />
            <Route path="/teacher/question-banks" element={<TeacherQuestionBanksPage />} />
            <Route path="/teacher/question-banks/:bankId" element={<TeacherQuestionBankDetailPage />} />
            <Route path="/teacher/question-banks/:bankId/import" element={<TeacherQuestionImportPage />} />
            <Route path="/teacher/question-banks/:bankId/questions/new" element={<TeacherQuestionFormPage />} />
            <Route path="/teacher/question-banks/:bankId/questions/:questionId" element={<TeacherQuestionEditPage />} />
            <Route path="/teacher/rooms" element={<TeacherRoomsPage />} />
            {/* Dùng chung TeacherRoomCreatePage cho cả luồng tạo mới và chỉnh sửa phòng (phân biệt bằng param `:roomId`) */}
            <Route path="/teacher/rooms/create" element={<TeacherRoomCreatePage />} />
            <Route path="/teacher/rooms/:roomId/edit" element={<TeacherRoomCreatePage />} />
            <Route path="/teacher/rooms/:roomId/questions" element={<TeacherRoomQuestionsPage />} />
            <Route path="/teacher/rooms/:roomId/monitor" element={<TeacherRoomMonitorPage />} />
            <Route path="/teacher/rooms/:roomId/monitor/:attemptId" element={<TeacherStudentAttemptDetailPage />} />
            <Route path="/teacher/rooms/:roomId/assign" element={<TeacherRoomAssignPage />} />
            <Route path="/teacher/rooms/:roomId/logs" element={<TeacherRoomLogsRedirect />} />
            <Route path="/teacher/students/import" element={<TeacherStudentsImportPage />} />
            <Route path="/teacher/scores" element={<ScoreSummaryPage />} />
            <Route path="/teacher/honor-roll" element={<HonorRollPage />} />
            <Route path="/teacher/reports" element={<ReportsPage />} />
          </Route>

          {/* Phân khu Sinh viên: chỉ cho phép vai trò `student` */}
          <Route element={<ProtectedRoute allowedRoles={['student']} />}>
            <Route path="/student" element={<Navigate to="/student/dashboard" replace />} />
            <Route path="/student/dashboard" element={<StudentDashboardPage />} />
            <Route path="/student/rooms/:roomId/waiting" element={<StudentWaitingRoomPage />} />
            <Route path="/student/rooms/:roomId/summary" element={<StudentExamSummaryPage />} />
            <Route path="/student/rooms/:roomId/review" element={<StudentExamReviewPage />} />
            <Route path="/student/history" element={<StudentHistoryPage />} />
            <Route path="/student/scores" element={<ScoreSummaryPage />} />
            <Route path="/student/honor-roll" element={<HonorRollPage />} />
            <Route path="/student/reports" element={<ReportsPage />} />
          </Route>
        </Route>

        {/* Nhánh làm bài thi trực tuyến: dùng ExamLayout tối giản (không có Sidebar/Topbar) */}
        <Route element={<ExamLayout />}>
          <Route element={<ProtectedRoute allowedRoles={['student']} />}>
            <Route path="/student/rooms/:roomId/exam" element={<StudentLiveExamPage />} />
          </Route>
        </Route>
      </Route>

      {/* Nhóm 3: Alias tương thích ngược và fallback đường dẫn gốc / không hợp lệ */}
      <Route path="/dashboard" element={<RoleHomeRedirect />} />
      <Route path="/exams" element={<Navigate to="/student/dashboard" replace />} />
      <Route path="/questions" element={<Navigate to="/teacher/rooms" replace />} />
      <Route path="/practice" element={<Navigate to="/student/dashboard" replace />} />
      <Route path="/history" element={<Navigate to="/student/history" replace />} />
      <Route path="/" element={<RoleHomeRedirect />} />
      <Route path="*" element={<RoleHomeRedirect />} />
    </Routes>
  )
}
