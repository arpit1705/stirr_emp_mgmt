import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "@/app/AuthContext";
import { getDataClient } from "@/lib/data";
import { Banner, Button, Card, Field, TextInput } from "@/components/ui";
import { errorMessage } from "@/app/useAsync";

export default function LoginPage() {
  const { me, signIn, loading } = useAuth();
  const navigate = useNavigate();
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [setupToken, setSetupToken] = useState<string | null>(null);

  useEffect(() => {
    getDataClient()
      .getPendingAdminSetup()
      .then(setSetupToken)
      .catch(() => setSetupToken(null));
  }, []);

  useEffect(() => {
    if (!loading && me) navigate(me.role === "admin" ? "/admin" : "/today", { replace: true });
  }, [me, loading, navigate]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(login, password);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-5">
      <div className="mb-6 text-center">
        <h1 className="text-2xl font-bold text-slate-900">Café Attendance</h1>
        <p className="text-sm text-slate-500">Sign in to record attendance or manage your café.</p>
      </div>

      {setupToken && (
        <div className="mb-4">
          <Banner tone="info">
            This café has not been set up yet.{" "}
            <Link className="font-semibold underline" to={`/setup/${setupToken}`}>
              Complete café setup
            </Link>
            .
          </Banner>
        </div>
      )}

      <Card>
        <form onSubmit={submit} className="space-y-4">
          {error && <Banner tone="error">{error}</Banner>}
          <Field label="Login identifier">
            <TextInput
              value={login}
              onChange={(e) => setLogin(e.target.value)}
              autoComplete="username"
              placeholder="e.g. admin"
              required
            />
          </Field>
          <Field label="Password">
            <TextInput
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </Field>
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? "Signing in..." : "Sign in"}
          </Button>
        </form>
      </Card>

      <div className="mt-6 rounded-lg bg-slate-100 p-3 text-xs text-slate-500">
        <p className="font-semibold text-slate-600">Demo logins</p>
        <p>Admin: admin / admin123</p>
        <p>Employees: aarav, diya, riya / pass123</p>
      </div>
    </div>
  );
}
