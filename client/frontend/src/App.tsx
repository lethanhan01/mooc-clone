import { Suspense } from 'react'
import { Toaster } from 'sonner'
import { ErrorBoundary } from './components/shared/ErrorBoundary'
import { FullScreenLoader } from './components/shared/Spinner'
import { AppRoutes } from './routes'

export default function App() {
  return (
    <ErrorBoundary>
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
