/**
 * @file layouts/AuthLayout.tsx
 * @description Layout khung dùng chung cho các trang xác thực công khai (`/login`, `/register`).
 *
 * Bố cục:
 * - Thanh header tối giản gồm logo thương hiệu `MOOC Clone` (bấm để quay về `/login`) và nút `Đăng ký ngay` (ẩn trên màn hình rất nhỏ).
 * - Vùng nội dung chính `<main>` căn giữa theo cả chiều dọc và ngang, giới hạn độ rộng `max-w-lg`.
 * - Bọc `<Outlet />` trong `<ErrorBoundary>` và `<Suspense fallback={<PageLoader />}>` để cô lập lỗi render
 *   và hiển thị loader trong khi tải chunk lazy của `LoginPage` / `RegisterPage`.
 */
import { Suspense } from 'react'
import { Outlet, Link } from 'react-router-dom'
import { GraduationCap } from 'lucide-react'
import { PageLoader } from '@/components/shared/Spinner'
import { ErrorBoundary } from '@/components/shared/ErrorBoundary'
import { ButtonLink } from '@/components/ui/Button'

/**
 * Component khung giao diện xác thực (đăng nhập / đăng ký).
 *
 * @returns Cây JSX gồm header thương hiệu và container căn giữa chứa route con qua `<Outlet />`.
 */
export default function AuthLayout() {
  return (
    <div className="min-h-screen bg-bg-base text-text-primary flex flex-col relative">
      {/* Thanh đầu trang công khai với logo quay về trang đăng nhập và nút dẫn tới trang đăng ký */}
      <header className="flex items-center justify-between px-4 sm:px-8 py-4">
        <Link to="/login" className="flex items-center gap-2 text-text-primary no-underline">
          <span className="w-9 h-9 rounded-xl bg-action-accent text-text-inverse inline-flex items-center justify-center">
            <GraduationCap size={20} />
          </span>
          <strong className="text-lg font-extrabold tracking-tight">MOOC Clone</strong>
        </Link>
        {/* Chỉ hiển thị nút lối tắt đăng ký từ breakpoint sm trở lên để header không bị chật trên điện thoại */}
        <ButtonLink to="/register" variant="ghost" size="sm" className="hidden sm:inline-flex">
          Đăng ký ngay
        </ButtonLink>
      </header>

      {/* Vùng chứa biểu mẫu đăng nhập/đăng ký căn giữa theo trục dọc và ngang */}
      <main className="flex-1 flex flex-col justify-center py-8 sm:px-6 lg:px-8">
        <div className="sm:mx-auto sm:w-full sm:max-w-lg px-4">
          {/* ErrorBoundary ngăn lỗi ở trang con làm sập toàn bộ khung AuthLayout */}
          <ErrorBoundary>
            {/* Suspense hiển thị PageLoader khi trình duyệt đang nạp lazy chunk của trang con */}
            <Suspense fallback={<PageLoader />}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </div>
      </main>
    </div>
  )
}
