-- ============================================================================
-- BloodBridge Unified Database Schema
-- Combines:
--   1. Chat Module (profiles, blood_requests, conversations, messages, accept_request)
--   2. Donor & Patient/Attender Module (request_donors, donor profile fields)
--   3. Hospital & Verification Module (donor_verifications, arrival/outcome/close RPCs)
--
-- Safe to run on a fresh Supabase project OR on top of the existing schema.sql.
-- Run once in Supabase Dashboard > SQL Editor.
-- ============================================================================

-- 1. PROFILES
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  avatar_url text,
  blood_group text check (blood_group in ('A+','A-','B+','B-','O+','O-','AB+','AB-')),
  role text not null default 'donor',
  phone text,
  area text,
  is_donor boolean not null default false,
  is_available boolean not null default true,
  hospital_name text,
  created_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists full_name text,
  add column if not exists avatar_url text,
  add column if not exists blood_group text,
  add column if not exists role text not null default 'donor',
  add column if not exists phone text,
  add column if not exists area text,
  add column if not exists is_donor boolean not null default false,
  add column if not exists is_available boolean not null default true,
  add column if not exists hospital_name text,
  add column if not exists created_at timestamptz not null default now();

-- Ensure role check constraint accepts all integrated roles
do $$
begin
  alter table public.profiles drop constraint if exists profiles_role_check;
  alter table public.profiles
    add constraint profiles_role_check
    check (role in ('user', 'donor', 'attender', 'hospital'));
end $$;

-- 2. BLOOD REQUESTS
create table if not exists public.blood_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  patient_name text,
  blood_group text not null check (blood_group in ('A+','A-','B+','B-','O+','O-','AB+','AB-')),
  units int not null default 1 check (units between 1 and 10),
  hospital text not null,
  hospital_area text,
  needed_by timestamptz,
  note text,
  status text not null default 'open' check (status in ('open','fulfilled','cancelled')),
  closed_at timestamptz,
  closure_reason text,
  created_at timestamptz not null default now()
);

alter table public.blood_requests
  add column if not exists patient_name text,
  add column if not exists hospital_area text,
  add column if not exists closed_at timestamptz,
  add column if not exists closure_reason text;

create index if not exists blood_requests_hospital_idx on public.blood_requests (hospital, status);
create index if not exists blood_requests_requester_idx on public.blood_requests (requester_id);

