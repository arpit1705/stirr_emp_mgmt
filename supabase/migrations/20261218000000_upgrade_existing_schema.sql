-- =============================================================================
-- Café attendance — IN-PLACE UPGRADE of the existing public schema.
--
-- Keeps the existing tables and their names (cafes, accounts, employees,
-- employee_active_periods, schedule_versions, schedule_weekdays, shifts,
-- punches, adjustments, audit_entries, evidence, evidence_tokens,
-- evidence_access_tokens) and brings them to the shape the app needs:
--   * links accounts to Supabase Auth (accounts.auth_user_id) and removes the
--     browser-side auth design (accounts.password_hash, sessions,
--     activation_tokens);
--   * normalizes column types, defaults, NOT NULLs, keys, checks and foreign
--     keys (existing constraints, policies and triggers on these tables are
--     replaced, because their definitions were not visible from the API);
--   * turns on row-level security and removes all direct browser writes;
--   * adds the app_* database functions that perform every write.
--
-- Architecture: browser + Supabase only (no backend server, no Edge Functions).
--   * One café. One fixed admin, set from the SQL Editor via
--     supabase/seed_admin.sql. Employee logins are created only by that admin.
--   * Clients may only SELECT what RLS allows (admin: the café; employee: own
--     records). Every write is a SECURITY DEFINER function that checks the
--     caller's role and uses the database clock (now()).
--   * Selfies live in the private "evidence" bucket; employees upload only into
--     their own folder, only the admin can read.
--   * Exact punch coordinates are column-restricted; only the single-use
--     evidence link (app_open_evidence) returns them.
--
-- Run: Supabase Dashboard → SQL Editor → paste the whole file → Run, then run
-- supabase/seed_admin.sql. The whole upgrade is one transaction: if anything
-- fails, nothing changes. Safe to re-run.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 0. Preconditions
-- -----------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array[
    'cafes', 'accounts', 'employees', 'employee_active_periods', 'schedule_versions', 'schedule_weekdays',
    'shifts', 'punches', 'adjustments', 'audit_entries', 'evidence', 'evidence_tokens', 'evidence_access_tokens']
  loop
    if to_regclass('public.' || t) is null then
      raise exception 'Expected table public.% is missing; this upgrade only applies to the existing schema.', t;
    end if;
  end loop;
end;
$$;

-- bcrypt for Auth passwords (preinstalled on Supabase in the "extensions" schema).
create extension if not exists pgcrypto with schema extensions;

-- -----------------------------------------------------------------------------
-- 1. Remove the browser-side auth design
-- -----------------------------------------------------------------------------

drop table if exists public.sessions cascade;
drop table if exists public.activation_tokens cascade;
alter table public.accounts drop column if exists password_hash;

-- -----------------------------------------------------------------------------
-- 2. Clear functions, policies, triggers and constraints (recreated below)
-- -----------------------------------------------------------------------------

do $$
declare
  r record;
  app_tables text[] := array[
    'cafes', 'accounts', 'employees', 'employee_active_periods', 'schedule_versions', 'schedule_weekdays',
    'shifts', 'punches', 'adjustments', 'audit_entries', 'evidence', 'evidence_tokens', 'evidence_access_tokens'];
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname like 'app\_%'
  loop
    execute format('drop function %s cascade', r.sig);
  end loop;

  for r in
    select policyname, tablename from pg_policies
     where schemaname = 'public' and tablename = any (app_tables)
  loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;

  for r in
    select t.tgname, c.relname
      from pg_trigger t join pg_class c on c.oid = t.tgrelid
     where c.relnamespace = 'public'::regnamespace and c.relname = any (app_tables) and not t.tgisinternal
  loop
    execute format('drop trigger %I on public.%I', r.tgname, r.relname);
  end loop;

  -- Foreign keys first, then primary keys / uniques / checks.
  for r in
    select con.conname, con.conrelid::regclass as tbl
      from pg_constraint con join pg_class c on c.oid = con.conrelid
     where c.relnamespace = 'public'::regnamespace and c.relname = any (app_tables) and con.contype = 'f'
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
  for r in
    select con.conname, con.conrelid::regclass as tbl
      from pg_constraint con join pg_class c on c.oid = con.conrelid
     where c.relnamespace = 'public'::regnamespace and c.relname = any (app_tables) and con.contype in ('p', 'u', 'c', 'x')
  loop
    execute format('alter table %s drop constraint %I cascade', r.tbl, r.conname);
  end loop;

  -- A trigger on auth.users from the old design would break login creation.
  for r in
    select t.tgname
      from pg_trigger t join pg_proc p on p.oid = t.tgfoid
     where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal and p.pronamespace = 'public'::regnamespace
  loop
    raise warning 'auth.users has trigger "%" calling a public function; if creating logins fails, drop it.', r.tgname;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Columns: add missing ones, normalize types, defaults and NOT NULLs
-- -----------------------------------------------------------------------------

do $$
declare
  s record;
  r record;
  cur text;
  conv text;
