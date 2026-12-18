import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { getDataClient } from "@/lib/data";
import { useAuth } from "@/app/AuthContext";
import { Banner, Button, Card, Field, TextInput } from "@/components/ui";
import { errorMessage, fieldErrorsOf } from "@/app/useAsync";
import type { ActivationInfo } from "@/lib/data/dto";

export default function ActivatePage() {
  const { token = "" } = useParams();
  const navigate = useNavigate();
  const { signInWithSession } = useAuth();
  const [info, setInfo] = useState<ActivationInfo | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getDataClient()
      .getActivation(token)
      .then((i) => {
        if (i.purpose !== "employee-activation" || i.used) setInvalid(true);
        else setInfo(i);
      })
      .catch(() => setInvalid(true));
  }, [token]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    if (password !== confirm) {
      setFieldErrors({ confirm: "Passwords do not match." });
      return;
    }
    setBusy(true);
    try {
      const session = await getDataClient().activateEmployee(token, password);
      await signInWithSession(session);
      navigate("/today", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setFieldErrors(fieldErrorsOf(err));
    } finally {
      setBusy(false);
    }
  }

  if (invalid)
    return (
      <div className="mx-auto max-w-md p-6">
        <Banner tone="error">This activation link is invalid or has already been used.</Banner>
      </div>
    );
  if (!info) return <div className="p-6 text-sm text-slate-500">Checking link...</div>;

  return (
    <div className="mx-auto max-w-md p-5">
      <h1 className="mb-1 text-2xl font-bold text-slate-900">Activate your account</h1>
      <p className="mb-5 text-sm text-slate-500">
        Welcome, {info.displayName}. Choose a password to finish setting up your login
        {info.login ? ` (${info.login})` : ""}.
      </p>
      <Card>
        <form onSubmit={submit} className="space-y-4">
          {error && <Banner tone="error">{error}</Banner>}
          <Field label="Password" error={fieldErrors.password} hint="At least 6 characters.">
            <TextInput type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          <Field label="Confirm password" error={fieldErrors.confirm}>
            <TextInput type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </Field>
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? "Activating..." : "Activate and sign in"}
          </Button>
        </form>
      </Card>
    </div>
  );
}
