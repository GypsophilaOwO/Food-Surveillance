import { lazy } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from '@/components/layout/AppShell'
import { ToastViewport } from '@/components/ui/toast-viewport'
import { AuthProvider } from '@/context/AuthProvider'
import { useAuth } from '@/context/AuthContext'
import { ThemeProvider } from '@/context/ThemeProvider'
import { PasswordCenter } from '@/pages/auth/PasswordCenter'
import { AuthKitchenPortal } from '@/pages/auth/AuthKitchenPortal'

const OverviewPage = lazy(() => import('@/pages/dashboard/OverviewPage').then(m => ({ default: m.OverviewPage })))
const DiscoverPage = lazy(() => import('@/pages/discover/DiscoverPage'))
const MerchantHome = lazy(() => import('@/pages/dashboard/MerchantHome'))
const StallInspectionPage = lazy(() => import('@/pages/inspection/StallInspectionPage').then(m => ({ default: m.StallInspectionPage })))
const OperationsManagementPage = lazy(() => import('@/pages/management/OperationsManagementPage').then(m => ({ default: m.OperationsManagementPage })))
const CrossHazardPlaygroundPage = lazy(() => import('@/pages/surveillance/CrossHazardPlaygroundPage').then(m => ({ default: m.CrossHazardPlaygroundPage })))
const DishTraceabilityPage = lazy(() => import('@/pages/surveillance/DishTraceabilityPage').then(m => ({ default: m.DishTraceabilityPage })))
const PersonalWarningPage = lazy(() => import('@/pages/warning/PersonalWarningPage').then(m => ({ default: m.PersonalWarningPage })))
const TracePage = lazy(() => import('@/pages/trace/TracePage').then(m => ({ default: m.TracePage })))
const IncidentsPage = lazy(() => import('@/pages/incidents/IncidentsPage'))

function RoleHome() {
  const { user } = useAuth()
  if (user?.role === 'ADMIN') return <OverviewPage board />
  if (user?.role === 'STALL_STAFF') return <MerchantHome stallId={user.stallId} />
  return <DiscoverPage />
}

function ProtectedShell() {
  const { isAuthenticated, loading } = useAuth()

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">
        正在校验登录会话...
      </div>
    )
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />
  }

  return <AppShell />
}

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter basename={import.meta.env.BASE_URL}>
          <PasswordCenter>
            <Routes>
              <Route path="/login" element={<AuthKitchenPortal />} />
              <Route path="/register" element={<AuthKitchenPortal />} />

              <Route element={<ProtectedShell />}>
                <Route path="/" element={<RoleHome />} />
                <Route path="/overview" element={<OverviewPage />} />
                <Route path="/personal-warning" element={<PersonalWarningPage />} />
                <Route path="/dishes" element={<DishTraceabilityPage />} />
                <Route path="/trace" element={<TracePage />} />
                <Route path="/incidents" element={<IncidentsPage />} />
                <Route path="/cross-hazard" element={<CrossHazardPlaygroundPage />} />
                <Route path="/inspections" element={<StallInspectionPage />} />
                <Route path="/model-lab" element={<Navigate to="/" replace />} />
                <Route path="/management" element={<OperationsManagementPage />} />
              </Route>

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </PasswordCenter>
        </BrowserRouter>
        <ToastViewport />
      </AuthProvider>
    </ThemeProvider>
  )
}

export default App
