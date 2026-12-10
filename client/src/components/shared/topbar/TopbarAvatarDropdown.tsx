import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { User, LogOut } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAuthStore } from '@/stores/authStore'
import { authService } from '@/services/auth.service'
import { Avatar } from '@/components/ui/data-display'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/overlay'
import { cn } from '@/utils/cn'

export function TopbarAvatarDropdown() {
  const user = useAuthStore((state) => state.user)
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const { t: tCommon } = useTranslation('common')

  const initials = user?.fullName
    ? user.fullName.trim().charAt(0).toUpperCase()
    : 'U'
  const isTeacher = Boolean(user?.roles.includes('teacher'))
  const roleLabel = isTeacher ? 'Giáo viên' : 'Học sinh'

  function goProfile() {
    setOpen(false)
    navigate('/profile')
  }

  async function handleLogout() {
    setOpen(false)
    await authService.logout()
    navigate('/login', { replace: true })
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-line-subtle bg-surface-card px-1.5 py-0.5 transition-colors hover:bg-surface-card-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-line-focus"
          aria-label={tCommon('user.menu', 'Menu người dùng')}
        >
          <Avatar
            src={user?.avatarUrl ?? undefined}
            name={user?.fullName ?? 'User'}
            fallback={initials}
            size="sm"
            tone="accent"
            className={cn(open && 'ring-2 ring-line-focus')}
          />
          {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Topbar name + role stack] */}
          <span className="hidden md:flex flex-col items-start pr-1">
            <span className="text-xs font-semibold text-fg-primary leading-tight max-w-36 truncate">
              {user?.fullName ?? 'Người dùng'}
            </span>
            <span className="text-[10px] text-fg-muted leading-tight">{roleLabel}</span>
          </span>
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className="z-50 w-72 rounded-xl border border-line-subtle bg-surface-card p-0 text-fg-primary shadow-card backdrop-blur-none"
      >
        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Dropdown identity header] */}
        <div className="px-3.5 py-3 border-b border-line-subtle">
          <p className="text-sm font-semibold truncate text-fg-primary">
            {user?.fullName || 'Sinh viên HUST'}
          </p>
          <p className="mt-0.5 text-xs text-fg-muted truncate">
            {user?.studentId
              ? `Mã: ${user.studentId} · ${roleLabel}`
              : `${user?.email ?? ''} · ${roleLabel}`}
          </p>
        </div>

        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Menu actions group] */}
        <div className="p-1.5">
          <DropdownMenuItem
            onClick={goProfile}
            className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-fg-secondary hover:bg-surface-card-hover hover:text-fg-primary cursor-pointer"
          >
            <User size={16} className="shrink-0 text-fg-muted" />
            <span>{isTeacher ? 'Thay đổi thông tin' : 'Hồ sơ & Đổi mật khẩu'}</span>
          </DropdownMenuItem>
        </div>

        <DropdownMenuSeparator className="my-0 bg-line-subtle" />

        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Logout footer] */}
        <div className="p-1.5">
          <DropdownMenuItem
            onClick={handleLogout}
            destructive
            className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm cursor-pointer"
          >
            <LogOut size={16} className="shrink-0" />
            <span>{tCommon('user.logout', 'Đăng xuất')}</span>
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
