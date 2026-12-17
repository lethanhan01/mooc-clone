import { useEffect, useRef, type ReactNode } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuthStore, getHomePathForRoles, type Role } from '@/store'
import { toast } from '@/utils/toast'

export function ProtectedRoute({ allowedRoles, children }: Readonly<{ allowedRoles?: Role[]; children?: ReactNode }> = {}) {
  const user = useAuthStore((s) => s.user)
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const hasHydrated = useAuthStore((s) => s.hasHydrated)
  const location = useLocation()
  const warnedRef = useRef(false)

  const isRoleForbidden =
    hasHydrated && Boolean(user && isAuthenticated) && Boolean(allowedRoles?.length && !user?.roles.some((r) => allowedRoles.includes(r)))

  useEffect(() => {
    if (isRoleForbidden && !warnedRef.current) {
      warnedRef.current = true
      toast.error('Bạn không có quyền truy cập trang này')
    }
  }, [isRoleForbidden])

  if (!hasHydrated) return null
  if (!user || !isAuthenticated) return <Navigate to="/login" replace state={{ from: location }} />
  if (isRoleForbidden) return <Navigate to={getHomePathForRoles(user.roles)} replace />
  return children ? <>{children}</> : <Outlet />
}
