-- =====================================================================
--  مفتاح · Miftah — إعداد قاعدة البيانات على Supabase (الإصدار 1)
--  الصق هذا الملف كاملاً في: SQL Editor ← New query ← Run
--  Paste this whole file into Supabase → SQL Editor → New query → Run.
--  Running it again is safe: it only adds what is missing and updates the
--  functions. It never deletes data. This project is separate from Rasd.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- tables
create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.buildings (
  code text primary key check (code ~ '^[A-Z0-9]{1,6}$'),
  ar text not null,
  en text not null,
  sort int not null default 9
);

create table if not exists public.units (
  id text primary key,
  b text not null references public.buildings(code),
  no text not null,
  beds int not null default 2 check (beds between 1 and 3),
  active boolean not null default true,
  unique (b, no)
);

create table if not exists public.staff (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text not null unique,
  role text not null check (role in ('manager','leasing','engineer')),
  pin_hash text not null,
  active boolean not null default true,
  sig jsonb,
  failed_logins int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.sessions (
  token_hash text primary key,
  staff_id uuid not null references public.staff(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table if not exists public.records (
  id uuid primary key default gen_random_uuid(),
  no bigint generated always as identity (start with 1001) unique,
  type text not null check (type in ('in','out')),
  unit_id text not null references public.units(id),
  beds int not null,
  status text not null default 'open' check (status in ('open','signing','approval','done','cancelled')),
  tenant jsonb not null,
  contract_no text not null default '',
  scheduled_at timestamptz not null,
  created_at timestamptz not null default now(),
  created_by uuid references public.staff(id),
  leasing_id uuid references public.staff(id),
  engineer_id uuid references public.staff(id),
  base_id uuid references public.records(id),
  deposit numeric,
  items jsonb not null default '{}',
  keys jsonb not null default '{}',
  keys_handed jsonb not null default '{}',
  meters jsonb not null default '{}',
  extras jsonb not null default '[]',
  sig jsonb not null default '{}',
  code text not null,
  events jsonb not null default '[]',
  inspected_at timestamptz,
  signed_at timestamptz,
  approved_at timestamptz,
  cancelled_at timestamptz
);
create index if not exists records_unit_idx on public.records (unit_id, approved_at desc);
create index if not exists records_status_idx on public.records (status);
create index if not exists records_approved_idx on public.records (approved_at);

create table if not exists public.photos (
  id text primary key,
  record_id uuid not null references public.records(id) on delete cascade,
  data text not null,
  created_at timestamptz not null default now()
);
create index if not exists photos_record_idx on public.photos (record_id);

-- Nothing is reachable from the browser except the functions below.
alter table public.settings  enable row level security;
alter table public.buildings enable row level security;
alter table public.units     enable row level security;
alter table public.staff     enable row level security;
alter table public.sessions  enable row level security;
alter table public.records   enable row level security;
alter table public.photos    enable row level security;
revoke all on public.settings, public.buildings, public.units, public.staff, public.sessions, public.records, public.photos
  from anon, authenticated;

-- --------------------------------------------------------------- helpers
create or replace function public._norm_phone(p text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select case when d like '00%' then substr(d, 3)
              when length(d) = 8 then '968' || d
              else d end
  from (select regexp_replace(translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'),
                              '[^0-9]', '', 'g') as d) x
$$;

-- a number typed by a person, or null ('' and text that is not a number are null)
create or replace function public._num(v jsonb) returns numeric
language plpgsql immutable set search_path = public, pg_temp as $$
declare s text;
begin
  if v is null or jsonb_typeof(v) = 'null' then return null; end if;
  if jsonb_typeof(v) = 'number' then return (v #>> '{}')::numeric; end if;
  if jsonb_typeof(v) <> 'string' then return null; end if;
  s := trim(translate(v #>> '{}', '٠١٢٣٤٥٦٧٨٩٫', '0123456789.'));
  if s ~ '^-?[0-9]+(\.[0-9]*)?$' or s ~ '^-?\.[0-9]+$' then return s::numeric; end if;
  return null;
end $$;

create or replace function public._txt(v jsonb, n int default 200) returns text
language sql immutable set search_path = public, pg_temp as $$
  select left(trim(case when v is null or jsonb_typeof(v) = 'null' then '' else v #>> '{}' end), n)
$$;

create or replace function public._jnum(n numeric) returns jsonb
language sql immutable set search_path = public, pg_temp as $$
  select case when n is null then 'null'::jsonb else to_jsonb(n) end
$$;

create or replace function public._auth(p_token text, p_roles text[] default null) returns public.staff
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare s public.staff;
begin
  select st.* into s
    from public.sessions se join public.staff st on st.id = se.staff_id
   where se.token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex')
     and se.expires_at > now() and st.active;
  if not found then raise exception 'auth'; end if;
  if p_roles is not null and not (s.role = any (p_roles)) then raise exception 'forbidden'; end if;
  return s;
end $$;

create or replace function public._pub(s public.staff) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('id', s.id, 'name', s.name, 'phone', s.phone, 'role', s.role, 'active', s.active, 'has_sig', s.sig is not null)
$$;

create or replace function public._new_session(p_staff uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_token text := encode(gen_random_bytes(32), 'hex'); s public.staff;
begin
  delete from public.sessions where expires_at < now();
  insert into public.sessions (token_hash, staff_id, expires_at)
  values (encode(digest(v_token, 'sha256'), 'hex'), p_staff, now() + interval '120 days');
  select * into s from public.staff where id = p_staff;
  return jsonb_build_object('token', v_token, 'me', public._pub(s));
end $$;

create or replace function public._settings() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select data from public.settings where id = 1
$$;

create or replace function public._ev(p_events jsonb, p_by uuid, p_k text, p_note text default null) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select coalesce(p_events, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('at', now(), 'by', p_by, 'k', p_k, 'note', nullif(p_note, '')))
$$;

create or replace function public._code6() returns text
language sql volatile set search_path = public, extensions, pg_temp as $$
  select string_agg(substr('abcdefghijkmnpqrstuvwxyz23456789', 1 + (get_byte(b, i) % 32), 1), '' order by i)
  from (select gen_random_bytes(6) b) x, generate_series(0, 5) i
$$;

-- ----- the form, read the same way as the app does
create or replace function public._secs(st jsonb, p_beds int)
returns table (sec jsonb, ord int)
language sql stable set search_path = public, pg_temp as $$
  select s, o::int from jsonb_array_elements(st -> 'form') with ordinality as t(s, o)
   where coalesce((s ->> 'beds')::int, 1) <= coalesce(p_beds, 2) and not coalesce((s ->> 'off')::boolean, false)
   order by o
$$;
create or replace function public._items(sec jsonb)
returns table (it jsonb, ord int)
language sql stable set search_path = public, pg_temp as $$
  select i, o::int from jsonb_array_elements(sec -> 'items') with ordinality as t(i, o)
   where not coalesce((i ->> 'off')::boolean, false)
   order by o
$$;
create or replace function public._sec(st jsonb, p_k text) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select s from jsonb_array_elements(st -> 'form') s where s ->> 'k' = p_k limit 1
$$;

-- move-out: a ✗ item is charged when it was fine at move-in, or when new damage is marked on an item already ✗ at move-in
create or replace function public._chargeable(p_items jsonb, p_base jsonb, p_key text) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select case
    when p_items -> p_key is null or coalesce(p_items -> p_key ->> 's', '') <> 'bad' then false
    when p_base is not null and p_base -> p_key ->> 's' = 'bad' then coalesce((p_items -> p_key ->> 'extra')::boolean, false)
    else true end
$$;

-- walls and ceilings of one room share the painting price once
create or replace function public._suggest(st jsonb, p_items jsonb, p_base jsonb, p_sec text, p_item text) returns numeric
language plpgsql stable set search_path = public, pg_temp as $$
declare sec jsonb := public._sec(st, p_sec); it jsonb; p jsonb; first_k text;
begin
  if sec is null then return null; end if;
  select i into it from jsonb_array_elements(sec -> 'items') i where i ->> 'k' = p_item limit 1;
  if it is null then return null; end if;
  p := coalesce(it -> 'price', '{}'::jsonb);
  if p ->> 'g' is not null then
    select x.it ->> 'k' into first_k from public._items(sec) x
     where x.it -> 'price' ->> 'g' = p ->> 'g' and public._chargeable(p_items, p_base, p_sec || '.' || (x.it ->> 'k'))
     order by x.ord limit 1;
    if first_k is not null and first_k <> p_item then return 0; end if;
  end if;
  if p ->> 't' = 'fixed' then return public._num(p -> 'v'); end if;
  if p ->> 't' = 'range' then return public._num(p -> 'min'); end if;
  return null;
end $$;

create or replace function public._auto_costs(st jsonb, p_type text, p_items jsonb, p_base jsonb, p_sec text) returns jsonb
language plpgsql stable set search_path = public, pg_temp as $$
declare sec jsonb := public._sec(st, p_sec); r record; k text; x jsonb; v numeric; out jsonb := p_items;
begin
  if p_type <> 'out' or sec is null then return out; end if;
  for r in select * from public._items(sec) loop
    k := p_sec || '.' || (r.it ->> 'k');
    x := out -> k;
    continue when x is null;
    if public._chargeable(out, p_base, k) then
      if x -> 'cost' is null or jsonb_typeof(x -> 'cost') = 'null' or coalesce((x ->> 'auto')::boolean, false) then
        v := public._suggest(st, out, p_base, p_sec, r.it ->> 'k');
        if v is not null then x := x || jsonb_build_object('cost', v, 'auto', true);
        elsif coalesce((x ->> 'auto')::boolean, false) then x := (x - 'auto') || jsonb_build_object('cost', null);
        end if;
      end if;
    elsif coalesce((x ->> 'auto')::boolean, false) then
      x := x - 'cost' - 'auto';
    end if;
    out := jsonb_set(out, array[k], x);
  end loop;
  return out;
end $$;

-- what still stops an inspection from being completed (count)
create or replace function public._missing(st jsonb, r public.records, p_base jsonb, p_base_keys jsonb) returns int
language plpgsql stable set search_path = public, pg_temp as $$
declare n int := 0; s record; i record; k text; x jsonb; kk jsonb; m text;
begin
  for s in select * from public._secs(st, r.beds) loop
    for i in select * from public._items(s.sec) loop
      k := (s.sec ->> 'k') || '.' || (i.it ->> 'k'); x := r.items -> k;
      if x is null or coalesce(x ->> 's', '') = '' then n := n + 1;
      elsif x ->> 's' = 'bad' and trim(coalesce(x ->> 'note', '')) = '' then n := n + 1;
      elsif r.type = 'out' and public._chargeable(r.items, p_base, k) and public._num(x -> 'cost') is null then n := n + 1;
      end if;
    end loop;
  end loop;
  for kk in select * from jsonb_array_elements(st -> 'keys') loop
    if public._num(r.keys -> (kk ->> 'k')) is null then n := n + 1; end if;
    if r.type = 'out' and r.base_id is null and public._num(r.keys_handed -> (kk ->> 'k')) is null then n := n + 1; end if;
  end loop;
  foreach m in array array['elec','water'] loop
    if public._num(r.meters -> m -> 'read') is null then n := n + 1; end if;
  end loop;
  return n;
end $$;

create or replace function public._valid_key(st jsonb, p_beds int, p_key text) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select exists (select 1 from public._secs(st, p_beds) s, public._items(s.sec) i
                  where (s.sec ->> 'k') || '.' || (i.it ->> 'k') = p_key)
$$;

-- a signature drawn on the screen: a PNG or JPEG picture
create or replace function public._clean_sig(p jsonb) returns jsonb
language plpgsql immutable set search_path = public, pg_temp as $$
declare img text := p ->> 'img';
begin
  if coalesce(img, '') = '' then raise exception 'sig_required'; end if;
  if img !~ '^data:image/(png|jpeg);base64,' or length(img) > 400000 then raise exception 'bad_input'; end if;
  return jsonb_build_object('img', img, 'path', null);
end $$;

create or replace function public._sig_of(me public.staff, p jsonb) returns jsonb
language plpgsql stable set search_path = public, pg_temp as $$
begin
  if coalesce((p ->> 'saved')::boolean, false) and me.sig is not null then
    return jsonb_build_object('name', me.name, 'by', me.id, 'at', now(), 'img', me.sig ->> 'img', 'path', null);
  end if;
  return jsonb_build_object('name', me.name, 'by', me.id, 'at', now()) || public._clean_sig(p);
end $$;

-- a flat: occupied or vacant, its tenant, and any record still open on it
create or replace function public._unit_pub(u public.units) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', u.id, 'b', u.b, 'no', u.no, 'beds', u.beds, 'on', u.active,
    'occupied', coalesce(l.type = 'in', false), 'last_id', l.id, 'last_type', l.type, 'since', l.approved_at,
    'tenant', case when l.type = 'in' then l.tenant end,
    'open_rec', case when o.id is not null then jsonb_build_object('id', o.id, 'type', o.type, 'status', o.status, 'scheduled_at', o.scheduled_at) end)
  from (select 1) one
  left join lateral (select * from public.records r where r.unit_id = u.id and r.status = 'done' order by r.approved_at desc limit 1) l on true
  left join lateral (select * from public.records r where r.unit_id = u.id and r.status in ('open','signing','approval') order by r.created_at limit 1) o on true
$$;

-- a record as the app reads it
create or replace function public._full(r public.records) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select to_jsonb(r) || jsonb_build_object('b', u.b, 'unit_no', u.no)
  from public.units u where u.id = r.unit_id
$$;
-- the same, light enough for lists and reports: who signed (not the pictures), no history
create or replace function public._lite(r public.records) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select (to_jsonb(r) - 'events' - 'sig') || jsonb_build_object('b', u.b, 'unit_no', u.no,
    'sig', coalesce((select jsonb_object_agg(k, true) from jsonb_each(r.sig) e(k, v) where jsonb_typeof(v) = 'object'), '{}'::jsonb))
  from public.units u where u.id = r.unit_id
$$;

create or replace function public._photos(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_object_agg(id, data), '{}'::jsonb) from public.photos where record_id = any (p_ids)
$$;

create or replace function public._rec(p_id jsonb) returns public.records
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.records;
begin
  if coalesce(p_id #>> '{}', '') !~ '^[0-9a-fA-F-]{36}$' then raise exception 'not_found'; end if;
  select * into r from public.records where id = (p_id #>> '{}')::uuid for update;
  if not found then raise exception 'not_found'; end if;
  return r;
end $$;

create or replace function public._state(r public.records, variadic p_ok text[]) returns void
language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if not (r.status = any (p_ok)) then raise exception 'state'; end if;
end $$;

create or replace function public._staff_of(p_id jsonb, p_role text) returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select id from public.staff
   where coalesce(p_id #>> '{}', '') ~ '^[0-9a-fA-F-]{36}$' and id = (p_id #>> '{}')::uuid and role = p_role and active
$$;

-- ================================================================ public (no account)
create or replace function public._f_setup_status() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('ready', exists (select 1 from public.staff where role = 'manager' and active))
$$;

create or replace function public._f_setup_manager(a jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_id uuid; v_phone text := public._norm_phone(a ->> 1); v_name text := public._txt(a -> 0, 80);
begin
  perform pg_advisory_xact_lock(7312);
  if exists (select 1 from public.staff where role = 'manager' and active) then raise exception 'already_setup'; end if;
  if length(v_name) < 2 then raise exception 'name_required'; end if;
  if length(v_phone) < 8 then raise exception 'phone_required'; end if;
  if coalesce(a ->> 2, '') !~ '^[0-9]{6}$' then raise exception 'pin_format'; end if;
  insert into public.staff (name, phone, role, pin_hash)
  values (v_name, v_phone, 'manager', crypt(a ->> 2, gen_salt('bf', 8)))
  on conflict (phone) do update set role = 'manager', name = excluded.name, pin_hash = excluded.pin_hash, active = true, failed_logins = 0, locked_until = null
  returning id into v_id;
  return public._new_session(v_id);
end $$;

create or replace function public._f_staff_login(a jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare s public.staff;
begin
  select * into s from public.staff where phone = public._norm_phone(a ->> 0) for update;
  if not found or not s.active then return jsonb_build_object('error', 'bad_login'); end if;
  if s.locked_until is not null and s.locked_until > now() then return jsonb_build_object('error', 'locked'); end if;
  if s.pin_hash <> crypt(coalesce(a ->> 1, ''), s.pin_hash) then
    if s.failed_logins + 1 >= 5 then
      update public.staff set failed_logins = 0, locked_until = now() + interval '15 minutes' where id = s.id;
    else
      update public.staff set failed_logins = s.failed_logins + 1 where id = s.id;
    end if;
    return jsonb_build_object('error', 'bad_login');
  end if;
  update public.staff set failed_logins = 0, locked_until = null where id = s.id;
  return public._new_session(s.id);
end $$;

create or replace function public._f_tenant_view(a jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r public.records; b public.records;
begin
  if coalesce(a ->> 0, '') !~ '^[0-9a-fA-F-]{36}$' then raise exception 'not_found'; end if;
  select * into r from public.records where id = (a ->> 0)::uuid and code = coalesce(a ->> 1, '') and status = 'done';
  if not found then raise exception 'not_found'; end if;
  if r.base_id is not null then select * into b from public.records where id = r.base_id; end if;
  return jsonb_build_object('rec', public._full(r), 'base', case when b.id is not null then public._full(b) end,
    'photos', public._photos(array[r.id, b.id]), 'settings', public._settings(),
    'buildings', (select coalesce(jsonb_object_agg(code, jsonb_build_object('ar', ar, 'en', en, 'sort', sort)), '{}') from public.buildings),
    'people', (select coalesce(jsonb_object_agg(id, name), '{}') from public.staff));
end $$;

-- ================================================================ staff
create or replace function public._f_boot(me public.staff) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('me', public._pub(me), 'my_sig', me.sig, 'settings', public._settings(),
    'staff', (select coalesce(jsonb_agg(public._pub(s) order by s.created_at), '[]') from public.staff s),
    'buildings', (select coalesce(jsonb_object_agg(code, jsonb_build_object('ar', ar, 'en', en, 'sort', sort)), '{}') from public.buildings),
    'units', (select coalesce(jsonb_agg(public._unit_pub(u) order by u.b, length(u.no), u.no), '[]') from public.units u))
$$;

-- records for lists: {records, bases}; the app works out progress and totals with the same rules as the form
create or replace function public._f_records(me public.staff, a jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare f jsonb := coalesce(a -> 0, '{}'::jsonb); v_from timestamptz; v_to timestamptz; ids uuid[];
begin
  begin v_from := nullif(f ->> 'from', '')::timestamptz; v_to := nullif(f ->> 'to', '')::timestamptz;
  exception when others then raise exception 'bad_input'; end;
  select coalesce(array_agg(r.id), '{}') into ids from public.records r
   where (f ->> 'unit_id' is null or r.unit_id = f ->> 'unit_id')
     and (v_from is null or coalesce(r.approved_at, r.scheduled_at, r.created_at) >= v_from)
     and (v_to is null or coalesce(r.approved_at, r.scheduled_at, r.created_at) < v_to);
  return jsonb_build_object(
    'records', (select coalesce(jsonb_agg(public._lite(r)), '[]') from public.records r where r.id = any (ids)),
    'bases', (select coalesce(jsonb_agg(public._lite(b)), '[]') from public.records b
               where b.id in (select base_id from public.records where id = any (ids)) and not (b.id = any (ids))));
end $$;

create or replace function public._f_record(me public.staff, a jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r public.records; b public.records;
begin
  if coalesce(a ->> 0, '') !~ '^[0-9a-fA-F-]{36}$' then raise exception 'not_found'; end if;
  select * into r from public.records where id = (a ->> 0)::uuid;
  if not found then raise exception 'not_found'; end if;
  if r.base_id is not null then select * into b from public.records where id = r.base_id; end if;
  return jsonb_build_object('rec', public._full(r), 'base', case when b.id is not null then public._full(b) end, 'photos', public._photos(array[r.id, b.id]));
end $$;

-- what the monthly report needs: 12 months of completed records, the open ones, and the latest per flat
create or replace function public._f_report_data(me public.staff, a jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_from timestamptz; ids uuid[];
begin
  if me.role not in ('manager','leasing') then raise exception 'forbidden'; end if;
  begin v_from := (a ->> 0)::timestamptz; exception when others then raise exception 'bad_input'; end;
  select coalesce(array_agg(distinct id), '{}') into ids from (
    select id from public.records where status = 'done' and approved_at >= v_from
    union select id from public.records where status in ('open','signing','approval')
    union select l.id from public.units u cross join lateral
      (select id from public.records r where r.unit_id = u.id and r.status = 'done' order by approved_at desc limit 1) l
  ) x;
  ids := ids || coalesce((select array_agg(base_id) from public.records where id = any (ids) and base_id is not null), '{}');
  return jsonb_build_object('records', (select coalesce(jsonb_agg(public._lite(r)), '[]') from public.records r where r.id = any (ids)));
end $$;

create or replace function public._f_create(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare x jsonb := coalesce(a -> 0, '{}'); u public.units; last public.records; v_open boolean; tn jsonb; r public.records;
        v_when timestamptz; v_eng uuid; v_lea uuid; v_dep numeric; mt jsonb := '{}'; m text;
begin
  if me.role not in ('manager','leasing') then raise exception 'forbidden'; end if;
  select * into u from public.units where id = x ->> 'unit_id' for update;
  if not found then raise exception 'not_found'; end if;
  if not u.active or coalesce(x ->> 'type', '') not in ('in','out') then raise exception 'bad_input'; end if;
  select * into last from public.records where unit_id = u.id and status = 'done' order by approved_at desc limit 1;
  select exists (select 1 from public.records where unit_id = u.id and status in ('open','signing','approval')) into v_open;
  if v_open then raise exception 'unit_busy'; end if;
  if x ->> 'type' = 'in' and last.type = 'in' then raise exception 'unit_occupied'; end if;
  if x ->> 'type' = 'out' and last.type is distinct from 'in' then raise exception 'unit_vacant'; end if;
  if x ->> 'type' = 'out' then tn := last.tenant;
  else tn := jsonb_build_object('name', public._txt(x -> 'tenant' -> 'name', 120), 'mobile', public._txt(x -> 'tenant' -> 'mobile', 40), 'email', public._txt(x -> 'tenant' -> 'email', 120));
  end if;
  if coalesce(tn ->> 'name', '') = '' then raise exception 'tenant_name'; end if;
  begin v_when := (x ->> 'scheduled_at')::timestamptz; exception when others then raise exception 'bad_input'; end;
  if v_when is null then raise exception 'bad_input'; end if;
  v_eng := public._staff_of(x -> 'engineer_id', 'engineer');
  v_lea := public._staff_of(case when coalesce(x ->> 'leasing_id', '') <> '' then x -> 'leasing_id' when me.role = 'leasing' then to_jsonb(me.id) end, 'leasing');
  if x ->> 'type' = 'out' then
    v_dep := public._num(x -> 'deposit'); if v_dep < 0 then v_dep := 0; end if;
    foreach m in array array['elec','water'] loop
      if coalesce(last.meters -> m ->> 'acc', '') <> '' then mt := mt || jsonb_build_object(m, jsonb_build_object('acc', last.meters -> m ->> 'acc')); end if;
    end loop;
  end if;
  insert into public.records (type, unit_id, beds, tenant, contract_no, scheduled_at, created_by, leasing_id, engineer_id, base_id, deposit, meters, code, events)
  values (x ->> 'type', u.id, u.beds, tn, coalesce(nullif(public._txt(x -> 'contract_no', 60), ''), case when x ->> 'type' = 'out' then last.contract_no end, ''),
          v_when, me.id, v_lea, v_eng, case when x ->> 'type' = 'out' then last.id end, v_dep, mt, public._code6(), public._ev('[]', me.id, 'created'))
  returning * into r;
  return jsonb_build_object('id', r.id);
end $$;

create or replace function public._f_update(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.records := public._rec(a -> 0); p jsonb := coalesce(a -> 1, '{}'); v_e uuid; n text; v_when timestamptz;
begin
  if me.role not in ('manager','leasing') then raise exception 'forbidden'; end if;
  perform public._state(r, 'open', 'signing');
  if p ? 'tenant' and jsonb_typeof(p -> 'tenant') = 'object' then
    n := public._txt(p -> 'tenant' -> 'name', 120); if n = '' then raise exception 'tenant_name'; end if;
    r.tenant := jsonb_build_object('name', n, 'mobile', public._txt(p -> 'tenant' -> 'mobile', 40), 'email', public._txt(p -> 'tenant' -> 'email', 120));
  end if;
  if p ? 'contract_no' then r.contract_no := public._txt(p -> 'contract_no', 60); end if;
  if coalesce(p ->> 'scheduled_at', '') <> '' then
    begin v_when := (p ->> 'scheduled_at')::timestamptz; exception when others then raise exception 'bad_input'; end;
    r.scheduled_at := v_when;
  end if;
  if p ? 'engineer_id' then
    v_e := public._staff_of(p -> 'engineer_id', 'engineer'); r.engineer_id := v_e;
    r.events := public._ev(r.events, me.id, 'assigned', (select name from public.staff where id = v_e));
  end if;
  if p ? 'leasing_id' then r.leasing_id := public._staff_of(p -> 'leasing_id', 'leasing'); end if;
  if p ? 'deposit' then r.deposit := case when public._num(p -> 'deposit') is null then null else greatest(0, public._num(p -> 'deposit')) end; end if;
  if p ? 'extras' then
    if r.type <> 'out' or jsonb_typeof(p -> 'extras') <> 'array' then raise exception 'bad_input'; end if;
    r.extras := coalesce((select jsonb_agg(jsonb_build_object('d', d, 'amt', amt) order by o) from (
                  select public._txt(e -> 'd', 120) d, greatest(0, coalesce(public._num(e -> 'amt'), 0)) amt, o
                    from jsonb_array_elements(p -> 'extras') with ordinality t(e, o)) z where d <> '' or amt > 0), '[]');
  end if;
  update public.records set tenant = r.tenant, contract_no = r.contract_no, scheduled_at = r.scheduled_at, engineer_id = r.engineer_id,
         leasing_id = r.leasing_id, deposit = r.deposit, extras = r.extras, events = r.events where id = r.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public._base_items(r public.records) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select items from public.records where id = r.base_id
$$;

create or replace function public._f_item(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.records := public._rec(a -> 0); k text := a ->> 1; p jsonb := coalesce(a -> 2, '{}'); st jsonb := public._settings();
        x jsonb; v numeric; sk text; out jsonb;
begin
  perform public._state(r, 'open');
  if not public._valid_key(st, r.beds, k) then raise exception 'bad_input'; end if;
  x := coalesce(r.items -> k, '{}');
  if p ? 's' then
    if coalesce(p ->> 's', '') <> '' and p ->> 's' not in ('ok','bad','na') then raise exception 'bad_input'; end if;
    x := x || jsonb_build_object('s', nullif(p ->> 's', ''));
    if coalesce(p ->> 's', '') <> 'bad' then x := x - 'cost' - 'extra' - 'auto'; end if;
  end if;
  if p ? 'note' then x := x || jsonb_build_object('note', left(coalesce(p ->> 'note', ''), 300)); end if;
  if p ? 'cost' then
    v := public._num(p -> 'cost'); if v is not null then v := round(greatest(0, v), 3); end if;
    x := (x - 'auto') || jsonb_build_object('cost', public._jnum(v));
  end if;
  if p ? 'extra' then x := x || jsonb_build_object('extra', coalesce((p ->> 'extra')::boolean, false)); end if;
  x := x || jsonb_build_object('by', me.id);
  sk := split_part(k, '.', 1);
  r.items := public._auto_costs(st, r.type, jsonb_set(r.items, array[k], x), public._base_items(r), sk);
  update public.records set items = r.items where id = r.id;
  select coalesce(jsonb_object_agg(e.key, e.value), '{}') into out from jsonb_each(r.items) e where split_part(e.key, '.', 1) = sk;
  return jsonb_build_object('x', r.items -> k, 'items', out);
end $$;

create or replace function public._f_section_ok(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.records := public._rec(a -> 0); st jsonb := public._settings(); sec jsonb; i record; k text; x jsonb; n int := 0;
begin
  perform public._state(r, 'open');
  select s.sec into sec from public._secs(st, r.beds) s where s.sec ->> 'k' = a ->> 1;
  if sec is null then raise exception 'bad_input'; end if;
  for i in select * from public._items(sec) loop
    k := (sec ->> 'k') || '.' || (i.it ->> 'k'); x := r.items -> k;
    if (x is null or coalesce(x ->> 's', '') = '') and not coalesce((i.it ->> 'opt')::boolean, false) then
      r.items := jsonb_set(r.items, array[k], coalesce(x, '{}') || jsonb_build_object('s', 'ok', 'by', me.id)); n := n + 1;
    end if;
  end loop;
  update public.records set items = r.items where id = r.id;
  return jsonb_build_object('n', n);
end $$;

create or replace function public._f_keys(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.records := public._rec(a -> 0); handed boolean := a ->> 1 = 'handed'; vals jsonb := coalesce(a -> 2, '{}');
        tgt jsonb; kk jsonb; v numeric;
begin
  perform public._state(r, 'open');
  if handed and (r.type <> 'out' or r.base_id is not null) then raise exception 'bad_input'; end if;
  tgt := case when handed then r.keys_handed else r.keys end;
  for kk in select * from jsonb_array_elements(public._settings() -> 'keys') loop
    if vals ? (kk ->> 'k') then
      v := public._num(vals -> (kk ->> 'k'));
      tgt := tgt || jsonb_build_object(kk ->> 'k', case when v is null then null else greatest(0, least(20, round(v))) end);
    end if;
  end loop;
  if handed then update public.records set keys_handed = tgt where id = r.id;
  else update public.records set keys = tgt where id = r.id; end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public._f_meter(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.records := public._rec(a -> 0); k text := a ->> 1; p jsonb := coalesce(a -> 2, '{}'); m jsonb;
begin
  perform public._state(r, 'open');
  if k not in ('elec','water') then raise exception 'bad_input'; end if;
  m := coalesce(r.meters -> k, '{}');
  if p ? 'acc' then m := m || jsonb_build_object('acc', public._txt(p -> 'acc', 40)); end if;
  if p ? 'read' then m := m || jsonb_build_object('read', public._jnum(public._num(p -> 'read'))); end if;
  update public.records set meters = jsonb_set(meters, array[k], m) where id = r.id;
  return m;
end $$;

create or replace function public._f_photo_add(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare r public.records := public._rec(a -> 0); k text := a ->> 1; d text := a ->> 2; is_m boolean := (a ->> 1) like 'meter.%';
        h jsonb; pid text := 'p' || encode(gen_random_bytes(9), 'hex');
begin
  perform public._state(r, 'open');
  if coalesce(d, '') !~ '^data:image/jpeg;base64,' or length(d) > 700000 then raise exception 'bad_input'; end if;
  if is_m then
    if substr(k, 7) not in ('elec','water') then raise exception 'bad_input'; end if;
    h := coalesce(r.meters -> substr(k, 7), '{}');
  else
    if not public._valid_key(public._settings(), r.beds, k) then raise exception 'bad_input'; end if;
    h := coalesce(r.items -> k, '{}');
  end if;
  if jsonb_array_length(coalesce(h -> 'ph', '[]')) >= 3 then raise exception 'photo_max'; end if;
  h := h || jsonb_build_object('ph', coalesce(h -> 'ph', '[]') || to_jsonb(pid));
  insert into public.photos (id, record_id, data) values (pid, r.id, d);
  if is_m then update public.records set meters = jsonb_set(meters, array[substr(k, 7)], h) where id = r.id;
  else update public.records set items = jsonb_set(items, array[k], h) where id = r.id; end if;
  return jsonb_build_object('pid', pid);
end $$;

create or replace function public._f_photo_del(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.records := public._rec(a -> 0); k text := a ->> 1; pid text := a ->> 2; is_m boolean := (a ->> 1) like 'meter.%'; h jsonb;
begin
  perform public._state(r, 'open');
  h := case when is_m then r.meters -> substr(k, 7) else r.items -> k end;
  if h is not null and h ? 'ph' then
    h := h || jsonb_build_object('ph', coalesce((select jsonb_agg(e) from jsonb_array_elements(h -> 'ph') e where e #>> '{}' <> pid), '[]'));
    delete from public.photos where id = pid and record_id = r.id;
    if is_m then update public.records set meters = jsonb_set(meters, array[substr(k, 7)], h) where id = r.id;
    else update public.records set items = jsonb_set(items, array[k], h) where id = r.id; end if;
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public._f_inspect_done(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.records := public._rec(a -> 0); p jsonb := coalesce(a -> 1, '{}'); n int; b public.records;
begin
  if me.role not in ('engineer','manager') then raise exception 'forbidden'; end if;
  perform public._state(r, 'open');
  if r.base_id is not null then select * into b from public.records where id = r.base_id; end if;
  n := public._missing(public._settings(), r, b.items, b.keys);
  if n > 0 then raise exception 'incomplete:%', n; end if;
  r.sig := r.sig || jsonb_build_object('engineer', public._sig_of(me, p));
  if coalesce((p ->> 'remember')::boolean, false) and coalesce(p ->> 'img', '') <> '' then
    update public.staff set sig = jsonb_build_object('img', p ->> 'img') where id = me.id;
  end if;
  update public.records set sig = r.sig, inspected_at = now(), status = 'signing', engineer_id = coalesce(engineer_id, me.id),
         events = public._ev(events, me.id, 'inspected') where id = r.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public._f_sign(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.records := public._rec(a -> 0); who text := a ->> 1; p jsonb := coalesce(a -> 2, '{}'); n text; res text;
begin
  if me.role not in ('manager','leasing') then raise exception 'forbidden'; end if;
  perform public._state(r, 'signing');
  if who = 'tenant' then
    n := public._txt(p -> 'name', 120); if n = '' then raise exception 'tenant_name'; end if;
    res := nullif(public._txt(p -> 'reserve', 500), '');
    r.sig := r.sig || jsonb_build_object('tenant', jsonb_build_object('name', n, 'mobile', public._txt(p -> 'mobile', 40), 'email', public._txt(p -> 'email', 120), 'at', now(), 'reserve', res) || public._clean_sig(p));
    r.tenant := r.tenant || jsonb_build_object('name', n, 'mobile', coalesce(nullif(public._txt(p -> 'mobile', 40), ''), r.tenant ->> 'mobile'), 'email', coalesce(nullif(public._txt(p -> 'email', 120), ''), r.tenant ->> 'email'));
    r.events := public._ev(r.events, me.id, 'tenant_signed', case when res is not null then 'reserve' end);
  elsif who = 'leasing' then
    r.sig := r.sig || jsonb_build_object('leasing', public._sig_of(me, p));
    if coalesce((p ->> 'remember')::boolean, false) and coalesce(p ->> 'img', '') <> '' then
      update public.staff set sig = jsonb_build_object('img', p ->> 'img') where id = me.id;
    end if;
    if r.leasing_id is null and me.role = 'leasing' then r.leasing_id := me.id; end if;
    r.events := public._ev(r.events, me.id, 'leasing_signed');
  else raise exception 'bad_input';
  end if;
  if r.sig ? 'tenant' and r.sig ? 'leasing' then r.status := 'approval'; r.signed_at := now(); end if;
  update public.records set sig = r.sig, tenant = r.tenant, leasing_id = r.leasing_id, events = r.events, status = r.status, signed_at = r.signed_at where id = r.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public._f_back(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.records := public._rec(a -> 0);
begin
  perform public._state(r, 'signing');
  update public.records set sig = '{}', status = 'open', inspected_at = null,
         events = public._ev(events, me.id, 'back', public._txt(a -> 1, 500)) where id = r.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public._f_approve(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.records := public._rec(a -> 0); p jsonb := coalesce(a -> 1, '{}');
begin
  if me.role <> 'manager' then raise exception 'forbidden'; end if;
  perform public._state(r, 'approval');
  if coalesce((p ->> 'remember')::boolean, false) and coalesce(p ->> 'img', '') <> '' then
    update public.staff set sig = jsonb_build_object('img', p ->> 'img') where id = me.id;
  end if;
  update public.records set sig = sig || jsonb_build_object('manager', public._sig_of(me, p)), status = 'done', approved_at = now(),
         events = public._ev(events, me.id, 'approved') where id = r.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public._f_send_back(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.records := public._rec(a -> 0); n text := public._txt(a -> 1, 500);
begin
  if me.role <> 'manager' then raise exception 'forbidden'; end if;
  perform public._state(r, 'approval');
  if n = '' then raise exception 'note_required'; end if;
  update public.records set sig = '{}', status = 'open', inspected_at = null, signed_at = null,
         events = public._ev(events, me.id, 'returned', n) where id = r.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public._f_cancel(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.records := public._rec(a -> 0); n text := public._txt(a -> 1, 500);
begin
  if me.role not in ('manager','leasing') then raise exception 'forbidden'; end if;
  perform public._state(r, 'open', 'signing', 'approval');
  if n = '' then raise exception 'note_required'; end if;
  update public.records set status = 'cancelled', cancelled_at = now(), events = public._ev(events, me.id, 'cancelled', n) where id = r.id;
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ manager only
create or replace function public._f_save_settings(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare p jsonb := coalesce(a -> 0, '{}'); st jsonb := public._settings();
begin
  if me.role <> 'manager' then raise exception 'forbidden'; end if;
  if p ? 'org' then
    st := st || jsonb_build_object('org', jsonb_build_object('ar', coalesce(nullif(public._txt(p -> 'org' -> 'ar', 120), ''), st -> 'org' ->> 'ar'),
                                                             'en', coalesce(nullif(public._txt(p -> 'org' -> 'en', 120), ''), st -> 'org' ->> 'en')));
  end if;
  if p ? 'form' then
    if jsonb_typeof(p -> 'form') <> 'array' or jsonb_array_length(p -> 'form') = 0 then raise exception 'bad_input'; end if;
    st := st || jsonb_build_object('form', p -> 'form');
  end if;
  if p ? 'keys' then
    if jsonb_typeof(p -> 'keys') <> 'array' then raise exception 'bad_input'; end if;
    st := st || jsonb_build_object('keys', p -> 'keys');
  end if;
  if p ? 'decl' and jsonb_typeof(p -> 'decl') = 'object' then st := st || jsonb_build_object('decl', coalesce(st -> 'decl', '{}') || (p -> 'decl')); end if;
  update public.settings set data = st, updated_at = now() where id = 1;
  return st;
end $$;

create or replace function public._f_staff_save(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare x jsonb := coalesce(a -> 0, '{}'); v_name text := public._txt(x -> 'name', 80); v_phone text := public._norm_phone(x ->> 'phone');
        v_role text := x ->> 'role'; v_pin text := nullif(x ->> 'pin', ''); v_id uuid; o public.staff;
begin
  if me.role <> 'manager' then raise exception 'forbidden'; end if;
  if v_name = '' then raise exception 'name_required'; end if;
  if length(v_phone) < 8 then raise exception 'phone_required'; end if;
  if v_role not in ('manager','leasing','engineer') then raise exception 'bad_input'; end if;
  if v_pin is not null and v_pin !~ '^[0-9]{6}$' then raise exception 'pin_format'; end if;
  if coalesce(x ->> 'id', '') <> '' then
    if x ->> 'id' !~ '^[0-9a-fA-F-]{36}$' then raise exception 'not_found'; end if;
    select * into o from public.staff where id = (x ->> 'id')::uuid and active;
    if not found then raise exception 'not_found'; end if;
  end if;
  if v_role = 'manager' and o.id is distinct from me.id then raise exception 'one_manager'; end if;
  if o.id = me.id and (v_role <> 'manager' or x ->> 'active' = 'false') then raise exception 'not_self'; end if;
  if exists (select 1 from public.staff where phone = v_phone and id is distinct from o.id) then raise exception 'phone_taken'; end if;
  if o.id is null then
    if v_pin is null then raise exception 'pin_format'; end if;
    insert into public.staff (name, phone, role, pin_hash) values (v_name, v_phone, v_role, crypt(v_pin, gen_salt('bf', 8))) returning id into v_id;
  else
    update public.staff set name = v_name, phone = v_phone, role = v_role,
           pin_hash = case when v_pin is not null then crypt(v_pin, gen_salt('bf', 8)) else pin_hash end,
           failed_logins = case when v_pin is not null then 0 else failed_logins end,
           locked_until = case when v_pin is not null then null else locked_until end
     where id = o.id returning id into v_id;
    if v_pin is not null and o.id <> me.id then delete from public.sessions where staff_id = o.id; end if;
  end if;
  return (select public._pub(s) from public.staff s where id = v_id);
end $$;

create or replace function public._f_staff_remove(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare o public.staff;
begin
  if me.role <> 'manager' then raise exception 'forbidden'; end if;
  if coalesce(a ->> 0, '') !~ '^[0-9a-fA-F-]{36}$' then raise exception 'not_found'; end if;
  select * into o from public.staff where id = (a ->> 0)::uuid;
  if not found then raise exception 'not_found'; end if;
  if o.id = me.id then raise exception 'not_self'; end if;
  if exists (select 1 from public.records where status in ('open','signing','approval') and (engineer_id = o.id or leasing_id = o.id)) then raise exception 'has_open'; end if;
  -- the name stays on past records; the phone number is freed for a new account
  update public.staff set active = false, phone = 'x-' || o.id::text where id = o.id;
  delete from public.sessions where staff_id = o.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public._f_unit_save(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare x jsonb := coalesce(a -> 0, '{}'); v_no text := public._txt(x -> 'no', 12); v_beds int; u public.units;
begin
  if me.role <> 'manager' then raise exception 'forbidden'; end if;
  if not exists (select 1 from public.buildings where code = x ->> 'b') then raise exception 'bad_input'; end if;
  if v_no = '' then raise exception 'flat_required'; end if;
  v_beds := case when x ->> 'beds' in ('1','2','3') then (x ->> 'beds')::int else 2 end;
  if coalesce(x ->> 'id', '') <> '' then select * into u from public.units where id = x ->> 'id'; if not found then raise exception 'not_found'; end if; end if;
  if exists (select 1 from public.units where b = x ->> 'b' and no = v_no and id is distinct from u.id) then raise exception 'flat_exists'; end if;
  if u.id is null then
    insert into public.units (id, b, no, beds, active) values ((x ->> 'b') || '-' || v_no || '-' || encode(gen_random_bytes(2), 'hex'), x ->> 'b', v_no, v_beds, coalesce(x ->> 'active', '') <> 'false') returning * into u;
  else
    update public.units set b = x ->> 'b', no = v_no, beds = v_beds, active = coalesce(x ->> 'active', '') <> 'false' where id = u.id returning * into u;
  end if;
  return public._unit_pub(u);
end $$;

create or replace function public._f_building_save(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare x jsonb := coalesce(a -> 0, '{}'); v_code text := left(regexp_replace(upper(coalesce(x ->> 'code', '')), '[^A-Z0-9]', '', 'g'), 6);
        v_ar text := public._txt(x -> 'ar', 80);
begin
  if me.role <> 'manager' then raise exception 'forbidden'; end if;
  if v_code = '' or v_ar = '' then raise exception 'bad_input'; end if;
  insert into public.buildings (code, ar, en, sort)
  values (v_code, v_ar, coalesce(nullif(public._txt(x -> 'en', 80), ''), v_ar), (select count(*) + 1 from public.buildings))
  on conflict (code) do update set ar = excluded.ar, en = excluded.en;
  return (select coalesce(jsonb_object_agg(code, jsonb_build_object('ar', ar, 'en', en, 'sort', sort)), '{}') from public.buildings);
end $$;

create or replace function public._f_sig_save(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if a -> 0 is null or jsonb_typeof(a -> 0) = 'null' then update public.staff set sig = null where id = me.id;
  else perform public._clean_sig(jsonb_build_object('img', a ->> 0)); update public.staff set sig = jsonb_build_object('img', a ->> 0) where id = me.id;
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public._f_my_pin(me public.staff, a jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if me.pin_hash <> crypt(coalesce(a ->> 0, ''), me.pin_hash) then raise exception 'bad_pin'; end if;
  if coalesce(a ->> 1, '') !~ '^[0-9]{6}$' then raise exception 'pin_format'; end if;
  update public.staff set pin_hash = crypt(a ->> 1, gen_salt('bf', 8)) where id = me.id;
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ the one door from the browser
create or replace function public.api(p_fn text, p_token text default null, p_args jsonb default '[]'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare me public.staff; a jsonb := case when jsonb_typeof(p_args) = 'array' then p_args else '[]'::jsonb end;
begin
  case p_fn
    when 'setup_status' then return public._f_setup_status();
    when 'setup_manager' then return public._f_setup_manager(a);
    when 'staff_login' then return public._f_staff_login(a);
    when 'tenant_view' then return public._f_tenant_view(a);
    else null;
  end case;
  if p_fn = 'logout' then
    delete from public.sessions where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
    return jsonb_build_object('ok', true);
  end if;
  me := public._auth(p_token);
  case p_fn
    when 'boot' then return public._f_boot(me);
    when 'records' then return public._f_records(me, a);
    when 'record' then return public._f_record(me, a);
    when 'report_data' then return public._f_report_data(me, a);
    when 'create' then return public._f_create(me, a);
    when 'update' then return public._f_update(me, a);
    when 'item' then return public._f_item(me, a);
    when 'section_ok' then return public._f_section_ok(me, a);
    when 'keys' then return public._f_keys(me, a);
    when 'meter' then return public._f_meter(me, a);
    when 'photo_add' then return public._f_photo_add(me, a);
    when 'photo_del' then return public._f_photo_del(me, a);
    when 'inspect_done' then return public._f_inspect_done(me, a);
    when 'sign' then return public._f_sign(me, a);
    when 'back' then return public._f_back(me, a);
    when 'approve' then return public._f_approve(me, a);
    when 'send_back' then return public._f_send_back(me, a);
    when 'cancel' then return public._f_cancel(me, a);
    when 'save_settings' then return public._f_save_settings(me, a);
    when 'staff_save' then return public._f_staff_save(me, a);
    when 'staff_remove' then return public._f_staff_remove(me, a);
    when 'unit_save' then return public._f_unit_save(me, a);
    when 'building_save' then return public._f_building_save(me, a);
    when 'sig_save' then return public._f_sig_save(me, a);
    when 'my_pin' then return public._f_my_pin(me, a);
    else raise exception 'not_found';
  end case;
end $$;

-- only api() can be called from the browser
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like '\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
revoke all on function public.api(text, text, jsonb) from public;
grant execute on function public.api(text, text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------- first data
-- the paper form (sections, items, repair prices, keys, declarations); change it later from Settings
insert into public.settings (id, data) values (1, '{"v":1,"org":{"ar":"سابكو العقارية","en":"SABCO Real Estate"},"form":[{"k":"entrance","no":1,"ar":"المدخل","en":"Entrance","beds":1,"items":[{"k":"walls","ar":"الجدران","en":"Walls","price":{"t":"fixed","v":25,"g":"paint"},"opt":false},{"k":"ceilings","ar":"الأسقف","en":"Ceilings","price":{"t":"fixed","v":25,"g":"paint"},"opt":false},{"k":"floor","ar":"الأرضية","en":"Floor","price":{"t":"damage"},"opt":false},{"k":"lights","ar":"الإنارة واللمبات","en":"Light fixtures / bulbs","price":{"t":"range","min":5,"max":30},"opt":false},{"k":"door","ar":"الباب وطقم القفل","en":"Door and lock set","price":{"t":"range","min":10,"max":25},"opt":false},{"k":"elec","ar":"الأدوات الكهربائية","en":"Electrical items","price":{"t":"range","min":5,"max":20},"opt":false}]},{"k":"kitchen","no":2,"ar":"المطبخ","en":"Kitchen","beds":1,"items":[{"k":"walls","ar":"الجدران","en":"Walls","price":{"t":"fixed","v":25,"g":"paint"},"opt":false},{"k":"ceilings","ar":"الأسقف","en":"Ceilings","price":{"t":"fixed","v":25,"g":"paint"},"opt":false},{"k":"floor","ar":"الأرضية","en":"Floor","price":{"t":"damage"},"opt":false},{"k":"counter","ar":"سطح العمل","en":"Countertop","price":{"t":"none"},"opt":false},{"k":"cabinets","ar":"الخزائن وأبوابها","en":"Cabinets and doors","price":{"t":"range","min":50,"max":130},"opt":false},{"k":"stove","ar":"الموقد (إن وجد)","en":"Stove / stove top (if any)","price":{"t":"model"},"opt":true},{"k":"oven","ar":"الفرن (إن وجد)","en":"Oven (if any)","price":{"t":"none"},"opt":true},{"k":"exhaust","ar":"شفاط المطبخ","en":"Exhaust fan","price":{"t":"fixed","v":10},"opt":false},{"k":"taps","ar":"الخلاط والمغسلة والتصريف","en":"Taps / sink / drain pipe","price":{"t":"range","min":8,"max":25},"opt":false},{"k":"fridge","ar":"الثلاجة (إن وجدت)","en":"Refrigerator (if any)","price":{"t":"none"},"opt":true},{"k":"lock","ar":"القفل ومقبض الباب","en":"Lock / door handle","price":{"t":"range","min":5,"max":25},"opt":false},{"k":"closets","ar":"الخزائن الحائطية (إن وجدت)","en":"Closets (if any)","price":{"t":"none"},"opt":true},{"k":"dishwasher","ar":"غسالة الصحون (إن وجدت)","en":"Dishwasher (if any)","price":{"t":"none"},"opt":true},{"k":"lights","ar":"الإنارة واللمبات","en":"Light fixtures / bulbs","price":{"t":"range","min":5,"max":30},"opt":false},{"k":"windows","ar":"النوافذ والستائر والشبك","en":"Windows / coverings / screens","price":{"t":"none"},"opt":false},{"k":"outlets","ar":"المقابس الكهربائية","en":"Electrical outlets","price":{"t":"range","min":5,"max":20},"opt":false}]},{"k":"living","no":3,"ar":"الصالة","en":"Living room","beds":1,"items":[{"k":"walls","ar":"الجدران","en":"Walls","price":{"t":"fixed","v":25,"g":"paint"},"opt":false},{"k":"ceilings","ar":"الأسقف","en":"Ceilings","price":{"t":"fixed","v":25,"g":"paint"},"opt":false},{"k":"floor","ar":"الأرضية","en":"Floor","price":{"t":"damage"},"opt":false},{"k":"ac","ar":"المكيفات وأجهزة التحكم","en":"AC units / remote","price":{"t":"none"},"opt":false},{"k":"lock","ar":"القفل ومقبض الباب","en":"Lock / door handle","price":{"t":"range","min":5,"max":25},"opt":false},{"k":"lights","ar":"الإنارة والمراوح واللمبات","en":"Light fixtures / ceiling fans / bulbs","price":{"t":"range","min":5,"max":30},"opt":false},{"k":"windows","ar":"النوافذ والستائر والشبك","en":"Windows / coverings / screens","price":{"t":"none"},"opt":false},{"k":"outlets","ar":"المقابس الكهربائية","en":"Electrical outlets","price":{"t":"range","min":5,"max":20},"opt":false}]},{"k":"master","no":4,"ar":"غرفة النوم الرئيسية","en":"Master bedroom","beds":1,"items":[{"k":"walls","ar":"الجدران","en":"Walls","price":{"t":"fixed","v":25,"g":"paint"},"opt":false},{"k":"ceilings","ar":"الأسقف","en":"Ceilings","price":{"t":"fixed","v":25,"g":"paint"},"opt":false},{"k":"floor","ar":"الأرضية","en":"Floor","price":{"t":"damage"},"opt":false},{"k":"lights","ar":"الإنارة والمراوح واللمبات","en":"Light fixtures / ceiling fan / bulbs","price":{"t":"range","min":5,"max":30},"opt":false},{"k":"lock","ar":"القفل ومقبض الباب","en":"Lock / door handle","price":{"t":"range","min":5,"max":25},"opt":false},{"k":"closets","ar":"الخزائن الحائطية (إن وجدت)","en":"Closets (if any)","price":{"t":"none"},"opt":true},{"k":"windows","ar":"النوافذ والستائر والشبك","en":"Windows / coverings / screens","price":{"t":"none"},"opt":false},{"k":"outlets","ar":"المقابس الكهربائية","en":"Electrical outlets","price":{"t":"range","min":5,"max":20},"opt":false},{"k":"ac","ar":"المكيفات وأجهزة التحكم","en":"AC units / remote","price":{"t":"none"},"opt":false},{"k":"mirror","ar":"مرآة الحمام","en":"Washroom mirror","price":{"t":"fixed","v":7},"opt":false},{"k":"shower","ar":"خلاط الدش","en":"Shower mixer","price":{"t":"range","min":8,"max":10},"opt":false},{"k":"taps","ar":"الخلاط والمغسلة والتصريف","en":"Taps / sink / drain pipe","price":{"t":"range","min":8,"max":25},"opt":false},{"k":"toilet","ar":"كرسي الحمام والغطاء والشفاط","en":"Toilet seat / cover / exhaust fan","price":{"t":"range","min":10,"max":25},"opt":false}]},{"k":"bed2","no":5,"ar":"غرفة النوم 2","en":"Bedroom 2","beds":2,"items":[{"k":"walls","ar":"الجدران","en":"Walls","price":{"t":"fixed","v":25,"g":"paint"},"opt":false},{"k":"ceilings","ar":"الأسقف","en":"Ceilings","price":{"t":"fixed","v":25,"g":"paint"},"opt":false},{"k":"floor","ar":"الأرضية","en":"Floor","price":{"t":"damage"},"opt":false},{"k":"lights","ar":"الإنارة والمراوح واللمبات","en":"Light fixtures / ceiling fan / bulbs","price":{"t":"range","min":5,"max":30},"opt":false},{"k":"lock","ar":"القفل ومقبض الباب","en":"Lock / door handle","price":{"t":"range","min":5,"max":25},"opt":false},{"k":"closets","ar":"الخزائن الحائطية (إن وجدت)","en":"Closets (if any)","price":{"t":"none"},"opt":true},{"k":"windows","ar":"النوافذ والستائر والشبك","en":"Windows / coverings / screens","price":{"t":"none"},"opt":false},{"k":"outlets","ar":"المقابس الكهربائية","en":"Electrical outlets","price":{"t":"range","min":5,"max":20},"opt":false},{"k":"ac","ar":"المكيفات وأجهزة التحكم","en":"AC units / remote","price":{"t":"none"},"opt":false}]},{"k":"bath","no":6,"ar":"الحمام","en":"Bathroom","beds":1,"items":[{"k":"walls","ar":"الجدران","en":"Walls","price":{"t":"fixed","v":25,"g":"paint"},"opt":false},{"k":"ceilings","ar":"الأسقف","en":"Ceilings","price":{"t":"fixed","v":25,"g":"paint"},"opt":false},{"k":"floor","ar":"الأرضية","en":"Floor","price":{"t":"damage"},"opt":false},{"k":"mirror","ar":"المرآة","en":"Mirror","price":{"t":"fixed","v":7},"opt":false},{"k":"shower","ar":"خلاط الدش","en":"Shower mixer","price":{"t":"range","min":8,"max":10},"opt":false},{"k":"taps","ar":"الخلاط والمغسلة والتصريف","en":"Taps / sink / drain pipe","price":{"t":"range","min":8,"max":25},"opt":false},{"k":"toilet","ar":"كرسي الحمام والغطاء","en":"Toilet seat / cover","price":{"t":"range","min":10,"max":20},"opt":false},{"k":"door","ar":"القفل والمقبض والباب","en":"Lock / handle / door","price":{"t":"range","min":5,"max":25},"opt":false},{"k":"lights","ar":"الإنارة والمراوح واللمبات","en":"Light fixtures / ceiling fan / bulbs","price":{"t":"range","min":5,"max":30},"opt":false},{"k":"exhaust","ar":"الكهرباء والشفاط","en":"Electrical / exhaust fan","price":{"t":"range","min":5,"max":25},"opt":false}]},{"k":"bed3","no":7,"ar":"غرفة النوم 3","en":"Bedroom 3","beds":3,"items":[{"k":"walls","ar":"الجدران","en":"Walls","price":{"t":"fixed","v":25,"g":"paint"},"opt":false},{"k":"ceilings","ar":"الأسقف","en":"Ceilings","price":{"t":"fixed","v":25,"g":"paint"},"opt":false},{"k":"floor","ar":"الأرضية","en":"Floor","price":{"t":"damage"},"opt":false},{"k":"lights","ar":"الإنارة والمراوح واللمبات","en":"Light fixtures / ceiling fan / bulbs","price":{"t":"range","min":5,"max":30},"opt":false},{"k":"lock","ar":"القفل ومقبض الباب","en":"Lock / door handle","price":{"t":"range","min":5,"max":25},"opt":false},{"k":"closets","ar":"الخزائن الحائطية (إن وجدت)","en":"Closets (if any)","price":{"t":"none"},"opt":true},{"k":"windows","ar":"النوافذ والستائر والشبك","en":"Windows / coverings / screens","price":{"t":"none"},"opt":false},{"k":"outlets","ar":"المقابس الكهربائية","en":"Electrical outlets","price":{"t":"range","min":5,"max":20},"opt":false},{"k":"ac","ar":"المكيفات وأجهزة التحكم","en":"AC units / remote","price":{"t":"none"},"opt":false}]}],"keys":[{"k":"main","ar":"مفاتيح الباب الرئيسي","en":"Main door keys","price":10},{"k":"master","ar":"مفاتيح غرفة النوم الرئيسية","en":"Master bedroom keys","price":8},{"k":"kitchen","ar":"مفاتيح المطبخ","en":"Kitchen keys","price":8}],"decl":{"in_en":"We ({name}), hereby confirm that the above and all other items were physically checked by us and found in good condition. Further we confirm that we shall return the same in good condition to the Landlord (SABCO), with the exception of normal wear & tear upon expiry of the lease agreement or any extended or renewed period thereof.","in_ar":"نحن ({name}) نقرّ بأننا عاينّا البنود المذكورة أعلاه وجميع البنود الأخرى معاينةً فعلية ووجدناها في حالة جيدة، ونتعهد بإعادتها بحالة جيدة إلى المؤجر (سابكو)، باستثناء الاستهلاك الطبيعي، عند انتهاء عقد الإيجار أو أي فترة تمديد أو تجديد له.","out_en":"I ({name}) confirm that the unit was inspected in my presence on the date above and that I returned the keys listed, and I accept the findings and the total amount stated in this report.","out_ar":"أقرّ أنا ({name}) بأن الوحدة عوينت بحضوري في التاريخ المذكور أعلاه وأنني سلّمت المفاتيح المذكورة، وأوافق على ما ورد في هذا المحضر وعلى المبلغ الإجمالي المذكور فيه."}}'::jsonb) on conflict (id) do nothing;

insert into public.buildings (code, ar, en, sort) values
  ('AZB', 'مبنى العذيبة', 'Azaiba Building', 1),
  ('MWL', 'مبنى الموالح', 'Mawaleh Building', 2)
on conflict (code) do nothing;

-- the flats of both buildings (all as 2 bedrooms: set each flat's type from Settings ← Flats)
insert into public.units (id, b, no, beds) values
  ('AZB-11','AZB','11',2),
  ('AZB-12','AZB','12',2),
  ('AZB-13','AZB','13',2),
  ('AZB-14','AZB','14',2),
  ('AZB-21','AZB','21',2),
  ('AZB-22','AZB','22',2),
  ('AZB-23','AZB','23',2),
  ('AZB-24','AZB','24',2),
  ('AZB-31','AZB','31',2),
  ('AZB-32','AZB','32',2),
  ('AZB-33','AZB','33',2),
  ('AZB-34','AZB','34',2),
  ('AZB-41','AZB','41',2),
  ('AZB-42','AZB','42',2),
  ('AZB-43','AZB','43',2),
  ('AZB-44','AZB','44',2),
  ('AZB-51','AZB','51',2),
  ('AZB-52','AZB','52',2),
  ('AZB-53','AZB','53',2),
  ('AZB-54','AZB','54',2),
  ('AZB-61','AZB','61',2),
  ('AZB-62','AZB','62',2),
  ('AZB-63','AZB','63',2),
  ('AZB-64','AZB','64',2),
  ('MWL-1','MWL','1',2),
  ('MWL-2','MWL','2',2),
  ('MWL-3','MWL','3',2),
  ('MWL-4','MWL','4',2),
  ('MWL-5','MWL','5',2),
  ('MWL-11','MWL','11',2),
  ('MWL-12','MWL','12',2),
  ('MWL-13','MWL','13',2),
  ('MWL-14','MWL','14',2),
  ('MWL-15','MWL','15',2),
  ('MWL-16','MWL','16',2),
  ('MWL-21','MWL','21',2),
  ('MWL-22','MWL','22',2),
  ('MWL-23','MWL','23',2),
  ('MWL-24','MWL','24',2),
  ('MWL-25','MWL','25',2),
  ('MWL-26','MWL','26',2),
  ('MWL-31','MWL','31',2),
  ('MWL-32','MWL','32',2),
  ('MWL-33','MWL','33',2),
  ('MWL-34','MWL','34',2),
  ('MWL-35','MWL','35',2),
  ('MWL-36','MWL','36',2)
on conflict (id) do nothing;

notify pgrst, 'reload schema';

select 'مفتاح جاهز · Miftah is ready (v1)' as result;
