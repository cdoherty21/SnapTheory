# Data sources: what is really free (audit, November 2026)

Rule for this project: **$0 recurring cost**, and only sources whose terms allow what we do. Snap Theory shows
ads, so it counts as **commercial use**. Every claim below was checked against the provider's own pages on
2026-11-06; quotes are from those pages. Re-check before relying on a source for something new.

## Summary

| Need | Source | Free? | Allowed for us? | Use it? |
|---|---|---|---|---|
| Game odds from several US sportsbooks | The Odds API, Starter plan | Yes, 500 credits/month, free key by email | Yes, including commercial use | **Yes** (once the key is added) |
| NFL player prop odds | The Odds API, Starter plan | Yes, but each game costs credits | Yes | **Yes, budgeted** (see below) |
| Historical sportsbook odds | The Odds API | **No** (paid plans only) | n/a | No. Use nflverse closing lines (already in use) |
| Game, spread, total and player-prop prices (prediction market) | Kalshi public market data | Yes, no key | **Yes**: the owner read Kalshi's Developer Agreement and confirmed displaying prices is allowed | **Yes** (every 3 hours) |
| Game, spread and total prices for every game ~2 weeks ahead, plus some player lines (prediction market) | Polymarket public API (Gamma + order-book prices) | Yes, no key | **Yes, with care**: the terms forbid scraping the website and reselling data to trading firms or data vendors; we read the documented public API within its published limits and show prices to readers with attribution | **Yes** (snapshot every 3 hours, live prices every minute) |
| Live DraftKings and FanDuel game lines | SharpAPI free tier | Yes, no card: 12 requests/min, 2 sportsbooks, 60-second delay | **Yes**: display to our users is allowed when side-by-side odds are a feature of a larger product (terms 5.1), with the credit "Data provided by SharpAPI" (5.4) | **Yes** (live on the Odds page once the key is set) |
| Game lines and player props from ~9 US sportsbooks | SportsGameOdds free "Amateur" plan | Yes: 2,500 games (event objects) a month, 10 requests/min, ~10-minute refresh; a card is required at sign-up but never charged | **Yes**: data may be shown to end users inside an app with value of its own; no resale, feeds, bulk downloads or standalone odds product; one account per person | **Yes** (every 4 hours while the monthly quota is on pace, once the key is set) |
| Game lines and player props from 7 US sportsbooks (DraftKings, FanDuel, BetMGM, Caesars, Fanatics, theScore Bet, Hard Rock Bet), 15-second delay | Unabated free API (Gambly + Unabated content-partner tier) | Yes, while the site sends the required monthly bet-link traffic; one odds request every 5 seconds | **Yes**, as a content partner: odds are provided to be shown with Gambly bet-slip links, and every published link must carry our partner code (docs.unabated.com, access tiers and deep-link guide). Unabated's website terms (no scraping of unabated.com) are separate and are respected: only the documented API is used | **Yes**: live on the Odds page (Worker relay, 20-second cache) and in the 3-hour and daily snapshots, once UNABATED_API_KEY and UNABATED_PARTNER_CODE are set |
| Sportsbook odds, more books | TheRundown free tier | Yes | **No**: free data is for internal or personal use; showing it to users needs a paid plan | No |
| Closing lines 1999+, scores, schedules | nflverse (`games.csv`) | Yes | Yes, CC BY 4.0, credit required | **Yes** (in use) |
| Weekly player stats | nflverse `stats_player` | Yes | Yes, CC BY 4.0 | **Yes** (in use) |
| Injury reports (current season) | nflverse `injuries` | Yes | Yes, CC BY 4.0 | **Yes** |
| Depth charts | nflverse `depth_charts` | Yes | Yes, CC BY 4.0 | **Yes** |
| Snap counts | nflverse `snap_counts` | Yes | Yes, CC BY 4.0 | **Yes** |
| Weekly rosters | nflverse `weekly_rosters` | Yes | Yes, CC BY 4.0 | **Yes** |
| Play-by-play | nflverse `pbp` | Yes | Yes, CC BY 4.0 | Yes, if needed (large files) |
| Weather forecasts | US National Weather Service API | Yes, no key | Yes, "free to use for any purpose" | **Yes** |
| Weather forecasts | Open-Meteo free API | Yes | **No.** The free API is non-commercial only | **No** |
| Scores, odds, injuries | ESPN APIs and pages | n/a | **No.** Terms forbid automated access | **No** |
| Sportsbook websites | DraftKings, FanDuel, etc. | n/a | Scraping is generally prohibited | **No** |
| Hosting | Cloudflare Workers free plan | Yes | Yes | In use |
| Scheduled jobs | GitHub Actions | Free minutes; private repos get a monthly allowance | Yes | In use (a few minutes a day) |
| AI / language models | none | n/a | n/a | **Not used.** All analysis is our own statistics |

