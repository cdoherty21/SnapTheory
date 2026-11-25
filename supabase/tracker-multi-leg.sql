-- Multi-leg bets (applied 2026-11-25): teaser and round robin bet types, and the legs of a parlay /
-- teaser / round robin stored as a JSON array ([{ selection, market, team, away, home }]).
alter table public.tracker_bets drop constraint tracker_bets_market_check;
alter table public.tracker_bets add constraint tracker_bets_market_check check (market = any (array['spread','moneyline','total','player_prop','parlay','teaser','round_robin','other']));
alter table public.tracker_bets add column if not exists legs jsonb;
alter table public.tracker_bets add constraint tracker_bets_legs_shape check (legs is null or (jsonb_typeof(legs) = 'array' and jsonb_array_length(legs) between 2 and 20 and pg_column_size(legs) <= 20000));
