-- Applied to SnapTheory Supabase on November 8, 2026.
-- Optional source tracking of automatically settled bets.
alter table public.tracker_bets
  add column if not exists game_id text,
  add column if not exists auto_grade_enabled boolean not null default true,
  add column if not exists auto_grade_source text,
  add column if not exists auto_grade_explanation text,
  add column if not exists auto_graded_at timestamptz;
create index if not exists tracker_pending_grade_idx
 on public.tracker_bets(status,created_at)
 where status='pending' and auto_grade_enabled=true;
