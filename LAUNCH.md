# Launch checklist

Everything in the code is done. These are the steps that need **your** accounts. Do them in order; each one says how long it takes.
Tip: steps 2 and 5 are much easier on a computer than on a phone.

---

## 1. Create the Snap Theory Gmail (5 min)

1. Go to **accounts.google.com/signup** (if you're signed in to your personal Google account, tap your profile picture → **Add another account** first).
2. Choose **For my personal use**.
3. First name `Snap`, last name `Theory`.
4. For the address, try `snaptheory.app`, `snaptheoryhq`, or `getsnaptheory` (Google will tell you if it's taken).
5. Finish the steps (Google asks for a phone number to verify; your own number is fine).
6. **Send Claude the new address.** It gets added as the contact email on the Privacy page.

## 2. Create the waitlist Google Sheet (10 min, use a computer)

All of this is done while signed in to the **new Snap Theory Gmail**.

1. Go to **sheets.new**. A blank sheet opens. Click "Untitled spreadsheet" at the top left and rename it **Snap Theory waitlist**.
2. In the menu, click **Extensions → Apps Script**. A code editor opens in a new tab.
3. Delete everything in the editor. Open `google/waitlist.gs` from the GitHub repo (github.com/cdoherty21/Snap_Theory/blob/main/google/waitlist.gs), click the **copy** icon (two squares, top right of the file), and paste it into the editor.
4. Click the **💾 Save** icon.
5. Click the blue **Deploy** button (top right) → **New deployment**.
6. Click the **⚙️ gear** next to "Select type" → **Web app**.
7. Set **Execute as: Me** and **Who has access: Anyone**. Click **Deploy**.
8. Google asks you to **Authorize access**. Pick the Snap Theory account. You'll see "Google hasn't verified this app": click **Advanced → Go to (unsafe)** → **Allow**. (This is normal for your own scripts: the "app" is the script you just pasted, and it only touches this sheet and sends the confirmation emails.)
9. Copy the **Web app URL** (it starts with `https://script.google.com/macros/s/` and ends with `/exec`).
10. Check it: paste that URL into a new browser tab. You should see `{"ok":true,"message":"Snap Theory waitlist is connected."}`.

## 3. Connect the sheet to the website (3 min, phone is fine)

1. Go to **dash.cloudflare.com** → **Workers & Pages** → **snap-theory**.
2. Tap **Settings** → **Variables and Secrets** → **Add**.
3. Type: **Secret**. Variable name: `WAITLIST_SHEET_URL`. Value: the Web app URL from step 2.9.
4. Tap **Deploy**.
5. Test it: open your site, tap **Premium**, scroll to **Get early access**, and join with your own personal email.
   - The sheet gets a **Waitlist** tab with your row and a **Summary** tab counting the poll answers.
   - Your personal inbox gets a "You're on the Snap Theory Premium waitlist" email from the Snap Theory Gmail.
   - Delete your test row from the Waitlist tab afterwards.

What gets saved for each person: date joined, email, what they'd pay per month, features they want, next sport they want, how they found the site, whether they have an account, where they came from, country, and when they last updated their answers. Signing up again with the same email updates their row instead of adding a duplicate.

Settings you can change at the top of the script (then **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**):
- `SEND_CONFIRMATION = true` sends each new person a confirmation email (Gmail allows about 100 a day; past that, sign-ups are still saved).
- `NOTIFY_ME = false` → set to `true` to get an email for every new sign-up.

## 4. Free visitor stats (5 min, optional but recommended)

So you can see how many people visit and which pages they use. No cookies, no consent banner needed.

1. In Cloudflare, go to **Analytics & Logs → Web Analytics → Add a site**.
2. Enter your site's address (for example `snap-theory.yourname.workers.dev`) and choose the **JavaScript snippet** option.
3. In the snippet it shows, copy the value after `"token": "` (a long string of letters and numbers).
4. Go to **Workers & Pages → snap-theory → Settings → Variables and Secrets → Add**: Type **Text**, name `CF_ANALYTICS_TOKEN`, value the token. **Deploy**.

## 5. Your own domain (10 min, about $10 a year): needed for ads

Ad networks won't approve a `workers.dev` address, and a real name (like `snaptheory.com`) looks trustworthy when you share it.

1. In Cloudflare, go to **Domain Registration → Register Domains**, search for the name you want, and buy it (Cloudflare charges cost price, no markup).
2. Go to **Workers & Pages → snap-theory → Settings → Domains & Routes → Add → Custom domain**, type the domain, and confirm.
3. If you set up Supabase: in Supabase, change **Authentication → URL Configuration → Site URL** to the new domain.
4. Tell Claude the domain.

## 6. Making money

**Now: ads.** Free visitors see ads; Premium members won't.
- Apply at **adsense.google.com** with the new domain once the site has been public for a few weeks with some visitors.
- Heads-up: Google restricts ads on gambling-related sites. Snap Theory is research (no betting, no odds offers), so it can qualify, but approval isn't guaranteed and some ad categories won't show. If AdSense says no, alternatives are Ezoic or Mediavine (once you have traffic) or sportsbook affiliate programs, which pay much more per sign-up but have state-by-state legal rules, so check those before joining one.
- When approved, add `ADSENSE_CLIENT` (and optionally `ADSENSE_SLOT`) as Text variables in Cloudflare, and paste Google's line into `public/ads.txt` (or send it to Claude).

**Later: Premium subscriptions.** When the waitlist tells you the price (watch the Summary tab), ask Claude to add Stripe payments. Then you email the waitlist (download the sheet as CSV: **File → Download → CSV**) with the founding-member offer.

## 7. Getting your first visitors

- The **This Week** page is new every week, so it's the easiest thing to share: post one interesting "system play" or prop trend with a link each week.
- Good places: X/Twitter, r/sportsbook's daily threads (read the rules: no ads, but sharing a free tool in context is usually fine), football Discords, and friends who bet.
- Add `?ref=reddit` (or `?ref=x`, etc.) to links you post. The waitlist records where people came from, so you'll know which places work.
