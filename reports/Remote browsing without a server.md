# One HTML file shows Google, not TikTok

**Short answer: partly.** A single HTML file with no server can show and use **Google search** and can play **individual TikTok videos**, smoothly and for free. It cannot give you the full TikTok app (For You feed, search, login, comments) or let you browse any website freely. The "Google in a website without a server" you saw almost certainly used a little-known Google link (`google.com/webhp?igu=1`) that Google allows other pages to show inside a frame. That trick works because Google chose to allow it, not because the page is doing anything special. Every tool that makes *any* site work inside a page (web proxies, browsers in WebAssembly, "cloud browsers") quietly depends on someone's server, usually a stranger's. So the realistic choice is between a **limited but genuinely serverless "lite" page** and a **full browser that runs on a computer you already own or get for free**. My recommendation is to do both. Build the lite page for Google and TikTok videos. For full browsing, run Cedar on a home PC or laptop and connect to it through a free Cloudflare Quick Tunnel. That costs $0 and should feel like Render Standard or better, because Cedar's stream needs only about **2.5 Mbit/s of home upload**. On a school-managed Chromebook, everything below, including the lite page, is still subject to the school's filters and admin settings.

## Google opens in a frame only because Google allows it

A web page can show another site inside itself with an "iframe" (a window-in-a-page). Sites can refuse this by sending an `X-Frame-Options` header; `SAMEORIGIN` means "only my own pages may frame me" ([MDN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Frame-Options)). A header test run for this report on 8 December 2026 found that Google's normal homepage and search pages send `SAMEORIGIN`, so they show "refused to connect" in a frame. The variants with **`?igu=1` added send no such header, so they load in a frame**. This parameter is undocumented. A third-party write-up traces it to Google's old "A Google a Day" game and notes that sign-in and account settings still don't work inside the frame ([zenn.dev](https://zenn.dev/fus1ondev/articles/ec2697a052fae4)), and developers use it in practice ([Streamlit forum](https://discuss.streamlit.io/t/how-can-i-embed-google-results/32224)).

What you get is real, live Google search, drawn by the Chromebook's own Chrome. **It has zero lag, which is the opposite of Cedar on Render free.** The limits come from the same framing rule. When you click a search result, that destination site decides whether it may be framed, and many big sites refuse. Signing in is expected to fail, because Chrome blocks cookies in cross-site frames. Google could also switch `igu=1` off at any time without notice. Whether clicked results stay in the frame or jump to a new tab has to be checked by hand in Chrome; the automated test could not show that.

## TikTok's official player is the only serverless TikTok

TikTok's main site refuses to be framed by anyone except itself (it sends both `SAMEORIGIN` and a `frame-ancestors` rule naming only TikTok's own domains). The one frameable part is TikTok's **official Embed Player**: `tiktok.com/player/v1/{video id}` plays one video, and a playlist mode plays up to 20. Your page can control it with play, pause, seek, mute and next commands ([TikTok Embed Player docs](https://developers.tiktok.com/doc/embed-player)). TikTok also notes it "may apply per-domain usage limits." A single HTML file can even turn a pasted TikTok link into a player on its own, because TikTok's oEmbed lookup (`tiktok.com/oembed?url=…`) allows any page to read its answer. That was confirmed in the same 8 December header test.

This gives you **smooth, local TikTok video playback with no server**. The cost is that you have to already know which videos you want. There is no feed, search, login, likes or comments. If what you want is "scroll TikTok," no single HTML file can do it today.

## Every "full browser in a page" trick hides a server

The other approaches all run into the same wall: a web page is not allowed to read other websites' content. Browsers block a script from reading another site's response unless that site opts in ([MDN CORS guide](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS)), and Google does not opt in. So any tool that shows arbitrary sites has to send the traffic through a machine outside the browser.

