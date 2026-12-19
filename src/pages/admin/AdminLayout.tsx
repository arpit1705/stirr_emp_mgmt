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
    <div className="min-h-dvh">
      <header className="sticky top-0 z-10 bg-linear-to-r from-stone-950 via-stone-900 to-brand-950 pt-[env(safe-area-inset-top)] text-white shadow-lg shadow-stone-950/15">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2 sm:py-3">
          <div className="min-w-0">
            <p className="truncate text-base font-bold tracking-tight text-white">{me?.cafe.name}</p>
            <p className="truncate text-xs text-brand-200/80">Admin · {me?.account.displayName}</p>
          </div>
          <button
            onClick={() => void signOut()}
            className="shrink-0 rounded-xl px-3 text-sm font-semibold text-stone-300 transition hover:bg-white/10 hover:text-white"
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
                    `inline-block border-b-[3px] px-3 py-3 text-sm font-semibold transition-colors sm:py-2.5 ${
                      isActive
                        ? "active border-brand-400 text-white"
                        : "border-transparent text-stone-400 hover:text-stone-100"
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
