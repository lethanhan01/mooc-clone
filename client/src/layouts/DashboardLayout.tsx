/**
 * @file layouts/DashboardLayout.tsx
 * @description Layout chính sau khi đăng nhập, tự động biến đổi giao diện theo vai trò (`teacher` / `student`).
 *
 * Hai chế độ bố cục:
 * 1. **Sinh viên (`!isTeacher`)**: Thanh ngang `<StudentTaskbar />` ở trên cùng + vùng nội dung chính toàn chiều rộng.
 * 2. **Giảng viên (`isTeacher`)**: Thanh `<Sidebar />` cố định bên trái (có thể thu gọn `4rem` / mở rộng `15rem`
 *    trên desktop và mở dạng drawer trên mobile), kèm `<Topbar />` phía trên vùng nội dung.
 *
 * Side-effect:
 * - Tự động cuộn cửa sổ về đầu trang (`window.scrollTo(0, 0)`) mỗi khi `pathname` hoặc `search` thay đổi.
 */
import { Suspense, useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { Menu } from 'lucide-react'
import { Sidebar } from '@/components/shared/Sidebar'
import { Topbar } from '@/components/shared/Topbar'
import { StudentTaskbar } from '@/components/shared/StudentTaskbar'
import { PageLoader } from '@/components/shared/Spinner'
import { ErrorBoundary } from '@/components/shared/ErrorBoundary'
import { Button } from '@/components/ui/Button'
import { useAuthStore, type Role } from '@/store'
import { cn } from '@/utils/cn'

/**
 * Component layout khung bảng điều khiển phân nhánh theo vai trò người dùng.
 *
 * State nội bộ:
 * - `isMobileOpen`: Trạng thái mở/đóng ngăn kéo Sidebar trên màn hình nhỏ (`< 768px`).
 * - `sidebarExpanded`: Trạng thái mở rộng/thu gọn Sidebar trên desktop (`md:pl-60` <-> `md:pl-16`).
 *
 * @returns Giao diện khung dành cho sinh viên hoặc khung có Sidebar + Topbar dành cho giảng viên.
 */
export default function DashboardLayout() {
  // Cờ điều khiển đóng/mở sidebar dạng drawer trên màn hình di động
  const [isMobileOpen, setIsMobileOpen] = useState(false)
  // Cờ điều khiển thu gọn (64px / 4rem) hay mở rộng (240px / 15rem) sidebar trên màn hình desktop
  const [sidebarExpanded, setSidebarExpanded] = useState(false)
  // Đọc đường dẫn và query string hiện tại để cuộn lên đầu trang khi điều hướng giữa các màn hình
  const { pathname, search } = useLocation()
  // Lấy danh sách vai trò từ Zustand auth store; mặc định fallback về ['student'] nếu user chưa có roles
  const roles = useAuthStore((s) => s.user?.roles ?? (['student'] as Role[]))
  // Xác định nhánh giao diện quản trị giảng viên hay giao diện sinh viên
  const isTeacher = roles.includes('teacher')

  // Mỗi lần đổi route hoặc query params, tự động cuộn về đầu trang để tránh giữ vị trí cuộn cũ của màn trước
  useEffect(() => {
    if (typeof window !== 'undefined' && window.scrollY > 0) {
      window.scrollTo(0, 0)
    }
  }, [pathname, search])

  // Khối nội dung chính dùng chung cho cả 2 nhánh vai trò; bọc ErrorBoundary + Suspense quanh <Outlet />
  const mainContent = (
    <main className="mx-auto w-full max-w-[1600px] flex-1 px-3 py-3 sm:px-4 sm:py-4 lg:px-5">
      <ErrorBoundary resetKeys={[pathname, search]}>
        <Suspense fallback={<PageLoader />}>
          <Outlet />
        </Suspense>
      </ErrorBoundary>
    </main>
  )

  // Nhánh giao diện Sinh viên: dùng thanh điều hướng ngang StudentTaskbar phía trên, không có sidebar trái
  if (!isTeacher) {
    return (
      <div className="rogym-dashboard-layout flex min-h-screen flex-col bg-surface-base text-fg-primary">
        <StudentTaskbar />
        {mainContent}
      </div>
    )
  }

  // Nhánh giao diện Giảng viên: có Sidebar cố định bên trái, backdrop cho mobile và Topbar phía trên nội dung
  return (
    <div className="rogym-dashboard-layout has-sidebar flex min-h-screen bg-surface-base text-fg-primary">
      <Sidebar
        isMobileOpen={isMobileOpen}
        onCloseMobile={() => setIsMobileOpen(false)}
        expanded={sidebarExpanded}
        onExpandedChange={setSidebarExpanded}
      />

      {/* Lớp nền mờ (backdrop) chỉ xuất hiện trên mobile khi drawer sidebar đang mở; bấm vào để đóng menu */}
      {isMobileOpen ? (
        <div
          className="rogym-sidebar-backdrop fixed inset-0 z-30 md:hidden"
          onClick={() => setIsMobileOpen(false)}
          aria-hidden="true"
        />
      ) : null}

      {/* Cột nội dung chính — padding trái đồng bộ mượt với chiều rộng Sidebar (`pl-60` = 15rem, `pl-16` = 4rem) */}
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col transition-[padding] duration-200 ease-out',
          sidebarExpanded ? 'md:pl-60' : 'md:pl-16'
        )}
      >
        {/* Thanh menu dính trên cùng chỉ hiển thị trên màn hình nhỏ (< md) để mở Sidebar drawer */}
        <div className="sticky top-0 z-30 flex h-12 items-center border-b border-line-subtle bg-surface-card px-3 md:hidden">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setIsMobileOpen((prev) => !prev)}
            aria-label="Mở menu điều hướng"
          >
            <Menu size={18} />
          </Button>
          <span className="ml-2 text-sm font-bold text-fg-primary">MOOC Clone</span>
        </div>

        <Topbar />
        {mainContent}
      </div>
    </div>
  )
}
