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

## Fix verification localhost redirect and brand emails

Supabase email links that go to localhost indicate the project's default **Site URL** is not the production site, the requested redirect is not allowlisted, or the email template uses `{{ .SiteURL }}` instead of `{{ .ConfirmationURL }}`. The website now always requests `https://snaptheory.app/tracker` for new verification emails, and `https://snaptheory.app/tracker#reset` for password recovery. It also clears the signup form and shows a dedicated **Check your inbox** screen with the email address, resend, and change email buttons.

**Dashboard settings (not editable through the available Supabase database tools):**
1. In the Supabase project `wcnstjtsldnomyuwgvof`, go to **Authentication → URL Configuration**. Set **Site URL** to `https://snaptheory.app` (replace `http://localhost:3000`), add `https://snaptheory.app/tracker` and `https://snaptheory.app/tracker#reset` to **Redirect URLs**, and save.
2. Under **Authentication → Email Templates → Confirm sign up**, set the subject to **Verify your email | Snap Theory**. Replace the HTML body with the source of `supabase/email-templates/confirm-signup.html` from this repository, then save. Retain the signed `{{ .ConfirmationURL }}` variable: it is NOT the plain website URL.
3. Optionally under **Email Templates → Reset password**, set the subject to **Reset your Snap Theory password** and paste `supabase/email-templates/reset-password.html` to match the brand.
4. Under **Authentication → SMTP Settings**, use a verified-domain email provider and **Sender name: Snap Theory**. Sender email can be `no-reply@snaptheory.app` only after verifying this sender/domain with the provider. The HTML design alone does not change the sender identity.
5. Request a **new** verification email. Previously delivered messages may contain the old localhost callback. Test a fresh signup and reset link in a private browser. Disable provider click tracking if it rewrites signed auth URLs.

The templates in GitHub are ready to paste; **they are not automatically active in the Supabase hosted email service** until steps 1–4 are saved in the dashboard. Never insert a Supabase service-role key into client code.

## Why repeated signups sometimes produce no new email

On November 8, 2026, Supabase Auth showed that a new SnapTheory account was **already confirmed** even though the browser was previously redirected to localhost. A subsequent signup was logged as `user_repeated_signup`, and a resend request returned HTTP 200 **without a corresponding `mail.send` event**. A success response to signup/resend is not proof that an email was delivered: Supabase avoids revealing whether an account exists or is confirmed. The tracker now uses a neutral confirmation message and a prominent **Already verified? Sign in** action. No other users' account details should be displayed or disclosed.

For similar problems, inspect Supabase Authentication logs for `user_confirmation_requested`, `user_repeated_signup`, `mail.send`, and email delivery failures before changing SMTP. If email has already been confirmed, **sign in**; if forgotten, use the password reset flow instead. Fix the Supabase Site URL from localhost to `https://snaptheory.app` even when a user is already confirmed, because future reset links also depend on it.


## Automated NFL bet grading
The tracker uses deterministic text parsing and nflverse final game scores and player stats, not unverified AI web guesses. Select an exact dated NFL game in the bet form to enable automatic settlement. The stored nflverse game ID is required; existing bets without it remain pending for manual review. The nullable `game_id` column was added to project `wcnstjtsldnomyuwgvof` on November 8, 2026 via `tracker_explicit_game_id`; existing records were not changed. Other installations must reapply `supabase/tracker-auto-settlement.sql` before deploying this version. Period-specific descriptions such as first-half or quarter bets are unsupported and stay pending.

Eligible full-game single-leg moneyline, spread, total and supported player stat props are checked no earlier than 48 hours after the game date. Ambiguous, unsupported or parlay selections stay pending for manual review. Sign-in triggers a fresh check.
The every-four-hour workflow at .github/workflows/settle-tracker.yml is safe to run only with GitHub Actions repository secrets SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, in GitHub repo Settings > Secrets and variables > Actions. The service-role key must be retrieved privately by the owner from Supabase; never include it in frontend source or screenshots. Without these secrets background settlement skips itself. The browser on-sign-in check works without those secrets.
Example descriptions: Bills ML, Bills -3.5, Over 45.5 (requires both teams), Josh Allen over 245.5 passing yards. User entered odds/stakes remain the canonical accounting inputs and actual sportsbook payouts may need manual exceptions.
