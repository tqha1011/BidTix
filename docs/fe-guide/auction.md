# Auction module

An English auction sells **one ticket**: one seat, or one standing ticket. Bids go up; the highest bid at the end wins,
if it reaches a hidden **reserve price** (when the organizer set one).

## Life cycle

```
SCHEDULED --starts--> LIVE --ends, reserve met--> AWAITING_PAYMENT --paid--> SETTLED
                      LIVE --ends, no bid or reserve not met--> FAILED
                      AWAITING_PAYMENT --nobody pays--> FAILED
SCHEDULED, or LIVE without bids --organizer--> CANCELLED      (event cancelled: any open state -> CANCELLED)
```

**Statuses lag behind the clock.** Background jobs move them:

| Moment | Status changes within | Until then |
|---|---|---|
| `startsAt` passes | about 5 seconds | still `SCHEDULED`; bids are refused |
| `endsAt` passes | about 1 minute | still `LIVE`; bids are refused |

So show "ended, closing…" when `status` is `LIVE` and `endsAt` is past, and disable bidding by both.

## The auction object

```json
{
  "publicId": "d0b8227c-9e62-47f2-b08e-ce766b8f9373",
  "eventPublicId": "bc8bdb06-1c00-4cf4-843a-37b6597df814",
  "zonePublicId": "6a44649d-ba4c-4158-a906-d04add6875c4",
  "seatPublicId": "de0abbcb-420f-4e0f-bafc-8be99a5402d3",
  "startPrice": 2000000,
  "minIncrement": 100000,
  "currentPrice": null,
  "bidCount": 0,
  "startsAt": "2026-11-29T15:10:35Z",
  "endsAt": "2026-11-29T15:11:51Z",
  "antiSnipeWindowSec": 0,
  "extensionSec": 0,
  "status": "SCHEDULED"
}
```

- `seatPublicId` is `null` for a standing ticket. `currentPrice` is `null` before the first bid.
- **Smallest accepted bid:** `currentPrice === null ? startPrice : currentPrice + minIncrement`.
- **`endsAt` can move.** A bid in the last `antiSnipeWindowSec` seconds pushes the end later by `extensionSec` seconds.
  Always count down to the latest `endsAt` you have read.
- The reserve price is never sent, and nothing says whether it has been reached.

### Showing an auction

The object holds ids only. For names:

1. `GET /events/{eventPublicId}` gives the event title and the zone's name.
2. `GET /events/{eventPublicId}/zones/{zonePublicId}/seats` gives the row and number of `seatPublicId` (seated zones).

Fetch once per event and zone and cache it; both count against the rate limit.

---

## GET /api/v1/auctions

Any logged-in user. `page`, `size`, and:

| Parameter | Meaning |
|---|---|
| `status` | one status; without it only `SCHEDULED` and `LIVE` are listed |
| `eventPublicId` | only this event's auctions (`404 EVENT_NOTFOUND` if unknown) |

Soonest ending first. **200**: a page of auction objects (without `leading`).

## GET /api/v1/auctions/{auctionPublicId}

Any logged-in user. **200**: the auction object plus `"leading": true | false`, flat in the same JSON. `404
AUCTION_NOT_FOUND`.

`leading` is true when the highest bid is **yours**. Use it to:

- show "You are leading";
- warn before a leader raises their own bid (the server allows it, which is how a leader can reach the reserve);
- after a refused retry of a bid, tell whether your bid got in.

