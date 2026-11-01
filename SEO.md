# SEO: what's done and what you need to do

**Goals:** page 1 for **"snap theory"** (brand: usually 1–4 weeks after Google indexes the site) and for **"NFL betting backtester" / "sports betting backtester" / "NFL betting systems" / "NFL ATS records"** (competitive: builds over 2–6 months with content and links). Nobody can guarantee rankings; this setup gives the site every advantage it can control.

## Done in the code ✅
- **Clean URLs everywhere** (`/week`, not `week.html`), one canonical address per page, old `.html` links still redirect.
- **Keyword-targeted titles and descriptions** on every page; keyword-bearing headings on each tool.
- **Structured data:** Organization + WebSite (brand name, logo, X profile) on the home page; WebApplication on each tool; Article + breadcrumbs on every guide and data page; Dataset on ATS records.
- **Icons:** favicon.ico, 48/192/512 PNG, Apple touch icon, web app manifest (Google shows the icon next to the site name in results).
- **Daily-updated data pages** with real, crawlable tables, rebuilt by the daily data job so Google sees fresh content:
  - **/systems:** 17 NFL betting systems since 1999
  - **/nfl-ats-records:** all 32 teams ATS and over/under, this season and since 1999
  - **/nfl-teams** plus **32 team pages** (`/teams/buffalo-bills` …): each team's ATS and over/under record this season and since 1999, situational splits, every season, game log and next game. Linked from the ATS table, This Week and every footer.
- **Sitemap** with last-modified dates (data pages update daily), robots.txt, a real 404 page.
- **Internal links:** footer on every page links About, Learn, Systems, ATS records, Contact, Premium, Privacy, Terms and the X account.

## Your steps (do these in order)

### 1. Google Search Console (15 min): the most important step
This is how you tell Google the site exists and see what people search to find it.
1. Go to **search.google.com/search-console** signed in as **snaptheoryadmin@gmail.com** (private window).
2. **Add property → Domain** → type `snaptheory.app` → **Continue**.
3. Google shows a **TXT record** starting with `google-site-verification=`. Copy it.
4. In a new tab: **dash.cloudflare.com → snaptheory.app → DNS → Records → Add record**: Type **TXT**, Name **@**, Content **(paste)**, TTL **Auto** → **Save**.
5. Back in Search Console, click **Verify**. (If it fails, wait 5 minutes and try again.)
6. Left menu → **Sitemaps** → enter `sitemap.xml` → **Submit**.
7. Left menu → **URL inspection** → paste each of these and click **Request indexing**:
   `https://snaptheory.app/`, `https://snaptheory.app/systems`, `https://snaptheory.app/nfl-ats-records`, `https://snaptheory.app/week`, `https://snaptheory.app/props`, `https://snaptheory.app/learn`

### 2. Bing Webmaster Tools (5 min): also powers DuckDuckGo and Yahoo
1. Go to **bing.com/webmasters**, sign in with the Snap Theory Gmail.
2. Choose **Import from Google Search Console** → allow → select snaptheory.app. Done.

### 3. Links from other sites (ongoing): what moves the competitive rankings
**Copy-ready texts and screenshots for every listing are in `design/listings/LISTINGS.md`.**
Each listing below is free, takes about 10 minutes, and gives Google another trusted link to snaptheory.app:
- **Product Hunt** (launch Tue–Thu 12:01am PT; Claude can write it)
- **AlternativeTo** (list it as an alternative to sports betting analytics tools)
- **SaaSHub**, **BetaList**, **Indie Hackers** product page
- **Bluesky** and **Threads** profiles with the website link
- **Reddit / X posts** that link to specific pages (`/systems`, `/nfl-ats-records`) rather than only the home page
- Reach out to small NFL analytics newsletters, podcasts and blogs: "free tool, here's an interesting finding you can use". One mention from a real site is worth more than dozens of directory listings.

### 4. Check progress (weekly, 2 min)
- **Search Console → Performance:** which searches show the site and how many clicks.
- **Search Console → Pages:** make sure the important pages say **Indexed**.
- Search `site:snaptheory.app` on Google to see what's indexed.

## Keep it growing
- Every new Learn guide or data page targets new searches. Good next pages: weekly "NFL Week N betting trends" recaps, a "best NFL player props this week" page from the trend finder, and head-to-head matchup pages ("Bills vs Ravens ATS history").
- Keep the site fast and the content accurate; both matter for ranking.
