# Free own-device options for remote browsing on a Chromebook (researched 2026-12-08)

## Chrome Remote Desktop (CRD): cost, Chromebook-to-PC use, performance, admin blocking

### Takeaway
CRD is free and runs entirely in the Chromebook's browser (remotedesktop.google.com/access). The host can be a Windows, Mac or Linux computer. It needs no server and no Cedar code. On managed (school/work) Chromebooks, admins can turn it off in the Admin console or block its API at the network level, and on ChromeOS Education it is off by default. Reviews say it does not stream audio, which matters for Cedar's use case.

### Cited Findings
- Hosts can be Mac, Windows or Linux; a Linux host needs the 64-bit Debian package. You connect from Chrome at remotedesktop.google.com/access, and the page refers to "the latest version of Chrome or Chrome OS" — [Google Chrome Help](https://support.google.com/chrome/answer/1649523)
- Network needs: outbound UDP, inbound UDP responses, TCP 443, and TCP/UDP 3478. Google notes that "a work or school network, or an administrator, may block remote access" — [Google Chrome Help](https://support.google.com/chrome/answer/1649523)
- Google's help page says nothing about price. A TechRadar review calls it "entirely free to use" with no subscriptions — [TechRadar review](https://www.techradar.com/reviews/chrome-remote-desktop-review)
- You can control a Windows PC from a Chromebook. A Chromebook cannot itself be a host. — [Liliputing](https://liliputing.com/chrome-remote-desktop-lets-you-remote-control-any-pc-with-a-chrome-web-browser/); [MakeUseOf](https://www.makeuseof.com/tag/chrome-remote-desktop-control-pc/)
- Liliputing reports that CRD does not stream audio between computers. This is an older secondary source and I have not checked whether it is still true in 2026. — [Liliputing](https://liliputing.com/chrome-remote-desktop-lets-you-remote-control-any-pc-with-a-chrome-web-browser/)
- Admin controls: admins can switch CRD on or off for users in the Google Admin console. **ChromeOS Education Upgrade customers must enable it, since it isn't available by default.** Blocking `remotedesktop-pa.googleapis.com` stops all CRD functionality, both incoming and outgoing. Blocking `remotedesktop.google.com` stops the web client from loading. `RemoteAccessHostFirewallTraversal` limits CRD to LAN or VPN. `RemoteAccessHostMatchUsername` applies to Chrome devices. — [Google Chrome Enterprise Help: Control use of Chrome Remote Desktop](https://support.google.com/chrome/a/answer/2799701?hl=en)
- CRD may not work with company-managed Google Workspace accounts; IT decides. — [Computerworld](https://www.computerworld.com/article/1713548/chrome-remote-desktop-access-remote-computer-easily.html)

### Inferences
- On a personal Chromebook with a personal Google account, CRD is the zero-code, zero-cost baseline. It streams the whole desktop rather than one browser, and audio support is doubtful.
- On a school-managed Chromebook it is likely unavailable unless the admin has turned it on. That is an admin decision, and these notes give no guidance on getting around it.
- CRD's WebRTC-style transport (UDP/3478) will probably feel smoother than Cedar's JPEG-over-WebSocket at the same bandwidth. I found no measured benchmark for this.

### Gaps
- I found no official Google pricing statement; "free" rests on reviews and long-standing practice.
- I found no 2026 performance benchmarks (fps, latency) and could not confirm current audio support.

## Free tunnels to expose a home computer running Cedar (WebSocket support and limits)

### Takeaway
Cloudflare Quick Tunnel is the simplest free option: no account and no domain. Its URL changes on every restart and it has no uptime guarantee. Cloudflare says WebSockets work on all plans, but the Quick Tunnel page itself does not mention them. ngrok's free plan supports WebSockets, but its 1 GB/month transfer cap rules it out for video-like streaming. Pinggy free tunnels end after 60 minutes. localhost.run's free tier rotates domains and uses a shared bandwidth pool. Tailscale Funnel is free on all plans but is in beta and has unpublished bandwidth limits.

### Cited Findings
- **Cloudflare Quick Tunnel (trycloudflare):**
  - Needs no Cloudflare account, domain or sign-in.
  - Limit of 200 in-flight requests; extra requests get a 429.
  - Server-Sent Events are not supported.
  - No uptime guarantee.
  - The hostname changes with each new tunnel, and the URL dies when the process stops.
  - Source: [Cloudflare docs: Quick Tunnels](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/)
- **Cloudflare WebSockets:**
  - "WebSockets are supported on all Cloudflare plans."
  - Cloudflare may restart servers, which ends WebSocket connections, and it closes idle connections. It recommends keepalives or ping/pong.
  - Source: [Cloudflare docs: WebSockets](https://developers.cloudflare.com/network/websockets/)
- **Cloudflare Tunnel (named tunnel):** It uses an outbound-only connection from `cloudflared`, so you can block all inbound traffic at the firewall. The fetched page did not state the price or whether a domain on Cloudflare is needed. — [Cloudflare Tunnel docs](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/)
- **ngrok free plan:**
  - 1 GB/month data transfer out.
  - 20k HTTP/S requests, rate limit 4k/min.
  - 3 online endpoints, 1 development domain.
  - 5,000 TCP connections/month.
  - Free endpoints have no timeout.
  - Source: [ngrok pricing](https://ngrok.com/pricing); [ngrok free plan limits](https://ngrok.com/docs/pricing-limits/free-plan-limits/)
- **ngrok interstitial page:**
  - It appears only on browser `GET` requests. **WebSocket connections never see it, even from a browser.**
  - It can be skipped with the `ngrok-skip-browser-warning` header or a non-browser User-Agent.
  - Clicking "Visit" sets a 7-day cookie.
  - Source: [ngrok free plan limits](https://ngrok.com/docs/pricing-limits/free-plan-limits/)
- **Tailscale Funnel:**
  - Available on all plans and currently in beta.
  - Listens only on ports 443, 8443 and 10000.
  - Works over TLS only, on `*.ts.net` names.
  - Needs MagicDNS and HTTPS certificates.
  - Bandwidth limits apply but are not configurable or published.
  - The page does not mention WebSockets.
  - Source: [Tailscale KB: Funnel](https://tailscale.com/kb/1223/funnel)
- **localhost.run:**
  - Uses SSH with no install: `ssh -R 80:localhost:8080 localhost.run`.
  - Free tier: "rotating domains", "all free tunnels share one bandwidth pool", "short-lived tunnels".
  - The page does not mention WebSockets.
  - Source: [localhost.run docs](https://localhost.run/docs/); [localhost.run forever-free](https://localhost.run/docs/forever-free/)
- **Pinggy free plan:** 60-minute tunnel timeout with a new random URL on each restart. Third-party guides describe it as having unlimited data transfer. — [pinggy.io homepage](https://pinggy.io/); [freetier.co](https://freetier.co/directory/products/pinggy); [Localtonet comparison (competitor)](https://localtonet.com/vs/pinggy)

### Inferences
- At an estimated 6–10 Mbps (see the bandwidth section), ngrok's 1 GB/month would run out in roughly 15–25 minutes of streaming. It is not practical for Cedar.
- Cloudflare Quick Tunnel fits Cedar's architecture best: it handles WebSockets, costs nothing and needs no account. The changing URL means pasting the new URL into the standalone HTML each session, or entering it in the page.
- Behind any Cloudflare tunnel, Cedar would need WebSocket ping/pong and auto-reconnect to survive Cloudflare restarts and idle timeouts.
- Tailscale Funnel is an alternative. Plain Tailscale, without Funnel, would need the Tailscale app on the Chromebook, which may not be allowed on managed devices.

### Gaps
- I could not confirm whether a named Cloudflare Tunnel on the free plan needs a domain added to Cloudflare. It is widely understood to, but this was not confirmed from a fetched page.
- WebSocket support was not stated explicitly for Quick Tunnels, Tailscale Funnel or localhost.run. Cloudflare's "all plans" statement probably covers Quick Tunnels, but that is not confirmed.
- I found no published bandwidth or throughput figures for Tailscale Funnel or localhost.run's free pool.
- Pinggy's official pricing page returned 404, so its limits come from the homepage and third parties.

## Peer-to-peer WebRTC from the Chromebook page to a home PC (signaling, STUN, TURN, OSS projects)

### Takeaway
WebRTC can carry video and audio directly from the home PC to the Chromebook page. It still needs a signaling channel, which can be a free public broker (the PeerJS Cloud server) or a manual copy-paste of the SDP offer and answer. STUN is free from Google (`stun:stun.l.google.com:19302`). TURN is needed when NAT blocks a direct path. The open-source projects neko (WebRTC, Docker) and Selkies (WebSocket by default, WebRTC opt-in) already stream a real browser or desktop to an HTML5 client.

### Cited Findings
- **PeerJS:**
  - Uses a PeerServer for session metadata and candidate signaling, and you can run your own PeerServer. — [PeerJS docs](https://peerjs.com/docs/)
  - By default it connects to the free PeerJS Cloud server; data then flows directly between browsers.
  - Default ICE config: `{ 'iceServers': [{ 'urls': 'stun:stun.l.google.com:19302' }] }`.
  - The docs say the cloud service provides a free TURN server for peers behind symmetric NAT.
  - Older docs list host `0.peerjs.com`. The cloud service has no uptime guarantee.
  - Sources: [peerjs.com](https://peerjs.com/); [PeerJS docs](https://www.peerjs.com/docs); [PeerJS FAQ](https://peerjs.com/client/faq)
  - Note: these details came from search-result summaries rather than a full page fetch; check the free TURN claim before relying on it.
- **neko (m1k1o/neko):**
  - "A self hosted virtual browser that runs in docker and uses WebRTC."
  - Supports audio and multiple participants.
  - Images: Firefox, Chromium, Chrome, Edge, Brave, Vivaldi, Opera and more.
  - License: Apache-2.0.
  - Source: [GitHub m1k1o/neko](https://github.com/m1k1o/neko)
- **neko networking:**
  - Needs either an open ephemeral UDP port range (e.g. 59000-59100) or a single UDP/TCP mux port. TCP is the fallback for networks that block UDP.
  - `nat1to1` when behind NAT, which supports dynamic-DNS hostnames.
  - Optional STUN/TURN, including Cloudflare TURN and coturn.
  - "WebRTC is not HTTP," so nginx-style reverse proxies cannot carry it. You must expose the ports directly or use TURN.
  - Source: [neko docs: WebRTC config](https://neko.m1k1o.net/docs/v3/configuration/webrtc)
- **Selkies:**
  - Open-source low-latency Linux desktop streaming to an HTML5 client (Chromium, Firefox, Safari).
  - Uses WebSockets by default, with WebRTC opt-in. Aims for 60 fps at 1080p.
  - Its quick-start Docker image runs without a GPU.
  - License: MPL-2.0.
  - The README does not mention TURN.
  - Source: [GitHub selkies-project/selkies](https://github.com/selkies-project/selkies)

### Inferences
- **Using neko from home with WebRTC:** you would need router port forwarding for the UDP mux port, or a TURN relay. A plain HTTP tunnel such as Cloudflare Quick Tunnel can carry neko's web UI and signaling but not its WebRTC media, per neko's "not HTTP" note. Cloudflare TURN is listed as an option but I did not check whether it is free.
- **Selkies over a tunnel:** its default WebSocket transport suggests it could run through a Cloudflare Quick Tunnel the way Cedar does, but this is untested.
- **Adding WebRTC to Cedar's own server:** Cedar could use a Node WebRTC library or a CDP screencast fed into an encoder, with PeerJS Cloud for signaling and Google STUN. That would give "no rented server" peer-to-peer streaming. It would fail behind strict or symmetric NAT unless TURN is available.

### Gaps
- I did not research Sunshine/Moonlight browser clients or Hyperbeam-like open-source alternatives in the time available.
- I did not research the free tiers of public TURN services (Cloudflare Calls/TURN, Open Relay/metered.ca).
- Rate limits and current reliability of the PeerJS Cloud server are undocumented.

## Android phone as the host

### Takeaway
I found no confirmed source of Playwright plus Chromium running end to end on Android through Termux. The pieces exist: Debian runs in proot-distro, and Termux packages a Chromium build. Playwright, however, does not officially support the platform and its bundled-browser install fails there.

### Cited Findings
- **Debian on Android:** `proot-distro install debian` and `proot-distro login debian` provide Debian on Android. — [termux/proot-distro](https://www.github.com/termux/proot-distro); [Ivon's blog](https://ivonblog.com/en-us/posts/termux-proot-distro-debian/)
- **Chromium instead of Chrome:** there is "no build of Google Chrome available for ARM," so people use Chromium. Termux's Chromium is named `chromium-browser`. — [gist](https://gist.github.com/rishabhrpg/4025ff5da4f0159af1850cb358279e57)
- **Playwright on unsupported platforms:** Playwright warns about unsupported operating systems, and tools fail to download their own Chromium on Android. Pointing Playwright at a system Chromium through `executablePath` / `PLAYWRIGHT_LAUNCH_OPTIONS_EXECUTABLE_PATH` is the usual workaround on such systems. — [TUR issue #279](https://github.com/termux-user-repository/tur/issues/279); [NixOS wiki: Playwright](https://wiki.nixos.org/wiki/Playwright)

### Inferences
- An Android host is possible in principle: Debian `chromium` inside proot, Playwright using `executablePath`, then a Cloudflare Quick Tunnel. Expect it to be fragile, slow (proot adds overhead) and hard on the battery. Android may also kill background processes. A home PC or laptop is the far more practical host.

### Gaps
- I found no verified end-to-end report of Playwright plus Chromium plus audio capture on Termux.
- I did not research scrcpy-style web streaming of the phone's own screen. It would show the phone's mobile browser, not a desktop Chromium.

## Home upload bandwidth needed (~10–15 fps, 1280x720)

### Takeaway
I found no authoritative source. The figures below are my own estimates and should be presented as such.

### Cited Findings
- None found. The only nearby figure: neko's experimental bandwidth estimator starts at 1,000,000 bps (1 Mbps) — [neko docs: WebRTC config](https://neko.m1k1o.net/docs/v3/configuration/webrtc)

### Inferences
- **JPEG estimate:** a 1280x720 JPEG at medium quality is often roughly 50–120 KB for a typical web page; busy or video content is larger. At 12 fps that is about 5–11 Mbps upload, plus Opus audio (around 32–64 kbps).
- **Video-codec estimate:** H.264, VP8 or VP9 over WebRTC at 720p, 10–15 fps, usually looks fine at roughly 1–3 Mbps, which is several times less than JPEG frames.
- **What this means for home connections:** many cable or DSL lines have limited upload, so JPEG streaming from home may saturate the uplink. Switching to a video codec (as neko, Selkies and CRD do) is the main lever for streaming from your own device.

### Gaps
- I have no sourced measurement of Cedar's actual bytes per frame. Measuring it from Cedar's own server logs would replace these estimates.
