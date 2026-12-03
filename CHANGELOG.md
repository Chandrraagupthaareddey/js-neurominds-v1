# Changelog

## 2.5.0 — 2026-12-03

### Changed
- **Light theme is now the default** for every visitor (previously it followed the visitor's device, so many saw dark). The header toggle still switches light → dark → system, and a saved choice is remembered. A tiny early script prevents a dark/white flash.
- **Contact page: one card instead of two.** Address, hours, phone, email, the three actions (Call, WhatsApp, Directions) and the map now appear once, side by side; far less scrolling.

### Added
- **Publish progress in the admin.** A pill at the bottom-right shows *Publishing your change…* → *Live on the website* or *Publish failed* (with a build-log link), using the Cloudflare Pages status GitHub records for the latest change. New gateway endpoint `/api/publish-status` (signed-in users only).

### Fixed
- Change-report emails can no longer say LIVE on a timer alone: for edits with no visible text to check, LIVE now requires Cloudflare's own success signal; otherwise the email says it could not be confirmed.

## 2.4.0 — 2026-12-01

### Fixed
- **Editors could not save photos.** The admin writes uploaded images to `public-site/assets/img/`, which the gateway blocked for the editor role (403), so any edit that included a picture silently failed. Editors may now add/replace/remove images (png, jpg, webp, gif, avif) in that folder only; site code and everything else under `public-site/` stays protected. Text edits were never affected.

### Added
- **Change notifications.** After every content or image save, the owner, the editor and the maintainer receive an email with a field-by-field old → new report, a LIVE / pending / BUILD FAILED status (verified against Cloudflare and the live page) and a PDF copy; PDFs are archived in Drive and each change is logged in a Google Sheet. GitHub Action + Apps Script `ChangeNotifyService.gs`; see `docs/CHANGE_NOTIFICATIONS.md`.

## 2.3.0 — 2026-11-02

### Admin
- **Branded sign-in screen.** admin.neurominds.in now opens on a JS Neurominds screen with a single **Continue with Google** button (no "Sveltia CMS" title, no GitHub button). The button drives the CMS's existing Google OAuth flow via the gateway; the screen disappears automatically once signed in, and users with a live session never see it.
- Sign-in gateway moves to **auth.neurominds.in** (Worker custom domain in the clinic's Cloudflare account) so Google's consent screen shows the clinic's domain, and later the app name once verified.
- New transparent-background logo (`assets/brand/logo-transparent.{png,webp}`) for dark surfaces.

## 2.2.0 — 2026-11-02 — Own booking + payments (disabled by default), single CTA, compact footer
- **Own appointment booking** (Admin → Site Settings → Booking & payments): configurable slots, closed days,
  fees, texts; WhatsApp hand-off always works; optional save to Sheet + email via Apps Script `submitBooking`.
- **Payment step** with pluggable methods: UPI ID deep link (GPay/PhonePe/Paytm/BHIM), QR image, any hosted
  payment link (Razorpay/PhonePe/Paytm/Cashfree/Stripe…). Master switches keep both OFF until approved.
- Booking CTA only in header + home; compact 3-column footer; booking anchor offset; centred booking page;
  mobile doctor card layout; gateway redirects UI hits on workers.dev to admin.neurominds.in.

## 2.1.0 — 2026-11-02 — Installable apps (PWA), Google sign-in gateway, performance
- **Installable web apps**: public site (`site.webmanifest`, `sw.js`, offline page, install hint, iOS tags,
  maskable icons, app shortcuts) and admin (`admin/manifest.webmanifest`, separate icon). Free, no store.
- **Admin Gateway Worker** (`cloudflare/admin-gateway`): Google sign-in with email roles (super_admin/admin),
  single server-held GitHub token, role-based write guard, `/healthz`.
- Pre-rendered site shell on every page (CLS ≈ 0), inlined CSS, lazy fonts, 96px WebP logo, real 404 page,
  `llms.txt`, `email_off` markers (no Cloudflare email-decode script), a11y fixes (contrast, link underlines,
  heading order). Lighthouse: desktop 99/100/100/100, mobile 89–96/100/100/100.

## 2.0.0 — 2026-10-28 — Static + git-based admin
- **Content is now bundled at build time** from `/content/**.json`; the public site no longer calls Apps Script /
  Google Sheets for content (faster, works without a backend, fully indexable).
- **Admin CMS (Sveltia) at `/admin` and admin.neurominds.in**: every public element is editable — clinic details,
  menu, feature switches, floating buttons, social links, Google reviews, callback options, SEO defaults, per-page
  text, conditions, treatments, services, doctors, lab packages, articles, FAQs, testimonials. Save = commit =
  Cloudflare rebuild. See `docs/ADMIN_CMS.md`.
- **Pre-rendered detail pages** `/conditions/<slug>`, `/treatments/<slug>`, `/doctors/<slug>`, `/knowledge/<slug>`
  with JSON-LD, breadcrumbs, FAQ schema; sitemap with `lastmod`; robots.txt; clean canonical URLs; `_headers`
  (security + caching) and `_redirects` (old stub URLs).
- Content JSON migrated to proper types (booleans, arrays, FAQ objects); site accepts legacy strings too.
- Markdown rendering for articles (safe, dependency-free); callback form section on Booking (flag-gated);
  map embed support; opening hours/email in footer; legal links in footer.
- Archived (kept in repo, not deployed): `admin-ui/`, `gas-admin-cms/`. `gas-public-api/` remains for form emails.


## v1.0.0
- Initial production monorepo for JS Neurominds and Diagnostic Center.
- Premium public website (19 pages) with calm healthcare design system, smooth scroll, scroll-reveal, accessible components.
- Admin operations portal (SPA) with login, in-app RBAC simulator, dashboard + GA4 charts, callback desk (drawer + timeline + search/filter), lab desk, content review, SEO, system health, runbook with API doc cards.
- GAS Public API (11 files): cached content reads + validated callback/lab/feedback writes with LockService and non-blocking email.
- GAS Admin CMS (21 files): runSetup() provisioning, Google-only auth, server-side RBAC, audit trail, GA4 Data API analytics, BigQuery health-only check, Cloudflare deploy hook, backups.
- Two-workbook Google Sheets schema (35 tabs) with validation scripts.
- SEO static stub builder + sitemap generation.
- Strict public-GitHub safety: comprehensive .gitignore, example-only secret files, secrets confined to Script Properties / Cloudflare env.
