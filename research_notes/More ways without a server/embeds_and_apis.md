# Official embeds, widgets and CORS-enabled APIs for a server-less "Google-like / TikTok-like" single HTML page (as of 23 Dec 2026)

Method: official docs fetched 23 Dec 2026 with WebFetch, plus direct `curl` header checks on **2026-12-23 19:07 UTC** through the environment's egress proxy. User-Agent was a ChromeOS Chrome string. Header results come from one vantage point and one moment; sites change headers without notice, and responses can differ by region, cookies or User-Agent.

## Google Programmable Search Element (cse.js) and the Custom Search JSON API

### Takeaway
From 2027 a free whole-web Google search box on a static page is effectively gone. Since 20 Jan 2026, new Programmable Search engines can only search up to 50 listed sites. Existing "entire web" engines and the Custom Search JSON API stop on 1 Jan 2027, and the JSON API is already closed to new customers. A new user in Dec 2026 can still embed cse.js for **site-restricted** search (≤50 domains). It is free with ads.

### Cited Findings
- The Search Element is embedded with `<script async src="https://cse.google.com/cse.js?cx=ENGINE_ID"></script>` plus `<div class="gcse-search"></div>`, and can be controlled from JS via `window.__gcse` / `google.search.cse.element`. Result set size is 1–20 per page (`webSearchResultSetSize`). `filtered_cse` returns at most 10 pages / 100 results. The doc says nothing about origin or file:// restrictions. — [Google: Programmable Search Element Control API](https://developers.google.com/custom-search/docs/element)
- The standard Search Element is free and shows ads. The ad-free version costs $5 per 1,000 queries and needs no code change. Nonprofit, education and government users can get it ad-free. — [Google: Programmable Search Element Paid API](https://developers.google.com/custom-search/docs/paid_element) (summarized via search snippets; page not fetched in full)
- Custom Search JSON API: "The Custom Search JSON API is closed to new customers." Existing customers "have until January 1, 2027 to transition to an alternative solution." The free quota is 100 queries/day, then $5 per 1,000, up to 10k/day. Google points full-web needs to a contact form and recommends Vertex AI Search for searching up to 50 domains. — [Google: Custom Search JSON API overview](https://developers.google.com/custom-search/v1/overview)
- PSE blog posts dated **20 Jan 2026** ("Updates to our Web Search Products & Programmable Search Engine Capabilities") and **11 Feb 2026** ("A Modernized Search Experience for Programmable Search Engine"). — [Programmable Search Engine Blog 2026](https://programmablesearchengine.googleblog.com/2026/)
- Secondary reporting on the 20 Jan 2026 post: newly created engines must use "Sites to search", capped at 50 domains. Existing "Search the entire web" engines keep working until 1 Jan 2027. A full-web solution is available only by interest form. — [heise](https://heise.de/-11152411); [Brave: Alternatives before the 2027 shutdown](https://brave.com/learn/google-api-shutdown/); [Search Engine Journal](https://www.searchenginejournal.com/google-documents-partner-only-api-for-full-web-search-results/)
- My curl test (23 Dec 2026) of `customsearch.googleapis.com/customsearch/v1` with `Origin: null` and no key returned HTTP 403 "Permission denied on the service" but echoed `access-control-allow-origin: null`. So the googleapis front end does answer CORS for a file:// origin; the 403 was about auth/entitlement. — direct curl check
- My curl test of `cse.google.com/cse?cx=…` (the hosted results page) returned `x-frame-options: SAMEORIGIN`, so the standalone results page can't be iframed. The supported route is the cse.js element, which renders into your own page. — direct curl check

### Inferences
- An API key in client JS would be visible to anyone, and new customers can't get JSON API access anyway, so the JSON API is not an option for Cedar in Dec 2026.
- cse.js has no documented origin restriction, so it probably loads from file://. This was not tested in a browser here.
- From 1 Jan 2027 a "Google-like" page built on official Google pieces can only search ≤50 chosen sites. For broad lookups, other CORS APIs such as Wikipedia (below) can fill some of the gap.
- The `webhp?igu=1` iframe trick found earlier is still undocumented. Today's curl shows `google.com/` sends `X-Frame-Options: SAMEORIGIN`, while `/webhp?igu=1` and `/search?igu=1&q=…` send no XFO. Because it's undocumented, Google could change it at any time.

### Gaps
- I couldn't fetch the full text of the 20 Jan 2026 post. Whether the 50-domain cap applies to the free Search Element in exactly the same way comes from secondary sources.
- I found nothing on whether Google has launched the promised "new web search service" by Dec 2026.
- No official statement on cse.js working from a file:// origin.

## TikTok: client-side options beyond the Embed Player and oEmbed

### Takeaway
Yes, there is an official **Creator profile embed**. It shows profile stats plus up to 10 of the creator's latest videos, rendered by `embed.js`, and its code comes from the CORS-open oEmbed endpoint. Display API needs OAuth with a client secret, which TikTok says must be called from a server. I found no official, server-less way to get trending or arbitrary users' video lists.

### Cited Findings
- Creator embed: oEmbed `GET https://www.tiktok.com/oembed?url=<profile URL>` returns HTML containing `<blockquote class="tiktok-embed" … data-embed-type="creator">` plus `<script async src="https://www.tiktok.com/embed.js">`. It shows follower, following and like counts and "a selection of up to ten of the creator's most recent videos". Videos autoplay on hover (desktop) or when visible (mobile) and scroll sideways. Private and underage accounts can't be embedded; accounts with no age set show as private. Width is 288–720px. — [TikTok: Embed creator profiles](https://developers.tiktok.com/doc/embed-creator-profiles)
- Curl test (23 Dec 2026): `tiktok.com/oembed?url=…` with `Origin: null` → 200 with `access-control-allow-origin: *`, so it can be fetched from file://. `https://www.tiktok.com/embed.js` → 302 to `lf16-tiktok-web.tiktokcdn-us.com/…/embed_v1.0.15.js`. `tiktok.com/player/v1/{id}`, `tiktok.com/embed/v2/{id}` and `tiktok.com/embed/@tiktok` all returned 200 with no X-Frame-Options and no frame-ancestors, so they can be framed. `www.tiktok.com/` itself sends XFO SAMEORIGIN. — direct curl check
- Display API endpoints: `/v2/user/info/`, `/v2/video/list/` ("metadata of a TikTok user's recently uploaded videos") and `/v2/video/query/`. Scopes are `user.info.basic` and `video.list` ("Read a user's public videos"). The docs mention no trending or public feed. — [TikTok: Display API overview](https://developers.tiktok.com/doc/display-api-overview)
- Tokens: "Each request includes your client secret, which must never be exposed to users… Call the token endpoints from your server, not from client-side code." Access tokens last 2 h, refresh tokens 180 days. The page mentions no PKCE or public-client web flow. — [TikTok: OAuth user access token management](https://developers.tiktok.com/doc/oauth-user-access-token-management)

### Inferences
- A server-less TikTok-like page can be built like this: keep a hand-picked list of video/profile URLs, use oEmbed (CORS `*`) for titles, thumbnails and authors, play videos in `player/v1/{id}` iframes (or playlists of ≤20), and show creator embeds for up to 10 recent videos per creator.
- Display API only covers the signed-in user's own content and needs a server-side secret, so it doesn't fit a no-server design.

### Gaps
- I didn't check whether a creator embed fully works from file:// (embed.js may depend on page origin or referrer).
- I didn't separately confirm that TikTok's Research API is limited to approved academics, or whether a public "trending" endpoint exists. I found none in the official docs.

## YouTube: IFrame Player API and Data API v3 from the browser

### Takeaway
YouTube is the best fully official client-side video stack: the IFrame embed plus Data API v3 with an API key. Since roughly late 2025, though, embeds need an HTTP Referer. A **file:// page probably fails with "Error 153"** (inferred, not tested). A static page on real https hosting avoids the problem. The Data API now gives 100 `search.list` calls/day in a separate bucket, and 10,000 units/day for everything else.

### Cited Findings
- Required Minimum Functionality: embedded player clients "must provide identification through the HTTP Referer request header". Non-compliance "might result in reduced functionality". Don't use `noreferrer` or a Referrer-Policy that suppresses Referer. In WebViews "HTTP Referer is empty by default". Where Referer can't be set, use the `origin` player parameter. — [YouTube API Services: Required Minimum Functionality](https://developers.google.com/youtube/terms/required-minimum-functionality)
- "Error 153 Video player configuration error" shows when no Referer is sent. The fix is `Referrer-Policy: strict-origin-when-cross-origin` / `referrerpolicy="strict-origin-when-cross-origin"` on the iframe. Chrome doesn't send Referer from extension pages. — [Simon Willison TIL, Dec 2025](https://til.simonwillison.net/youtube/fixing-153-embed); [Chromium extensions group](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/OUJad0q-d_g); [UMich KB](https://teamdynamix.umich.edu/TDClient/30/Portal/KB/Article/14491/Fixing-YouTube-Player-Error-153-with-Referrer-Policy-Settings)
- Quota: projects get "100 search.list calls, 100 videos.insert calls, and 10,000 units per day combined for all other endpoints." `search.list` costs 1 per call from its own bucket. `videos.list`, `playlistItems.list` and `channels.list` cost 1 unit each. Each extra page costs again. Quota resets at midnight Pacific. API keys can read public data. — [YouTube Data API: Getting started](https://developers.google.com/youtube/v3/getting-started); [Quota costs](https://developers.google.com/youtube/v3/determine_quota_cost)
- Curl test (23 Dec 2026): `youtube.com/embed/{id}` and `youtube-nocookie.com/embed/{id}` → 200, no XFO, no frame-ancestors, so they can be framed. `youtube.com/` → XFO SAMEORIGIN. `googleapis.com/youtube/v3/search` with `Origin: null` and no key → 403, but sends `access-control-allow-origin: null`. YouTube oEmbed (`youtube.com/oembed?url=…&format=json`) → 200 with `access-control-allow-origin: null`, which allows a file:// page. — direct curl check

### Inferences
- File:// pages send no Referer, so YouTube embeds there will likely show Error 153. Hosting the same single HTML file on any https static host (for example GitHub Pages, which is static hosting and not a running server) supplies an origin and a Referer.
- A key embedded in client JS is public. Restrict it to the YouTube Data API and to HTTP referrers of the static host. A referrer-restricted key won't work from file://, which sends no Referer.
- 100 searches/day per project is tight. Search results can be cached in localStorage, and cheap 1-unit calls (`playlistItems.list`, `videos.list?chart=mostPopular`) can be preferred.

### Gaps
- I didn't test Error 153 in a real browser from file://; that it happens there is an inference.
- The `videos.list?chart=mostPopular` cost (expected 1 unit) wasn't checked separately in this session.

## Other frameable / embeddable / CORS services for a "portal" page (header checks 2026-12-23)

### Takeaway
Video, music, maps and post embeds (YouTube, TikTok player, Spotify, Google Maps Embed, OpenStreetMap, X Tweet embed, Instagram post embed, Reddit embed) can be framed. The main sites and search engines (Google home, Bing, DuckDuckGo incl. html., Brave Search, Startpage, Ecosia, Reddit, X, Instagram) all refuse framing. Wikipedia, DuckDuckGo Instant Answer, Spotify/TikTok oEmbed, HN Algolia and Internet Archive return CORS headers that work for file:// (`*` or echoed `null`).

### Cited Findings
- **Refuse framing (curl, 23 Dec 2026):**
  - `www.google.com/` sends XFO SAMEORIGIN.
  - `www.bing.com/` sends XFO SAMEORIGIN.
  - `duckduckgo.com/` sends XFO SAMEORIGIN and frame-ancestors 'self' https://html.duckduckgo.com.
  - `html.duckduckgo.com/html/` sends XFO SAMEORIGIN and frame-ancestors 'self'.
  - `search.brave.com` and `www.startpage.com` each send XFO SAMEORIGIN and frame-ancestors 'self'.
  - `www.ecosia.org` returned 403 to curl with XFO SAMEORIGIN.
  - `www.reddit.com` sends XFO SAMEORIGIN.
  - `x.com` sends XFO SAMEORIGIN and frame-ancestors limited to x.com/twitter.com.
  - `www.instagram.com` sends XFO DENY.
  - `www.tiktok.com/` sends XFO SAMEORIGIN.
  - `youtube.com/` sends XFO SAMEORIGIN.
  - `maps.google.com/maps?q=…&output=embed` returns a 301 to `/maps/embed?origin=mfe…` and the 301 response carries XFO SAMEORIGIN. — direct curl check
- **Framing allowed (no XFO or frame-ancestors seen):**
  - `google.com/webhp?igu=1` and `google.com/search?igu=1&q=…` (undocumented)
  - `youtube.com/embed/…` and `youtube-nocookie.com/embed/…`
  - `tiktok.com/player/v1/…`, `/embed/v2/…` and `/embed/@user`
  - `open.spotify.com/embed/track/…`
  - `openstreetmap.org/export/embed.html`
  - `platform.twitter.com/embed/Tweet.html`
  - `instagram.com/p/{code}/embed`
  - `en.wikipedia.org/wiki/Main_Page` (only a script-src CSP)
  - `embed.reddit.com/r/…/comments/…` (explicitly `frame-ancestors * chrome-extension://*`)
  - Source: direct curl check
- **Google Maps Embed API**: "Maps Embed usage is available at no charge"; "There are no short-term (queries per second) or long-term (queries per day) limits"; an API key is required on all requests. — [Google: Maps Embed API usage and billing](https://developers.google.com/maps/documentation/embed/usage-and-billing)
- **Wikipedia / MediaWiki**: "Unauthenticated CORS requests may be made from any origin by setting the origin request parameter to *". They run as logged-out and `origin` must be in the query string. — [MediaWiki: API:Cross-site requests](https://www.mediawiki.org/wiki/API:Cross-site_requests). The REST `/api/rest_v1/page/summary/Cedar` response carried `access-control-allow-origin: *`. Note: from this environment's proxy, both Wikipedia endpoints returned **HTTP 429**, probably because of a shared egress IP or User-Agent policy. A normal home or school IP is unlikely to see this. — direct curl check
- **Other CORS JSON (Origin: null tests):**
  - DuckDuckGo Instant Answer `api.duckduckgo.com/?q=…&format=json` returned 202 with ACAO `*`. It gives instant answers, not full web results.
  - Spotify oEmbed returned 200 with ACAO `*`.
  - HN Algolia `hn.algolia.com/api/v1/search` returned 200 with ACAO `null`.
  - Internet Archive advancedsearch returned 200 with ACAO `*`.
  - X `publish.twitter.com/oembed` returned a 301 with ACAO `null`; I didn't follow the redirect.
  - Google `suggestqueries.google.com` returned 200 with **no** ACAO, so `fetch()` from another origin can't read it.
  - Reddit `/r/all/hot.json` returned **403**; it is unauthenticated and blocked from this IP.
  - Source: direct curl check

### Inferences
- A server-less portal can combine:
  - Wikipedia search and summaries for knowledge lookups
  - a cse.js box limited to ≤50 sites
  - YouTube, TikTok and Spotify iframes for media
  - Maps Embed or OpenStreetMap for maps
  - oEmbed calls for metadata
- It can't put real Bing, DDG or Google results pages in an iframe (except the undocumented igu=1).
- Reddit's public JSON is unreliable without OAuth. Single Reddit posts can still be embedded via embed.reddit.com.

### Gaps
- Instagram and X embed iframes only make sense with real post IDs; I checked the generic URLs only.
- Wikipedia's 429 meant I couldn't confirm the action API's ACAO header live; the documented behavior is cited instead.

## Does it work from file:// (Origin: null) vs a hosted static page?

### Takeaway
For CORS APIs, **ACAO `*` or echoed `null` works from file://**: TikTok and Spotify oEmbed, DDG IA, Wikipedia REST, Archive, HN Algolia, YouTube oEmbed and googleapis. Iframe embeds that depend on Referer, YouTube most of all, are likely to break on file://. Hosting the same single HTML file on free static https hosting gives a real origin and a Referer. It also allows referrer-restricted API keys.

### Cited Findings
- YouTube requires Referer identification, and pages without one get Error 153 / reduced functionality. — [YouTube RMF](https://developers.google.com/youtube/terms/required-minimum-functionality); [Simon Willison TIL](https://til.simonwillison.net/youtube/fixing-153-embed)
- Curl test (23 Dec 2026) results by origin handling:
  - `access-control-allow-origin: *`: TikTok oEmbed, Spotify oEmbed, DDG IA, Wikipedia REST, Archive.org
  - echoed `access-control-allow-origin: null` for `Origin: null`: googleapis (YouTube Data and Custom Search endpoints), YouTube oEmbed, HN Algolia, publish.twitter.com
  - Source: direct curl check
- MediaWiki `origin=*` allows any origin. — [MediaWiki](https://www.mediawiki.org/wiki/API:Cross-site_requests)

### Inferences
- File:// sends no Referer, so Google API keys restricted by HTTP referrer won't work there. Unrestricted keys would work but are exposed.
- Recommendation: test on file://, but plan for a free static https host (static files only, no running backend) for anything involving YouTube or keyed Google APIs.

### Gaps
- None of the file:// behavior was tested in a real Chromebook browser. The CORS results come from curl with `Origin: null`, and the iframe results are inferred from headers and docs. An in-browser test is the next step.
