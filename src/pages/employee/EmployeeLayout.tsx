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
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-10 bg-linear-to-r from-stone-950 via-stone-900 to-brand-950 pt-[env(safe-area-inset-top)] text-white shadow-lg shadow-stone-950/15">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-base font-bold tracking-tight text-white">{me?.employee?.displayName}</p>
            <p className="truncate text-xs text-brand-200/80">{me?.cafe.name}</p>
          </div>
          <button onClick={() => void signOut()} className="shrink-0 rounded-xl px-3 text-sm font-semibold text-stone-300 transition hover:bg-white/10 hover:text-white">
            Sign out
          </button>
        </div>
      </header>

      <main className="flex-1 p-4 pb-[calc(5rem+env(safe-area-inset-bottom))]">
        <Outlet />
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-10 border-t border-stone-200/70 bg-white/85 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_20px_-8px_rgb(41_37_36/0.12)] backdrop-blur-lg">
        <ul className="mx-auto flex max-w-md">
          {tabs.map((t) => (
            <li key={t.to} className="flex-1">
              <NavLink
                to={t.to}
                className={({ isActive }) =>
                  `group flex h-16 flex-col items-center justify-center gap-0.5 text-xs font-semibold transition-colors ${
                    isActive ? "active text-brand-700" : "text-stone-400 hover:text-stone-600"
                  }`
                }
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-8 w-14 rounded-full px-4 py-1 transition-colors group-[.active]:bg-brand-100" aria-hidden>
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
