-- SnapTheory Data Intelligence: NFL reference data, results, officials, injuries, stats and weather (migration 014).
-- Loaded by the daily GitHub job (scripts/intel-nfl.mjs, nflverse, CC BY 4.0) through one service-role function,
-- and by the intel-collector Edge Function (nws_forecasts job, US National Weather Service).
-- Rules as everywhere else: first_seen timestamps are ours, provider fields are kept, changes create new versions
-- (injury states, event schedule changes), nothing is overwritten silently, and no gaps are filled.

-- Point-in-time weather lookups by event, and NWS grid/station lookups cached per venue.
create index if not exists weather_forecasts_event on intel.weather_forecasts (event_id, fetched_at);
create index if not exists weather_observations_event on intel.weather_observations (event_id);
create index if not exists events_league_start on intel.events (league_id, start_time);
create index if not exists stat_lines_event on intel.stat_lines (event_id, stat_group);
create index if not exists injury_reports_event on intel.injury_reports (league_id, report_date);

create or replace function public.intel_nfl_ingest(p_kind text, p_rows jsonb, p_observed_at timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_sport smallint; v_league int; v_prov smallint; n int := 0; n2 int := 0; r jsonb; v_event bigint; v_old intel.events;
  v_venue int; v_home int; v_away int; v_hash text; v_off bigint;
begin
  select id into v_sport from intel.sports where code = 'football';
  select id into v_league from intel.leagues where code = 'NFL';
  if v_league is null then
    insert into intel.leagues (sport_id, code, name) values (v_sport, 'NFL', 'NFL') returning id into v_league;
  end if;
  select id into v_prov from intel.providers where code = 'nflverse';

  if p_kind = 'venues' then
    -- {code, name, lat, lon, roof, surface, tz}
    insert into intel.venues (code, name, lat, lon, roof, surface, tz, country, source, attributes)
    select x->>'code', x->>'name', (x->>'lat')::float8, (x->>'lon')::float8, x->>'roof', x->>'surface', x->>'tz',
           coalesce(x->>'country', 'US'), 'snaptheory:stadiums', coalesce(x->'attributes', '{}')
      from jsonb_array_elements(p_rows) x
    on conflict (code) do update set name = excluded.name, lat = coalesce(excluded.lat, intel.venues.lat),
      lon = coalesce(excluded.lon, intel.venues.lon), roof = coalesce(excluded.roof, intel.venues.roof),
      surface = coalesce(excluded.surface, intel.venues.surface), tz = coalesce(excluded.tz, intel.venues.tz);
    get diagnostics n = row_count;

  elsif p_kind = 'teams' then
    -- {code, name, venue_code}
    insert into intel.teams (sport_id, league_id, code, name, venue_id)
    select v_sport, v_league, x->>'code', x->>'name', (select id from intel.venues v where v.code = x->>'venue_code')
      from jsonb_array_elements(p_rows) x
    on conflict (league_id, code) do update set name = excluded.name, venue_id = coalesce(excluded.venue_id, intel.teams.venue_id);
    get diagnostics n = row_count;

  elsif p_kind = 'events' then
    -- {key, season, stage, week, name, start_time, venue_code, home, away, neutral, status, attributes}
    for r in select * from jsonb_array_elements(p_rows) loop
      select id into v_venue from intel.venues where code = r->>'venue_code';
      select id into v_home from intel.teams where league_id = v_league and code = r->>'home';
      select id into v_away from intel.teams where league_id = v_league and code = r->>'away';
      select * into v_old from intel.events where natural_key = r->>'key';
      if not found then
        insert into intel.events (sport_id, league_id, season, stage, week, name, start_time, local_tz, venue_id, home_team_id, away_team_id,
                                  neutral_site, status, natural_key, attributes)
        values (v_sport, v_league, r->>'season', r->>'stage', r->>'week', r->>'name', (r->>'start_time')::timestamptz, 'America/New_York',
                v_venue, v_home, v_away, (r->>'neutral')::boolean, coalesce(r->>'status', 'scheduled'), r->>'key', coalesce(r->'attributes', '{}'))
        returning id into v_event;
        n := n + 1;
      elsif v_old.start_time is distinct from (r->>'start_time')::timestamptz or v_old.status is distinct from coalesce(r->>'status', 'scheduled')
            or v_old.venue_id is distinct from v_venue or v_old.attributes is distinct from coalesce(r->'attributes', '{}') then
        -- keep what we knew before the change (schedule moves, flex, venue changes, line/weather fields updated)
        insert into intel.event_versions (event_id, provider_id, observed_at, start_time, status, venue_id, data, hash)
        values (v_old.id, v_prov, p_observed_at, v_old.start_time, v_old.status, v_old.venue_id, v_old.attributes,
                md5(concat_ws('|', v_old.start_time, v_old.status, v_old.venue_id, v_old.attributes::text)))
        on conflict do nothing;
        update intel.events set start_time = (r->>'start_time')::timestamptz, status = coalesce(r->>'status', 'scheduled'), venue_id = v_venue,
               home_team_id = v_home, away_team_id = v_away, neutral_site = (r->>'neutral')::boolean, attributes = coalesce(r->'attributes', '{}'),
               stage = r->>'stage', week = r->>'week', name = r->>'name'
         where id = v_old.id;
        n2 := n2 + 1;
      end if;
    end loop;
    return jsonb_build_object('inserted', n, 'updated', n2);

  elsif p_kind = 'results' then
    -- {key, home_score, away_score, overtime, is_final, data}
    insert into intel.event_results (event_id, provider_id, observed_at, home_score, away_score, overtime, is_final, data, hash)
    select e.id, v_prov, p_observed_at, (x->>'home_score')::numeric, (x->>'away_score')::numeric, (x->>'overtime')::boolean,
           coalesce((x->>'is_final')::boolean, false), coalesce(x->'data', '{}'),
           md5(concat_ws('|', x->>'home_score', x->>'away_score', x->>'overtime', x->>'is_final'))
      from jsonb_array_elements(p_rows) x join intel.events e on e.natural_key = x->>'key'
    on conflict (event_id, provider_id, hash) do nothing;
    get diagnostics n = row_count;

  elsif p_kind = 'officials' then
    -- {key, name, role, official_key}
    insert into intel.officials (sport_id, name)
    select distinct v_sport, x->>'name' from jsonb_array_elements(p_rows) x where coalesce(x->>'name', '') <> ''
    on conflict (sport_id, name) do nothing;
    insert into intel.official_assignments (event_id, official_id, role, provider_id, first_seen_at)
    select e.id, o.id, x->>'role', v_prov, p_observed_at
      from jsonb_array_elements(p_rows) x
      join intel.events e on e.natural_key = x->>'key'
      join intel.officials o on o.sport_id = v_sport and o.name = x->>'name'
    on conflict (event_id, official_id, role) do nothing;
    get diagnostics n = row_count;

  elsif p_kind = 'injuries' then
    -- {player_key, player_name, team, key (event), report_date, report_status, practice_status, body_part, data}
    -- A new row only when a player's reported state changes; first_seen_at is when we first saw that state.
    insert into intel.injury_reports (provider_id, league_id, event_id, team_code, player_key, player_name, report_status, practice_status,
                                      body_part, report_date, first_seen_at, hash, data)
    select v_prov, v_league, (select id from intel.events e where e.natural_key = x->>'key'), x->>'team', x->>'player_key', x->>'player_name',
           nullif(x->>'report_status', ''), nullif(x->>'practice_status', ''), nullif(x->>'body_part', ''), (x->>'report_date')::date, p_observed_at,
           md5(concat_ws('|', x->>'report_status', x->>'practice_status', x->>'body_part', (x->'data')::text)), coalesce(x->'data', '{}')
      from jsonb_array_elements(p_rows) x
    on conflict (provider_id, player_key, report_date, hash) do nothing;
    get diagnostics n = row_count;

  elsif p_kind = 'stats' then
    -- {key, entity_type, entity_key, stat_group, is_final, stats}
    insert into intel.stat_lines (provider_id, event_id, entity_type, entity_key, stat_group, observed_at, is_final, stats, hash)
    select v_prov, (select id from intel.events e where e.natural_key = x->>'key'), x->>'entity_type', x->>'entity_key', x->>'stat_group',
           p_observed_at, coalesce((x->>'is_final')::boolean, true), x->'stats', md5((x->'stats')::text)
      from jsonb_array_elements(p_rows) x
    on conflict (provider_id, event_id, entity_type, entity_key, stat_group, hash) do nothing;
    get diagnostics n = row_count;

  elsif p_kind = 'links' then
    -- {provider_event_key, key}: Kalshi NFL events -> canonical games (matched on teams + date from the schedule)
    update intel.provider_events pe set event_id = e.id, match_method = 'schedule:teams+date'
      from jsonb_array_elements(p_rows) x join intel.events e on e.natural_key = x->>'key'
     where pe.provider_event_key = x->>'provider_event_key' and pe.event_id is null;
    get diagnostics n = row_count;

  else
    raise exception 'unknown kind %', p_kind;
  end if;
  return jsonb_build_object('rows', n);
end $$;

-- Kalshi NFL events not yet linked to a canonical game (the daily job matches them with the schedule).
create or replace function public.intel_nfl_unlinked() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(pe.provider_event_key), '[]') from intel.provider_events pe join intel.leagues l on l.id = pe.league_id
   where l.code = 'NFL' and pe.event_id is null