begin
  create temporary table app_column_spec (tbl text, col text, typ text, def text, nn boolean, conv text) on commit drop;
  insert into app_column_spec values
    -- table, column, type, default, not null, conversion (%s = quoted column; null = via text)
    ('cafes', 'id', 'uuid', 'gen_random_uuid()', true, null),
    ('cafes', 'name', 'text', null, true, null),
    ('cafes', 'time_zone', 'text', '''Asia/Kolkata''', true, null),
    ('cafes', 'location_recording_enabled', 'boolean', 'true', true, null),
    ('cafes', 'require_selfie', 'boolean', 'true', true, null),
    ('cafes', 'policy_version', 'integer', '1', true, null),
    ('cafes', 'setup_complete', 'boolean', 'false', true, null),
    ('cafes', 'created_at', 'timestamp with time zone', 'now()', true, null),

    ('accounts', 'id', 'uuid', 'gen_random_uuid()', true, null),
    ('accounts', 'cafe_id', 'uuid', null, true, null),
    ('accounts', 'auth_user_id', 'uuid', null, false, null),
    ('accounts', 'employee_id', 'uuid', null, false, null),
    ('accounts', 'role', 'text', null, true, null),
    ('accounts', 'login', 'text', null, true, null),
    ('accounts', 'display_name', 'text', null, true, null),
    ('accounts', 'login_disabled', 'boolean', 'false', true, null),
    ('accounts', 'created_at', 'timestamp with time zone', 'now()', true, null),

    ('employees', 'id', 'uuid', 'gen_random_uuid()', true, null),
    ('employees', 'cafe_id', 'uuid', null, true, null),
    ('employees', 'account_id', 'uuid', null, true, null),
    ('employees', 'login', 'text', null, true, null),
    ('employees', 'display_name', 'text', null, true, null),
    ('employees', 'employee_code', 'text', null, true, null),
    ('employees', 'joining_date', 'date', null, true, null),
    ('employees', 'invitation_state', 'text', '''active''', true, null),
    ('employees', 'created_at', 'timestamp with time zone', 'now()', true, null),

    ('employee_active_periods', 'id', 'uuid', 'gen_random_uuid()', true, null),
    ('employee_active_periods', 'employee_id', 'uuid', null, true, null),
    ('employee_active_periods', 'period_from', 'date', null, true, null),
    ('employee_active_periods', 'period_to', 'date', null, false, null),

    ('schedule_versions', 'id', 'uuid', 'gen_random_uuid()', true, null),
    ('schedule_versions', 'cafe_id', 'uuid', null, true, null),
    ('schedule_versions', 'employee_id', 'uuid', null, true, null),
    ('schedule_versions', 'version', 'integer', null, true, null),
    ('schedule_versions', 'effective_from', 'date', null, true, null),
    ('schedule_versions', 'effective_to', 'date', null, false, null),
    ('schedule_versions', 'created_at', 'timestamp with time zone', 'now()', true, null),

    ('schedule_weekdays', 'schedule_version_id', 'uuid', null, true, null),
    ('schedule_weekdays', 'weekday', 'smallint', null, true, null),
    ('schedule_weekdays', 'weekly_off', 'boolean', 'false', true, null),
    ('schedule_weekdays', 'start_time', 'text', null, false, 'left(%s::text, 5)'),
    ('schedule_weekdays', 'end_time', 'text', null, false, 'left(%s::text, 5)'),
    ('schedule_weekdays', 'overnight', 'boolean', 'false', true, null),

    ('shifts', 'id', 'uuid', 'gen_random_uuid()', true, null),
    ('shifts', 'cafe_id', 'uuid', null, true, null),
    ('shifts', 'employee_id', 'uuid', null, true, null),
    ('shifts', 'schedule_version_id', 'uuid', null, false, null),
    ('shifts', 'work_date', 'date', null, true, null),
    ('shifts', 'planned_day_type', 'text', null, true, null),
    ('shifts', 'expected_start', 'timestamp with time zone', null, false, null),
    ('shifts', 'expected_end', 'timestamp with time zone', null, false, null),
    ('shifts', 'overnight', 'boolean', 'false', true, null),
    ('shifts', 'override_reason', 'text', null, false, null),
    ('shifts', 'published', 'boolean', 'false', true, null),
    ('shifts', 'leave_marked_at', 'timestamp with time zone', null, false, null),
    ('shifts', 'leave_marked_by', 'uuid', null, false, null),
    ('shifts', 'created_at', 'timestamp with time zone', 'now()', true, null),

    ('punches', 'id', 'uuid', 'gen_random_uuid()', true, null),
    ('punches', 'cafe_id', 'uuid', null, true, null),
    ('punches', 'employee_id', 'uuid', null, true, null),
    ('punches', 'shift_id', 'uuid', null, true, null),
    ('punches', 'direction', 'text', null, true, null),
    ('punches', 'server_time', 'timestamp with time zone', 'now()', true, null),
    ('punches', 'actor', 'uuid', null, true, null),
    ('punches', 'request_key', 'text', null, true, null),
    ('punches', 'verification_outcome', 'text', null, true, null),
    ('punches', 'policy_version', 'integer', null, true, null),
    ('punches', 'evidence_ref', 'uuid', null, false, null),
    ('punches', 'latitude', 'double precision', null, false, null),
    ('punches', 'longitude', 'double precision', null, false, null),
    ('punches', 'accuracy', 'double precision', null, false, null),
    ('punches', 'location_capture_time', 'timestamp with time zone', null, false, null),
    ('punches', 'adjusted', 'boolean', 'false', true, null),
    ('punches', 'created_at', 'timestamp with time zone', 'now()', true, null),

    ('adjustments', 'id', 'uuid', 'gen_random_uuid()', true, null),
    ('adjustments', 'cafe_id', 'uuid', null, true, null),
    ('adjustments', 'shift_id', 'uuid', null, true, null),
    ('adjustments', 'affected_punch_id', 'uuid', null, false, null),
    ('adjustments', 'field', 'text', null, true, null),
    ('adjustments', 'original_value', 'text', null, false, null),
    ('adjustments', 'replacement_value', 'text', null, false, null),
    ('adjustments', 'reason', 'text', null, true, null),
    ('adjustments', 'actor', 'uuid', null, true, null),
    ('adjustments', 'created_at', 'timestamp with time zone', 'now()', true, null),

    ('audit_entries', 'id', 'uuid', 'gen_random_uuid()', true, null),
    ('audit_entries', 'cafe_id', 'uuid', null, true, null),
    ('audit_entries', 'action', 'text', null, true, null),
    ('audit_entries', 'actor', 'uuid', null, false, null),
    ('audit_entries', 'target', 'text', null, false, null),
    ('audit_entries', 'detail', 'text', null, true, null),
    ('audit_entries', 'created_at', 'timestamp with time zone', 'now()', true, null),

    ('evidence', 'id', 'uuid', 'gen_random_uuid()', true, null),
    ('evidence', 'cafe_id', 'uuid', null, true, null),
    ('evidence', 'employee_id', 'uuid', null, true, null),
    ('evidence', 'shift_id', 'uuid', null, true, null),
    ('evidence', 'bucket', 'text', '''evidence''', true, null),
    ('evidence', 'object_key', 'text', null, true, null),
    ('evidence', 'mime_type', 'text', null, true, null),
    ('evidence', 'byte_size', 'integer', null, true, null),
    ('evidence', 'created_at', 'timestamp with time zone', 'now()', true, null),

    ('evidence_tokens', 'token', 'text', null, true, null),
    ('evidence_tokens', 'cafe_id', 'uuid', null, true, null),
    ('evidence_tokens', 'evidence_id', 'uuid', null, true, null),
    ('evidence_tokens', 'employee_id', 'uuid', null, true, null),
    ('evidence_tokens', 'shift_id', 'uuid', null, true, null),
    ('evidence_tokens', 'expires_at', 'timestamp with time zone', null, true, null),
    ('evidence_tokens', 'used', 'boolean', 'false', true, null),

    ('evidence_access_tokens', 'token', 'text', null, true, null),
    ('evidence_access_tokens', 'cafe_id', 'uuid', null, true, null),
    ('evidence_access_tokens', 'evidence_id', 'uuid', null, true, null),
    ('evidence_access_tokens', 'created_by', 'uuid', null, false, null),
    ('evidence_access_tokens', 'expires_at', 'timestamp with time zone', null, true, null),
    ('evidence_access_tokens', 'used', 'boolean', 'false', true, null);

  for s in select * from app_column_spec loop
    select format_type(a.atttypid, a.atttypmod) into cur
      from pg_attribute a
     where a.attrelid = ('public.' || s.tbl)::regclass and a.attname = s.col and a.attnum > 0 and not a.attisdropped;

    if cur is null then
      execute format('alter table public.%I add column %I %s', s.tbl, s.col, s.typ);
    else
      execute format('alter table public.%I alter column %I drop identity if exists', s.tbl, s.col);
      execute format('alter table public.%I alter column %I drop default', s.tbl, s.col);
      if cur <> s.typ then
        conv := coalesce(format(s.conv, quote_ident(s.col)), format('(%I::text)::%s', s.col, s.typ));
        execute format('alter table public.%I alter column %I type %s using %s', s.tbl, s.col, s.typ, conv);
      end if;
    end if;
    if s.def is not null then
      execute format('alter table public.%I alter column %I set default %s', s.tbl, s.col, s.def);
    end if;
    execute format('alter table public.%I alter column %I %s not null', s.tbl, s.col,
                   case when s.nn then 'set' else 'drop' end);
  end loop;

  -- Columns the app doesn't know about must never block its inserts.
  for r in
    select c.relname, a.attname
      from pg_attribute a join pg_class c on c.oid = a.attrelid
     where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
       and c.relname in (select distinct tbl from app_column_spec)
       and a.attnum > 0 and not a.attisdropped and a.attnotnull and not a.atthasdef
       and not exists (select 1 from app_column_spec x where x.tbl = c.relname and x.col = a.attname)
  loop
    raise notice 'Making unused column %.% nullable.', r.relname, r.attname;
    execute format('alter table public.%I alter column %I drop not null', r.relname, r.attname);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Keys, checks and foreign keys
-- -----------------------------------------------------------------------------

alter table public.cafes add constraint cafes_pkey primary key (id);
alter table public.accounts add constraint accounts_pkey primary key (id);
alter table public.employees add constraint employees_pkey primary key (id);
alter table public.employee_active_periods add constraint employee_active_periods_pkey primary key (id);
alter table public.schedule_versions add constraint schedule_versions_pkey primary key (id);
alter table public.schedule_weekdays add constraint schedule_weekdays_pkey primary key (schedule_version_id, weekday);
alter table public.shifts add constraint shifts_pkey primary key (id);
alter table public.punches add constraint punches_pkey primary key (id);
alter table public.adjustments add constraint adjustments_pkey primary key (id);
alter table public.audit_entries add constraint audit_entries_pkey primary key (id);
alter table public.evidence add constraint evidence_pkey primary key (id);
alter table public.evidence_tokens add constraint evidence_tokens_pkey primary key (token);
alter table public.evidence_access_tokens add constraint evidence_access_tokens_pkey primary key (token);

alter table public.accounts
  add constraint accounts_auth_user_id_key unique (auth_user_id),
  add constraint accounts_role_check check (role in ('admin', 'employee')),
  add constraint accounts_login_check check (length(trim(login)) > 0);
alter table public.employees
  add constraint employees_account_id_key unique (account_id),
  add constraint employees_invitation_state_check check (invitation_state in ('pending', 'active', 'deactivated'));
alter table public.schedule_weekdays
  add constraint schedule_weekdays_weekday_check check (weekday between 0 and 6),
  add constraint schedule_weekdays_times_check check (
    weekly_off
    or (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        and start_time <> end_time));
alter table public.shifts
  add constraint shifts_employee_work_date_key unique (employee_id, work_date),
  add constraint shifts_planned_day_type_check check (planned_day_type in ('working', 'weeklyOff', 'unscheduled'));
alter table public.punches
  add constraint punches_request_key_key unique (request_key),
  add constraint punches_direction_check check (direction in ('in', 'out')),
  add constraint punches_verification_outcome_check
    check (verification_outcome in ('verified', 'location-unavailable', 'location-off', 'no-evidence'));
alter table public.adjustments
  add constraint adjustments_field_check check (field in ('serverTime', 'direction', 'added', 'removed'));
alter table public.evidence
  add constraint evidence_object_key_key unique (bucket, object_key),
  add constraint evidence_byte_size_check check (byte_size > 0 and byte_size <= 5242880);

alter table public.accounts
  add constraint accounts_cafe_id_fkey foreign key (cafe_id) references public.cafes (id) on delete cascade,
  add constraint accounts_auth_user_id_fkey foreign key (auth_user_id) references auth.users (id) on delete set null,
  add constraint accounts_employee_id_fkey foreign key (employee_id) references public.employees (id) on delete set null;
alter table public.employees
  add constraint employees_cafe_id_fkey foreign key (cafe_id) references public.cafes (id) on delete cascade,
  add constraint employees_account_id_fkey foreign key (account_id) references public.accounts (id) on delete cascade;
alter table public.employee_active_periods
  add constraint employee_active_periods_employee_id_fkey
    foreign key (employee_id) references public.employees (id) on delete cascade;
alter table public.schedule_versions
  add constraint schedule_versions_cafe_id_fkey foreign key (cafe_id) references public.cafes (id) on delete cascade,
  add constraint schedule_versions_employee_id_fkey foreign key (employee_id) references public.employees (id) on delete cascade;
alter table public.schedule_weekdays
  add constraint schedule_weekdays_schedule_version_id_fkey
    foreign key (schedule_version_id) references public.schedule_versions (id) on delete cascade;
alter table public.shifts
  add constraint shifts_cafe_id_fkey foreign key (cafe_id) references public.cafes (id) on delete cascade,
  add constraint shifts_employee_id_fkey foreign key (employee_id) references public.employees (id) on delete cascade,
  add constraint shifts_schedule_version_id_fkey
    foreign key (schedule_version_id) references public.schedule_versions (id) on delete set null,
  add constraint shifts_leave_marked_by_fkey foreign key (leave_marked_by) references public.accounts (id) on delete set null;
alter table public.evidence
  add constraint evidence_cafe_id_fkey foreign key (cafe_id) references public.cafes (id) on delete cascade,
  add constraint evidence_employee_id_fkey foreign key (employee_id) references public.employees (id) on delete cascade,
  add constraint evidence_shift_id_fkey foreign key (shift_id) references public.shifts (id) on delete cascade;
alter table public.punches
  add constraint punches_cafe_id_fkey foreign key (cafe_id) references public.cafes (id) on delete cascade,
  add constraint punches_shift_id_fkey foreign key (shift_id) references public.shifts (id) on delete cascade,
  add constraint punches_employee_id_fkey foreign key (employee_id) references public.employees (id) on delete cascade,
  add constraint punches_actor_fkey foreign key (actor) references public.accounts (id),
  add constraint punches_evidence_ref_fkey foreign key (evidence_ref) references public.evidence (id) on delete set null;