-- 3. REQUEST_DONORS (Donor & Attender coordination, including external WhatsApp donors)
create table if not exists public.request_donors (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.blood_requests(id) on delete cascade,
  donor_id uuid references public.profiles(id) on delete cascade,
  added_by uuid references public.profiles(id) on delete set null,
  is_external boolean not null default false,
  external_name text,
  external_phone text,
  external_blood_group text check (external_blood_group in ('A+','A-','B+','B-','O+','O-','AB+','AB-')),
  source_note text,
  status text not null default 'invited'
    check (status in ('invited', 'accepted', 'approved', 'declined', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.request_donors
  add column if not exists updated_at timestamptz not null default now();

create unique index if not exists request_donors_unique_platform_idx
  on public.request_donors (request_id, donor_id)
  where donor_id is not null;
create index if not exists request_donors_req_idx on public.request_donors (request_id);
create index if not exists request_donors_donor_idx on public.request_donors (donor_id);

-- 4. CONVERSATIONS & MESSAGES (Real-time chat)
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.blood_requests(id) on delete cascade,
  requester_id uuid not null references public.profiles(id) on delete cascade,
  donor_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (request_id, donor_id),
  check (requester_id <> donor_id)
);

create table if not exists public.messages (
  id bigint generated always as identity primary key,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists messages_conv_idx on public.messages (conversation_id, id);

-- 5. DONOR_VERIFICATIONS (Hospital arrival & donation outcome tracking)
create table if not exists public.donor_verifications (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.blood_requests(id) on delete cascade,
  donor_id uuid not null references public.profiles(id) on delete cascade,
  hospital_id uuid references public.profiles(id) on delete set null,
  arrival_status text not null default 'pending' check (arrival_status in ('pending', 'arrived')),
  arrived_at timestamptz,
  outcome_status text check (outcome_status in ('DONATED', 'MEDICALLY_DEFERRED', 'NO_SHOW', 'CANCELLED')),
  deferral_reason text,
  notes text,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (request_id, donor_id)
);

create index if not exists donor_verifications_req_idx on public.donor_verifications (request_id);
create index if not exists donor_verifications_donor_idx on public.donor_verifications (donor_id);
create index if not exists donor_verifications_outcome_idx on public.donor_verifications (outcome_status);

-- 6. AUTO-CREATE PROFILE TRIGGER (supports Email/Password signup & Google OAuth)
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_role text;
  v_blood text;
  v_is_donor boolean;
begin
  v_role := coalesce(new.raw_user_meta_data->>'role', 'donor');
  if v_role not in ('user', 'donor', 'attender', 'hospital') then
    v_role := 'donor';
  end if;

  v_blood := new.raw_user_meta_data->>'blood_group';
  if v_blood not in ('A+','A-','B+','B-','O+','O-','AB+','AB-') then
    v_blood := null;
  end if;

  v_is_donor := coalesce((new.raw_user_meta_data->>'is_donor')::boolean, false);

  insert into public.profiles (
    id, full_name, avatar_url, role, phone, area, is_donor, blood_group, hospital_name
  )
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    new.raw_user_meta_data->>'avatar_url',
    v_role,
    new.raw_user_meta_data->>'phone',
    new.raw_user_meta_data->>'area',
    case when v_role = 'hospital' then false else v_is_donor end,
    case when v_role = 'hospital' then null else v_blood end,
    case when v_role = 'hospital' then new.raw_user_meta_data->>'hospital_name' else null end
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- 7. HELPER FUNCTIONS
create or replace function public.is_participant(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.conversations where id = c and auth.uid() in (requester_id, donor_id)
  );
$$;

create or replace function public.chat_open(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.conversations v
    join public.blood_requests r on r.id = v.request_id
    where v.id = c and r.status = 'open'
  );
$$;

create or replace function public.is_hospital_user() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'hospital'
  );
$$;

create or replace function public.is_authorized_hospital_for_request(p_request_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.profiles p
    join public.blood_requests r on r.id = p_request_id
    where p.id = auth.uid()
      and p.role = 'hospital'
      and (p.hospital_name = r.hospital or p.hospital_name = 'ALL' or p.hospital_name is null)
  );
$$;

-- 8. ATOMIC RPC: Accept blood request & open chat
create or replace function public.accept_request(p_request_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  r public.blood_requests;
  cid uuid;
begin
  select * into r from public.blood_requests where id = p_request_id and status = 'open';
  if not found then raise exception 'This request is no longer open'; end if;
  if r.requester_id = auth.uid() then raise exception 'You cannot accept your own request'; end if;

  insert into public.conversations (request_id, requester_id, donor_id)
  values (r.id, r.requester_id, auth.uid())
  on conflict (request_id, donor_id) do nothing;

  select id into cid from public.conversations where request_id = r.id and donor_id = auth.uid();

  -- Also ensure request_donors reflects acceptance
  if exists (select 1 from public.request_donors where request_id = r.id and donor_id = auth.uid()) then
    update public.request_donors
    set status = case when status in ('invited', 'declined') then 'accepted' else status end,
        updated_at = now()
    where request_id = r.id and donor_id = auth.uid();
  else
    insert into public.request_donors (request_id, donor_id, added_by, is_external, status)
    values (r.id, auth.uid(), auth.uid(), false, 'accepted');
  end if;

  return cid;
end $$;

-- 9. ATOMIC RPC: Confirm Donor Arrival
create or replace function public.confirm_donor_arrival(
  p_request_id uuid,
  p_donor_id uuid
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_req public.blood_requests;
  v_verif public.donor_verifications;
  v_caller public.profiles;
begin
  select * into v_caller from public.profiles where id = auth.uid();
  if v_caller is null or v_caller.role <> 'hospital' then
    raise exception 'Unauthorized: Only hospital staff can confirm donor arrival';
  end if;

  select * into v_req from public.blood_requests where id = p_request_id;
  if not found then raise exception 'Blood request not found'; end if;
  if v_req.status = 'cancelled' then
    raise exception 'Cannot confirm arrival for a cancelled request';
  end if;

  if v_caller.hospital_name is not null and v_caller.hospital_name <> 'ALL' and v_caller.hospital_name <> v_req.hospital then
    raise exception 'Unauthorized: Hospital mismatch for this blood request';
  end if;

  select * into v_verif from public.donor_verifications
  where request_id = p_request_id and donor_id = p_donor_id;

  if found then
    if v_verif.arrival_status = 'arrived' then
      return row_to_json(v_verif);
    end if;
    if v_verif.outcome_status in ('NO_SHOW', 'CANCELLED') then
      raise exception 'Cannot confirm arrival for a donor already marked %', v_verif.outcome_status;
    end if;

    update public.donor_verifications
    set arrival_status = 'arrived',
        arrived_at = coalesce(arrived_at, now()),
        hospital_id = auth.uid(),
        updated_at = now()
    where id = v_verif.id
    returning * into v_verif;
  else
    insert into public.donor_verifications (
      request_id, donor_id, hospital_id, arrival_status, arrived_at, updated_at
    ) values (
      p_request_id, p_donor_id, auth.uid(), 'arrived', now(), now()
    )
    returning * into v_verif;
  end if;

  return row_to_json(v_verif);
end $$;

-- 10. ATOMIC RPC: Verify Donation Outcome
create or replace function public.verify_donation_outcome(
  p_request_id uuid,
  p_donor_id uuid,
  p_outcome text,
  p_reason text default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_req public.blood_requests;
  v_verif public.donor_verifications;
  v_caller public.profiles;
  v_donated_count int;
begin
  if p_outcome not in ('DONATED', 'MEDICALLY_DEFERRED', 'NO_SHOW', 'CANCELLED') then
    raise exception 'Invalid outcome status. Allowed: DONATED, MEDICALLY_DEFERRED, NO_SHOW, CANCELLED';
  end if;

  select * into v_caller from public.profiles where id = auth.uid();
  if v_caller is null or v_caller.role <> 'hospital' then
    raise exception 'Unauthorized: Only hospital staff can verify donation outcomes';
  end if;

  select * into v_req from public.blood_requests where id = p_request_id;
  if not found then raise exception 'Blood request not found'; end if;
  if v_req.status = 'cancelled' then
    raise exception 'Cannot verify outcome for a cancelled blood request';
  end if;
  if v_req.status = 'fulfilled' and p_outcome <> 'DONATED' then
    raise exception 'Cannot record non-donated outcome for an already fulfilled request';
  end if;

  if v_caller.hospital_name is not null and v_caller.hospital_name <> 'ALL' and v_caller.hospital_name <> v_req.hospital then
    raise exception 'Unauthorized: Hospital mismatch for this blood request';
  end if;

  select * into v_verif from public.donor_verifications
  where request_id = p_request_id and donor_id = p_donor_id;

  if found then
    if p_outcome = 'NO_SHOW' and (v_verif.arrival_status = 'arrived' or v_verif.outcome_status = 'DONATED') then
      raise exception 'Cannot mark donor as no-show after confirmed arrival or donation';
    end if;
    if v_verif.outcome_status = p_outcome then
      return row_to_json(v_verif);
    end if;
    if v_verif.outcome_status = 'DONATED' and p_outcome in ('NO_SHOW', 'CANCELLED') then
      raise exception 'Cannot alter outcome to % once donation has been completed', p_outcome;
    end if;

    update public.donor_verifications
    set outcome_status = p_outcome,
        deferral_reason = case when p_outcome = 'MEDICALLY_DEFERRED' then p_reason else null end,
        arrival_status = case when p_outcome = 'DONATED' then 'arrived' else arrival_status end,
        arrived_at = case when p_outcome = 'DONATED' and arrived_at is null then now() else arrived_at end,
        hospital_id = auth.uid(),
        verified_at = now(),
        updated_at = now()
    where id = v_verif.id
    returning * into v_verif;
  else
    insert into public.donor_verifications (
      request_id, donor_id, hospital_id, arrival_status, arrived_at,
      outcome_status, deferral_reason, verified_at, updated_at
    ) values (
      p_request_id, p_donor_id, auth.uid(),
      case when p_outcome = 'DONATED' then 'arrived' else 'pending' end,
      case when p_outcome = 'DONATED' then now() else null end,
      p_outcome,
      case when p_outcome = 'MEDICALLY_DEFERRED' then p_reason else null end,
      now(), now()
    )
    returning * into v_verif;
  end if;

  select count(*) into v_donated_count
  from public.donor_verifications
  where request_id = p_request_id and outcome_status = 'DONATED';

  if v_donated_count >= v_req.units and v_req.status = 'open' then
    update public.blood_requests
    set status = 'fulfilled',
        closed_at = now(),
        closure_reason = 'All required units fulfilled by verified donations'
    where id = p_request_id;
  end if;

  return row_to_json(v_verif);
end $$;

-- 11. ATOMIC RPC: Close Blood Request
create or replace function public.close_blood_request(
  p_request_id uuid,
  p_closure_reason text default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_req public.blood_requests;
  v_caller public.profiles;
  v_donated_count int;
  v_new_status text;
begin
  select * into v_caller from public.profiles where id = auth.uid();
  if v_caller is null or v_caller.role <> 'hospital' then
    raise exception 'Unauthorized: Only hospital staff can close blood requests';
  end if;

  select * into v_req from public.blood_requests where id = p_request_id;
  if not found then raise exception 'Blood request not found'; end if;
  if v_req.status in ('fulfilled', 'cancelled') then
    raise exception 'Request is already closed with status %', v_req.status;
  end if;

  if v_caller.hospital_name is not null and v_caller.hospital_name <> 'ALL' and v_caller.hospital_name <> v_req.hospital then
    raise exception 'Unauthorized: Hospital mismatch for this blood request';
  end if;

  select count(*) into v_donated_count
  from public.donor_verifications
  where request_id = p_request_id and outcome_status = 'DONATED';

  if v_donated_count >= v_req.units then
    v_new_status := 'fulfilled';
  else
    if p_closure_reason is null or length(btrim(p_closure_reason)) < 3 then
      raise exception 'A valid closure reason is required when closing an unfulfilled request (Verified: % of % required)', v_donated_count, v_req.units;
    end if;
    v_new_status := 'cancelled';
  end if;

  update public.blood_requests
  set status = v_new_status,
      closed_at = now(),
      closure_reason = coalesce(p_closure_reason, 'Fulfilled with verified donations')
  where id = p_request_id
  returning * into v_req;

  return row_to_json(v_req);
end $$;

-- Function grants
revoke execute on function
  public.accept_request(uuid),
  public.is_participant(uuid),
  public.chat_open(uuid),
  public.is_hospital_user(),
  public.is_authorized_hospital_for_request(uuid),
  public.confirm_donor_arrival(uuid, uuid),
  public.verify_donation_outcome(uuid, uuid, text, text),
  public.close_blood_request(uuid, text)
from public, anon;

grant execute on function
  public.accept_request(uuid),
  public.is_participant(uuid),
  public.chat_open(uuid),
  public.is_hospital_user(),
  public.is_authorized_hospital_for_request(uuid),
  public.confirm_donor_arrival(uuid, uuid),
  public.verify_donation_outcome(uuid, uuid, text, text),
  public.close_blood_request(uuid, text)
to authenticated;

-- 12. ROW LEVEL SECURITY
alter table public.profiles enable row level security;
alter table public.blood_requests enable row level security;
alter table public.request_donors enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.donor_verifications enable row level security;

-- profiles
drop policy if exists "profiles readable by signed-in users" on public.profiles;
create policy "profiles readable by signed-in users" on public.profiles
  for select to authenticated using (true);

drop policy if exists "insert own profile" on public.profiles;
create policy "insert own profile" on public.profiles
  for insert to authenticated with check (id = auth.uid());

drop policy if exists "update own profile" on public.profiles;
create policy "update own profile" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- blood_requests
drop policy if exists "requests readable by signed-in users" on public.blood_requests;
create policy "requests readable by signed-in users" on public.blood_requests
  for select to authenticated using (true);

drop policy if exists "create own request" on public.blood_requests;
create policy "create own request" on public.blood_requests
  for insert to authenticated with check (requester_id = auth.uid());

drop policy if exists "update own request" on public.blood_requests;
drop policy if exists "update own request or hospital" on public.blood_requests;
create policy "update own request or hospital" on public.blood_requests
  for update to authenticated
  using (requester_id = auth.uid() or public.is_authorized_hospital_for_request(id))
  with check (requester_id = auth.uid() or public.is_authorized_hospital_for_request(id));

-- request_donors
drop policy if exists "request_donors readable" on public.request_donors;
create policy "request_donors readable" on public.request_donors
  for select to authenticated
  using (
    donor_id = auth.uid()
    or added_by = auth.uid()
    or exists (select 1 from public.blood_requests r where r.id = request_donors.request_id and r.requester_id = auth.uid())
    or public.is_authorized_hospital_for_request(request_id)
  );

drop policy if exists "request_donors insert" on public.request_donors;
create policy "request_donors insert" on public.request_donors
  for insert to authenticated
  with check (
    added_by = auth.uid()
    and (
      donor_id = auth.uid()
      or exists (select 1 from public.blood_requests r where r.id = request_donors.request_id and r.requester_id = auth.uid())
    )
  );

drop policy if exists "request_donors update" on public.request_donors;
create policy "request_donors update" on public.request_donors
  for update to authenticated
  using (
    donor_id = auth.uid()
    or exists (select 1 from public.blood_requests r where r.id = request_donors.request_id and r.requester_id = auth.uid())
    or public.is_authorized_hospital_for_request(request_id)
  );

-- conversations (inserts happen only via accept_request())
drop policy if exists "participants read conversation" on public.conversations;
drop policy if exists "participants or hospital read conversation" on public.conversations;
create policy "participants or hospital read conversation" on public.conversations
  for select to authenticated
  using (
    auth.uid() in (requester_id, donor_id)
    or public.is_authorized_hospital_for_request(request_id)
  );

-- messages
drop policy if exists "participants read messages" on public.messages;
create policy "participants read messages" on public.messages
  for select to authenticated using (public.is_participant(conversation_id));

drop policy if exists "participants send messages while request is open" on public.messages;
create policy "participants send messages while request is open" on public.messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and public.is_participant(conversation_id)
    and public.chat_open(conversation_id)
  );

-- donor_verifications
drop policy if exists "hospital staff read verifications" on public.donor_verifications;
create policy "hospital staff read verifications" on public.donor_verifications
  for select to authenticated
  using (public.is_authorized_hospital_for_request(request_id));

drop policy if exists "donors read own verifications" on public.donor_verifications;
create policy "donors read own verifications" on public.donor_verifications
  for select to authenticated using (donor_id = auth.uid());

drop policy if exists "requesters read their request verifications" on public.donor_verifications;
create policy "requesters read their request verifications" on public.donor_verifications
  for select to authenticated
  using (
    exists (
      select 1 from public.blood_requests r
      where r.id = donor_verifications.request_id and r.requester_id = auth.uid()
    )
  );

drop policy if exists "hospital staff modify verifications" on public.donor_verifications;
create policy "hospital staff modify verifications" on public.donor_verifications
  for all to authenticated
  using (public.is_authorized_hospital_for_request(request_id))
  with check (public.is_authorized_hospital_for_request(request_id));

-- 13. REALTIME
do $$
declare
  t text;
begin
  foreach t in array array['messages', 'conversations', 'blood_requests', 'request_donors', 'donor_verifications'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception
      when duplicate_object then null;
    end;
  end loop;
end $$;
