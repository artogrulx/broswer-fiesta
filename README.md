# Cedar Remote Browser v2.0 — Render + ONE HTML viewer

This project contains **one HTML viewer (`index.html`)** and a **separate server** for Render. The ZIP is the deployment project; after deploying it, the Chromebook needs only the `index.html` file (or can open the Render URL in a normal browser tab).

## What it does

- Real Chromium runs on Render using Playwright.
- Websites are captured as compressed JPEG screenshots and shown on the HTML page using `<canvas>`.
- Mouse clicks, dragging, scrolling, keyboard text, navigation, and tabs go to remote Chromium over a password-protected WebSocket.
- Bookmarks are saved locally in the HTML viewer. Downloads can be retrieved from the server through temporary random links (maximum 35 MB). File uploads are supported up to 5 MB.
- There are **no iframes** in this project; the server does **not** use `fetch()` to copy/replace third-party HTML.
- No Chromium extensions are installed on the remote Chromium instance.

**Not equivalent to a full local browser:** This version sends ~3 JPEG frames per second by default (configurable), so video may be choppy; there is **no audio streaming**. Some sites (including TikTok) may challenge or block cloud/headless browsers, require CAPTCHAs, DRM, passkeys, camera, location, or other features that aren't supported. This is a functional remote-browser prototype, not a guarantee every site will work.

**Privacy reality:** Local Chrome extensions may be able to observe the viewer page, typed addresses, messages, and user input depending on their permissions. A remote browser separates actual destination requests from local Chrome navigation but does not provide guaranteed stealth. Render can process/decrypt the connection and websites can see the Render server's IP. Device/network policy restrictions may still apply. Do not use it to evade rules or monitoring.

## Deploy to Render (recommended)

### 1. Put the project in a GitHub repository

1. Extract `cedar-remote-browser-v2.zip` on your own device.
2. Create a GitHub repository. Upload the **contents of the extracted folder** to the repository root. You should see `render.yaml`, `Dockerfile`, `server.js`, `package.json`, and `index.html` at the top level. Don't upload only the ZIP.
3. You can make the source repository private. The private **password must not be committed** into source code.

### 2. Create a Render Blueprint

1. Open https://dashboard.render.com/ and go to **New → Blueprint**.
2. Connect your GitHub repository and let Render read `render.yaml`.
3. When Render asks for `BROWSER_PASSWORD`, choose a **unique password at least 10 characters** long. Remember it. Do not put it in the repo.
4. Confirm the service uses the `standard` / `1c-2g` plan (**1 CPU, 2 GB RAM; approximately $25/month as of November 2026**). The 512 MB free plan is not a reliable fit for Chromium.
5. Deploy the Blueprint. Render will build the Docker container from `Dockerfile` and start the service. Wait for Render to show **Live**.
6. Copy the URL shown in Render, for example `https://cedar-remote-browser-xxxx.onrender.com` (your actual URL will be different).

### 3. Use the SINGLE HTML viewer on ChromeOS

1. Open `index.html` from the extracted folder with the ChromeOS Files app. This is the only file you need on the Chromebook after the server is deployed. Alternatively, opening your Render website serves exactly the same interface.
2. Click **Connect to Render**.
3. Enter the exact Render HTTPS URL and the `BROWSER_PASSWORD` from step 2.
4. When **Connected** appears, use the address bar and bookmark shortcuts. Start with `https://example.com/` to verify the connection, then try TikTok and other websites.
5. Click the screenshot area to interact with the remote page; it accepts mouse, keyboard and wheel input. Use Ctrl+L for the address bar and Ctrl+T for a new tab.

If it doesn't connect, open `https://YOUR-SERVICE.onrender.com/health` in Chrome. It should return JSON with `"ok":true`. If not, check Render logs and confirm the `BROWSER_PASSWORD` secret exists. A green health response does **not** prove Chromium itself can launch; browser launch happens after authenticated connection.

## Local run (optional)

The Docker build is the recommended tested-against configuration. For local Node.js use, install dependencies and Playwright Chromium:

```bash
npm install
npx playwright install chromium
BROWSER_PASSWORD='choose-a-long-unique-password' npm start
```

Then open `http://localhost:10000` or the included `index.html` and connect to `http://localhost:10000`.

To test inside Docker:

```bash
docker build -t cedar-remote-browser .
docker run --rm -p 10000:10000 -e BROWSER_PASSWORD='choose-a-long-unique-password' cedar-remote-browser
```

**Security note:** The official Playwright Docker image is designed for browser testing; the Chromium sandbox is disabled by the Docker-compatible launch settings in this sample. It is **not production hardened for browsing hostile websites**. Keep your server private and password protected. Do not enter sensitive banking credentials or personal data into the remote browser.

## Project files

- `index.html` — complete standalone HTML, CSS and JavaScript browser UI; no iframe.
- `server.js` — Node.js HTTPS-compatible HTTP/WebSocket backend, password gate, remote Chromium pages, tab routing, JPEG frames, input forwarding, temporary downloads.
- `package.json` — server dependencies.
- `Dockerfile` — Playwright Chromium image and app setup.
- `render.yaml` — Render Blueprint (paid 2 GB service, password prompt).
- `smoke-test.js` — offline source checks. Run `node smoke-test.js`.

## Limitations, costs, and troubleshooting

- This requires **Render or another server**, not just one static HTML file. CORS means a standalone page can't directly fetch third-party pages and execute them as a browser.
- No iframe is used, but Chrome still controls the local HTML viewer. Extensions may inspect the viewer depending on granted permissions.
- Only one remote session is allowed by default (`MAX_SESSIONS=1`). A tab reload or reconnect creates a fresh isolated remote Chromium context. Sessions/cookies do not persist across connections or deployments.
- Frames are sent at `FRAME_MS=350` (~2.9 FPS). Faster settings increase CPU and bandwidth usage; too fast may overload Render.
- Audio playback is not transmitted to ChromeOS. Video can show sampled frames but will not be fluid. For smooth video/audio, a different design with WebRTC media streaming would be required.
- File downloads max out at 35 MB and expire after 5 minutes; uploads max out at 5 MB. Native DRM, camera/microphone, passkeys, video chat and browser extensions are not supported inside the remote site.
- Site-specific bot protection or CAPTCHAs can block cloud browsers even when the server runs correctly. TikTok is **not guaranteed** to work.
- The browser is launched headlessly, without a GPU display and without Chromium extensions. Some browser APIs and website capabilities will not match the Chromebook's own Chrome.
- HTTPS is provided by Render for the external connection; WebSocket uses `wss://` automatically for HTTPS hosts.
- Render re-deployments disconnect current sessions and reset downloads. Temporary data is not persistent.
- If your Chromebook is school/work managed, applicable device and network policies may restrict use.

## Verification performed for this ZIP

`server.js` and the inline script in `index.html` passed JavaScript syntax checks, `render.yaml` was parsed, and static smoke tests were run. This environment cannot download npm dependencies or build the Playwright Docker image, so this package was **not end-to-end tested on Render or TikTok**. Deployability depends on your Render plan and website behavior.
