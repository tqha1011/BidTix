# Event module: venues, events, zones, seats

An **event** takes place at a **venue** and has ticket **zones**. A `SEATED` zone has numbered **seats**; a
`GENERAL_ADMISSION` (standing) zone only counts how many tickets are left.

## Event life cycle

```
DRAFT --publish--> PUBLISHED --cancel (more than 3 days before the start)--> CANCELLED
```

| Status | Who sees it | What the owner may change |
|---|---|---|
| `DRAFT` | the owner only; everyone else gets `404` | everything, zones included; may delete it |
| `PUBLISHED` | everyone logged in | title and description; may cancel |
| `CANCELLED` | the owner only | nothing |

`COMPLETED` exists in the type but the application never sets it. An event that has ended stays `PUBLISHED`.

Because a cancelled event answers `404` to customers, a link from an old order or ticket to its event page can fail: show
what the order or ticket itself says and a "this event is no longer available" page.

---

## Venues

```json
{ "publicId": "e85db8cd-5d1a-406b-abf1-398ee63568ad", "name": "Hoa Binh Theatre",
  "address": "240 Duong 3/2, District 10", "city": "Ho Chi Minh City" }
```

### GET /api/v1/venues

Any logged-in user. `page`, `size`. Ordered by name. **200**: a page of venues.

### GET /api/v1/venues/{publicId}

Any logged-in user. **200**: a venue. `404 VENUE_NOTFOUND`.

### POST /api/v1/venues, PUT /api/v1/venues/{publicId}

Admin. The body is the same for both and replaces all fields.

| Field | Type | Rules |
|---|---|---|
| `name` | string | required, at most 200 |
| `address` | string | required, at most 500 |
| `city` | string | required, at most 100 |

**201** (`POST`) or **200** (`PUT`): the venue. Errors: `400 INVALID_REQUEST`, `403 FORBIDDEN`, `404 VENUE_NOTFOUND`
(`PUT`).

### DELETE /api/v1/venues/{publicId}

Admin. **204**. Errors: `404 VENUE_NOTFOUND`, `409 VENUE_IN_USE` (an event uses it, whatever its status).

---

## Reading events

An **event object**:

```json
{
  "publicId": "bc8bdb06-1c00-4cf4-843a-37b6597df814",
  "venuePublicId": "e85db8cd-5d1a-406b-abf1-398ee63568ad",
  "title": "Live in Saigon",
  "description": "An evening of live music.",
  "startsAt": "2026-12-29T15:10:29Z",
  "endsAt": "2026-12-29T18:10:29Z",
  "saleStartsAt": "2026-11-28T15:10:29Z",
  "saleEndsAt": "2026-12-28T15:10:29Z",
  "maxTicketsPerUser": 4,
  "status": "PUBLISHED"
}
```

`description` may be `null`. Tickets are on sale from `saleStartsAt` until before `saleEndsAt`: decide from these two
whether to enable the buy button, show a countdown before, and "sales closed" after.

### GET /api/v1/events

Any logged-in user. `page`, `size`. Only `PUBLISHED` events whose `startsAt` is in the future, soonest first.
**200**: a page of event objects.

### GET /api/v1/events/mine

Organizer. `page`, `size`. The caller's own events in every status, newest first.

### GET /api/v1/events/{eventPublicId}

Any logged-in user; a draft or cancelled event only its owner.

**200**

```json
{
  "event": { "publicId": "bc8bdb06-...", "title": "Live in Saigon 2026", "...": "an event object" },
  "zones": [
    { "publicId": "6a44649d-...", "name": "VIP", "zoneType": "SEATED", "price": 1500000, "capacity": 12, "available": 12 },
    { "publicId": "5fa1dd3d-...", "name": "Standing", "zoneType": "GENERAL_ADMISSION", "price": 550000, "capacity": 120, "available": 120 }
  ]
}
```

Zones come in the order they were created. `available` is what could be bought **when this was read**: a hint. Only the
booking decides. `404 EVENT_NOTFOUND`.

### GET /api/v1/events/{eventPublicId}/zones/{zonePublicId}/seats

Same visibility as the event. **200**: every seat of the zone, ordered by `rowLabel`, then `seatNumber`. Not paged; a
zone can hold thousands of seats, so render with that in mind.

```json
[
  { "publicId": "e7ecd459-3d10-409f-b9d1-dc24510f905f", "rowLabel": "A", "seatNumber": 1, "status": "AVAILABLE" },
  { "publicId": "16504878-2cf7-4105-827a-35b4cab54268", "rowLabel": "A", "seatNumber": 2, "status": "AVAILABLE" }
]
```

| `status` | Show as | Can be booked |
|---|---|---|
| `AVAILABLE` | free | yes |
| `HELD` | taken, waiting for payment (may become free again) | no |
| `SOLD` | sold | no |
| `RESERVED_FOR_AUCTION` | in an auction | no |

`rowLabel` is text; it sorts as text (`"10"` before `"2"`), so sort again if rows are numbers.

