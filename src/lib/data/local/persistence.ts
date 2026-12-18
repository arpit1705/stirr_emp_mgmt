// IndexedDB-backed persistence for the local mock store. The entire Database
// object is stored under a single key; this keeps "transactions" simple for a
// local mock and maps cleanly onto a real DB later.

import { openDB, type IDBPDatabase } from "idb";
import type { Database } from "../types";

const DB_NAME = "cafe-attendance";
const STORE = "kv";
const KEY = "database";
const VERSION = 1;

let dbp: Promise<IDBPDatabase> | null = null;

function getIdb(): Promise<IDBPDatabase> {
  if (!dbp) {
    dbp = openDB(DB_NAME, VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE);
        }
      },
    });
  }
  return dbp;
}

export async function loadDatabase(): Promise<Database | null> {
  const idb = await getIdb();
  const data = (await idb.get(STORE, KEY)) as Database | undefined;
  return data ?? null;
}

export async function saveDatabase(data: Database): Promise<void> {
  const idb = await getIdb();
  await idb.put(STORE, data, KEY);
}

export async function clearDatabase(): Promise<void> {
  const idb = await getIdb();
  await idb.delete(STORE, KEY);
}
