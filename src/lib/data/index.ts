// Exports the active DataClient: the Supabase-backed implementation. All reads
// and writes go to Supabase (Postgres + Auth + Storage).

import type { DataClient } from "./DataClient";
import { SupabaseDataClient } from "./supabase/SupabaseDataClient";

let client: DataClient | null = null;

export function getDataClient(): DataClient {
  if (!client) client = new SupabaseDataClient();
  return client;
}

export type { DataClient, Ctx } from "./DataClient";
