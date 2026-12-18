import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { getDataClient, type Ctx } from "@/lib/data";
import type { MeResult } from "@/lib/data/dto";
import type { Session } from "@/lib/data/types";
import { AppError } from "@/lib/data/errors";

const TOKEN_KEY = "cafe.session.token";

interface AuthState {
  me: MeResult | null;
  loading: boolean;
  ctx: Ctx | null;
  signInWithSession: (session: Session) => Promise<void>;
  signIn: (login: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthCtx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const client = getDataClient();
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [me, setMe] = useState<MeResult | null>(null);
  const [loading, setLoading] = useState(true);

  const ctx = useMemo<Ctx | null>(() => (token ? { token } : null), [token]);

  const loadMe = useCallback(
    async (t: string | null) => {
      if (!t) {
        setMe(null);
        setLoading(false);
        return;
      }
      try {
        const result = await client.getMe({ token: t });
        setMe(result);
      } catch (err) {
        if (err instanceof AppError && err.kind === "unauthorized") {
          localStorage.removeItem(TOKEN_KEY);
          setToken(null);
        }
        setMe(null);
      } finally {
        setLoading(false);
      }
    },
    [client]
  );

  useEffect(() => {
    void loadMe(token);
  }, [token, loadMe]);

  const signInWithSession = useCallback(
    async (session: Session) => {
      localStorage.setItem(TOKEN_KEY, session.token);
      setLoading(true);
      setToken(session.token);
      await loadMe(session.token);
    },
    [loadMe]
  );

  const signIn = useCallback(
    async (login: string, password: string) => {
      const session = await client.createSession(login, password);
      await signInWithSession(session);
    },
    [client, signInWithSession]
  );

  const signOut = useCallback(async () => {
    if (ctx) {
      try {
        await client.deleteSession(ctx);
      } catch {
        // ignore
      }
    }
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setMe(null);
  }, [client, ctx]);

  const refresh = useCallback(() => loadMe(token), [loadMe, token]);

  const value: AuthState = {
    me,
    loading,
    ctx,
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
