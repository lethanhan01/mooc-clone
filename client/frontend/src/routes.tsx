import { lazy } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { ProtectedRoute } from '@/components/shared/ProtectedRoute'
import { useAuthStore, getHomePathForRoles } from '@/store'

const AuthLayout = lazy(() => import('@/layouts/AuthLayout'))
const DashboardLayout = lazy(() => import('@/layouts/DashboardLayout'))
const ExamLayout = lazy(() => import('@/layouts/ExamLayout'))

const LoginPage = lazy(() => import('@/pages/auth/LoginPage'))
const RegisterPage = lazy(() => import('@/pages/auth/RegisterPage'))
const ProfilePage = lazy(() => import('@/pages/ProfilePage'))

const TeacherDashboardPage = lazy(() => import('@/pages/teacher/TeacherDashboardPage'))
const TeacherRoomsPage = lazy(() => import('@/pages/teacher/TeacherRoomsPage'))
const TeacherRoomCreatePage = lazy(() => import('@/pages/teacher/TeacherRoomCreatePage'))
const TeacherRoomQuestionsPage = lazy(() => import('@/pages/teacher/TeacherRoomQuestionsPage'))
const TeacherRoomMonitorPage = lazy(() => import('@/pages/teacher/TeacherRoomMonitorPage'))
const TeacherRoomResultsPage = lazy(() => import('@/pages/teacher/TeacherRoomResultsPage'))
const TeacherRoomAssignPage = lazy(() => import('@/pages/teacher/TeacherRoomAssignPage'))
const TeacherRoomLogsPage = lazy(() => import('@/pages/teacher/TeacherRoomLogsPage'))
const TeacherStudentsImportPage = lazy(() => import('@/pages/teacher/TeacherStudentsImportPage'))
const TeacherSystemLogsPage = lazy(() => import('@/pages/teacher/TeacherSystemLogsPage'))
const TeacherQuestionBanksPage = lazy(() => import('@/pages/teacher/question-banks/TeacherQuestionBanksPage'))
const TeacherQuestionBankDetailPage = lazy(() => import('@/pages/teacher/question-banks/TeacherQuestionBankDetailPage'))
const TeacherQuestionImportPage = lazy(() => import('@/pages/teacher/question-banks/TeacherQuestionImportPage'))
const TeacherQuestionFormPage = lazy(() => import('@/pages/teacher/question-banks/TeacherQuestionFormPage'))
const TeacherQuestionEditPage = lazy(() => import('@/pages/teacher/question-banks/TeacherQuestionEditPage'))

const StudentDashboardPage = lazy(() => import('@/pages/student/StudentDashboardPage'))
const StudentWaitingRoomPage = lazy(() => import('@/pages/student/StudentWaitingRoomPage'))
const StudentLiveExamPage = lazy(() => import('@/pages/student/StudentLiveExamPage'))
const StudentExamSummaryPage = lazy(() => import('@/pages/student/StudentExamSummaryPage'))
const StudentExamReviewPage = lazy(() => import('@/pages/student/StudentExamReviewPage'))
const StudentPracticeTopicsPage = lazy(() => import('@/pages/student/StudentPracticeTopicsPage'))
const StudentPracticeExamPage = lazy(() => import('@/pages/student/StudentPracticeExamPage'))
const StudentPracticeResultPage = lazy(() => import('@/pages/student/StudentPracticeResultPage'))
const StudentHistoryPage = lazy(() => import('@/pages/student/StudentHistoryPage'))

export function RoleHomeRedirect() {
  const user = useAuthStore((s) => s.user)
  return user ? <Navigate to={getHomePathForRoles(user.roles)} replace /> : <Navigate to="/login" replace />
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AuthLayout />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
      </Route>

      <Route element={<ProtectedRoute />}>
        <Route element={<DashboardLayout />}>
          <Route path="/profile" element={<ProfilePage />} />
          <Route element={<ProtectedRoute allowedRoles={['teacher']} />}>
            <Route path="/teacher" element={<Navigate to="/teacher/dashboard" replace />} />
            <Route path="/teacher/dashboard" element={<TeacherDashboardPage />} />
            <Route path="/teacher/question-banks" element={<TeacherQuestionBanksPage />} />
            <Route path="/teacher/question-banks/:bankId" element={<TeacherQuestionBankDetailPage />} />
            <Route path="/teacher/question-banks/:bankId/import" element={<TeacherQuestionImportPage />} />
            <Route path="/teacher/question-banks/:bankId/questions/new" element={<TeacherQuestionFormPage />} />
            <Route path="/teacher/question-banks/:bankId/questions/:questionId" element={<TeacherQuestionEditPage />} />
            <Route path="/teacher/rooms" element={<TeacherRoomsPage />} />
            <Route path="/teacher/rooms/create" element={<TeacherRoomCreatePage />} />
            <Route path="/teacher/rooms/:roomId/edit" element={<TeacherRoomCreatePage />} />
            <Route path="/teacher/rooms/:roomId/questions" element={<TeacherRoomQuestionsPage />} />
            <Route path="/teacher/rooms/:roomId/monitor" element={<TeacherRoomMonitorPage />} />
            <Route path="/teacher/rooms/:roomId/results" element={<TeacherRoomResultsPage />} />
            <Route path="/teacher/rooms/:roomId/assign" element={<TeacherRoomAssignPage />} />
            <Route path="/teacher/rooms/:roomId/logs" element={<TeacherRoomLogsPage />} />
            <Route path="/teacher/students/import" element={<TeacherStudentsImportPage />} />
            <Route path="/teacher/logs" element={<TeacherSystemLogsPage />} />
          </Route>
          <Route element={<ProtectedRoute allowedRoles={['student']} />}>
            <Route path="/student" element={<Navigate to="/student/dashboard" replace />} />
            <Route path="/student/dashboard" element={<StudentDashboardPage />} />
            <Route path="/student/rooms/:roomId/waiting" element={<StudentWaitingRoomPage />} />
            <Route path="/student/rooms/:roomId/summary" element={<StudentExamSummaryPage />} />
            <Route path="/student/rooms/:roomId/review" element={<StudentExamReviewPage />} />
            <Route path="/student/practice" element={<StudentPracticeTopicsPage />} />
            <Route path="/student/practice/result" element={<StudentPracticeResultPage />} />
            <Route path="/student/history" element={<StudentHistoryPage />} />
          </Route>
        </Route>
        <Route element={<ExamLayout />}>
          <Route element={<ProtectedRoute allowedRoles={['student']} />}>
            <Route path="/student/rooms/:roomId/exam" element={<StudentLiveExamPage />} />
            <Route path="/student/practice/exam" element={<StudentPracticeExamPage />} />
          </Route>
        </Route>
      </Route>

      <Route path="/dashboard" element={<RoleHomeRedirect />} />
      <Route path="/exams" element={<Navigate to="/student/dashboard" replace />} />
      <Route path="/questions" element={<Navigate to="/teacher/rooms" replace />} />
      <Route path="/practice" element={<Navigate to="/student/practice" replace />} />
      <Route path="/history" element={<Navigate to="/student/history" replace />} />
      <Route path="/" element={<RoleHomeRedirect />} />
      <Route path="*" element={<RoleHomeRedirect />} />
    </Routes>
  )
}
