-- SnapTheory Data Intelligence: permanent off-site archive in GitHub Releases (migration 009).
-- Supabase Storage is only a staging area. A daily GitHub Actions job (.github/workflows/intel-archive.yml)
-- copies each verified archive object into a release asset of the private repo, downloads it again and checks
-- the sha256, records the new location here, and only then deletes the Storage copy.
-- Every function below is for the service role only (GitHub Actions / the local dataset loader). Nothing is
-- callable by anon or signed-in users.
alter table intel.archive_manifest
  add column if not exists storage_location   text,          -- original Supabase Storage location
  add column if not exists gh_release         text,          -- release tag, e.g. intel-quotes-2026-11
  add column if not exists gh_asset           text,          -- asset file name inside that release
  add column if not exists gh_asset_id        bigint,
  add column if not exists moved_at           timestamptz,   -- GitHub copy uploaded AND re-downloaded with matching sha256
  add column if not exists storage_deleted_at timestamptz;   -- Storage copy removed (only ever after moved_at)

insert into intel.collectors (code, provider_code, description, interval_seconds, max_gap_seconds, config) values
  ('archive_github', 'kalshi', 'Copy verified archive objects from Supabase Storage to GitHub Release assets, verify, then free Storage',
   86400, 172800, '{"runner":"github-actions"}')
on conflict (code) do nothing;

-- Work list: verified objects whose Storage copy still exists (not moved yet, or moved but not deleted yet).
create or replace function public.intel_archive_pending(p_limit int default 200) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.id), '[]') from (
    select m.id, m.dataset, m.day, m.part, m.version, m.rows, m.sha256, m.bytes, m.location,
           m.storage_location, m.gh_release, m.gh_asset, m.moved_at
      from intel.archive_manifest m
     where m.verified_at is not null and m.storage_deleted_at is null
     order by m.id limit least(greatest(p_limit, 1), 1000)) x
$$;

-- Record a verified GitHub copy. Refuses if the sha256 differs from the one recorded at export time.
create or replace function public.intel_archive_mark_moved(p_id bigint, p_release text, p_asset text,
                                                           p_asset_id bigint, p_sha256 text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m intel.archive_manifest;
begin
  select * into m from intel.archive_manifest where id = p_id for update;
  if not found then raise exception 'manifest row % not found', p_id; end if;
  if m.verified_at is null then raise exception 'manifest row % was never verified', p_id; end if;
  if m.sha256 <> p_sha256 then raise exception 'sha256 mismatch for manifest row % (expected %, got %)', p_id, m.sha256, p_sha256; end if;
  if m.moved_at is not null then
    if m.gh_release = p_release and m.gh_asset = p_asset then return jsonb_build_object('already', true); end if;
    raise exception 'manifest row % already moved to %/%', p_id, m.gh_release, m.gh_asset;
  end if;
  update intel.archive_manifest
     set storage_location = location, location = 'github-release:' || p_release || '/' || p_asset,
         gh_release = p_release, gh_asset = p_asset, gh_asset_id = p_asset_id, moved_at = now()
   where id = p_id;
  return jsonb_build_object('moved', true);
end $$;

-- Record that the Storage copy is gone. Only allowed once a verified GitHub copy is recorded.
create or replace function public.intel_archive_mark_storage_deleted(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  update intel.archive_manifest set storage_deleted_at = now()
   where id = p_id and moved_at is not null and storage_deleted_at is null;
  if not found then raise exception 'manifest row % has no verified GitHub copy (or Storage copy already deleted)', p_id; end if;
  return jsonb_build_object('deleted', true);
end $$;

-- Full catalog of objects held in GitHub (paged by id; the loader uses it to find and verify files).
create or replace function public.intel_archive_catalog(p_after_id bigint default 0, p_limit int default 1000) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.id), '[]') from (
    select m.id, m.dataset, m.day, m.part, m.version, m.rows, m.sha256, m.bytes, m.gh_release, m.gh_asset, m.gh_asset_id,
           m.verified_at, m.pruned_at, m.moved_at
      from intel.archive_manifest m
     where m.moved_at is not null and m.id > p_after_id
     order by m.id limit least(greatest(p_limit, 1), 5000)) x
$$;

