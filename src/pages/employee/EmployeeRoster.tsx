import { useState } from "react";
import { useClient } from "@/app/AuthContext";
import { useAsync, errorMessage } from "@/app/useAsync";
import { Banner, Button, Card, Spinner, StatusBadge } from "@/components/ui";
import { WEEKDAY_LABELS } from "@/lib/domain/schedule";

export default function EmployeeRoster() {
  const { client, ctx } = useClient();
  const roster = useAsync(() => client.getMyRoster(ctx), []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function markLeave(shiftId: string) {
    setBusy(shiftId);
    setError(null);
    try {
      await client.markLeave(ctx, shiftId);
      roster.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  if (roster.loading) return <Spinner />;
  if (roster.error) return <Banner tone="error">{roster.error}</Banner>;

  return (
    <div className="mx-auto max-w-md space-y-3">
      <h1 className="text-2xl font-bold tracking-tight text-stone-900">My roster</h1>
      <p className="-mt-2 text-sm font-medium text-stone-500">Next 7 days</p>
      {error && <Banner tone="error">{error}</Banner>}
      {roster.data!.map((d) => (
        <Card key={d.date}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-stone-900">{WEEKDAY_LABELS[d.weekday]} {d.date.slice(5)}</p>
              <p className="text-sm tabular-nums text-stone-500">
                {d.scheduledStart ? `${d.scheduledStart}-${d.scheduledEnd}` : d.plannedDayType === "weeklyOff" ? "Weekly off" : "Unscheduled"}
              </p>
            </div>
            <StatusBadge status={d.onLeave ? "On leave" : d.status} />
          </div>
          {d.canMarkLeave && d.shiftId && (
            <Button variant="secondary" className="mt-3 w-full" onClick={() => markLeave(d.shiftId!)} disabled={busy === d.shiftId}>
              Mark leave
            </Button>
          )}
        </Card>
      ))}
    </div>
  );
}