## Details

### The Odds API (the-odds-api.com)
- **Free:** "Starter FREE 500 credits per month · All sports · Most bookmakers · All betting markets". Historical odds are listed only on the paid plans.
- **Registration:** an API key is sent by email.
- **Cost of a request:** "The usage quota cost is 1 per region per market." All NFL games' moneyline + spread + total for US books is one call costing 3.
- **Player props:** included ("NFL, NCAAF, CFL Player Props": pass yards, rush yards, receptions, receiving yards, anytime TD, and more), but "accessed one event at a time", so each game costs (number of markets × regions).
- **Updates:** game markets update frequently; "Additional markets update at 1 minute intervals."
- **Terms:** "We support and encourage the use of our data in websites ... including commercial use"; storing it, displaying it and "calculating and displaying values you derive from our data" are permitted. Not allowed: reselling it "as a standalone data product ... through your own API, data feed, downloadable files". "Attribution to The Odds API is not required, but is always appreciated." They encourage responsible-gambling messaging (we already show 21+ and 1-800-GAMBLER).
- **Our budget (500 credits/month):**
  - Game lines for every game, once a day: 3 × 30 = **90**
  - Props for every game, once, about a day before kickoff, 4 markets (pass yds, rush yds, rec yds, receptions): about 15 games × 4 ≈ 60 a week ≈ **260**
  - Total ≈ **350**, leaving room for retries and an anytime-TD market on key games. More frequent updates would need a paid plan.
- **Storage:** raw snapshots are kept in `cache/odds.json` in the private repo, not in `public/`, so we never offer their data as downloadable files. The site shows only derived values (best price, fair price, edge).
- **Schedule:** the daily job (11:17 UTC) fetches game lines every day and props for each game on the last run within 40 hours of kickoff.
- **Limitation:** odds are snapshots, not a live feed. Line-movement history only exists from the day we start saving snapshots.

### Kalshi (prediction market)
- **Free, no key:** "Kalshi provides several public endpoints that don't require API keys."
- **NFL coverage (checked 2026-11-06):** game winners (56 open markets, all traded), spreads, totals, and player-yardage ladders (passing and rushing yards). Prop ladders are thinly traded, with wide bid-ask spreads.
- **Terms:** use is governed by Kalshi's Developer Agreement (kalshi.com/developer-agreement). Its page blocks automated readers, so the owner read it and confirmed (November 2026) that displaying prices is allowed.
- **How we use it:** `scripts/providers/kalshi.mjs` collects open NFL markets (winner, spread and total ladders, passing/rushing/receiving yard ladders) every 3 hours. Raw snapshots stay in `cache/kalshi.json`; the site shows prices, our model's prices and edges after Kalshi's taker fee (about 7% × p × (1 − p) per contract).
- **Live prices:** Kalshi refuses browser requests from other websites (no CORS), so the site relays them through its own Worker (`/api/kalshi`, winner/spread/total only). Each answer is cached at Cloudflare for 30 seconds, so Kalshi sees at most a couple of requests a minute however many visitors there are, and the body is passed through unparsed to stay inside the Workers free plan's CPU limit. The Edge Finder and home page refresh every minute while open and re-price edges against our model's fair values; the 3-hour job still rebuilds those fair values and the full snapshot.
- **Rate limits:** the public API answers 429 when called too fast; the adapter waits and retries.

### Unabated (lines, player props and bet links)

