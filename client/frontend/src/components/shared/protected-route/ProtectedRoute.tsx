import { useEffect, useRef } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuthStore, getHomePathForRoles, type Role } from '@/stores/authStore'
import { toast } from '@/lib/toast'

import type { ProtectedRouteProps } from './protected-route.types'

export function ProtectedRoute({ allowedRoles, children }: Readonly<ProtectedRouteProps> = {}) {
  const user = useAuthStore((state) => state.user)
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated)
  const hasHydrated = useAuthStore((state) => state.hasHydrated)
  const location = useLocation()
  const warnedRef = useRef(false)

  const isRoleForbidden =
    hasHydrated &&
    Boolean(user && isAuthenticated) &&
    Boolean(allowedRoles && allowedRoles.length > 0 && !user?.roles.some((r) => allowedRoles.includes(r as Role)))

  useEffect(() => {
    if (isRoleForbidden && !warnedRef.current) {
      warnedRef.current = true
      toast.error('Bạn không có quyền truy cập trang này')
    }
  }, [isRoleForbidden])

  if (!hasHydrated) {
    return null
  }

  if (!user || !isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location }} />
  }

  if (isRoleForbidden) {
    return <Navigate to={getHomePathForRoles(user.roles)} replace />
  }

  return children ? <>{children}</> : <Outlet />
}

export type { ProtectedRouteProps } from './protected-route.types'
