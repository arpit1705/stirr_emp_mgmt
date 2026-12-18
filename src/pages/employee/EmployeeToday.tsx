import { useState } from "react";
import { useClient } from "@/app/AuthContext";
import { useAsync, errorMessage } from "@/app/useAsync";
import { Banner, Button, Card, Spinner, StatusBadge } from "@/components/ui";
import { PunchFlow } from "@/components/PunchFlow";
import { formatLocalTime } from "@/lib/domain/time";
import type { PunchDirection, PunchReceipt } from "@/lib/data/dto";

export default function EmployeeToday() {
  const { client, ctx } = useClient();
  const today = useAsync(() => client.getToday(ctx), []);
  const [punch, setPunch] = useState<PunchDirection | null>(null);
  const [receipt, setReceipt] = useState<PunchReceipt | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (today.loading) return <Spinner />;
  if (today.error) return <Banner tone="error">{today.error}</Banner>;
  if (!today.data) return null;

  const t = today.data;
  const s = t.shift;
  const tz = t.timeZone;

  async function doLeave(mark: boolean) {
    if (!s.shiftId) return;
    setBusy(true);
    setError(null);
    try {
      if (mark) await client.markLeave(ctx, s.shiftId);
      else await client.undoLeave(ctx, s.shiftId);
      today.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-md space-y-4">
      <div>
        <p className="text-sm text-slate-500">{t.cafeName}</p>
        <h1 className="text-2xl font-bold text-slate-900">{t.localDate}</h1>
        <p className="text-sm text-slate-500">Hi, {t.displayName}</p>
      </div>

      {error && <Banner tone="error">{error}</Banner>}
      {receipt && <Banner tone="success">{receipt.receipt}. Status: {receipt.newStatus}.</Banner>}

      <Card>
        {s.message ? (
          <p className="text-sm text-slate-600">{s.message}</p>
        ) : (
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs uppercase text-slate-400">Status</p>
                <StatusBadge status={s.status} />
              </div>
              {s.scheduledStart && (
                <div className="text-right">
                  <p className="text-xs uppercase text-slate-400">Scheduled</p>
                  <p className="text-sm font-medium text-slate-700">
                    {formatLocalTime(s.scheduledStart, tz)}
                    {s.scheduledEnd ? `-${formatLocalTime(s.scheduledEnd, tz)}` : ""}
                    {s.overnight ? " +1" : ""}
                  </p>
                </div>
              )}
            </div>

            {s.lastPunch && (
              <p className="text-sm text-slate-600">
                Last punch: {s.lastPunch.direction === "in" ? "In" : "Out"} at {formatLocalTime(s.lastPunch.at, tz)}
                {s.lastPunch.verification === "location-off" && " · Location off"}
                {s.lastPunch.verification === "location-unavailable" && " · Location unavailable"}
              </p>
            )}
            {s.openPunchIn && s.elapsedMinutes != null && (
              <p className="text-sm text-slate-600">Elapsed: {Math.floor(s.elapsedMinutes / 60)}h {String(s.elapsedMinutes % 60).padStart(2, "0")}m</p>
            )}

            <div className="space-y-2 pt-2">
              {s.nextAction === "punch-in" && (
                <Button className="w-full" onClick={() => setPunch("in")}>Punch in</Button>
              )}
              {s.nextAction === "punch-out" && (
                <Button className="w-full" onClick={() => setPunch("out")}>Punch out</Button>
              )}
              {s.canMarkLeave && (
                <Button variant="secondary" className="w-full" onClick={() => doLeave(true)} disabled={busy}>Mark leave</Button>
              )}
              {s.onLeave && s.nextAction === "undo-leave" && (
                <Button variant="secondary" className="w-full" onClick={() => doLeave(false)} disabled={busy}>Undo leave</Button>
              )}
              {s.onLeave && (
                <Banner tone="info">You are on leave for this shift.</Banner>
              )}
            </div>
          </div>
        )}
      </Card>

      {punch && s.shiftId && (
        <PunchFlow
          shiftId={s.shiftId}
          direction={punch}
          requireSelfie={s.requireSelfie}
          recordLocation={s.recordLocation}
          onCancel={() => setPunch(null)}
          onDone={(r) => {
            setPunch(null);
            setReceipt(r);
            today.reload();
          }}
        />
      )}
    </div>
  );
}
