/**
 * @file store.ts
 * @description Kho trạng thái toàn cục phía client dùng Zustand + middleware `persist`:
 * 1. `useAuthStore`: Quản lý phiên đăng nhập, vai trò và thông tin người dùng (lưu trong `sessionStorage`).
 * 2. `useExamStore`: Quản lý trạng thái làm bài thi trực tuyến, đồng bộ độ lệch đồng hồ server (`clockOffsetMs`),
 *    hàng đợi dữ liệu chờ đồng bộ ngoại tuyến (`pendingSyncAnswers`, `pendingSyncFlags`, `pendingSubmitAttemptId`),
 *    và lưu xuống file phiên cục bộ trên đĩa qua Electron IPC (`examDiskStorage`).
 * 3. Cơ chế pub/sub `onLogout`: Cho phép `main.tsx` (xóa cache React Query) và `useExamStore` (xóa phiên thi)
 *    tự dọn sạch khi người dùng đăng xuất mà không tạo circular import.
 *
 * Lưu ý kiến trúc (IT4062):
 * - File này KHÔNG trực tiếp lắng nghe sự kiện `PUSH` từ socket; thay vào đó `App.tsx` lắng nghe `gatewayClient.onBroadcast`
 *   và đọc `useExamStore.getState().activeAttemptId` để quyết định bật banner ngoại tuyến thay vì chặn màn hình lỗi.
 * - Các trang làm bài thi đọc/ghi hàng đợi `pendingSyncAnswers`/`pendingSyncFlags` và gọi `syncServerClock` khi nhận phản hồi/tái kết nối.
 */
import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { AttemptResultResponse, AuthResponse, AuthUser, Role } from '@/types'

/** Re-export kiểu `Role` và `AuthUser` để các component khác có thể import tiện từ `@/store`. */
export type { Role, AuthUser }
/** Khóa lưu trữ trạng thái đăng nhập trong `sessionStorage` (dùng chung với `readAuthCtx()` ở `api.ts`). */
export const AUTH_STORAGE_KEY = 'mooc-auth-storage'

/** Tập hợp các hàm lắng nghe sự kiện đăng xuất (tránh tham chiếu vòng giữa `main.tsx`, `api.ts` và `store.ts`). */
const logoutListeners = new Set<() => void>()

/**
 * Đăng ký callback chạy tự động mỗi khi `clearAuth()` được gọi.
 *
 * @param listener - Hàm dọn dẹp (ví dụ `queryClient.clear()`, `clearSession()`).
 * @returns Hàm hủy đăng ký listener.
 */
export function onLogout(listener: () => void): () => void {
  logoutListeners.add(listener)
  return () => logoutListeners.delete(listener)
}

/**
 * Trả về đường dẫn trang chủ mặc định dựa trên danh sách vai trò của người dùng.
 *
 * @param roles - Mảng vai trò (`['teacher']` hoặc `['student']`).
 * @returns `'/teacher/rooms'` nếu có vai trò giảng viên, ngược lại `'/student/dashboard'`.
 */
export function getHomePathForRoles(roles: Role[] = []): string {
  return roles.includes('teacher') ? '/teacher/rooms' : '/student/dashboard'
}

/**
 * Chuyển đổi dữ liệu phản hồi đăng nhập thô (`AuthResponse` từ Server C11) sang mô hình `AuthUser` chuẩn phía UI.
 *
 * Quy tắc ánh xạ vai trò:
 * - `'TEACHER'` hoặc `'ADMIN'` -> `'teacher'` (giao diện giảng viên/quản trị).
 * - Các giá trị còn lại (mặc định `'STUDENT'`) -> `'student'`.
 *
 * @param authData - Phản hồi từ opcode `AUTH_LOGIN_REQ`.
 * @returns Đối tượng `AuthUser` để lưu vào `useAuthStore`.
 */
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
    // Chỉ gắn thuộc tính `token` khi server thực sự trả về giá trị
    ...(authData.token ? { token: authData.token } : {}),
  }
}

/**
 * Cấu trúc state và action của kho xác thực `useAuthStore`.
 */