$$;

revoke all on function public.intel_nfl_ingest(text, jsonb, timestamptz), public.intel_nfl_unlinked() from public, anon, authenticated;
grant execute on function public.intel_nfl_ingest(text, jsonb, timestamptz), public.intel_nfl_unlinked() to service_role;

-- Games the weather collector should look at: outdoor or retractable venues with coordinates.
create or replace function intel.nws_targets(p_mode text) returns table (event_id bigint, venue_id int, lat float8, lon float8, roof text,
  kickoff timestamptz, venue_attrs jsonb) language sql stable as $$
  select e.id, v.id, v.lat, v.lon, coalesce(e.attributes->>'roof', v.roof), e.start_time, v.attributes
    from intel.events e join intel.venues v on v.id = e.venue_id join intel.leagues l on l.id = e.league_id
   where l.code = 'NFL' and v.lat is not null and coalesce(e.attributes->>'roof', v.roof) in ('outdoors', 'open', 'retractable')
     and case p_mode
           when 'forecast' then e.start_time between now() and now() + interval '7 days'
           else e.start_time between now() - interval '3 days' and now() - interval '5 hours'
                and not exists (select 1 from intel.weather_observations o where o.event_id = e.id)
         end
   order by e.start_time
$$;

update intel.collectors set description = 'NWS hourly forecasts for upcoming outdoor/retractable NFL games (every 3 h, within 7 days) and the observed weather after each game',
       interval_seconds = 10800, max_gap_seconds = 21600 where code = 'nws_forecasts';
update intel.collectors set description = 'NFL schedule and results (1999+), officials, injury report versions, weekly player stats and snap counts from nflverse; links Kalshi NFL events to games (daily GitHub job)'
 where code = 'nflverse_daily';

select cron.schedule('intel-nws', '23 */3 * * *', $$select intel.invoke_collector('nws_forecasts')$$);

alter function intel.nws_targets(text) set search_path = intel, pg_catalog, extensions;
