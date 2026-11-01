# Launch posts: r/sportsbetting, r/NFLstatheads, Show HN

All numbers come from the Snap Theory dataset (every NFL game 1999 – Oct 29, 2026, graded at closing lines and, from 2006, actual closing odds).
Post Reddit ones from your **personal** Reddit account. Read each subreddit's rules first.

---

## 1. r/sportsbetting

**Image:** `post-02.png` (home underdogs chart)

**Title:**
> Home underdogs of 7+ have covered 56% since 1999 (281–219), and they've been even better in recent seasons. Full breakdown inside.

**Body:**

I've been backtesting NFL spots against closing lines, and this one's held up better than almost anything I've tested: **home teams getting 7 or more points**.

**Since 1999 (graded at the closing line and actual closing odds):**

| | Record | Win % | Units | ROI |
|---|---|---|---|---|
| All seasons (1999–2026) | 281–219–12 | 56.2% | +36.8 | +7.4% |
| 1999–2014 | 153–115–7 | 57.1% | +24.9 | +9.3% |
| 2015–2026 | 128–104–5 | 55.2% | +11.9 | +5.1% |
| Last 6 seasons (2021–2026) | 72–42–4 | 63.2% | +23.5 | +20.6% |

- Profitable in **19 of 28 seasons**
- Break-even at -110 is 52.4%, so 56% is a real cushion
- Chance a no-edge strategy does this well over 500 bets: about 4%

**Why it might work:** big road favorites tend to be popular, and a home dog getting a touchdown or more has a lot of ways to cover (backdoor TDs, conservative late-game play by the favorite).

**Caveats, because there always are some:** it's only about 18 bets a season, it had losing years (2005, 2016, 2019 were bad), and nothing guarantees the next one. But it didn't come from a narrow filter, and it held up in both halves of the data.

**Next one that fits:** MIA +7 vs DET (Sun, Nov 8).

I built a free site to test stuff like this, so you can check this yourself or try your own ideas: https://snaptheory.app?ref=reddit (Backtester → Spread → Underdog → Home → team's spread 7 or more). No sign-up, no picks for sale, just the data.

Happy to run any spot you're curious about in the comments.

---

## 2. r/NFLstatheads

**Image:** `post-04.png` (discovery vs check scatter)

**Title:**
> I tested 12,850 NFL betting strategies on 1999–2019, then checked them on 2020–2026. Passing a 5% significance test barely predicted anything.

**Body:**

I wanted to see how much of the "this system hits 60%" stuff survives an honest out-of-sample test, so I ran a brute-force search.

**Setup**
- Every NFL game 1999–2026 with closing spreads, totals and moneylines (nflverse data). Bets graded at closing odds where available (2006+), -110 before that.
- Strategies = a base bet (favorite/underdog/home/away × spread/moneyline, plus overs and unders) combined with up to 2 of 46 filters: line ranges, week ranges, divisional, primetime, rest, byes, short weeks, weather (wind, temperature), roof, surface, previous-game results for both teams, and so on.
- **Discovery:** 1999–2019. **Check:** 2020–2026, never used for selection.
- Kept strategies with 100+ discovery bets and a profit in discovery. "Luck check" = one-sided t-test on profit per bet.

**Results**

| Group (by discovery performance) | Count | Still profitable 2020–2026 |
|---|---|---|
| All profitable in discovery | 2,426 | 38.0% |
| Luck check p < 5% | 128 | 39.8% |
| Luck check p < 1% | 23 | 52.2% |
| Top 10 by p-value | 10 | 4 of 10 |

- The **top 10** averaged **+21.3% ROI** in discovery and **−9.4%** in the check seasons.
- Among the p < 5% group, discovery ROI and check ROI were *negatively* correlated (r ≈ −0.5). The more extreme the backtest, the worse it tended to do afterwards. Classic overfitting plus regression to the mean.
- Big caveat: these strategies overlap heavily (many share most of their bets), so they aren't independent tests. Treat the percentages as descriptive, not as a clean false-discovery rate.

**What did hold up:** the survivors lean toward things with a physical story rather than narrative spots. Unders in high wind keep showing up. Unders with wind 15+ mph went 318–237 in discovery and 66–53 (+8.0u) in the check period. Off-a-bye road favorites, which looked great in discovery (81–45), went 18–26 afterwards.

**Takeaways**
1. With thousands of tries, p < 0.05 in-sample is nearly meaningless on its own.
2. Out-of-sample checks or a strong prior (a mechanism you'd believe before seeing data) do far more work than the p-value.
3. Expect real edges to shrink a lot going forward.

I built the tool I used for this into a free site, if anyone wants to poke at it or rerun with different splits (the finder runs in your browser): https://snaptheory.app/finder?ref=reddit. Methodology notes are here: https://snaptheory.app/learn-luck-check?ref=reddit

Happy to share more detail or rerun with different settings (other split years, minimum bet counts, or a single filter only).

---

## 3. Hacker News (Show HN)

Submit at https://news.ycombinator.com/submit
Post Tuesday to Thursday, 8–10am ET. Put the URL in the **url** field; then immediately post the text below as the **first comment**.

**Title** (80 characters, exactly the limit):
> Show HN: Snap Theory – NFL betting backtester that checks if your system is luck

**URL:**
> https://snaptheory.app?ref=hn

**First comment:**

Hi HN, I built Snap Theory, a free tool for testing NFL betting ideas against real closing lines from every game since 1999.

The thing that bugged me about sports-betting "systems" online is that nobody shows how they'd have done out of sample, so the site tries to be honest about luck:

- Every backtest shows the win rate you needed at the actual closing odds (52.4% at -110, not 50%) and a "luck check" (a one-sided t-test on profit per bet).
- A strategy finder brute-forces ~12,850 combinations of filters (spread ranges, rest days, wind, divisional games, previous-game results and so on), ranks them on 1999–2019, then shows how each did on 2020–2026. Spoiler: of the top 10 by p-value, the average ROI went from +21% in discovery to −9% out of sample. Most "edges" are noise, which is kind of the point.
- There are also player prop hit rates (game logs, medians, implied fair odds, opponent rank vs position) and a weekly page that shows which tested systems apply to upcoming games.

How it's built:
- Data is from the open-source nflverse project, rebuilt daily by a GitHub Action into compact JSON (~175 KB of games plus ~700 KB of recent player stats for the free tier).
- Everything runs client-side: backtests are a pure JS function over ~7,400 games, and the finder runs in a Web Worker (about 3 seconds for the full search).
- Hosted on Cloudflare Workers with static assets; a tiny Worker script gates the full historical dataset and handles a waitlist. No framework, no build step.

It's free and ad-supported. It's not a sportsbook, doesn't link to sportsbooks and doesn't sell picks. I'd love feedback on the stats approach (I know the finder's strategies overlap heavily, so they're not independent tests) and on anything that's confusing.
