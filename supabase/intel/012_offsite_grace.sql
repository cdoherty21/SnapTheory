-- SnapTheory Data Intelligence: keep archive files in Supabase Storage for 3 days before moving them to GitHub
-- (migration 012). scripts/fetch-intel.mjs (daily "Sync NFL exchange archive" workflow) reads new archive parts
-- straight from Storage once each; the grace period gives it three daily chances before the Storage copy goes.
-- Files under derived/ are not in the manifest, so the mover never touches them.
create or replace function public.intel_archive_pending(p_limit int default 200) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.id), '[]') from (
    select m.id, m.dataset, m.day, m.part, m.version, m.rows, m.sha256, m.bytes, m.location,
           m.storage_location, m.gh_release, m.gh_asset, m.moved_at
      from intel.archive_manifest m
     where m.verified_at is not null and m.storage_deleted_at is null
       and (m.moved_at is not null or m.verified_at < now() - interval '3 days')
     order by m.id limit least(greatest(p_limit, 1), 1000)) x
$$;
revoke all on function public.intel_archive_pending(int) from public, anon, authenticated;
grant execute on function public.intel_archive_pending(int) to service_role;
