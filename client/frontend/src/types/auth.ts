/**
 * auth.ts - Các kiểu dữ liệu nghiệp vụ xác thực, tài khoản và phiên làm việc.
 */

export type Role = 'student' | 'teacher'

export interface AuthUser {
  userId: string
  username?: string
  email: string
  fullName: string
  roles: Role[]
  token?: string
  avatarUrl?: string | null
  studentId?: string | null
  department?: string | null
  memberId?: string | null
}

export interface LoginRequest {
  usernameOrEmail: string
  password: string
}

export interface RegisterRequest {
  username: string
  email: string
  password: string
  displayName: string
}

export interface UserProfileResponse {
  id: number
  username: string
  email: string
  displayName: string
  role: string
  status: string
  createdAt: string
}

export interface AuthResponse {
  userId: number | string
  username: string
  displayName: string
  role: string
  token?: string
}

export interface StudentAccountDto {
  id: number
  username: string
  fullName: string
  displayName: string
  email: string
  status: string
  tempPassword: string
  createdAt: string
}

export interface ImportStudentsResponse {
  createdCount: number
  skippedCount: number
  students: StudentAccountDto[]
}

export interface ChangePasswordRequest {
  currentPassword: string
  newPassword: string
}

export interface UpdateProfileRequest {
  displayName: string
  email: string
}

