-- Punch-in window now opens at 06:00 cafe-local time on the shift's work date,
-- or 60 minutes before the scheduled start if that is earlier. This lets staff
-- called in early punch in even when the roster hasn't been updated. The window
-- still closes at the scheduled end. Mirrors src/lib/domain/punchRules.ts.

create or replace function public.app_create_punch(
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
  v_opens_at timestamptz;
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

  select * into v_cafe from public.cafes where id = v_emp.cafe_id;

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
    -- Entry window: opens at 06:00 cafe-local on the work date, or 60 minutes
    -- before start if that is earlier; closes at scheduled end.
    v_opens_at := least(
      v_shift.expected_start - interval '60 minutes',
      (v_shift.work_date + time '06:00') at time zone v_cafe.time_zone
    );
    if v_now < v_opens_at then
      perform public.app_error(422, 'TOO_EARLY',
        format('Too early to punch in. Punch-in opens at %s.',
               to_char(v_opens_at at time zone v_cafe.time_zone, 'HH24:MI')));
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