Free "content partner" tier of the Gambly + Unabated API, read only through its documented REST API (`data.unabated.com`). The key is the GitHub secret and Worker secret `UNABATED_API_KEY`; the public partner code is `UNABATED_PARTNER_CODE` (both places). `scripts/fetch-unabated.mjs` snapshots game lines and player props for build-edges; `/api/books` relays the live board. Every bet link is a Gambly deep link from the API with our partner code added; without the code, no links are shown. Free access depends on sending enough bet-link clicks each month and can be withdrawn by Unabated/Gambly. Firecrawl was used only to read these terms and docs; no site is scraped.

### SportsGameOdds (lines and player props)
- **Free plan (sportsgameodds.com/pricing, read 2026-11-23):** 2,500 event objects a month, 10 requests a minute, about 9 bookmakers (FanDuel, DraftKings, BetMGM, Caesars, ESPN BET, Bovada and others), player props included, ~10-minute refresh. Billed per game fetched, not per market.
- **Terms (sportsgameodds.com/terms):** no resale, sublicensing, feeds, bulk downloads or substitute data service; data may be made available "to end users as part of applications that provide material value independent of the Service"; one account per person. We show derived best prices and comparisons inside our research tools.
- **How we use it:** `scripts/fetch-sgo.mjs` (daily job and 3-hour refresh) fetches every upcoming NFL game at most every 4 hours while the month's usage stays on a straight-line pace to 2,500, writes `cache/sgo.json`, and `build-edges` merges it with The Odds API snapshot (the fresher quote wins per book). Needs the GitHub secret `SGO_API_KEY`.

### Kalshi player-prop prices
- Kalshi lists over/under ladders for passing, rushing and receiving yards. For props no sportsbook has posted yet, Player Props shows Kalshi's price at the rung nearest 50/50 as American odds with the taker fee included.

### SharpAPI (live DraftKings and FanDuel)
- **Free tier (sharpapi.io/pricing, read 2026-11-18):** 12 requests a minute, DraftKings and FanDuel, odds delayed 60 seconds, no card.
- **Terms (sharpapi.io/terms):** 5.1 allows displaying odds in our own application to our users, and showing several books side by side "where that comparison is a feature of your product rather than the product itself". 5.2 forbids reselling raw data or running a standalone odds-comparison service. 5.4 requires the credit "Data provided by SharpAPI" (linked) on screens that show the data. No multiple keys: the free plan includes one.
- **How we use it:** `/api/books` (Worker) calls `GET https://api.sharpapi.io/api/v1/odds?league=nfl&market=moneyline,point_spread,total_points&is_main_line=true` with the key from the Worker secret `SHARPAPI_KEY`, condenses the rows and caches the answer 60 seconds at Cloudflare. The Odds page shows the live DraftKings and FanDuel prices next to the multi-book snapshot, with the credit. Without the key, the endpoint answers 503 and the page simply leaves the row out.
- **The Odds API pacing:** the 3-hour markets job now also refreshes all-book game lines (3 credits) when the free monthly credits left still cover the rest of the month at the normal daily pace (scripts/fetch-odds.mjs, `ODDS_GAMES_ONLY`).

