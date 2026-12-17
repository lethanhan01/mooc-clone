import { useEffect, useRef, type ReactNode } from 'react'
import { useLocation, NavLink } from 'react-router-dom'
import { BookOpen, DoorOpen, GraduationCap, Layers3, LayoutDashboard, LineChart, ScrollText, UserPlus } from 'lucide-react'
import { useAuthStore, getHomePathForRoles, type Role } from '@/stores/authStore'

export interface NavItem {
  label: string
  to: string
  icon: ReactNode
}

export interface NavSection {
  label?: string
  items: NavItem[]
}

export interface SidebarProps {
  isMobileOpen?: boolean
  onCloseMobile?: () => void
  expanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
  className?: string
}

export function getMoocNavSections(roles: Role[] = ['student']): NavSection[] {
  if (roles.includes('teacher')) {
    return [{
      label: 'Giáo viên',
      items: [
        { label: 'Tổng quan', to: '/teacher/dashboard', icon: <LayoutDashboard size={16} /> },
        { label: 'Ngân hàng câu hỏi', to: '/teacher/question-banks', icon: <Layers3 size={16} /> },
        { label: 'Phòng thi', to: '/teacher/rooms', icon: <DoorOpen size={16} /> },
        { label: 'Đăng ký sinh viên', to: '/teacher/students/import', icon: <UserPlus size={16} /> },
        { label: 'Nhật ký hệ thống', to: '/teacher/logs', icon: <ScrollText size={16} /> },
      ],
    }]
  }
  return [{
    label: 'Học sinh',
    items: [
      { label: 'Trang chủ', to: '/student/dashboard', icon: <LayoutDashboard size={16} /> },
      { label: 'Luyện tập', to: '/student/practice', icon: <BookOpen size={16} /> },
      { label: 'Lịch sử & Biểu đồ', to: '/student/history', icon: <LineChart size={16} /> },
    ],
  }]
}

export function Sidebar({ isMobileOpen = false, onCloseMobile, expanded = false, onExpandedChange }: Readonly<SidebarProps>) {
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const { pathname } = useLocation()
  const roles = useAuthStore((s) => s.user?.roles ?? (['student'] as Role[]))

  useEffect(() => { onCloseMobile?.() }, [pathname, onCloseMobile])
  useEffect(() => () => { if (closeTimerRef.current) clearTimeout(closeTimerRef.current) }, [])

  const sections = getMoocNavSections(roles)
  const homePath = getHomePathForRoles(roles)
  const showLabels = expanded || isMobileOpen

  return (
    <aside
      className={`rogym-sidebar fixed top-0 left-0 z-40 flex h-full flex-col border-r border-line-subtle transition-[width] duration-200 ease-out ${showLabels ? 'is-expanded w-60' : 'w-16'} ${isMobileOpen ? 'is-mobile-open translate-x-0' : '-translate-x-full md:translate-x-0'}`}
      onMouseEnter={() => {
        if (closeTimerRef.current) { clearTimeout(closeTimerRef.current); closeTimerRef.current = null }
        onExpandedChange?.(true)
      }}
      onMouseLeave={() => { closeTimerRef.current = setTimeout(() => onExpandedChange?.(false), 180) }}
      aria-label="Thanh điều hướng chính"
    >
      <div className={`rogym-sidebar__logo flex h-12 shrink-0 items-center border-b border-line-subtle ${showLabels ? 'gap-2.5 px-3' : 'justify-center px-0'}`}>
        <NavLink to={homePath} className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-action-accent font-bold text-text-inverse">
            <GraduationCap size={18} />
          </div>
          {showLabels && (
            <div className="min-w-0 truncate">
              <span className="block text-sm font-bold leading-tight tracking-tight text-text-primary">MOOC Clone</span>
              <span className="block text-[10px] leading-tight text-text-muted">Cổng thi trực tuyến</span>
            </div>
          )}
        </NavLink>
      </div>

      <div className={`flex-1 overflow-y-auto py-2 ${showLabels ? 'px-1.5' : 'px-1'}`}>
        <nav className="flex flex-col gap-0.5 px-0.5">
          {sections.map((section, si) => (
            <div key={section.label ?? si} className={si > 0 ? 'mt-1.5 border-t border-line-subtle pt-1.5' : ''}>
              {section.label && <div className="rogym-sidebar__section-label">{section.label}</div>}
              <div className="flex flex-col gap-0.5">
                {section.items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end
                    title={!showLabels ? item.label : undefined}
                    className={({ isActive }) =>
                      `rogym-sidebar__nav-link flex items-center rounded-md py-1.5 text-[13px] font-medium ${showLabels ? 'gap-2 px-2.5' : 'justify-center px-0'} ${isActive ? 'bg-action-accent-soft text-action-accent font-semibold' : 'text-fg-secondary hover:bg-surface-hover hover:text-fg-primary'}`
                    }
                  >
                    <span className="relative shrink-0 [&_svg]:size-4">{item.icon}</span>
                    {showLabels && <span className="rogym-sidebar__label flex-1">{item.label}</span>}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>
      </div>
    </aside>
  )
}
