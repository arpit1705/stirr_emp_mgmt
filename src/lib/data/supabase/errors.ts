// Map Supabase errors onto the app's typed AppError model.
//
// Database functions raise SQLSTATE "PTxxx" (PostgREST returns HTTP xxx) with
// the app error code in `hint` and JSON field errors in `details`.

import type { PostgrestError } from "@supabase/supabase-js";
import { AppError, type ErrorKind, type FieldError } from "../errors";

function kindFor(status: number): ErrorKind | null {
  switch (status) {
    case 401:
      return "unauthorized";
    case 403:
      return "forbidden";
    case 404:
    case 410:
      return "not-found";
    case 409:
      return "conflict";
    case 400:
    case 422:
      return "invalid";
    default:
      return null;
  }
}

function parseFields(details: string | null | undefined): FieldError[] | undefined {
  if (!details) return undefined;
  try {
    const parsed = JSON.parse(details);
    return Array.isArray(parsed) ? (parsed as FieldError[]) : undefined;
  } catch {
    return undefined;
  }
}

/** Convert a PostgREST error into an AppError (or a plain Error for unknowns). */
export function dbError(error: PostgrestError): Error {
  const m = /^PT(\d{3})$/.exec(error.code ?? "");
  if (m) {
    const kind = kindFor(Number(m[1]));
    if (kind) return new AppError(kind, error.hint || "ERROR", error.message, parseFields(error.details));
  }
  // Expired / invalid JWT.
  if (error.code === "PGRST301" || error.code === "PGRST302" || error.code === "PGRST303") {
    return new AppError("unauthorized", "SESSION_EXPIRED", "Your session has expired. Please sign in again.");
  }
  if (error.code === "42501") {
    return new AppError("forbidden", "ACCESS_DENIED", "Access denied.");
  }
  if (error.code === "PGRST202") {
    return new Error("The database is missing the app's functions. Run the Supabase migration (see SUPABASE_SETUP.md).");
  }
  return new Error(error.message || "Something went wrong.");
}
