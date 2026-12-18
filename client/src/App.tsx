import { Suspense, useEffect, useState } from 'react'
import { Toaster } from 'sonner'
import { ErrorBoundary } from './components/shared/ErrorBoundary'
import { FullScreenLoader } from './components/shared/Spinner'
import { Card } from './components/ui/Card'
import { Heading, Text } from './components/ui/Typography'
import { GATEWAY_OPCODES, gatewayClient } from './api'
import { useExamStore } from './store'
import { AppRoutes } from './routes'

export default function App() {
  const [serverError, setServerError] = useState<string | null>(null)
  const [serverReady, setServerReady] = useState(false)
  const [isOffline, setIsOffline] = useState(false)

  useEffect(() => {
    let active = true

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

    const unsub = gatewayClient.onBroadcast((raw) => {
      if (!active || !raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string; message?: string }
      if (ev.eventType === 'SERVER_DISCONNECTED') {
        const inExam = useExamStore.getState().activeAttemptId !== null
        if (inExam) {
          setIsOffline(true)
        } else {
          setIsOffline(false)
          setServerReady(false)
          setServerError(ev.message || 'Không thể kết nối đến server')
        }
      } else if (ev.eventType === 'SERVER_RECONNECTED') {
        setIsOffline(false)
        setServerError(null)
        setServerReady(true)
      }
    })

    return () => {
      active = false
      unsub()
    }
  }, [])

  if (serverError) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg-canvas p-4">
        <Card as="section" role="alert" className="max-w-md space-y-2 border border-status-danger-border bg-surface-card p-6 text-center shadow-card">
          <Heading level={1} className="text-lg font-bold text-status-danger-fg">
            Không thể kết nối đến server
          </Heading>
          <Text size="sm" tone="muted">
            {serverError}. Vui lòng bật server trước khi khởi động ứng dụng client.
          </Text>
        </Card>
      </main>
    )
  }

  if (!serverReady) {
    return <FullScreenLoader />
  }

  return (
    <ErrorBoundary>
      {isOffline && (
        <div
          role="status"
          className="sticky top-0 z-50 border-b border-amber-400/50 bg-amber-50 px-4 py-2 text-center text-xs font-medium text-amber-900"
        >
          Mất kết nối tới server — Bạn vẫn có thể tiếp tục làm bài bình thường; bài làm đang được lưu trên máy và sẽ tự đồng bộ khi kết nối lại.
        </div>
      )}
      <Suspense fallback={<FullScreenLoader />}>
        <AppRoutes />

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