-- adjustments.affected_punch_id has no FK on purpose: removed punches are deleted.
alter table public.adjustments
  add constraint adjustments_cafe_id_fkey foreign key (cafe_id) references public.cafes (id) on delete cascade,
  add constraint adjustments_shift_id_fkey foreign key (shift_id) references public.shifts (id) on delete cascade,
  add constraint adjustments_actor_fkey foreign key (actor) references public.accounts (id);
alter table public.audit_entries
  add constraint audit_entries_cafe_id_fkey foreign key (cafe_id) references public.cafes (id) on delete cascade,
  add constraint audit_entries_actor_fkey foreign key (actor) references public.accounts (id) on delete set null;
alter table public.evidence_tokens
  add constraint evidence_tokens_cafe_id_fkey foreign key (cafe_id) references public.cafes (id) on delete cascade,
  add constraint evidence_tokens_evidence_id_fkey foreign key (evidence_id) references public.evidence (id) on delete cascade,
  add constraint evidence_tokens_employee_id_fkey foreign key (employee_id) references public.employees (id) on delete cascade,
  add constraint evidence_tokens_shift_id_fkey foreign key (shift_id) references public.shifts (id) on delete cascade;
alter table public.evidence_access_tokens
  add constraint evidence_access_tokens_cafe_id_fkey foreign key (cafe_id) references public.cafes (id) on delete cascade,
  add constraint evidence_access_tokens_evidence_id_fkey
    foreign key (evidence_id) references public.evidence (id) on delete cascade,
  add constraint evidence_access_tokens_created_by_fkey
    foreign key (created_by) references public.accounts (id) on delete set null;

-- Expression-based uniqueness and lookup indexes.
create unique index if not exists cafes_singleton on public.cafes ((true)); -- one café
create unique index if not exists accounts_login_unique on public.accounts (lower(login));
create unique index if not exists accounts_single_admin on public.accounts (role) where role = 'admin';
create unique index if not exists employees_code_unique on public.employees (cafe_id, lower(employee_code));
create index if not exists employee_active_periods_employee_idx on public.employee_active_periods (employee_id, period_from);
create index if not exists schedule_versions_employee_idx
  on public.schedule_versions (employee_id, effective_from desc, version desc);
create index if not exists shifts_cafe_date_idx on public.shifts (cafe_id, work_date);
create index if not exists punches_shift_idx on public.punches (shift_id, direction, server_time);
create index if not exists punches_employee_idx on public.punches (employee_id);
create index if not exists punches_evidence_idx on public.punches (evidence_ref);
create index if not exists adjustments_shift_idx on public.adjustments (shift_id);
create index if not exists audit_entries_cafe_idx on public.audit_entries (cafe_id, created_at desc);

-- -----------------------------------------------------------------------------
-- Internal helpers
-- -----------------------------------------------------------------------------

-- Raise an application error. PostgREST turns SQLSTATE PTxxx into HTTP xxx;
-- the client reads `hint` as the error code and `detail` as field errors.
create function public.app_error(p_status integer, p_code text, p_message text, p_fields jsonb default null)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception using
    errcode = 'PT' || p_status::text,
    message = p_message,
    hint = p_code,
    detail = coalesce(p_fields::text, '');
end;
$$;

create function public.app_new_token()
returns text
language sql
volatile
set search_path = ''
as $$
  select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
$$;

create function public.app_valid_hhmm(p_time text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$', false);
$$;

-- Local date + "HH:mm" in a time zone → instant. p_next_day for overnight ends.
create function public.app_local_instant(p_date date, p_time text, p_tz text, p_next_day boolean default false)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select ((p_date + case when p_next_day then 1 else 0 end) + p_time::time) at time zone p_tz;
$$;

create function public.app_local_hhmm(p_at timestamptz, p_tz text)
returns text
language sql
stable
set search_path = ''
as $$
  select to_char(p_at at time zone p_tz, 'HH24:MI');
$$;

create function public.app_is_active_on(p_employee_id uuid, p_date date)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.employee_active_periods p
     where p.employee_id = p_employee_id
       and p.period_from <= p_date
       and (p.period_to is null or p.period_to >= p_date)
  );
$$;

create function public.app_valid_time_zone(p_tz text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_tz is not null and exists (select 1 from pg_catalog.pg_timezone_names where name = p_tz);
$$;

create function public.app_audit(p_cafe_id uuid, p_action text, p_actor uuid, p_target text, p_detail text)
returns void
language sql
set search_path = ''
as $$
  insert into public.audit_entries (cafe_id, action, actor, target, detail)
  values (p_cafe_id, p_action, p_actor, p_target, p_detail);
$$;

-- Employee row plus its employment periods as [{ from, to }].
create function public.app_employee_json(p_employee_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(e) || jsonb_build_object('active_periods', coalesce((
           select jsonb_agg(jsonb_build_object('from', p.period_from, 'to', p.period_to)
                            order by p.period_from, p.id)
             from public.employee_active_periods p
            where p.employee_id = e.id), '[]'::jsonb))
  from public.employees e
  where e.id = p_employee_id;
$$;

-- Schedule version plus its seven days as [{ weekday, weeklyOff, startTime, endTime, overnight }].
create function public.app_schedule_json(p_version_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(v) || jsonb_build_object('weekdays', coalesce((
           select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                    'weekday', d.weekday, 'weeklyOff', d.weekly_off,
                    'startTime', d.start_time, 'endTime', d.end_time, 'overnight', d.overnight))
                  order by d.weekday)
             from public.schedule_weekdays d
            where d.schedule_version_id = v.id), '[]'::jsonb))
  from public.schedule_versions v
  where v.id = p_version_id;
$$;

-- Store a 7-day plan ([{ weekday, weeklyOff, startTime, endTime, overnight }]).
create function public.app_insert_weekdays(p_version_id uuid, p_weekdays jsonb)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_weekdays is null or jsonb_typeof(p_weekdays) <> 'array' or jsonb_array_length(p_weekdays) <> 7 then
    perform public.app_error(422, 'INVALID_INPUT', 'Exactly seven days are required.',
      jsonb_build_array(jsonb_build_object('field', 'weekdays', 'message', 'Exactly seven days are required.')));
  end if;
  begin
    insert into public.schedule_weekdays (schedule_version_id, weekday, weekly_off, start_time, end_time, overnight)
    select p_version_id,
           (d.item ->> 'weekday')::smallint,
           coalesce((d.item ->> 'weeklyOff')::boolean, false),
           case when coalesce((d.item ->> 'weeklyOff')::boolean, false) then null else d.item ->> 'startTime' end,
           case when coalesce((d.item ->> 'weeklyOff')::boolean, false) then null else d.item ->> 'endTime' end,
           case when coalesce((d.item ->> 'weeklyOff')::boolean, false) then false
                else coalesce((d.item ->> 'overnight')::boolean, (d.item ->> 'endTime') <= (d.item ->> 'startTime')) end
      from jsonb_array_elements(p_weekdays) as d(item);
  exception when check_violation or unique_violation or not_null_violation or invalid_text_representation then
    perform public.app_error(422, 'INVALID_INPUT',
      'Each weekday (0-6) must appear once, and working days need valid, different start and end times.',
      jsonb_build_array(jsonb_build_object('field', 'weekdays', 'message', 'Please correct the weekly schedule.')));
  end;
end;
$$;

-- -----------------------------------------------------------------------------
-- Supabase Auth users (created here so no backend / service key is needed)
-- -----------------------------------------------------------------------------

-- Login identifiers are resolved to these opaque addresses; no email is sent.
create function public.app_login_email_domain()
returns text
language sql
immutable
set search_path = ''
as $$
  select 'accounts.stirr.internal';
$$;

create function public.app_password_errors(p_password text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when length(coalesce(p_password, '')) < 6
    then jsonb_build_array(jsonb_build_object('field', 'password', 'message', 'Password must be at least 6 characters.'))
    else '[]'::jsonb end;
$$;

-- Create a confirmed email/password Auth user and return its id.
create function public.app_create_auth_user(p_password text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := gen_random_uuid();
  v_email text := v_id::text || '@' || public.app_login_email_domain();
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, reauthentication_token, phone_change, phone_change_token)
  values (
    '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    '{"provider": "email", "providers": ["email"]}'::jsonb, '{}'::jsonb, now(), now(),
    '', '', '', '', '', '', '', '');

  insert into auth.identities (user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (v_id, v_id::text, 'email',
          jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
          now(), now(), now());
  return v_id;
end;
$$;

create function public.app_set_auth_password(p_auth_user_id uuid, p_password text)
returns void
language sql
security definer
set search_path = ''
as $$
  update auth.users
     set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
         updated_at = now()
   where id = p_auth_user_id;
$$;

-- -----------------------------------------------------------------------------
-- Caller identity (used by RLS policies and RPCs)
-- -----------------------------------------------------------------------------

create function public.app_cafe_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select a.cafe_id from public.accounts a
  where a.auth_user_id = auth.uid() and not a.login_disabled;
$$;

create function public.app_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select a.role = 'admin' from public.accounts a
    where a.auth_user_id = auth.uid() and not a.login_disabled
  ), false);
$$;

create function public.app_employee_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.id
  from public.employees e
  join public.accounts a on a.id = e.account_id
  where a.auth_user_id = auth.uid() and not a.login_disabled;
$$;

create function public.app_require_account()
returns public.accounts
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.accounts;
begin
  if auth.uid() is null then
    perform public.app_error(401, 'SESSION_EXPIRED', 'Please sign in again.');
  end if;
  select * into v from public.accounts a where a.auth_user_id = auth.uid();
  if not found then
    perform public.app_error(401, 'NO_ACCOUNT', 'This login is not linked to the café. Contact your manager.');
  end if;
  if v.login_disabled then
    perform public.app_error(401, 'LOGIN_DISABLED', 'Your login has been disabled. Contact your manager.');
  end if;
  return v;
