// The single Supabase client for the app. The URL and publishable (anon) key
// are public by design; all access control lives in Postgres RLS and the
// SECURITY DEFINER functions in supabase/migrations.

import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

/** False when the build is missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY. */
export const supabaseConfigured = Boolean(url && anonKey);

export const supabase = createClient(url || "http://localhost:54321", anonKey || "missing-anon-key", {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    storageKey: "cafe.auth",
  },
});
