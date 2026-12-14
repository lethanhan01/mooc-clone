import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { AuthResponse, AuthUser, Role } from '@/types'

export type { Role, AuthUser }

export function getHomePathForRoles(roles: Role[] = []): string {
  if (roles.includes('teacher')) return '/teacher/dashboard'
  return '/student/dashboard'
}

export function mapAuthResponseToUser(authData: AuthResponse): AuthUser {
  const rawRole = (authData.role || 'STUDENT').toUpperCase()
  const mappedRole: Role = rawRole === 'TEACHER' || rawRole === 'ADMIN' ? 'teacher' : 'student'

  const username = authData.username || ''
  const email = username.includes('@') ? username : `${username}@mooc.local`

  return {
    userId: String(authData.userId),
    username,
    email,
    fullName: authData.displayName || username,
    roles: [mappedRole],
    ...(authData.token ? { token: authData.token } : {}),
  }
}

export type LogoutListener = () => void
const logoutListeners = new Set<LogoutListener>()

export function onLogout(listener: LogoutListener): () => void {
  logoutListeners.add(listener)
  return () => {
    logoutListeners.delete(listener)
  }
}

export function notifyLogout(): void {
  logoutListeners.forEach((listener) => {
    try {
      listener()
    } catch (err) {
      console.error('[onLogout listener error]:', err)
    }
  })
}

export const AUTH_STORAGE_KEY = 'mooc-auth-storage'

interface AuthState {
  user: AuthUser | null
  isAuthenticated: boolean
  hasHydrated: boolean

  setAuth: (user: AuthUser) => void
  setUser: (user: AuthUser) => void
  clearAuth: () => void
  setHasHydrated: (value: boolean) => void
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      isAuthenticated: false,
      hasHydrated: false,

      setAuth: (user) =>
        set({
          user,
          isAuthenticated: true,
        }),

      setUser: (user) => set({ user }),

      clearAuth: () => {
        set({
          user: null,
          isAuthenticated: false,
        })
        try {
          if (typeof window !== 'undefined') {
            sessionStorage.removeItem(AUTH_STORAGE_KEY)
          }
        } catch (error) {
          void error
        }

        notifyLogout()
      },

      setHasHydrated: (hasHydrated) => set({ hasHydrated }),
    }),
    {
      name: AUTH_STORAGE_KEY,
      storage: createJSONStorage(() => sessionStorage),
      partialize: (state) => ({
        user: state.user,
        isAuthenticated: state.isAuthenticated,
      }),
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true)
      },
    }
  )
)

