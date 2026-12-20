-- ============================================================================
-- BloodBridge Transport Coordination Schema
-- Includes:
--   1. transport_rate_cards (configurable sample rate cards for Ola / Uber)
--   2. transport_requests (cab fare quotes, approvals, screenshots, status history)
--   3. donor_carpools & donor_carpool_members (separate donor carpool matching)
--   4. Validated SECURITY DEFINER RPCs (no donor self-approval, strict transitions)
--   5. Row Level Security (RLS) & Private Storage Bucket policies
--   6. Supabase Realtime publication
--
-- Run in Supabase Dashboard > SQL Editor after unified_schema.sql.
-- ============================================================================

-- 1. CONFIGURABLE RATE CARDS (editable in Supabase without changing React code)
create table if not exists public.transport_rate_cards (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('ola', 'uber')),
  vehicle_category text not null,
  display_name text not null,
  base_fare numeric(10, 2) not null check (base_fare >= 0),
  rate_per_km numeric(10, 2) not null check (rate_per_km >= 0),
  rate_per_min numeric(10, 2) not null check (rate_per_min >= 0),
  additional_charges numeric(10, 2) not null default 0 check (additional_charges >= 0),
  range_variance_pct numeric(5, 4) not null default 0.15 check (range_variance_pct >= 0 and range_variance_pct <= 1),
  currency text not null default 'INR',
  is_sample boolean not null default true,
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (provider, vehicle_category)
);

-- Seed clearly labelled sample rate cards (modifiable in Supabase Table Editor)
insert into public.transport_rate_cards (
  provider, vehicle_category, display_name, base_fare, rate_per_km, rate_per_min, additional_charges, range_variance_pct, currency, is_sample, is_active
) values
  ('ola', 'auto', 'Ola Auto (Sample Rate)', 30.00, 13.00, 1.50, 10.00, 0.15, 'INR', true, true),
  ('ola', 'mini', 'Ola Mini (Sample Rate)', 50.00, 15.00, 2.00, 20.00, 0.15, 'INR', true, true),
  ('ola', 'sedan', 'Ola Prime Sedan (Sample Rate)', 65.00, 18.00, 2.50, 25.00, 0.15, 'INR', true, true),
  ('uber', 'auto', 'Uber Auto (Sample Rate)', 30.00, 13.50, 1.50, 10.00, 0.15, 'INR', true, true),
  ('uber', 'ubergo', 'UberGo (Sample Rate)', 50.00, 15.50, 2.00, 20.00, 0.15, 'INR', true, true),
  ('uber', 'premier', 'Uber Premier (Sample Rate)', 70.00, 19.00, 2.50, 25.00, 0.15, 'INR', true, true)
on conflict (provider, vehicle_category) do nothing;

-- 2. TRANSPORT REQUESTS
create table if not exists public.transport_requests (
  id uuid primary key default gen_random_uuid(),
  blood_request_id uuid not null references public.blood_requests(id) on delete cascade,
  donor_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  transport_option text not null default 'cab' check (transport_option in ('cab', 'carpool', 'own')),
  pickup_location text not null,
  destination text not null,
  provider text check (provider is null or provider in ('ola', 'uber')),
  vehicle_category text,
  estimated_distance numeric(8, 2) check (estimated_distance is null or estimated_distance > 0),
  estimated_duration numeric(8, 2) check (estimated_duration is null or estimated_duration > 0),
  estimated_fare numeric(10, 2) check (estimated_fare is null or estimated_fare >= 0),
  estimated_fare_min numeric(10, 2) check (estimated_fare_min is null or estimated_fare_min >= 0),
  estimated_fare_max numeric(10, 2) check (estimated_fare_max is null or estimated_fare_max >= 0),
  submitted_fare numeric(10, 2) check (submitted_fare is null or submitted_fare > 0),
  screenshot_path text,
  screenshot_uploaded_at timestamptz,
  booking_details text,
  approval_status text not null default 'pending'
    check (approval_status in ('not_required', 'pending', 'approved', 'declined', 'clarification_requested')),
  clarification_note text,
  transport_status text not null default 'Not Arranged'
    check (transport_status in (
      'Not Arranged',
      'Awaiting Fare Approval',
      'Fare Approved',
      'Ride Booked',
      'Donor En Route',
      'Donor Arrived',
      'Cancelled'
    )),
  status_history jsonb not null default '[]'::jsonb,
  fare_submitted_at timestamptz,
  fare_responded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (blood_request_id, donor_id),
  check (donor_id <> recipient_id)
);

