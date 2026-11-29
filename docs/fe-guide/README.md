# BidTix front-end guide

For whoever builds the web client, a person or a coding agent. It describes the HTTP API as it behaves; the examples are
real responses of the application, recorded on 2026-11-29 (ids, times and tokens are from that run).

| File | Read it for |
|---|---|
| this file | setup, rules every request follows, endpoint index, what the API does not offer |
| [auth.md](auth.md) | register, login, refresh, logout, session handling |
| [event.md](event.md) | venues, events, ticket zones, seat maps |
| [booking.md](booking.md) | booking, orders, tickets, check-in, admin ticket list |
| [payment.md](payment.md) | paying on VNPAY and the page the customer comes back to |
| [auction.md](auction.md) | auctions, bids, leaderboard, winning and paying |
| [errors.md](errors.md) | the error format and every error code |
| [types.ts](types.ts) | TypeScript types of every request and response |

The running application also serves an OpenAPI description at `/v3/api-docs` and Swagger UI at
`/swagger-ui/index.html`. It does not describe the rules below; where the two seem to disagree, trust the application and
fix this guide.

## Read this first

Five things that break a client if missed:

1. **No CORS.** A browser page on another origin cannot call the API. Serve both from one origin: a dev proxy locally,
   a reverse proxy in production.
2. **Refresh one at a time.** The refresh token is single-use. Two refresh calls with the same cookie (two requests, two
   tabs) are treated as theft: **every session of that user is revoked**.
3. **No `Authorization` header on `/api/v1/auth/**`.** An expired or bad token there is answered `401` even on public
   routes.
4. **Tight rate limit: 15 requests at once, then 3 every 10 seconds (18 a minute) per user**, across almost all routes.
   Poll sparingly and do not fetch the same thing twice.
5. **Three `POST` routes need an `Idempotency-Key` header** (booking, paying, bidding), and check-in needs one per scan.

## Run the backend

```bash
make run-seed     # PostgreSQL and Redis start with it; an empty database is filled with sample data
```

The API is then at `http://localhost:8080`. `make run-seed` and `make run-local` turn off the cookie's `Secure` flag for
plain-http development. Sample accounts, all with password `Password123!`:

| Email | Role |
|---|---|
| `admin@bidtix.dev` | `ADMIN` |
| `organizer@bidtix.dev` | `ORGANIZER` |
| `customer1@bidtix.dev` to `customer3@bidtix.dev` | `CUSTOMER` |

