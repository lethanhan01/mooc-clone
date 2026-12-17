import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, HashRouter } from 'react-router-dom'
import App from './App'
import { onLogout } from './stores/authStore'
import './styles/globals.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 1000 * 60 * 5, // 5 minutes
      gcTime: 1000 * 60 * 30, // 30 minutes garbage collection
      refetchOnWindowFocus: false,
    },
  },
})

// Clear query cache and session storage on logout to avoid session leaks
onLogout(() => {
  queryClient.clear()
  try {
    sessionStorage.removeItem('mooc-practice-meta')
    sessionStorage.removeItem('chunk_reload_flag')
  } catch (error) {
    void error
  }
})

const Router =
  (typeof window !== 'undefined' && (window.gatewayApi?.isDesktop || window.location.protocol === 'file:'))
    ? HashRouter
    : BrowserRouter

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Router>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </Router>
  </React.StrictMode>
)
