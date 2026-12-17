# StarShift (`starshift.tech`)

Bilingual (**English** + **Arabic RTL**) engineering studio showcase for **StarShift**, led by **Youssif Abdelfattah** (`@ymorningstar`).

## Features

- **Bilingual EN / AR Architecture (`/`, `/ar/`):** English default with 1:1 mirrored Arabic routes, `hreflang` alternates, zero forced redirects, and paired typography (`Inter` + `Midnight` + `JetBrains Mono` in EN; `IBM Plex Sans Arabic` + `Alexandria` in AR).
- **Floating Single-Item Scroll Navbar:** Collapses on desktop scroll (`scrollY > 200`) smoothly onto only the active page label, expanding cleanly on hover, alongside a persistent compact `EN / عربي` switcher pill.
- **9 Real Case Studies + Live GitHub Repo Sync:** Showcases `CodePulse`, `Voidex AI`, `OmniNote Studio`, `PayGate Lab`, `Web2MCP Forge`, `Rody Companion`, `SovereignBI`, `OmniVault`, and `CineLog Studio`.
- **Turnkey Vercel Serverless APIs (`/api/subscribe`, `/api/contact`):** Pre-wired for **Resend**, **Buttondown**, **Web3Forms**, or **Discord/Slack Webhooks** with clean `mailto:` fallback.
- **Performance & Security:** WebP media, `font-display: swap`, Speculation Rules, immutable asset caching, and HSTS / CSP / XFO headers in `vercel.json`.

## Vercel Environment Variables (Optional)

| Variable | Purpose |
|---|---|
| `RESEND_API_KEY` | Send contact briefs & subscriber alerts via Resend |
| `RESEND_AUDIENCE_ID` | Store newsletter subscribers in Resend Audiences |
| `RESEND_FROM` | Verified sender (e.g. `StarShift <hello@starshift.tech>`) |
| `CONTACT_TO_EMAIL` | Destination inbox (defaults to `hello@starshift.tech`) |
| `BUTTONDOWN_API_KEY` | Alternative newsletter provider |
| `WEB3FORMS_ACCESS_KEY` | Zero-DNS-verification alternative email relay |
| `NOTIFY_WEBHOOK_URL` | Discord / Slack webhook notification URL |
