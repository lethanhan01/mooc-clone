/**
 * @file ProtectedRoute.tsx
 * @description Route guard kiểm tra xác thực (authentication) và phân quyền theo vai trò (RBAC)
 * ở tầng React Router trước khi cho phép truy cập các trang nội bộ.
 *
 * Thứ tự kiểm tra an toàn (4 nhánh):
 * 1. `!hasHydrated`: store `useAuthStore` chưa khôi phục xong từ `sessionStorage` -> trả `null`
 *    để tránh chuyển hướng nhầm về `/login` trong tích tắc đầu tiên khi vừa tải lại trang.
 * 2. `!user || !isAuthenticated`: chưa đăng nhập -> chuyển hướng `<Navigate to="/login" replace />`
 *    và gửi kèm `state={{ from: location }}` để sau khi đăng nhập có thể quay lại đúng trang cũ.
 * 3. `isRoleForbidden`: đã đăng nhập nhưng vai trò không nằm trong `allowedRoles` -> hiện toast lỗi
 *    đúng 1 lần (chặn lặp nhờ `warnedRef`) và chuyển hướng về trang chủ đúng với vai trò người dùng
 *    thông qua `getHomePathForRoles(user.roles)`.
 * 4. Hợp lệ: render `children` (nếu dùng bọc trực tiếp) hoặc `<Outlet />` (nếu dùng làm layout route).
 */
import { useEffect, useRef, type ReactNode } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuthStore, getHomePathForRoles, type Role } from '@/store'
import { toast } from '@/utils/toast'

/**
 * Bảo vệ route con yêu cầu đăng nhập và (tùy chọn) thuộc một trong các vai trò `allowedRoles`.
 *
 * Side-effect:
 * - Gọi `toast.error('Bạn không có quyền truy cập trang này')` tối đa 1 lần trong vòng đời mount
 *   (dùng `warnedRef` để tránh bắn toast hai lần dưới React StrictMode ở môi trường DEV).
 *
 * @param props.allowedRoles Danh sách vai trò được phép vào route; nếu bỏ trống thì mọi user đã đăng nhập đều vào được.
 * @param props.children Nội dung con cần bảo vệ; nếu không truyền sẽ render `<Outlet />` cho nested routes.
 * @returns `null`, `<Navigate />`, `children`, hoặc `<Outlet />`.
 */
export function ProtectedRoute({ allowedRoles, children }: Readonly<{ allowedRoles?: Role[]; children?: ReactNode }> = {}) {
  // Đọc trạng thái đăng nhập và cờ hoàn tất rehydrate từ Zustand auth store (sessionStorage)
  const user = useAuthStore((s) => s.user)
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const hasHydrated = useAuthStore((s) => s.hasHydrated)
  const location = useLocation()
  // Cờ chống hiển thị lặp thông báo lỗi quyền khi component re-render hoặc StrictMode mount kép
  const warnedRef = useRef(false)

  // Chỉ kết luận cấm truy cập khi đã hydrate xong, user đã đăng nhập và không khớp bất kỳ role cho phép nào
  const isRoleForbidden =
    hasHydrated && Boolean(user && isAuthenticated) && Boolean(allowedRoles?.length && !user?.roles.some((r) => allowedRoles.includes(r)))

  useEffect(() => {
    if (isRoleForbidden && !warnedRef.current) {
      warnedRef.current = true
      toast.error('Bạn không có quyền truy cập trang này')
    }
  }, [isRoleForbidden])

  // Bước 1: Đợi sessionStorage khôi phục xong trước khi ra quyết định điều hướng
  if (!hasHydrated) return null
  // Bước 2: Chưa đăng nhập -> chuyển tới /login và ghi nhớ URL gốc trong router state
  if (!user || !isAuthenticated) return <Navigate to="/login" replace state={{ from: location }} />
  // Bước 3: Sai vai trò -> đẩy về trang chủ tương ứng (teacher -> /teacher/rooms, student -> /student/dashboard)
  if (isRoleForbidden) return <Navigate to={getHomePathForRoles(user.roles)} replace />
  // Bước 4: Đủ quyền -> hỗ trợ cả kiểu wrapper children lẫn nested route qua Outlet
  return children ? <>{children}</> : <Outlet />
}
