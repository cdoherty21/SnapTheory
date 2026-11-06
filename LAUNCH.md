# Launch checklist

**Site:** https://snaptheory.app · **X:** [@snaptheoryapp](https://x.com/snaptheoryapp) · **Contact:** snaptheory@myprojectmail.com (Cloudflare Email Routing) · **Google login for Search Console and the waitlist sheet:** snaptheoryadmin@gmail.com · **Code:** github.com/cdoherty21/Snap_Theory (private)

## Done ✅

| | What | Where it lives |
|---|---|---|
| ✅ | Site live on Cloudflare (Worker + static files), deploys automatically from `main` | Cloudflare → Workers & Pages → **snap-theory** |
| ✅ | Domain **snaptheory.app** + **www.snaptheory.app**, registered through Cloudflare | Cloudflare → Domain Registration; Worker → **Domains** tab |
| ✅ | Daily data update (games + player stats), no more failure emails | GitHub → Actions → **Update NFL data** |
| ✅ | Site email (public contact) | snaptheory@myprojectmail.com |
| ✅ | Google account (Search Console, waitlist Google Sheet) | snaptheoryadmin@gmail.com |
| ✅ | Waitlist + pricing poll saving to a Google Sheet, with confirmation emails | Google Sheet **Snap Theory waitlist** (in the Snap Theory Gmail's Drive) |
| ✅ | Privacy and Terms pages with real date and contact email | `public/privacy.html`, `public/terms.html` |
| ✅ | Search engines: sitemap, robots.txt, canonical links; share image for links | `https://snaptheory.app/sitemap.xml`, `public/og.png` |
| ✅ | X account **@snaptheoryapp** (profile picture, banner, bio, first post); linked from every page's footer and share cards | `design/social/` has the images and post graphics |
| ✅ | Repo private (Premium data no longer downloadable from GitHub) | GitHub → Settings |
| ✅ | AdSense-ready content: About, Contact, Learn (5 guides), notes on every tool, full footer | `public/about.html`, `public/learn*.html`, `public/contact.html` |

## Next: visitor stats (5 minutes)

Free, no cookies, no consent banner. Because snaptheory.app is on Cloudflare, it can switch on with no code.

1. Go to **dash.cloudflare.com**. In the left sidebar click **Analytics & Logs → Web Analytics** (or type "Web Analytics" in the **Quick search** box at the top of the sidebar).
2. Click **Add a site**.
3. If it shows a list of your Cloudflare sites, pick **snaptheory.app**, choose **Automatic setup** (or "Enable"), and click **Done**. That's it: Cloudflare adds the tracking itself. Skip step 4.
4. Only if it asks you to type a hostname and gives you a JavaScript snippet instead: type `snaptheory.app`, copy the long **token** value from the snippet (the text between the quotes after `"token":`), then go to **Workers & Pages → snap-theory → Settings → Variables and Secrets** (the section near the top, *not* the one under **Build**) → **+ Add** → Key `CF_ANALYTICS_TOKEN`, Value the token, leave **Secret** unticked → **Add variable and deploy**.
   Don't do both 3 and 4, or every visit is counted twice.
5. Open https://snaptheory.app once or twice. Within about 10 minutes, **Web Analytics** shows visits, top pages, where people came from, and their country and device.

## Later (tell Claude when you're ready; each is a short walkthrough)

- **Ads (Google AdSense):** applied and under review. The AdSense account (publisher `ca-pub-8456905317672132`) is now run from the owner's personal Google account, which is the one AdSense account for all of the owner's projects; snaptheoryadmin@gmail.com was removed from it. The site's code and `ads.txt` use the publisher ID, so they didn't change. Once approved: **Ads → By site → snaptheory.app → Auto ads on**. New projects get added under **Sites → Add site** in the same account (never a second account). Google restricts ads on gambling-related sites, so approval isn't guaranteed; if refused, alternatives are Ezoic or Mediavine (once you have traffic).
- **Accounts** (free Supabase project, about 15 minutes): lets people sign in, save strategies and get email alerts. The Sign in / Save / My strategies buttons are hidden until this is set up, and come back on their own afterwards.
- **Strategy email alerts** (free Resend account): needs accounts first.
- **Premium payments (Stripe):** when the waitlist Summary tab shows a clear price, Claude adds checkout. Then download the waitlist (**File → Download → CSV**) and email everyone the founding-member offer.

## Getting visitors

- Share the **This Week** page every week (https://snaptheory.app/week): one interesting system play or prop trend, with the link.
- Good places: X, Reddit betting threads (read each subreddit's rules on self-promotion first), football Discords, friends who bet.
- Add `?ref=` to every link you post, e.g. `https://snaptheory.app/week?ref=reddit` or `?ref=x`. The waitlist sheet's **Signed up from** column then shows which places bring sign-ups.

## Useful to know

- **Changing a Cloudflare setting:** live-site settings go in Worker → **Settings → Variables and Secrets** (top section). The **Build → Variables and secrets** box is only used while building and the live site never sees it.
- **Google sign-in problems** ("Sorry, unable to open the file"): use a private/incognito window signed in to only the Snap Theory Gmail.
- **Editing the waitlist script:** Extensions → Apps Script in the sheet. After saving a change, **Deploy → Manage deployments → ✏️ → Version: New version → Deploy** (the web app URL stays the same). The script is also kept in the repo at `google/waitlist.gs`.
- **Waitlist settings** (top of the script): `SEND_CONFIRMATION` (email each new sign-up, on) and `NOTIFY_ME` (email yourself for each sign-up, off).
