-- SnapTheory Data Intelligence: readable board and line-move views for the owner data page (migration 010).
-- Same rule as migration 006: every function re-checks the single verified owner identity; nothing for anon.

-- Current board: one row per selection with its latest price and its price 24 hours earlier (as observed then).
create or replace function public.intel_admin_board(p_league text default null, p_market_type text default null,
                                                    p_text text default null, p_limit int default 500) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.intel_is_owner() then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(x), '[]') from (
    select jsonb_build_object('league', l.code, 'sport', sp.code, 'event', pe.provider_event_key, 'event_title', pe.title,
      'event_time', pe.start_time, 'market', mk.provider_market_key, 'type', mk.market_type, 'period', mk.period,
      'name', mk.market_name, 'subject', mk.subject, 'line', coalesce(q.line, mk.line), 'selection', coalesce(s.name, s.provider_selection_key),
      'bid', q.bid, 'ask', q.ask, 'last', q.last_trade, 'implied', q.implied_prob, 'american', q.price_american,
      'decimal', q.price_decimal, 'volume', q.volume_last, 'open_interest', q.oi_last, 'status', q.status, 'is_live', q.is_live,
      'price_since', q.first_seen_at, 'last_checked', c.last_seen_at,
      'implied_24h_ago', p.implied_prob, 'change_24h', q.implied_prob - p.implied_prob,
      'intervals', (select count(*) from intel.quotes q2 where q2.selection_id = s.id)) x
      from intel.quote_current c
      join intel.quotes q on q.id = c.quote_id and q.first_seen_at = c.first_seen_at
      join intel.selections s on s.id = c.selection_id
      join intel.markets mk on mk.id = s.market_id
      join intel.provider_events pe on pe.id = mk.provider_event_id
      join intel.leagues l on l.id = pe.league_id
      join intel.sports sp on sp.id = l.sport_id
      left join lateral (select q3.implied_prob from intel.quotes q3 where q3.selection_id = s.id
                           and q3.first_seen_at <= now() - interval '24 hours' order by q3.first_seen_at desc limit 1) p on true
     where c.last_seen_at > now() - interval '6 hours'
       and (p_league is null or l.code = p_league)
       and (p_market_type is null or mk.market_type = p_market_type)
       and (p_text is null or mk.market_name ilike '%' || p_text || '%' or mk.provider_market_key ilike '%' || p_text || '%'
            or mk.subject ilike '%' || p_text || '%' or s.name ilike '%' || p_text || '%')
     order by pe.start_time nulls last, pe.provider_event_key, mk.market_type, mk.line nulls first, mk.provider_market_key
     limit least(greatest(p_limit, 1), 2000)) s);
end $$;

-- Biggest moves: selections whose implied probability changed most over the last p_hours (observed values only).
create or replace function public.intel_admin_movers(p_league text default null, p_hours int default 24, p_limit int default 100)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.intel_is_owner() then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(x order by abs((x->>'change')::numeric) desc), '[]') from (
    select jsonb_build_object('league', l.code, 'event', pe.provider_event_key, 'event_time', pe.start_time,
      'market', mk.provider_market_key, 'type', mk.market_type, 'name', mk.market_name, 'line', coalesce(q.line, mk.line),
      'selection', coalesce(s.name, s.provider_selection_key), 'implied_then', p.implied_prob, 'implied_now', q.implied_prob,
      'change', q.implied_prob - p.implied_prob, 'then_seen', p.first_seen_at, 'price_since', q.first_seen_at,
      'volume', q.volume_last) x
      from intel.quote_current c
      join intel.quotes q on q.id = c.quote_id and q.first_seen_at = c.first_seen_at
      join intel.selections s on s.id = c.selection_id
      join intel.markets mk on mk.id = s.market_id
      join intel.provider_events pe on pe.id = mk.provider_event_id
      join intel.leagues l on l.id = pe.league_id
      join lateral (select q3.implied_prob, q3.first_seen_at from intel.quotes q3 where q3.selection_id = s.id
                      and q3.first_seen_at <= now() - make_interval(hours => least(greatest(p_hours, 1), 72))
                    order by q3.first_seen_at desc limit 1) p on true
     where c.last_seen_at > now() - interval '6 hours'
       and (p_league is null or l.code = p_league)
       and q.implied_prob is not null and p.implied_prob is not null and q.implied_prob <> p.implied_prob
     order by abs(q.implied_prob - p.implied_prob) desc
     limit least(greatest(p_limit, 1), 500)) s);
end $$;

revoke all on function public.intel_admin_board(text, text, text, int), public.intel_admin_movers(text, int, int) from public, anon;
grant execute on function public.intel_admin_board(text, text, text, int), public.intel_admin_movers(text, int, int) to authenticated, service_role;
