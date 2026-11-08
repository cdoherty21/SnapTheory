# Bet Tracker activation status — November 8, 2026

**Created:** Supabase SnapTheory project `wcnstjtsldnomyuwgvof` in the Snap Theory Free organization, US East, $0/month.

**Database:** Applied `supabase/schema.sql` and `supabase/bet-tracker.sql` plus `supabase/security-hardening.sql` via migrations. User-owned private Bets, Books, Cash activity, and Unit settings tables exist with row-level security. Live SQL payout checks passed. Security advisor warnings for privileged callable functions were fixed.

**Website:** `functions/api/config.js` defaults to the new project's public publishable URL/key when the Cloudflare Worker has no explicit `SUPABASE_URL` or `SUPABASE_ANON_KEY` values. Existing explicit Cloudflare configuration wins. Public publishable keys are safe for frontend usage because authenticated row-level security protects each person's records. Never expose service-role or secret API keys in frontend code.

**Still to configure/verify in Supabase dashboard:**
1. **Authentication → Providers → Email:** enable email/password signups and **Confirm email**.
2. **Authentication → URL Configuration:** site URL `https://snaptheory.app`; add `https://snaptheory.app/tracker` and `https://snaptheory.app/tracker#reset` redirect URLs.
3. **Authentication → SMTP Settings:** configure a verified-domain SMTP provider for public signup confirmation and password recovery. Default Supabase email delivery is heavily rate-limited and not a general-purpose public email service.
4. **Cloudflare Worker → Settings → Variables and Secrets:** check whether `SUPABASE_URL` or `SUPABASE_ANON_KEY` are already set to another project. If set, verify whether there are any existing users before switching them. The code fallback only applies if they are absent.
5. **Live test:** create two verified test accounts, enter different bets/books, confirm cross-account isolation, and test password reset end-to-end. Do not claim registration or email delivery works before these tests.

**Bet accounting:** No hidden balance adjustments. Standard odds payouts are calculated to cents; cashouts and partial settlements require actual returns. Real deposits, withdrawals, and bonus credits must be recorded in the Balances view because they cannot be inferred from betting outcomes. No personal Google Sheets were modified.