| Approach | Needs a server? | Why it doesn't solve the problem |
|---|---|---|
| CORS proxy sites | Yes, someone else's | Returns raw HTML only. Google search now requires JavaScript, so the result is close to useless. |
| Ultraviolet / Scramjet web proxies | Yes (a Wisp or Bare relay server) | Ultraviolet is "fully unsupported" ([README](https://github.com/titaniumnetwork-dev/Ultraviolet)). Its example app is a Node.js server ([Ultraviolet-App](https://github.com/titaniumnetwork-dev/Ultraviolet-App)). Scramjet is "experimental" ([Scramjet](https://github.com/MercuryWorkshop/scramjet)) and connects through a Wisp relay ([Wisp](https://github.com/MercuryWorkshop/wisp-protocol)). Public instances are run by strangers who can see what you visit. |
| Linux + browser inside WebAssembly (v86, WebVM) | Yes, for any internet access | v86 with no proxy "does not provide any access to external networks" ([v86 networking](https://github.com/copy/v86/blob/master/docs/networking.md)). WebVM needs its BrowserPod service or a Tailscale exit node ([WebVM](https://github.com/leaningtech/webvm)). An emulated desktop browser on a Chromebook CPU would also be far slower than Cedar. |
| Chrome Direct Sockets | No, but it is unusable here | Only works in admin-installed "Isolated Web Apps", not in a normal HTML file ([Chrome docs](https://developer.chrome.com/docs/iwa/direct-sockets)). From Chrome 143 these apps must also be on Google's allowlist ([IWA allowlist](https://developer.chrome.com/docs/iwa/allowlist)). |
| Extension that strips framing headers | No | Not a single HTML file. On managed Chromebooks, admins control which extensions can be installed ([Google Admin Help](https://support.google.com/chrome/a/answer/6177431?hl=en)). Logins would still break. |

Ultraviolet and Scramjet deserve one more note. Moving the work from "the server runs Chromium" to "the server just passes bytes along" is much lighter than Cedar. But heavy JavaScript sites like TikTok are widely reported to break under rewriting proxies, and no source documents them working. Cedar avoids that entirely because it runs real Chromium. These proxies are also exactly what school filters are designed to block.

## Free hosting exists, but only Oracle is big enough

If "no server" can stretch to "a free server I don't pay for," the field is still thin. **Cloudflare Browser Run** hosts real Chrome on its free plan and includes an interactive Live View. Free use is capped at **10 minutes of browser time per day** ([Browser Run limits](https://developers.cloudflare.com/browser-run/limits/), [Live View](https://developers.cloudflare.com/browser-run/features/live-view/)), which is enough for a demo but not daily use. The paid add-on is $0.09 per hour after 10 included hours, on top of a $5/month base ([pricing](https://developers.cloudflare.com/browser-rendering/pricing/)). That could undercut Render's $25 for light use, but it isn't free.

Hosted browser APIs have free tiers aimed at automation. Their acceptable-use terms for personal browsing were not checked:

- **Browserless:** sessions are capped at 2 minutes ([Browserless pricing](https://www.browserless.io/pricing)).
- **Browserbase:** gives 1 browser-hour with 15-minute sessions ([Browserbase pricing](https://www.browserbase.com/pricing)).
- **Steel:** a one-time $30 credit, roughly 300 hours, with 15-minute sessions ([Steel pricing](https://steel.dev/pricing)).
- **Hyperbrowser:** about 50 hours with one session at a time ([Hyperbrowser pricing](https://www.hyperbrowser.ai/pricing)).

Consumer "cloud browsers" are even smaller. Browserling's free tier is 3-minute sessions, 10 a month ([Browserling](https://www.browserling.com/pricing)).

The one free host big enough to run Cedar itself is **Oracle Cloud Always Free**. It offers an ARM machine with **2 cores and 12 GB of RAM plus 10 TB/month of outbound data** ([Oracle docs](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)), which is more than Render Standard's 1 CPU and 2 GB. There are three catches:

- **Idle machines get taken back.** Oracle can reclaim a machine whose CPU, network and memory use all stay below 20% over a week, so occasional use is at risk.
- **Cedar hasn't been tested on ARM.** Cedar's Docker image is x86, so it would need an ARM rebuild and testing.
- **You run the machine yourself.** That is a gray area against "no server."

The other options fail on size, egress, time limits or rules:

- **Google Cloud's free machine** has only 1 GB of RAM and 1 GB/month of egress ([Google Cloud](https://docs.cloud.google.com/free/docs/free-cloud-features)). At Cedar's measured ~300 KB/s, that egress runs out in about **55 minutes**.
- **AWS:** the free plan ends after 6 months ([AWS](https://aws.amazon.com/free/)).
- **Hugging Face:** Docker Spaces now require a paid PRO plan ([HF docs](https://huggingface.co/docs/hub/spaces-overview)).
- **GitHub Codespaces:** its terms forbid uses "unrelated to the development or testing of the software project" ([GitHub terms](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features)).

## Your own computer at home beats a $25 server

The strongest free option is to use hardware you already have. Cedar's measured stream is about **300 KB/s (~2.5 Mbit/s) at ~10 fps**, and most home internet connections can upload that. Run Cedar's Docker image on a home Windows, Mac or Linux PC or laptop (it is x86, so a normal PC fits). Then expose it with a **Cloudflare Quick Tunnel**, which needs no account and no domain and costs nothing ([Cloudflare Quick Tunnels](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/)).

Cloudflare supports WebSockets on all plans. It also restarts servers and closes idle connections, and recommends ping/pong keepalives ([Cloudflare WebSockets](https://developers.cloudflare.com/network/websockets/)). **Cedar already sends keepalive pings and reconnects automatically**, so it is ready for that. The trade-offs are:

- **The address changes.** The tunnel gets a new random URL each time it starts, so Cedar's page needs a box to paste the address into.
- **No uptime guarantee.** Cloudflare does not promise that Quick Tunnels stay up.
- **The PC must stay on** while you browse.

A home PC has at least as much power as Render Standard, so the frame rate should land at or above the 10–15 fps you saw there.

Other free tunnels are worse fits for different reasons:

- **ngrok:** the free plan caps traffic at 1 GB/month ([ngrok limits](https://ngrok.com/docs/pricing-limits/free-plan-limits/)), which Cedar would use up in under an hour.
- **Pinggy:** free tunnels end after 60 minutes ([Pinggy](https://pinggy.io/)).
- **Tailscale Funnel:** free, but in beta, with bandwidth limits that aren't published ([Tailscale](https://tailscale.com/kb/1223/funnel)).

On data use, TikTok uses about 1.1–1.6 GB an hour (about half on Data saver). With Cedar, the home PC downloads that video, while the Chromebook receives only Cedar's stream of roughly **1.1 GB an hour**. That is about the same as watching TikTok directly.

**Chrome Remote Desktop** is the zero-code alternative. It is free, runs in the Chromebook's browser and controls a home Windows, Mac or Linux computer ([Google Help](https://support.google.com/chrome/answer/1649523)). It shows the whole desktop rather than one browser, and an older review says it has no audio ([Liliputing](https://liliputing.com/chrome-remote-desktop-lets-you-remote-control-any-pc-with-a-chrome-web-browser/)), which matters for TikTok. On **ChromeOS Education it is off by default**, and admins can block it ([Chrome Enterprise Help](https://support.google.com/chrome/a/answer/2799701?hl=en)). A future Cedar upgrade could borrow its approach and send video (WebRTC, as the open-source [neko](https://github.com/m1k1o/neko) does) instead of JPEG frames. That would likely cut bandwidth and smooth playback, but it adds router or relay setup ([neko WebRTC docs](https://neko.m1k1o.net/docs/v3/configuration/webrtc)).

All of these, including the lite page, still go through the school's network and device policies. The lite page's frames load Google and TikTok directly from the Chromebook, so the school's filter treats them exactly like normal browsing. Remote desktop, tunnels and the Linux or Android app routes on managed Chromebooks are all admin-controlled ([Google Admin Help](https://support.google.com/chrome/a/answer/1375678?hl=en)). This report does not cover ways around those controls.

## Conclusion

The key point is that "no server" and "any website" can't both be true for a web page. Browsers deliberately stop pages from reading or driving other sites. So a serverless page can only show what sites *agree* to be shown in: Google's `igu=1` search and TikTok's video player. Anything more needs a machine somewhere, and the real question is whose machine. A stranger's proxy is free but untrustworthy and fragile. Render costs $25 a month. Your own PC is free and already more powerful than Render Standard.

The practical plan has two parts:

1. **Make the free lite page.** One HTML file with a Google `igu=1` frame and a TikTok link-to-player box. It costs nothing and feels instant, but has no feed.
2. **Make the full version free.** Point Cedar at a home PC through a Cloudflare Quick Tunnel, and use the Chromebook only as the screen.

If no home PC is available, Oracle's free ARM machine is the fallback, after Cedar's image is rebuilt and tested for ARM.