| Status | `code` | When |
|---|---|---|
| 400 | `INVALID_REQUEST` | the zone is `GENERAL_ADMISSION` |
| 404 | `EVENT_NOTFOUND` | unknown event, or not visible to the caller |
| 404 | `ZONE_NOTFOUND` | the event has no such zone |

---

## Managing events (organizer)

Every route here: `403 FORBIDDEN` for another organizer's event, `404 EVENT_NOTFOUND` for an unknown one.
`409 CONCURRENT_UPDATE` can answer a change that collided with another: reload and let the user try again.

### POST /api/v1/events

| Field | Type | Rules |
|---|---|---|
| `venuePublicId` | UUID | required, an existing venue |
| `title` | string | required, at most 200 |
| `description` | string or null | at most 10,000 |
| `startsAt` | time | required |
| `endsAt` | time | required, after `startsAt` |
| `saleStartsAt` | time | required |
| `saleEndsAt` | time | required, after `saleStartsAt` and **not after `startsAt`** |
| `maxTicketsPerUser` | integer or omitted | 1 to 100; default 4 |

**201**: the event object, `status` `DRAFT`.

Errors: `400 INVALID_REQUEST` (field rules in `errors[]`; time rules in `detail`, for example
`endsAt must be after startsAt`), `404 VENUE_NOTFOUND`.

### PUT /api/v1/events/{eventPublicId}

Replaces the event; send **all** fields of `POST` (`maxTicketsPerUser` may be left out to keep it).

- Draft: anything may change.
- Published: only `title` and `description`. Send the other values exactly as read.

**200**: the event object. Errors: `400 INVALID_REQUEST`, `404 VENUE_NOTFOUND`, `409 EVENT_NOT_EDITABLE`.

### DELETE /api/v1/events/{eventPublicId}

Drafts only, with their zones and seats. **204**. `409 EVENT_NOT_EDITABLE` when it is not a draft or already has orders.

### POST /api/v1/events/{eventPublicId}/publish

No body. **200**: the event, `PUBLISHED`. There is no way back to draft.

| Status | `code` | When |
|---|---|---|
| 409 | `EVENT_HAS_NO_ZONES` | add a zone first |
| 409 | `EVENT_NOT_EDITABLE` | it is not a draft |

Nothing stops publishing an event whose start is in the past; it would not appear in the list. Warn in the form.

### POST /api/v1/events/{eventPublicId}/cancel

No body. Only a published event that starts **more than 3 days** from now. **200**: the event, `CANCELLED`.
`409 EVENT_NOT_EDITABLE` otherwise.

The answer comes at once; within seconds background jobs cancel open auctions and unpaid orders, and cancel paid orders
and their tickets, marking the money for refund. This cannot be undone: ask for confirmation.

---

## Zones (organizer, drafts only)

All three answer `409 EVENT_NOT_EDITABLE` once the event is not a draft.

### POST /api/v1/events/{eventPublicId}/zones

| Field | Type | Rules |
|---|---|---|
| `name` | string | required, at most 100, unique in the event |
| `zoneType` | `SEATED` or `GENERAL_ADMISSION` | required, never changes afterwards |
| `price` | integer VND | above 0 |
| `capacity` | integer | standing: required, above 0. Seated: leave out |
| `rows` | array | seated: required, 1 to 100 entries. Standing: leave out |
| `rows[].rowLabel` | string | required, at most 10, each label once |
| `rows[].fromSeat`, `rows[].toSeat` | integer | from 1; both included; `toSeat >= fromSeat` |

At most 10,000 seats per zone.

```json
{ "name": "VIP", "zoneType": "SEATED", "price": 1500000,
  "rows": [ { "rowLabel": "A", "fromSeat": 1, "toSeat": 6 }, { "rowLabel": "B", "fromSeat": 1, "toSeat": 6 } ] }
```

```json
{ "name": "Standing", "zoneType": "GENERAL_ADMISSION", "price": 500000, "capacity": 100 }
```

**201**

```json
{ "publicId": "6a44649d-ba4c-4158-a906-d04add6875c4", "name": "VIP", "zoneType": "SEATED",
  "price": 1500000, "capacity": 12, "seatCount": 12 }
```

`seatCount` is 0 for a standing zone. Errors: `400 INVALID_REQUEST`, `409 ZONE_NAME_TAKEN`.

### PUT /api/v1/events/{eventPublicId}/zones/{zonePublicId}

| Field | Type | Rules |
|---|---|---|
| `name` | string | required, at most 100 |
| `price` | integer VND | above 0 |
| `capacity` | integer or omitted | standing: may change, never below the tickets already taken. Seated: leave out (delete the zone and create it again) |

**200**: a zone as above. Errors: `400 INVALID_REQUEST`, `404 ZONE_NOTFOUND`, `409 ZONE_NAME_TAKEN`.

### DELETE /api/v1/events/{eventPublicId}/zones/{zonePublicId}

**204**. Errors: `404 ZONE_NOTFOUND`, `409 EVENT_NOT_EDITABLE` (also when the zone has orders).