end;
$$;

create function public.app_require_admin()
returns public.accounts
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.accounts;
begin
  v := public.app_require_account();
  if v.role <> 'admin' then
    perform public.app_error(403, 'ADMIN_ONLY', 'Admin access required.');
  end if;
  return v;
end;
$$;

create function public.app_require_employee()
returns public.employees
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_acc public.accounts;
  v_emp public.employees;
begin
  v_acc := public.app_require_account();
  select * into v_emp from public.employees e where e.account_id = v_acc.id;
  if not found then
    perform public.app_error(403, 'EMPLOYEE_ONLY', 'Employee access required.');
  end if;
  return v_emp;
end;
$$;

-- -----------------------------------------------------------------------------
-- Bootstrap / auth
-- -----------------------------------------------------------------------------

-- Resolve a login identifier to the Auth email used for sign-in. Unknown logins
-- get a non-existent address so sign-in fails the same way for both cases.
create function public.app_login_email(p_login text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select u.email::text
       from public.accounts a
       join auth.users u on u.id = a.auth_user_id
      where lower(a.login) = lower(trim(coalesce(p_login, '')))),
    'unknown-' || md5(lower(trim(coalesce(p_login, '')))) || '@invalid.invalid'
  );
$$;

-- Create or update the café's single admin login (and the café on first run).
-- Run from the SQL Editor via supabase/seed_admin.sql; not granted to any API
-- role, so the browser can never create or change the admin.
create function public.app_seed_admin(
  p_login text,
  p_password text,
  p_display_name text default 'Café Manager',
  p_cafe_name text default 'Stirr Café',
  p_time_zone text default 'Asia/Kolkata'
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cafe public.cafes;
  v_admin public.accounts;
begin
  perform pg_advisory_xact_lock(hashtext('app_seed_admin'));
  if coalesce(trim(p_login), '') = '' then
    raise exception 'Admin login is required.';
  end if;
  if p_password is null or length(p_password) < 10 or p_password = 'CHANGE-ME-BEFORE-RUNNING' then
    raise exception 'Choose a real admin password of at least 10 characters.';
  end if;
  if exists (select 1 from public.accounts
              where lower(login) = lower(trim(p_login)) and role <> 'admin') then
    raise exception 'The login "%" already belongs to an employee.', trim(p_login);
  end if;

  select * into v_cafe from public.cafes limit 1;
  if not found then
    if not public.app_valid_time_zone(p_time_zone) then
      raise exception 'Unknown time zone: %', p_time_zone;
    end if;
    insert into public.cafes (name, time_zone, setup_complete)
    values (coalesce(nullif(trim(p_cafe_name), ''), 'Café'), p_time_zone, true)
    returning * into v_cafe;
  end if;

  select * into v_admin from public.accounts where role = 'admin' for update;
  if not found then
    insert into public.accounts (cafe_id, auth_user_id, role, login, display_name)
    values (v_cafe.id, public.app_create_auth_user(p_password), 'admin', trim(p_login),
            coalesce(nullif(trim(p_display_name), ''), 'Admin'))
    returning * into v_admin;
    perform public.app_audit(v_cafe.id, 'setting-change', v_admin.id, v_admin.id::text, 'Admin login created.');
    return format('Admin "%s" created.', v_admin.login);
  end if;

  if v_admin.auth_user_id is null then
    update public.accounts set auth_user_id = public.app_create_auth_user(p_password) where id = v_admin.id;
  else
    perform public.app_set_auth_password(v_admin.auth_user_id, p_password);
  end if;
  update public.accounts
     set login = trim(p_login),
         display_name = coalesce(nullif(trim(p_display_name), ''), display_name),
         login_disabled = false
   where id = v_admin.id;
  perform public.app_audit(v_cafe.id, 'setting-change', v_admin.id, v_admin.id::text, 'Admin login or password changed.');
  return format('Admin "%s" updated.', trim(p_login));
end;
$$;

-- The signed-in caller's account, café and employee record, plus the server clock.
create function public.app_me()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_acc public.accounts;
  v_cafe public.cafes;
  v_emp_id uuid;
begin
  v_acc := public.app_require_account();
  select * into v_cafe from public.cafes c where c.id = v_acc.cafe_id;
  select e.id into v_emp_id from public.employees e where e.account_id = v_acc.id;
  return jsonb_build_object(
    'account', to_jsonb(v_acc) - 'auth_user_id',
    'cafe', to_jsonb(v_cafe),
    'employee', case when v_emp_id is null then null else public.app_employee_json(v_emp_id) end,
    'server_time', now()
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Employees (admin)
-- -----------------------------------------------------------------------------

-- Admin creates an employee together with their login and password.
create function public.app_create_employee(
  p_display_name text,
  p_employee_code text,
  p_login text,
  p_password text,
  p_joining_date date,
  p_weekdays jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.accounts;
  v_errors jsonb := '[]'::jsonb;
  v_account_id uuid;
  v_version_id uuid;
  v_emp public.employees;
begin
  v_admin := public.app_require_admin();

  if coalesce(trim(p_display_name), '') = '' then
    v_errors := v_errors || jsonb_build_array(jsonb_build_object('field', 'displayName', 'message', 'Name is required.'));
  end if;
  if coalesce(trim(p_employee_code), '') = '' then
    v_errors := v_errors || jsonb_build_array(jsonb_build_object('field', 'employeeCode', 'message', 'Staff code is required.'));
  elsif exists (select 1 from public.employees
                 where cafe_id = v_admin.cafe_id and lower(employee_code) = lower(trim(p_employee_code))) then
    v_errors := v_errors || jsonb_build_array(jsonb_build_object('field', 'employeeCode', 'message', 'This staff code is already in use.'));
  end if;
  if coalesce(trim(p_login), '') = '' then
    v_errors := v_errors || jsonb_build_array(jsonb_build_object('field', 'login', 'message', 'Login identifier is required.'));
  elsif exists (select 1 from public.accounts where lower(login) = lower(trim(p_login))) then
    v_errors := v_errors || jsonb_build_array(jsonb_build_object('field', 'login', 'message', 'This login identifier is already in use.'));
  end if;
  if p_joining_date is null then
    v_errors := v_errors || jsonb_build_array(jsonb_build_object('field', 'joiningDate', 'message', 'Joining date is required.'));
  end if;
  if p_weekdays is null or jsonb_typeof(p_weekdays) <> 'array' or jsonb_array_length(p_weekdays) <> 7 then
    v_errors := v_errors || jsonb_build_array(jsonb_build_object('field', 'weekdays', 'message', 'Exactly seven days are required.'));
  end if;
  v_errors := v_errors || public.app_password_errors(p_password);
  if jsonb_array_length(v_errors) > 0 then
    perform public.app_error(422, 'INVALID_INPUT', 'Please correct the highlighted fields.', v_errors);
  end if;

  begin
    insert into public.accounts (cafe_id, auth_user_id, role, login, display_name)
    values (v_admin.cafe_id, public.app_create_auth_user(p_password), 'employee', trim(p_login), trim(p_display_name))
    returning id into v_account_id;

    insert into public.employees (cafe_id, account_id, login, display_name, employee_code, joining_date, invitation_state)
    values (v_admin.cafe_id, v_account_id, trim(p_login), trim(p_display_name), trim(p_employee_code), p_joining_date, 'active')
    returning * into v_emp;
  exception when unique_violation then
    perform public.app_error(409, 'DUPLICATE', 'That staff code or login is already in use.');
  end;

  update public.accounts set employee_id = v_emp.id where id = v_account_id;
  insert into public.employee_active_periods (employee_id, period_from, period_to)
  values (v_emp.id, p_joining_date, null);

  insert into public.schedule_versions (cafe_id, employee_id, effective_from, effective_to, version)
  values (v_admin.cafe_id, v_emp.id, p_joining_date, null, 1)
  returning id into v_version_id;
  perform public.app_insert_weekdays(v_version_id, p_weekdays);

  perform public.app_audit(v_admin.cafe_id, 'employee-create', v_admin.id, v_emp.id::text,
    format('Created employee %s with login %s.', v_emp.display_name, trim(p_login)));
  return public.app_employee_json(v_emp.id);
end;
$$;

-- NULL arguments mean "unchanged"; a non-empty p_password resets the password.
create function public.app_update_employee(
  p_id uuid,
  p_display_name text default null,
  p_employee_code text default null,
  p_login text default null,
  p_password text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.accounts;
  v_emp public.employees;
  v_acc public.accounts;
  v_errors jsonb := '[]'::jsonb;
begin
  v_admin := public.app_require_admin();
  select * into v_emp from public.employees where id = p_id and cafe_id = v_admin.cafe_id for update;
  if not found then
    perform public.app_error(404, 'NOT_FOUND', 'Employee not found.');
  end if;
  select * into v_acc from public.accounts where id = v_emp.account_id for update;

  if p_employee_code is not null then
    if trim(p_employee_code) = '' then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('field', 'employeeCode', 'message', 'Staff code is required.'));
    elsif exists (select 1 from public.employees
                   where id <> p_id and cafe_id = v_emp.cafe_id
                     and lower(employee_code) = lower(trim(p_employee_code))) then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('field', 'employeeCode', 'message', 'This staff code is already in use.'));
    end if;
  end if;
  if p_login is not null then
    if trim(p_login) = '' then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('field', 'login', 'message', 'Login identifier is required.'));
    elsif exists (select 1 from public.accounts
                   where id <> v_acc.id and lower(login) = lower(trim(p_login))) then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('field', 'login', 'message', 'This login identifier is already in use.'));
    end if;
  end if;
  if p_display_name is not null and trim(p_display_name) = '' then
    v_errors := v_errors || jsonb_build_array(jsonb_build_object('field', 'displayName', 'message', 'Name is required.'));
  end if;
  if coalesce(p_password, '') <> '' then
    v_errors := v_errors || public.app_password_errors(p_password);
  end if;
  if jsonb_array_length(v_errors) > 0 then
    perform public.app_error(422, 'INVALID_INPUT', 'Please correct the highlighted fields.', v_errors);
  end if;

  begin
    update public.employees
       set display_name = coalesce(trim(p_display_name), display_name),
           employee_code = coalesce(trim(p_employee_code), employee_code),
           login = coalesce(trim(p_login), login)
     where id = p_id
     returning * into v_emp;
    update public.accounts
       set display_name = coalesce(trim(p_display_name), display_name),
           login = coalesce(trim(p_login), login)
     where id = v_acc.id;
  exception when unique_violation then
    perform public.app_error(409, 'DUPLICATE', 'That staff code or login is already in use.');
  end;

  if coalesce(p_password, '') <> '' then
    if v_acc.auth_user_id is null then
      update public.accounts set auth_user_id = public.app_create_auth_user(p_password) where id = v_acc.id;
    else
      perform public.app_set_auth_password(v_acc.auth_user_id, p_password);
    end if;
  end if;

  perform public.app_audit(v_admin.cafe_id, 'employee-update', v_admin.id, p_id::text,
    format('Updated employee %s%s.', v_emp.display_name,
           case when coalesce(p_password, '') <> '' then ' (password reset)' else '' end));

  return public.app_employee_json(p_id);
