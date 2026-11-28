import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from '@/components/layout/AppShell'
import { ToastViewport } from '@/components/ui/toast-viewport'
import { AuthProvider, useAuth } from '@/context/AuthContext'
import { ThemeProvider } from '@/context/ThemeContext'
import { LoginPage } from '@/pages/auth/LoginPage'
import { RegisterPage } from '@/pages/auth/RegisterPage'
import { OverviewPage } from '@/pages/dashboard/OverviewPage'
import { StallInspectionPage } from '@/pages/inspection/StallInspectionPage'
import { OperationsManagementPage } from '@/pages/management/OperationsManagementPage'
import { ModelLabPage } from '@/pages/modellab/ModelLabPage'
import { CrossHazardPlaygroundPage } from '@/pages/surveillance/CrossHazardPlaygroundPage'
import { DishTraceabilityPage } from '@/pages/surveillance/DishTraceabilityPage'
import { PersonalWarningPage } from '@/pages/warning/PersonalWarningPage'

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
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />

            <Route element={<ProtectedShell />}>
              <Route path="/" element={<OverviewPage />} />
              <Route path="/personal-warning" element={<PersonalWarningPage />} />
              <Route path="/dishes" element={<DishTraceabilityPage />} />
              <Route path="/cross-hazard" element={<CrossHazardPlaygroundPage />} />
              <Route path="/inspections" element={<StallInspectionPage />} />
              <Route path="/model-lab" element={<ModelLabPage />} />
              <Route path="/management" element={<OperationsManagementPage />} />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
        <ToastViewport />
      </AuthProvider>
    </ThemeProvider>
  )
}

export default App
