/**
 * @file StudentTaskbar.tsx
 * @description Thanh điều hướng ngang dính đỉnh màn hình dành cho giao diện học sinh.
 *
 * Luồng dữ liệu:
 * - Đọc `roles` từ `useAuthStore` (mặc định `['student']`) rồi tái sử dụng `getMoocNavSections(roles)`
 *   từ `Sidebar.tsx` và làm phẳng (`flatMap`) để lấy cùng một nguồn định nghĩa menu duy nhất.
 * - Hiển thị logo bên trái, dãy `NavLink` ở giữa (trên mobile tự xuống hàng `order-3` kèm cuộn ngang),
 *   và menu tài khoản `TopbarAvatarDropdown` bên phải.
 */
import { NavLink } from 'react-router-dom'
import { GraduationCap } from 'lucide-react'
import { TopbarAvatarDropdown } from './TopbarAvatarDropdown'
import { getMoocNavSections } from './Sidebar'
import { useAuthStore, type Role } from '@/store'
import { cn } from '@/utils/cn'

/**
 * Thanh taskbar sticky trên cùng cho các trang học sinh (Trang chủ, Lịch sử làm bài...).
 *
 * @returns JSX thẻ `<header>` chứa thương hiệu ứng dụng, danh sách tab điều hướng và dropdown avatar.
 */
export function StudentTaskbar() {
  // Lấy danh sách vai trò và trải phẳng các mục điều hướng từ nguồn dùng chung getMoocNavSections
  const roles = useAuthStore((s) => s.user?.roles ?? (['student'] as Role[]))
  const items = getMoocNavSections(roles).flatMap((sec) => sec.items)

  return (
    <header className="sticky top-0 z-30 border-b border-line-subtle bg-surface-card shadow-xs">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-3 py-2 sm:px-4 lg:px-5">
        {/* Cụm thương hiệu bên trái bấm về trang tổng quan học sinh */}
        <NavLink to="/student/dashboard" className="flex min-h-11 shrink-0 items-center gap-2.5 whitespace-nowrap">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-action-accent font-bold text-fg-on-solid"><GraduationCap size={18} aria-hidden /></div>
          <div className="min-w-0">
            <strong className="block text-sm font-bold leading-tight tracking-tight text-fg-primary">MOOC Clone</strong>
            <p className="m-0 text-[10px] leading-tight text-fg-muted">Cổng thi trực tuyến</p>
          </div>
        </NavLink>
        {/* Thanh tab điều hướng: mobile xuống hàng dưới có overflow-x-auto, md+ nằm chung 1 hàng */}
        <nav aria-label="Thanh điều hướng học sinh" className="order-3 flex w-full items-center overflow-x-auto border-t border-line-subtle pt-1.5 md:order-none md:w-auto md:flex-1 md:border-t-0 md:pt-0">
          <ul className="m-0 flex list-none items-center gap-1 p-0">
            {items.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} className={({ isActive }) => cn(
                  'inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 py-2 text-sm transition-colors touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-line-focus',
                  isActive ? 'bg-action-accent-soft font-semibold text-action-accent ring-1 ring-action-accent/20' : 'font-medium text-fg-secondary hover:bg-surface-card-hover hover:text-fg-primary'
                )}>
                  {item.icon}<span>{item.label}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        {/* Dropdown thông tin tài khoản & đăng xuất ghim bên phải */}
        <div className="ml-auto shrink-0 md:ml-0"><TopbarAvatarDropdown /></div>
      </div>
    </header>
  )
}
