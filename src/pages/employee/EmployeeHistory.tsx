import { useClient } from "@/app/AuthContext";
import { useAsync } from "@/app/useAsync";
import { Banner, Card, Spinner, StatusBadge } from "@/components/ui";

export default function EmployeeHistory() {
  const { client, ctx } = useClient();
  const history = useAsync(() => client.getMyHistory(ctx), []);

  if (history.loading) return <Spinner />;
  if (history.error) return <Banner tone="error">{history.error}</Banner>;

  return (
    <div className="mx-auto max-w-md space-y-3">
      <h1 className="text-2xl font-bold tracking-tight text-stone-900">History</h1>
      {history.data!.length === 0 && <p className="text-sm text-stone-500">No records yet.</p>}
      {history.data!.map((d) => (
        <Card key={d.date}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold tabular-nums text-stone-900">{d.date}</p>
              <p className="text-sm tabular-nums text-stone-500">
                {d.punchIn ?? "-"} → {d.punchOut ?? "-"}
                {d.workedMinutes ? ` · ${Math.floor(d.workedMinutes / 60)}h ${String(d.workedMinutes % 60).padStart(2, "0")}m` : ""}
              </p>
              {d.flags.length > 0 && <p className="mt-0.5 text-xs font-medium text-amber-700">{d.flags.join(", ")}</p>}
            </div>
            <StatusBadge status={d.status} />
          </div>
        </Card>
      ))}
    </div>
  );
}
