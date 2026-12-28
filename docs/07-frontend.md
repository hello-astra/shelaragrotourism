# 7. Front-end Applications

Two independent Vite + React 19 + TypeScript + Tailwind CSS v4 applications. Server state uses TanStack Query (caching, background refetch, mutation invalidation); client state (session, booking draft, UI preferences) uses Zustand. Forms use react-hook-form + zod.

## 7.1 Guest website (`apps/web`)

| Route | Purpose | Auth |
|---|---|---|
| `/` | Hero banners, introduction, availability search widget, featured rooms, facilities & amenities, offers, testimonials, location map | public |
| `/rooms` | Search & filter (dates, guests, category, budget) with live availability and stay price per category | public |
| `/rooms/:slug` | Gallery, description, specifications, amenities, occupancy, date-specific availability and price | public |
| `/book` | Checkout: selected rooms (held for N minutes, countdown), guest details, coupon, payment method (pay at hotel / UPI), price breakdown, confirmation | public (guest details required) |
| `/booking/:ref` | Confirmation & booking detail: reference, stay, price breakdown, payment instructions (UPI QR), submit UPI reference, request cancellation | owner or lookup token |
| `/find-booking` | Look up a booking with reference + email/phone | public |
| `/account/bookings`, `/account/bookings/:id` | Booking history | guest login |
| `/login`, `/register`, `/forgot-password`, `/reset-password` | Accounts | public |
| `/faq`, `/contact`, `/feedback` | Content, enquiries, feedback | public |

Preview mode: `/?previewToken=…` (issued by the admin "Preview" button) renders unpublished draft content with a visible banner.

**FAQ assistant** (`components/chat/FaqChatbot.tsx`, mounted in the layout, loaded as its own chunk): a floating chat button (raised above the mobile booking bar) opens a panel, a bottom sheet on phones. On first open it fetches `GET /chat/welcome` for the greeting and quick-reply buttons; questions go to `POST /chat/ask`. Replies show the related questions as tappable chips and, where one fits, a link to the page with the details; the fallback links to the contact page. The latest question is scrolled to the top of the panel so its answer is read from the first line, and a "More below" button shows while part of it is out of view. The conversation persists across page changes. Answers are deterministic: the FAQs first (local NLP → MongoDB text search → fuzzy search, plus a coverage check that keeps unrelated questions from being answered; see `bot-engine.service.ts`), then the website's own data (`site-answers.ts`): address, prices, rooms, check-in times, payment, cancellation, offers, facilities and house rules, read at the moment of asking. Topics are recognised by their words, including common typos and Hinglish (`topic-matcher.ts`). When the website says nothing on a topic, such as parking, the assistant says so and gives the hotel's number instead of guessing; adding an FAQ or an amenity in the admin fixes that. The website only; the admin has no chat widget.

### Visual language — "quiet luxury"

* **Typography**: *Cormorant Garamond* (display, headings) + *Manrope* (UI and body). The hotel’s name, and only the name, is set in *Allura* (`font-script`), the lettering of the logo; the admin does the same. Generous line-height, small-caps eyebrow labels with letter-spacing.
* **Palette**: ivory `#FAF7F2` background, ink `#1C1A17` text, brass `#A8844F` accent, deep forest `#24382F` for dark sections, stone neutrals for borders.
* **Imagery-led layouts**: full-bleed hero with slow cross-fade, 4:5 and 3:2 image ratios, subtle zoom on hover.
* **Motion**: 300–600 ms ease-out fades and rises on scroll (respecting `prefers-reduced-motion`), header that turns solid on scroll, sticky booking bar on mobile.
* **Booking UX**: one-column checkout, persistent summary card, hold countdown, inline validation, no account required.

## 7.2 Admin dashboard (`apps/admin`)

| Route | Module | Permission |
|---|---|---|
| `/login` | Staff sign-in | — |
| `/` | Overview: KPIs, room status, today's arrivals/departures, revenue charts, recent activity (live) | `dashboard:view` |
| `/bookings` | Server-side filtered/paginated list, export CSV/XLSX | `bookings:read` |
| `/bookings/new` | Manual booking wizard (availability → rooms → guest → pricing/discount → initial payment) | `bookings:create` |
| `/bookings/:id` | Detail: stay, rooms & allocation, modify dates, add/remove rooms, payments ledger, status actions, cancellation, remarks, audit timeline | `bookings:read` (+ action perms) |
| `/bookings/:id/invoice` | Print-optimised invoice | `bookings:read` |
| `/front-desk` | Room board for a date: occupied / reserved / available / blocked, housekeeping | `rooms:read` |
| `/payments` | Payment transactions, pending UPI verifications | `payments:read` |
| `/register` | Excel-style booking register with monthly totals and export | `finance:read` |
| `/reports` | Monthly financial summary, date-range breakdowns, exports, legacy Excel import | `finance:read` |
| `/analytics` | Occupancy, ADR, RevPAR, sources, collections, cancellations, category performance | `analytics:read` |
| `/rooms`, `/rooms/categories/:id`, `/rooms/blocks` | Categories, rooms, photos, blocks | `rooms:manage` |
| `/inventory` | Category × date grid with availability, stop-sell and min-stay controls | `inventory:read` |
| `/pricing` | Base prices, rate rules, rate calendar preview, channel markups | `pricing:manage` |
| `/promotions` | Offers and coupons | `promotions:manage` |
| `/channels`, `/channels/:id` | Connections, mappings, sync status, logs, inbound events, manual sync | `channels:read` |
| `/content/*` | Site settings & branding, banners, gallery, blog, testimonials, FAQs, feedback, enquiries, SEO, preview/publish | `content:manage` |
| `/users`, `/roles` | Staff accounts, roles and permissions | `users:manage` / `roles:manage` |
| `/audit` | Audit log explorer | `audit:read` |
| `/notifications` | Outbox status, retries | `notifications:read` |
| `/settings` | Hotel, booking, cancellation, payment, finance and tax rules | `settings:manage` |

The sidebar only lists modules the user holds permissions for — but every action is enforced again by the API.

### Visual language — "operational clarity"

* *Inter* for everything; tabular numerals in tables and KPIs.
* Slate neutrals with a single indigo accent; semantic colours reserved for status (emerald = paid/available, amber = pending/partial, rose = cancelled/overdue, sky = checked-in).
* Dense but calm tables (40 px rows, sticky headers, right-aligned money), cards with 1 px borders, no heavy shadows.
* Every destructive action confirms; every async action shows progress and a toast; every list has empty, loading and error states.
* Live updates via Socket.IO invalidate the relevant TanStack Query caches (new booking, payment, inventory change).
