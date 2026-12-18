// Hardcoded admin credentials.
//
// The admin login is fixed in code rather than stored/configured. Employee
// credentials, by contrast, are created by the admin and stored in the DB.
// When migrating to Supabase, move this check server-side (Edge Function/RPC)
// and keep the secret out of the client bundle.

export const ADMIN_LOGIN = "admin";
export const ADMIN_PASSWORD = "admin123";

export function isHardcodedAdmin(login: string, password: string): boolean {
  return login.trim().toLowerCase() === ADMIN_LOGIN && password === ADMIN_PASSWORD;
}
