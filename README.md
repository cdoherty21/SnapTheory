# Snap Theory: NFL betting research

**Live at [snaptheory.app](https://snaptheory.app)** · X: [@snaptheoryapp](https://x.com/snaptheoryapp) · contact: snaptheory@myprojectmail.com · launch status and next steps: [LAUNCH.md](LAUNCH.md) · search: [SEO.md](SEO.md)

The question it answers: **what is an NFL bet really worth?** Everything runs in the visitor's browser.

- **Edge Finder** (`edges.html`): every sportsbook price for this week's games compared with the market consensus (all books, margin removed). Spreads and totals are valued with the key-number tables, so a book hanging +3.5 when the market is +3 is priced correctly. It also shows player-prop projections from our own model, with its backtested accuracy published on the page, plus injury reports, depth charts, weather at kickoff, rest and travel. Data: `scripts/build-context.mjs` (nflverse injuries, depth charts and snap counts; NWS weather), `scripts/fetch-odds.mjs` (The Odds API, free plan, only runs once the `ODDS_API_KEY` secret is set; raw snapshots stay in `cache/`, never public), `scripts/build-edges.mjs` (backtest, projections, edges), and Kalshi prediction-market prices (`scripts/fetch-kalshi.mjs`, free, no key, refreshed every 3 hours by `.github/workflows/refresh-markets.yml`, and live in the browser every minute through the `/api/kalshi` relay with a 30-second cache): winner prices vs the sportsbooks, spread and total ladders priced with our key-number model after Kalshi's fee, and each player's Kalshi yardage line. See [DATA_SOURCES.md](DATA_SOURCES.md).
- **Bet Checker** (`index.html`, home): enter any spread, total, moneyline or teaser. It shows how often that exact bet has won and pushed at that number (from every game since 2015 that closed there), the fair price, the expected value at your odds with a margin of error, and a ladder of what each half point is worth when buying or selling points. Teasers show each leg's win rate against the break-even rate. Data: `data/lines.json`, built by `scripts/build-lines.mjs`; math in `js/lines.js`.
- **This Week** (`week.html`): every game's line checked: the fair moneyline the spread implies, what a half point is worth on each side when the line sits on or next to 3 or 7, the teaser legs this week that have historically cleared break-even, and the total.
- **Player Props** (`props.html`): hit rate for any line, average and median, fair odds, a game-log chart, next-game matchup rank, and **how his numbers change when a regular teammate sits out** (free). Premium adds situation splits.
- **Backtester** (`backtester.html`): test a betting rule against real closing lines across historical seasons, with a luck check, season and team breakdowns, the bet log and upcoming games that fit. Old `/#s=` links redirect here.
- **NFL key numbers** (`nfl-key-numbers.html`, generated daily): margin frequencies, push chart for every spread, half-point values.
- **Email alerts:** switch on alerts for a saved strategy and get an email when an upcoming game fits it.

The strategy finder and the props trend finder were removed in November 2026: both ranked thousands of results and mostly surfaced luck. `/finder` redirects to the backtester.

Plans:
- **Free, no sign-up:** backtester on the last 5 completed seasons plus the current one with the core filters (including team and opponent); This Week; player props for the current and previous season; the bet checker and key numbers. Monetized with ads.
- **Free account:** save up to 3 strategies, with email alerts.
- **Premium:** extended historical seasons (7,400+ games, 155,000 player games), situational filters, player-prop situation filters and splits (home/away, favored/underdog, vs an opponent, game total, divisional, indoors/outdoors, wind), bankroll simulation, by-team breakdowns, CSV export, unlimited saved strategies and alerts, no ads.

Player props use real player stats, but **not** sportsbook prop lines (there's no free source for historical prop odds). Users type the book's line and price; the site shows the hit rate, the fair odds it implies and the value at their price. Adding a paid odds feed later would allow true prop ROI backtests.

Payments are **not** wired up yet. The Premium page collects a waitlist with a short poll (what people would pay, which features and sports they want, how they found the site) into a **Google Sheet**, so you can test demand first. You turn accounts premium by hand (see below).

**Going live? Follow [LAUNCH.md](LAUNCH.md)**: Gmail, waitlist sheet, analytics, domain and ads, step by step.

There are no dependencies and no build step. Backtests run in the visitor's browser, so they're instant and cost you nothing to host, however many people use the site. It's hosted on **Cloudflare Workers** (static assets plus a tiny script for the API), whose free plan allows ads and paid features.

---

## Setup (about 15 minutes, on a computer)

### 1. Put the code on GitHub
1. Unzip, then make a free account at [github.com](https://github.com) and click **+ → New repository** (name it `snap-theory`).
2. Click **"uploading an existing file"** and drag in **everything inside** the `snap-theory` folder: `public`, `functions`, `lib`, `scripts`, `supabase`, `.github` and the files. Then click **Commit changes**.
   - `.github` is a hidden folder. To show it, press **Cmd + Shift + .** in Finder on a Mac, or use **View → Show → Hidden items** on Windows.

### 2. Put it live on Cloudflare (free, ads and paid plans allowed)
The repo includes `wrangler.jsonc`, which tells Cloudflare everything: serve `public/` as static files and run `src/worker.js` for `/api/*` and `/premium-data/*`.
1. Sign up at [dash.cloudflare.com](https://dash.cloudflare.com).
2. Go to **Workers & Pages → Create → Import a repository** and pick your `snap-theory` repo. Keep the project name `snap-theory` (it must match `name` in `wrangler.jsonc`).
3. Build settings: **Build command** empty, **Deploy command** `npx wrangler deploy`, **Non-production branch deploy command** `npx wrangler versions upload`. Turn on **builds for non-production branches** if you want a preview link on every pull request.
4. Deploy. You'll get an address like `snap-theory.YOUR-NAME.workers.dev`, and the backtester works right away. (This project's live address is **https://snaptheory.app**.)
5. Check that `https://snaptheory.app/premium-data/nfl-full.json` shows **Not found** and `https://snaptheory.app/api/config` shows `{"supabaseUrl":...}`. If `/api/config` shows a 404 page instead, the Worker script isn't running and premium data isn't protected.

### 3. Supabase (accounts, saved strategies, waitlist)
1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor → New query**, paste all of `supabase/schema.sql`, and click **Run**. (Already set up from an earlier version? Run it again. It's safe to re-run and adds the alert columns.)
3. Go to **Project Settings → API** and copy the **Project URL** and the **anon public** key.
4. In Cloudflare, open your `snap-theory` Worker and go to **Settings → Variables and Secrets** (the section near the top, *not* the one inside **Build**, which the live site never sees). Add `SUPABASE_URL` and `SUPABASE_ANON_KEY` (as text variables; `keep_vars` in `wrangler.jsonc` stops deploys from wiping them).
5. Click **Deploy** when saving the variables so they take effect right away.
6. In Supabase, go to **Authentication → URL Configuration** and set **Site URL** to `https://snaptheory.app`.

### 4. Keep the data fresh (automatic)
`.github/workflows/update-data.yml` rebuilds the game and player datasets from nflverse once a day and commits them only when something changed. Cloudflare redeploys automatically, using about 30 of the 500 free builds a month. In GitHub, set **Settings → Actions → General → Workflow permissions** to **Read and write**.

### 4b. Email alerts (optional, free)
The same daily workflow emails users whose saved strategies match an upcoming game in the next 7 days. Each game is emailed once per strategy. Until you add the settings below, that step prints "Alerts not configured" and passes, so it never causes failed-run emails.
1. Make a free account at [resend.com](https://resend.com) (3,000 emails a month), verify your domain, and create an API key.
2. In Supabase, go to **Project Settings → API** and copy the **service_role** key. It bypasses row-level security, so only ever store it as a secret.
3. In GitHub, go to **Settings → Secrets and variables → Actions**. Under **Secrets** add `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY` and `ALERT_FROM` (for example `Snap Theory <alerts@yourdomain.com>`). Under **Variables** add `SITE_URL` = `https://snaptheory.app` so emails link back to the site.
4. Test it: in **Actions → Update NFL data**, click **Run workflow**. To preview without sending anything, run `node scripts/send-alerts.mjs --dry-run` locally with the two Supabase values set.

### 5. Your own domain (optional)
In Cloudflare, go to your Worker's **Settings → Domains & Routes → Add → Custom domain** to add a domain. This project uses `snaptheory.app` and `www.snaptheory.app` (registered through Cloudflare). Every page has a canonical link and share image pointing at `https://snaptheory.app`; if the domain ever changes, search the `public/` folder for `snaptheory.app` and update the Supabase Site URL.

### 6. Ads
Apply at [adsense.google.com](https://adsense.google.com) after filling in the `[DATE]` and `[CONTACT EMAIL]` placeholders in `public/privacy.html` and `public/terms.html`. When you're approved, add `ADSENSE_CLIENT` (and optionally `ADSENSE_SLOT`) under Cloudflare **Variables and Secrets**, redeploy, and paste Google's line into `public/ads.txt`. Premium users never see ads.

### 7. Make someone premium (until payments exist)
Go to Supabase **Table Editor → profiles**, find the user, change `plan` to `premium`, and save. Users can't change this themselves.

### 8. See your waitlist
Open the **Snap Theory waitlist** Google Sheet (set up in [LAUNCH.md](LAUNCH.md) step 2). The **Waitlist** tab has one row per person; the **Summary** tab tallies the poll. If Supabase is set up, a backup copy also goes to **Table Editor → waitlist** (poll answers in `details`).

### Free-plan limits
- **Cloudflare Workers free plan:** static files (every page, script and public dataset) are free and unlimited; the Worker script runs only for `/api/*`, up to 100,000 times a day.
- **What counts as a function call:** each page view makes one small call (`/api/config`). Premium users make one more when they load data.
- **When to upgrade:** if you pass about 100,000 daily visits, Workers Paid is $5/month.

---

## About the data (read before charging money)
- Player stats: nflverse weekly player stats (`stats_player_week_<season>.csv` from [nflverse-data](https://github.com/nflverse/nflverse-data) releases), across historical seasons. Players only appear in games where they recorded a stat, so a player who played but was never targeted is missing from that game; this slightly flatters overs on catch and yardage props for low-usage players.
- Source: the [nflverse](https://github.com/nflverse/nfldata) `games.csv` dataset. It has closing spreads and totals across historical seasons, plus moneylines and actual juice from 2006. Before 2006, spread and total bets assume −110, and moneyline strategies skip those seasons.
- **The repository has no license file.** It's widely used and free, but before you charge for premium access to it, contact the nflverse maintainers to confirm commercial use is fine, or plan to license data. The site already credits nflverse in the footer of the results.
- Adding NBA, MLB or NHL later probably means a paid historical-odds feed, which would make a good premium upsell.

## Adding payments later
Add a Stripe Checkout link, plus a webhook in `functions/api/` that sets `profiles.plan = 'premium'` using the Supabase **service role** key. Store that key as an encrypted Cloudflare secret, and never put it in the browser. Nothing else needs to change, because all gating already reads `plan`.

## Run it locally
```
cp .env.example .env      # optional: fill in Supabase values
npm run dev               # http://localhost:3000
npm run data              # re-download and rebuild the game and player datasets
DEV_PREMIUM=1 npm run dev # preview every Premium feature locally, no Supabase needed
```
Requires Node 20+.

## Tests and data checks
```
npm test                         # betting math, backtest engine, prop math, premium access control (Node's built-in runner, no installs)
node scripts/validate-data.mjs   # sanity checks on the built datasets
```
- `test/lines.test.mjs`: Bet Checker math: odds conversions, win/push chances and sign conventions, "worth up to" prices, teasers with pushes, and checks on the real `lines.json` (adds up, buying points never hurts, 3 and 7 are the key numbers, numbers with too little history are refused).
- `test/engine.test.mjs`: which side a strategy bets, grading (spread, moneyline, total, pushes), units and break-even, filters, free vs premium filters, share links, the luck check.
- `test/propmath.test.mjs`: prop grading, hit rates, fair odds, and the teammate-out splits (injured starter, backup QB, mid-season trade, bit players).
- `test/access.test.mjs`: runs the real Worker: `/premium-data/*` is always 404; `/api/data` returns 401 signed out, 403 for free or profile-less accounts, 200 only for premium; only the two datasets can be requested; `wrangler.jsonc` routes `/premium-data/*` through the Worker; no page loads premium files directly.

GitHub runs the tests on every pull request and push to main (`.github/workflows/test.yml`). The daily data job runs the data checks and the tests **before** committing: if nflverse sends something broken (missing seasons, fewer games than yesterday, impossible scores or lines, a missing column), the job stops and the site keeps yesterday's data.

## Files
```
public/                 the website (everything here is served)
  index.html            the bet checker (home)
  backtester.html       the backtester (builder + results)
  week.html             this week's games with line checks and teaser legs
  props.html            player prop research
  pricing.html          Free vs Premium + waitlist
  js/engine.js          backtest engine: filters, grading, stats, luck check
  js/main.js            backtester UI, accounts, saved strategies + alerts, gating, sharing, CSV
  js/session.js         shared: sign-in state, account menu, dataset loading, formatters
  js/presets.js         ready-made strategies (backtester)
  js/week.js            This Week page
  js/props.js           Player Props page
  edges.html            Edge Finder
  js/edges.js           Edge Finder page
  js/project.js         projection model + market math (no-vig, EV)
  js/stadiums.js        stadium locations and roofs, kickoff times, travel distance
  js/propmath.js        prop math: grading, hit rates, fair odds, teammate-out splits
  js/lines.js           line math: win/push chances by spread and total, fair prices, teasers
  js/checker.js         bet checker page
  data/lines.json       margin and total histograms by closing number (built by scripts/build-lines.mjs)
  js/chart.js           profit chart with hover readout
  data/nfl-free.json    public games (recent seasons, core fields)
  data/players-free.json  public player stats (current + previous season)
  premium-data/         full historical games and older player stats (blocked from direct access)
wrangler.jsonc          Cloudflare Workers config (static assets from public/, script for /api and /premium-data)
src/worker.js           Worker entry: routes /api/config, /api/data, /api/waitlist, robots.txt and sitemap.xml; blocks /premium-data
src/seo.js              robots.txt + sitemap.xml for whatever address the site is on
google/waitlist.gs      Apps Script that saves waitlist sign-ups into a Google Sheet (paste into the sheet; see LAUNCH.md)
functions/              API handlers (used by src/worker.js; also work as Pages Functions and in npm run dev)
  api/config.js         public settings for the browser
  api/data.js           checks the user is premium, then sends a premium dataset (?set=games|players)
  api/waitlist.js       waitlist + poll: validates, then saves to the Google Sheet (and Supabase if set up)
  premium-data/[[path]].js  blocks direct downloads of premium data
lib/auth.js             Supabase sign-in check used by the functions
scripts/build-data.mjs  builds the game datasets from nflverse
scripts/build-players.mjs  builds the player datasets (only refreshes recent seasons daily)
scripts/build-seo-pages.mjs  builds /systems, /nfl-ats-records, /nfl-teams, the 32 /teams/* pages and the 404 page from the data (daily)
public/js/teams.js      team names, page addresses and relocated franchises (shared by site, generator, sitemap)
scripts/send-alerts.mjs emails strategy alerts (run by the daily workflow)
supabase/schema.sql     profiles, saved strategies (3-limit for free), alerts, waitlist
```
To rename the site, search for "Snap Theory" across the files. The share image is `public/og.png`, made from `design/og-card.html` (open it in a browser at 1200×630 and screenshot it to change the image).
