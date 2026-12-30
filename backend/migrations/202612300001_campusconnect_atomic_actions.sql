-- Transaction-backed event actions for the existing public.events and
-- public.registrations tables. The current columns used here are:
-- events(id, title, capacity, status, organizer_id)
-- registrations(id, user_id, event_id, created_at)
--
-- Apply this file in the Supabase SQL Editor. The Flask API has a compatibility
-- path before this migration is installed; these functions provide the
-- cross-worker and cross-instance locking guarantee after it is applied.

create or replace function public.campusconnect_register(
  p_event_id uuid,
  p_user_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_event public.events%rowtype;
  v_registration public.registrations%rowtype;
  v_registered_count bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_event_id::text, 0));
  select * into v_event
  from public.events
  where id = p_event_id;

  if not found then
    raise exception using errcode = 'P0001', message = 'event_not_found';
  end if;

  if coalesce(lower(v_event.status), 'open') <> 'open' then
    raise exception using errcode = 'P0001', message = 'event_closed';
  end if;

  if exists (
    select 1 from public.registrations
    where event_id = p_event_id and user_id = p_user_id
  ) then
    raise exception using errcode = 'P0001', message = 'already_registered';
  end if;

  select count(*) into v_registered_count
  from public.registrations
  where event_id = p_event_id;

  if v_event.capacity is not null and v_registered_count >= v_event.capacity then
    raise exception using errcode = 'P0001', message = 'event_full';
  end if;

  insert into public.registrations (event_id, user_id)
  values (p_event_id, p_user_id)
  returning * into v_registration;

  return to_jsonb(v_registration);
end;
$$;

create or replace function public.campusconnect_deregister(
  p_event_id uuid,
  p_user_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_event_id uuid;
  v_registration public.registrations%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_event_id::text, 0));
  select id into v_event_id
  from public.events
  where id = p_event_id;

  if not found then
    raise exception using errcode = 'P0001', message = 'event_not_found';
  end if;

  delete from public.registrations
  where event_id = p_event_id and user_id = p_user_id
  returning * into v_registration;

  if not found then
    raise exception using errcode = 'P0001', message = 'registration_not_found';
  end if;

  return to_jsonb(v_registration);
end;
$$;

create or replace function public.campusconnect_save_event(
  p_event_id uuid,
  p_organizer_id uuid,
  p_title text,
  p_capacity integer,
  p_status text
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_event public.events%rowtype;
  v_registered_count bigint;
begin
  if p_title is null or length(trim(p_title)) = 0 then
    raise exception using errcode = 'P0001', message = 'title_required';
  end if;
  if p_capacity is null or p_capacity < 1 then
    raise exception using errcode = 'P0001', message = 'invalid_capacity';
  end if;
  if p_status is null or p_status not in ('open', 'closed') then
    raise exception using errcode = 'P0001', message = 'invalid_status';
  end if;

  if p_event_id is null then
    insert into public.events (organizer_id, title, capacity, status)
    values (p_organizer_id, trim(p_title), p_capacity, p_status)
    returning * into v_event;
    return to_jsonb(v_event);
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_event_id::text, 0));
  select * into v_event
  from public.events
  where id = p_event_id;

  if not found then
    raise exception using errcode = 'P0001', message = 'event_not_found';
  end if;
  if v_event.organizer_id is distinct from p_organizer_id then
    raise exception using errcode = 'P0001', message = 'not_event_organizer';
  end if;

  select count(*) into v_registered_count
  from public.registrations
  where event_id = p_event_id;
  if p_capacity < v_registered_count then
    raise exception using errcode = 'P0001', message = 'capacity_below_registrations';
  end if;

  update public.events
  set title = trim(p_title), capacity = p_capacity, status = p_status
  where id = p_event_id
  returning * into v_event;

  return to_jsonb(v_event);
end;
$$;

create or replace function public.campusconnect_delete_event(
  p_event_id uuid,
  p_organizer_id uuid
)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_event public.events%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_event_id::text, 0));
  select * into v_event
  from public.events
  where id = p_event_id;

  if not found then
    raise exception using errcode = 'P0001', message = 'event_not_found';
  end if;
  if v_event.organizer_id is distinct from p_organizer_id then
    raise exception using errcode = 'P0001', message = 'not_event_organizer';
  end if;

  delete from public.registrations where event_id = p_event_id;
  delete from public.events where id = p_event_id;
  return true;
end;
$$;

grant execute on function public.campusconnect_register(uuid, uuid) to anon, authenticated;
grant execute on function public.campusconnect_deregister(uuid, uuid) to anon, authenticated;
grant execute on function public.campusconnect_save_event(uuid, uuid, text, integer, text) to anon, authenticated;
grant execute on function public.campusconnect_delete_event(uuid, uuid) to anon, authenticated;
