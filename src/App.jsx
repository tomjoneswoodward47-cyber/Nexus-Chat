import { lazy, Suspense } from "react";
import { BrowserRouter as Router, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider } from "./lib/AuthContext.jsx";
import { SettingsProvider } from "./lib/SettingsContext.jsx";
import { ThemeProvider } from "./lib/ThemeContext.jsx";
import { CallProvider } from "./lib/CallContext.jsx";
import ProtectedRoute from "./components/ProtectedRoute.jsx";
import AuthGuard from "./components/AuthGuard.jsx";
import AdminGuard from "./components/AdminGuard.jsx";
import AuthLanding from "./pages/AuthLanding.jsx";
import Login from "./pages/Login.jsx";
import Register from "./pages/Register.jsx";
import VerifyEmail from "./pages/VerifyEmail.jsx";
import ForgotPassword from "./pages/ForgotPassword.jsx";
import ResetPassword from "./pages/ResetPassword.jsx";
import PageNotFound from "./lib/PageNotFound.jsx";
import ScrollToTop from "./components/ScrollToTop.jsx";

// Signed-in surfaces are split out of the entry bundle. They are large (the
// settings tree, chat thread, media pickers) and none of them is needed to paint
// the auth screens, so loading them on demand keeps first paint inside budget.
const ChatLayout = lazy(() => import("./layouts/ChatLayout.jsx"));
const Home = lazy(() => import("./pages/Home.jsx"));
const ChatPage = lazy(() => import("./pages/ChatPage.jsx"));
const SettingsPage = lazy(() => import("./pages/SettingsPage.jsx"));
const ContactsPanel = lazy(() => import("./components/chat/ContactsPanel.jsx"));
const ArchivedPanel = lazy(() => import("./components/chat/ArchivedPanel.jsx"));
const FeedsPage = lazy(() => import("./pages/FeedsPage.jsx"));
const LegalPage = lazy(() => import("./pages/LegalPage.jsx"));
const DeleteAccountPage = lazy(() => import("./pages/DeleteAccountPage.jsx"));
const DownloadPage = lazy(() => import("./pages/DownloadPage.jsx"));
const AdminLogin = lazy(() => import("./pages/AdminLogin.jsx"));
const AdminLayout = lazy(() => import("./layouts/AdminLayout.jsx"));
const AdminDashboard = lazy(() => import("./pages/AdminDashboard.jsx"));
const AdminSchemas = lazy(() => import("./pages/AdminSchemas.jsx"));
const AdminDeployment = lazy(() => import("./pages/AdminDeployment.jsx"));
const AdminMaintenance = lazy(() => import("./pages/AdminMaintenance.jsx"));
const AdminUsers = lazy(() => import("./pages/AdminUsers.jsx"));
const AdminUserConversations = lazy(() => import("./pages/AdminUserConversations.jsx"));
const AdminMembersId = lazy(() => import("./pages/AdminMembersId.jsx"));
const AdminFeed = lazy(() => import("./pages/AdminFeed.jsx"));
const AdminVerification = lazy(() => import("./pages/AdminVerification.jsx"));
const AdminDiagnostics = lazy(() => import("./pages/AdminDiagnostics.jsx"));
const WorkflowCliHandoff = lazy(() => import("./pages/WorkflowCliHandoff.jsx"));

// Minimal, dependency-free fallback so a route split never flashes an empty shell.
function RouteFallback() {
  return (
    <div className="chat-shell flex items-center justify-center bg-background" aria-busy="true">
      <span
        role="status"
        aria-label="Loading"
        className="inline-block h-8 w-8 animate-spin rounded-full border-2 border-primary/25 border-t-primary"
      />
    </div>
  );
}

function App() {
  return (
    <ThemeProvider>
      <SettingsProvider>
        <AuthProvider>
          <CallProvider>
            <Router future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
              <ScrollToTop />
              <Routes>
                <Route path="/" element={<AuthGuard><AuthLanding /></AuthGuard>} />
                <Route path="/login" element={<AuthGuard><Login /></AuthGuard>} />
                <Route path="/register" element={<AuthGuard><Register /></AuthGuard>} />
                <Route path="/verify-email" element={<VerifyEmail />} />
                <Route path="/forgot-password" element={<AuthGuard><ForgotPassword /></AuthGuard>} />
                <Route path="/reset-password" element={<ResetPassword />} />
                {/* Store-review and user-facing legal pages must load without a session. */}
                <Route path="/privacy" element={<Suspense fallback={<RouteFallback />}><LegalPage doc="privacy" /></Suspense>} />
                <Route path="/terms" element={<Suspense fallback={<RouteFallback />}><LegalPage doc="terms" /></Suspense>} />
                <Route path="/delete-account" element={<Suspense fallback={<RouteFallback />}><DeleteAccountPage /></Suspense>} />
                <Route path="/download" element={<Suspense fallback={<RouteFallback />}><DownloadPage /></Suspense>} />
                <Route
                  path="/workflow-cli-handoff"
                  element={
                    <ProtectedRoute>
                      <Suspense fallback={<RouteFallback />}>
                        <WorkflowCliHandoff />
                      </Suspense>
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/app"
                  element={
                    <ProtectedRoute>
                      <Suspense fallback={<RouteFallback />}>
                        <ChatLayout />
                      </Suspense>
                    </ProtectedRoute>
                  }
                >
                  <Route index element={<Home />} />
                  <Route path="chat/:chatId" element={<ChatPage />} />
                  <Route path="settings" element={<SettingsPage />} />
                  <Route path="settings/:section" element={<SettingsPage />} />
                  <Route path="contacts" element={<ContactsPanel />} />
                  <Route path="archive" element={<ArchivedPanel />} />
                  <Route path="feeds" element={<FeedsPage />} />
                  <Route path="privacy" element={<LegalPage doc="privacy" />} />
                  <Route path="terms" element={<LegalPage doc="terms" />} />
                </Route>
                <Route
                  path="/admin/login"
                  element={<Suspense fallback={<RouteFallback />}><AdminLogin /></Suspense>}
                />
                {/* The admin workspace is one nested tree behind a single guard and
                    its own layout. Every page below is reachable only through this
                    subtree; no /app route or navigation component is involved. */}
                <Route
                  path="/admin"
                  element={
                    <AdminGuard>
                      <Suspense fallback={<RouteFallback />}>
                        <AdminLayout />
                      </Suspense>
                    </AdminGuard>
                  }
                >
                  <Route index element={<Navigate to="/admin/dashboard" replace />} />
                  <Route path="dashboard" element={<AdminDashboard />} />
                  <Route path="schemas" element={<AdminSchemas />} />
                  <Route path="deployment" element={<AdminDeployment />} />
                  <Route path="maintenance" element={<AdminMaintenance />} />
                  <Route path="users" element={<AdminUsers />} />
                  <Route path="users/:userId/conversations" element={<AdminUserConversations />} />
                  <Route path="members" element={<AdminMembersId />} />
                  <Route path="feed" element={<AdminFeed />} />
                  <Route path="verification" element={<AdminVerification />} />
                  <Route path="diagnostics" element={<AdminDiagnostics />} />
                </Route>
                <Route path="/default-path" element={<Navigate to="/" replace />} />
                <Route path="*" element={<PageNotFound />} />
              </Routes>
            </Router>
          </CallProvider>
        </AuthProvider>
      </SettingsProvider>
    </ThemeProvider>
  );
}

export default App;
