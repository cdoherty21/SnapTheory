# Snap Theory: free NFL betting strategy backtester

Anyone can build a betting strategy (for example "home underdogs of 3+ after a loss") and instantly see how it would have done against real closing lines: record, win rate vs break-even, units, ROI, max drawdown, a **luck check** (statistical significance), a profit chart, season and team breakdowns, the full bet log, and **upcoming games that fit the strategy right now**.

- **Free, no sign-up:** the last 5 completed seasons plus the current one, with the core filters. Monetized with ads.
- **Free account:** save up to 3 strategies.
- **Premium:** every season since 1999 (7,400+ games), situational filters (rest, byes, short weeks, divisional, primetime, day of week, weather, stadium, surface, previous-game results, moneyline and total ranges), bankroll simulation, by-team breakdowns, full bet log and CSV export, unlimited saved strategies, no ads.

Payments are **not** wired up yet. The Premium page collects a waitlist and asks what people would pay, so you can test demand first. You turn accounts premium by hand (see below).

There are no dependencies and no build step. Backtests run in the visitor's browser, so they're instant and cost you nothing to host, however many people use the site. It's hosted on **Cloudflare Pages**, whose free plan allows ads and paid features.

---

## Setup (about 15 minutes, on a computer)

### 1. Put the code on GitHub
1. Unzip, then make a free account at [github.com](https://github.com) and click **+ → New repository** (name it `snap-theory`).
2. Click **"uploading an existing file"** and drag in **everything inside** the `snap-theory` folder: `public`, `functions`, `lib`, `scripts`, `supabase`, `.github` and the files. Then click **Commit changes**.
   - `.github` is a hidden folder. To show it, press **Cmd + Shift + .** in Finder on a Mac, or use **View → Show → Hidden items** on Windows.

### 2. Put it live on Cloudflare Pages (free, ads and paid plans allowed)
1. Sign up at [dash.cloudflare.com](https://dash.cloudflare.com).
2. Go to **Workers & Pages → Create → Pages → Connect to Git** and pick your `snap-theory` repo.
3. Build settings:
   - **Framework preset:** None
   - **Build command:** *(leave empty)*
   - **Build output directory:** `public`
4. Click **Save and Deploy**. You'll get an address like `snap-theory.pages.dev`, and the backtester works right away.
5. Check that `https://YOUR-SITE.pages.dev/premium-data/nfl-full.json` shows **Not found**. That's the premium data, and only premium users can get it.

### 3. Supabase (accounts, saved strategies, waitlist)
1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor → New query**, paste all of `supabase/schema.sql`, and click **Run**.
3. Go to **Project Settings → API** and copy the **Project URL** and the **anon public** key.
4. In Cloudflare, open your Pages project and go to **Settings → Variables and Secrets**. Add `SUPABASE_URL` and `SUPABASE_ANON_KEY` for **Production**.
5. Then go to **Deployments**, click **⋯** on the latest one, and choose **Retry deployment** so the new settings take effect.
6. In Supabase, go to **Authentication → URL Configuration** and set **Site URL** to your `pages.dev` address (or your own domain).

### 4. Keep the data fresh (automatic)
`.github/workflows/update-data.yml` rebuilds the dataset from nflverse once a day and commits it only when there are new games. Cloudflare redeploys automatically, using about 30 of the 500 free builds a month. In GitHub, set **Settings → Actions → General → Workflow permissions** to **Read and write**.

### 5. Your own domain (optional)
In Cloudflare, go to **Pages project → Custom domains** to add, for example, `snaptheory.com`. Update the Supabase Site URL to match.

### 6. Ads
Apply at [adsense.google.com](https://adsense.google.com) after filling in the `[DATE]` and `[CONTACT EMAIL]` placeholders in `public/privacy.html` and `public/terms.html`. When you're approved, add `ADSENSE_CLIENT` (and optionally `ADSENSE_SLOT`) under Cloudflare **Variables and Secrets**, redeploy, and paste Google's line into `public/ads.txt`. Premium users never see ads.

### 7. Make someone premium (until payments exist)
Go to Supabase **Table Editor → profiles**, find the user, change `plan` to `premium`, and save. Users can't change this themselves.

### 8. See your waitlist
Go to Supabase **Table Editor → waitlist**. The `wants` column is what each person said they'd pay per month.

### Free-plan limits
- **Cloudflare Pages free plan:** unlimited visitors and bandwidth, plus 100,000 server-function calls a day.
- **What counts as a function call:** each page view makes one small call (`/api/config`). Premium users make one more when they load data.
- **When to upgrade:** if you pass about 100,000 daily visits, Workers Paid is $5/month.

---

## About the data (read before charging money)
- Source: the [nflverse](https://github.com/nflverse/nfldata) `games.csv` dataset. It has closing spreads and totals from 1999, plus moneylines and actual juice from 2006. Before 2006, spread and total bets assume −110, and moneyline strategies skip those seasons.
- **The repository has no license file.** It's widely used and free, but before you charge for premium access to it, contact the nflverse maintainers to confirm commercial use is fine, or plan to license data. The site already credits nflverse in the footer of the results.
- Adding NBA, MLB or NHL later probably means a paid historical-odds feed, which would make a good premium upsell.

## Adding payments later
Add a Stripe Checkout link, plus a webhook in `functions/api/` that sets `profiles.plan = 'premium'` using the Supabase **service role** key. Store that key as an encrypted Cloudflare secret, and never put it in the browser. Nothing else needs to change, because all gating already reads `plan`.

## Run it locally
```
cp .env.example .env      # optional: fill in Supabase values
npm run dev               # http://localhost:3000
npm run data              # re-download and rebuild the dataset
```
Requires Node 20+.

## Files
```
public/                 the website (everything here is served)
  index.html            the backtester (builder + results)
  pricing.html          Free vs Premium + waitlist
  js/engine.js          backtest engine: filters, grading, stats, luck check
  js/main.js            UI, accounts, saved strategies, gating, sharing, CSV
  js/chart.js           profit chart with hover readout
  data/nfl-free.json    public dataset (recent seasons, core fields)
  premium-data/         full 1999+ dataset (blocked from direct access)
functions/              Cloudflare Pages Functions
  api/config.js         public settings for the browser
  api/data.js           checks the user is premium, then sends the full dataset
  premium-data/[[path]].js  blocks direct downloads of premium data
lib/auth.js             Supabase sign-in check used by the functions
scripts/build-data.mjs  builds both datasets from nflverse
supabase/schema.sql     profiles, saved strategies (3-limit for free), waitlist
```
To rename the site, search for "Snap Theory" across the files.
