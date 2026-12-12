# Flightlight

Family flight price tracker on Cloudflare Workers. Shows a departure by return date grid of round-trip fares (e.g. YYT to DEL), keeps price history, and emails alerts when fares hit each member's price.

**Live app:** [flightlight.pranavarora.dev](https://flightlight.pranavarora.dev)

## Features

- **Price grid dashboard**: departure dates as rows, return dates as columns, the cheapest round-trip fare in each cell, color-coded from cheap to expensive
- Click any cell for its price history, live itinerary (airline, stops, path) and Google Flights links
- Per-user trip: origin, destination, departure and return windows (up to 31 days each), min days away, stops each way
- Optional split tickets via a hub (for YYT: YYZ or YUL), shown separately and flagged as self-transfer
- Alerts: email when any fare is at or below your price, or when your best fare drops by a set percent
- Family members on the same route share one grid, so their searches are only paid for once
- Invite-code signup, magic-link login (Resend)
- Daily cron; each user's checks run every N days; SerpApi searches are budgeted to last the month

## Stack

| Component | Purpose |
|-----------|---------|
| Cloudflare Workers + Hono | HTTP API and server-rendered JSX UI (HTMX for the cell panel) |
| D1 | Users, sessions, magic links, price grid history, fare details |
| KV | Last check times, row/hub rotation, alert state, run lock, SerpApi usage cache |
| SerpApi Google Flights Calendar + Flights | Grid prices and live itineraries |
| Resend | Magic-link login + deal alert emails |
| Cron (`0 14 * * *` UTC) | Daily wake-up; actual search runs only when the interval gate allows |

## Quick start

```bash
git clone https://github.com/pranavarora1895/flightlight.git
cd flightlight
npm install
npm run types
cp .dev.vars.example .dev.vars
# Fill in secrets in .dev.vars
npm run db:migrate
npm run dev
```

Open `http://localhost:8787`. New users need the family invite code; returning users only need their email.

## Secrets

Set locally in `.dev.vars` (never commit this file) or in production:

```bash
npx wrangler secret bulk .dev.vars
```

| Secret | Purpose |
|--------|---------|
| `SERPAPI_KEY` | Serpapi Google Flights API key |
| `RESEND_API_KEY` | Resend API key |
| `INVITE_CODE` | Shared family signup code |
| `SESSION_SECRET` | Random string for signing session cookies |

Verify `flights@pranavarora.dev` as a sender in [Resend](https://resend.com/domains) for domain `pranavarora.dev`.

**Note:** If you rename the Worker in `wrangler.jsonc`, secrets do not carry over — run `wrangler secret bulk .dev.vars` again on the new worker name.

## Deploy

```bash
npm run db:migrate
npm run deploy
```

Production URL: **https://flightlight.pranavarora.dev**

## HTTP routes

| Route | Description |
|-------|-------------|
| `GET /` | Login page |
| `POST /auth/login` | Request magic link |
| `GET /auth/verify` | Complete sign-in |
| `GET /dashboard?view=direct\|best` | Price grid, settings, family schedule |
| `GET /cell?dep=&ret=&mode=` | Fare details panel (HTMX partial) |
| `POST /cell/verify` | Live Google Flights search for one cell (1 search) |
| `POST /settings` | Save trip and alert settings |
| `POST /run` | Check prices now for your route |
| `GET /health` | Health check |

## How searching works

Flightlight uses SerpApi's [Google Flights Calendar](https://serpapi.com/google-flights-calendar-api) engine.
One calendar search with `fixed_outbound_date=true` returns a round-trip price for **every return date** from one departure date, so one search fills a whole grid row.

Each run, per route group:

1. **Grid rows**: one calendar search per departure date (up to 16). If the window has more days than the budget allows, rows are sampled and the sample rotates each run so every day gets refreshed.
2. **Live details**: the 3 cheapest valid cells get a full `google_flights` search for airline, outbound stops, path and a booking link.
3. **Split tickets** (optional): one-way calendars for origin to hub (day before) and hub to origin (day after), plus calendar rows from the hub. Cell price = both domestic fares + the hub round trip.
4. **Alerts** for each user on the route, then old history (over 60 days) is pruned.

Stops are "each way", matching Google Flights filters: nonstop, up to 1, up to 2, or any.

### Search budget

The app reads real usage from SerpApi's free `account.json` endpoint (falls back to a self-tracked counter). Remaining searches, minus a reserve of 10 for manual "Get live details" clicks, are spread across the automatic runs still expected this month. On the free plan (250/month) a single route checked every 3 days gets roughly 25 to 35 searches per run. With split tickets on, about 40% of the rows go to the split grid.

### Admin

`ADMIN_EMAIL` (in `wrangler.jsonc`) is the one account with admin controls on the dashboard:
- **Pause all searches:** a master switch that stops every SerpApi search, manual and automatic, for everyone.
- **Per person:** pause or resume someone's automatic checks, or disable an account. A disabled account is signed out, can't sign in, and doesn't run searches.

Everyone else gets a 403 from `/admin/*` and only sees active family members in the schedule.

### Airports

`src/data/airports.json` holds every airport with an IATA code and scheduled service, about 4,000 of them, from [OurAirports](https://ourairports.com/data/), which is public domain. It's bundled with the Worker, so searching costs nothing and needs no API. The From and To fields search it by city, airport name, code or country. To refresh it, run `python scripts/build-airports.py`.

### Guardrails

- **Hard SerpApi cap.** Every search goes through a budget set from the live SerpApi balance (`account.json`, which is free). A run can never send more searches than are left, and the last 10 are kept for live details. When fewer than 14 are left, price checks are blocked with a red banner; at 0, live details are blocked too.
- **Automatic checks need an end date.** Pick the last day to check, at most 180 days ahead and no later than your last departure day. After that the cron skips you and the dashboard says checks ended.
- **Manual check cooldown.** "Check prices now" works once every 6 hours per route.

### Storage

| Store | Contents |
|-------|----------|
| D1 `price_points` | One row per grid cell per day checked (history for sparklines and change since last check) |
| D1 `fare_details` | Latest live itinerary per cell |
| KV | Per-user last check time, row and hub rotation, alert state, run lock, cached SerpApi usage |

## Project layout

```
src/
  index.tsx        # Hono routes
  tracker.ts       # Run orchestration, search budget, alerts
  serpapi.ts       # SerpApi calendar + flights client, account usage
  routes.ts        # Route groups shared by family members
  dates.ts         # Date windows, sampling, validation
  db.ts            # D1 queries (users, auth, price grid)
  schedule.ts      # Per-user check interval and next check time
  quota.ts         # SerpApi usage status
  email.ts         # Magic link + alert emails
  views/           # Hono JSX views (layout, dashboard grid, cell panel)
migrations/        # D1 schema
```

## Family onboarding

1. Deploy the Worker and set secrets (`wrangler secret bulk .dev.vars`).
2. Share the app URL and `INVITE_CODE` with family.
3. Each person signs in with their email; alerts go to that address.
4. Each person sets their route, dates, stops and alert price on the dashboard.

## Logs

```bash
npm run tail
```

Each run logs the rows searched, prices saved, live detail checks, alerts and searches used.

## Copyright

© 2027 Pranav Arora ([pranavarora.dev](https://pranavarora.dev)). All rights reserved.
