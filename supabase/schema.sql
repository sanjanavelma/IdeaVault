-- =====================================================================
-- IdeaVault — Supabase schema
-- Run this whole script once in: Supabase Dashboard → SQL Editor → New query
-- =====================================================================

-- gen_random_uuid() lives in pgcrypto (enabled by default on Supabase).
create extension if not exists pgcrypto;

create table if not exists public.ideas (
  id          uuid        primary key default gen_random_uuid(),
  title       text        not null check (char_length(title) between 1 and 200),
  notes       text        not null default '',
  urgency     text        not null default 'someday'
                          check (urgency in ('do_now', 'weekend', 'someday')),
  coolness    integer     not null default 3
                          check (coolness between 1 and 5),
  effort      text        not null default 'medium'
                          check (effort in ('quick', 'medium', 'big')),
  tag         text        not null default '',
  done        boolean     not null default false,
  created_at  timestamptz not null default now()
);

-- Speeds up the default "newest first" fetch.
create index if not exists ideas_created_at_idx on public.ideas (created_at desc);

-- ---------------------------------------------------------------------
-- Table privileges for the Data API roles
-- Newer Supabase projects don't automatically grant access on new tables,
-- which causes "permission denied for table ideas" (SQLSTATE 42501).
-- GRANT decides whether a role may touch the table at all; the RLS
-- policies below then decide which rows it can see or change.
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on table public.ideas to anon, authenticated;

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------
alter table public.ideas enable row level security;

-- ⚠️  STARTER POLICIES — PERSONAL / DEMO USE ONLY  ⚠️
-- These let ANYONE holding your anon key (which is visible in the deployed
-- site's js/config.js) read and write every idea. That is fine for a private
-- brain-dump URL, but NOT for an app you share publicly.
--
-- To lock it down later:
--   1. Add Supabase Auth and a column:  user_id uuid default auth.uid() references auth.users
--   2. Drop the four policies below.
--   3. Replace them with owner-only policies, e.g.
--        create policy "owner can read"  on public.ideas for select using (auth.uid() = user_id);
--        create policy "owner can write" on public.ideas for all
--          using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "ideas_select_anon" on public.ideas;
drop policy if exists "ideas_insert_anon" on public.ideas;
drop policy if exists "ideas_update_anon" on public.ideas;
drop policy if exists "ideas_delete_anon" on public.ideas;

create policy "ideas_select_anon" on public.ideas
  for select to anon, authenticated using (true);

create policy "ideas_insert_anon" on public.ideas
  for insert to anon, authenticated with check (true);

create policy "ideas_update_anon" on public.ideas
  for update to anon, authenticated using (true) with check (true);

create policy "ideas_delete_anon" on public.ideas
  for delete to anon, authenticated using (true);
