-- Run this once in Supabase: Dashboard -> SQL Editor -> New query -> Run

create table if not exists public.user_data (
  user_id        uuid primary key references auth.users(id) on delete cascade,
  videos         jsonb not null default '[]'::jsonb,
  suggested_tags jsonb not null default '[]'::jsonb,
  channel_tags   jsonb not null default '{}'::jsonb,
  updated_at     timestamptz not null default now()
);

-- Every user can only see and change their own row.
alter table public.user_data enable row level security;

create policy "read own data"   on public.user_data
  for select using (auth.uid() = user_id);
create policy "insert own data" on public.user_data
  for insert with check (auth.uid() = user_id);
create policy "update own data" on public.user_data
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "delete own data" on public.user_data
  for delete using (auth.uid() = user_id);

-- Server-side timestamp so devices with wrong clocks can't confuse syncing.
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists user_data_touch on public.user_data;
create trigger user_data_touch
  before insert or update on public.user_data
  for each row execute function public.touch_updated_at();
