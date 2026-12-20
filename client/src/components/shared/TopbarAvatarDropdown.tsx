/**
 * @file TopbarAvatarDropdown.tsx
 * @description Menu thả xuống gắn ở ảnh đại diện góc phải của cả `Topbar` (giáo viên) và
 * `StudentTaskbar` (học sinh).
 *
 * Luồng dữ liệu và side-effect:
 * - Đọc thông tin người dùng hiện tại (`fullName`, `username`, `email`, `avatarUrl`, `roles`)
 *   từ `useAuthStore`.
 * - Quản lý trạng thái đóng/mở menu cục bộ (`open`).
 * - Mục 1 ("Thay đổi thông tin" / "Hồ sơ & Đổi mật khẩu"): đóng menu và chuyển tới `/profile`.
 * - Mục 2 ("Đăng xuất"): đóng menu, gọi bất đồng bộ `authService.logout()` (xóa phiên trên
 *   server + dọn auth/exam store qua listener `onLogout`) rồi `navigate('/login', { replace: true })`.
 */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { User, LogOut } from 'lucide-react'
import { useAuthStore } from '@/store'
import { authService } from '@/api'
import { Avatar } from '@/components/ui/Avatar'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/DropdownMenu'
import { cn } from '@/utils/cn'

/**
 * Component nút avatar kèm dropdown menu thông tin người dùng và thao tác đăng xuất.
 *
 * @returns JSX `DropdownMenu` hiển thị avatar, tên + vai trò (trên `md+`) và 2 hành động tài khoản.
 */
export function TopbarAvatarDropdown() {
  const user = useAuthStore((s) => s.user)
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()

  // Chữ cái đại diện dự phòng khi không có avatarUrl; mặc định 'U' nếu thiếu họ tên
  const initials = user?.fullName ? user.fullName.trim().charAt(0).toUpperCase() : 'U'
  const isTeacher = Boolean(user?.roles.includes('teacher'))
  const roleLabel = isTeacher ? 'Giáo viên' : 'Học sinh'

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      {/* Nút kích hoạt menu: luôn hiện avatar, trên md+ hiện thêm tên rút gọn và nhãn vai trò */}
      <DropdownMenuTrigger asChild>
        <button type="button" onClick={() => setOpen((v) => !v)} className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-line-subtle bg-surface-card px-1.5 py-0.5 transition-colors hover:bg-surface-card-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-line-focus" aria-label="Menu người dùng">
          <Avatar src={user?.avatarUrl ?? undefined} name={user?.fullName || user?.username || ''} fallback={initials} size="sm" tone="accent" className={cn(open && 'ring-2 ring-line-focus')} />
          <span className="hidden md:flex flex-col items-start pr-1">
            <span className="text-xs font-semibold text-fg-primary leading-tight max-w-36 truncate">{user?.fullName || user?.username || ''}</span>
            <span className="text-[10px] text-fg-muted leading-tight">{roleLabel}</span>
          </span>
        </button>
      </DropdownMenuTrigger>
      {/* Nội dung dropdown căn mép phải nút bấm, cách 8px */}
      <DropdownMenuContent align="end" sideOffset={8} className="z-50 w-72 rounded-xl border border-line-subtle bg-surface-card p-0 text-fg-primary shadow-card backdrop-blur-none">
        {/* Khối tóm tắt danh tính người dùng đang đăng nhập */}
        <div className="px-3.5 py-3 border-b border-line-subtle">
          <p className="text-sm font-semibold truncate text-fg-primary">{user?.fullName || user?.username || ''}</p>
          <p className="mt-0.5 text-xs text-fg-muted truncate">{user?.email ? `${user.email} · ${roleLabel}` : roleLabel}</p>
        </div>
        {/* Nhóm hành động cập nhật hồ sơ / mật khẩu */}
        <div className="p-1.5">
          <DropdownMenuItem onClick={() => { setOpen(false); navigate('/profile') }} className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-fg-secondary hover:bg-surface-card-hover hover:text-fg-primary cursor-pointer">
            <User size={16} className="shrink-0 text-fg-muted" />
            <span>{isTeacher ? 'Thay đổi thông tin' : 'Hồ sơ & Đổi mật khẩu'}</span>
          </DropdownMenuItem>
        </div>
        <DropdownMenuSeparator className="my-0 bg-line-subtle" />
        {/* Nhóm hành động đăng xuất (replace: true để không nhấn Back quay lại trang cần xác thực) */}
        <div className="p-1.5">
          <DropdownMenuItem onClick={async () => { setOpen(false); await authService.logout(); navigate('/login', { replace: true }) }} destructive className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm cursor-pointer">
            <LogOut size={16} className="shrink-0" /><span>Đăng xuất</span>
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
