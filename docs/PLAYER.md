# Screen player (`/player`) and provider limitations

## Running a screen

Open `https://<your-domain>/player/` in a modern browser on the display. The player shows a pairing code and QR code. Pair it from **All Screens → Pair screen**, then press **Allow** on the display.

Credentials are stored in the browser's localStorage. Clearing site data un-pairs the screen; revoking it in the dashboard does the same remotely.

Optional URL parameters:
* `?orientation=portrait`: rotate the stage for portrait-mounted displays.
* `?testAdapter=1`: **development/test builds only** (see below).

## Kiosk mode and autoplay

Browsers block autoplay with sound. Broadcasts start **muted by default**, which browsers allow. To play with sound unattended, use kiosk mode with an autoplay policy:

| Device | Suggested launch |
|---|---|
| Windows / Linux / Raspberry Pi (Chromium) | `chromium --kiosk --autoplay-policy=no-user-gesture-required --noerrdialogs --disable-session-crashed-bubble https://<domain>/player/` |
| Chrome / Edge managed devices | Policy `AutoplayAllowlist` with your domain, kiosk app or full-screen start |
| ChromeOS | Kiosk app or managed guest session with `AutoplayAllowlist` |
| Android tablet / Android TV | Fully Kiosk Browser or a WebView wrapper with `setMediaPlaybackRequiresUserGesture(false)` |
| Smart TV browsers (Tizen, webOS) | Use the built-in browser if it supports the YouTube IFrame API; otherwise an HDMI stick (Android TV / ChromeOS) is recommended |

If autoplay is still blocked, the player mutes and retries, then shows **Tap to start playback** and reports `AUTOPLAY_BLOCKED` to the dashboard.

The player requests a screen wake lock where supported and hides the cursor.

## Offline behaviour

* Losing the control-plane connection never stops content that is already playing (the video streams from the provider).
* The status pill shows **Offline, playback continues** and the player reconnects with randomized backoff.
* After reconnecting it receives its current assignment; ended broadcasts are stopped, never restarted.

## Recovery behaviour

| Situation | What the player does |
|---|---|
| Transient player error (`HTML5_ERROR`, `PROVIDER_LOAD_FAILED`, `UNKNOWN`) | Retries the same item up to 3 times with backoff (2 s, 4 s, 8 s) |
| Item cannot play (`EMBED_DISABLED`, `VIDEO_UNAVAILABLE`, retries used up) in a playlist | Skips to the next item (each item is tried once per round) |
| Nothing left to try and the broadcast has fallback content | Switches to the fallback video and loops it; the dashboard shows **Showing fallback content** |
| Fallback also fails | Shows "This video cannot play here" and reports the error as final |
| Player says PLAYING but the position has not moved for 30 s | Reloads the current item at the same position |
| Playlist item ends | Loads the next item; after the last, starts again if the playlist loops, otherwise reports `ENDED` |

The status pill shows the playlist position ("Item 2 of 5") and "Fallback content" when relevant.

## Provider support and limitations

| Provider | Status | Notes |
|---|---|---|
| YouTube | **Available** | Official IFrame Player API. YouTube branding and ads are shown as YouTube requires. Private, removed, age-restricted and embed-disabled videos cannot play (reported as `VIDEO_UNAVAILABLE` or `EMBED_DISABLED`). Region-restricted videos fail on screens in blocked countries. Live streams can't be seeked beyond the live window. YouTube's terms apply to public-display use; confirm your use case is permitted. |
| Vimeo | Not built (needs an adapter) | Official Player SDK; owner privacy settings may block embedding. |
| Facebook Video | Not built (needs an adapter) | Official embedded video player; public videos only. |
| Direct MP4 / HLS / DASH | Not built (needs an adapter) | Only for media you own or are licensed to stream, non-DRM, over HTTPS. |
| TikTok, Instagram, X | Restricted | Their embeds expose no remote playback-control API, so the app refuses to broadcast them and says why. |

ScreenCast never downloads videos, extracts hidden stream URLs, bypasses DRM, geo, age or login restrictions, removes branding or ads, or generates artificial views.

## Metadata and credentials

* YouTube metadata uses the public oEmbed endpoint (no key).
* Optional `YOUTUBE_API_KEY` (YouTube Data API v3, `videos.list`) adds duration, live status, region restrictions and age-restriction detection. Create it in Google Cloud Console and restrict it to the YouTube Data API. Quota: 1 unit per validation.

## Test adapter (development only)

`TestPatternAdapter` simulates a player with a moving test pattern so the control plane can be tested without contacting any provider. It is clearly labelled on screen and only available in dev builds or builds made with `VITE_ENABLE_TEST_ADAPTER=true`. Keep it disabled in production.

Test-only URL options: `?testAdapter=1` turns it on, `&testDuration=4` makes every simulated video end after 4 seconds (to exercise playlists), and `&testFail=<videoId>,…` simulates an embed-disabled error for those ids (to exercise fallback content).
