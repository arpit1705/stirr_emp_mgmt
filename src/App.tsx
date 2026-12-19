import { Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./app/AuthContext";
import { Spinner } from "./components/ui";
import LoginPage from "./pages/LoginPage";
import EvidencePage from "./pages/EvidencePage";
import AdminLayout from "./pages/admin/AdminLayout";
import AdminToday from "./pages/admin/AdminToday";
import AdminEmployees from "./pages/admin/AdminEmployees";
import AdminRoster from "./pages/admin/AdminRoster";
import AdminAttendance from "./pages/admin/AdminAttendance";
import AdminReports from "./pages/admin/AdminReports";
import AdminSettings from "./pages/admin/AdminSettings";
import EmployeeLayout from "./pages/employee/EmployeeLayout";
import EmployeeToday from "./pages/employee/EmployeeToday";
import EmployeeRoster from "./pages/employee/EmployeeRoster";
import EmployeeHistory from "./pages/employee/EmployeeHistory";
import { supabaseConfigured } from "./lib/supabase/client";

function ConfigMissing() {
  return (
    <div className="mx-auto max-w-md p-4 text-sm text-stone-700 sm:p-6">
      <h1 className="mb-2 text-lg font-bold text-stone-900">Supabase is not configured</h1>
      <p>
        Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> (in <code>.env.local</code> for
        local development, or in your hosting provider's environment variables) and rebuild. See
        SUPABASE_SETUP.md.
      </p>
    </div>
  );
}

function RequireRole({ role, children }: { role: "admin" | "employee"; children: React.ReactNode }) {
  const { me, loading } = useAuth();
  if (loading) return <Spinner />;
  if (!me) return <Navigate to="/login" replace />;
  if (me.role !== role) return <Navigate to={me.role === "admin" ? "/admin" : "/"} replace />;
  return <>{children}</>;
}

function Root() {
  const { me, loading } = useAuth();
  if (loading) return <Spinner />;
  if (!me) return <Navigate to="/login" replace />;
  return <Navigate to={me.role === "admin" ? "/admin" : "/today"} replace />;
}

export default function App() {
  if (!supabaseConfigured) return <ConfigMissing />;
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<Root />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/evidence/:token" element={<EvidencePage />} />

        <Route
          path="/admin"
          element={
            <RequireRole role="admin">
              <AdminLayout />
            </RequireRole>
          }
        >
          <Route index element={<AdminToday />} />
          <Route path="employees" element={<AdminEmployees />} />
          <Route path="roster" element={<AdminRoster />} />
          <Route path="attendance" element={<AdminAttendance />} />
          <Route path="reports" element={<AdminReports />} />
          <Route path="settings" element={<AdminSettings />} />
        </Route>

        <Route
          element={
            <RequireRole role="employee">
              <EmployeeLayout />
            </RequireRole>
          }
        >
          <Route path="/today" element={<EmployeeToday />} />
          <Route path="/roster" element={<EmployeeRoster />} />
          <Route path="/history" element={<EmployeeHistory />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  );
}
