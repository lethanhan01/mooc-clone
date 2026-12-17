import axios from 'axios'

interface ApiErrorPayload {
  code?: string
  message?: string | string[]
}

const API_ERROR_MESSAGES: Record<string, string> = {
  EMAIL_IN_USE: 'Email này đã được sử dụng',
  LINE_AUTH_FAILED: 'Không thể xác thực với LINE. Vui lòng mở lại LIFF và thử lại.',
  LINE_LOGIN_MEMBER_ONLY: 'Đăng nhập LINE chỉ dành cho hội viên.',
  EMAIL_NOT_VERIFIED: 'Vui lòng xác thực email trước khi đăng nhập LINE.',
  ACCOUNT_LOCKED: 'Tài khoản đã bị khóa. Vui lòng liên hệ phòng tập.',
}

export function isNetworkError(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false
  return (
    error.code === 'ERR_NETWORK' ||
    error.code === 'ECONNABORTED' ||
    error.code === 'ECONNREFUSED' ||
    error.message?.includes('Network Error') ||
    !error.response ||
    (typeof error.response?.status === 'number' && [502, 503, 504].includes(error.response.status))
  )
}

export function getApiError(error: unknown, fallback?: string): string {
  const defaultFallback = fallback ?? 'Đã xảy ra lỗi. Vui lòng thử lại.'
  if (!axios.isAxiosError<ApiErrorPayload>(error)) {
    return error instanceof Error ? error.message : defaultFallback
  }

  if (isNetworkError(error) && !error.response?.data?.message && !error.response?.data?.code) {
    return 'Không thể kết nối. Kiểm tra mạng và thử lại.'
  }

  const payload = error.response?.data
  if (payload?.code && API_ERROR_MESSAGES[payload.code]) {
    return API_ERROR_MESSAGES[payload.code]
  }

  const message = payload?.message
  if (Array.isArray(message) && message.length > 0) return message.join(', ')
  if (typeof message === 'string' && message.trim().length > 0) return message

  if (fallback) return fallback

  return defaultFallback
}

export function getApiErrorCode(error: unknown): string | undefined {
  if (!axios.isAxiosError<ApiErrorPayload>(error)) return undefined
  return error.response?.data?.code
}

export function isApiConflict(error: unknown): boolean {
  return axios.isAxiosError(error) && error.response?.status === 409
}
