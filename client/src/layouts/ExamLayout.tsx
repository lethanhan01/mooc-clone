/**
 * @file layouts/ExamLayout.tsx
 * @description Layout tối giản toàn màn hình dành riêng cho phòng làm bài thi trực tuyến (`/student/rooms/:roomId/exam`).
 *
 * Mục đích thiết kế:
 * - Ẩn toàn bộ thanh điều hướng (`Sidebar`, `Topbar`, `StudentTaskbar`) nhằm giảm tối đa phân tâm và
 *   tránh thí sinh vô tình bấm rời khỏi trang thi.
 * - Vẫn duy trì `<ErrorBoundary>` và `<Suspense fallback={<PageLoader />}>` để bắt lỗi an toàn khi render `StudentLiveExamPage`.
 */
import { Suspense } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { PageLoader } from '@/components/shared/Spinner'
import { ErrorBoundary } from '@/components/shared/ErrorBoundary'

/**
 * Component khung giao diện thi trực tuyến không có chrome điều hướng xung quanh.
 *
 * @returns Container toàn màn hình chứa route con (`StudentLiveExamPage`) qua `<Outlet />`.
 */
export default function ExamLayout() {
  const { pathname, search } = useLocation()
  return (
    <div className="min-h-screen bg-bg-base text-text-primary">
      {/* Bảo vệ màn hình làm bài khỏi lỗi runtime bất ngờ và hiển thị spinner khi đang nạp chunk lazy */}
      <ErrorBoundary resetKeys={[pathname, search]}>
        <Suspense fallback={<PageLoader />}>
          <Outlet />
        </Suspense>
      </ErrorBoundary>
    </div>
  )
}
