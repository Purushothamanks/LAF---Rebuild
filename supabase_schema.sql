-- Run this once in Supabase Dashboard -> SQL Editor (https://supabase.com/dashboard/project/mpymsolehyodfyamnpqn/sql/new)
-- Enables 24/7 end-to-end encrypted cross-device sync for LAF AI (lafsai.web.app)

create table if not exists public.laf_user_vault (
  user_hash text primary key,
  client_id text,
  encrypted_payload text not null,
  updated_at timestamptz not null default now()
);

alter table public.laf_user_vault enable row level security;

-- Partitioned by client-derived user_hash + AES-256-GCM encrypted_payload
drop policy if exists "LAF encrypted vault read" on public.laf_user_vault;
create policy "LAF encrypted vault read"
  on public.laf_user_vault for select
  using (true);

drop policy if exists "LAF encrypted vault insert" on public.laf_user_vault;
create policy "LAF encrypted vault insert"
  on public.laf_user_vault for insert
  with check (char_length(user_hash) >= 16);

drop policy if exists "LAF encrypted vault update" on public.laf_user_vault;
create policy "LAF encrypted vault update"
  on public.laf_user_vault for update
  using (char_length(user_hash) >= 16);

-- Enable Realtime postgres_changes streaming across devices
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'laf_user_vault'
  ) then
    alter publication supabase_realtime add table public.laf_user_vault;
  end if;
end $$;
