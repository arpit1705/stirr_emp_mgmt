import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "@/app/AuthContext";

const icon = {
  today: (
    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6l4 2m6-2a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z" />
  ),
  roster: (
    <path
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M8 3v3m8-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z"
    />
  ),
  history: <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h10" />,
};

const tabs = [
  { to: "/today", label: "Today", icon: icon.today },
  { to: "/roster", label: "My roster", icon: icon.roster },
  { to: "/history", label: "History", icon: icon.history },
];

export default function EmployeeLayout() {
  const { me, signOut } = useAuth();
  return (
    <div className="flex min-h-dvh flex-col bg-slate-100">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-slate-900">{me?.employee?.displayName}</p>
            <p className="truncate text-xs text-slate-500">{me?.cafe.name}</p>
          </div>
          <button onClick={() => void signOut()} className="shrink-0 rounded-lg px-2 text-sm font-semibold text-slate-600">
            Sign out
          </button>
        </div>
      </header>

      <main className="flex-1 p-4 pb-[calc(5rem+env(safe-area-inset-bottom))]">
        <Outlet />
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-10 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)]">
        <ul className="mx-auto flex max-w-md">
          {tabs.map((t) => (
            <li key={t.to} className="flex-1">
              <NavLink
                to={t.to}
                className={({ isActive }) =>
                  `flex h-16 flex-col items-center justify-center gap-1 text-xs font-medium ${
                    isActive ? "text-slate-900" : "text-slate-400"
                  }`
                }
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-6 w-6" aria-hidden>
                  {t.icon}
                </svg>
                {t.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
