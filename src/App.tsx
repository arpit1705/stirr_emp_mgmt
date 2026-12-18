import { Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./app/AuthContext";
import { Spinner } from "./components/ui";
import LoginPage from "./pages/LoginPage";
import SetupPage from "./pages/SetupPage";
import ActivatePage from "./pages/ActivatePage";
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
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<Root />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/setup/:token" element={<SetupPage />} />
        <Route path="/activate/:token" element={<ActivatePage />} />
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
