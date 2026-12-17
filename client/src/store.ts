import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { AuthResponse, AuthUser, Role } from '@/types'

export type { Role, AuthUser }
export const AUTH_STORAGE_KEY = 'mooc-auth-storage'

const logoutListeners = new Set<() => void>()
export function onLogout(listener: () => void): () => void {
  logoutListeners.add(listener)
  return () => logoutListeners.delete(listener)
}

export function getHomePathForRoles(roles: Role[] = []): string {
  return roles.includes('teacher') ? '/teacher/dashboard' : '/student/dashboard'
}

export function mapAuthResponseToUser(authData: AuthResponse): AuthUser {
  const rawRole = (authData.role || 'STUDENT').toUpperCase()
  const mappedRole: Role = rawRole === 'TEACHER' || rawRole === 'ADMIN' ? 'teacher' : 'student'
  const username = authData.username || ''
  return {
    userId: String(authData.userId),
    username,
    email: username.includes('@') ? username : `${username}@mooc.local`,
    fullName: authData.displayName || username,
    roles: [mappedRole],
    ...(authData.token ? { token: authData.token } : {}),
  }
}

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
      setAuth: (user) => set({ user, isAuthenticated: true }),
      setUser: (user) => set({ user }),
      clearAuth: () => {
        set({ user: null, isAuthenticated: false })
        try { sessionStorage.removeItem(AUTH_STORAGE_KEY) } catch { /* ignore */ }
        logoutListeners.forEach((fn) => { try { fn() } catch (e) { console.error(e) } })
      },
      setHasHydrated: (hasHydrated) => set({ hasHydrated }),
    }),
    {
      name: AUTH_STORAGE_KEY,
      storage: createJSONStorage(() => sessionStorage),
      partialize: (s) => ({ user: s.user, isAuthenticated: s.isAuthenticated }),
      onRehydrateStorage: () => (s) => s?.setHasHydrated(true),
    }
  )
)

export function computeRemainingSecondsFromClockOffset(endsAtMs: number, clockOffsetMs: number, clientNowMs = Date.now()): number {
  return Math.max(0, Math.floor((endsAtMs - (clientNowMs + clockOffsetMs)) / 1000))
}

export interface ExamSessionState {
  activeAttemptId: number | null
  activeRoomCode: string | null
  currentIndex: number
  answers: Record<number, number>
  multiAnswers: Record<number, number[]>
  textAnswers: Record<number, string>
  flaggedQuestionIds: number[]
  remainingSeconds: number
  endsAtMs: number | null
  clockOffsetMs: number
  startSession: (params: {
    attemptId: number; roomCode?: string | null; durationSeconds: number; remainingSeconds?: number
    endsAt?: string | null; serverNow?: string | null
    initialAnswers?: Record<number, number>; initialMultiAnswers?: Record<number, number[]>
    initialTextAnswers?: Record<number, string>; initialFlags?: Record<number, boolean>
  }) => void
  syncServerClock: (params: { endsAt?: string | null; serverNow?: string | null; clientNowMs?: number }) => void
  selectAnswer: (questionId: number, optionId: number) => void
  toggleMultiAnswer: (questionId: number, optionId: number) => void
  setTextAnswer: (questionId: number, text: string) => void
  toggleFlag: (questionId: number) => void
  setCurrentIndex: (index: number) => void
  decrementTimer: (clientNowMs?: number) => void
  clearSession: () => void
}

