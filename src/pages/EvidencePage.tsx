import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { getDataClient } from "@/lib/data";
import { Banner, Card } from "@/components/ui";
import { errorMessage } from "@/app/useAsync";
import { formatLocalTime, toLocalIso } from "@/lib/domain/time";
import type { EvidenceDetail } from "@/lib/data/dto";

// Evidence is only reachable through an expiring, single-use access link that
// an admin generates (and only while signed in as an admin). The photo is
// served from private storage via a short-lived signed URL. The photo, coordinates and capture time are shown
// together here, and never exposed elsewhere (CSVs, analytics, logs).
export default function EvidencePage() {
  const { token = "" } = useParams();
  const [detail, setDetail] = useState<EvidenceDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getDataClient()
      .getEvidenceByAccessToken(token)
      .then(setDetail)
      .catch((e) => setError(errorMessage(e)));
  }, [token]);

  return (
    <div className="mx-auto max-w-md p-4 pt-[max(1rem,env(safe-area-inset-top))] sm:p-5">
      <h1 className="mb-4 text-2xl font-bold tracking-tight text-stone-900">Attendance evidence</h1>
      {error && <Banner tone="error">{error}</Banner>}
      {detail && (
        <Card>
          <img src={detail.evidence.url} alt="Punch selfie" className="w-full rounded-xl ring-1 ring-stone-900/10" />
          <dl className="mt-4 divide-y divide-stone-100 text-sm text-stone-700">
            <div className="flex justify-between gap-4 py-2">
              <dt className="shrink-0 font-medium text-stone-500">Captured</dt>
              <dd className="text-right">
                {formatLocalTime(detail.serverTime, detail.timeZone)} ({detail.timeZone})
              </dd>
            </div>
            <div className="flex justify-between gap-4 py-2">
              <dt className="shrink-0 font-medium text-stone-500">Location</dt>
              <dd className="text-right">
                <LocationDetail detail={detail} />
              </dd>
            </div>
          </dl>
          <p className="mt-3 break-words text-xs text-stone-500">
            {toLocalIso(detail.serverTime, detail.timeZone)}. This single-use link has now expired.
          </p>
        </Card>
      )}
    </div>
  );
}

function LocationDetail({ detail }: { detail: EvidenceDetail }) {
  const { location } = detail;
  if (location.recordingOff) return <span className="text-stone-400">Location off</span>;
  if (!location.available || location.latitude == null || location.longitude == null)
    return <span className="text-amber-600">Location unavailable</span>;

  const coords = `${location.latitude.toFixed(6)}, ${location.longitude.toFixed(6)}`;
  const mapUrl = `https://www.google.com/maps?q=${location.latitude},${location.longitude}`;
  return (
    <span>
      <a href={mapUrl} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">
        {coords}
      </a>
      {location.accuracy != null && <span className="block text-xs text-stone-500">±{Math.round(location.accuracy)} m</span>}
    </span>
  );
}
