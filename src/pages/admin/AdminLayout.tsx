import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "@/app/AuthContext";

const links = [
  { to: "/admin", label: "Today", end: true },
  { to: "/admin/employees", label: "Employees" },
  { to: "/admin/roster", label: "Roster" },
  { to: "/admin/attendance", label: "Attendance" },
  { to: "/admin/reports", label: "Reports" },
  { to: "/admin/settings", label: "Settings" },
];

export default function AdminLayout() {
  const { me, signOut } = useAuth();
  return (
    <div className="min-h-screen bg-slate-100">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <div>
            <p className="text-sm font-bold text-slate-900">{me?.cafe.name}</p>
            <p className="text-xs text-slate-500">Admin · {me?.account.displayName}</p>
          </div>
          <button onClick={() => void signOut()} className="text-sm font-semibold text-slate-600 hover:text-slate-900">
            Sign out
          </button>
        </div>
        <nav className="mx-auto max-w-6xl overflow-x-auto px-2">
          <ul className="flex gap-1 whitespace-nowrap">
            {links.map((l) => (
              <li key={l.to}>
                <NavLink
                  to={l.to}
                  end={l.end}
                  className={({ isActive }) =>
                    `inline-block border-b-2 px-3 py-2 text-sm font-medium ${
                      isActive
                        ? "border-slate-900 text-slate-900"
                        : "border-transparent text-slate-500 hover:text-slate-800"
                    }`
                  }
                >
                  {l.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl p-4">
        <Outlet />
      </main>
    </div>
  );
}