create index if not exists transport_requests_blood_req_idx on public.transport_requests (blood_request_id);
create index if not exists transport_requests_donor_idx on public.transport_requests (donor_id);
create index if not exists transport_requests_recipient_idx on public.transport_requests (recipient_id);

-- 3. DONOR CARPOOLS (kept separate from cab booking)
create table if not exists public.donor_carpools (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.profiles(id) on delete cascade,
  hospital text not null,
  departure_area text not null,
  departure_time timestamptz not null,
  seats_available int not null default 2 check (seats_available between 1 and 6),
  vehicle_info text,
  notes text,
  status text not null default 'open' check (status in ('open', 'full', 'cancelled')),
  created_at timestamptz not null default now()
);

create index if not exists donor_carpools_hospital_idx on public.donor_carpools (hospital, status);

create table if not exists public.donor_carpool_members (
  id uuid primary key default gen_random_uuid(),
  carpool_id uuid not null references public.donor_carpools(id) on delete cascade,
  donor_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  unique (carpool_id, donor_id)
);

-- 4. VALIDATED BACKEND RPCs

-- 4a. Donor submits a cab fare quote for recipient approval.
--     Donor CANNOT mark approval_status as 'approved' or transport_status as 'Fare Approved'.
create or replace function public.submit_transport_fare(
  p_blood_request_id uuid,
  p_pickup_location text,
  p_provider text,
  p_vehicle_category text,
  p_estimated_distance numeric,
  p_estimated_duration numeric,
  p_estimated_fare numeric,
  p_estimated_fare_min numeric,
  p_estimated_fare_max numeric,
  p_submitted_fare numeric,
  p_screenshot_path text default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_req public.blood_requests;
  v_existing public.transport_requests;
  v_row public.transport_requests;
  v_now timestamptz := now();
  v_entry jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if p_provider not in ('ola', 'uber') then
    raise exception 'Provider must be ola or uber';
  end if;

  if p_pickup_location is null or char_length(btrim(p_pickup_location)) < 2 then
    raise exception 'Please confirm a valid pickup location';
  end if;

  if p_estimated_distance is null or p_estimated_distance <= 0 then
    raise exception 'Estimated distance must be greater than 0 km';
  end if;

  if p_estimated_duration is null or p_estimated_duration <= 0 then
    raise exception 'Estimated travel time must be greater than 0 minutes';
  end if;

  if p_submitted_fare is null or p_submitted_fare <= 0 then
    raise exception 'Submitted fare must be greater than 0';
  end if;

  select * into v_req from public.blood_requests where id = p_blood_request_id;
  if not found then
    raise exception 'Blood request not found';
  end if;

  if v_req.status <> 'open' then
    raise exception 'Cannot submit transport fare for a closed blood request';
  end if;

  if v_req.requester_id = auth.uid() then
    raise exception 'Requester cannot submit donor transport fare for their own request';
  end if;

  v_entry := jsonb_build_object(
    'status', 'Awaiting Fare Approval',
    'changed_at', v_now,
    'changed_by', auth.uid(),
    'note', format('Submitted %s quote: %s', upper(p_provider), round(p_submitted_fare, 2))
  );

  select * into v_existing
  from public.transport_requests
  where blood_request_id = p_blood_request_id and donor_id = auth.uid();

  if found then
    update public.transport_requests
    set transport_option = 'cab',
        pickup_location = btrim(p_pickup_location),
        destination = v_req.hospital,
        provider = p_provider,
        vehicle_category = p_vehicle_category,
        estimated_distance = round(p_estimated_distance, 2),
        estimated_duration = round(p_estimated_duration, 2),
        estimated_fare = round(p_estimated_fare, 2),
        estimated_fare_min = round(p_estimated_fare_min, 2),
        estimated_fare_max = round(p_estimated_fare_max, 2),
        submitted_fare = round(p_submitted_fare, 2),
        screenshot_path = coalesce(p_screenshot_path, screenshot_path),
        screenshot_uploaded_at = case when p_screenshot_path is not null then v_now else screenshot_uploaded_at end,
        approval_status = 'pending',
        clarification_note = null,
        transport_status = 'Awaiting Fare Approval',
        status_history = coalesce(status_history, '[]'::jsonb) || jsonb_build_array(v_entry),
        fare_submitted_at = v_now,
        fare_responded_at = null,
        updated_at = v_now
    where id = v_existing.id
    returning * into v_row;
  else
    insert into public.transport_requests (
      blood_request_id, donor_id, recipient_id, transport_option,
      pickup_location, destination, provider, vehicle_category,
      estimated_distance, estimated_duration, estimated_fare,
      estimated_fare_min, estimated_fare_max, submitted_fare,
      screenshot_path, screenshot_uploaded_at,
      approval_status, transport_status, status_history,
      fare_submitted_at, updated_at
    ) values (
      p_blood_request_id, auth.uid(), v_req.requester_id, 'cab',
      btrim(p_pickup_location), v_req.hospital, p_provider, p_vehicle_category,
      round(p_estimated_distance, 2), round(p_estimated_duration, 2), round(p_estimated_fare, 2),
      round(p_estimated_fare_min, 2), round(p_estimated_fare_max, 2), round(p_submitted_fare, 2),
      p_screenshot_path, case when p_screenshot_path is not null then v_now else null end,
      'pending', 'Awaiting Fare Approval', jsonb_build_array(v_entry),
      v_now, v_now
    )
    returning * into v_row;
  end if;

  return row_to_json(v_row);
end $$;

-- 4b. Recipient responds to submitted cab fare (Accept, Request Clarification, Decline).
--     Only the recipient_id of the blood request can execute this.
create or replace function public.respond_to_transport_fare(
  p_transport_id uuid,
  p_decision text,
  p_note text default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_row public.transport_requests;
  v_now timestamptz := now();
  v_new_transport_status text;
  v_entry jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if p_decision not in ('approved', 'declined', 'clarification_requested') then
    raise exception 'Decision must be approved, declined, or clarification_requested';
  end if;

  select * into v_row from public.transport_requests where id = p_transport_id;
  if not found then
    raise exception 'Transport request not found';
  end if;

  if v_row.recipient_id <> auth.uid() then
    raise exception 'Unauthorized: Only the recipient can approve or decline the fare';
  end if;

  if v_row.transport_option <> 'cab' then
    raise exception 'Fare approval is only applicable for cab transport';
  end if;

  if v_row.approval_status not in ('pending', 'clarification_requested') then
    raise exception 'Fare has already been %', v_row.approval_status;
  end if;

  if p_decision = 'approved' then
    v_new_transport_status := 'Fare Approved';
  elsif p_decision = 'declined' then
    v_new_transport_status := 'Not Arranged';
  else
    v_new_transport_status := 'Awaiting Fare Approval';
  end if;

  v_entry := jsonb_build_object(
    'status', v_new_transport_status,
    'changed_at', v_now,
    'changed_by', auth.uid(),
    'note', coalesce(nullif(btrim(p_note), ''), 'Recipient ' || p_decision)
  );

  update public.transport_requests
  set approval_status = p_decision,
      clarification_note = case when p_decision = 'clarification_requested' then btrim(p_note) else clarification_note end,
      transport_status = v_new_transport_status,
      fare_responded_at = v_now,
      status_history = coalesce(status_history, '[]'::jsonb) || jsonb_build_array(v_entry),
      updated_at = v_now
  where id = p_transport_id
  returning * into v_row;

  return row_to_json(v_row);
end $$;

-- 4c. Donor (or recipient for cancellation) updates ride progress status.
--     Validates all transitions on the backend.
create or replace function public.update_transport_status(
  p_transport_id uuid,
  p_new_status text,
  p_booking_details text default null,
  p_screenshot_path text default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_row public.transport_requests;
  v_now timestamptz := now();
  v_entry jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if p_new_status not in (
    'Not Arranged', 'Awaiting Fare Approval', 'Fare Approved',
    'Ride Booked', 'Donor En Route', 'Donor Arrived', 'Cancelled'
  ) then
    raise exception 'Invalid transport status';
  end if;

  select * into v_row from public.transport_requests where id = p_transport_id;
  if not found then
    raise exception 'Transport request not found';
  end if;

  if auth.uid() not in (v_row.donor_id, v_row.recipient_id) then
    raise exception 'Unauthorized';
  end if;

  -- Only recipient can set Fare Approved (via respond_to_transport_fare), never via this function
  if p_new_status in ('Fare Approved', 'Awaiting Fare Approval') then
    raise exception 'Use fare submission or recipient approval actions for this status';
  end if;

  if p_new_status <> 'Cancelled' and auth.uid() <> v_row.donor_id then
    raise exception 'Only the donor can update ride progress';
  end if;

  -- For cab rides, require recipient approval before booking/en-route/arrived
  if v_row.transport_option = 'cab' and p_new_status in ('Ride Booked', 'Donor En Route', 'Donor Arrived') then
    if v_row.approval_status <> 'approved' then
      raise exception 'Recipient must approve the fare before marking the ride as %', p_new_status;
    end if;
  end if;

  -- Validate transitions
  if v_row.transport_status = 'Cancelled' or v_row.transport_status = 'Donor Arrived' then
    raise exception 'Cannot change status after %', v_row.transport_status;
  end if;

  if p_new_status = 'Donor En Route' and v_row.transport_status not in ('Fare Approved', 'Ride Booked') then
    raise exception 'Ride must be approved or booked before marking Donor En Route';
  end if;

  if p_new_status = 'Donor Arrived' and v_row.transport_status not in ('Fare Approved', 'Ride Booked', 'Donor En Route') then
    raise exception 'Ride must be booked or en route before marking Donor Arrived';
  end if;

  v_entry := jsonb_build_object(
    'status', p_new_status,
    'changed_at', v_now,
    'changed_by', auth.uid(),
    'note', coalesce(nullif(btrim(p_booking_details), ''), 'Status updated to ' || p_new_status)
  );

  update public.transport_requests
  set transport_status = p_new_status,
      booking_details = coalesce(nullif(btrim(p_booking_details), ''), booking_details),
      screenshot_path = coalesce(p_screenshot_path, screenshot_path),
      screenshot_uploaded_at = case when p_screenshot_path is not null then v_now else screenshot_uploaded_at end,
      status_history = coalesce(status_history, '[]'::jsonb) || jsonb_build_array(v_entry),
      updated_at = v_now
  where id = p_transport_id
  returning * into v_row;

  return row_to_json(v_row);
end $$;

-- 4d. Donor selects Own Transport or Carpool (no cab fare approval required)
create or replace function public.arrange_non_cab_transport(
  p_blood_request_id uuid,
  p_option text,
  p_pickup_location text,
  p_notes text default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_req public.blood_requests;
  v_existing public.transport_requests;
  v_row public.transport_requests;
  v_now timestamptz := now();
  v_entry jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if p_option not in ('own', 'carpool') then
    raise exception 'Option must be own or carpool';
  end if;

  select * into v_req from public.blood_requests where id = p_blood_request_id;
  if not found then
    raise exception 'Blood request not found';
  end if;

  if v_req.requester_id = auth.uid() then
    raise exception 'Requester cannot arrange donor transport for their own request';
  end if;

  v_entry := jsonb_build_object(
    'status', 'Ride Booked',
    'changed_at', v_now,
    'changed_by', auth.uid(),
    'note', coalesce(nullif(btrim(p_notes), ''), case when p_option = 'carpool' then 'Joined donor carpool' else 'Arranging own transport' end)
  );

  select * into v_existing
  from public.transport_requests
  where blood_request_id = p_blood_request_id and donor_id = auth.uid();

  if found then
    update public.transport_requests
    set transport_option = p_option,
        pickup_location = coalesce(nullif(btrim(p_pickup_location), ''), pickup_location, 'Confirmed by donor'),
        destination = v_req.hospital,
        provider = null,
        vehicle_category = null,
        estimated_distance = null,
        estimated_duration = null,
        estimated_fare = null,
        estimated_fare_min = null,
        estimated_fare_max = null,
        submitted_fare = null,
        booking_details = nullif(btrim(p_notes), ''),
        approval_status = 'not_required',
        clarification_note = null,
        transport_status = 'Ride Booked',
        status_history = coalesce(status_history, '[]'::jsonb) || jsonb_build_array(v_entry),
        updated_at = v_now
    where id = v_existing.id
    returning * into v_row;
  else
    insert into public.transport_requests (
      blood_request_id, donor_id, recipient_id, transport_option,
      pickup_location, destination, booking_details,
      approval_status, transport_status, status_history, updated_at
    ) values (
      p_blood_request_id, auth.uid(), v_req.requester_id, p_option,
      coalesce(nullif(btrim(p_pickup_location), ''), 'Confirmed by donor'), v_req.hospital, nullif(btrim(p_notes), ''),
      'not_required', 'Ride Booked', jsonb_build_array(v_entry), v_now
    )
    returning * into v_row;
  end if;

  return row_to_json(v_row);
end $$;

revoke execute on function
  public.submit_transport_fare(uuid, text, text, text, numeric, numeric, numeric, numeric, numeric, numeric, text),
  public.respond_to_transport_fare(uuid, text, text),
  public.update_transport_status(uuid, text, text, text),
  public.arrange_non_cab_transport(uuid, text, text, text)
from public, anon;

grant execute on function
  public.submit_transport_fare(uuid, text, text, text, numeric, numeric, numeric, numeric, numeric, numeric, text),
  public.respond_to_transport_fare(uuid, text, text),
  public.update_transport_status(uuid, text, text, text),
  public.arrange_non_cab_transport(uuid, text, text, text)
to authenticated;

-- 5. ROW LEVEL SECURITY
alter table public.transport_rate_cards enable row level security;
alter table public.transport_requests enable row level security;
alter table public.donor_carpools enable row level security;
alter table public.donor_carpool_members enable row level security;

-- Rate cards: readable by signed-in users
drop policy if exists "rate cards readable by authenticated" on public.transport_rate_cards;
create policy "rate cards readable by authenticated" on public.transport_rate_cards
  for select to authenticated using (is_active = true);

-- Transport requests: ONLY donor and recipient associated with the request can read
drop policy if exists "transport_requests select participants" on public.transport_requests;
create policy "transport_requests select participants" on public.transport_requests
  for select to authenticated
  using (auth.uid() in (donor_id, recipient_id));

-- Direct insert/update blocked for clients; all mutations go through validated SECURITY DEFINER RPCs
drop policy if exists "transport_requests no direct insert" on public.transport_requests;
drop policy if exists "transport_requests no direct update" on public.transport_requests;

-- Donor carpools: readable by authenticated users, modifiable by creator
drop policy if exists "carpools readable by authenticated" on public.donor_carpools;
create policy "carpools readable by authenticated" on public.donor_carpools
  for select to authenticated using (true);

drop policy if exists "carpools insert own" on public.donor_carpools;
create policy "carpools insert own" on public.donor_carpools
  for insert to authenticated with check (creator_id = auth.uid());

drop policy if exists "carpools update own" on public.donor_carpools;
create policy "carpools update own" on public.donor_carpools
  for update to authenticated using (creator_id = auth.uid()) with check (creator_id = auth.uid());

drop policy if exists "carpool members readable" on public.donor_carpool_members;
create policy "carpool members readable" on public.donor_carpool_members
  for select to authenticated using (true);

drop policy if exists "carpool members join own" on public.donor_carpool_members;
create policy "carpool members join own" on public.donor_carpool_members
  for insert to authenticated with check (donor_id = auth.uid());

drop policy if exists "carpool members leave own" on public.donor_carpool_members;
create policy "carpool members leave own" on public.donor_carpool_members
  for delete to authenticated using (donor_id = auth.uid());

-- 6. SUPABASE STORAGE BUCKET & RLS FOR SCREENSHOT EVIDENCE
-- Path format: <blood_request_id>/<donor_id>/<filename>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'transport-screenshots',
  'transport-screenshots',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "donors upload own transport screenshots" on storage.objects;
create policy "donors upload own transport screenshots" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'transport-screenshots'
    and (storage.foldername(name))[2] = auth.uid()::text
    and exists (
      select 1 from public.blood_requests r
      where r.id::text = (storage.foldername(name))[1]
        and r.requester_id <> auth.uid()
    )
  );

drop policy if exists "participants read transport screenshots" on storage.objects;
create policy "participants read transport screenshots" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'transport-screenshots'
    and (
      (storage.foldername(name))[2] = auth.uid()::text
      or exists (
        select 1 from public.blood_requests r
        where r.id::text = (storage.foldername(name))[1]
          and r.requester_id = auth.uid()
      )
    )
  );

-- 7. REALTIME
do $$
declare
  t text;
begin
  foreach t in array array['transport_requests', 'donor_carpools', 'donor_carpool_members'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception
      when duplicate_object then null;
    end;
  end loop;
end $$;
