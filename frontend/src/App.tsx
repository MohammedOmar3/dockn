import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { lazy, Suspense, type ReactNode } from 'react'
import { queryClient } from '@/lib/queryClient'
import { AuthProvider } from '@/context/AuthContext'
import { ToastProvider } from '@/components/ui/Toast'
import { ThemeProvider } from '@/themes/ThemeProvider'
import { AuthGuard, GuestGuard } from '@/components/layout/AuthGuard'
import { AppLayout } from '@/components/layout/AppLayout'
import { RouteErrorBoundary } from '@/components/layout/RouteErrorBoundary'
import Landing from '@/pages/Landing'
import Login from '@/pages/auth/Login'
import Register from '@/pages/auth/Register'
import Journal from '@/pages/Journal'
import Notes from '@/pages/Notes'
import Tasks from '@/pages/Tasks'
import { PageLoading } from '@/components/ui/kit'
import NotFound from '@/pages/NotFound'
import { DayPage } from '@/features/day/DayPage'

// Heavy pages load on demand (Excalidraw, the AI chat).
const Whiteboards = lazy(() => import('@/pages/Whiteboards'))
const AiPage = lazy(() => import('@/features/ai/AiPage'))

const page = (el: ReactNode) => (
  <RouteErrorBoundary>
    <Suspense fallback={<PageLoading />}>{el}</Suspense>
  </RouteErrorBoundary>
)

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<GuestGuard>{page(<Landing />)}</GuestGuard>} />
      <Route path="/login" element={<GuestGuard>{page(<Login />)}</GuestGuard>} />
      <Route path="/register" element={<GuestGuard>{page(<Register />)}</GuestGuard>} />

      <Route
        element={
          <AuthGuard>
            <AppLayout>
              <Outlet />
            </AppLayout>
          </AuthGuard>
        }
      >
        <Route path="/today" element={page(<DayPage />)} />
        <Route path="/day/:date" element={page(<DayPage />)} />
        <Route path="/journal" element={page(<Journal />)} />
        <Route path="/tasks" element={page(<Tasks />)} />
        <Route path="/notes" element={page(<Notes />)} />
        <Route path="/whiteboards" element={page(<Whiteboards />)} />
        <Route path="/ai/:chatId?" element={page(<AiPage />)} />
      </Route>

      <Route path="/chat" element={<Navigate to="/ai" replace />} />
      <Route path="/logs" element={<Navigate to="/journal" replace />} />
      <Route path="/settings" element={<Navigate to="/today?settings=account" replace />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ToastProvider>
          <ThemeProvider>
            <BrowserRouter>
              <AppRoutes />
            </BrowserRouter>
          </ThemeProvider>
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>
  )
}
