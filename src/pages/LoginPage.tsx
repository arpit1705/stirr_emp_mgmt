import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/app/AuthContext";
import { Banner, Button, Card, Field, TextInput } from "@/components/ui";
import { errorMessage } from "@/app/useAsync";

export default function LoginPage() {
  const { me, signIn, loading, authError } = useAuth();
  const navigate = useNavigate();
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] sm:p-5">
      <div className="mb-7 text-center">
        <h1 className="bg-linear-to-br from-stone-900 via-brand-900 to-brand-600 bg-clip-text text-3xl font-extrabold tracking-tight text-transparent">
          Café Attendance
        </h1>
        <p className="mt-1.5 text-sm text-stone-500">Sign in to record attendance or manage your café.</p>
      </div>

      <Card className="shadow-lift! sm:p-6">
        <form onSubmit={submit} className="space-y-4">
          {(error ?? authError) && <Banner tone="error">{error ?? authError}</Banner>}
          <Field label="Login identifier">
            <TextInput
              value={login}
              onChange={(e) => setLogin(e.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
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
    </div>
  );
}
