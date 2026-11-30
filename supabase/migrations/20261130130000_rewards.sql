begin;
create table public.nepocore_profiles (
  user_id uuid primary key references auth.users(id),
  display_name text not null default '' check (length(display_name) <= 80),
  country text check (country ~ '^[A-Z]{2}$'),
  status text not null default 'active' check (status in ('active','suspended')),
  created_at timestamptz not null default now()
);
create table public.nepocore_user_roles (
  user_id uuid primary key references public.nepocore_profiles,
  role text not null check (role = 'admin')
);
create table public.nepocore_settings (
  id boolean primary key default true check (id),
  withdrawals_enabled boolean not null default false,
  maintenance boolean not null default false,
  minimum_cents integer check (minimum_cents > 0),
  countries text[] not null default '{}'
);
insert into public.nepocore_settings default values;
create table public.nepocore_provider_configs (
  key text primary key,
  name text not null,
  approval_reference text,
  enabled boolean not null default false,
  countries text[] not null default '{}',
  formats text[] not null default '{}',
  check (not enabled or (nullif(trim(approval_reference),'') is not null and cardinality(countries)>0 and 'view'=any(formats)))
);
insert into public.nepocore_provider_configs(key,name) values ('adscend','Adscend Media');
create table public.nepocore_campaigns (
  id uuid primary key default gen_random_uuid(),
  provider text not null references public.nepocore_provider_configs,
  external_id text not null,
  name text not null,
  format text not null default 'view' check (format = 'view'),
  reward_cents integer not null check (reward_cents > 0),
  currency text not null default 'USD' check (currency = 'USD'),
  countries text[] not null,
  terms_reference text not null check (length(trim(terms_reference))>0),
  active boolean not null default false,
  unique(provider,external_id)
);
create table public.nepocore_ad_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.nepocore_profiles,
  campaign_id uuid not null references public.nepocore_campaigns,
  country text not null check (country ~ '^[A-Z]{2}$'),
  token_hash text not null unique,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ended_at timestamptz,
  status text not null default 'started' check(status in ('started','complete','expired')),
  check (expires_at > started_at)
);
create index nepocore_sessions_user_idx on public.nepocore_ad_sessions(user_id,ended_at);
create table public.nepocore_provider_events (
  provider text not null references public.nepocore_provider_configs,
  event_id text not null,
  session_id uuid not null references public.nepocore_ad_sessions,
  kind text not null check(kind in ('pending','settled','reversed')),
  verified_at timestamptz not null default now(),
  primary key(provider,event_id),
  unique(session_id,kind)
);
create table public.nepocore_wallet_accounts (
  user_id uuid primary key references public.nepocore_profiles,
  currency text not null default 'USD' check(currency='USD')
);
create table public.nepocore_ledger_entries (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.nepocore_wallet_accounts,
  bucket text not null check(bucket in ('pending','available','reserved','paid','reversed')),
  cents integer not null check(cents<>0),
  kind text not null,
  source_id uuid not null,
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);
create index nepocore_ledger_user_idx on public.nepocore_ledger_entries(user_id,id desc);
create table public.nepocore_payout_options (
  method text not null check(method in ('bank','esewa')),
  country text not null check(country ~ '^[A-Z]{2}$'),
  enabled boolean not null default false,
  approval_reference text,
  primary key(method,country),
  check (method <> 'esewa' or country = 'NP'),
  check (not enabled or nullif(trim(approval_reference),'') is not null)
);
create table public.nepocore_withdrawal_methods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.nepocore_profiles,
  method text not null,
  country text not null,
  encrypted_destination text,
  masked_label text not null,
  created_at timestamptz not null default now(),
  foreign key(method,country) references public.nepocore_payout_options
);
create table public.nepocore_withdrawals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.nepocore_wallet_accounts,
  method_id uuid not null references public.nepocore_withdrawal_methods,
  request_key uuid not null,
  cents integer not null check(cents>0),
  status text not null default 'pending' check(status in ('pending','approved','rejected','paid')),
  payment_reference text unique,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,request_key)
);
create unique index nepocore_withdraw_one_open on public.nepocore_withdrawals(user_id) where status in ('pending','approved');
create table public.nepocore_admin_audit_logs (
  id bigint generated always as identity primary key,
  actor uuid not null references public.nepocore_profiles,
  action text not null,
  target text not null,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create table public.nepocore_fraud_flags (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.nepocore_profiles,
  reason text not null,
  severity text not null check (severity in ('low','medium','high')),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
do $$
declare item text;
begin
  foreach item in array array['nepocore_profiles','nepocore_user_roles','nepocore_settings','nepocore_provider_configs','nepocore_campaigns','nepocore_ad_sessions','nepocore_provider_events','nepocore_wallet_accounts','nepocore_ledger_entries','nepocore_payout_options','nepocore_withdrawal_methods','nepocore_withdrawals','nepocore_admin_audit_logs','nepocore_fraud_flags'] loop
    execute format('alter table public.%I enable row level security',item);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role',item);
    execute format('grant select, insert, update on table public.%I to service_role',item);
  end loop;
  foreach item in array array['nepocore_profiles','nepocore_ad_sessions','nepocore_wallet_accounts','nepocore_ledger_entries','nepocore_withdrawals'] loop
    execute format('grant select on public.%I to authenticated',item);
    execute format('create policy own_rows on public.%I for select to authenticated using ((select auth.uid()) = user_id)',item);
  end loop;
end $$;
revoke update on public.nepocore_ledger_entries,public.nepocore_provider_events,public.nepocore_admin_audit_logs from service_role;
grant usage,select on sequence public.nepocore_ledger_entries_id_seq, public.nepocore_admin_audit_logs_id_seq to service_role;
create function public.nepocore_prevent_ledger_change() returns trigger language plpgsql set search_path='' as $$
begin
  raise exception 'Ledger entries are immutable';
end $$;
create trigger immutable_ledger before update or delete on public.nepocore_ledger_entries for each row execute function public.nepocore_prevent_ledger_change();

create function public.nepocore_wallet_summary(p_user uuid) returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'available', coalesce(sum(cents) filter(where bucket='available'),0),
    'pending', coalesce(sum(cents) filter(where bucket='pending'),0),
    'reserved', coalesce(sum(cents) filter(where bucket='reserved'),0),
    'paid', coalesce(sum(cents) filter(where bucket='paid'),0),
    'reversed', coalesce(sum(cents) filter(where bucket='reversed'),0)
  ) from public.nepocore_ledger_entries where user_id=p_user;
$$;

create function public.nepocore_record_ad_event(p_provider text,p_event text,p_session uuid,p_kind text,p_cents integer,p_occurred_at timestamptz default now())
returns boolean language plpgsql set search_path='' as $$
declare s public.nepocore_ad_sessions; c public.nepocore_campaigns; p public.nepocore_provider_configs; previous text; key text;
begin
  select * into s from public.nepocore_ad_sessions where id=p_session for update;
  if not found then raise exception 'Unknown session'; end if;
  select * into c from public.nepocore_campaigns where id=s.campaign_id;
  select * into p from public.nepocore_provider_configs cfg where cfg.key=p_provider for share;
  if c.provider<>p_provider or p_cents<>c.reward_cents or p_kind not in ('pending','settled','reversed') then
    raise exception 'Event mismatch';
  end if;
  if p_kind='pending' and (not p.enabled or not c.active or not(s.country=any(c.countries)) or not(s.country=any(p.countries)) or not(c.format=any(p.formats))
    or p_occurred_at is null or p_occurred_at < s.started_at or p_occurred_at > s.expires_at or p_occurred_at > now() + interval '30 seconds'
    or exists(select 1 from public.nepocore_settings where maintenance)
    or not exists(select 1 from public.nepocore_profiles where user_id=s.user_id and status='active')) then
    raise exception 'Campaign paused or ineligible';
  end if;
  perform 1 from public.nepocore_wallet_accounts where user_id=s.user_id for update;
  if not found then raise exception 'Unknown wallet'; end if;
  if exists(select 1 from public.nepocore_provider_events where (provider=p_provider and event_id=p_event) or (session_id=s.id and kind=p_kind)) then
    return false;
  end if;
  select kind into previous from public.nepocore_provider_events where session_id=s.id order by case kind when 'reversed' then 3 when 'settled' then 2 else 1 end desc limit 1;
  if (p_kind='pending' and previous is not null) or (p_kind='settled' and previous is distinct from 'pending') or (p_kind='reversed' and coalesce(previous,'') not in ('pending','settled')) then
    raise exception 'Unexpected event order';
  end if;
  insert into public.nepocore_provider_events(provider,event_id,session_id,kind) values(p_provider,p_event,s.id,p_kind) on conflict do nothing;
  if not found then return false; end if;
  key := 'ad:'||s.id||':'||p_kind||':';
  if p_kind='pending' then
    insert into public.nepocore_ledger_entries(user_id,bucket,cents,kind,source_id,idempotency_key) values(s.user_id,'pending',p_cents,p_kind,s.id,key||'pending');
  elsif p_kind='settled' then
    insert into public.nepocore_ledger_entries(user_id,bucket,cents,kind,source_id,idempotency_key) values
      (s.user_id,'pending',-p_cents,p_kind,s.id,key||'pending'),(s.user_id,'available',p_cents,p_kind,s.id,key||'available');
    update public.nepocore_ad_sessions set status='complete',ended_at=now() where id=s.id;
  else
    insert into public.nepocore_ledger_entries(user_id,bucket,cents,kind,source_id,idempotency_key) values
      (s.user_id,case when previous='settled' then 'available' else 'pending' end,-p_cents,p_kind,s.id,key||'debit'),
      (s.user_id,'reversed',p_cents,p_kind,s.id,key||'reversed');
  end if;
  return true;
end $$;

create function public.nepocore_request_withdrawal(p_user uuid,p_cents integer,p_method text,p_country text,p_cipher text,p_mask text,p_key uuid)
returns uuid language plpgsql set search_path='' as $$
declare w uuid; destination uuid; conf public.nepocore_settings; member public.nepocore_profiles;
begin
  perform 1 from public.nepocore_wallet_accounts where user_id=p_user for update;
  if not found then raise exception 'Unknown wallet'; end if;
  select id into w from public.nepocore_withdrawals where user_id=p_user and request_key=p_key;
  if found then return w; end if;
  select * into conf from public.nepocore_settings where id for share;
  select * into member from public.nepocore_profiles where user_id=p_user for share;
  if conf.maintenance or not conf.withdrawals_enabled or conf.minimum_cents is null or p_cents is null or p_cents<conf.minimum_cents
    or member.status<>'active' or member.country is distinct from p_country or not(p_country=any(conf.countries))
    or not exists(select 1 from public.nepocore_payout_options where method=p_method and country=p_country and enabled)
    or not rewards_private.email_verified(p_user)
    or p_cipher is null or length(p_cipher)>4096 or p_mask is null or length(p_mask)>80 then
    raise exception 'Withdrawal unavailable or ineligible';
  end if;
  if exists(select 1 from public.nepocore_withdrawals where user_id=p_user and status in ('pending','approved')) then raise exception 'A withdrawal is already open'; end if;
  if (public.nepocore_wallet_summary(p_user)->>'available')::bigint<p_cents then raise exception 'Insufficient available funds'; end if;
  insert into public.nepocore_withdrawal_methods(user_id,method,country,encrypted_destination,masked_label) values(p_user,p_method,p_country,p_cipher,p_mask) returning id into destination;
  insert into public.nepocore_withdrawals(user_id,method_id,request_key,cents) values(p_user,destination,p_key,p_cents) returning id into w;
  insert into public.nepocore_ledger_entries(user_id,bucket,cents,kind,source_id,idempotency_key) values
    (p_user,'available',-p_cents,'withdrawal_requested',w,w||':reserve:available'),
    (p_user,'reserved',p_cents,'withdrawal_requested',w,w||':reserve:reserved');
  return w;
end $$;

create function public.nepocore_review_withdrawal(p_actor uuid,p_id uuid,p_status text,p_reference text,p_note text)
returns void language plpgsql set search_path='' as $$
declare w public.nepocore_withdrawals; key text;
begin
  if not exists(select 1 from public.nepocore_user_roles r join public.nepocore_profiles u using(user_id) where r.user_id=p_actor and role='admin' and status='active') then raise exception 'Admin required'; end if;
  select * into w from public.nepocore_withdrawals where id=p_id;
  if not found then raise exception 'Unknown withdrawal'; end if;
  perform 1 from public.nepocore_wallet_accounts where user_id=w.user_id for update;
  select * into w from public.nepocore_withdrawals where id=p_id for update;
  if w.status=p_status and (p_status<>'paid' or w.payment_reference=p_reference) then return; end if;
  if p_status not in ('approved','paid','rejected')
    or (p_status='approved' and w.status<>'pending')
    or (p_status='paid' and (w.status<>'approved' or nullif(trim(p_reference),'') is null))
    or (p_status='rejected' and w.status not in ('pending','approved')) then
    raise exception 'Invalid withdrawal transition';
  end if;
  if p_status='approved' and ((public.nepocore_wallet_summary(w.user_id)->>'available')::bigint<0 or exists(select 1 from public.nepocore_fraud_flags where user_id=w.user_id and reviewed_at is null and severity='high')) then
    raise exception 'Review chargebacks and open fraud flags before approval';
  end if;
  update public.nepocore_withdrawals set status=p_status, updated_at=now(), payment_reference=case when p_status='paid' then trim(p_reference) end, paid_at=case when p_status='paid' then now() end where id=p_id;
  if p_status in ('paid','rejected') then
    key := p_id||':'||p_status||':';
    insert into public.nepocore_ledger_entries(user_id,bucket,cents,kind,source_id,idempotency_key) values
      (w.user_id,'reserved',-w.cents,'withdrawal_'||p_status,p_id,key||'reserved'),
      (w.user_id,case when p_status='paid' then 'paid' else 'available' end,w.cents,'withdrawal_'||p_status,p_id,key||'destination');
    update public.nepocore_withdrawal_methods set encrypted_destination=null where id=w.method_id;
  end if;
  insert into public.nepocore_admin_audit_logs(actor,action,target,metadata) values(p_actor,'withdrawal_'||p_status,p_id,jsonb_build_object('note',coalesce(left(p_note,500),'')));
end $$;
revoke execute on function public.nepocore_prevent_ledger_change(),public.nepocore_wallet_summary(uuid),public.nepocore_record_ad_event(text,text,uuid,text,integer,timestamptz),public.nepocore_request_withdrawal(uuid,integer,text,text,text,text,uuid),public.nepocore_review_withdrawal(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.nepocore_wallet_summary(uuid),public.nepocore_record_ad_event(text,text,uuid,text,integer,timestamptz),public.nepocore_request_withdrawal(uuid,integer,text,text,text,text,uuid),public.nepocore_review_withdrawal(uuid,uuid,text,text,text) to service_role;

create schema if not exists rewards_private;
revoke all on schema rewards_private from public,anon,authenticated,service_role;
create function rewards_private.email_verified(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from auth.users where id=p_user and email_confirmed_at is not null);
$$;
revoke all on function rewards_private.email_verified(uuid) from public,anon,authenticated,service_role;
grant usage on schema rewards_private to service_role;
grant execute on function rewards_private.email_verified(uuid) to service_role;
create function rewards_private.create_account() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.raw_user_meta_data->>'nepocore_rewards_signup' is distinct from 'v1' then
    return new;
  end if;
  insert into public.nepocore_profiles(user_id) values(new.id);
  insert into public.nepocore_wallet_accounts(user_id) values(new.id);
  return new;
end $$;
revoke all on function rewards_private.create_account() from public,anon,authenticated,service_role;
create trigger rewards_account_created after insert on auth.users for each row execute function rewards_private.create_account();

create function public.nepocore_admin_change(p_actor uuid,p_action text,p_target text,p_value text)
returns void language plpgsql set search_path='' as $$
begin
  if not exists(select 1 from public.nepocore_user_roles r join public.nepocore_profiles u using(user_id) where r.user_id=p_actor and role='admin' and status='active') then
    raise exception 'Admin required';
  end if;
  case p_action
    when 'pause_provider' then
      update public.nepocore_provider_configs set enabled=false where key=p_target;
    when 'user_status' then
      if p_actor=p_target::uuid then raise exception 'You cannot suspend your own account'; end if;
      update public.nepocore_profiles set status=p_value where user_id=p_target::uuid;
    when 'set_country' then
      update public.nepocore_profiles set country=p_value where user_id=p_target::uuid;
    when 'review_flag' then
      update public.nepocore_fraud_flags set reviewed_at=now() where id=p_target::uuid and reviewed_at is null;
    when 'settings' then
      update public.nepocore_settings set maintenance=(p_target='on'),minimum_cents=nullif(p_value,'')::integer where id;
    else raise exception 'Unknown admin action';
  end case;
  if not found then raise exception 'Target unavailable'; end if;
  insert into public.nepocore_admin_audit_logs(actor,action,target,metadata) values(p_actor,p_action,p_target,jsonb_build_object('value',p_value));
end $$;

create function public.nepocore_reveal_destination(p_actor uuid,p_id uuid)
returns jsonb language plpgsql set search_path='' as $$
declare result jsonb;
begin
  if not exists(select 1 from public.nepocore_user_roles r join public.nepocore_profiles u using(user_id) where r.user_id=p_actor and role='admin' and status='active') then
    raise exception 'Admin required';
  end if;
  select jsonb_build_object('cipher',d.encrypted_destination,'user_id',w.user_id,'request_key',w.request_key)
    into result from public.nepocore_withdrawals w join public.nepocore_withdrawal_methods d on d.id=w.method_id
    where w.id=p_id and w.status='approved' and d.encrypted_destination is not null for share of w;
  if found then
    insert into public.nepocore_admin_audit_logs(actor,action,target) values(p_actor,'view_payout_destination',p_id);
  end if;
  return result;
end $$;
revoke execute on function public.nepocore_admin_change(uuid,text,text,text),public.nepocore_reveal_destination(uuid,uuid) from public,anon,authenticated;
grant execute on function public.nepocore_admin_change(uuid,text,text,text),public.nepocore_reveal_destination(uuid,uuid) to service_role;
commit;