Only customers can register through the API. Sample data is created only in an empty database. Paying needs VNPAY sandbox
credentials ([payment.md](payment.md#running-it-locally)).

### Dev proxy

With Vite:

```ts
// vite.config.ts
export default defineConfig({
  server: { proxy: { '/api': 'http://localhost:8080' } },
});
```

Call the API with relative paths (`/api/v1/...`). The refresh cookie is `SameSite=Strict` and limited to the path
`/api/v1/auth`, so it works only when the browser sees one origin.

## Rules for every request

**Base path** `/api/v1`. JSON in and out (`Content-Type: application/json`).

**Authentication.** Every route needs `Authorization: Bearer <accessToken>` except `/api/v1/auth/**` and the two VNPAY
routes. The access token lives 5 minutes ([auth.md](auth.md)).

**Values**

| Kind | Format |
|---|---|
| ids | UUID strings (`publicId`, `eventPublicId`, ...); orders are identified by `orderCode`, e.g. `ORDER_NR7JMZ8E42QQ` |
| money | whole VND as a JSON number (`1500000`); there are no decimals |
| time | ISO-8601 in UTC, e.g. `2026-12-29T15:10:29Z`; there may be up to 9 digits of fraction |
| empty | `null`, for example `paidAt` before payment and `seatNumber` of a standing ticket |

Send times in the same format (with `Z` or an offset).

**Pagination.** List routes take `page` (from 0, default 0) and `size` (default 20, at most 100; values outside are
corrected, not refused) and answer:

```json
{ "items": [], "page": 0, "size": 20, "totalElements": 0, "totalPages": 0 }
```

The order of each list is fixed and stated with the route; there is no sort parameter.

**Errors** are `application/problem+json`; branch on `code`, show your own text. See [errors.md](errors.md).

### Rate limits

| Who and what | Limit | Counted per |
|---|---|---|
| any route not listed below, with a token | bucket of 15, refilled by 3 every 10 s | user |
| `POST /auth/login` | 5 a minute | IP address |
| `POST /auth/register` | 3 a minute | IP address |
| `POST /events/{id}/check-ins` | bucket of 60, refilled by 10 every second | organizer |
| `GET /payments/vnpay/return` | bucket of 20, refilled by 5 every second | IP address |

Answers carry `X-RateLimit-Limit` and `X-RateLimit-Remaining`. Over the limit: `429 TOO_MANY_REQUESTS` with
`Retry-After` in seconds. Wait that long; do not retry at once.

What this means for a client:

- Cache venues and event data; load a venue once, not once per event card.
- One screen must not need more than about 10 calls.
- Poll at 5 seconds or slower, one resource at a time, and stop when the tab is hidden ([auction.md](auction.md#polling)).

### Idempotency-Key

A client-made string of 1 to 64 characters; use `crypto.randomUUID()`.

| Route | New key when | Keep the key when |
|---|---|---|
| `POST /orders` | the customer starts a new booking | retrying that booking after a timeout or `5xx` |
| `POST /orders/{orderCode}/payments` | another payment attempt (for example the page expired) | retrying the same attempt |
| `POST /auctions/{id}/bids` | every new bid | retrying a bid whose outcome is unknown |
| `POST /events/{id}/check-ins` | every scan | no answer or `5xx` for that scan |

For the first three:

- Only successful answers are stored (for 24 hours). A repeat gets the stored answer with the header
  `Idempotent-Replayed: true`. After an error the key is free again.
- The same key with another body or path: `422 IDEMPOTENCY_KEY_REUSED`.
- The first request still running: `409 IDEMPOTENCY_REQUEST_IN_PROGRESS`. Wait a second or two and repeat with the same
  key.
- Missing key: `400 INVALID_REQUEST`.
- A booking keeps its key for good: repeating it later returns that order **as it is now**, even paid or cancelled.

Check-in has its own rule ([booking.md](booking.md#check-in)).

## Roles and endpoints

`C` customer, `O` organizer, `A` admin. "any" means any logged-in user.

| Method and path (under `/api/v1`) | Who | File |
|---|---|---|
| `POST /auth/register` | public | [auth](auth.md) |
| `POST /auth/login` | public | auth |
| `POST /auth/refresh` | cookie | auth |
| `POST /auth/logout` | cookie | auth |
| `GET /venues` | any | [event](event.md) |
| `GET /venues/{publicId}` | any | event |
| `POST /venues` | A | event |
| `PUT /venues/{publicId}` | A | event |
| `DELETE /venues/{publicId}` | A | event |
| `GET /events` | any | event |
| `GET /events/mine` | O | event |
| `GET /events/{eventPublicId}` | any (drafts: owner) | event |
| `GET /events/{eventPublicId}/zones/{zonePublicId}/seats` | any (drafts: owner) | event |
| `POST /events` | O | event |
| `PUT /events/{eventPublicId}` | O, owner | event |
| `DELETE /events/{eventPublicId}` | O, owner | event |
| `POST /events/{eventPublicId}/publish` | O, owner | event |
| `POST /events/{eventPublicId}/cancel` | O, owner | event |
| `POST /events/{eventPublicId}/zones` | O, owner | event |
| `PUT /events/{eventPublicId}/zones/{zonePublicId}` | O, owner | event |
| `DELETE /events/{eventPublicId}/zones/{zonePublicId}` | O, owner | event |
| `POST /orders` | C | [booking](booking.md) |
| `GET /orders` | C | booking |
| `GET /orders/{orderCode}` | C | booking |
| `GET /tickets` | C | booking |
| `POST /events/{eventPublicId}/check-ins` | O, owner | booking |
| `GET /admin/events/{eventPublicId}/tickets` | A | booking |
| `POST /orders/{orderCode}/payments` | C | [payment](payment.md) |
| `GET /payments/vnpay/return` | public, signed | payment |
| `GET /payments/vnpay/ipn` | VNPAY only | payment |
| `GET /auctions` | any | [auction](auction.md) |
| `GET /auctions/{auctionPublicId}` | any | auction |
| `GET /auctions/{auctionPublicId}/bids` | any | auction |
| `GET /auctions/{auctionPublicId}/leaderboard` | any | auction |
| `POST /auctions` | O, owner of the event | auction |
| `POST /auctions/{auctionPublicId}/cancel` | O, owner | auction |
| `POST /auctions/{auctionPublicId}/bids` | C | auction |

A user has one role. An organizer cannot book or bid; an admin cannot manage events.

## What the API does not offer

Design around these; do not invent endpoints for them.

| Missing | Do instead |
|---|---|
| "who am I" (`/me`) or a profile | read `sub` (user id) and `roles` from the access token; the name is in the register answer (and in booking and bid answers), so keep it if you need it |
| password change or reset, creating organizers or admins | no screen for it |
| search, filters or sorting of events | the list is published events that have not started, soonest first |
| images for events or venues | use placeholders |
| venue, zone or event names inside other answers | an event gives `venuePublicId` only; an auction gives ids only ([auction.md](auction.md#showing-an-auction)) |
| cancelling an order | an unpaid order is released after its deadline |
| an organizer's view of sales | ticket lists are for admins only |
| an admin's list of all events | admins see the same published list as everyone |
| WebSocket or server push | polling |
| uploading anything | all bodies are JSON |

## Suggested screens

| Role | Screen | Calls |
|---|---|---|
| everyone | login, register | `auth` |
| any | event list, event detail, seat map | `GET /events`, `GET /events/{id}`, `GET .../seats`, `GET /venues/{id}` |
| customer | booking, payment, return page | `POST /orders`, `POST .../payments`, `GET /payments/vnpay/return` |
| customer | my orders, my tickets with QR codes | `GET /orders`, `GET /tickets` |
| any | auction list and auction room | `auction` routes |
| organizer | my events, event editor with zones, publish, cancel, create auction | `event`, `auction` |
| organizer | gate scanner | `POST .../check-ins` |
| admin | venues, tickets of an event | `venues`, `admin` |
