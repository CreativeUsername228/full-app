-- Initial schema. Review the destination database before applying elsewhere.
create table public.gear_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 120),
  game text not null check (game in ('CS2', 'Valorant', 'Fortnite', 'Roblox')),
  mouse_model text not null default '',
  dpi numeric not null check (dpi > 0),
  polling_rate integer not null check (polling_rate > 0),
  sensitivity numeric not null check (sensitivity > 0),
  ads_sensitivity numeric not null check (ads_sensitivity > 0),
  native_width integer not null check (native_width > 0),
  native_height integer not null check (native_height > 0),
  custom_width integer not null check (custom_width > 0),
  custom_height integer not null check (custom_height > 0),
  refresh_rate integer not null check (refresh_rate > 0),
  scaling_mode text not null check (scaling_mode in ('native', 'stretched', 'aspect', 'centered')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.driver_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  note text not null check (length(trim(note)) between 1 and 2000),
  tags text[] not null default '{}' check (tags <@ array['FPS', 'Input Lag', 'Visuals', 'Fix']::text[]),
  created_at timestamptz not null default now()
);

create index gear_profiles_user_id_idx on public.gear_profiles(user_id);
create index driver_logs_user_id_created_at_idx on public.driver_logs(user_id, created_at desc);
alter table public.gear_profiles enable row level security;
alter table public.driver_logs enable row level security;
grant select, insert, update, delete on public.gear_profiles, public.driver_logs to authenticated;
create policy "owners manage profiles" on public.gear_profiles for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "owners manage logs" on public.driver_logs for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
