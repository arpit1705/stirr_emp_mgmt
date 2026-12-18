# Supabase setup

The app is a static frontend that talks only to Supabase. There is no backend server and no Edge Functions:

- **Postgres** stores all records. Row-level security controls reads, and database functions handle every write.
- **Supabase Auth** handles sign-in sessions. Logins are created and passwords reset by database functions.
- **Storage** holds punch selfies in a private bucket.

Accounts:

- **One fixed admin.** Its login and password are set in the database by `supabase/seed_admin.sql`, not in the frontend. Anything in frontend code ships to every visitor's browser, so a password there would be public. The app has no way to create or promote an admin.
- **Employees** get their login ID and password only from the admin panel (Admin → Employees). Public sign-up is disabled.

## 1. Upgrade the existing tables

Supabase Dashboard → **SQL Editor** → New query → paste all of
[`supabase/migrations/20261218000000_upgrade_existing_schema.sql`](supabase/migrations/20261218000000_upgrade_existing_schema.sql) → **Run**.

It upgrades your existing tables in place and keeps their names:

- **Kept:** `cafes`, `accounts`, `employees`, `employee_active_periods`, `schedule_versions`, `schedule_weekdays`, `shifts`, `punches`, `adjustments`, `audit_entries`, `evidence`, `evidence_tokens` and `evidence_access_tokens`.
- **Changed:**
  - Links `accounts` to Supabase Auth by adding `auth_user_id`.
  - Removes the old browser-side login design: `accounts.password_hash` and the `sessions` and `activation_tokens` tables.
  - Normalizes column types, defaults, keys, checks and foreign keys.
  - Replaces any existing policies and triggers on these tables.
  - Turns on row-level security and removes direct writes from the browser.
- **Added:** the private `evidence` storage bucket and the `app_*` functions.

The upgrade is one transaction: if any step fails, nothing changes. You can safely run it again.
To see the current state first, run the read-only [`supabase/inspect_schema.sql`](supabase/inspect_schema.sql).

Then run every later file in [`supabase/migrations/`](supabase/migrations/), oldest first, the same way:

- [`20261219000000_punch_in_opens_at_6am.sql`](supabase/migrations/20261219000000_punch_in_opens_at_6am.sql): punch-in opens at 06:00 café time (or 60 minutes before start, if earlier). Safe to run again.

## 2. Create the admin login

SQL Editor → New query → paste [`supabase/seed_admin.sql`](supabase/seed_admin.sql) → replace `CHANGE-ME-BEFORE-RUNNING` with the real admin password (at least 10 characters) → **Run**.
Change the login, café name or time zone there too if you like.

- Edit the password only inside the SQL Editor. Don't save it back into the repo.
- To change the admin password later, run the same script again with the new password. It updates the one admin account.

## 3. Lock down sign-ups

**Authentication** → **Sign In / Providers** → turn **off** "Allow new users to sign up". Keep the Email provider enabled.
The app never uses public sign-up: the admin is created by `app_seed_admin` (SQL Editor only) and staff by `app_create_employee` (admin only).

## 4. Environment variables

The app needs the project URL and the **publishable / anon** key (Project Settings → API). Never use the service_role / secret key here.

- Local: `.env.local` (see `.env.example`).
- Vercel: Project → Settings → **Environment Variables** → add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, then redeploy.

## 5. First run

Sign in with the admin login from step 2. Add staff under **Admin → Employees**: each gets a login ID and a password that you set. Then publish the roster.

## How access works

| Who | Can read | Can change |
|---|---|---|
| Admin | Everything in the café (except exact punch coordinates, which are shown only via a single-use evidence link) | Employees, passwords, schedules, roster, corrections, settings — via `app_*` functions |
| Employee | Own profile, published shifts, punches, schedule | Own punches and leave — via `app_*` functions, using the database clock |
| Signed out | Nothing (only the login-ID lookup used by the sign-in form) | Nothing |

- No table accepts direct INSERT/UPDATE/DELETE from the browser. Every write goes through a `SECURITY DEFINER` function that checks the caller's role.
- People sign in with a login ID. Their Auth user has a hidden placeholder email (`<uuid>@accounts.stirr.internal`), and no email is ever sent. Passwords are bcrypt-hashed by Postgres (pgcrypto), in the same format Supabase Auth uses. Changing someone's login ID updates only the database.
- Selfies are uploaded to `evidence/<employee id>/…`. Only admins can read them, through 5-minute signed URLs.

## Troubleshooting

- **"Could not find the function public.app_…"**: the upgrade hasn't been run (or was rolled back). Run step 1 again.
- **The upgrade fails on a type change**: existing data in that column couldn't be converted. The error names the table and column; nothing was changed.
- **Creating a login fails with an error mentioning a trigger or another table**: an older trigger on `auth.users` (for example a `handle_new_user` trigger) is writing to tables that no longer exist. Remove it in **Database → Triggers** (schema `auth`).
