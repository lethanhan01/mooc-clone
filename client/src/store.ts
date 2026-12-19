import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { AttemptResultResponse, AuthResponse, AuthUser, Role, SubmitAnswerRequest } from '@/types'

export type { Role, AuthUser }
export const AUTH_STORAGE_KEY = 'mooc-auth-storage'

const logoutListeners = new Set<() => void>()
export function onLogout(listener: () => void): () => void {
  logoutListeners.add(listener)
  return () => logoutListeners.delete(listener)
}

export function getHomePathForRoles(roles: Role[] = []): string {
  return roles.includes('teacher') ? '/teacher/rooms' : '/student/dashboard'
}

export function mapAuthResponseToUser(authData: AuthResponse): AuthUser {
  const rawRole = (authData.role || 'STUDENT').toUpperCase()
  const mappedRole: Role = rawRole === 'TEACHER' || rawRole === 'ADMIN' ? 'teacher' : 'student'
  const username = authData.username || ''
  return {
    userId: String(authData.userId),
    username,
    email: authData.email ?? '',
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
  cachedAttempt: AttemptResultResponse | null
  pendingSyncAnswers: Record<number, SubmitAnswerRequest>
  pendingSyncFlags: Record<number, boolean>
  pendingSubmitAttemptId: number | null
  startSession: (params: {
    attemptId: number; roomCode?: string | null; durationSeconds: number; remainingSeconds?: number
    endsAt?: string | null; serverNow?: string | null; cachedAttempt?: AttemptResultResponse | null
    initialAnswers?: Record<number, number>; initialMultiAnswers?: Record<number, number[]>
    initialTextAnswers?: Record<number, string>; initialFlags?: Record<number, boolean>
  }) => void
  setCachedAttempt: (attempt: AttemptResultResponse | null) => void
  queuePendingAnswer: (payload: SubmitAnswerRequest) => void
  clearPendingAnswer: (questionId: number) => void
  queuePendingFlag: (questionId: number, flagged: boolean) => void
  clearPendingFlag: (questionId: number) => void
  setPendingSubmit: (attemptId: number | null) => void
  syncServerClock: (params: { endsAt?: string | null; serverNow?: string | null; clientNowMs?: number }) => void
  selectAnswer: (questionId: number, optionId: number) => void
  toggleMultiAnswer: (questionId: number, optionId: number) => void
  setTextAnswer: (questionId: number, text: string) => void
  toggleFlag: (questionId: number) => void
  setCurrentIndex: (index: number) => void
  decrementTimer: (clientNowMs?: number) => void
  clearSession: () => void
}

const examDiskStorage = {
  getItem: (name: string): string | null => {
    if (typeof window !== 'undefined' && window.gatewayApi?.readSessionFile) {
      return window.gatewayApi.readSessionFile()
    }
    return localStorage.getItem(name)
  },
  setItem: (name: string, value: string): void => {
    try {
      const parsed = JSON.parse(value) as { state?: { activeAttemptId?: number | null } }
      if (!parsed.state?.activeAttemptId) {
        examDiskStorage.removeItem(name)
        return
      }
    } catch { /* ignore */ }
    if (typeof window !== 'undefined' && window.gatewayApi?.writeSessionFile) {
      window.gatewayApi.writeSessionFile(value)
      return
    }
    localStorage.setItem(name, value)
  },
  removeItem: (name: string): void => {
    if (typeof window !== 'undefined' && window.gatewayApi?.deleteSessionFile) {
      window.gatewayApi.deleteSessionFile()
      return
    }
    localStorage.removeItem(name)
  },
}

export const useExamStore = create<ExamSessionState>()(
  persist(
    (set) => ({
      activeAttemptId: null, activeRoomCode: null, currentIndex: 0,
      answers: {}, multiAnswers: {}, textAnswers: {}, flaggedQuestionIds: [],
      remainingSeconds: 0, endsAtMs: null, clockOffsetMs: 0,
      cachedAttempt: null, pendingSyncAnswers: {}, pendingSyncFlags: {}, pendingSubmitAttemptId: null,

      startSession: ({
        attemptId, roomCode = null, durationSeconds, remainingSeconds: serverRemaining,
        endsAt = null, serverNow = null, cachedAttempt = undefined,
        initialAnswers = {}, initialMultiAnswers = {},
        initialTextAnswers = {}, initialFlags = {},
      }) => set((state) => {
        const nowMs = Date.now()
        const parsedEndsAt = endsAt ? Date.parse(endsAt) : Number.NaN
        const parsedServerNow = serverNow ? Date.parse(serverNow) : Number.NaN
        const hasEnds = Number.isFinite(parsedEndsAt)
        const clockOffsetMs = Number.isFinite(parsedServerNow) ? parsedServerNow - nowMs : 0
        const remainingSeconds =
          typeof serverRemaining === 'number' && Number.isFinite(serverRemaining)
            ? Math.max(0, Math.floor(serverRemaining))
            : hasEnds ? computeRemainingSecondsFromClockOffset(parsedEndsAt, clockOffsetMs, nowMs) : durationSeconds
        const serverFlags = Object.entries(initialFlags)
          .filter(([, active]) => active)
          .map(([id]) => Number(id))
          .filter((id) => Number.isFinite(id) && id > 0)

        const sameAttempt = state.activeAttemptId === attemptId
        const pendingAns = sameAttempt ? state.pendingSyncAnswers : {}
        const pendingFl = sameAttempt ? state.pendingSyncFlags : {}

        const mergedAnswers = sameAttempt ? { ...initialAnswers, ...state.answers } : initialAnswers
        const mergedMulti = sameAttempt ? { ...initialMultiAnswers, ...state.multiAnswers } : initialMultiAnswers
        const mergedText = sameAttempt ? { ...initialTextAnswers, ...state.textAnswers } : initialTextAnswers
        const mergedFlags = sameAttempt
          ? Array.from(new Set([...serverFlags.filter((id) => !(id in pendingFl)), ...state.flaggedQuestionIds.filter((id) => pendingFl[id] !== false)]))
          : serverFlags

        return {
          activeAttemptId: attemptId,
          activeRoomCode: roomCode,
          currentIndex: sameAttempt ? state.currentIndex : 0,
          answers: mergedAnswers,
          multiAnswers: mergedMulti,
          textAnswers: mergedText,
          flaggedQuestionIds: mergedFlags,
          remainingSeconds,
          endsAtMs: hasEnds ? parsedEndsAt : null,
          clockOffsetMs,
          cachedAttempt: cachedAttempt !== undefined ? cachedAttempt : (sameAttempt ? state.cachedAttempt : null),
          pendingSyncAnswers: pendingAns,
          pendingSyncFlags: pendingFl,
          pendingSubmitAttemptId: sameAttempt ? state.pendingSubmitAttemptId : null,
        }
      }),

      setCachedAttempt: (cachedAttempt) => set({ cachedAttempt }),
      queuePendingAnswer: (payload) => set((s) => ({
        pendingSyncAnswers: { ...s.pendingSyncAnswers, [payload.questionId]: payload },
      })),
      clearPendingAnswer: (questionId) => set((s) => {
        if (!(questionId in s.pendingSyncAnswers)) return s
        const next = { ...s.pendingSyncAnswers }
        delete next[questionId]
        return { pendingSyncAnswers: next }
      }),
      queuePendingFlag: (questionId, flagged) => set((s) => ({
        pendingSyncFlags: { ...s.pendingSyncFlags, [questionId]: flagged },
      })),
      clearPendingFlag: (questionId) => set((s) => {
        if (!(questionId in s.pendingSyncFlags)) return s
        const next = { ...s.pendingSyncFlags }
        delete next[questionId]
        return { pendingSyncFlags: next }
      }),
      setPendingSubmit: (pendingSubmitAttemptId) => set({ pendingSubmitAttemptId }),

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
        try { examDiskStorage.removeItem('mooc_exam_active_session') } catch { /* ignore */ }
        set({
          activeAttemptId: null, activeRoomCode: null, currentIndex: 0,
          answers: {}, multiAnswers: {}, textAnswers: {}, flaggedQuestionIds: [],
          remainingSeconds: 0, endsAtMs: null, clockOffsetMs: 0,
          cachedAttempt: null, pendingSyncAnswers: {}, pendingSyncFlags: {}, pendingSubmitAttemptId: null,
        })
      },
    }),
    {
      name: 'mooc_exam_active_session',
      storage: createJSONStorage(() => examDiskStorage),
    }
  )
)

onLogout(() => useExamStore.getState().clearSession())
