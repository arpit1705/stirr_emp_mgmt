import { useState } from "react";
import { useClient } from "@/app/AuthContext";
import { useAsync, errorMessage, fieldErrorsOf } from "@/app/useAsync";
import { Actions, Banner, Button, Card, Field, Spinner, TextInput, pillClass } from "@/components/ui";
import { WeekEditor } from "@/components/WeekEditor";
import { defaultWeek } from "@/lib/domain/schedule";
import { todayLocalDate } from "@/lib/domain/time";
import type { Employee, WeekdayPlan } from "@/lib/data/types";

export default function AdminEmployees() {
  const { client, ctx } = useClient();
  const employees = useAsync(() => client.listEmployees(ctx), []);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (employees.loading) return <Spinner />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-stone-900">Employees</h1>
        <Button onClick={() => { setCreating(true); setEditing(null); }}>Add employee</Button>
      </div>

      {employees.error && <Banner tone="error">{employees.error}</Banner>}
      {notice && <Banner tone="success">{notice}</Banner>}

      {(creating || editing) && (
        <EmployeeForm
          employee={editing}
          onClose={() => { setCreating(false); setEditing(null); }}
          onSaved={(message) => {
            setNotice(message ?? null);
            setCreating(false);
            setEditing(null);
            employees.reload();
          }}
        />
      )}

      {/* Phones: one card per employee. */}
      <ul className="space-y-2 sm:hidden">
        {employees.data?.map((e) => (
          <li key={e.id}>
            <button
              className="flex w-full items-center justify-between gap-3 rounded-2xl border border-stone-200/80 bg-white p-3.5 text-left shadow-card transition hover:border-brand-200 active:bg-brand-50/50"
              onClick={() => { setEditing(e); setCreating(false); window.scrollTo({ top: 0, behavior: "smooth" }); }}
            >
              <div className="min-w-0">
                <p className="truncate font-semibold text-stone-900">{e.displayName}</p>
                <p className="truncate text-xs text-stone-500">
                  {e.employeeCode} · {e.login}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <StateBadge state={e.invitationState} />
                <span className="text-lg text-brand-400" aria-hidden>›</span>
              </div>
            </button>
          </li>
        ))}
      </ul>

      {/* Larger screens: table. */}
      <Card className="hidden sm:block">
        <div className="overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="border-b border-stone-200 text-left text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                <th className="px-2 py-2">Name</th>
                <th className="px-2 py-2">Code</th>
                <th className="px-2 py-2">Login</th>
                <th className="px-2 py-2">State</th>
                <th className="px-2 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {employees.data?.map((e) => (
                <tr key={e.id} className="border-t border-stone-100 transition-colors hover:bg-brand-50/40">
                  <td className="px-2 py-2.5 font-semibold text-stone-900">{e.displayName}</td>
                  <td className="px-2 py-2 text-stone-600">{e.employeeCode}</td>
                  <td className="px-2 py-2 text-stone-600">{e.login}</td>
                  <td className="px-2 py-2">
                    <StateBadge state={e.invitationState} />
                  </td>
                  <td className="px-2 py-2 text-right">
                    <button className="text-sm font-semibold text-brand-700 hover:text-brand-800 hover:underline" onClick={() => { setEditing(e); setCreating(false); }}>
                      Manage
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function StateBadge({ state }: { state: Employee["invitationState"] }) {
  const map = {
    pending: "bg-amber-50 text-amber-800 ring-amber-600/25",
    active: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
    deactivated: "bg-stone-100 text-stone-500 ring-stone-500/15",
  } as const;
  const label = { pending: "Pending activation", active: "Active", deactivated: "Deactivated" }[state];
  return <span className={`${pillClass} ${map[state]}`}>{label}</span>;
}

function EmployeeForm({
  employee,
  onClose,
  onSaved,
}: {
  employee: Employee | null;
  onClose: () => void;
  onSaved: (message?: string) => void;
}) {
  const { client, ctx } = useClient();
  const isNew = !employee;
  const [displayName, setDisplayName] = useState(employee?.displayName ?? "");
  const [employeeCode, setEmployeeCode] = useState(employee?.employeeCode ?? "");
  const [login, setLogin] = useState(employee?.login ?? "");
  const [password, setPassword] = useState("");
  const [joiningDate, setJoiningDate] = useState(employee?.joiningDate ?? todayLocalDate("UTC"));
  const [week, setWeek] = useState<WeekdayPlan[]>(defaultWeek());
  const [error, setError] = useState<string | null>(null);
  const [fe, setFe] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  // Deactivate state
  const [confirmName, setConfirmName] = useState("");
  const [lastDay, setLastDay] = useState(todayLocalDate("UTC"));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFe({});
    try {
      if (isNew) {
        await client.createEmployee(ctx, { displayName, employeeCode, login, password, joiningDate, weekdays: week });
        onSaved(`${displayName} created. They can sign in with user id "${login}".`);
      } else {
        await client.updateEmployee(ctx, employee!.id, {
          displayName,
          employeeCode,
          login,
          password: password || undefined,
        });
        onSaved(password ? `${displayName} updated and password reset.` : `${displayName} updated.`);
      }
    } catch (err) {
      setError(errorMessage(err));
      setFe(fieldErrorsOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function deactivate() {
    setBusy(true);
    setError(null);
    setFe({});
    try {
      await client.deactivateEmployee(ctx, employee!.id, { confirmName, lastWorkingDate: lastDay });
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
      setFe(fieldErrorsOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function reactivate() {
    setBusy(true);
    setError(null);
    try {
      await client.reactivateEmployee(ctx, employee!.id);
      onSaved(`${employee!.displayName} reactivated. Their previous user id and password still apply.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="min-w-0 truncate text-lg font-bold tracking-tight text-stone-900">{isNew ? "Add employee" : `Manage ${employee!.displayName}`}</h2>
        <button className="shrink-0 rounded-xl px-3 text-sm font-semibold text-stone-500 transition hover:bg-stone-100 hover:text-stone-800" onClick={onClose}>Close</button>
      </div>
      <form onSubmit={save} className="space-y-3">
        {error && <Banner tone="error">{error}</Banner>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Display name" error={fe.displayName}>
            <TextInput value={displayName} onChange={(e) => setDisplayName(e.target.value)} required />
          </Field>
          <Field label="Staff code" error={fe.employeeCode}>
            <TextInput value={employeeCode} onChange={(e) => setEmployeeCode(e.target.value)} required />
          </Field>
          <Field label="User id (login)" error={fe.login}>
            <TextInput value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="off" required />
          </Field>
          <Field label="Joining date" error={fe.joiningDate}>
            <TextInput type="date" value={joiningDate} onChange={(e) => setJoiningDate(e.target.value)} disabled={!isNew} />
          </Field>
          <Field
            label={isNew ? "Password" : "Reset password"}
            error={fe.password}
            hint={isNew ? "At least 6 characters. Share it with the employee." : "Leave blank to keep the current password."}
          >
            <TextInput
              type="text"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="off"
              placeholder={isNew ? "" : "Unchanged"}
              required={isNew}
            />
          </Field>
        </div>
        {isNew && (
          <div>
            <p className="mb-2 text-sm font-semibold text-stone-700">Weekly schedule</p>
            <WeekEditor week={week} onChange={setWeek} />
          </div>
        )}
        <Actions className="sm:justify-start">
          <Button type="submit" disabled={busy}>{isNew ? "Create employee" : "Save changes"}</Button>
        </Actions>
      </form>

      {!isNew && employee && (
        <div className="mt-6 border-t border-dashed border-stone-200 pt-5">
          {employee.invitationState === "deactivated" ? (
            <div>
              <p className="mb-2 text-sm text-stone-600">This employee is deactivated.</p>
              <Button variant="secondary" className="w-full sm:w-auto" onClick={reactivate} disabled={busy}>Reactivate</Button>
            </div>
          ) : (
            <div className="space-y-3 rounded-xl border border-rose-200/70 bg-rose-50/40 p-3.5">
              <p className="text-sm font-semibold text-rose-700">Deactivate employee</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Type the name to confirm" error={fe.confirmName}>
                  <TextInput value={confirmName} onChange={(e) => setConfirmName(e.target.value)} placeholder={employee.displayName} />
                </Field>
                <Field label="Last working date">
                  <TextInput type="date" value={lastDay} onChange={(e) => setLastDay(e.target.value)} />
                </Field>
              </div>
              <Button variant="danger" className="w-full sm:w-auto" onClick={deactivate} disabled={busy}>Deactivate</Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
