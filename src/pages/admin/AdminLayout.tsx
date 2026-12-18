import { useEffect, useRef } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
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
  const navRef = useRef<HTMLElement | null>(null);
  const { pathname } = useLocation();

  // On narrow screens the tab bar scrolls horizontally; keep the active tab visible.
  useEffect(() => {
    const active = navRef.current?.querySelector<HTMLElement>("a.active");
    active?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [pathname]);

  return (
    <div className="min-h-dvh bg-slate-100">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2 sm:py-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-slate-900">{me?.cafe.name}</p>
            <p className="truncate text-xs text-slate-500">Admin · {me?.account.displayName}</p>
          </div>
          <button
            onClick={() => void signOut()}
            className="shrink-0 rounded-lg px-2 text-sm font-semibold text-slate-600 hover:text-slate-900"
          >
            Sign out
          </button>
        </div>
        <nav ref={navRef} className="no-scrollbar mx-auto max-w-6xl overflow-x-auto px-2">
          <ul className="flex gap-1 whitespace-nowrap">
            {links.map((l) => (
              <li key={l.to}>
                <NavLink
                  to={l.to}
                  end={l.end}
                  className={({ isActive }) =>
                    `inline-block border-b-2 px-3 py-3 text-sm font-medium sm:py-2 ${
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
      <main className="mx-auto max-w-6xl px-3 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-4">
        <Outlet />
      </main>
    </div>
  );
}
