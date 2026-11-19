# Cedar Remote Browser 2.2

A private remote browser. Real Chromium runs on your Render server and opens TikTok (or any site).
The server sends what Chromium shows as a stream of JPEG pictures, plus Opus sound, over **one
password-protected WebSocket** to **one HTML file** on your Chromebook. That file paints the pictures
on a `<canvas>` and sends your mouse, keyboard, scrolling and tab actions back.

- No `<iframe>`. The viewer file never downloads the websites you visit — it only talks to your server.
- The viewer is a single self-contained file (`Cedar-Chromebook.html`), opened from the ChromeOS Files app.
- Works with: clicks, double/right-click, dragging, mouse wheel/touchpad, touch scrolling, typing in any
  language, keyboard shortcuts (Ctrl+A/C/V/X/Z…), copy & paste between the page and your Chromebook,
  tabs and pop-ups, back/forward/reload/stop, page dialogs, file uploads and downloads, sound.

## Files

| File | What it is |
|---|---|
| `server.js` | The server: password check, Chromium, picture/sound stream, input, tabs, downloads. |
| `index.html` | The viewer. The server shows it at `https://<your-service>.onrender.com/`. |
| `Cedar-Chromebook.html` | The same viewer as a file for your Chromebook (identical to `index.html`). |
| `package.json`, `package-lock.json` | Dependencies (Playwright 1.64.1, ws). |
| `Dockerfile` | How Render builds the server (Playwright's Chromium image + PulseAudio/ffmpeg for sound). |
| `render.yaml` | Render Blueprint (Standard plan, health check, asks for the password). |
| `smoke-test.js`, `test/` | Checks: `npm test` (offline) and `npm run test:e2e` (full browser test). |

## Deploy on Render

### If you already have the service (the `broswer-fiesta` repository)

The earlier deploy failed only because `BROWSER_PASSWORD` was missing — the Docker build itself worked.

1. **Put the new files in GitHub.** In the repository, replace the old files with the ones from this ZIP,
   at the top level (not inside a folder): `server.js`, `index.html`, `Cedar-Chromebook.html`,
   `package.json`, `package-lock.json`, `Dockerfile`, `render.yaml`, `README.md`, `SETUP-QUICK.txt`,
   `smoke-test.js`, `LICENSE`. Optional: the `test` folder, `.dockerignore`, `.gitignore` (the ChromeOS
   Files app hides names starting with a dot; they are optional). Commit to `main`.
2. **Set the password.** Render dashboard → your service → **Environment** → add `BROWSER_PASSWORD`
   with a new private password (at least 10 characters; 16+ random characters is better) → Save.
   Never put the password in GitHub or in the HTML file.
3. **Pick a big enough instance.** Service → **Settings → Instance Type** → **Standard (1 CPU, 2 GB)** or
   larger. The 512 MB types are not enough (see "Costs").
4. **Health check (recommended).** Settings → **Health Check Path** → `/health`.
5. **Deploy.** Render deploys the new commit (or use **Manual Deploy → Deploy latest commit**). In
   **Logs**, a good start looks like:
   ```
   Cedar Remote Browser 2.2.0 listening on port 10000.
   Audio: ready (PulseAudio + ffmpeg/Opus).
   Chromium 156.0.8078.80 is ready. (WebGL off to save CPU)
   ```
6. **Check it.** Open `https://<your-service>.onrender.com/health`. You should see
   `"ok":true`, `"chromium":"ready"` and `"audio":"ready"`.

### Starting fresh instead

Render dashboard → **New → Blueprint** → choose the repository. Render reads `render.yaml`, asks you for
`BROWSER_PASSWORD`, and creates a Standard web service with the health check set.

## Use it on the Chromebook

1. Get the viewer file: it is in the ZIP, or download it from your server at
   `https://<your-service>.onrender.com/Cedar-Chromebook.html`.
2. Open `Cedar-Chromebook.html` from the **Files** app (it opens in Chrome).
3. Click **Connect to Render**, enter `https://<your-service>.onrender.com` and your password.
   **Remember the password on this Chromebook** is ticked by default: from then on, opening the file fills
   in the address and password and connects by itself. If the password is changed on Render, the file
   asks again and forgets the old one. **⋮ → Forget saved password** removes it.
4. TikTok opens on the server and appears in the window. Click the page, then type normally.

Tips:
- **Keyboard:** your typing goes to the page after you click it. Ctrl+L = address bar, Alt+←/→ = back/forward,
  Ctrl+R = reload. Chrome keeps Ctrl+T / Ctrl+W / Ctrl+Tab for its own tabs; use **⋮ → Full screen** and
  those shortcuts work on the remote tabs instead (hold Esc to leave full screen).
- **Copy & paste:** select text on the page and press Ctrl+C — it lands on your Chromebook clipboard.
  Ctrl+V pastes your clipboard into the page.
- **Sound:** 🔊 in the toolbar turns it on/off.
- **⋮ menu:** picture quality (Sharp / Balanced / Data saver), bookmarks bar, full screen, theme,
  server & password, **End session** (closes all remote tabs and forgets their logins).
- **If the connection drops** (Wi-Fi, sleep), the viewer reconnects by itself and your tabs come back.
  The server keeps your tabs for 10 minutes after you leave. Reloading the viewer tab reconnects without
  asking for the password again; a new tab connects by itself only if the password is remembered.
- **Only one window at a time** controls the browser. Opening it elsewhere moves it there; the first
  window shows "Opened somewhere else" with a button to take it back.
- After 45 minutes without any clicks or typing, the picture and sound pause to save data. Click
  **Continue** to resume.

## Costs (from render.com/pricing, checked November 2026)

| Render instance | Price | Result in my test with TikTok |
|---|---|---|
| Starter: 0.5 CPU, 512 MB | $7/month | **Does not work.** TikTok's tab ran out of memory and crashed within ~15 s. |
| Standard: 1 CPU, 2 GB | $25/month | **Works.** 0.45–0.8 GB RAM, CPU mostly 60–100 %, 9–15 pictures/s. |
| Pro: 2 CPU, 4 GB | $85/month | Not tested; more CPU headroom if video stutters on Standard. |

**Bandwidth is the other cost.** The Hobby workspace includes 5 GB of outgoing traffic per month, then
$0.15 per GB. Measured while TikTok plays: about 300–450 KB/s on **Balanced** (≈ 1.1–1.6 GB per hour) and
about half that on **Data saver**. Still pages use almost nothing, because a picture is only sent when
something changes. The viewer's status bar shows how much the current session has used.

## What was tested — and what was not

Tested in this environment (Linux container, 4 CPUs) with real Chromium on the server side and the real
viewer file opened from `file://` in a second, separate Chromium playing the Chromebook:

| Check | Result |
|---|---|
| Docker image built from this `Dockerfile` and run limited to 1 CPU / 2 GB (like Standard), as the image's normal user | 33/33 checks passed (also 33/33 outside Docker; 18/18 unit tests) |
| First picture after connecting | 0.2–0.4 s (up to 2.2 s in the 1-CPU container right after it started) |
| Correct final picture after a burst of changes (the v2.1 stale-picture bug) | 10/10, median 70–105 ms |
| Moving content | 15 pictures/s (the cap); final picture arrives 2–700 ms after movement stops |
| Typing, Ctrl+A, arrows/End/Backspace, Enter, Tab, textarea newlines | passed; the page receives real key events |
| Paste from Chromebook clipboard / copy from page to Chromebook clipboard | passed |
| Click, double-click, right-click, wheel scrolling (page and inner box) | passed |
| confirm()/alert() answered from the viewer, input still works afterwards | passed |
| Upload (700 KB file, original name) and download (300 KB, byte-identical, single-use link) | passed |
| Pop-up opens as a tab; new / switch / close tabs; back / forward | passed |
| Window resize changes the remote page size | passed |
| Connection cut → automatic reconnect with the same tabs | ~1 s |
| Silently dead connection (no error, just silence) detected and reconnected | about 12–13 s |
| Second window takes over; first takes it back | passed |
| Wrong password; brute-force brake after 5 wrong tries | passed |
| Sound played in the viewer (PulseAudio → Opus → WebCodecs), including right after mute/unmute | passed (all packets in 2.5 s) |
| Remembered password: new tab fills in and connects by itself; a changed password is asked for again and forgotten; Forget works | passed |
| An old v2.1 viewer file still works with this server | passed (pictures + clicks) |
| example.com and TikTok through the remote browser (from this environment's network) | passed; TikTok 13–14 pictures/s on 4 CPUs, 10–11 in the 1-CPU container |
| Private-network protection: 127.0.0.1, localhost, 10.x, 169.254.169.254, DNS rebinding | blocked (unit tests + real Chromium) |

**Not tested:** an actual deployment on your Render account; TikTok from Render's IP addresses (TikTok
may treat cloud servers differently — challenges, login walls or blocks); a real Chromebook (the viewer
was tested in desktop Chromium; touchscreen use was not tested on real hardware); sessions lasting hours.

## Settings (environment variables, all optional except the password)

| Variable | Default | Meaning |
|---|---|---|
| `BROWSER_PASSWORD` | — (required) | At least 10 characters. Set it in Render → Environment. |
| `HOME_URL` | `https://www.tiktok.com/` | First page and the ⌂ button. |
| `MAX_FPS` | `15` | Pictures per second cap (2–30). Lower = less CPU and data. |
| `JPEG_QUALITY` / `JPEG_SHARP_QUALITY` | `55` / `88` | Picture quality while moving / once still. |
| `MAX_TABS` | `8` | Tabs per session. Each TikTok tab needs memory. |
| `SESSION_GRACE_SEC` | `600` | How long tabs are kept after the viewer disconnects. |
| `IDLE_PAUSE_MIN` | `45` | Pause picture + sound after this many minutes without input (0 = never). |
| `AUDIO` | `auto` | `off` disables sound. |
| `ENABLE_WEBGL` | `0` | `1` enables WebGL (3D maps, some games). Without a GPU this costs a lot of CPU — TikTok used ~3.5 CPU cores with it in testing. |
| `PAUSE_BACKGROUND_MEDIA` | `1` | Pause video/audio in tabs you are not looking at. |
| `MAX_UPLOAD_MB` / `MAX_DOWNLOAD_MB` | `100` / `200` | File size limits. |
| `MAX_SESSIONS` | `1` | Independent browsers at once (1–3). Each needs its own memory. |
| `BROWSER_PROXY` | — | Send Chromium's traffic through an `http://` proxy. |

## Limits and honest caveats

- **It is a picture stream, not a local browser.** Video is limited to ~15 pictures/s and depends on
  your connection. Text is crisp when the page is still; while scrolling it is briefly softer.
- **TikTok may not cooperate with a cloud server.** It may show login walls, CAPTCHAs, or block video.
  If `example.com` works but TikTok does not, Cedar is working and TikTok is limiting the server.
- **Not supported:** DRM video (Netflix and similar), camera/microphone, passkeys, browser extensions inside
  the remote browser. WebGL is off by default (see `ENABLE_WEBGL`).
- **Privacy:** websites see Render's IP address, not yours, and Render carries the traffic. The remote
  browser keeps cookies only while the session lives (tabs are kept 10 minutes after you leave; a server
  restart or redeploy starts fresh). The server never logs the addresses you visit.
- **Your Chromebook still sees the viewer.** The viewer is an ordinary page: Chrome extensions and device
  or network monitoring can see it, what you type into it, and the server address. This is not a way
  around a school's or employer's rules.
- **A remembered password is stored in Chrome on that Chromebook,** not in the file. Chrome lets every
  HTML file opened from Files read that storage (tested), so another local HTML file could read it, as could
  anyone using that Chromebook account. Untick **Remember** on a shared Chromebook.
- **Security:** keep the password private. Wrong passwords are slowed down (after 5 attempts, waits double
  up to 5 minutes). The remote browser cannot reach private/internal network addresses. Chromium's own
  sandbox is off inside the container (normal for Docker), so avoid entering banking or other highly
  sensitive logins.
- **The remote browser identifies as regular Chrome on Linux** (it does not advertise itself as
  automated, because a person is driving it). It does nothing else to disguise itself.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Render log: `Set BROWSER_PASSWORD…`, "Exited with status 1" | Add `BROWSER_PASSWORD` (10+ characters) under Environment, then redeploy. |
| Build fails at `npm` | Make sure `package.json` (and ideally `package-lock.json`) are the new ones, at the top level. |
| "That tab ran out of memory and crashed" | Instance too small (needs 2 GB) or too many heavy tabs. Close tabs or use a bigger instance. |
| Connects, but the page is black or TikTok shows only a login/CAPTCHA | Type `example.com` in the address bar. If that shows, Cedar works; TikTok is limiting the server. |
| "Wrong password" / "Too many wrong passwords" | Retype it; after many mistakes wait a little. |
| No sound | `/health` should say `"audio":"ready"`. Click inside the page once (Chrome needs a click before sound), and check 🔊. |
| Choppy video | ⋮ → Data saver, close other tabs, or a 2-CPU instance. |
| "Opened somewhere else" | Another window connected. Click **Use it here** to take it back. |

## Development

```bash
npm install
npm test                    # offline checks + unit tests (unit tests need Chromium for one check)
BROWSER_PASSWORD='choose-a-long-unique-password' npm start
npm run test:e2e            # full test: real Chromium on both sides
```
For a local run you need Playwright's Chromium (`npx playwright install chromium`) or set `CHROMIUM_PATH`.
`ALLOW_PRIVATE_NETWORK=1` lets the remote browser open local test pages (testing only).

## What changed since v2.1

- **Fixed:** the picture could stay stale forever — Chromium only sends a picture when something changes,
  and v2.1 threw away pictures that came within 120 ms of each other, including the last one. Now the
  newest picture always wins, and a fresh one is fetched once the page goes quiet.
- **Fixed:** a dropped connection was never noticed by the server, so reconnecting said "already in use".
  Dead connections are detected, and reconnecting resumes the same tabs.
- **Fixed:** an `alert()`/`confirm()` triggered by a click blocked all input for 25 s and was then
  dismissed regardless of your answer. Dialogs now appear inside the viewer and work.
- **Fixed:** keys were typed as text only, so shortcuts (Ctrl+A/C/V/Z), Tab and key-driven sites did not
  work; double-click did not register. Real key-down/up events and click counts are sent now.
- **Fixed:** page loads blocked every other action for up to 30 s. Navigation no longer blocks input.
- **Fixed:** the remote page was always 1280×720 and scaled down; it now matches your window (sharper).
- **Fixed:** tab titles, back/forward state and loading state are real; tab titles update.
- **New:** sound; copy/paste; touch scrolling; resume after reload; takeover; brute-force brake;
  private-network protection (including DNS rebinding); data-usage display; picture quality presets;
  full screen with keyboard lock; much lower CPU (WebGL off by default — measured ~3.5 → ~0.5 CPU cores on TikTok).