### Polymarket (prediction market)
- **Free, no key:** the Gamma API (`gamma-api.polymarket.com`) lists markets; the order-book API (`clob.polymarket.com/prices`) returns best bid/ask for up to 500 contracts per request. Published limits: Gamma `/markets` 300 requests per 10 s, `/events` 500 per 10 s. We make about 15 per scheduled run and, live, at most two a minute.
- **NFL coverage (checked 2026-11-17):** every game about two weeks ahead (moneyline, spread ladder, total ladder, plus halves, quarters and team totals we don't use). Quotes appear about a week before kickoff; the winner markets are deep (tens of thousands of dollars). Player prop ladders appear 2 to 3 days before kickoff and are thin (often about $100 a rung), so only a few produce a usable 50/50 line.
- **Terms (polymarket.com/tos, read 2026-11-17):** prohibits "data mining tools, robots, crawlers ... to scrape or otherwise remove data from the Site", and selling or redistributing the Data to "Capital Market Clients" or market data distributors. We use the documented public API (not the website), show the prices to readers, credit Polymarket, and do not sell or redistribute the feed. Trading on Polymarket is not available in every country or US state; the pages say so.
- **How we use it:** `scripts/fetch-polymarket.mjs` (daily job and the 3-hour refresh) writes `cache/polymarket.json` and the compact public `public/data/exchange.json`: each game's winner prices, the spread and total the market prices as 50/50, the rungs near those lines with their order-book ids, and player lines. `/api/polymarket` (cached 30 s at Cloudflare, body passed through unparsed) returns live bid/ask for those ids; the Odds Board refreshes every minute while open. Buy prices shown include the sports taker fee, 0.05 × p × (1 − p) per share.

### National Weather Service (api.weather.gov)
- "All of the information presented via the API is intended to be open data, free to use for any purpose ... we do not charge any fees."
- No key. A `User-Agent` identifying the app and a contact email is required. Rate limit is "not public information, but allows a generous amount for typical use".
- Forecasts out to about 7 days, hourly. US only, which covers every NFL stadium except international games.

### Open-Meteo: not usable
- "The free API is for non-commercial use, rate-limited to 10,000 calls/day." Commercial use requires a paid plan, and Snap Theory has ads.

### nflverse (github.com/nflverse/nflverse-data)
- Free downloads from GitHub releases, no key. Updated automatically by nflverse's own scheduled jobs.
- Checked 2026-11-06: `injuries_2026.csv` has practice and game-status reports through week 9; `depth_charts_2026.csv` has entries timestamped 2026-11-05; `snap_counts_2026.csv` and `roster_weekly_2026.csv` cover the current season.
- **License:** CC BY 4.0. Commercial use is allowed; we must credit nflverse and link to it. The site footers do this.

### ESPN: not usable
- Disney's terms forbid accessing or copying their products "using a robot, spider, script, or other automated means ... data mining or web scraping".
- **Removed 2026-11-10:** the Bet Tracker had been calling ESPN's scoreboard feed (`site.api.espn.com`) to settle bets faster. That call is switched off (`SCOREBOARD_URL = null` in `public/js/tracker-finals.js`); bets settle from nflverse results. A test keeps it off.
- **Still open, owner's decision:** team logos are loaded from ESPN's image server (`a.espncdn.com`) in `public/js/team-logos.js`, `prop-slate.js`, `props-design-four.js` and `prediction-model.js`. NFL logos are trademarks and the images are hosted by ESPN. Replacing them with plain team badges removes the question.

## The Snap game model (scripts/model/snap-model.mjs)
- **Inputs:** nflverse play-by-play (CC BY 4.0), reduced to per-game team totals in `cache/team-games.json` by `scripts/build-team-epa.mjs`; nflverse schedules and results; nflverse depth charts and injury reports (for the listed starting quarterback); NWS forecasts (wind and temperature for totals). No sportsbook line is an input.
- **Method:** opponent-adjusted team ratings for passing, running, turnovers and special teams, a separate rating per quarterback, and a points-based rating; a linear model refitted before each season on earlier seasons turns rating gaps into a margin and a total.
- **Testing:** settings chosen on 2010-2018, scorecard on 2019 onward, every forecast walk-forward. The scorecard, including the record against the closing spread, is published in `public/data/snap-model.json` and on `/prediction-model`.
- **Prices:** `public/js/snap-fair.js` prices a bet against a fair line = market consensus moved toward the model by the weight measured on the unseen seasons, minus one standard error of that measurement (never below 0, capped at 30%). The model alone is never used as a price.
- **Live record:** `cache/snap-ledger.json` stores each forecast before kickoff with a timestamp and is graded after the game. Entries are only written before kickoff.

## Data we cannot get for free (documented limits)
- **Historical player-prop lines.** No free source exists, so prop backtests use player stats against a line the user enters, or our own saved snapshots going forward.
- **Real-time / in-game odds.** The free budget allows daily snapshots, not a live feed.
- **Sharp-book consensus (e.g. Pinnacle).** Coverage on the free plan is "most bookmakers", mainly US books.

Each source has its own module (`scripts/providers/the-odds-api.mjs`, `scripts/build-context.mjs`), so a paid provider can replace one later without touching the rest of the site.
