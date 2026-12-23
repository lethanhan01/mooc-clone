/**
 * @file App.tsx
 * @description Component gốc (root shell) chịu trách nhiệm kiểm tra kết nối server, lắng nghe sự kiện mất/khôi phục
 * kết nối từ tiến trình Client Native C11 và bao bọc cây định tuyến bằng ErrorBoundary, Suspense, Toaster.
 *
 * Vai trò trong kiến trúc 3 tầng:
 * - Khi khởi động, gửi gói `PING` (opcode `0xFE`) qua `gatewayClient` -> Electron IPC (`preload.cjs` / `main.cjs`)
 *   -> tiến trình C11 `exam_client` -> TCP Socket -> Server C11.
 * - Lắng nghe sự kiện broadcast `PUSH` từ `main.cjs` (`SERVER_DISCONNECTED`, `SERVER_RECONNECTED`) để chuyển đổi
 *   mượt giữa màn hình báo lỗi toàn cục và chế độ làm bài ngoại tuyến (offline banner) nếu thí sinh đang thi.
 *
 * Lưu ý khi bảo vệ đồ án IT4062:
 * - Nhờ kiểm tra `useExamStore.getState().activeAttemptId !== null` ngay trong callback, nếu mạng đứt giữa giờ thi
 *   thì ứng dụng KHÔNG đá sinh viên ra màn hình lỗi mà giữ nguyên bài làm (đang lưu vào file phiên cục bộ trên đĩa).
 */
import { Suspense, useEffect, useState } from 'react'
import { Toaster } from 'sonner'
import { ErrorBoundary } from './components/shared/ErrorBoundary'
import { ServerConnectForm } from './components/shared/ServerConnectForm'
import { FullScreenLoader } from './components/shared/Spinner'
import { Card } from './components/ui/Card'
import { Heading, Text } from './components/ui/Typography'
import { GATEWAY_OPCODES, gatewayClient, type ServerConfig } from './api'
import { useExamStore } from './store'
import { AppRoutes } from './routes'

/**
 * Component gốc của ứng dụng MOOC Clone.
 *
 * State nội bộ:
 * - `serverError`: Thông báo lỗi khi không kết nối được tới server (nếu khác `null` sẽ hiển thị màn hình cảnh báo).
 * - `serverReady`: Cờ xác nhận gói `PING` ban đầu hoặc sự kiện reconnect đã thành công.
 * - `isOffline`: Cờ bật banner vàng cảnh báo mất kết nối khi sinh viên đang trong phiên làm bài (`activeAttemptId !== null`).
 *
 * Side-effect:
 * - Gửi yêu cầu `PING` khi mount.
 * - Đăng ký kênh `gatewayClient.onBroadcast` nhận `SERVER_DISCONNECTED` / `SERVER_RECONNECTED` và hủy đăng ký khi unmount.
 *
 * @returns Giao diện màn hình lỗi kết nối, loader khởi động hoặc cây ứng dụng hoàn chỉnh (`AppRoutes` + `Toaster`).
 */
