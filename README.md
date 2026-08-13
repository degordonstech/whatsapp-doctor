# whatsapp-doctor

Find out why your WhatsApp Cloud API webhook returns 200 and delivers nothing.

I built this after losing days to a webhook that was, as far as I could tell, working. It answered Meta's verification. It returned 200 to every request I sent it. Messages arrived on the phone. Nothing reached my server. The dashboard showed no errors, because from Meta's side there were none to show.

There were two causes, and neither is visible from a browser. This tool checks for both, along with the handful of other things that fail quietly on Cloud API.

## Install

Nothing to install:

```
npx whatsapp-doctor
```

Or keep it around:

```
npm install -g whatsapp-doctor
```

Needs Node 18 or newer. No dependencies.

## Use

Inside a project that already has WhatsApp credentials in `.env.local` or `.env`, run it with no arguments:

```
npx whatsapp-doctor
```

It reads the usual names (`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_VERIFY_TOKEN`). Anything you would rather pass directly:

```
npx whatsapp-doctor \
  --token EAAxxxx \
  --phone-number-id 123456789 \
  --waba-id 987654321 \
  --callback-url https://example.com/api/webhook \
  --verify-token my-verify-token
```

`--json` for machine readable output, `--verbose` to see the raw data behind each check. Exit code is 1 if anything failed, so it drops into CI.

## What it checks

**The access token.** Whether it is valid, whether it holds `whatsapp_business_messaging` and `whatsapp_business_management`, and whether it expires. That last one catches the most common first-week mistake: the token on the app dashboard is temporary and dies in about 24 hours, and when it does, sends fail with an error that reads like the number was disconnected.

**The phone number.** Verification status, quality rating, connection status, and `platform_type`. A number that never made it onto Cloud API answers every configuration read correctly and then refuses to send, and the error says nothing about the platform.

**Send readiness.** Meta's own `health_status`, which walks the whole chain (business, WhatsApp Business Account, phone number) and reports which link is blocking. Most people never find this endpoint and debug by sending test messages instead.

**The webhook subscription.** Whether any app is subscribed to your WhatsApp Business Account, and whether it is *your* app. This is the single most common cause of a silent webhook. Setting a callback URL in the App Dashboard only tells Meta where to deliver. Until you `POST /{waba-id}/subscribed_apps`, no message event is ever sent, and nothing anywhere reports a problem.

**Message templates.** How many are approved, rejected, or paused. A paused template is refused at send time with an error about the message rather than the template, so people go looking in the wrong place.

**The callback URL, probed the way Meta calls it.** This is the part worth having.

- **Redirects.** Webhook senders do not follow them. If your apex domain redirects to `www`, or http to https, or a trailing slash gets added, the POST dies at the 301 or 307 and is never replayed to the target. In a browser you see a working endpoint, because your browser follows the redirect for you. This tool sends with redirects unfollowed and reports exactly what Meta would see.
- **Bot protection.** A CDN or WAF in front of your app can allow your curl from a laptop and block the identical POST arriving from a datacenter, judged on IP reputation and TLS fingerprint. You test it, it works, and you conclude the problem is on Meta's end. When the tool sees a rejection with CDN headers on it, it says so and tells you where to confirm it in that CDN's own logs.
- **The verification handshake**, including the case where you return 200 but wrap `hub.challenge` in JSON. Meta compares it byte for byte.
- **Slow responses**, which are recorded as failed deliveries and eventually turn the subscription off.

Every failure prints the fix, not just the symptom.

## What it does not do

It never sends a WhatsApp message, so running it costs nothing and cannot annoy a customer. It only reads configuration and probes your own callback URL.

It cannot tell you whether a specific customer's 24-hour window is open. Meta exposes no endpoint for that; it is something only your own message log knows.

Tokens are redacted from all output, including `--json` and `--verbose`.

## Tests

```
npm test
```

Runs fully offline against a fake Graph API. No credentials, no network.

## Licence

MIT. Use it, change it, ship it.
