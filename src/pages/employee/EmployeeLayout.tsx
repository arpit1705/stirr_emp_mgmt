import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "@/app/AuthContext";

const tabs = [
  { to: "/today", label: "Today" },
  { to: "/roster", label: "My roster" },
  { to: "/history", label: "History" },
];

export default function EmployeeLayout() {
  const { me, signOut } = useAuth();
  return (
    <div className="flex min-h-screen flex-col bg-slate-100">
      <header className="border-b border-slate-200 bg-white">
        <div className="flex items-center justify-between px-4 py-3">
          <div>
            <p className="text-sm font-bold text-slate-900">{me?.employee?.displayName}</p>
            <p className="text-xs text-slate-500">{me?.cafe.name}</p>
          </div>
          <button onClick={() => void signOut()} className="text-sm font-semibold text-slate-600">Sign out</button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto p-4 pb-24">
        <Outlet />
      </main>

      <nav className="fixed inset-x-0 bottom-0 border-t border-slate-200 bg-white">
        <ul className="mx-auto flex max-w-md">
          {tabs.map((t) => (
            <li key={t.to} className="flex-1">
              <NavLink
                to={t.to}
                className={({ isActive }) =>
                  `flex h-16 flex-col items-center justify-center text-xs font-medium ${
                    isActive ? "text-slate-900" : "text-slate-400"
                  }`
                }
              >
                {t.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