export const useExamStore = create<ExamSessionState>()(
  persist(
    (set) => ({
      activeAttemptId: null, activeRoomCode: null, currentIndex: 0,
      answers: {}, multiAnswers: {}, textAnswers: {}, flaggedQuestionIds: [],
      remainingSeconds: 0, endsAtMs: null, clockOffsetMs: 0,

      startSession: ({
        attemptId, roomCode = null, durationSeconds, remainingSeconds: serverRemaining,
        endsAt = null, serverNow = null, initialAnswers = {}, initialMultiAnswers = {},
        initialTextAnswers = {}, initialFlags = {},
      }) => {
        const nowMs = Date.now()
        const parsedEndsAt = endsAt ? Date.parse(endsAt) : Number.NaN
        const parsedServerNow = serverNow ? Date.parse(serverNow) : Number.NaN
        const hasEnds = Number.isFinite(parsedEndsAt)
        const clockOffsetMs = Number.isFinite(parsedServerNow) ? parsedServerNow - nowMs : 0
        const remainingSeconds =
          typeof serverRemaining === 'number' && Number.isFinite(serverRemaining)
            ? Math.max(0, Math.floor(serverRemaining))
            : hasEnds ? computeRemainingSecondsFromClockOffset(parsedEndsAt, clockOffsetMs, nowMs) : durationSeconds
        const flaggedQuestionIds = Object.entries(initialFlags)
          .filter(([, active]) => active)
          .map(([id]) => Number(id))
          .filter((id) => Number.isFinite(id) && id > 0)

        set({
          activeAttemptId: attemptId, activeRoomCode: roomCode, currentIndex: 0,
          answers: initialAnswers, multiAnswers: initialMultiAnswers, textAnswers: initialTextAnswers,
          flaggedQuestionIds, remainingSeconds, endsAtMs: hasEnds ? parsedEndsAt : null, clockOffsetMs,
        })
      },

      syncServerClock: ({ endsAt = null, serverNow = null, clientNowMs = Date.now() }) =>
        set((state) => {
          const parsedEndsAt = endsAt ? Date.parse(endsAt) : Number.NaN
          if (!Number.isFinite(parsedEndsAt)) return state
          const parsedServerNow = serverNow ? Date.parse(serverNow) : Number.NaN
          const clockOffsetMs = Number.isFinite(parsedServerNow) ? parsedServerNow - clientNowMs : state.clockOffsetMs
          return { endsAtMs: parsedEndsAt, clockOffsetMs, remainingSeconds: computeRemainingSecondsFromClockOffset(parsedEndsAt, clockOffsetMs, clientNowMs) }
        }),

      selectAnswer: (questionId, optionId) => set((s) => ({ answers: { ...s.answers, [questionId]: optionId } })),
      toggleMultiAnswer: (questionId, optionId) => set((s) => {
        const cur = s.multiAnswers[questionId] ?? []
        const next = cur.includes(optionId) ? cur.filter((id) => id !== optionId) : [...cur, optionId]
        return { multiAnswers: { ...s.multiAnswers, [questionId]: next } }
      }),
      setTextAnswer: (questionId, text) => set((s) => ({ textAnswers: { ...s.textAnswers, [questionId]: text } })),
      toggleFlag: (questionId) => set((s) => ({
        flaggedQuestionIds: s.flaggedQuestionIds.includes(questionId)
          ? s.flaggedQuestionIds.filter((id) => id !== questionId)
          : [...s.flaggedQuestionIds, questionId],
      })),
      setCurrentIndex: (index) => set({ currentIndex: index }),
      decrementTimer: (clientNowMs = Date.now()) => set((s) => ({
        remainingSeconds: s.endsAtMs !== null
          ? computeRemainingSecondsFromClockOffset(s.endsAtMs, s.clockOffsetMs, clientNowMs)
          : Math.max(0, s.remainingSeconds - 1),
      })),
      clearSession: () => {
        try { localStorage.removeItem('mooc_exam_active_session') } catch { /* ignore */ }
        set({
          activeAttemptId: null, activeRoomCode: null, currentIndex: 0,
          answers: {}, multiAnswers: {}, textAnswers: {}, flaggedQuestionIds: [],
          remainingSeconds: 0, endsAtMs: null, clockOffsetMs: 0,
        })
      },
    }),
    { name: 'mooc_exam_active_session' }
  )
)

onLogout(() => useExamStore.getState().clearSession())