export default function App() {
  // Chuỗi lỗi kết nối server; khác null khi không thể kết nối (và không ở trong phiên thi đang mở)
  const [serverError, setServerError] = useState<string | null>(null)
  // Địa chỉ host:port hiện hành của Client Native C
  const [serverConfig, setServerConfig] = useState<Pick<ServerConfig, 'host' | 'port'>>({
    host: '127.0.0.1',
    port: 8080,
  })
  // Trạng thái sẵn sàng của kết nối tới Server C11 qua Client Native C11
  const [serverReady, setServerReady] = useState(false)
  // Cờ chế độ ngoại tuyến mềm dành riêng cho thí sinh đang làm bài thi
  const [isOffline, setIsOffline] = useState(false)

  useEffect(() => {
    // Biến cờ chống cập nhật state sau khi component đã unmount (tránh race condition trong React StrictMode)
    let active = true

    gatewayClient
      .getServerConfig()
      .then((cfg) => {
        if (active) setServerConfig({ host: cfg.host, port: cfg.port })
      })
      .catch(() => {})

    // Bước 1: Gửi bản tin PING (0xFE) để xác nhận Server C11 và cầu nối Electron <-> C11 đã sẵn sàng
    gatewayClient
      .request(GATEWAY_OPCODES.PING, {})
      .then(() => {
        if (!active) return
        setServerError(null)
        setIsOffline(false)
        setServerReady(true)
      })
      .catch((err) => {
        if (!active) return
        setServerReady(false)
        setServerError(err instanceof Error && err.message ? err.message : 'Không thể kết nối đến server')
      })

    // Bước 2: Lắng nghe thông điệp PUSH bất đồng bộ từ tiến trình Electron main (`gateway:push`)
    const unsub = gatewayClient.onBroadcast((raw) => {
      if (!active || !raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string; message?: string }

      if (ev.eventType === 'SERVER_DISCONNECTED') {
        // Đọc trực tiếp từ store Zustand (không cần hook subscription) để biết chính xác sinh viên có đang thi hay không
        const inExam = useExamStore.getState().activeAttemptId !== null
        if (inExam) {
          // Đang làm bài thi: giữ nguyên UI làm bài, chỉ bật banner cảnh báo để dữ liệu tiếp tục lưu cục bộ
          setIsOffline(true)
        } else {
          // Không ở trong bài thi: chặn giao diện và chuyển sang màn hình thông báo mất kết nối server
          setIsOffline(false)
          setServerReady(false)
          setServerError(ev.message || 'Không thể kết nối đến server')
        }
      } else if (ev.eventType === 'SERVER_RECONNECTED') {
        // Khi tiến trình Client Native C11 nối lại TCP thành công, gỡ cảnh báo offline và mở lại ứng dụng
        setIsOffline(false)
        setServerError(null)
        setServerReady(true)
      }
    })

    // Hàm cleanup: đánh dấu unmount và gỡ listener IPC để tránh rò rỉ bộ nhớ
    return () => {
      active = false
      unsub()
    }
  }, [])

  // Nhánh 1: Không kết nối được tới server (và không đang trong phiên thi) -> hiển thị thẻ lỗi + form đổi/kết nối lại
  if (serverError) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg-canvas p-4">
        <Card as="section" role="alert" className="w-full max-w-md space-y-4 border border-status-danger-border bg-surface-card p-6 text-center shadow-card">
          <div className="space-y-1">
            <Heading level={1} className="text-lg font-bold text-status-danger-fg">
              Không thể kết nối đến server
            </Heading>
            <Text size="sm" tone="muted">
              {serverError}. Kiểm tra địa chỉ máy chủ LAN hoặc bật server rồi thử lại.
            </Text>
          </div>
          {gatewayClient.isDesktop() && (
            <div className="border-t border-line-subtle pt-4">
              <ServerConnectForm
                initialHost={serverConfig.host}
                initialPort={serverConfig.port}
                submitLabel="Kết nối lại"
                onConnected={(cfg) => {
                  setServerConfig({ host: cfg.host, port: cfg.port })
                  setServerError(null)
                  setIsOffline(false)
                  setServerReady(true)
                }}
              />
            </div>
          )}
        </Card>
      </main>
    )
  }

  // Nhánh 2: Đang chờ phản hồi PING ban đầu -> hiển thị màn hình loading toàn màn hình
  if (!serverReady) {
    return <FullScreenLoader />
  }

  // Nhánh 3: Đã sẵn sàng -> bọc toàn bộ route bằng ErrorBoundary và Suspense cho lazy-loaded pages
  return (
    <ErrorBoundary>
      {/* Banner cảnh báo nổi phía trên cùng khi mất kết nối TCP trong lúc sinh viên đang làm bài thi */}
      {isOffline && (
        <div
          role="status"
          className="sticky top-0 z-50 border-b border-amber-400/50 bg-amber-50 px-4 py-2 text-center text-xs font-medium text-amber-900"
        >
          Mất kết nối tới server — Bạn vẫn có thể tiếp tục làm bài bình thường; bài làm đang được lưu trên máy và sẽ tự đồng bộ khi kết nối lại.
        </div>
      )}
      {/* Suspense hiển thị FullScreenLoader trong lúc tải các chunk trang được khai báo bằng React.lazy() ở routes.tsx */}
      <Suspense fallback={<FullScreenLoader />}>
        <AppRoutes />

        {/* Container hiển thị toast thông báo toàn cục của thư viện sonner; tắt style mặc định để dùng CSS .rogym-toast */}
        <Toaster
          position="top-right"
          closeButton
          duration={2000}
          toastOptions={{
            duration: 2000,
            className: 'rogym-toast',
            unstyled: true,
          }}
        />
      </Suspense>
    </ErrorBoundary>
  )
}
