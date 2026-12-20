-- Apply only after review. Share snapshots are immutable and owned by their creator.
create schema if not exists private;

create table if not exists public.config_share_snapshots (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now(),
  unique (id, owner_id)
);

create table if not exists public.config_share_codes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  snapshot_id uuid not null,
  code text not null unique check (code ~ '^GCV-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$'),
  allow_clone boolean not null default true,
  expires_at timestamptz not null default (now() + interval '24 hours'),
  max_uses integer check (max_uses is null or max_uses > 0),
  use_count integer not null default 0 check (use_count >= 0),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (snapshot_id, owner_id) references public.config_share_snapshots(id, owner_id) on delete cascade,
  constraint share_codes_ttl_24h check (expires_at > created_at and expires_at <= created_at + interval '24 hours')
);

alter table public.config_share_codes
  alter column expires_at set default (now() + interval '24 hours'),
  alter column expires_at set not null,
  alter column created_at set not null;
alter table public.config_share_codes drop constraint if exists share_codes_ttl_24h;
alter table public.config_share_codes add constraint share_codes_ttl_24h
  check (expires_at > created_at and expires_at <= created_at + interval '24 hours');

create index if not exists config_share_codes_owner_idx on public.config_share_codes(owner_id);
alter table public.config_share_snapshots enable row level security;
alter table public.config_share_codes enable row level security;
revoke all on public.config_share_snapshots, public.config_share_codes from public, anon, authenticated;
grant select on public.config_share_snapshots, public.config_share_codes to authenticated;
drop policy if exists "owners read share snapshots" on public.config_share_snapshots;
create policy "owners read share snapshots" on public.config_share_snapshots for select to authenticated using ((select auth.uid()) = owner_id);
drop policy if exists "owners read share codes" on public.config_share_codes;
create policy "owners read share codes" on public.config_share_codes for select to authenticated using ((select auth.uid()) = owner_id);

-- One row per account bounds storage; all attempts, including invalid codes, count.
create table if not exists private.config_share_attempts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  attempts integer not null check (attempts > 0)
);
revoke all on private.config_share_attempts from public, anon, authenticated;

create table if not exists private.config_share_redemptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  share_id uuid not null references public.config_share_codes(id) on delete cascade,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
revoke all on private.config_share_redemptions from public, anon, authenticated;

