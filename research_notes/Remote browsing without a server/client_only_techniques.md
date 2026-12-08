# Client-only techniques for showing third-party sites (Google, TikTok) from a single HTML file on a Chromebook, with no server

Research date: 2026-12-08. "Live header check" means I ran `curl` with a ChromeOS Chrome User-Agent on 2026-12-08 and read the response headers myself. Those results are primary evidence, but they only reflect that day.

## Iframes: which sites allow framing, the google.com igu=1 trick, and TikTok embeds

### Takeaway
An iframe only works where the site allows framing. On 2026-12-08, google.com's homepage and search sent `X-Frame-Options: SAMEORIGIN`, while the undocumented `?igu=1` variants did not, so a framed Google search box is still possible. TikTok's main site blocks framing, and the only frameable part is the official single-video/playlist embed player, which is a video player, not the TikTok app or feed. An iframe is drawn by the user's own Chrome, so it needs no server and does not lag. The cost is that you can't control or capture what's inside it.

### Cited Findings
- `X-Frame-Options: SAMEORIGIN` means "The document can only be embedded if all ancestor frames have the same origin as the page itself." `DENY` blocks all framing, and CSP `frame-ancestors` is the more comprehensive replacement (MDN, last modified 2026-10-28). — [MDN X-Frame-Options](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Frame-Options)
- Live header check, 2026-12-08:
  - `https://www.google.com/` sends `x-frame-options: SAMEORIGIN`.
  - `https://www.google.com/search?q=test` sends `x-frame-options: SAMEORIGIN`.
  - `https://www.google.com/webhp?igu=1` and `https://www.google.com/search?q=test&igu=1` send no X-Frame-Options and no `frame-ancestors` (only a script-src CSP).
  - So the igu=1 trick is still live at the header level. — live header check (curl, 2026-12-08)
