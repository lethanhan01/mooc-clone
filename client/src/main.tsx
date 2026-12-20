/**
 * @file main.tsx
 * @description Điểm khởi đầu (entry point) của ứng dụng React phía Renderer trong hệ thống MOOC Clone (IT4062).
 *
 * Vai trò trong kiến trúc 3 tầng:
 * - Khởi tạo đối tượng `QueryClient` của TanStack Query v5 để quản lý cache dữ liệu server (server state).
 * - Đăng ký callback dọn cache và cờ reload chunk mỗi khi người dùng đăng xuất nhằm tránh rò rỉ dữ liệu giữa hai phiên.
 * - Chọn chiến lược định tuyến (Router) phù hợp giữa môi trường Desktop Electron (`HashRouter`) và trình duyệt (`BrowserRouter`).
 * - Mount cây component gốc `<App />` vào phần tử DOM `#root` bên trong `<React.StrictMode>`.
 *
 * Luồng dữ liệu khi ứng dụng khởi chạy:
 * `index.html (#root)` -> `main.tsx` -> `Router` -> `QueryClientProvider` -> `App.tsx` (gửi PING qua Electron IPC xuống Client C11 -> TCP Server C11).
 */
import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, HashRouter } from 'react-router-dom'
import App from './App'
import { onLogout } from './store'
import './styles/globals.css'

/**
 * Instance `QueryClient` dùng chung cho toàn bộ ứng dụng.
 *
 * Giải thích cấu hình mặc định (`defaultOptions.queries`):
 * - `retry: 1`: Khi một truy vấn RPC tới Client Native C11 / Server C11 thất bại, chỉ thử lại thêm 1 lần
 *   để tránh làm nghẽn socket TCP hoặc spam yêu cầu khi server đang tắt.
 * - `staleTime: 5 phút`: Dữ liệu được xem là "còn mới" trong 5 phút, chuyển qua lại giữa các trang sẽ
 *   hiển thị ngay từ cache mà không cần gửi gói tin TCP dư thừa.
 * - `gcTime: 30 phút`: Sau khi không còn component nào dùng truy vấn đó (inactive), cache vẫn được
 *   giữ lại 30 phút rồi mới thu gom rác (garbage collection).
 * - `refetchOnWindowFocus: false`: Không tự gọi lại RPC khi người dùng Alt+Tab quay lại cửa sổ, tránh
 *   tạo lưu lượng nền ngoài ý muốn (đặc biệt khi đang thi trực tuyến).
 */
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 1000 * 60 * 5, // 5 phút: thời gian dữ liệu trong cache được coi là mới
      gcTime: 1000 * 60 * 30, // 30 phút: thời gian giữ cache không hoạt động trước khi thu gom rác
      refetchOnWindowFocus: false,
    },
  },
})

// Đăng ký listener dọn toàn bộ cache React Query và cờ sessionStorage khi người dùng đăng xuất,
// giúp ngăn rò rỉ dữ liệu phòng thi/ngân hàng câu hỏi từ tài khoản cũ sang tài khoản đăng nhập sau.
onLogout(() => {
  // Xóa sạch cache mọi query key (rooms, banks, questions, attempts, students, auditLogs...)
  queryClient.clear()
  try {
    // Xóa cờ chống reload lặp vô hạn khi tải dynamic chunk thất bại (nếu từng được lưu trong phiên)
    sessionStorage.removeItem('chunk_reload_flag')
  } catch (error) {
    // Bỏ qua lỗi truy cập sessionStorage trong các môi trường bị hạn chế quyền lưu trữ;
    // dùng `void error` để thỏa mãn quy tắc lint không để biến không sử dụng.
    void error
  }
})

/**
 * Chọn component Router tùy theo môi trường chạy:
 * - Khi chạy trong Electron Desktop (`window.gatewayApi?.isDesktop`) hoặc mở qua giao thức `file://`:
 *   phải dùng `HashRouter` (URL dạng `#/teacher/rooms`) vì không có HTTP server phía trước hỗ trợ SPA fallback.
 * - Khi chạy trên trình duyệt qua HTTP dev server (Vite): dùng `BrowserRouter` (History API chuẩn).
 */
const Router =
  (typeof window !== 'undefined' && (window.gatewayApi?.isDesktop || window.location.protocol === 'file:'))
    ? HashRouter
    : BrowserRouter

// Mount ứng dụng React 19 vào phần tử `<div id="root">` trong `client/index.html`.
// - `React.StrictMode`: Bật cảnh báo phát triển và kiểm tra side-effect trong `useEffect` (chỉ có tác dụng ở chế độ dev).
// - `Router`: Cung cấp context điều hướng cho toàn bộ route con trong `routes.tsx`.
// - `QueryClientProvider`: Cung cấp `queryClient` để mọi hook `useQuery` / `useMutation` trong `api.ts` dùng chung cache.
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Router>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </Router>
  </React.StrictMode>
)