-- Run logging for jobs that run outside Supabase (GitHub Actions), so the quality checks and the admin page
-- see them like any other collector.
create or replace function public.intel_external_run_start(p_collector text) returns bigint
language sql security definer set search_path = '' as $$ select intel.run_start(p_collector) $$;
create or replace function public.intel_external_run_finish(p_run bigint, p_status text, p_stats jsonb, p_error text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('ok', 'error', 'partial') then raise exception 'bad status %', p_status; end if;
  perform intel.run_finish(p_run, p_status, coalesce(p_stats, '{}'), p_error);
end $$;

-- Hot (not yet archived) quote intervals in the same self-contained format as the archive files, so a model
-- can combine both. Only intervals that started at or after p_from (keeps egress small). Paged by id, at most 5000 per call (returned as one jsonb array to avoid row caps).
create or replace function public.intel_export_hot_quotes(p_from timestamptz, p_after_id bigint default 0, p_limit int default 5000) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.doc order by x.id), '[]') from (
  select q.id, jsonb_strip_nulls(jsonb_build_object(
    'id', q.id, 'provider', p.code, 'book', b.code, 'league', l.code, 'sport', sp.code, 'event', pe.provider_event_key,
    'event_start', pe.start_time, 'market', mk.provider_market_key, 'market_type', mk.market_type, 'period', mk.period,
    'market_name', mk.market_name, 'subject', mk.subject, 'market_line', mk.line, 'selection', s.provider_selection_key,
    'selection_name', s.name, 'side', s.side, 'first_seen_at', q.first_seen_at, 'last_seen_at', q.last_seen_at,
    'obs_count', q.obs_count, 'after_gap', q.after_gap, 'continues_quote', q.continues_quote, 'is_live', q.is_live,
    'status', q.status, 'line', q.line, 'price_american', q.price_american, 'price_decimal', q.price_decimal,
    'implied_prob', q.implied_prob, 'bid', q.bid, 'ask', q.ask, 'last_trade', q.last_trade, 'bid_size', q.bid_size,
    'ask_size', q.ask_size, 'volume_first', q.volume_first, 'volume_last', q.volume_last, 'oi_first', q.oi_first,
    'oi_last', q.oi_last, 'max_wager', q.max_wager, 'provider_ts', q.provider_ts, 'run_id', q.run_id)) doc
  from intel.quotes q
  join intel.selections s on s.id = q.selection_id
  join intel.markets mk on mk.id = s.market_id
  join intel.providers p on p.id = mk.provider_id
  join intel.books b on b.id = mk.book_id
  left join intel.provider_events pe on pe.id = mk.provider_event_id
  left join intel.leagues l on l.id = pe.league_id
  left join intel.sports sp on sp.id = l.sport_id
  where q.first_seen_at >= p_from and q.id > p_after_id
  order by q.id limit least(greatest(p_limit, 1), 5000)) x
$$;

-- Settlements (labels) observed since a time, for markets that are still hot. Archived markets carry theirs.
create or replace function public.intel_export_settlements(p_since timestamptz) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('provider', p.code, 'book', b.code, 'market', ms.provider_market_key,
           'result', ms.result, 'value', ms.settled_value, 'observed_at', ms.observed_at) order by ms.observed_at), '[]')
    from intel.market_settlements ms join intel.providers p on p.id = ms.provider_id join intel.books b on b.id = ms.book_id
   where ms.observed_at >= p_since
$$;

revoke all on function public.intel_archive_pending(int), public.intel_archive_mark_moved(bigint, text, text, bigint, text),
  public.intel_archive_mark_storage_deleted(bigint), public.intel_archive_catalog(bigint, int),
  public.intel_external_run_start(text), public.intel_external_run_finish(bigint, text, jsonb, text),
  public.intel_export_hot_quotes(timestamptz, bigint, int), public.intel_export_settlements(timestamptz)
  from public, anon, authenticated;
grant execute on function public.intel_archive_pending(int), public.intel_archive_mark_moved(bigint, text, text, bigint, text),
  public.intel_archive_mark_storage_deleted(bigint), public.intel_archive_catalog(bigint, int),
  public.intel_external_run_start(text), public.intel_external_run_finish(bigint, text, jsonb, text),
  public.intel_export_hot_quotes(timestamptz, bigint, int), public.intel_export_settlements(timestamptz)
  to service_role;
