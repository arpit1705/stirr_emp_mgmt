// Exports the active DataClient. Today this is the local IndexedDB store; a
// Supabase-backed client would be swapped in here with no other changes.

import type { DataClient } from "./DataClient";
import { LocalDataClient } from "./local/localStore";

let client: DataClient | null = null;

export function getDataClient(): DataClient {
  if (!client) client = new LocalDataClient();
  return client;
}

export { clearDatabase } from "./local/persistence";
export type { DataClient, Ctx } from "./DataClient";