- Google has no official documentation for `igu=1`. A third-party write-up says Google search sets X-Frame-Options SAMEORIGIN, that `igu=1` removes it, and that the parameter reportedly comes from the "A Google a Day" game. It also says login/account security still applies inside the frame, so settings can't be opened there. — [zenn.dev article (fus1ondev)](https://zenn.dev/fus1ondev/articles/ec2697a052fae4)
- A Streamlit forum user embedded `google.com/search?...&igu=1` in an iframe, which shows people use this in practice. — [Streamlit discuss thread](https://discuss.streamlit.io/t/how-can-i-embed-google-results/32224)
- When curl (no JavaScript) requested `google.com/search?q=test&igu=1`, it got a `<noscript>` meta-refresh to an `enablejs?...` page instead of results. Google search now needs JavaScript, so it only works in a real browser iframe, not via fetch-and-parse. — live check (curl, 2026-12-08)
- TikTok:
  - `https://www.tiktok.com/` sends `x-frame-options: SAMEORIGIN` and CSP `frame-ancestors tea-va.bytedance.net www.tiktok.com`, so it cannot be framed by other sites.
  - `https://www.tiktok.com/player/v1/<id>` and `/embed/v2/<id>` send no X-Frame-Options or frame-ancestors, so they are frameable. — live header check (curl, 2026-12-08)
- TikTok's official Embed Player (doc last updated 2026-12-07):
  - **URL formats:** `www.tiktok.com/player/v1/{post_id}` embeds one post in an iframe. Playlists use `?listType=playlist&list={id}`, and custom playlists are limited to 20 posts.
  - **Options:** query parameters for controls, autoplay, loop, mute and so on.
  - **Control from the host page:** two-way `postMessage` with play, pause, seekTo, mute and navigateTo.
  - **Limits:** TikTok "may apply per-domain usage limits."
  - Source: [TikTok Embed Player docs](https://developers.tiktok.com/doc/embed-player)
- TikTok oEmbed (`https://www.tiktok.com/oembed?url=<video url>`):
  - Returns JSON whose `html` field is an iframe pointing at `https://www.tiktok.com/player/v1/<id>?embed_from=oembed...`.
  - The response carries `access-control-allow-origin: *`, so a static HTML page can call it with `fetch()` directly.
  - Source: live check (curl, 2026-12-08)
- YouTube's `/embed/` pages are a comparison point. They send no X-Frame-Options (only script CSPs), meaning they are built to be framed. — live header check (curl, 2026-12-08)

### Inferences
- **Google in an iframe (igu=1):** you can show Google and run searches inside the frame. How far clicking a result goes depends on each destination site's own framing headers.
  - Many result sites (for example, other Google properties and most big sites) send SAMEORIGIN/DENY or frame-ancestors, so clicking them inside the frame gives a "refused to connect" error.
  - Sites without those headers load fine.
  - Signing in or account pages are expected to fail inside the frame, per the zenn article and because cross-site iframes block third-party cookies.
  - This is likely what "opened Google in a website without a server" meant.
- **TikTok:** without a server, the only legitimate TikTok experience is the embed player for videos or playlists whose IDs you already know. There is no feed, search, login, comments or For You page.
- **Iframe vs Cedar:** iframe content is rendered locally, so it is lag-free, unlike Cedar's streamed Chromium. But the parent page cannot read or drive a cross-origin iframe (same-origin policy), and the user's Chrome makes the requests directly. That means school network filters see and apply to them the same as normal browsing.

### Gaps
- I could not test what happens visually inside a Chrome iframe when clicking an igu=1 result (whether links open with `target=_top`/new tab or stay in the frame). The curl test got only the JS-required stub page, so this needs a manual test in Chrome.
- Google could withdraw `igu=1` at any time, since it is undocumented.

## CORS: why fetch() of third-party pages fails, and public CORS proxies

### Takeaway
A static page cannot read google.com's or tiktok.com's HTML with `fetch()`, because those servers do not send `Access-Control-Allow-Origin`. A "CORS proxy" gets around this by fetching on its server, so it is someone else's server and does not count as "no server." Even with a proxy, the fetched HTML would not work properly, because scripts, cookies and relative URLs break.

### Cited Findings
- "browsers restrict cross-origin HTTP requests initiated from scripts... `fetch()` and `XMLHttpRequest` follow the same-origin policy... unless the response from other origins includes the right CORS headers." Also: "the server still must opt-in using `Access-Control-Allow-Origin` to share the response with the script." (MDN, last modified 2026-10-28) — [MDN CORS guide](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS)
- Live check with `Origin: null`, the origin a `file://` page sends, on 2026-12-08:
  - `https://www.google.com/` returned no `access-control-allow-origin` header, so the browser would block the read.
  - TikTok's oEmbed endpoint returned `access-control-allow-origin: *`, so it is readable.
  - Source: live check (curl, 2026-12-08)
- v86's own docs say that for its fetch-based networking, "a CORS proxy server must be used to provide access to HTTP servers on the open Internet," and that browsers "block access to external web resources not authorized to `fetch()`." — [v86 docs/networking.md](https://github.com/copy/v86/blob/master/docs/networking.md)

### Inferences
- Public free CORS proxies such as corsproxy.io exist. They are third-party servers that see all the traffic, can rate-limit or shut down, and are commonly blocked by school filters.
- They give you raw HTML, not a working page. Google search also requires JavaScript (see the enablejs finding above), so proxied raw HTML is close to useless.

### Gaps
- corsproxy.io returned HTTP 403 to my fetch, so I could not verify its current free-tier terms or limits.

## Service-worker proxies (Ultraviolet, Scramjet): do they need a backend?

### Takeaway
Yes. Ultraviolet and Scramjet run their rewriting in the browser (service worker plus a WASM rewriter), but the actual network requests go through a server-side transport, either a Wisp server (WebSocket-to-TCP) or a Bare server. With no server they cannot reach any site. They also move the work from "server runs Chromium" to "server relays bytes," which is much lighter than Cedar and might be less laggy, but it is still a server.

### Cited Findings
- **Ultraviolet:**
  - The README says the project is "fully unsupported" and superseded by Scramjet.
  - "Starting from v3, Ultraviolet uses bare-mux, a library that allows you to switch out your Bare client."
  - The repo "can be built, but it can't be deployed to any services." — [Ultraviolet README](https://github.com/titaniumnetwork-dev/Ultraviolet)
- **Ultraviolet-App:**
  - It is a Node.js app (Dockerfile, docker-compose).
  - "The example uses EpoxyTransport to fetch proxied data encrypted." Alternatives are CurlTransport and "Bare-Client, the legacy (unencrypted!) transport."
  - Its deployment guides are for Replit, Railway, Koyeb or a server. — [Ultraviolet-App README](https://github.com/titaniumnetwork-dev/Ultraviolet-App)
- **Scramjet:**
  - Described as "an experimental interception-based web proxy" using "interception, rewriting, and sandboxing techniques."
  - It has a WASM rewriter (`./cv build wasm` builds the rewriter).
  - The README does not describe transport requirements. — [Scramjet README](https://github.com/MercuryWorkshop/scramjet), [Scramjet wiki](https://github.com/MercuryWorkshop/scramjet/wiki)
- **Wisp:**
  - Wisp is a "low-overhead, easy to implement protocol for proxying multiple TCP/UDP sockets over a single websocket."
  - The repo lists server implementations, and libcurl.js is a client "for proxying HTTPS requests from the browser with full TLS encryption."
  - Source: [wisp-protocol README](https://github.com/MercuryWorkshop/wisp-protocol)
- **Scramjet setup:** third-party docs say the setup needs bare-mux plus a transport (Epoxy or libcurl, which connect to a Wisp server URL) or a Bare server. Example deployments (Scramjet-App, a Hugging Face `server.js`) run a Node server hosting Wisp and/or Bare endpoints. — [Scramjet transport integration (mintlify, third-party)](https://www.mintlify.com/mercuryworkshop/scramjet/advanced/transport-integration); [Scramjet-App](https://github.com/MercuryWorkshop/Scramjet-App)
  - Caveat: that mintlify page says Epoxy uses WebTransport, and its sample code is internally inconsistent. As I understand it, Epoxy connects over Wisp, which runs on WebSockets. Treat the mintlify details as low-confidence.

### Inferences
- A Scramjet page can be a static file that points at someone's public Wisp server, but that Wisp server is a server.
- Using public Wisp servers run by unknown parties means they can see your traffic (TLS through Epoxy/libcurl protects page contents end-to-end, but not which hosts you connect to).
- TikTok and Google are heavy JS apps. Rewriting proxies often break on them, for example on login, video DRM/streams and bot checks. This is anecdotal, and I did not find authoritative test results.
- These proxies are also the main kind of tool school web filters are built to detect and block.

### Gaps
- I found no first-party Scramjet doc page, in the material I fetched, that explicitly says "a Wisp/Bare server is required." That conclusion rests on the Wisp README, the Ultraviolet-App README, and third-party setup docs.
- I found no reliable 2026 compatibility data for Scramjet with TikTok or Google.

## Browser engines / emulators in WebAssembly (v86, WebVM, WebContainers): can they browse the real internet?

### Takeaway
None of them can reach the real internet from a purely static page. Every internet-capable mode uses a relay outside the browser:
- **v86:** a WebSocket proxy, a Wisp server, or a CORS proxy.
- **WebVM:** Leaning Technologies' BrowserPod service, or Tailscale plus an exit node you run.
- **WebContainers:** subject to the browser's normal CORS/fetch rules.

On a Chromebook, running a full Linux plus a GUI browser inside an x86 emulator in WASM would be far slower than Cedar.

### Cited Findings
- **v86:**
  - Its CPU translates "Machine code... to WebAssembly modules at runtime in order to achieve decent performance."
  - Its FPU is "precise (but slow)."
  - It emulates an NE2000 and virtio-net card. — [v86 README](https://github.com/copy/v86)
- **v86 network backends:**
  - `inbrowser`: "works standalone without a proxy server, but it also does not provide any access to external networks."
  - `wsproxy`: "A backend based on a proxy server that provides raw ethernet services to guests."
  - `wisp`: needs a WISP-compatible proxy such as wisp-js or epoxy-tls, and "does not support UDP, only TCP."
  - `fetch`: turns guest HTTP into browser `fetch()` and needs "a CORS proxy server... to provide access to HTTP servers on the open Internet."
  - Source: [v86 docs/networking.md](https://github.com/copy/v86/blob/master/docs/networking.md)
- **WebVM (Leaning Technologies):**
  - "Browsers do not support TCP/UDP sockets (yet!)." WebVM offers two network backends:
    - BrowserPod, after signing in with GitHub. The Free tier covers "package managers and GitHub," and Pro adds full Internet access.
    - Tailscale: it joins your tailnet, and public internet access requires an Exit Node on another device in that network.
  - ICMP is not available.
  - It offers an "Alpine / Xorg / i3 graphical environment." — [WebVM README](https://github.com/leaningtech/webvm)
- **WebContainers:** the StackBlitz browser-support page (last updated October 2026) covers cross-origin isolation requirements and third-party-cookie and Brave blocking. It does not describe any raw outbound networking, and I found no claim that it can fetch arbitrary sites. — [WebContainers browser support](https://webcontainers.io/guides/browser-support)

### Inferences
- **Is the relay a server?** Yes. BrowserPod, a Tailscale exit node, a wsproxy and a Wisp server are all machines outside the browser carrying the traffic. WebVM via Tailscale could use the user's own home PC as the exit node, but that is still a server.
- **Performance:** a GUI Chromium/Firefox inside v86 or WebVM (x86 emulated/JIT'd to WASM) on a typical school Chromebook CPU would likely be unusable for TikTok's video-heavy site. This is an inference from the projects' own "decent"/"slow" wording, not a benchmark.
- **WebContainers** runs Node.js, not a browser engine. Its network requests are subject to the browser's CORS rules, so it cannot load Google or TikTok pages.

### Gaps
- I found no published 2026 benchmark of a GUI browser inside WebVM or v86 on a Chromebook.
- I did not verify the current WebContainers networking API docs on outbound requests.

## Direct Sockets / Isolated Web Apps: any API giving raw network access to a web page?

### Takeaway
Chrome's Direct Sockets API gives raw TCP/UDP "without a relay server," but only to Isolated Web Apps (IWAs), not to ordinary web pages or `file://` HTML. On ChromeOS, IWAs are installed by admin policy (or in Developer Mode), and from Chrome 143 only allowlisted IWAs can be policy-installed. A standalone HTML file cannot use it.

### Cited Findings
- The Direct Sockets API lets apps "establish direct TCP and UDP connections without a relay server," and "it is restricted to Isolated Web Apps (IWAs)."
- It requires the `direct-sockets` and `cross-origin-isolated` permissions-policy keys in the IWA manifest. Without them, the API rejects with `NotAllowedError`.
- Since Chrome 138, DevTools can debug Direct Sockets traffic. — [Chrome for Developers: Direct Sockets](https://developer.chrome.com/docs/iwa/direct-sockets)
- IWAs are supported only on ChromeOS: Users & browsers from ChromeOS 128, Kiosk from 134, Managed guest sessions from 140. They are installed through the `IsolatedWebAppInstallForceList` admin policy. — [Google Admin Help: Automatically install web apps and IWAs](https://support.google.com/chrome/a/answer/9367354?hl=en)
- "From Chrome 143 on ChromeOS only applications present on this allowlist will be installable or updatable through the Admin Panel." Non-allowlisted apps can be "installed and tested in Developer Mode." — [Chrome for Developers: IWA allowlist](https://developer.chrome.com/docs/iwa/allowlist)

### Inferences
- **For a student on a managed Chromebook:** an IWA would have to be force-installed by the school admin and be on Google's allowlist, and Developer Mode is normally blocked on managed devices. In practice it is not available.
- **Even with an IWA:** Direct Sockets gives raw sockets, not a browser engine. You would still need a WASM browser engine or TLS/HTTP stack to render Google/TikTok, which brings back the performance problem from the WASM section.

### Gaps
- I did not find an official per-version history of Direct Sockets' general availability.

## Chrome extensions: can one strip X-Frame-Options/CSP so a site loads in an iframe? Are they blocked on managed Chromebooks?

### Takeaway
Technically yes. A Manifest V3 extension using `declarativeNetRequest` `modifyHeaders` can remove response headers such as X-Frame-Options and CSP for hosts it has permission for, and Web Store extensions like "IFrame New Tab" exist. Two problems remain: an extension is not "a single HTML file," and school-managed Chromebooks commonly restrict which extensions can be installed and whether developer-mode (unpacked) loading is allowed.

### Cited Findings
- `declarativeNetRequest` `modifyHeaders` rules can "Modify request or response headers."
  - The `declarativeNetRequestWithHostAccess` variant requires host permissions.
  - "If a rule removes a header, then lower priority rules cannot further modify the header."
  - The docs do not name X-Frame-Options or CSP specifically. — [Chrome Extensions: declarativeNetRequest](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest)
- A Chrome Web Store extension, "IFrame New Tab," exists for framing sites, and its listing notes that sites like google.com "would rather you visit their sites directly." — [Chrome Web Store: IFrame New Tab](https://chromewebstore.google.com/detail/odhjpfjdlmcoajgnphnpnkapienploji)
- Google Admin can allow or block apps and extensions for managed users. `ExtensionInstallBlocklist` (formerly `ExtensionInstallBlacklist`) and the `ExtensionSettings` policy control what can be installed. — [Google Admin Help: Allow or block apps and extensions](https://support.google.com/chrome/a/answer/6177431?hl=en); [Configure ExtensionSettings policy](https://support.google.com/chrome/a/answer/9867568?hl=en)
- `ExtensionDeveloperModeSettings` lets admins disallow Developer Mode on the extensions page, which blocks loading unpacked extensions. If it is set, `DeveloperToolsAvailability` no longer controls this. This is documented by Samsung Internet and Microsoft Edge for their Chromium builds; I did not find Google's ChromeOS page. — [Samsung Internet policy doc](https://developer.samsung.com/browser/policy/extension-developer-mode-settings.html); [Microsoft Edge policy doc](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-browser-policies/extensiondevelopermodesettings)

### Inferences
- **Effect of stripping headers:** framed sites render, but they still run as cross-origin frames. Third-party cookie blocking would break logins (Google, TikTok), and sites may use JavaScript frame-busting checks.
- **On a school Chromebook:** installing such an extension depends entirely on admin policy, which is commonly allowlist-only. Users should not try to get around those policies.

### Gaps
- I did not confirm the exact current name, default, or ChromeOS support of `ExtensionDeveloperModeSettings` in Google's own Chrome Enterprise policy list.
- I found no statistics on how many school Chromebook fleets use allowlist-only extension policies.

## Chromebook-local options: Linux (Crostini) running local Chromium, Android apps on managed devices

### Takeaway
On an unmanaged Chromebook, the Linux development environment can run a full desktop Chromium/Firefox locally. That needs no server and has no streaming lag, but it is not "an HTML file." On managed (school) Chromebooks, Linux is off by default and needs the admin to enable it. Android apps (including the TikTok app) are likewise controlled by the admin's Play Store settings.

### Cited Findings
- "Crostini is disabled by default on managed Chrome OS devices and you'll need access to an IT admin or the Admin Console to enable it." The setting lives in Admin console device settings and applies per organizational unit. This is an older third-party article whose menu paths may be outdated. — [Chrome Unboxed: Enabling Linux for managed Chromebooks](https://chromeunboxed.com/enabling-linux-for-your-managed-chromebooks/)
- ChromeOS device settings live at Devices > Chrome > Settings > Device settings and can be scoped per organizational unit. With forced re-enrollment on, developer mode is disabled for the device. — [Google Admin Help: Set ChromeOS device policies](https://support.google.com/chrome/a/answer/1375678?hl=en)

### Inferences
- Running a local Chromium in Crostini is the only way here to get a real browser engine with real network access without any server. It is outside the single-HTML-file model, and it is admin-gated on school devices.
- The Android TikTok app, if the admin allows it in managed Play, would be the native way to use TikTok. Either way, what is permitted is the school's decision.

### Gaps
- I did not retrieve Google's current official Admin Help page for the Linux development environment policy, or its default for managed devices.
- I did not retrieve Google's current page on managed Google Play / Android app defaults for education devices.
