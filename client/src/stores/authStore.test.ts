import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  useAuthStore,
  onLogout,
  mapAuthResponseToUser,
  getHomePathForRoles,
  AUTH_STORAGE_KEY,
  type AuthUser,
} from './authStore'

describe('authStore', () => {
  const mockUser: AuthUser = {
    userId: '1',
    username: 'testuser',
    email: 'user@mooc.local',
    fullName: 'Test User',
    roles: ['student'],
  }

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    useAuthStore.getState().clearAuth()
  })

  it('mapAuthResponseToUser correctly maps roles and fields', () => {
    const teacherData = {
      userId: 1,
      username: 'teacher1',
      displayName: 'GV Nguyễn',
      role: 'TEACHER',
    }
    const mappedTeacher = mapAuthResponseToUser(teacherData)
    expect(mappedTeacher.userId).toBe('1')
    expect(mappedTeacher.username).toBe('teacher1')
    expect(mappedTeacher.fullName).toBe('GV Nguyễn')
    expect(mappedTeacher.roles).toEqual(['teacher'])

    const studentData = {
      userId: 2,
      username: 'student1',
      displayName: 'HS Lê',
      role: 'STUDENT',
    }
    const mappedStudent = mapAuthResponseToUser(studentData)
    expect(mappedStudent.roles).toEqual(['student'])
  })

  it('getHomePathForRoles redirects teachers to /teacher/dashboard and others to /student/dashboard', () => {
    expect(getHomePathForRoles(['teacher'])).toBe('/teacher/dashboard')
    expect(getHomePathForRoles(['student'])).toBe('/student/dashboard')
    expect(getHomePathForRoles([])).toBe('/student/dashboard')
  })

  it('setAuth updates store state and stores only in sessionStorage', () => {
    useAuthStore.getState().setAuth(mockUser)
    const state = useAuthStore.getState()
    expect(state.isAuthenticated).toBe(true)
    expect(state.user).toEqual(mockUser)

    expect(sessionStorage.getItem(AUTH_STORAGE_KEY)).not.toBeNull()
    expect(localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull()
  })

  it('clearAuth wipes store state and sessionStorage, and fires onLogout listener', () => {
    const listener = vi.fn()
    const unsubscribe = onLogout(listener)

    useAuthStore.getState().setAuth(mockUser)
    useAuthStore.getState().clearAuth()

    const state = useAuthStore.getState()
    expect(state.user).toBeNull()
    expect(state.isAuthenticated).toBe(false)

    expect(sessionStorage.getItem(AUTH_STORAGE_KEY)).toBeNull()
    expect(localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull()

    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('onLogout unsubscribe stops future notifications', () => {
    const listener = vi.fn()
    const unsubscribe = onLogout(listener)
    unsubscribe()

    useAuthStore.getState().clearAuth()
    expect(listener).not.toHaveBeenCalled()
  })
})
