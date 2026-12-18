import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Session as SupabaseSession } from "@supabase/supabase-js";
import { getDataClient, type Ctx } from "@/lib/data";
import type { MeResult } from "@/lib/data/dto";
import type { Session } from "@/lib/data/types";
import { AppError } from "@/lib/data/errors";
import { supabase } from "@/lib/supabase/client";

interface AuthState {
  me: MeResult | null;
  loading: boolean;
  ctx: Ctx | null;
  /** Why the user was signed out (e.g. login disabled), for the login page. */
  authError: string | null;
  signInWithSession: (session: Session) => Promise<void>;
  signIn: (login: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthCtx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const client = getDataClient();
  const [session, setSession] = useState<SupabaseSession | null>(null);
  const [me, setMe] = useState<MeResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  // One profile load per signed-in user, shared by sign-in and session restore.
  const inflight = useRef<{ uid: string; promise: Promise<MeResult> } | null>(null);

  // Track the Supabase Auth session (restored from storage, refreshed, signed out).
  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      if (!data.session) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      // Keep this callback synchronous: awaiting Supabase calls here deadlocks.
      setSession(s);
      if (!s) {
        inflight.current = null;
        setMe(null);
        setLoading(false);
      }
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const loadMe = useCallback(
    (uid: string, token: string): Promise<MeResult> => {
      if (inflight.current?.uid === uid) return inflight.current.promise;
      const promise = client.getMe({ token }).then(
        (result) => {
          setMe(result);
          setLoading(false);
          return result;
        },
        async (err: unknown) => {
          inflight.current = null;
          setMe(null);
          setLoading(false);
          // Unlinked or disabled logins (and dead sessions) are signed out.
          if (err instanceof AppError && err.kind === "unauthorized") {
            setAuthError(err.message);
            await supabase.auth.signOut();
          }
          throw err;
        }
      );
      inflight.current = { uid, promise };
      return promise;
    },
    [client]
  );

  const userId = session?.user.id ?? null;
  const token = session?.access_token ?? null;

  useEffect(() => {
    if (!userId || !token) return;
    loadMe(userId, token).catch(() => undefined);
  }, [userId, token, loadMe]);

  const ctx = useMemo<Ctx | null>(() => (token ? { token } : null), [token]);

  const signInWithSession = useCallback(
    async (s: Session) => {
      setAuthError(null);
      await loadMe(s.userId, s.token);
    },
    [loadMe]
  );

  const signIn = useCallback(
    async (login: string, password: string) => {
      setAuthError(null);
      const s = await client.createSession(login, password);
      await signInWithSession(s);
    },
    [client, signInWithSession]
  );

  const signOut = useCallback(async () => {
    try {
      if (ctx) await client.deleteSession(ctx);
    } catch {
      // Sign out locally even if the network call fails.
      await supabase.auth.signOut({ scope: "local" });
    }
  }, [client, ctx]);

  const refresh = useCallback(async () => {
    if (!userId || !token) return;
    inflight.current = null;
    await loadMe(userId, token).catch(() => undefined);
  }, [loadMe, userId, token]);

  const value: AuthState = {
    me,
    loading,
    ctx,
    authError,
    signInWithSession,
    signIn,
    signOut,
    refresh,
  };

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(AuthCtx);
  if (!v) throw new Error("useAuth must be used within AuthProvider");
  return v;
}

/** Returns the data client and a guaranteed auth context (throws if absent). */
export function useClient(): { client: ReturnType<typeof getDataClient>; ctx: Ctx } {
  const { ctx } = useAuth();
  const client = getDataClient();
  if (!ctx) throw new Error("No active session");
  return { client, ctx };
}
