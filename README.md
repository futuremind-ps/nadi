# Nadi · نادي 🏋️

[![CI](https://github.com/futuremind-ps/nadi/actions/workflows/ci.yml/badge.svg)](https://github.com/futuremind-ps/nadi/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-limegreen.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node-%3E%3D22.5-green.svg)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue.svg)](https://www.typescriptlang.org)

**The Arabic-first gym and club manager. Memberships, classes and check-ins without the front-desk chaos.**

Most gym software is built for card payments, English dashboards and members who never freeze, never pay in installments and never show up with a paper card. Gyms across Palestine and MENA run on cash, phone numbers, family memberships and a busy front desk. Nadi is built for that reality: an Arabic RTL dashboard for the owner, a QR member card for the desk, and a phone-and-code portal (`/member/your-slug`) where members see their plan and book classes — no accounts, no passwords.

FutureMind flagship #19 · [العربية](README.ar.md)

## Features

- **Memberships that match reality** — monthly/quarterly/annual/student plans, joining fees, **family discount** (2nd+ family member), **installments** with due dates and overdue tracking, **freeze** that pauses and extends expiry (with min/max policy), **grace period** after expiry, renewals that chain after the current end date.
- **Check-in desk** — scan the QR on the printed member card (or type the member code): active members walk in, grace-period members get a warning, frozen/expired are rejected with a clear Arabic reason. Duplicate same-day check-ins are flagged, not double-counted.
- **Classes with capacity + waitlist** — weekly recurring templates that generate dated sessions, one-off sessions, booking window (opens X days before, closes Y hours before), FIFO waitlist promotion on cancel, attendance / no-show marking.
- **Member portal** `/member/:slug` — phone + member code, no password. Own plan/expiry/balance, attendance streak, upcoming classes, book/cancel. Generic errors (no account enumeration), rate-limited, and never another member's data.
- **Churn-risk list** — every member scored from days absent + expiry proximity + overdue payments, with Arabic reasons, so you call them before they disappear.
- **Trainers & commissions** — percent of class revenue and/or per-attendee amount, monthly commission report from actually-attended bookings.
- **Body metrics** — weight log with BMI + category and trend direction per member.
- **Money, honestly** — integer minor units everywhere, MRR from active memberships, collected vs outstanding vs overdue, expiring in 7/30 days, printable QR receipts.
- **Arabic-first** — full RTL UI, Arabic-normalized search (`احمد` finds `أحمد`, ة/ه, ي/ى, diacritics, tatweel, Arabic-Indic digits), Palestinian/MENA phone normalization, CSV reports with UTF-8 BOM so Excel renders Arabic.
- **Notifications, log-only** — membership/payment/booking events are recorded through a channel abstraction. Nadi **never sends messages** and never claims to; a WhatsApp Business/SMS provider can plug into the same shape later. Audit log included.
- **Multi-tenant** — every query scoped by `gym_id`; scrypt password hashing, HS256 signed tokens.
- **PWA** — installable, black + lime identity, mobile bottom navigation, print styles for member QR cards and receipts.

## The domain engine

All business rules live in a pure, dependency-free module — [`server/src/domain.ts`](server/src/domain.ts) — unit-tested without a database or HTTP:

- Membership lifecycle derivation (`scheduled / active / frozen / grace / expired`) from dates
- Freeze planning (quota, minimum, expiry extension) and early-unfreeze day give-back
- Plan pricing with family discount; installment schedules (remainder split, month-end clamp)
- Booking-window checks, capacity decisions, FIFO waitlist promotion, occupancy
- Trainer commission (percent + per-attendee), attendance streaks (weekly current/longest)
- Churn-risk scoring with reasons, BMI/categories, weight trend
- Revenue: MRR, collected/outstanding/overdue, expiring buckets
- Arabic normalization, phone normalization, slug rules, member codes, CSV BOM

## Quickstart

Requires Node ≥ 22.5 (uses the built-in `node:sqlite`).

```bash
npm install
npm run dev        # API on :4000, web on :5173 (proxied)
```

Production:

```bash
npm run build
JWT_SECRET=$(openssl rand -hex 32) npm start   # http://localhost:4000
# or: docker compose up --build
```

## Demo

On an empty database Nadi seeds a **fully fictional** demo gym «نادي الطاقة» (slug `nadi-demo`) — invented members, plans, trainers, classes, bookings (including a full class with a waitlist), check-in history, payments and body metrics, covering active / expiring / frozen / grace / expired memberships.

- Dashboard: `demo@nadi.app` / `demo1234`
- Member portal: `/member/nadi-demo` — e.g. phone `0599111001`, code `ND-DEMO01`
- Disable with `SEED_DEMO=0`; re-seed an empty DB with `npm run seed` (idempotent).

## API

All `/api` routes except health and the portal require `Authorization: Bearer <token>`.

| Method | Route | Purpose |
|---|---|---|
| POST | `/api/auth/register` · `/login` · `/logout` | Gym owner auth (scrypt + HS256) |
| GET/PATCH | `/api/me` · `/api/gym` | Current user / gym settings & policies |
| GET/POST/PATCH/DELETE | `/api/plans` | Membership plans CRUD |
| GET/POST/PATCH/DELETE | `/api/members` (+ `/:id`, `/:id/card`, `/:id/metrics`) | Members, detail, printable QR card, body metrics |
| POST | `/api/memberships` · `/:id/renew` · `/:id/freeze` · `/:id/unfreeze` | Membership lifecycle |
| POST/GET | `/api/memberships/:id/payments` · `/api/payments` · `/api/payments/:id/receipt` | Payments, overdue list, QR receipt |
| POST/GET | `/api/checkin` · `/api/checkins/today` · `/api/checkins` | Front-desk check-in + history |
| GET/POST/PATCH/DELETE | `/api/trainers` · `/api/reports/trainers?month=` | Trainers + commission report |
| GET/POST | `/api/classes/templates` (+ `/:id/generate`) · `/api/classes/sessions` | Weekly templates → dated sessions |
| POST/GET/DELETE | `/api/classes/sessions/:id/book` · `/:id/bookings` · `/api/classes/bookings/:id` (+ `/attendance`) | Booking, waitlist, attendance/no-show |
| GET | `/api/dashboard` | Active/expiring/churn/revenue/occupancy/check-ins today |
| GET | `/api/reports/{members,payments,attendance}.csv` | CSV with UTF-8 BOM |
| GET | `/api/notifications` · `/api/audit` | Log-only notifications + audit trail |
| POST | `/api/portal/:slug/login` · `/book` · `/cancel` | Public member portal (phone + code) |
| GET | `/api/health` | Health check |

## Development

```bash
npm run typecheck   # strict TypeScript, server + client
npm test            # node:test — domain unit tests + API integration tests
npm run build       # server (tsc) + client (vite)
```

Runtime dependencies are only `react`, `react-dom`, `express` and `qrcode`. Storage is a single SQLite file (`DB_PATH`, WAL mode, versioned migrations) — back it up like any member database.

## Roadmap

- Real WhatsApp Business / SMS provider behind the existing notification channel abstraction
- Staff roles (front-desk vs owner) and per-branch support
- Freeze requests from the member portal; class packs / punch cards
- Payment-gateway integration where available; Arabic PDF invoices
- Trainer schedules and personal-training session packs

## Honest limitations

- Notifications are **log-only**: nothing is sent to members until a real provider is integrated.
- The portal's phone + code login is convenient, not strong authentication — treat the member code like a card number, and serve over HTTPS.
- Check-in QR is the member code itself (readable by any scanner); it is an identifier, not a secret.
- Single SQLite file: great for one gym / small chains, not a multi-region SaaS database.
- BMI is a rough indicator, not medical advice.

## License

MIT © FutureMind Technologies. Demo data is fictional — never commit real member data (see [CONTRIBUTING.md](CONTRIBUTING.md)).
