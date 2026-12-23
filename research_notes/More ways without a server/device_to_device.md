# Device-to-device (no server) ways for a Chromebook web page to show and control a phone — notes as of 23 Dec 2026

Scope: how a web page on a Chromebook (ideally the single local Cedar HTML file) can show and control an Android phone, or another nearby device, running TikTok or Google, with no internet server, no home PC and no relay in between. Sources were checked on 2026-12-23 unless a source date is given.

## 1. WebUSB + ADB in the browser (Tango / ya-webadb + scrcpy)

### Takeaway
This is the strongest truly serverless option. A Chromium page can use WebUSB to talk ADB directly to an Android phone over a USB cable. It can push and start the scrcpy server on the phone, decode the H.264 video with WebCodecs onto a canvas, and send touches and keys, with audio on Android 11+. The big catch for Cedar: **WebUSB will not run from a `file://` page.** Chromium rejects pages whose top-level origin is opaque, and the API is marked `SecureContext`. So the page has to load from an https origin (or http://localhost). A static https host, such as the hosted Tango app or GitHub Pages, only serves the files once. After that, all traffic goes phone ↔ cable ↔ Chromebook.

### Cited Findings
- Tango (formerly ya-webadb, by yume-chan) is "a TypeScript re-implementation of the ADB client for Web browsers, Node.js, and Electron". Its Daemon Transport "connects directly to the ADB daemon on the Android device", so the Google ADB executable isn't needed, and "USB works in modern browsers through WebUSB." — [tangoadb.dev](https://tangoadb.dev/) (docs v2.6.2; docs.tangoapp.dev now 301-redirects there)
- **ADB over Wi-Fi from a web browser is not serverless**: in a browser it "requires a native 'bridge' program". The Server Transport needs the Google ADB server plus a TCP→WebSocket bridge. So only the USB path is truly device-to-device. — [tangoadb.dev](https://tangoadb.dev/)
- "Chromium-based browsers support WebUSB natively." "Chrome for Android is supported"; Chrome for iOS is not. "Windows requires a custom driver to switch configurations." — [Tango USB docs](https://tangoadb.dev/tango/daemon/usb/)
- Exclusivity: "If Google ADB has already claimed the ADB interface, WebUSB API in Chrome … can't claim it again". On Windows, multiple handles to one interface aren't allowed at all. — [Tango USB docs](https://tangoadb.dev/tango/daemon/usb/)
- The project's feature list includes a scrcpy-compatible client, screen mirroring, audio forwarding (Android ≥ 11), recording, and control with mouse, touch and keyboard. Video decodes through `@yume-chan/scrcpy-decoder-webcodecs`, a "Hardware-accelerated decoder using the WebCodecs API". — [GitHub mirror of ya-webadb README](https://github.com/ckandroidproject/ya-webadb); [libraries.io: scrcpy-decoder-webcodecs](https://libraries.io/npm/@yume-chan%2Fscrcpy-decoder-webcodecs)
- Tango's scrcpy workflow: include a "prebuilt Scrcpy server binary in your project", push it to the device, start it, connect, decode video and audio, and send control messages. Docs cover keyboard, text, touch, scroll, rotate and screen power. Video decoders: TinyH264 (software) and WebCodecs. — [Tango scrcpy docs](https://tangoadb.dev/scrcpy/)
- Supported scrcpy server versions in Tango: 1.15 through 3.3.1. Audio arrived in scrcpy 2.0 (Opus/AAC/raw), mic in 2.1, FLAC in 2.3, and playback capture and audio duplication in 2.6. — [Tango versions page](https://tangoadb.dev/scrcpy/versions/). Note: upstream scrcpy is at v5.2 ([Genymobile/scrcpy](https://github.com/Genymobile/scrcpy)). Tango's page lists only up to 3.3.1, so Tango lags upstream.
- Upstream scrcpy figures: device needs API 21 (Android 5.0)+. "Audio forwarding is supported for API >= 30 (Android 11+)". Latency 35–70 ms, 30–120 fps depending on device. "You must enable USB debugging." On Xiaomi and similar phones, control needs the extra "USB debugging (Security Settings)" option and a reboot. — [Genymobile/scrcpy README](https://github.com/Genymobile/scrcpy)
- Hosted app: the README points to app.tangoapp.dev ("Try it out at https://app.tangoapp.dev"). — [search snippet of ya-webadb README](https://github.com/ckandroidproject/ya-webadb)
- **Secure-context and file:// facts (Chromium source, main branch):** `navigator.usb` and `requestDevice()` are declared `[SecureContext]` in the IDL. `ShouldBlockUsbServiceCall` throws "Access to the WebUSB API is denied from contexts where the top-level document has an opaque origin." It also blocks when the `usb` permissions-policy feature is disabled, with the message "Access to the feature \"usb\" is disallowed by permissions policy." — [chromium usb.cc](https://raw.githubusercontent.com/chromium/chromium/main/third_party/blink/renderer/modules/webusb/usb.cc), [chromium usb.idl / navigator_usb.idl](https://raw.githubusercontent.com/chromium/chromium/main/third_party/blink/renderer/modules/webusb/usb.idl)
- MDN: WebUSB is "available only in secure contexts (HTTPS)", experimental, not Baseline, and also exposed in Web Workers. — [MDN WebUSB API](https://developer.mozilla.org/en-US/docs/Web/API/WebUSB_API)
- A Chromium maintainer (2019) said WebUSB needs a secure context and Chrome treats `file:///` URLs as insecure. The suggested workaround was serving from http://localhost. — [chromium webusb group thread](https://groups.google.com/a/chromium.org/g/webusb/c/y9GiAjkGtwM)
- `requestDevice()` must be called from a user gesture, and cross-origin iframes need the `usb` permission policy. — [Chrome for Developers: Access USB devices on the web](https://developer.chrome.com/docs/capabilities/usb)

### Inferences
- In Chrome, `file://` documents have an opaque ("null") origin, so the Cedar single HTML file opened from Downloads would hit the opaque-origin SecurityError. Cedar's WebUSB/Tango mode would have to be loaded from an https URL (the hosted Tango app, or Cedar on any static https host). Static hosting serves files once and does not relay, but the user may still count it as a "server". Embedding the https page in an iframe inside the file:// page would also fail, because the check looks at the *top-level* frame's origin.
- An https page that registers a service worker / PWA should keep working offline once cached. The origin stays https while the data path is purely USB. Not verified in a test.
- ChromeOS runs desktop Chrome, which supports WebUSB natively. No source explicitly confirms Tango on ChromeOS, but no ChromeOS-specific blocker was found either. ChromeOS has no Windows-style driver issue. Nothing else on the Chromebook may claim the phone's ADB interface; for example, an `adb` server in Crostini would block it.
- Phone requirements: Developer options and USB debugging must be on, and the user must accept the RSA "Allow USB debugging?" prompt on the phone. Android 5.0+ is needed for video and Android 11+ for audio. TikTok/Google run natively on the phone, so they are shown and controlled exactly as on the handset. Apps that set FLAG_SECURE (some banking/DRM screens) show black in any screen-mirroring tool; TikTok normally does not.
- Expected performance: close to native scrcpy (about 35–70 ms, 30–60+ fps), with hardware WebCodecs decode. That is likely much better than Cedar's current Render→canvas stream, and it needs no internet at all.

### Gaps
- No primary source found that explicitly tests Tango on ChromeOS in 2026, or measures in-browser frame rate and latency against native scrcpy.
- Could not confirm whether the hosted Tango app (app.tangoapp.dev) is free or has paid tiers in Dec 2026. The library itself is open source; check the licence in the repo.
- Did not verify the exact current browser-side audio decode path (Opus through the WebCodecs AudioDecoder) in Tango's docs; the audio options page doesn't cover it.

## 2. Admin policies that can block WebUSB / Web Serial / Web Bluetooth on managed Chromebooks (facts only)

### Takeaway
Yes. Chrome Enterprise policies can turn WebUSB off entirely or per site, and similar policies exist for Serial and Bluetooth. Unset means sites may ask and the user decides.

### Cited Findings
- **DefaultWebUsbGuardSetting** ("Control use of the WebUSB API"): 2 = BlockWebUsb (no site may request USB devices), 3 = AskWebUsb. Unset = sites can ask, and users can change the setting. Supported on chrome_os 67+, Android 67+ and desktop 67+; per-profile; dynamic refresh. — [Chromium policy definition](https://raw.githubusercontent.com/chromium/chromium/main/components/policy/resources/templates/policy_definitions/ContentSettings/DefaultWebUsbGuardSetting.yaml)
- **WebUsbBlockedForUrls**: URL patterns that "can't ask users to grant them access to a USB device". `*` is not accepted. Supported on chrome_os 68+. — [policy def](https://raw.githubusercontent.com/chromium/chromium/main/components/policy/resources/templates/policy_definitions/ContentSettings/WebUsbBlockedForUrls.yaml)
- **WebUsbAskForUrls**: an allow-list of sites that may ask. — [policy def](https://raw.githubusercontent.com/chromium/chromium/main/components/policy/resources/templates/policy_definitions/ContentSettings/WebUsbAskForUrls.yaml)
- **WebUsbAllowDevicesForUrls**: auto-grants given vendor/product IDs to URLs and "overrides DefaultWebUsbGuardSetting, WebUsbAskForUrls, WebUsbBlockedForUrls and the user's preferences." — [policy def](https://raw.githubusercontent.com/chromium/chromium/main/components/policy/resources/templates/policy_definitions/ContentSettings/WebUsbAllowDevicesForUrls.yaml)
- **DefaultSerialGuardSetting** (2 block / 3 ask; chrome_os 86+) and **DefaultWebBluetoothGuardSetting** (2 block / 3 ask; chrome_os 50+) work the same way. — [Serial policy](https://raw.githubusercontent.com/chromium/chromium/main/components/policy/resources/templates/policy_definitions/ContentSettings/DefaultSerialGuardSetting.yaml), [Bluetooth policy](https://raw.githubusercontent.com/chromium/chromium/main/components/policy/resources/templates/policy_definitions/ContentSettings/DefaultWebBluetoothGuardSetting.yaml)
- Microsoft Edge and Samsung Internet docs describe the same Chromium policies. — [Microsoft Edge: DefaultWebUsbGuardSetting](https://learn.microsoft.com/en-my/deployEdge/microsoft-edge-policies/defaultwebusbguardsetting); [Samsung: WebUsbBlockedForUrls](https://developer.samsung.com/browser/policy/web-usb-blocked-for-urls.html)

### Inferences
- On a school-managed Chromebook, whether Option 1 works depends on the admin's settings. Admins can also block or restrict URLs and USB peripherals in other ways; those other mechanisms were not researched here.

### Gaps
- Default values for Google Workspace for Education domains, as opposed to the policy defaults, were not found.

## 3. WebRTC peer-to-peer with manual signaling (copy-paste SDP / QR), phone sharing its screen

### Takeaway
The transport works with no server on the same Wi-Fi: host candidates, no STUN, SDP swapped by copy-paste or QR. But the phone-side capture fails. **Chrome for Android does not support `getDisplayMedia`** (MDN BCD: unsupported; it was exposed in Chrome Android 72–88 but always failed). A phone *web page* therefore cannot capture its own screen, let alone the TikTok app. A native Android app using MediaProjection would be needed, plus some way to send control input back, which ordinary apps can't inject without accessibility-service or ADB privileges.

### Cited Findings
- MDN browser-compat-data for `MediaDevices.getDisplayMedia`: chrome 72; **chrome_android false** ("From Chrome Android 72 to 88, the method was exposed but always failed with NotAllowedError", crbug 40418135). WebView and Samsung Internet mirror chrome_android. firefox_android false. safari_ios 27. — [mdn/browser-compat-data MediaDevices.json](https://raw.githubusercontent.com/mdn/browser-compat-data/main/api/MediaDevices.json)
- Developer reports (Dec 2026) match: one project enabled Android screen share and then reverted it because the API was absent or always failed. — [Our-Chat PR #107](https://github.com/Musabeh113/Our-Chat/pull/107); [openpwa.net Screen Capture reference](https://openpwa.net/reference/capabilities/screen-capture/)
- Manual SDP exchange between two browser peers works with no signaling server. Copy-paste signaling has no ongoing channel, so non-trickle ICE is used. — [DEV: minimal WebRTC peer with manual SDP](https://dev.to/hexshift/building-a-minimal-webrtc-peer-without-a-signaling-server-using-only-manual-sdp-exchange-mck); [serverless-webrtc-testbench](https://github.com/fcivaner/serverless-webrtc-testbench); [webrtc-manual-sdp-signaling demo](https://david-1711.github.io/webrtc-manual-sdp-signaling)
- QR signaling: an audio+video offer is about 3,000 characters, too dense for a screen-read QR code. VDO.Ninja offers a data-channel-only and compressed mode. — [VDO.Ninja serverless connections](https://docs.vdo.ninja/guides/serverless-connections). A QR demo uses lz-string compression. — [serverless-webrtc-qrcode](https://github.com/dcerisano/serverless-webrtc-qrcode)
- Host-only ICE candidates are said to work on a LAN without STUN. — [videosdk.live: can WebRTC work without internet](https://www.videosdk.live/developer-hub/webrtc/can-webrtc-work-without-internet) (vendor blog, moderate reliability)
- Chrome replaces private IPs in host candidates with random UUID `.local` mDNS names (from M73/M74). An early report noted Chrome on Android lacked the mDNS stack (2019), and some connection-rate impact was seen. Real IPs are exposed if the page holds camera/mic permission, and on Chrome Enterprise. — [blink-dev PSA](https://groups.google.com/a/chromium.org/g/blink-dev/c/z5hSy6Rf_aE/m/amoojRkSAgAJ); [discuss-webrtc PSA thread](https://groups.google.com/g/discuss-webrtc/c/6stQXi72BEU); [IETF draft mdns-ice-candidates](https://datatracker.ietf.org/doc/html/draft-ietf-rtcweb-mdns-ice-candidates); [W3C webrtc-nv-use-cases #59](https://github.com/w3c/webrtc-nv-use-cases/issues/59)

### Inferences
- The Chromebook end (receive-only RTCPeerConnection plus a data channel) should work from a file:// page, since RTCPeerConnection itself is not documented as secure-context-only. Not verified.
- LAN-only mDNS candidate resolution can fail on networks that block multicast (common on school/enterprise Wi-Fi, often with client isolation too). Expect manual-SDP LAN WebRTC to be unreliable there.
- Without getDisplayMedia on Android, the phone browser can only send its camera (getUserMedia) or canvas content. It cannot capture TikTok or another app, and it cannot inject touches into other apps. Option 3 is therefore not viable with stock browsers in Dec 2026.

### Gaps
- No 2026 primary source on whether Chrome for Android now resolves `.local` candidates. No tested LAN-only, no-STUN recipe specific to Chromebook↔Android.
- No existing open-source native Android app found that does MediaProjection→WebRTC with *manual* (serverless) signaling plus remote control. Not searched exhaustively.

## 4. Other local links: phone-hosted LAN pages, Web Bluetooth/Serial, ChromeOS Phone Hub app streaming

### Takeaway
- **Phone-as-LAN-server apps**, such as ScreenStream's Local mode (MJPEG over a built-in HTTP server on the phone), work offline on the same Wi-Fi with no internet. But the phone *is* a server, they offer view-only (no control), and Local mode has no audio.
- **ChromeOS Phone Hub app streaming** is the built-in, free, Google-supported way to stream and control phone apps on a Chromebook over local Wi-Fi. It only works with Pixel 4a+ (Android 13+), Nothing Phone (1)/(2) and select Xiaomi phones. It is **off by default for enterprise-managed users** (policy PhoneHubAllowed). It is not a web page, so Cedar cannot embed it.
- **Web Bluetooth and Web Serial** are not realistic video paths.

### Cited Findings
- ScreenStream: "Local mode uses MJPEG and a built-in HTTP server". No internet needed, optional PIN, no encryption, video only. Global mode uses WebRTC through the screenstream.io signaling service (not serverless). Requires Android 7.0+; internal audio needs Android 10+; audio only in Global/RTSP modes. No remote input or control is described. — [dkrivoruchko/ScreenStream](https://github.com/dkrivoruchko/ScreenStream)
- Phone Hub: needs a Chromebook on M89+ and an Android 5.1+ phone, with Bluetooth on for setup. Features include notifications, recent photos, Chrome tabs, hotspot, and app streaming. "You may not be able to use these features" on work or school Chromebooks. — [Google Chromebook Help: Phone Hub](https://support.google.com/chromebook/answer/10480029?hl=en)
- App streaming: supported on Pixel 4a or later with Android 13+, Nothing Phone (1) and (2), and Xiaomi 12T / 12T Pro / 13 / 13 Pro with Android 13+. Both devices must be on the same Wi-Fi and close together; some networks are unsupported, and Instant Tethering can provide the shared network. Any app can be streamed (from notifications, Recent Apps or All Apps), but some entertainment apps may misbehave due to DRM. A lock-on-sleep setting is required. Streams end on inactivity, distance or connection errors. No fee is mentioned. — [Google Chromebook Help: Phone Hub](https://support.google.com/chromebook/answer/10480029?hl=en); Pixel help lists ChromeOS M115+ for streaming. — [Pixel Phone Help 13883513](https://support.google.com/pixelphone/answer/13883513?hl=en)
- Launched May 2023 (ChromeOS 114) for select Pixel and Xiaomi devices. — [TechCrunch, 11 May 2023](https://techcrunch.com/2023/05/11/google-enables-chromebook-app-streaming-for-select-pixel-and-xiaomi-devices/amp/); [Android Central](https://androidcentral.com/chromebooks-laptops/android-app-streaming-chromeos-114)
- **PhoneHubAllowed** policy: "If this policy is left not set, the default is not allowed for enterprise-managed users and allowed for non-managed users" (default_for_enterprise_users: false; chrome_os 89+). **EcheAllowed** (Eche = the app-streaming app launched from Phone Hub) defaults to allowed for both kinds of user (chrome_os 99+). Related policies exist: PhoneHubNotificationsAllowed, PhoneHubCameraRollAllowed, PhoneHubTaskContinuationAllowed. — [PhoneHubAllowed.yaml](https://raw.githubusercontent.com/chromium/chromium/main/components/policy/resources/templates/policy_definitions/Miscellaneous/PhoneHubAllowed.yaml); [EcheAllowed.yaml](https://raw.githubusercontent.com/chromium/chromium/main/components/policy/resources/templates/policy_definitions/Miscellaneous/EcheAllowed.yaml)
- Web Bluetooth and Web Serial can each be blocked by policy (see Section 2).

### Inferences
- Phone Hub app streaming is arguably the most polished "no internet server" option (Wi-Fi, device to device). But it needs a supported phone, an unmanaged account (or an admin who enabled Phone Hub), and it runs in a ChromeOS window, not in Cedar's canvas. Pairing and account setup go through the user's Google account, so the media path may be local, but this is not "no Google services at all".
- Web Bluetooth only exposes BLE GATT, whose throughput is far too low for live video and cannot reach phone screen content. Web Serial needs a serial device, which stock Android phones do not expose over USB. Neither is a practical screen-mirroring path. These are inferences; no source tested them.
- To use a ScreenStream-style LAN page from Cedar's file:// HTML, the page would display `http://<phone-ip>:8080` content. An `<img>` MJPEG stream should load cross-origin. This has not been verified, and school Wi-Fi client isolation would likely block it.

### Gaps
- No current (2026) list of app-streaming-supported phones; Google's page may be outdated. Unknown whether Samsung phones are supported now.
- Did not confirm whether Phone Hub's media path is strictly local, or may fall back to a Google relay.

## 5. Other genuinely serverless device-to-device methods

### Takeaway
Beyond USB-WebUSB-ADB and Phone Hub, nothing found gives a stock web page both view and control of a phone with zero servers. Phone-to-phone works too: Chrome for Android supports WebUSB, so Tango can drive a second phone over USB-OTG.

### Cited Findings
- Chrome for Android supports WebUSB in Tango, so a phone browser can act as the controller over OTG. — [Tango USB docs](https://tangoadb.dev/tango/daemon/usb/)
- scrcpy also has an OTG mode, in which the computer acts as a physical HID keyboard and mouse with no USB debugging, but it gives no video. — [Genymobile/scrcpy README](https://github.com/Genymobile/scrcpy)

### Inferences
- Summary ranking for Cedar's "no server" goal:
  1. WebUSB + Tango + scrcpy over a cable. True device-to-device and low latency, with control and audio. Needs an https origin rather than file://, and WebUSB must not be blocked by policy.
  2. Phone Hub app streaming. Wi-Fi, built-in and free, but limited phones, off by default on managed accounts, and not embeddable.
  3. Phone LAN-server apps. The phone is the server, view-only.
  4. Manual-signaling WebRTC. Blocked by Android Chrome's lack of getDisplayMedia; needs a native app.

### Gaps
- Did not research Wi-Fi Direct / Nearby-based Android→ChromeOS casting apps, or Miracast receivers on ChromeOS. ChromeOS is not known to act as a Miracast sink; unverified.