interface AuthState {
  /** Thông tin người dùng hiện tại (`null` nếu chưa đăng nhập). */
  user: AuthUser | null
  /** Cờ nhanh cho biết đã đăng nhập hay chưa. */
  isAuthenticated: boolean
  /** Cờ đánh dấu Zustand đã khôi phục xong dữ liệu từ `sessionStorage` (tránh nháy redirect sớm về `/login`). */
  hasHydrated: boolean
  /** Thiết lập người dùng và bật `isAuthenticated = true` sau khi đăng nhập thành công. */
  setAuth: (user: AuthUser) => void
  /** Cập nhật lại thông tin hồ sơ người dùng (ví dụ sau khi sửa tên hiển thị/email). */
  setUser: (user: AuthUser) => void
  /** Xóa phiên đăng nhập, dọn `sessionStorage` và kích hoạt toàn bộ `logoutListeners`. */
  clearAuth: () => void
  /** Cập nhật cờ `hasHydrated` khi middleware persist hoàn tất rehydrate. */
  setHasHydrated: (value: boolean) => void
}

/**
 * Zustand store quản lý phiên xác thực người dùng.
 *
 * Lưu ý bảo mật & vòng đời:
 * - Lưu trong `sessionStorage` (không dùng `localStorage`) để phiên đăng nhập gắn gọn với cửa sổ hiện tại.
 * - Dùng `partialize` chỉ persist `user` và `isAuthenticated`; `hasHydrated` luôn bắt đầu bằng `false` rồi được
 *   gán `true` trong `onRehydrateStorage` sau khi đọc xong bộ nhớ.
 */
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
        try { sessionStorage.removeItem(AUTH_STORAGE_KEY) } catch { /* Bỏ qua lỗi quyền truy cập sessionStorage */ }
        // Thông báo cho tất cả subscriber (dọn cache React Query, dọn phiên làm bài thi)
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

/**
 * Tính số giây còn lại của bài thi có bù độ lệch đồng hồ giữa máy client và Server C11.
 *
 * Công thức: `serverNowEstimate = clientNowMs + clockOffsetMs`, rồi lấy `endsAtMs - serverNowEstimate`.
 * Nhờ đó dù sinh viên chỉnh lùi đồng hồ Windows cục bộ, đồng hồ đếm ngược vẫn bám sát giờ kết thúc của Server C11.
 *
 * @param endsAtMs - Mốc kết thúc tuyệt đối (epoch ms theo đồng hồ server).
 * @param clockOffsetMs - Độ lệch `serverNowMs - clientNowMs` đã đo được khi nhận phản hồi server.
 * @param clientNowMs - Thời điểm hiện tại phía client (mặc định `Date.now()`).
 * @returns Số giây nguyên còn lại, luôn `>= 0`.
 */
export function computeRemainingSecondsFromClockOffset(endsAtMs: number, clockOffsetMs: number, clientNowMs = Date.now()): number {
  return Math.max(0, Math.floor((endsAtMs - (clientNowMs + clockOffsetMs)) / 1000))
}

/**
 * Cấu trúc state và các action quản lý một phiên làm bài thi trực tuyến (`useExamStore`).
 */
export interface ExamSessionState {
  /** ID lượt làm bài đang mở (`null` nghĩa là sinh viên hiện không ở trong phiên thi nào). */
  activeAttemptId: number | null
  /** ID phòng thi gắn với lượt làm bài hiện tại. */
  activeRoomId: number | null
  /** Đáp án câu chọn 1 (`SINGLE_CHOICE`): ánh xạ `questionId -> optionId`. */
  answers: Record<number, number>
  /** Đáp án câu chọn nhiều (`MULTIPLE_CHOICE`): ánh xạ `questionId -> danh sách optionId`. */
  multiAnswers: Record<number, number[]>
  /** Chữ ký đáp án đã xác nhận gửi thành công lên server (`questionId -> signature`), dùng tránh gửi trùng. */
  submittedAnswers: Record<number, string>
  /** Danh sách ID các câu hỏi thí sinh đang cắm cờ xem lại (flag). */
  flaggedQuestionIds: number[]
  /** Số giây còn lại hiển thị trực tiếp trên thanh đồng hồ đếm ngược. */
  remainingSeconds: number
  /** Mốc hạn nộp bài tuyệt đối (epoch ms từ server); `null` nếu không giới hạn thời gian. */
  endsAtMs: number | null
  /** Độ lệch đồng hồ `serverNowMs - clientNowMs` (ms) để chống sai lệch giờ máy thí sinh. */
  clockOffsetMs: number
  /** Bản chụp đề thi & kết quả gần nhất (`AttemptResultResponse`) giúp khôi phục UI khi tải lại trang. */
  cachedAttempt: AttemptResultResponse | null
  /** Khởi tạo hoặc nối lại (resume) một phiên làm bài thi, giữ lại đáp án chọn tạm trên máy nếu cùng `attemptId`. */
  startSession: (params: {
    attemptId: number; roomId?: number | null; durationSeconds: number; remainingSeconds?: number
    endsAt?: string | null; serverNow?: string | null; cachedAttempt?: AttemptResultResponse | null
    initialAnswers?: Record<number, number>; initialMultiAnswers?: Record<number, number[]>
    initialSubmitted?: Record<number, string>; initialFlags?: number[]
  }) => void
  /** Cập nhật bản cache đề thi đầy đủ. */
  setCachedAttempt: (attempt: AttemptResultResponse | null) => void
  /** Ghi nhận chữ ký đáp án mới nhất đã được server chấp nhận (hoặc xóa nếu `signature` rỗng). */
  markSubmittedAnswer: (questionId: number, signature: string) => void
  /** Đồng bộ lại mốc kết thúc và độ lệch đồng hồ từ phản hồi server mới nhất. */
  syncServerClock: (params: { endsAt?: string | null; serverNow?: string | null; clientNowMs?: number }) => void
  /** Chọn một phương án cho câu hỏi chọn đơn (`SINGLE_CHOICE`). */
  selectAnswer: (questionId: number, optionId: number) => void
  /** Bật/tắt một phương án trong câu hỏi chọn nhiều (`MULTIPLE_CHOICE`). */
  toggleMultiAnswer: (questionId: number, optionId: number) => void
  /** Bật/tắt cờ xem lại cho một câu hỏi. */
  toggleFlag: (questionId: number) => void
  /** Giảm đồng hồ đếm ngược (ưu tiên tính lại từ `endsAtMs + clockOffsetMs` để không trôi khi tab bị throttle). */
  decrementTimer: (clientNowMs?: number) => void
  /** Xóa sạch toàn bộ phiên làm bài hiện tại cả trong RAM lẫn file lưu trữ trên đĩa. */
  clearSession: () => void
}

