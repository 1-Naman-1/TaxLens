import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { AuthProvider, useAuth } from './context/AuthContext';
import { DashboardPage } from './pages/DashboardPage';
import { HistoryPage } from './pages/HistoryPage';
import { LoginPage } from './pages/LoginPage';
import { ProvisionComparePage } from './pages/ProvisionComparePage';
import { ProvisionDetailPage } from './pages/ProvisionDetailPage';
import { ProvisionsPage } from './pages/ProvisionsPage';
import { ResearchWorkspacePage } from './pages/ResearchWorkspacePage';
import { SettingsPage } from './pages/SettingsPage';
import { SourcesPage } from './pages/SourcesPage';

function AuthLoadingScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#FAFAFA] px-4 text-xs text-[#52525B]">
      <div className="rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-4 py-3 font-mono">
        Verifying TaxLens session...
      </div>
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <AuthLoadingScreen />;
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return <AppShell>{children}</AppShell>;
}

function PublicLoginOnly({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return <AuthLoadingScreen />;
  }

  if (user) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route
            path="/login"
            element={
              <PublicLoginOnly>
                <LoginPage />
              </PublicLoginOnly>
            }
          />
          <Route
            path="/"
            element={
              <RequireAuth>
                <DashboardPage />
              </RequireAuth>
            }
          />
          <Route
            path="/research"
            element={
              <RequireAuth>
                <ResearchWorkspacePage />
              </RequireAuth>
            }
          />
          <Route
            path="/research/:sessionId"
            element={
              <RequireAuth>
                <ResearchWorkspacePage />
              </RequireAuth>
            }
          />
          <Route
            path="/history"
            element={
              <RequireAuth>
                <HistoryPage />
              </RequireAuth>
            }
          />
          <Route
            path="/sources"
            element={
              <RequireAuth>
                <SourcesPage />
              </RequireAuth>
            }
          />
          <Route
            path="/provisions"
            element={
              <RequireAuth>
                <ProvisionsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/provisions/:id"
            element={
              <RequireAuth>
                <ProvisionDetailPage />
              </RequireAuth>
            }
          />
          <Route
            path="/provisions/:id/compare"
            element={
              <RequireAuth>
                <ProvisionComparePage />
              </RequireAuth>
            }
          />
          <Route
            path="/settings"
            element={
              <RequireAuth>
                <SettingsPage />
              </RequireAuth>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
