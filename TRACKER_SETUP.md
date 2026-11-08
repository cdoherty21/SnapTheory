# Snap Theory NFL Bet Tracker — activation checklist

The feature is intentionally built on the **existing** Supabase account system used by saved strategies; it does not have a new password database or ask for sportsbook account passwords. The original Sports Betting Portfolio Google Sheet is NOT connected, imported, or changed.

## Prerequisite: accounts and verified email
1. In Supabase, open the existing project for Snap Theory (or create a project on the free plan).
2. If the account tables have not been installed, open **SQL Editor**, run the existing \`supabase/schema.sql\` first.
3. Run **\`supabase/bet-tracker.sql\`** in the Supabase SQL Editor. This creates private bet, sportsbook, cash activity, and unit-setting tables with row-level security. The script is safe to re-run, but run it initially before accepting data.
4. In **Supabase → Authentication → Providers → Email**, enable email/password signups and **Confirm email**. This is essential: the browser and row-level security both check verification, but you must enable the provider's confirmation-email delivery.
5. In **Authentication → URL Configuration**, set the Site URL to \`https://snaptheory.app\`; add redirect allowlist entries:
   - \`https://snaptheory.app/tracker\`
   - \`https://snaptheory.app/tracker#reset\`
   - and your own preview/development callback URLs if testing previews.
6. Configure reliable outgoing email for public signups. Supabase's default SMTP email sender is rate-limited and should not be relied on for a public launch. Configure a verified-domain SMTP provider such as Resend under **Authentication → SMTP Settings** and test real signup, verification, and reset emails. The Worker never stores user passwords.
7. In Cloudflare **Worker → Settings → Variables and Secrets**, verify the existing **SUPABASE_URL** and **SUPABASE_ANON_KEY** values (public anon/publishable key, NOT the service-role key). Existing \`/api/config\` exposes only these public configuration values. If missing, add them and redeploy.
8. Test with two distinct user emails: sign up, confirm email, sign in, create different sportsbooks and bets, confirm neither user can see or change the other's records. Test forgot-password email link in a fresh browser, reset password, and log back in. Verify sign-in of an unconfirmed account is denied.

## How the ledger works
- A **bet** records NFL market, selection, optional away/home teams, sportsbook, odds, stake, placed date, status and settlement date. Standard settlement payouts use exact decimal cents, positive/negative American odds, and one-time return of stake.
- **Pending:** settled P/L = $0; stake is reserved and deducted from available cash, but remains in the total bankroll as funds at risk.
- **Win:** return = stake + profit. **Loss:** return = $0. **Push/void:** stake returned, net $0.
- **Cashout/partial:** enter the **actual total returned** (including refunded stake if any) and why the settlement differs. Without this information, calculations cannot be exact; the site must not invent a payout.
- Actual returns can also override ordinary wins/losses/refunds for bonus or payout exceptions, always with a reason. The database stores both original odds and actual return and generates payout and net profit from them. No handwritten \`+0.01\` formula adjustments or hidden reconciliation.
- **Balances:** add each sportsbook with its opening balance (at the beginning of the tracked period); in the same Balances view, record real subsequent deposits, withdrawals and bonus cash credits. These are external events and **cannot** be inferred from bets. No separate transfers tab. Available = opening + credits − withdrawals + settled profit − pending stakes; total bankroll includes pending stakes.
- **Units:** 1%, 2%, 3% or 5% of bankroll, with quarter/half/double/triple sizing, stored per account.
- **ROI** is realized net profit divided by stakes on settled bets. Monthly breakdown uses settlement dates. NFL-only bets; no Notes or Bookie tabs.
- No sportsbook credential storage, odds scraping for placed bets, automatic bet settlement or balance synchronization. This is a manual-entry tracker with automatic arithmetic, not a real-time wallet feed.

## Optional QA
From the project root, \`npm test\` and \`npm run validate\`. You can read \`test/tracker-math.test.mjs\` for cent-level settlement scenarios. Before welcoming users, test in production with small sample records across two accounts. Then switch the website nav link on and make an announcement.
