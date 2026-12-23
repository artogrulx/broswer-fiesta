# On-device and browser-API ways to use third-party sites (TikTok, Google) on a Chromebook without a server (as of 2026-12-23)

Already covered elsewhere, so only mentioned here: the Google `igu=1` iframe, the TikTok embed player, CORS proxies, Ultraviolet/Scramjet, v86/WebVM/WebContainers (which need relays), Direct Sockets in Isolated Web Apps, header-stripping extensions, Crostini Linux, Android apps (admin-controlled), and Chrome Remote Desktop.

## Browser window and capture APIs from a local HTML file (popups, Document PiP, Fenced Frames, Portals, tab capture plus Captured Surface Control, Element/Region Capture)

### Takeaway
The only no-server way an HTML page can *show* a real TikTok/Google page on its own canvas is **tab capture** (`getDisplayMedia`). The user picks the tab in a permission prompt every time. The page can then draw the video to a canvas. The only input it can send back is **wheel scrolling and zoom**, through Captured Surface Control (Chrome 136+, desktop). Clicks and typing can't be sent. Document PiP, Fenced Frames and Portals can't host an arbitrary cross-origin site. A `window.open` popup can be opened and navigated, but the page can't read or script it.

### Cited Findings
- **getDisplayMedia** prompts the user to pick a screen, window or tab and returns a `MediaStream`. It must be called from a user gesture (transient activation), otherwise it throws `InvalidStateError`. There is no persistent permission ("the user must be prompted every time"). Options can't limit the user's choice. It needs a secure context and can be blocked by Permissions Policy (`NotAllowedError`). Options include `preferCurrentTab`, `selfBrowserSurface`, `surfaceSwitching`, `monitorTypeSurfaces`, and `controller` (a `CaptureController`). — [MDN getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia)
- **Captured Surface Control API** lets an app "scroll a captured tab, as well as read and write the zoom level of a captured tab". `forwardWheel(element)` forwards wheel events from an element in the capturing page (e.g. the `<video>` preview) to the captured tab, and `forwardWheel(null)` stops it. Zoom works through `increaseZoomLevel()`, `decreaseZoomLevel()` and `resetZoomLevel()`, plus `zoomLevel`, `getSupportedZoomLevels()` and `onzoomlevelchange`. There is no `setZoomLevel`. It needs the `"captured-surface-control"` permission, prompted on first use with a user gesture. It's available from **Chrome 136, desktop only**. The docs describe only wheel forwarding; nothing about clicks or keys. — [developer.chrome.com: Captured Surface Control](https://developer.chrome.com/docs/web-platform/captured-surface-control)
- **Element Capture** (Chrome 132+, desktop) restricts a capture track to one DOM element using `restrictTo()`. It works **only for self-capture** (the user chose the app's own tab). It fails if the element was created in a different tab than the one captured. **Region Capture** (`cropTo`) crops a self-capture to a rectangle but doesn't remove content that overlaps it. Chrome draws a blue border around captured tabs. — [developer.chrome.com: Element Capture](https://developer.chrome.com/docs/web-platform/element-capture)
- **Document Picture-in-Picture** (Chrome 116+, desktop) opens a window "similar to a blank same-origin window opened using `window.open()`". The docs say "The Picture-in-Picture window cannot be navigated." It always floats on top, never outlives the opener, needs a user gesture, and the site can't set its position. So it can't host TikTok/Google as a top-level page. It can only hold the opener's own DOM, including any iframes that page could already embed. — [developer.chrome.com: Document PiP](https://developer.chrome.com/docs/web-platform/document-picture-in-picture)
- **window.open popups:** across origins, a page can only use `blur`, `close`, `focus` and `postMessage` on the popup, read attributes like `closed`, `frames`, `length` and `opener`, and write `location` (`href` write-only, `replace()`). It can't read the popup's DOM or pixels, or inject input. — [MDN Same-origin policy](https://developer.mozilla.org/en-US/docs/Web/Security/Same-origin_policy)
- **Fenced Frames:** the embedder can't set or read a `<fencedframe>`'s URL freely. Content comes only from Protected Audience (`runAdAuction` with `resolveToConfig`) or Shared Storage `selectURL()`, and these need Privacy Sandbox enrollment. The framed document must send `Supports-Loading-Mode: fenced-frame`. MDN marks the API **Deprecated / To be removed**, saying Chrome withdrew it after deciding to keep third-party cookies, and Mozilla's standards position is negative. — [MDN Fenced Frame API](https://developer.mozilla.org/en-US/docs/Web/API/Fenced_frame_API)
- **Portals (`<portal>`):** the origin trial ran only in Chrome 85–86. The feature is listed as removed, with fencedframe, prefetch, Speculation Rules and View Transitions suggested in its place. — [Chromium origin trial page](https://chromium.org/blink/origin-trials/portals); [web-features explorer: portal](https://web-platform-dx.github.io/web-features-explorer/features/portal)
- **Enterprise control:** Chrome has admin policies that govern screen, window and tab capture by origin (`ScreenCaptureAllowed`, `TabCaptureAllowedByOrigins`, `SameOriginTabCaptureAllowedByOrigins`, etc.). On managed school Chromebooks these may block or limit capture. — [Chrome Enterprise policy list](https://chromeenterprise.google/policies/) (the fetched page didn't render the policy text. The policy names come from my prior knowledge and should be verified on that list.)

### Inferences
- A "tab mirror" design is technically possible with no server. The user opens TikTok in a normal tab, and Cedar's HTML calls `getDisplayMedia({video:{displaySurface:"browser"}})` from a click and draws the `<video>` to a canvas. With `CaptureController` plus `forwardWheel`, scrolling over the canvas scrolls the TikTok tab, and zoom buttons work. Clicks, taps and typing must still happen in the real TikTok tab. Chrome split view could put both side by side, but then the canvas just duplicates what's already visible. So it's a viewer/scroller, not a remote browser. It also adds nothing over using the tab directly, apart from layout. Its value is mostly a demo.
- Whether `getDisplayMedia` works from a `file://` page varies by browser. Chrome generally treats `file:` as a potentially trustworthy (secure) context, but I didn't verify this in a source this session. Serving the HTML from any https origin (e.g. GitHub Pages, which is static hosting, not a relay) avoids the question.
- Web Share Target and installable PWAs only change how *your own* origin's app is launched or receives shared data. A PWA's window shows its own scope, and out-of-scope navigations show in an in-app browser UI. Neither gives access to a third-party site's DOM or pixels. (From general platform knowledge; no source fetched this session, so see Gaps.)

### Gaps
- I didn't fetch a source confirming that `file://` counts as a secure context for `getDisplayMedia` on ChromeOS.
- No ChromeStatus entry fetched with the exact Captured Surface Control ship date (the developer.chrome.com page gives only "Chrome 136"). Chrome 136 stable was around late April/May 2025 (unverified here).
- I didn't verify whether Captured Surface Control has gained click/keyboard forwarding by Dec 2026. The current docs describe wheel and zoom only.
- Web Share Target / PWA scope behaviour isn't cited from a fetched source.

## ChromeOS and Chrome UI features that show sites side by side (facts only)

### Takeaway
Chrome now has a built-in **Split View** for two tabs (launched in Chrome 145, Feb 2026). It's just a normal browser UI, not something an HTML page can embed or control. Steam/Borealis on Chromebooks was set to end on Jan 1, 2026.

### Cited Findings
- Chrome Split View: right-click a tab and choose "Add tab to new split view", or drag a tab to the window edge. — [Google Chrome Help: Use split view](https://support.google.com/chrome/answer/16971124?hl=en)
- Split View was experimental behind `chrome://flags/#side-by-side` in 2025 and launched natively in **Chrome 145 (Feb 2026)**. An extensions Split View API is listed from Chrome 155. — [gHacks, 2026-03-01](https://www.ghacks.net/2026/03/01/google-chromes-new-split-view-lets-users-view-two-tabs-side-by-side/); [Chrome for Developers blog: Tabs Split View API](https://developer.chrome.com/blog/split-view-api-extensions)
- **Steam for Chromebook (Borealis) beta** was announced to end **January 1, 2026**, after which Steam and its games could no longer be installed or launched. — [Tom's Hardware](https://www.tomshardware.com/software/chromeos/google-to-kill-steam-for-chromebook-beta-in-2026-installed-games-will-no-longer-be-available-to-play); [PC Gamer](https://www.pcgamer.com/hardware/steam-for-chromebooks-is-getting-axed-in-2026-instead-of-exiting-its-4-year-beta); [Chrome Unboxed](https://chromeunboxed.com/google-officially-ends-support-for-steam-on-chromebooks/)

### Inferences
- Split View, ChromeOS window snapping and the side panel are user-facing UI. None of them expose another tab's content to a web page. With Split View, the user can view TikTok next to Cedar with no server, but Cedar can't control it.
- Borealis isn't a route in Dec 2026. ARCVM Android apps and Crostini are covered elsewhere (admin-controlled).

### Gaps
- I didn't get post-shutdown confirmation that Borealis was fully removed on Jan 1, 2026, only the announcements. I also didn't research ChromeOS Flex or the Lens/side-panel specifics in depth. They don't change the fundamental picture.

## Offline approaches (save page, MHTML, video download) and ToS

### Takeaway
"Save page as" (MHTML/complete) creates a static snapshot. Scripts, logins and video feeds won't work offline, so it's useless for TikTok's dynamic feed. Downloading TikTok videos with scrapers or automated tools violates TikTok's Terms.

### Cited Findings
- TikTok Terms (last updated **July 15, 2026**) prohibit using automated systems to "scrape, crawl, export or otherwise extract any data or content in any form, for any purpose, from the Platform" unless TikTok USDS Joint Venture approves it in writing. Commercial use of content is restricted "unless permitted by TikTok USDS Joint Venture or the user". Users' sharing settings govern whether others may "download" their content, which is TikTok's own in-app download/save feature. — [TikTok US Terms of Service](https://www.tiktok.com/legal/page/us/terms-of-service/en)
- A page script can't fetch TikTok/Google pages or media bytes cross-origin to save them, because cross-origin reads are disallowed without CORS. — [MDN Same-origin policy](https://developer.mozilla.org/en-US/docs/Web/Security/Same-origin_policy)

### Inferences
- The legitimate offline options are the user's own browser "Save page as" (static) and TikTok's in-app "Save video" where the creator allows it. Neither can be automated from a plain HTML page without a server or an extension.

### Gaps
- I didn't fetch the Google Terms of Service or Chrome's MHTML documentation this session.

## WebAssembly whole-browser engines

### Takeaway
I found no browser engine compiled to WASM that renders real modern sites. Servo isn't feasible to compile to WASM. Even if one existed, its network fetches would go through the host page's `fetch`/WebSocket and hit the same CORS walls, so it would need a proxy or relay.

### Cited Findings
- Simon Willison (Apr 13, 2026): compiling Servo itself to WebAssembly "is not feasible due to its heavy use of threads and dependencies like SpiderMonkey". Only the html5ever/markup5ever_rcdom parsing crates were built to WASM, and they parse HTML rather than render it. — [simonwillison.net, 2026-04-13](https://simonwillison.net/2026/Apr/13/servo-crate-exploration/)
- Servo is a native Rust engine. Since its April 2026 crate release it can be embedded in native apps, and heise reports it can render Gmail and Google Chat, natively. — [servo.org](https://servo.org); [heise](https://heise.de/-10380610)
- WASM code in a page has no network of its own beyond the page's web APIs, which are subject to SOP/CORS (cross-origin reads disallowed). — [MDN Same-origin policy](https://developer.mozilla.org/en-US/docs/Web/Security/Same-origin_policy)

### Inferences
- Any "browser in a browser" (WASM engine, or v86/WebVM running a Linux Firefox, covered elsewhere) is either a toy renderer or needs a networking relay. That's why such demos ship with proxies.

### Gaps
- No source found for a Ladybird or Chromium WASM build. I'm treating that as "none known", not as confirmed impossible.

## The hard rules: why a full in-page remote browser is impossible without a server

### Takeaway
A web page can't read another origin's responses (SOP/CORS), can't frame sites that forbid it (X-Frame-Options/`frame-ancestors`), can't script or read cross-origin windows, and has no raw TCP/UDP sockets. Direct Sockets exist only in Isolated Web Apps. So rendering TikTok/Google *inside* your page needs either the site's cooperation (an embed, or `igu=1`), the user's own tab plus capture (view and scroll only), or a server or proxy.

### Cited Findings
- **Same-Origin Policy:** origin = protocol + host + port. Cross-origin *writes* and *embedding* are typically allowed, but cross-origin *reads* are typically disallowed. Storage (localStorage, IndexedDB) is partitioned by origin. Modern browsers usually treat `file:///` pages as opaque origins, so even local files hit CORS errors. — [MDN Same-origin policy](https://developer.mozilla.org/en-US/docs/Web/Security/Same-origin_policy)
- **CORS:** the server must opt in to let other origins read its responses (MDN: "To allow cross-origin access, use CORS"). TikTok and Google don't opt in for arbitrary origins. — [MDN Same-origin policy](https://developer.mozilla.org/en-US/docs/Web/Security/Same-origin_policy); [MDN CORS guide](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS)
- **Framing:** MDN recommends `X-Frame-Options` to "prevent cross-origin framing". CSP `frame-ancestors` is the modern equivalent. — [MDN Same-origin policy](https://developer.mozilla.org/en-US/docs/Web/Security/Same-origin_policy); [MDN X-Frame-Options](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Frame-Options); [MDN CSP frame-ancestors](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors)
- **Cross-origin windows:** only `blur`, `close`, `focus`, `postMessage` and a few attributes are accessible, and `location` is write-only. — [MDN Same-origin policy](https://developer.mozilla.org/en-US/docs/Web/Security/Same-origin_policy)
- **Capture:** pixels of another tab are available only through `getDisplayMedia` with a per-use user prompt, and the only input path back is wheel and zoom. — [MDN getDisplayMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia); [Captured Surface Control](https://developer.chrome.com/docs/web-platform/captured-surface-control)
- **No raw sockets:** ordinary pages have only HTTP(S)/WebSocket/WebTransport/WebRTC. Raw TCP/UDP (Direct Sockets) is limited to Isolated Web Apps (covered elsewhere). — [developer.chrome.com Direct Sockets](https://developer.chrome.com/docs/iwa/direct-sockets) (not re-fetched this session)

### Inferences
- Cedar's server exists because it's the only component that can make arbitrary cross-origin requests and run a full engine. Every no-server alternative gives up interactivity (capture), coverage (embeds), or requires installing something (extension, IWA, Linux/Android apps), any of which school admin policy may block.

### Gaps
- The MDN CORS, X-Frame-Options, frame-ancestors and Direct Sockets pages are cited by their canonical URLs but weren't re-fetched in this session. Their content matches long-standing platform behaviour.
