-- ============================================================================
-- WONDER Phase 1 Database Schema (Supabase Postgres)
-- Run this in Supabase SQL Editor: https://supabase.com/dashboard/project/_/sql
-- ============================================================================

create extension if not exists "pgcrypto";

-- 1. User Profiles (extends Supabase auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text,
  role text,
  languages text[] not null default '{}',
  goals text[] not null default '{}',
  tier text not null default 'starter' check (tier in ('starter', 'creator', 'studio')),
  credits_remaining integer not null default 10000,
  onboarding_completed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Media Assets stored in Cloudflare R2 (wonder-media)
create table if not exists public.assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid,
  name text not null,
  kind text not null check (kind in ('audio', 'video', 'image')),
  mime_type text not null,
  r2_key text not null unique,
  public_url text,
  size_bytes bigint not null default 0,
  duration_seconds numeric,
  origin_studio text not null default 'create' check (origin_studio in ('overview', 'voice', 'visual', 'create')),
  created_at timestamptz not null default now()
);

create index if not exists idx_assets_user_id on public.assets(user_id);
create index if not exists idx_assets_kind on public.assets(kind);

-- 3. Voice Profiles (Starter & Consent-Verified Clones)
create table if not exists public.voices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete cascade,
  name text not null,
  accent text not null default 'Nigerian English',
  style text not null default 'Studio Neutral',
  is_custom boolean not null default false,
  consent_verified boolean not null default false,
  reference_asset_id uuid references public.assets(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_voices_user_id on public.voices(user_id);

-- 4. Studio Projects (Create Studio multi-lane concave timelines)
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null default 'Untitled WONDER Project',
  status text not null default 'draft' check (status in ('draft', 'processing', 'completed', 'failed')),
  active_studio text not null default 'create' check (active_studio in ('overview', 'voice', 'visual', 'create')),
  timeline jsonb not null default '{
    "aspectRatio": "16:9",
    "resolution": "1080p",
    "mouthSynced": false,
    "videoLane1": [],
    "videoLane2": [],
    "audioLane1": [],
    "audioLane2": []
  }'::jsonb,
  last_export_asset_id uuid references public.assets(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_projects_user_id on public.projects(user_id);

-- 5. Async Inference & Render Jobs (Voice, Visual, Mouth-Sync, FFmpeg Export)
create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  type text not null check (type in (
    'voice_tts',
    'voice_clone',
    'voice_convert',
    'visual_face',
    'visual_body',
    'mouth_sync',
    'create_export'
  )),
  status text not null default 'queued' check (status in ('queued', 'processing', 'completed', 'failed')),
  provider text not null default 'mock' check (provider in ('mock', 'modal', 'fal', 'ffmpeg')),
  progress_percent integer not null default 0 check (progress_percent >= 0 and progress_percent <= 100),
  step_message text,
  input_payload jsonb not null default '{}'::jsonb,
  output_asset_id uuid references public.assets(id) on delete set null,
  output_url text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_jobs_user_id on public.jobs(user_id);
create index if not exists idx_jobs_status on public.jobs(status);

-- ============================================================================
-- Row Level Security (RLS)
-- ============================================================================

alter table public.profiles enable row level security;
alter table public.assets enable row level security;
alter table public.voices enable row level security;
alter table public.projects enable row level security;
alter table public.jobs enable row level security;

create policy "Users view own profile" on public.profiles
  for select using (auth.uid() = id);
create policy "Users update own profile" on public.profiles
  for update using (auth.uid() = id);

create policy "Users manage own assets" on public.assets
  for all using (auth.uid() = user_id);

create policy "Users view starter and own voices" on public.voices
  for select using (user_id is null or auth.uid() = user_id);
create policy "Users manage own voices" on public.voices
  for insert with check (auth.uid() = user_id);
create policy "Users delete own voices" on public.voices
  for delete using (auth.uid() = user_id);

create policy "Users manage own projects" on public.projects
  for all using (auth.uid() = user_id);

create policy "Users manage own jobs" on public.jobs
  for all using (auth.uid() = user_id);

-- Auto-create profile when a new Supabase auth user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();