create or replace function public.create_config_share_code(p_profile_id uuid, p_code text, p_allow_clone boolean default true, p_max_uses integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_profile public.gear_profiles%rowtype; v_snapshot uuid; v_share public.config_share_codes%rowtype; v_code text := upper(trim(p_code));
begin
  if v_user is null then raise exception 'authentication_required'; end if;
  if v_code is null or v_code !~ '^GCV-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$' then raise exception 'invalid_code'; end if;
  if p_allow_clone is null or (p_max_uses is not null and p_max_uses <= 0) then raise exception 'invalid_options'; end if;
  select * into v_profile from public.gear_profiles where id = p_profile_id and user_id = v_user;
  if not found then raise exception 'profile_not_found'; end if;
  insert into public.config_share_snapshots(owner_id,payload) values (v_user, to_jsonb(v_profile) - 'id' - 'user_id' - 'created_at' - 'updated_at') returning id into v_snapshot;
  insert into public.config_share_codes(owner_id,snapshot_id,code,allow_clone,max_uses) values (v_user,v_snapshot,v_code,p_allow_clone,p_max_uses) returning * into v_share;
  return jsonb_build_object('id',v_share.id,'code',v_share.code,'allow_clone',v_share.allow_clone,'expires_at',v_share.expires_at,'max_uses',v_share.max_uses,'use_count',v_share.use_count,'revoked_at',v_share.revoked_at);
end $$;

create or replace function public.revoke_config_share_code(p_share_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  update public.config_share_codes set revoked_at = coalesce(revoked_at,now()) where id = p_share_id and owner_id = auth.uid();
  return found;
end $$;

create or replace function public.redeem_config_share_code(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_code text := upper(trim(p_code)); v_share public.config_share_codes%rowtype; v_payload jsonb; v_attempts integer; v_redemption uuid;
begin
  if v_user is null then return jsonb_build_object('status','invalid'); end if;
  insert into private.config_share_attempts(user_id,window_start,attempts) values (v_user,now(),1)
  on conflict (user_id) do update set
    window_start = case when private.config_share_attempts.window_start <= now() - interval '1 minute' then now() else private.config_share_attempts.window_start end,
    attempts = case when private.config_share_attempts.window_start <= now() - interval '1 minute' then 1 else private.config_share_attempts.attempts + 1 end
  returning attempts into v_attempts;
  if v_attempts > 20 then return jsonb_build_object('status','rate_limited'); end if;
  if v_code is null or v_code !~ '^GCV-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$' then return jsonb_build_object('status','invalid'); end if;
  select * into v_share from public.config_share_codes where code = v_code for update;
  if not found then return jsonb_build_object('status','invalid'); end if;
  if v_share.revoked_at is not null then return jsonb_build_object('status','revoked'); end if;
  if v_share.expires_at <= now() or v_share.expires_at <= clock_timestamp() then return jsonb_build_object('status','expired'); end if;
  if v_share.max_uses is not null and v_share.use_count >= v_share.max_uses then return jsonb_build_object('status','limit_reached'); end if;
  select payload into v_payload from public.config_share_snapshots where id = v_share.snapshot_id and owner_id = v_share.owner_id;
  if v_payload is null or jsonb_typeof(v_payload) <> 'object' then return jsonb_build_object('status','invalid'); end if;
  update public.config_share_codes set use_count = use_count + 1 where id = v_share.id;
  if v_share.allow_clone then
    insert into private.config_share_redemptions(user_id,share_id) values (v_user,v_share.id) returning id into v_redemption;
  end if;
  return jsonb_build_object('status','ok','payload',v_payload,'allow_clone',v_share.allow_clone,'expires_at',v_share.expires_at,'redemption_id',v_redemption);
end $$;

create or replace function public.clone_config_share_code(p_redemption_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_receipt private.config_share_redemptions%rowtype; v_share public.config_share_codes%rowtype; v_payload jsonb; v_source public.gear_profiles%rowtype; v_new public.gear_profiles%rowtype;
begin
  if v_user is null then return jsonb_build_object('status','invalid'); end if;
  select * into v_receipt from private.config_share_redemptions where id = p_redemption_id and user_id = v_user for update;
  if not found or v_receipt.used_at is not null then return jsonb_build_object('status','invalid'); end if;
  select * into v_share from public.config_share_codes where id = v_receipt.share_id for update;
  if not found then return jsonb_build_object('status','invalid'); end if;
  if v_share.revoked_at is not null then return jsonb_build_object('status','revoked'); end if;
  if v_share.expires_at <= now() or v_share.expires_at <= clock_timestamp() then return jsonb_build_object('status','expired'); end if;
  if not v_share.allow_clone then return jsonb_build_object('status','clone_disabled'); end if;
  select payload into v_payload from public.config_share_snapshots where id = v_share.snapshot_id and owner_id = v_share.owner_id;
  if v_payload is null or jsonb_typeof(v_payload) <> 'object' then return jsonb_build_object('status','invalid'); end if;
  v_source := jsonb_populate_record(null::public.gear_profiles, v_payload);
  insert into public.gear_profiles(user_id,name,game,mouse_model,dpi,polling_rate,sensitivity,ads_sensitivity,native_width,native_height,custom_width,custom_height,refresh_rate,scaling_mode)
  values (v_user,v_source.name,v_source.game,v_source.mouse_model,v_source.dpi,v_source.polling_rate,v_source.sensitivity,v_source.ads_sensitivity,v_source.native_width,v_source.native_height,v_source.custom_width,v_source.custom_height,v_source.refresh_rate,v_source.scaling_mode)
  returning * into v_new;
  update private.config_share_redemptions set used_at = now() where id = v_receipt.id;
  return jsonb_build_object('status','ok','profile',to_jsonb(v_new));
end $$;

revoke all on function public.create_config_share_code(uuid,text,boolean,integer) from public, anon, authenticated;
revoke all on function public.revoke_config_share_code(uuid) from public, anon, authenticated;
revoke all on function public.redeem_config_share_code(text) from public, anon, authenticated;
revoke all on function public.clone_config_share_code(uuid) from public, anon, authenticated;
grant execute on function public.create_config_share_code(uuid,text,boolean,integer) to authenticated;
grant execute on function public.revoke_config_share_code(uuid) to authenticated;
grant execute on function public.redeem_config_share_code(text) to authenticated;
grant execute on function public.clone_config_share_code(uuid) to authenticated;
