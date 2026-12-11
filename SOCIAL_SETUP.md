# Social autopilot: setup

The site's Cloudflare Worker (`snap-theory`) runs the autopilot every 15 minutes (`src/social.js`):

| What | When (New York time) | Where |
|---|---|---|
| Biggest model vs. sportsbook gap of the day (a tip on days with no games) | 10:30 | X, Bluesky, Threads |
| A player's last 5 games against his line (only for streaks: 4+ or 1 or fewer of 5) | 15:30 | X, Bluesky, Threads |
| Model report card: model vs. closing-line misses on newly finished games | 21:30 | X, Bluesky, Threads |
| Answers people who reply to us or mention us (AI-written, checked, capped) | every 15 min | X, Bluesky, Threads |
| Weekly Reddit post draft, for you to post by hand | Tuesdays | shown in the status page |

Posts come from `public/data/social-feed.json`, rebuilt with each data refresh. A slot with nothing worth saying is skipped rather than filled.

**Built-in safety:**
- **Replies go only to people who engaged with us first.** Unsolicited automated replies break X's rules, and X's API blocks them anyway.
- **Caps:** 30 replies per platform a day, 3 per person a day, and 2 per conversation.
- **Skipped messages:** spam, bots and abuse get no reply.
- **Gambling-harm messages** get the 1-800-GAMBLER helpline, never AI text.
- **Banned wording:** any AI reply containing "lock", "guaranteed", "can't lose" and similar is thrown out and replaced with a safe fixed answer.
- **X posts carry no links.** X charges 20¢ for a post with a link versus 1.5¢ without, so the link lives in the profile.

**Cost:**
- **X:** about $1.50–3 a month (3 posts a day at 1.5¢, replies at 1¢, reading our own mentions at 0.1¢). X gives $20 of free credit on your first credit purchase.
- **Bluesky, Threads and the AI:** $0. The AI is Cloudflare Workers AI's free daily allowance.

All keys below go in **Cloudflare → Workers & Pages → `snap-theory` → Settings → Variables and Secrets**, each as type **Secret**. Use the `snap-theory` Worker, not "rein man". Never paste a key into chat.

## 1. Admin key (do this first)
Add `SOCIAL_ADMIN_KEY`: any long random password you make up.
Then open `https://snaptheory.app/api/social?key=YOUR_KEY` to see:
- what each slot would post right now
- which platforms are connected
- the log of everything written, sent or skipped

Add `&run=1` to run it once on demand. Add `&run=1&force=1` to force a post slot, which is useful for a test.

It starts in **practice mode**: posts and replies are written into the log but not sent.

## 2. Bluesky (free, about 3 minutes)
1. Create the account at bsky.app (suggested handle: `snaptheory.bsky.social`). Use the same picture and banner as X (`design/social/`).
2. Say it's automated in the bio, for example: "Free NFL betting research. Posts and replies automated; a human reads everything. 21+".
3. Go to **Settings → Privacy and security → App passwords → Add App Password**. Name it "autopilot".
4. In Cloudflare, add `BLUESKY_HANDLE` (for example `snaptheory.bsky.social`) and `BLUESKY_APP_PASSWORD`.

## 3. X (@snaptheoryapp)
1. Open **console.x.com**, signed in as @snaptheoryapp, and create a project and app.
2. Under **User authentication settings**, choose **Read and write**. Use `https://snaptheory.app` for both the callback and website URL.
3. Under **Keys and tokens**:
   - Copy the **API Key** and **API Key Secret** into `X_API_KEY` and `X_API_SECRET`.
   - Generate the **Access Token and Secret**. It must say "Read and Write"; if it says "Read only", regenerate it after step 2. Copy them into `X_ACCESS_TOKEN` and `X_ACCESS_SECRET`.
4. Under **Billing**:
   - Add a card and buy the smallest credit pack. This unlocks the $20 bonus.
   - Set a **spending limit of $5 a month** so it can never cost more.
5. On X itself, label the account as automated: **Settings → Your account → Account information → Automation**, then set @snaptheoryapp's own account as the managing account. X's rules ask bots to show this label.

## 4. Threads (free; needs an Instagram account)
1. Threads runs on Instagram. Make sure @snaptheoryapp exists on Instagram and Threads.
2. Go to **developers.facebook.com → My Apps → Create App** and choose the **"Access the Threads API"** use case.
3. Turn on these permissions:
   - `threads_basic`
   - `threads_content_publish`
   - `threads_manage_replies`
   - `threads_read_replies`
4. Under **App roles → Roles**, add your Threads account as a **Threads Tester**. Accept the invite in the Threads app under **Settings → Account → Website permissions**.
5. Generate a **long-lived access token** (Use cases → Threads API → Settings → User token generator) and add it as `THREADS_ACCESS_TOKEN`. The autopilot refreshes it every two weeks, so it doesn't expire.

## 5. Go live
1. Open the status page and read what it would post. Fix anything that reads wrong; the wording is in `lib/social/compose.js`.
2. Add a plain variable `SOCIAL_LIVE` = `on`. From the next 15-minute tick it posts and replies for real.
3. To pause at any time, set `SOCIAL_LIVE` to `off` or delete it.

## Reddit
Subreddits ban self-promotion bots, and Reddit's API now needs approval. The autopilot writes a weekly data post (the biggest model vs. market gaps, with the honest record) into the status page log each Tuesday. Post it yourself in a thread or subreddit that allows it, and answer the comments.
