# Setup: sync token, Gemini key, "arrive at the dining hall" automation

## 1. Server side (one time, needs a deploy)
- Netlify site env vars: `SYNC_TOKEN` (any long random string) and `GEMINI_API_KEY`
  (free key from aistudio.google.com/apikey). Optional `GEMINI_MODEL` (default `gemini-3.5-flash-lite`).
- Deploy. The key never touches the repo or the browser.

## 2. Setup link (one time per browser)
Open `https://dining-tracker-adam.netlify.app/#t=<SYNC_TOKEN>` in Safari, then Share > Add to Home Screen.
The token rides in the `#t=` part and is saved on the device. Safari and the home-screen app
each save it once; the diary then syncs between them.

## 3. Arrive automation (one per hall, on the iPhone)
Shortcuts > Automation > + > Arrive > Choose location (the hall) > Next > Add Action "Open URLs"
with `https://dining-tracker-adam.netlify.app/?hall=leos#t=<SYNC_TOKEN>` (`epis`, `royaljacket` for the others).
Set it to Run Immediately if iOS offers that; otherwise iOS shows a notification you tap.
These labels are from memory of the Shortcuts app and unverified against your phone; Apple's
guide: support.apple.com/guide/shortcuts/travel-triggers-apd8ebfc4e8e/ios
Opening the URL lands in Safari (not the home-screen app); that's fine because the diary syncs.