end;
$$;

create function public.app_deactivate_employee(p_id uuid, p_confirm_name text, p_last_working_date date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.accounts;
  v_emp public.employees;
begin
  v_admin := public.app_require_admin();
  select * into v_emp from public.employees where id = p_id and cafe_id = v_admin.cafe_id for update;
  if not found then
    perform public.app_error(404, 'NOT_FOUND', 'Employee not found.');
  end if;
  if trim(coalesce(p_confirm_name, '')) <> v_emp.display_name then
    perform public.app_error(422, 'INVALID_INPUT', 'The confirmation name does not match.',
      jsonb_build_array(jsonb_build_object('field', 'confirmName', 'message', 'Type the employee''s name exactly to confirm.')));
  end if;
  if p_last_working_date is null then
    perform public.app_error(422, 'INVALID_INPUT', 'A last working date is required.',
      jsonb_build_array(jsonb_build_object('field', 'lastWorkingDate', 'message', 'A last working date is required.')));
  end if;

  -- Close the open employment period.
  update public.employee_active_periods
     set period_to = p_last_working_date
   where employee_id = p_id and period_to is null;

  update public.employees set invitation_state = 'deactivated' where id = p_id;
  update public.accounts set login_disabled = true where id = v_emp.account_id;

  -- Drop later shifts that have not started and have no punches.
  delete from public.shifts s
   where s.employee_id = p_id
     and s.work_date > p_last_working_date
     and (s.expected_start is null or s.expected_start > now())
     and not exists (select 1 from public.punches p where p.shift_id = s.id);

  perform public.app_audit(v_admin.cafe_id, 'employee-deactivate', v_admin.id, p_id::text,
    format('Deactivated %s as of %s.', v_emp.display_name, p_last_working_date));
  return public.app_employee_json(p_id);
end;
$$;

create function public.app_reactivate_employee(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.accounts;
  v_emp public.employees;
  v_tz text;
begin
  v_admin := public.app_require_admin();
  select * into v_emp from public.employees where id = p_id and cafe_id = v_admin.cafe_id for update;
  if not found then
    perform public.app_error(404, 'NOT_FOUND', 'Employee not found.');
  end if;
  if v_emp.invitation_state <> 'deactivated' then
    perform public.app_error(409, 'ALREADY_ACTIVE', 'This employee is already active.');
  end if;
  select time_zone into v_tz from public.cafes where id = v_admin.cafe_id;

  insert into public.employee_active_periods (employee_id, period_from, period_to)
  values (p_id, (now() at time zone v_tz)::date, null);
  update public.employees set invitation_state = 'active' where id = p_id;
  -- Keep the existing login and password; just re-enable sign-in.
  update public.accounts set login_disabled = false where id = v_emp.account_id;

  perform public.app_audit(v_admin.cafe_id, 'employee-reactivate', v_admin.id, p_id::text,
    format('Reactivated %s.', v_emp.display_name));
  return public.app_employee_json(p_id);
end;
$$;

create function public.app_set_schedule(p_employee_id uuid, p_effective_from date, p_weekdays jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.accounts;
  v_emp public.employees;
  v_prev public.schedule_versions;
  v_new public.schedule_versions;
begin
  v_admin := public.app_require_admin();
  select * into v_emp from public.employees where id = p_employee_id and cafe_id = v_admin.cafe_id for update;
  if not found then
    perform public.app_error(404, 'NOT_FOUND', 'Employee not found.');
  end if;
  if p_effective_from is null then
    perform public.app_error(422, 'INVALID_INPUT', 'An effective date is required.');
  end if;
  if p_weekdays is null or jsonb_typeof(p_weekdays) <> 'array' or jsonb_array_length(p_weekdays) <> 7 then
    perform public.app_error(422, 'INVALID_INPUT', 'Exactly seven days are required.');
  end if;

  select * into v_prev from public.schedule_versions
   where employee_id = p_employee_id
   order by effective_from desc, version desc
   limit 1;
  if found and v_prev.effective_to is null then
    update public.schedule_versions set effective_to = p_effective_from - 1 where id = v_prev.id;
  end if;

  insert into public.schedule_versions (cafe_id, employee_id, effective_from, effective_to, version)
  values (v_admin.cafe_id, p_employee_id, p_effective_from, null, coalesce(v_prev.version, 0) + 1)
  returning * into v_new;
  perform public.app_insert_weekdays(v_new.id, p_weekdays);

  perform public.app_audit(v_admin.cafe_id, 'employee-update', v_admin.id, p_employee_id::text,
    format('Updated schedule for %s.', v_emp.display_name));
  return public.app_schedule_json(v_new.id);
end;
$$;

-- -----------------------------------------------------------------------------
-- Roster (admin)
-- -----------------------------------------------------------------------------

create function public.app_save_roster_exception(
  p_employee_id uuid,
  p_date date,
  p_planned_day_type text,
  p_start_time text default null,
  p_end_time text default null,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.accounts;
  v_tz text;
  v_existing public.shifts;
  v_overnight boolean := false;
  v_start timestamptz;
  v_end timestamptz;
begin
  v_admin := public.app_require_admin();
  if not exists (select 1 from public.employees where id = p_employee_id and cafe_id = v_admin.cafe_id) then
    perform public.app_error(404, 'NOT_FOUND', 'Employee not found.');
  end if;
  if p_date is null then
    perform public.app_error(422, 'INVALID_INPUT', 'A date is required.');
  end if;
  if p_planned_day_type not in ('working', 'weeklyOff') then
    perform public.app_error(422, 'INVALID_INPUT', 'Choose a working day or a weekly off.');
  end if;
  select time_zone into v_tz from public.cafes where id = v_admin.cafe_id;

  if p_planned_day_type = 'working' then
    if not public.app_valid_hhmm(p_start_time) or not public.app_valid_hhmm(p_end_time) then
      perform public.app_error(422, 'INVALID_INPUT', 'Valid start and end times are required.');
    end if;
    if p_start_time = p_end_time then
      perform public.app_error(422, 'INVALID_INPUT', 'Start and end times cannot be equal.');
    end if;
    v_overnight := p_end_time <= p_start_time;
    v_start := public.app_local_instant(p_date, p_start_time, v_tz);
    v_end := public.app_local_instant(p_date, p_end_time, v_tz, v_overnight);
  end if;

  select * into v_existing from public.shifts
   where employee_id = p_employee_id and work_date = p_date
   for update;
  if found then
    if v_existing.expected_start is not null and v_existing.expected_start <= now() then
      perform public.app_error(409, 'SHIFT_STARTED', 'This shift has already started and is frozen.');
    end if;
    update public.shifts
       set planned_day_type = p_planned_day_type,
           expected_start = v_start,
           expected_end = v_end,
           overnight = v_overnight,
           override_reason = coalesce(p_reason, ''),
           published = false
     where id = v_existing.id;
  else
    insert into public.shifts (cafe_id, employee_id, work_date, planned_day_type, expected_start, expected_end,
                               overnight, schedule_version_id, override_reason, published)
    values (v_admin.cafe_id, p_employee_id, p_date, p_planned_day_type, v_start, v_end,
            v_overnight, null, coalesce(p_reason, ''), false);
  end if;
end;
$$;

create function public.app_publish_roster(p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.accounts;
  v_tz text;
  v_emp public.employees;
  v_date date;
  v_existing public.shifts;
  v_sched public.schedule_versions;
  v_plan public.schedule_weekdays;
  v_type text;
  v_start timestamptz;
  v_end timestamptz;
  v_overnight boolean;
  v_sched_id uuid;
  v_reason text;
  v_affected integer := 0;
  v_created integer := 0;
  v_updated integer := 0;
  v_frozen integer := 0;
begin
  v_admin := public.app_require_admin();
  if p_from is null or p_to is null or p_from > p_to then
    perform public.app_error(422, 'INVALID_INPUT', 'Choose a valid date range.');
  end if;
  if p_to - p_from > 92 then
    perform public.app_error(422, 'INVALID_INPUT', 'Publish at most three months at a time.');
  end if;
  select time_zone into v_tz from public.cafes where id = v_admin.cafe_id;

  for v_emp in
    select * from public.employees e
     where e.cafe_id = v_admin.cafe_id
       and exists (
         select 1 from public.employee_active_periods p
          where p.employee_id = e.id
            and p.period_from <= p_to
            and (p.period_to is null or p.period_to >= p_from))
  loop
    for v_date in select d::date from generate_series(p_from, p_to, interval '1 day') as g(d) loop
      continue when not public.app_is_active_on(v_emp.id, v_date);

      select * into v_existing from public.shifts
       where employee_id = v_emp.id and work_date = v_date
       for update;

      v_type := null; v_start := null; v_end := null; v_overnight := false;
      v_sched_id := null; v_reason := null;

      if found and v_existing.override_reason is not null then
        -- A date override wins over the recurring rule.
        v_type := v_existing.planned_day_type;
        v_start := v_existing.expected_start;
        v_end := v_existing.expected_end;
        v_overnight := v_existing.overnight;
        v_reason := v_existing.override_reason;
      else
        select * into v_sched from public.schedule_versions
         where employee_id = v_emp.id
           and effective_from <= v_date
           and (effective_to is null or effective_to >= v_date)
         order by effective_from desc, version desc
         limit 1;
        if v_sched.id is null then
          v_type := 'unscheduled';
        else
          v_sched_id := v_sched.id;
          select * into v_plan
            from public.schedule_weekdays w
           where w.schedule_version_id = v_sched.id
             and w.weekday = extract(dow from v_date)::smallint;
          if not found then
            v_type := 'unscheduled';
          elsif v_plan.weekly_off then
            v_type := 'weeklyOff';
          else
            v_type := 'working';
            if public.app_valid_hhmm(v_plan.start_time) and public.app_valid_hhmm(v_plan.end_time) then
              v_overnight := v_plan.overnight or v_plan.end_time <= v_plan.start_time;
              v_start := public.app_local_instant(v_date, v_plan.start_time, v_tz);
              v_end := public.app_local_instant(v_date, v_plan.end_time, v_tz, v_overnight);
            end if;
          end if;
        end if;
      end if;

      -- Never turn missing configuration into an absence.
      continue when v_type = 'unscheduled';

      if v_existing.id is not null then
        if v_existing.expected_start is not null and v_existing.expected_start <= now() then
          v_frozen := v_frozen + 1;
          continue;
        end if;
        update public.shifts
           set planned_day_type = v_type,
               expected_start = v_start,
               expected_end = v_end,
               overnight = v_overnight,
               schedule_version_id = v_sched_id,
               override_reason = v_reason,
               published = true
         where id = v_existing.id;
        v_updated := v_updated + 1;
      else
        insert into public.shifts (cafe_id, employee_id, work_date, planned_day_type, expected_start, expected_end,
                                   overnight, schedule_version_id, override_reason, published)
        values (v_admin.cafe_id, v_emp.id, v_date, v_type, v_start, v_end,
                v_overnight, v_sched_id, v_reason, true);
        v_created := v_created + 1;
      end if;
      v_affected := v_affected + 1;
    end loop;
  end loop;

  perform public.app_audit(v_admin.cafe_id, 'roster-publish', v_admin.id, null,
    format('Published roster %s..%s (%s shifts).', p_from, p_to, v_affected));
  return jsonb_build_object(
    'affected', v_affected, 'created', v_created, 'updated', v_updated,
    'skippedFrozen', v_frozen, 'errors', '[]'::jsonb);
end;
$$;

-- -----------------------------------------------------------------------------
-- Evidence + punches (employee)
-- -----------------------------------------------------------------------------

-- Register a selfie the employee just uploaded to evidence/<employee_id>/...
-- and return a single-use token valid for 10 minutes.
create function public.app_capture_evidence(p_shift_id uuid, p_storage_path text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_emp public.employees;
  v_obj record;
  v_size integer;
  v_evidence_id uuid;
  v_token text;
  v_expires timestamptz := now() + interval '10 minutes';
begin
  v_emp := public.app_require_employee();
  if not exists (select 1 from public.shifts where id = p_shift_id and employee_id = v_emp.id) then
    perform public.app_error(403, 'NOT_YOUR_SHIFT', 'This shift is not yours.');
  end if;
  if p_storage_path is null
     or position('..' in p_storage_path) > 0
     or split_part(p_storage_path, '/', 1) <> v_emp.id::text then
    perform public.app_error(403, 'EVIDENCE_PATH', 'Invalid evidence upload.');
  end if;

  select o.name, o.metadata into v_obj
    from storage.objects o
   where o.bucket_id = 'evidence' and o.name = p_storage_path;
  if not found then
    perform public.app_error(422, 'EVIDENCE_MISSING', 'The photo did not upload. Please retake it.');
  end if;
  v_size := coalesce((v_obj.metadata ->> 'size')::integer, 0);
  if v_size <= 0 or v_size > 5242880 then
    perform public.app_error(422, 'EVIDENCE_SIZE', 'Image exceeds the 5 MB limit.');
  end if;

  begin
    insert into public.evidence (cafe_id, employee_id, shift_id, bucket, object_key, mime_type, byte_size)
    values (v_emp.cafe_id, v_emp.id, p_shift_id, 'evidence', p_storage_path,
            coalesce(v_obj.metadata ->> 'mimetype', 'image/jpeg'), v_size)
    returning id into v_evidence_id;
  exception when unique_violation then
    perform public.app_error(409, 'EVIDENCE_USED', 'This photo was already submitted. Please retake it.');
  end;

  v_token := public.app_new_token();
  insert into public.evidence_tokens (token, cafe_id, evidence_id, employee_id, shift_id, expires_at)
  values (v_token, v_emp.cafe_id, v_evidence_id, v_emp.id, p_shift_id, v_expires);

  return jsonb_build_object('evidence_token', v_token, 'expires_at', v_expires);
end;
$$;

create function public.app_create_punch(
  p_shift_id uuid,
  p_direction text,
  p_idempotency_key text,
  p_evidence_token text default null,
  p_latitude double precision default null,
  p_longitude double precision default null,
  p_accuracy double precision default null,
  p_location_capture_time timestamptz default null,
  p_location_unavailable boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_emp public.employees;
  v_cafe public.cafes;
  v_shift public.shifts;
  v_prior public.punches;
  v_in public.punches;
  v_out public.punches;
  v_token public.evidence_tokens;
  v_evidence_id uuid;
  v_verification text;
  v_lat double precision;
  v_lng double precision;
  v_acc double precision;
  v_loc_time timestamptz;
  v_now timestamptz := now();
  v_punch_id uuid;
begin
  v_emp := public.app_require_employee();
  if p_direction is null or p_direction not in ('in', 'out') then
    perform public.app_error(422, 'INVALID_INPUT', 'Unknown punch direction.');
  end if;
  if coalesce(trim(p_idempotency_key), '') = '' then
    perform public.app_error(422, 'INVALID_INPUT', 'A request key is required.');
  end if;

  -- Serialize punches per employee (one open session, idempotent replays).
  perform 1 from public.employees where id = v_emp.id for update;

  select * into v_prior from public.punches where request_key = p_idempotency_key;
  if found then
    if v_prior.employee_id <> v_emp.id or v_prior.shift_id <> p_shift_id or v_prior.direction <> p_direction then
      perform public.app_error(409, 'IDEMPOTENCY_CONFLICT', 'This request key was used with different input.');
    end if;
    return jsonb_build_object('punch_id', v_prior.id, 'replayed', true);
  end if;

  select * into v_shift from public.shifts where id = p_shift_id and employee_id = v_emp.id for update;
  if not found then
    perform public.app_error(403, 'NOT_YOUR_SHIFT', 'This shift is not yours.');
  end if;
  if not v_shift.published then
    perform public.app_error(409, 'NOT_PUBLISHED', 'This shift has not been published yet.');
  end if;
  if v_shift.leave_marked_at is not null then
    perform public.app_error(409, 'ON_LEAVE', 'You are marked on leave for this shift.');
  end if;
  if v_shift.planned_day_type <> 'working' then
    perform public.app_error(409, 'NOT_WORKING', 'No punch is required on this day.');
  end if;
  if v_shift.expected_start is null or v_shift.expected_end is null then
    perform public.app_error(409, 'NO_TIMES', 'This shift has no scheduled times.');
  end if;

  select * into v_in from public.punches
   where shift_id = v_shift.id and direction = 'in' order by server_time desc limit 1;
  select * into v_out from public.punches
   where shift_id = v_shift.id and direction = 'out' order by server_time desc limit 1;

  if p_direction = 'in' then
    if v_in.id is not null then
      perform public.app_error(409, 'ALREADY_IN', 'You have already punched in for this shift.');
    end if;
    if exists (
      select 1 from public.shifts s
       where s.employee_id = v_emp.id and s.id <> v_shift.id
         and exists (select 1 from public.punches p where p.shift_id = s.id and p.direction = 'in')
         and not exists (select 1 from public.punches p where p.shift_id = s.id and p.direction = 'out')
    ) then
      perform public.app_error(409, 'OPEN_SESSION', 'Finish your open shift before punching in again.');
    end if;
    -- Entry window: opens 60 minutes before start, closes at scheduled end.
    if v_now < v_shift.expected_start - interval '60 minutes' then
      perform public.app_error(422, 'TOO_EARLY', 'Too early to punch in. The window opens 60 minutes before your start.');
    end if;
    if v_now > v_shift.expected_end then
      perform public.app_error(409, 'WINDOW_CLOSED', 'The entry window has closed. Ask your manager to add this punch.');
    end if;
  else
    if v_in.id is null then
      perform public.app_error(409, 'NO_ENTRY', 'You must punch in before punching out.');
    end if;
    if v_out.id is not null then
      perform public.app_error(409, 'ALREADY_OUT', 'You have already punched out for this shift.');
    end if;
    -- Exit allowed up to 12 hours after scheduled end.
    if v_now > v_shift.expected_end + interval '12 hours' then
      perform public.app_error(409, 'WINDOW_CLOSED', 'The exit window has closed. Ask your manager to correct this record.');
    end if;
  end if;

  select * into v_cafe from public.cafes where id = v_emp.cafe_id;

  if v_cafe.require_selfie then
    if coalesce(p_evidence_token, '') = '' then
      perform public.app_error(422, 'EVIDENCE_REQUIRED', 'A selfie is required for this punch.');
    end if;
    select * into v_token from public.evidence_tokens where token = p_evidence_token for update;
    if not found or v_token.used or v_token.expires_at < v_now then
      perform public.app_error(422, 'EVIDENCE_EXPIRED', 'Evidence expired. Please retake the photo.');
    end if;
    if v_token.employee_id <> v_emp.id or v_token.shift_id <> v_shift.id then
      perform public.app_error(403, 'EVIDENCE_MISMATCH', 'Evidence does not match this shift.');
    end if;
    update public.evidence_tokens set used = true where token = v_token.token;
    v_evidence_id := v_token.evidence_id;
  end if;

  -- Location never blocks on distance, but when recording is on a position is required.
  if not v_cafe.location_recording_enabled then
    v_verification := 'location-off';
  elsif p_latitude is not null and p_longitude is not null and not coalesce(p_location_unavailable, false) then
    if p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
      perform public.app_error(422, 'INVALID_INPUT', 'The reported location is invalid.');
    end if;
    v_verification := 'verified';
    v_lat := p_latitude;
    v_lng := p_longitude;
    v_acc := greatest(coalesce(p_accuracy, 0), 0);
    v_loc_time := p_location_capture_time;
  else
    perform public.app_error(422, 'LOCATION_REQUIRED',
      'Location is required for this punch. Enable location access and try again.',
      jsonb_build_array(jsonb_build_object('field', 'location', 'message', 'Location access is required to punch.')));
  end if;

  insert into public.punches (cafe_id, shift_id, employee_id, direction, server_time, actor, request_key,
                              verification_outcome, policy_version, evidence_ref,
                              latitude, longitude, accuracy, location_capture_time, adjusted)
  values (v_emp.cafe_id, v_shift.id, v_emp.id, p_direction, v_now, v_emp.account_id, p_idempotency_key,
          v_verification, v_cafe.policy_version, v_evidence_id,
          v_lat, v_lng, v_acc, v_loc_time, false)
  returning id into v_punch_id;

  return jsonb_build_object('punch_id', v_punch_id, 'replayed', false);
end;
$$;

-- -----------------------------------------------------------------------------
-- Leave (employee)
-- -----------------------------------------------------------------------------

create function public.app_mark_leave(p_shift_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_emp public.employees;
  v_shift public.shifts;
begin
  v_emp := public.app_require_employee();
  select * into v_shift from public.shifts where id = p_shift_id for update;
  if not found then
    perform public.app_error(404, 'NOT_FOUND', 'Shift not found.');
  end if;
  if v_shift.employee_id <> v_emp.id then
    perform public.app_error(403, 'NOT_YOUR_SHIFT', 'This shift is not yours.');
  end if;
  if v_shift.leave_marked_at is not null then
    perform public.app_error(409, 'ALREADY_ON_LEAVE', 'Already marked on leave.');
  end if;
  if v_shift.planned_day_type <> 'working' then
    perform public.app_error(409, 'LEAVE_NOT_ALLOWED', 'Leave is only available on working days.');
  end if;
  if not v_shift.published then
    perform public.app_error(409, 'LEAVE_NOT_ALLOWED', 'Shift is not published.');
  end if;
  if exists (select 1 from public.punches where shift_id = v_shift.id) then
    perform public.app_error(409, 'LEAVE_NOT_ALLOWED', 'A punch already exists for this shift.');
  end if;
  if v_shift.expected_end is null or now() > v_shift.expected_end then
    perform public.app_error(409, 'LEAVE_NOT_ALLOWED', 'The shift has already ended.');
  end if;

  update public.shifts set leave_marked_at = now(), leave_marked_by = v_emp.account_id where id = v_shift.id;
  perform public.app_audit(v_emp.cafe_id, 'leave-mark', v_emp.account_id, v_shift.id::text,
    format('Marked leave on %s.', v_shift.work_date));
end;
$$;

create function public.app_undo_leave(p_shift_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_emp public.employees;
  v_shift public.shifts;
begin
  v_emp := public.app_require_employee();
  select * into v_shift from public.shifts where id = p_shift_id for update;
  if not found then
    perform public.app_error(404, 'NOT_FOUND', 'Shift not found.');
  end if;
  if v_shift.employee_id <> v_emp.id then
    perform public.app_error(403, 'NOT_YOUR_SHIFT', 'This shift is not yours.');
  end if;
  if v_shift.leave_marked_at is null then
    perform public.app_error(409, 'NOT_ON_LEAVE', 'This shift is not marked on leave.');
  end if;
  if v_shift.planned_day_type <> 'working' or not v_shift.published
     or v_shift.expected_end is null or now() > v_shift.expected_end then
    perform public.app_error(409, 'UNDO_NOT_ALLOWED', 'Shift has ended.');
  end if;

  update public.shifts set leave_marked_at = null, leave_marked_by = null where id = v_shift.id;
  perform public.app_audit(v_emp.cafe_id, 'leave-undo', v_emp.account_id, v_shift.id::text,
    format('Undid leave on %s.', v_shift.work_date));
end;
$$;

-- -----------------------------------------------------------------------------
-- Attendance corrections + evidence access (admin)
-- -----------------------------------------------------------------------------

-- p_changes: [{ "action": "add"|"edit"|"remove", "direction": "in"|"out",
--               "time": "HH:mm", "punchId": uuid }]
-- All changes apply atomically; any invalid change rolls back the whole set.
create function public.app_add_adjustment(p_shift_id uuid, p_reason text, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.accounts;
  v_cafe public.cafes;
  v_shift public.shifts;
  v_change jsonb;
  v_action text;
  v_direction text;
  v_time text;
  v_punch public.punches;
  v_instant timestamptz;
  v_new_id uuid;
  v_in public.punches;
  v_out public.punches;
begin
  v_admin := public.app_require_admin();
  select * into v_shift from public.shifts where id = p_shift_id and cafe_id = v_admin.cafe_id for update;
  if not found then
    perform public.app_error(404, 'NOT_FOUND', 'Shift not found.');
  end if;
  if coalesce(trim(p_reason), '') = '' then
    perform public.app_error(422, 'INVALID_INPUT', 'A reason is required.',
      jsonb_build_array(jsonb_build_object('field', 'reason', 'message', 'A reason is required.')));
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) = 0 then
    perform public.app_error(422, 'INVALID_INPUT', 'No changes to apply.');
  end if;
  select * into v_cafe from public.cafes where id = v_admin.cafe_id;

  for v_change in select c.item from jsonb_array_elements(p_changes) as c(item) loop
    v_action := v_change ->> 'action';
    v_direction := v_change ->> 'direction';
    v_time := v_change ->> 'time';

    if v_action in ('edit', 'remove') then
      select * into v_punch from public.punches
       where id = (v_change ->> 'punchId')::uuid and shift_id = v_shift.id;
      if not found then
        perform public.app_error(404, 'PUNCH_NOT_FOUND', 'Punch not found.');
      end if;
    end if;

    if v_action = 'remove' then
      insert into public.adjustments (cafe_id, shift_id, affected_punch_id, field, original_value,
                                      replacement_value, reason, actor)
      values (v_cafe.id, v_shift.id, v_punch.id, 'removed', public.app_local_hhmm(v_punch.server_time, v_cafe.time_zone),
              null, trim(p_reason), v_admin.id);
      delete from public.punches where id = v_punch.id;

    elsif v_action in ('edit', 'add') then
      if v_direction is null or v_direction not in ('in', 'out') then
        perform public.app_error(422, 'INVALID_INPUT', 'Unknown punch direction.');
      end if;
      if not public.app_valid_hhmm(v_time) then
        perform public.app_error(422, 'INVALID_INPUT', 'A valid time is required.');
      end if;
      v_instant := public.app_local_instant(v_shift.work_date, v_time, v_cafe.time_zone,
                                            v_shift.overnight and v_direction = 'out');
      if v_instant > now() then
        perform public.app_error(422, 'INVALID_INPUT', 'Times cannot be in the future.');
      end if;

      if v_action = 'edit' then
        insert into public.adjustments (cafe_id, shift_id, affected_punch_id, field, original_value,
                                        replacement_value, reason, actor)
        values (v_cafe.id, v_shift.id, v_punch.id, 'serverTime',
                public.app_local_hhmm(v_punch.server_time, v_cafe.time_zone), v_time, trim(p_reason), v_admin.id);
        update public.punches set server_time = v_instant, adjusted = true where id = v_punch.id;
      else
        insert into public.punches (cafe_id, shift_id, employee_id, direction, server_time, actor, request_key,
                                    verification_outcome, policy_version, evidence_ref, adjusted)
        values (v_cafe.id, v_shift.id, v_shift.employee_id, v_direction, v_instant, v_admin.id,
                public.app_new_token(), 'no-evidence', v_cafe.policy_version, null, true)
        returning id into v_new_id;
        insert into public.adjustments (cafe_id, shift_id, affected_punch_id, field, original_value,
                                        replacement_value, reason, actor)
        values (v_cafe.id, v_shift.id, v_new_id, 'added', null, v_time, trim(p_reason), v_admin.id);
      end if;
    else
      perform public.app_error(422, 'INVALID_INPUT', 'Unknown adjustment action.');
    end if;
  end loop;

  -- The resulting pair must be ordered: an exit cannot precede the entry.
  select * into v_in from public.punches
   where shift_id = v_shift.id and direction = 'in' order by server_time desc limit 1;
  select * into v_out from public.punches
   where shift_id = v_shift.id and direction = 'out' order by server_time desc limit 1;
  if v_in.id is not null and v_out.id is not null and v_out.server_time < v_in.server_time then
    perform public.app_error(422, 'INVALID_INPUT', 'An exit cannot be before the entry.');
  end if;

  perform public.app_audit(v_cafe.id, 'attendance-adjust', v_admin.id, v_shift.id::text,
    format('Adjusted %s: %s', v_shift.work_date, trim(p_reason)));
end;
$$;

create function public.app_request_evidence_access(p_evidence_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.accounts;
  v_token text := public.app_new_token();
  v_expires timestamptz := now() + interval '5 minutes';
begin
  v_admin := public.app_require_admin();
  if not exists (select 1 from public.evidence where id = p_evidence_id and cafe_id = v_admin.cafe_id) then
    perform public.app_error(404, 'NOT_FOUND', 'Evidence not found.');
  end if;
  insert into public.evidence_access_tokens (token, cafe_id, evidence_id, created_by, expires_at)
  values (v_token, v_admin.cafe_id, p_evidence_id, v_admin.id, v_expires);
  perform public.app_audit(v_admin.cafe_id, 'evidence-access', v_admin.id, p_evidence_id::text,
    'Issued an expiring evidence access link.');
  return jsonb_build_object('access_token', v_token, 'expires_at', v_expires);
end;
$$;

-- Consume a single-use evidence link. Returns the photo's storage path and the
-- location captured with its punch; the client then makes a short signed URL.
create function public.app_open_evidence(p_access_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.accounts;
  v_token public.evidence_access_tokens;
  v_evidence public.evidence;
  v_punch public.punches;
  v_tz text;
begin
  v_admin := public.app_require_admin();
  select * into v_token from public.evidence_access_tokens
   where token = p_access_token and cafe_id = v_admin.cafe_id
   for update;
  if not found or v_token.used or v_token.expires_at < now() then
    perform public.app_error(410, 'EVIDENCE_LINK_EXPIRED', 'This evidence link has expired.');
  end if;
  update public.evidence_access_tokens set used = true where token = v_token.token;

  select * into v_evidence from public.evidence where id = v_token.evidence_id;
  select * into v_punch from public.punches where evidence_ref = v_evidence.id order by server_time limit 1;
  select time_zone into v_tz from public.cafes where id = v_admin.cafe_id;

  return jsonb_build_object(
    'evidence', to_jsonb(v_evidence),
    'time_zone', v_tz,
    'punch', case when v_punch.id is null then null else jsonb_build_object(
      'verification_outcome', v_punch.verification_outcome,
      'server_time', v_punch.server_time,
      'latitude', v_punch.latitude,
      'longitude', v_punch.longitude,
      'accuracy', v_punch.accuracy,
      'location_capture_time', v_punch.location_capture_time) end
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Settings + reports (admin)
-- -----------------------------------------------------------------------------

create function public.app_update_settings(
  p_name text default null,
  p_time_zone text default null,
  p_location_recording_enabled boolean default null,
  p_require_selfie boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.accounts;
  v_cafe public.cafes;
  v_changes text[] := array[]::text[];
begin
  v_admin := public.app_require_admin();
  select * into v_cafe from public.cafes where id = v_admin.cafe_id for update;

  if p_name is not null and trim(p_name) <> '' and trim(p_name) <> v_cafe.name then
    v_changes := v_changes || format('name -> %s', trim(p_name));
    v_cafe.name := trim(p_name);
  end if;
  if p_time_zone is not null and trim(p_time_zone) <> '' and trim(p_time_zone) <> v_cafe.time_zone then
    if not public.app_valid_time_zone(trim(p_time_zone)) then
      perform public.app_error(422, 'INVALID_INPUT', 'Choose a valid time zone.',
        jsonb_build_array(jsonb_build_object('field', 'timeZone', 'message', 'Choose a valid time zone.')));
    end if;
    v_changes := v_changes || format('time zone -> %s', trim(p_time_zone));
    v_cafe.time_zone := trim(p_time_zone);
  end if;
  if p_location_recording_enabled is not null and p_location_recording_enabled <> v_cafe.location_recording_enabled then
    v_changes := v_changes || format('location recording -> %s', case when p_location_recording_enabled then 'on' else 'off' end);
    v_cafe.location_recording_enabled := p_location_recording_enabled;
  end if;
  if p_require_selfie is not null and p_require_selfie <> v_cafe.require_selfie then
    v_changes := v_changes || format('selfie requirement -> %s', case when p_require_selfie then 'on' else 'off' end);
    v_cafe.require_selfie := p_require_selfie;
  end if;

  if cardinality(v_changes) > 0 then
    update public.cafes
       set name = v_cafe.name,
           time_zone = v_cafe.time_zone,
           location_recording_enabled = v_cafe.location_recording_enabled,
           require_selfie = v_cafe.require_selfie,
           policy_version = policy_version + 1
     where id = v_cafe.id
     returning * into v_cafe;
    perform public.app_audit(v_cafe.id, 'setting-change', v_admin.id, v_cafe.id::text,
      format('Settings changed: %s.', array_to_string(v_changes, ', ')));
  end if;
  return to_jsonb(v_cafe);
end;
$$;

create function public.app_log_report_export(p_month text, p_kind text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.accounts;
begin
  v_admin := public.app_require_admin();
  if p_month is null or p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' or p_kind not in ('summary', 'daily') then
    perform public.app_error(422, 'INVALID_INPUT', 'Invalid export request.');
  end if;
  perform public.app_audit(v_admin.cafe_id, 'report-export', v_admin.id, null,
    format('Exported %s CSV for %s.', p_kind, p_month));
end;
$$;

-- -----------------------------------------------------------------------------
-- Row-level security (reads only; writes go through the functions above)
-- -----------------------------------------------------------------------------

alter table public.cafes enable row level security;
alter table public.accounts enable row level security;
alter table public.employees enable row level security;
alter table public.employee_active_periods enable row level security;
alter table public.schedule_versions enable row level security;
alter table public.schedule_weekdays enable row level security;
alter table public.shifts enable row level security;
alter table public.punches enable row level security;
alter table public.adjustments enable row level security;
alter table public.audit_entries enable row level security;
alter table public.evidence enable row level security;
alter table public.evidence_tokens enable row level security;
alter table public.evidence_access_tokens enable row level security;

create policy cafes_select on public.cafes for select to authenticated
  using (id = (select public.app_cafe_id()));

create policy accounts_select on public.accounts for select to authenticated
  using (cafe_id = (select public.app_cafe_id())
         and ((select public.app_is_admin()) or auth_user_id = (select auth.uid())));

create policy employees_select on public.employees for select to authenticated
  using (cafe_id = (select public.app_cafe_id())
         and ((select public.app_is_admin()) or id = (select public.app_employee_id())));

create policy employee_active_periods_select on public.employee_active_periods for select to authenticated
  using ((select public.app_is_admin()) or employee_id = (select public.app_employee_id()));

create policy schedule_versions_select on public.schedule_versions for select to authenticated
  using (cafe_id = (select public.app_cafe_id())
         and ((select public.app_is_admin()) or employee_id = (select public.app_employee_id())));

-- Visible exactly when the parent schedule version is (its own RLS applies).
create policy schedule_weekdays_select on public.schedule_weekdays for select to authenticated
  using (exists (select 1 from public.schedule_versions v where v.id = schedule_version_id));

create policy shifts_select on public.shifts for select to authenticated
  using (cafe_id = (select public.app_cafe_id())
         and ((select public.app_is_admin())
              or (employee_id = (select public.app_employee_id()) and published)));

create policy punches_select on public.punches for select to authenticated
  using (cafe_id = (select public.app_cafe_id())
         and ((select public.app_is_admin()) or employee_id = (select public.app_employee_id())));

create policy adjustments_select on public.adjustments for select to authenticated
  using (cafe_id = (select public.app_cafe_id()) and (select public.app_is_admin()));

create policy audit_entries_select on public.audit_entries for select to authenticated
  using (cafe_id = (select public.app_cafe_id()) and (select public.app_is_admin()));

create policy evidence_select on public.evidence for select to authenticated
  using (cafe_id = (select public.app_cafe_id()) and (select public.app_is_admin()));

-- evidence_tokens / evidence_access_tokens: no policies → no client access.

-- -----------------------------------------------------------------------------
-- Privileges
-- -----------------------------------------------------------------------------

revoke all on table
  public.cafes, public.accounts, public.employees, public.employee_active_periods, public.schedule_versions,
  public.schedule_weekdays, public.shifts, public.punches, public.adjustments, public.audit_entries,
  public.evidence, public.evidence_tokens, public.evidence_access_tokens
from anon, authenticated;

grant select on table
  public.cafes, public.accounts, public.employees, public.employee_active_periods, public.schedule_versions,
  public.schedule_weekdays, public.shifts, public.adjustments, public.audit_entries, public.evidence
to authenticated;

-- Punch coordinates and request keys are not readable by clients.
grant select (id, cafe_id, shift_id, employee_id, direction, server_time, actor,
              verification_outcome, policy_version, evidence_ref, adjusted, created_at)
  on public.punches to authenticated;

do $$
declare
  r record;
begin
  -- Lock down every app_* function, then grant back only the public API.
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname like 'app\_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
  end loop;

  for r in
    select p.oid::regprocedure as sig, p.proname
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname = any (array[
         'app_login_email',
         'app_cafe_id', 'app_is_admin', 'app_employee_id', 'app_me',
         'app_create_employee', 'app_update_employee', 'app_deactivate_employee',
         'app_reactivate_employee', 'app_set_schedule',
         'app_save_roster_exception', 'app_publish_roster',
         'app_capture_evidence', 'app_create_punch', 'app_mark_leave', 'app_undo_leave',
         'app_add_adjustment', 'app_request_evidence_access', 'app_open_evidence',
         'app_update_settings', 'app_log_report_export'])
  loop
    execute format('grant execute on function %s to authenticated', r.sig);
    if r.proname = 'app_login_email' then
      execute format('grant execute on function %s to anon', r.sig);
    end if;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Storage: private selfie bucket
-- -----------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('evidence', 'evidence', false, 5242880, array['image/jpeg'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists evidence_employee_upload on storage.objects;
drop policy if exists evidence_admin_read on storage.objects;

-- Employees upload only into evidence/<their employee id>/...; no overwrite or delete.
create policy evidence_employee_upload on storage.objects for insert to authenticated
  with check (
    bucket_id = 'evidence'
    and (storage.foldername(name))[1] = (select public.app_employee_id())::text
  );

-- Only the admin can read selfies (used to mint short-lived signed URLs).
create policy evidence_admin_read on storage.objects for select to authenticated
  using (bucket_id = 'evidence' and (select public.app_is_admin()));

commit;
