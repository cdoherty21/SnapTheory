# Search and public content upkeep

- The canonical production origin is `https://snaptheory.app`. Production robots points
  to the production sitemap; non-production hosts disallow crawler access and return
  no sitemap. A robots disallow is not a privacy boundary or proof a URL can never be
  indexed. Do not put secrets or unlicensed datasets on previews.
- The sitemap is an allowlist in `src/seo.js`. It omits misleading dates: a refresh to
  one data file does not prove a meaningful update to the HTML on every URL. Add a date
  only when the page's own significant change can be measured. Keep canonical, robots,
  social URL and navigation aligned. Do not put redirect stubs or noindex routes in the
  sitemap.
- Homepage and Odds matchup research is hydrated from snapshot data rather than
  committed to the HTML. Upcoming games are removed at kickoff. Timestamped price
  samples older than six hours or with an invalid/future timestamp are not promoted.
  Models use their own timestamp (up to 36 hours), never the website build date. If a
  provider fails, verified prices from unaffected providers can still be shown.
- Write guides around a useful original calculation or split. Show the time window,
  sample size, assumptions and limitations. Distinguish experiments and historical
  records from current prices. Avoid copying full provider feeds, inventing claims or
  mass-publishing thin variations. Useful existing hubs: NFL team pages, ATS splits,
  key numbers and the Learn guides.
- `/finder`, `/finder.html`, `/systems` and `/systems.html` use a permanent redirect
  to the Backtester and preserve query parameters. The maintained static Systems
  fallback also preserves browser fragments and the blue icons for non-Worker hosts.

## Release checks

1. Run `npm test` and `npm run validate` without refreshing providers just to test SEO.
2. Check production or an approved preview's HTTP status/redirects, public links,
   structured data JSON, sitemap URL set and mobile keyboard navigation. On production,
   check that robots and sitemap are both 200; a random missing route must be 404.
3. In the verified Google Search Console property check URL Inspection and sitemap
   status. Index inclusion and metrics depend on Search Console evidence, not a
   successful HTTP request. Compare 'Excluded by noindex' examples against intentional
   exclusions before changing a tag.
4. In the owner's AdSense account check the latest Sites/Policy Center status. The
   public `ads.txt` entry and an installed tag do not imply AdSense approval. No
   indexing, ranking, approval or traffic outcome is guaranteed. Do not change ad
   settings, initiate reviews or submit a preview URL without owner approval.
