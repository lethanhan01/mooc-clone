import { gatewayClient, GATEWAY_OPCODES } from './gatewayClient'
import type {
  AuthResponse,
  AuthUser,
  ChangePasswordRequest,
  LoginRequest,
  RegisterRequest,
  UpdateProfileRequest,
  UserProfileResponse,
} from '@/types'
import { useAuthStore } from '@/stores/authStore'

export type {
  LoginRequest,
  AuthResponse,
  RegisterRequest,
  UserProfileResponse,
  ChangePasswordRequest,
  UpdateProfileRequest,
}
export type LoginResponse = AuthResponse

export const authService = {
  async register(payload: RegisterRequest): Promise<UserProfileResponse> {
    return gatewayClient.request<UserProfileResponse>(GATEWAY_OPCODES.AUTH_REGISTER_REQ, payload)
  },

  async login(payload: LoginRequest): Promise<AuthResponse> {
    return gatewayClient.request<AuthResponse>(GATEWAY_OPCODES.AUTH_LOGIN_REQ, payload)
  },

  async changePassword(payload: ChangePasswordRequest): Promise<{ success: boolean; message: string }> {
    const username = useAuthStore.getState().user?.username || useAuthStore.getState().user?.studentId
    return gatewayClient.request<{ success: boolean; message: string }>(
      GATEWAY_OPCODES.AUTH_LOGIN_REQ,
      {
        action: 'change-password',
        ...(username ? { username } : {}),
        ...payload,
      }
    )
  },

  async updateProfile(payload: UpdateProfileRequest): Promise<UserProfileResponse> {
    const username = useAuthStore.getState().user?.username || useAuthStore.getState().user?.studentId
    return gatewayClient.request<UserProfileResponse>(
      GATEWAY_OPCODES.AUTH_LOGIN_REQ,
      {
        action: 'update-profile',
        ...(username ? { username } : {}),
        ...payload,
      }
    )
  },

  async getCurrentUser(): Promise<AuthUser> {
    const user = useAuthStore.getState().user
    if (user) return user
    return gatewayClient.request<AuthUser>(GATEWAY_OPCODES.AUTH_LOGIN_REQ, { action: 'me' })
  },

  async logout(): Promise<void> {
    try {
      await gatewayClient.request(GATEWAY_OPCODES.AUTH_LOGIN_REQ, { action: 'logout' })
    } catch {
      // vẫn xóa phiên cục bộ ngay cả khi socket đã đóng
    } finally {
      useAuthStore.getState().clearAuth()
    }
  },
}
