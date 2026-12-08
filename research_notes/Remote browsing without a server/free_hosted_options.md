# Free hosted options for remote browsing (no own server, no cost), as of December 2026

Research date: 2026-12-08. All limits come from official pricing or docs pages fetched on this date, unless the bullet says otherwise. Third-party roundups are labeled as such.

Context: Cedar runs Playwright Chromium on Render and streams screencast JPEGs over WebSocket to a canvas on a Chromebook. Render free gets about 0.4 fps. Render Standard (1 CPU, 2 GB) gets 10-15 fps.

## Q1. Serverless/edge free tiers (Cloudflare Workers, Browser Run, Vercel, Netlify, Deno Deploy)

### Takeaway
None of the serverless free tiers can run Cedar's always-on Chromium. Cloudflare Browser Run (formerly Browser Rendering) is the only one that hosts real headless Chrome on a free plan, and it has a Live View you can interact with. But the free plan allows only 10 minutes of browser time per day, so it is a demo, not daily browsing. A rewriting proxy on Workers or Vercel is technically possible, but CPU caps are tight and these proxies break on heavy JavaScript sites like TikTok.

### Cited Findings
- **Cloudflare Workers Free:** 10 ms CPU time per HTTP request; 100,000 requests/day, reset at midnight UTC (Error 1027 once over); 50 subrequests per invocation; 128 MB memory per isolate. The limits page gives no WebSocket duration limit. Outbound WebSockets count toward the cap of 6 simultaneous open connections. — [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- **Cloudflare ToS on proxying:** the Developer Platform service-specific terms contain no explicit ban on proxies, VPNs or non-HTML content. Cloudflare may limit requests or storage that put "an undue burden on the Cloudflare network", and volumetric attacks are prohibited. — [Cloudflare Developer Platform terms](https://www.cloudflare.com/service-specific-terms-developer-platform/)
- **The product is now called "Browser Run".** Docs live under /browser-run/, and a changelog entry is titled "2026-04-15-br-rename". The SDK namespace is still `browserRendering`. — [Browser Run pricing](https://developers.cloudflare.com/browser-rendering/pricing/); [rename changelog](https://developers.cloudflare.com/changelog/post/2026-04-15-br-rename/index.md) (URL seen in search results; not opened)
- **Browser Run on Workers Free:** available. Limits:
  - 10 minutes of browser time per day
  - 3 concurrent browsers (Browser Sessions only)
  - 1 new browser every 20 seconds
  - 1 Quick Actions request every 10 seconds
  - 60 s default inactivity timeout, extendable with `keep_alive` to a maximum of 20 minutes
  - 5 /crawl jobs per day (search snippet of the limits page)
  - Over the limit returns HTTP 429 until the next UTC day (search snippet)

  — [Browser Run limits](https://developers.cloudflare.com/browser-run/limits/)
- **Browser Run on Workers Paid:** 10 browser hours per month included, then $0.09 per hour; 10 concurrent browsers included (monthly average), then $2.00 per browser; account maximum of 200 concurrent. Puppeteer, Playwright and CDP are all "Browser Sessions". — [Browser Run pricing](https://developers.cloudflare.com/browser-rendering/pricing/)
- **Browser Run Live View:**
  - Works for any Browser Session (Puppeteer, Playwright, CDP).
  - Opens from the dashboard, from the hosted UI at live.browser.run, from a generated `devtoolsFrontendUrl`, or in Chrome DevTools.
  - Links let viewers control the tab by default; a `guardrails: {mode: "readonly"}` option blocks input.
  - Each URL carries a signed JWT and should be treated as a credential.
  - Generated URLs expire after 5 minutes by default, configurable from 1 minute to 1 hour.
  - The page names no plan restriction. It does not say whether the URL can be embedded in an iframe.

  — [Browser Run Live View](https://developers.cloudflare.com/browser-run/features/live-view/)
- **Vercel Hobby:**
  - Free, limited to non-commercial personal use
  - 4 Active CPU-hours/month; 360 GB-hrs provisioned memory
  - 1M function invocations; 100 GB Fast Data Transfer
  - Function max duration 300 s
  - Over a limit, the feature pauses until 30 days have passed
  - Docs page last updated 2026-11-12

  — [Vercel Hobby plan](https://vercel.com/docs/plans/hobby); non-commercial quote via [flaviocopes roundup, checked 2026-12-02](https://flaviocopes.com/hosting-free-tiers/)
- **Netlify Free:** 300 credits/month, a hard limit; going over pauses all projects on the account. Functions are metered at 10 credits per GB-hour, and a production deploy costs 15 credits. — [flaviocopes roundup (third-party), checked 2026-12-02](https://flaviocopes.com/hosting-free-tiers/)
- **Deno Deploy Free:** 10 CPU-hours/month; 150 GiB-hours memory time, billed at 768 MB per second while loaded; idle apps shut down after 20-30 s. — [flaviocopes roundup (third-party)](https://flaviocopes.com/hosting-free-tiers/)

### Inferences
- At 10 min/day, free Browser Run gives roughly one 10-minute TikTok session per day. A Cedar variant could swap local Playwright for `playwright.connect` / CDP to Browser Run and either keep Cedar's own screencast relay (which needs a Worker plus a Durable Object or similar) or open the Live View URL directly. In either case the 10-minute daily cap is the bottleneck, not frame rate.
- On Workers Paid ($5/mo base plus $0.09/hr beyond 10 hrs) Browser Run could be cheaper than Render Standard ($25) for light use. That is not free, though.
- Vercel, Netlify and Deno cannot run Chromium persistently. Serverless Chromium (such as @sparticuz/chromium) can take one-shot screenshots within 300 s, but not a live interactive session. At 4 CPU-hours/month, Vercel Hobby would run out quickly.
- A URL-rewriting proxy on Workers would hit the 10 ms CPU limit when rewriting large HTML or JS, and the Ultraviolet/Scramjet style it relies on mostly fails on TikTok (see Q5).

### Gaps
- Whether Live View URLs can be iframed into Cedar's single HTML file (CSP / X-Frame-Options) was not verified.
- No figure was found for the frame rate or latency of Live View.
- Cloudflare's general self-serve ToS was not checked for content and bandwidth clauses beyond the Developer Platform terms.
- Exact Netlify and Deno function duration limits were not fetched from their official pages.

## Q2. Hosted headless-browser services with free tiers

### Takeaway
Most services have small free tiers aimed at automation, not hours of personal browsing. Hyperbrowser is the most generous: 5,000 credits, which it says is about 50 browser hours, but only 1 concurrent session. Browserless free is about 8.3 hours/month but caps sessions at 2 minutes. Browserbase is 1 hour. Steel gives a one-time $30 credit at $0.10 per browser-hour (about 300 hours) with 15-minute sessions. All of these are developer APIs. Using them as a personal daily browser is outside their intended use, and their acceptable use terms were not checked.

### Cited Findings
- **Browserbase Free:** 3 concurrent browsers; 1 browser hour (period per the pricing page; assumed monthly); 15-minute max session. Proxies and live view are not listed for Free. Developer plan is $20/mo with 1 GB proxy. — [Browserbase pricing](https://www.browserbase.com/pricing)
- **Steel.dev "Launch" ($0 plus usage):** $30 one-time credit, not monthly; $0.10 per browser hour; 10 concurrent sessions; 15-minute max session. Next tier is Scale at $250/mo. The pricing page does not mention live view. — [Steel pricing](https://steel.dev/pricing)
- **Browserless Free:**
  - 1,000 units/month, where 1 unit is up to 30 s of browser time (about 8.3 browser-hours)
  - 2 concurrent browsers
  - 2-minute max session time
  - "Stream pages with Hybrid Automations" is listed as included; screen recording is not
  - Paid starts at $25/mo, billed annually

  — [Browserless pricing](https://www.browserless.io/pricing)
- **Hyperbrowser Free:** 5,000 credits, "Enough for 50 browser hours or 5,000 fetched pages at base rates"; 1 concurrent session; 7-day data retention. Startup plan is $30/mo. The pricing page does not state session length or live view. — [Hyperbrowser pricing](https://www.hyperbrowser.ai/pricing)
- **Anchor Browser Free:** 5 credits/month, 0.1 credit per completed task, up to 5 concurrent browsers, up to 500 sessions, "embedded browser agent". Starter is $50/mo. The page does not list browser hours or session length. — [Anchor pricing](https://anchorbrowser.io/pricing)

### Inferences
- Session caps of 2 minutes (Browserless) and 15 minutes (Browserbase, Steel) would force Cedar to reconnect constantly and lose page state. Steel's one-time credit goes furthest in hours but does not renew.
- Hyperbrowser (about 50 hours, 1 concurrent) is the best fit for one user if its session length allows long sessions. That was not verified.
- Each service is reached over CDP, so Cedar could connect to them with `chromium.connectOverCDP()` and keep its own screencast pipeline. Cedar's relay server still has to run somewhere, though a tiny relay is much lighter than Chromium.

### Gaps
- None of these vendors' ToS or AUPs were fetched, so it is unknown whether personal or interactive browsing is allowed.
- Live-view or embed features per free plan are unverified for Browserbase, Steel, Hyperbrowser and Anchor. Browserbase and Steel are known to offer session live-view URLs in general, but the free plan was not confirmed.
- Hyperbrowser's session duration and credit burn rate were not fetched.

## Q3. Free consumer cloud-browser services

### Takeaway
Consumer "cloud browser" services offer tiny free tiers. Browserling's free sandbox is 3-minute sessions, at most 3 a day and 10 a month. Hyperbeam's current free terms could not be verified. Kasm, Neverinstall and similar services were not researched in depth.

### Cited Findings
- **Browserling Free Sandbox:** 10 sessions/month, at most 3 per day; 3 minutes each; Chrome and Edge on Windows 10 only; no card required. Paid starts at $19/mo per user, billed annually. — [Browserling pricing](https://www.browserling.com/pricing)
- **Hyperbeam:** hyperbeam.com/pricing returned 404. Third-party listings conflict: one claims a "Free Forever Plan" and 14-day trial, and SaaSworthy says there is no free API plan (data from 2022). — [subscribed.fyi](https://subscribed.fyi/?p=190766); [SaaSworthy](https://www.saasworthy.com/product/hyperbeam-api/pricing)

### Inferences
- Browserling's free tier is meant for cross-browser testing and is not usable for daily TikTok viewing.

### Gaps
- No current figures were found for Hyperbeam, Neverinstall, Kasm Workspaces (a self-hosted product, so it would need a server anyway), or other "cloud browser" sites.

## Q4. Free VMs or containers that could run the existing Cedar server

### Takeaway
Oracle Cloud Always Free A1 (ARM) is the only option found that is free, permanent and large enough for Cedar to beat Render Standard. Its specs are 2 OCPU and 12 GB RAM, with 10 TB/month egress. Two catches: idle instances can be reclaimed, and Chromium has to run on ARM64. Google's e2-micro is too small, and its 1 GB/month egress would be used up by streaming in under an hour. AWS's free plan now lasts at most 6 months. Hugging Face Docker Spaces now need PRO. Codespaces' terms limit it to development and testing. Fly, Railway and Koyeb offer no meaningful free compute.

### Cited Findings
- **Oracle Cloud Always Free, Ampere A1:**
  - First 1,500 OCPU-hours and 9,000 GB-hours per month, equivalent to 2 OCPUs and 12 GB RAM, in the home region
  - AMD micro: up to 2 VMs, each 1/8 OCPU (burstable) with 1 GB RAM and 50 Mbps
  - 10 TB/month outbound data
  - Idle reclamation: an instance can be reclaimed if, over a 7-day period, 95th-percentile CPU is below 20%, network is below 20%, and memory is below 20% (the memory test applies to A1 only)

  — [Oracle Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
- **Google Cloud free tier:** 1 non-preemptible e2-micro per month in us-west1, us-central1 or us-east1; 30 GB-months standard persistent disk; 1 GB/month egress from North America. The separate $300 trial credit lasts 90 days. — [Google Cloud free features](https://docs.cloud.google.com/free/docs/free-cloud-features)
- **AWS Free plan:** new accounts get $100 in credits plus up to $100 more for exploring services, so up to $200. The account closes after 6 months or when credits run out, whichever comes first. Free-plan accounts are not charged unless upgraded. The page does not list eligible EC2 types or the effective date of the change. — [AWS Free Tier](https://aws.amazon.com/free/)
- **Hugging Face Spaces:**
  - CPU Basic is 2 vCPU, 16 GB RAM and 50 GB non-persistent disk, with no hourly cost
  - But "Gradio and Docker Spaces run on compute and require a paid plan to create: PRO for personal accounts". Free accounts can only host Static Spaces, plus up to 2 ZeroGPU Gradio Spaces.
  - Free hardware sleeps when unused
  - Outbound requests are allowed only on ports 80, 443 and 8080

  — [HF Spaces overview](https://huggingface.co/docs/hub/spaces-overview)
- **GitHub Codespaces:**
  - GitHub Free includes 120 core-hours and 15 GB-month storage per month (Pro: 180 hours, 20 GB). Usage beyond that is billed.
  - On a 2-core machine that is about 60 hours, inferred from the 2x multiplier in the pricing table.

  — [Codespaces billing](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces)
- **Codespaces terms** prohibit, among other things:
  - activity that "places a burden on our servers", including use "as a content delivery network, as part of a serverless application"
  - use "to host any kind of production-facing application"
  - "Any other activity unrelated to the development or testing of the software project"

  — [GitHub Terms for Additional Products](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features)
- **Koyeb:** the official pricing page lists no free compute instance, only a free Serverless Postgres (0.25 vCPU, 1 GB, "Free 5h"). Pro is $29/mo with $10 of compute included. — [Koyeb pricing](https://www.koyeb.com/pricing). Some third-party roundups still describe a free web service; they appear outdated.
- **Railway** (third-party roundup, checked 2026-12-02): $1/month credit with no rollover; 1 vCPU / 0.5 GB per service. — [flaviocopes](https://flaviocopes.com/hosting-free-tiers/)
- **Fly.io** (third-party roundup, checked 2026-12-02): $5/month of usage with a card, or $1 for 7 days without one. A shared-cpu-1x 256 MB machine is $2.19/month. Going over $5 moves the org to Pay As You Go. — [flaviocopes](https://flaviocopes.com/hosting-free-tiers/)
- **Render free** (for comparison): 512 MB RAM, less than 1 CPU, 750 instance-hours/month; spins down after 15 minutes idle and takes about a minute to wake. — [flaviocopes](https://flaviocopes.com/hosting-free-tiers/)

### Inferences
- **Oracle A1** gives 2 dedicated ARM cores and 12 GB of RAM, which should run Cedar at least as well as Render Standard (1 CPU, 2 GB). Playwright publishes Linux arm64 Chromium builds, and Cedar's Docker image would need an arm64 build. Active streaming should keep the instance above the idle thresholds, but a VM used only occasionally might be reclaimed. Capacity in popular home regions is often "out of host capacity" (community reports, not verified here). A card is needed at signup for verification (not verified here). The user does not pay, but they do administer the VM, which is a gray area against the "no own server" requirement.
- **GCP e2-micro:** 1 GB RAM plus shared vCPU is borderline for Chromium. 1 GB of egress is about 30 minutes of streaming at around 500 KB/s (10 fps at about 50 KB per frame, a rough estimate). In practice it is not free for this use.
- **AWS:** free for at most 6 months. Not a permanent answer.
- **HF Spaces:** previously a popular free Docker host. As of December 2026 Docker Spaces need PRO, so it is not free.
- **Codespaces:** running Cedar there and forwarding the port for daily personal browsing is not "development or testing of the software project". Brief testing of Cedar itself would fit the terms.

### Gaps
- Oracle's A1 allowance on this page (1,500 OCPU-hours / 9,000 GB-hours, which is 2 OCPU / 12 GB) is half the widely cited older figure of 4 OCPU / 24 GB (3,000 / 18,000). The change date was not found, so the figure should be re-checked before relying on it.
- Azure free tier (12-month B1s plus $200 credit for 30 days, from memory) was not verified this session.
- Railway, Fly and Render figures come only from a third-party roundup, not the official pages.
- No benchmark of Cedar on ARM A1 exists.

## Q5. Public web-proxy sites (Ultraviolet / Scramjet instances)

### Takeaway
Public Ultraviolet or Scramjet instances run on someone else's servers. They are unreliable, change domains often, and are not maintained to production standards. Their own maintainers say Ultraviolet is unmaintained and Scramjet is not production ready. No source was found documenting TikTok compatibility. It is widely reported anecdotally to break because TikTok depends on heavy JavaScript, media streams and anti-bot checks.

### Cited Findings
- Ultraviolet's repository says it is "not really maintained anymore" and has been superseded by Scramjet. Scramjet's repository warns it is "not currently production ready". — [Scramjet (MercuryWorkshop)](https://github.com/MercuryWorkshop/scramjet); [Ultraviolet (titaniumnetwork-dev)](https://github.com/titaniumnetwork-dev/Ultraviolet). These quotes came from search summaries; the repos were not opened directly.
- TikTok detects and blocks some proxy traffic (vendor marketing source, low reliability). — [Proxyway](https://proxyway.com/best/proxies-for-tiktok)

### Inferences
- A rewriting proxy cannot match Cedar's real-Chromium approach on TikTok or Google sign-in. Cedar renders server-side, so it avoids the JavaScript rewriting problems entirely.
- Public instances are run by anonymous operators who can see all traffic, including any logins. That is a privacy and security risk.

### Gaps
- No primary source quantifies TikTok or Google breakage on Scramjet or Ultraviolet.
- No uptime data exists for public instances.
- This research deliberately does not list instance URLs or ways around school or admin filtering.