/**
 * Adapter lưu trữ bền vững cho `useExamStore`:
 * - Khi chạy trong Electron Desktop (`window.gatewayApi`): ghi/đọc/xóa đồng bộ vào file phiên trên ổ đĩa
 *   qua IPC (`exam-session:read/write/delete` trong `preload.cjs`), an toàn hơn khi crash hoặc tắt app đột ngột.
 * - Khi chạy ngoài trình duyệt: fallback về `localStorage`.
 * - Đặc biệt trong `setItem`: nếu `activeAttemptId` rỗng/null thì tự xóa luôn file phiên để tránh rác trên đĩa.
 */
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
      // Không lưu file phiên rỗng nếu sinh viên không còn trong lượt làm bài nào
      if (!parsed.state?.activeAttemptId) {
        examDiskStorage.removeItem(name)
        return
      }
    } catch { /* Bỏ qua nếu dữ liệu chưa phải JSON hợp lệ */ }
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

/**
 * Zustand store quản lý toàn bộ trạng thái làm bài thi trực tuyến với lưu trữ bền vững (`mooc_exam_active_session`).
 */
export const useExamStore = create<ExamSessionState>()(
  persist(
    (set) => ({
      activeAttemptId: null, activeRoomId: null,
      answers: {}, multiAnswers: {}, submittedAnswers: {}, flaggedQuestionIds: [],
      remainingSeconds: 0, endsAtMs: null, clockOffsetMs: 0,
      cachedAttempt: null,

      startSession: ({
        attemptId, roomId = null, durationSeconds, remainingSeconds: serverRemaining,
        endsAt = null, serverNow = null, cachedAttempt = undefined,
        initialAnswers = {}, initialMultiAnswers = {},
        initialSubmitted = {}, initialFlags = [],
      }) => set((state) => {
        const nowMs = Date.now()
        const parsedEndsAt = endsAt ? Date.parse(endsAt) : Number.NaN
        const parsedServerNow = serverNow ? Date.parse(serverNow) : Number.NaN
        const hasEnds = Number.isFinite(parsedEndsAt)
        // Tính chênh lệch giữa đồng hồ server và đồng hồ client để bù sai số khi đếm ngược
        const clockOffsetMs = Number.isFinite(parsedServerNow) ? parsedServerNow - nowMs : 0
        // Thứ tự ưu tiên thời gian còn lại:
        // 1. `remainingSeconds` do server trả trực tiếp
        // 2. Tính từ `endsAt` có bù `clockOffsetMs`
        // 3. Fallback về tổng `durationSeconds`
        const remainingSeconds =
          typeof serverRemaining === 'number' && Number.isFinite(serverRemaining)
            ? Math.max(0, Math.floor(serverRemaining))
            : hasEnds ? computeRemainingSecondsFromClockOffset(parsedEndsAt, clockOffsetMs, nowMs) : durationSeconds

        // Xác định đây có phải cùng một lượt thi đang mở (resume/reload) hay một lượt thi hoàn toàn mới
        const sameAttempt =
          state.activeAttemptId === attemptId &&
          (!cachedAttempt?.startedAt || !state.cachedAttempt?.startedAt || state.cachedAttempt.startedAt === cachedAttempt.startedAt)

        return {
          activeAttemptId: attemptId,
          activeRoomId: roomId,
          // Khi nối lại cùng lượt thi, giữ các lựa chọn nháp trên máy để thí sinh tự bấm Lưu lại nếu cần
          answers: sameAttempt ? { ...initialAnswers, ...state.answers } : initialAnswers,
          multiAnswers: sameAttempt ? { ...initialMultiAnswers, ...state.multiAnswers } : initialMultiAnswers,
          submittedAnswers: sameAttempt ? { ...initialSubmitted, ...state.submittedAnswers } : initialSubmitted,
          flaggedQuestionIds: sameAttempt ? Array.from(new Set([...initialFlags, ...state.flaggedQuestionIds])) : initialFlags,
          remainingSeconds,
          endsAtMs: hasEnds ? parsedEndsAt : null,
          clockOffsetMs,
          cachedAttempt: cachedAttempt !== undefined ? cachedAttempt : (sameAttempt ? state.cachedAttempt : null),
        }
      }),

      setCachedAttempt: (cachedAttempt) => set({ cachedAttempt }),
      markSubmittedAnswer: (questionId, signature) => set((s) => {
        const next = { ...s.submittedAnswers }
        if (signature) next[questionId] = signature
        else delete next[questionId]
        return { submittedAnswers: next }
      }),

      syncServerClock: ({ endsAt = null, serverNow = null, clientNowMs = Date.now() }) =>
        set((state) => {
          const parsedEndsAt = endsAt ? Date.parse(endsAt) : Number.NaN
          if (!Number.isFinite(parsedEndsAt)) return state
          const parsedServerNow = serverNow ? Date.parse(serverNow) : Number.NaN
          // Giữ lại `clockOffsetMs` cũ nếu lần đồng bộ này không kèm `serverNow`
          const clockOffsetMs = Number.isFinite(parsedServerNow) ? parsedServerNow - clientNowMs : state.clockOffsetMs
          return { endsAtMs: parsedEndsAt, clockOffsetMs, remainingSeconds: computeRemainingSecondsFromClockOffset(parsedEndsAt, clockOffsetMs, clientNowMs) }
        }),

      selectAnswer: (questionId, optionId) => set((s) => ({ answers: { ...s.answers, [questionId]: optionId } })),
      toggleMultiAnswer: (questionId, optionId) => set((s) => {
        const cur = s.multiAnswers[questionId] ?? []
        // Nếu optionId đã chọn thì loại bỏ; ngược lại thêm vào mảng
        const next = cur.includes(optionId) ? cur.filter((id) => id !== optionId) : [...cur, optionId]
        return { multiAnswers: { ...s.multiAnswers, [questionId]: next } }
      }),
      toggleFlag: (questionId) => set((s) => ({
        flaggedQuestionIds: s.flaggedQuestionIds.includes(questionId)
          ? s.flaggedQuestionIds.filter((id) => id !== questionId)
          : [...s.flaggedQuestionIds, questionId],
      })),
      decrementTimer: (clientNowMs = Date.now()) => set((s) => ({
        // Nếu có mốc `endsAtMs` từ server thì tính lại chính xác theo giờ thực (chống lệch timer khi CPU bận)
        remainingSeconds: s.endsAtMs !== null
          ? computeRemainingSecondsFromClockOffset(s.endsAtMs, s.clockOffsetMs, clientNowMs)
          : Math.max(0, s.remainingSeconds - 1),
      })),
      clearSession: () => {
        try { examDiskStorage.removeItem('mooc_exam_active_session') } catch { /* Bỏ qua lỗi xóa file phiên cục bộ */ }
        set({
          activeAttemptId: null, activeRoomId: null,
          answers: {}, multiAnswers: {}, submittedAnswers: {}, flaggedQuestionIds: [],
          remainingSeconds: 0, endsAtMs: null, clockOffsetMs: 0,
          cachedAttempt: null,
        })
      },
    }),
    {
      name: 'mooc_exam_active_session',
      storage: createJSONStorage(() => examDiskStorage),
    }
  )
)

// Tự động dọn sạch file phiên thi trên đĩa và RAM ngay khi người dùng đăng xuất
onLogout(() => useExamStore.getState().clearSession())
