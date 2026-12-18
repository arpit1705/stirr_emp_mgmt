import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { getDataClient } from "@/lib/data";
import { useAuth } from "@/app/AuthContext";
import { Banner, Button, Card, Field, Select, TextInput } from "@/components/ui";
import { errorMessage, fieldErrorsOf } from "@/app/useAsync";

const TIME_ZONES = [
  "Asia/Kolkata",
  "Asia/Dubai",
  "Asia/Singapore",
  "Europe/London",
  "America/New_York",
  "America/Los_Angeles",
  "UTC",
];

export default function SetupPage() {
  const { token = "" } = useParams();
  const navigate = useNavigate();
  const { signInWithSession } = useAuth();
  const [valid, setValid] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const [cafeName, setCafeName] = useState("");
  const [timeZone, setTimeZone] = useState("Asia/Kolkata");
  const [recordLocation, setRecordLocation] = useState(true);
  const [requireSelfie, setRequireSelfie] = useState(true);
  const [adminDisplayName, setAdminDisplayName] = useState("");
  const [adminLogin, setAdminLogin] = useState("");
  const [password, setPassword] = useState("");

  useEffect(() => {
    getDataClient()
      .getActivation(token)
      .then((info) => {
        setValid(info.purpose === "admin-setup" && !info.used);
        if (info.cafeName) setCafeName(info.cafeName);
      })
      .catch(() => setValid(false));
  }, [token]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      const session = await getDataClient().completeAdminSetup(token, {
        cafeName,
        timeZone,
        recordLocation,
        requireSelfie,
        adminDisplayName,
        adminLogin,
        password,
      });
      await signInWithSession(session);
      navigate("/admin", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setFieldErrors(fieldErrorsOf(err));
    } finally {
      setBusy(false);
    }
  }

  if (valid === null) return <div className="p-6 text-sm text-slate-500">Checking link...</div>;
  if (!valid)
    return (
      <div className="mx-auto max-w-md p-6">
        <Banner tone="error">This setup link is invalid or has already been used.</Banner>
      </div>
    );

  return (
    <div className="mx-auto max-w-md p-5">
      <h1 className="mb-1 text-2xl font-bold text-slate-900">Set up your café</h1>
      <p className="mb-5 text-sm text-slate-500">
        Configure the café and create your admin login before inviting staff.
      </p>
      <Card>
        <form onSubmit={submit} className="space-y-4">
          {error && <Banner tone="error">{error}</Banner>}
          <Field label="Café name" error={fieldErrors.cafeName}>
            <TextInput value={cafeName} onChange={(e) => setCafeName(e.target.value)} required />
          </Field>
          <Field label="Time zone" error={fieldErrors.timeZone}>
            <Select value={timeZone} onChange={(e) => setTimeZone(e.target.value)}>
              {TIME_ZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </Select>
          </Field>
          <label className="flex items-center gap-3 text-sm text-slate-700">
            <input type="checkbox" checked={requireSelfie} onChange={(e) => setRequireSelfie(e.target.checked)} className="h-4 w-4" />
            Require a selfie on each punch
          </label>
          <label className="flex items-center gap-3 text-sm text-slate-700">
            <input type="checkbox" checked={recordLocation} onChange={(e) => setRecordLocation(e.target.checked)} className="h-4 w-4" />
            Record device location with punches (when available)
          </label>
          <hr className="border-slate-200" />
          <Field label="Your name" error={fieldErrors.adminDisplayName}>
            <TextInput value={adminDisplayName} onChange={(e) => setAdminDisplayName(e.target.value)} required />
          </Field>
          <Field label="Admin login" error={fieldErrors.adminLogin}>
            <TextInput value={adminLogin} onChange={(e) => setAdminLogin(e.target.value)} required />
          </Field>
          <Field label="Password" error={fieldErrors.password} hint="At least 6 characters.">
            <TextInput type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? "Setting up..." : "Complete setup"}
          </Button>
        </form>
      </Card>
    </div>
  );
}