It is not proof of having won: see [Winning](#winning).

## GET /api/v1/auctions/{auctionPublicId}/bids

Any logged-in user. `page`, `size`. Accepted bids, highest first.

```json
{ "items": [
    { "bidderName": "Bob Tran", "amount": 2200000, "placedAt": "2026-11-29T15:10:38.102571Z" },
    { "bidderName": "Alice Nguyen", "amount": 2000000, "placedAt": "2026-11-29T15:10:38.074717Z" }
  ], "page": 0, "size": 20, "totalElements": 2, "totalPages": 1 }
```

## GET /api/v1/auctions/{auctionPublicId}/leaderboard

Any logged-in user. A plain array: each bidder once with their highest bid, at most 10, highest first; `[]` with no bids.

```json
[ { "rank": 1, "bidderName": "Bob Tran", "amount": 2200000 },
  { "rank": 2, "bidderName": "Alice Nguyen", "amount": 2000000 } ]
```

Bidders are known by name only, and names need not be unique: do not use them to find "me". Use `leading`.

## POST /api/v1/auctions/{auctionPublicId}/bids

Customer. Needs `Idempotency-Key`, new for every bid.

| Field | Type | Rules |
|---|---|---|
| `amount` | integer VND | required, above 0, at least the smallest accepted bid |

```json
{ "amount": 2000000 }
```

**201**

```json
{ "bidderPublicId": "005c056b-095f-488d-bd95-75005cba0d89",
  "auctionPublicId": "d0b8227c-9e62-47f2-b08e-ce766b8f9373",
  "amount": 2000000, "username": "Alice Nguyen" }
```

The answer holds no new price or end time: **read the auction again**.

| Status | `code` | When | What to do |
|---|---|---|---|
| 400 | `INVALID_MONEY_BID` | too low, usually because someone outbid first | reload, show the new minimum |
| 400 | `BID_NO_LONGER_AVAILABLE` | not `LIVE`, or past `endsAt` | reload, disable bidding |
| 400 | `INVALID_REQUEST` | no or bad amount, no key | |
| 403 | `FORBIDDEN` | not a customer | hide the bid form for other roles |
| 404 | `AUCTION_NOT_FOUND` | | |
| 409 | `IDEMPOTENCY_REQUEST_IN_PROGRESS` | | wait, repeat with the same key |
| 422 | `IDEMPOTENCY_KEY_REUSED` | same key, other amount | new key per bid |
| 429 | `TOO_MANY_REQUESTS` | rate limit | wait `Retry-After` |

If a bid times out, repeat it with the same key. If the repeat is refused, read the auction: when `leading` is true and
the price is your amount, the bid is in.

A bid cannot be withdrawn: ask for confirmation.

## Polling

There is no push. With 18 requests a minute for everything a user does:

- poll `GET /auctions/{id}` only, every 5 seconds while `LIVE` (12 a minute), every 15 seconds or more while
  `SCHEDULED` or `AWAITING_PAYMENT`;
- fetch the leaderboard or history only when `bidCount` has changed, and read both only if both are visible;
- poll one auction at a time, never every card of a list;
- stop when the tab is hidden, and after `SETTLED`, `FAILED` or `CANCELLED`;
- on `429`, pause for `Retry-After`;
- run the countdown in the browser. There is no server-time route; the `Date` response header can correct a wrong clock.

A bid in the last seconds can be refused although the countdown still shows time: the server's clock decides.

## Winning

When the auction becomes `AWAITING_PAYMENT`, the winner gets an **order** with `source: "AUCTION"`, the winning amount,
and 15 minutes to pay. It shows up in `GET /orders`; pay it like any order ([payment.md](payment.md)).

- If the winner does not pay in time, the right to buy passes to the next highest bidder (at **their** highest bid, if it
  reaches the reserve), as a new order for them.
- So the way to know "I can buy this" is an `AUCTION` order in `PENDING_PAYMENT` in the caller's own orders, **not**
  `leading`.
- An order does not carry the auction's id. Match them by `eventPublicId` from the list, then by the order detail's
  `seatPublicId` (or `zonePublicId` for a standing ticket).
- Check "my orders" after an auction you bid on closes, and again later: a second chance can arrive after the deadline of
  the first.

---

## Managing auctions (organizer)

### POST /api/v1/auctions

Owner of a **published** event. The ticket leaves normal sale at once.

| Field | Type | Rules |
|---|---|---|
| `eventPublicId` | UUID | required |
| `zonePublicId` | UUID | required |
| `seatPublicId` | UUID | seated zone: required. Standing: leave out |
| `startPrice` | integer VND | above 0 |
| `minIncrement` | integer VND | above 0 |
| `reservePrice` | integer VND or omitted | at least `startPrice` |
| `startsAt` | time | in the future |
| `endsAt` | time | after `startsAt`, not after the event's `startsAt` |
| `antiSnipeWindowSec` | integer or omitted | 0 or more; default 60 |
| `extensionSec` | integer or omitted | 0 or more; default 60 |

**201**: the auction object, `SCHEDULED`. There is no "start now": it opens by itself at `startsAt`.

| Status | `code` | When |
|---|---|---|
| 400 | `INVALID_REQUEST` | a rule above; `detail` says which |
| 403 | `FORBIDDEN` | not your event |
| 404 | `EVENT_NOTFOUND`, `ZONE_NOTFOUND` | |
| 409 | `EVENT_NOT_PUBLISHED` | publish the event first |
| 409 | `SEAT_UNAVAILABLE` | the seat is taken or already auctioned (`seatPublicIds`) |
| 409 | `ZONE_SOLD_OUT` | no standing ticket left |

### POST /api/v1/auctions/{auctionPublicId}/cancel

Owner. No body. Only `SCHEDULED`, or `LIVE` without bids. **200**: the auction, `CANCELLED`; the ticket is on sale again.
Errors: `403 FORBIDDEN`, `404 AUCTION_NOT_FOUND`, `409 AUCTION_NOT_CANCELLABLE`.

An auction cannot be edited: cancel it and create another.
