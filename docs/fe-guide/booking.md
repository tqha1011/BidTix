# Booking module: orders, tickets, check-in

Buying has two steps. **Booking** takes the stock and creates an order with a payment deadline. **Paying**
([payment.md](payment.md)) turns it into tickets. Tickets exist only for paid orders.

## Order life cycle

```
PENDING_PAYMENT --paid--> PAID --event cancelled--> CANCELLED
PENDING_PAYMENT --deadline passed, or event cancelled--> CANCELLED
```

- The deadline (`expiresAt`) is 15 minutes after booking. Show a countdown.
- A job releases expired orders about once a minute, so an order can stay `PENDING_PAYMENT` for a moment after its
  deadline. When a payment is still unconfirmed, it is kept 15 minutes longer. The customer gets no extra time to pay.
- The types also list `EXPIRED` and `REFUNDED`; the application does not set them.
- `source` is `BOOKING`, or `AUCTION` for the order of an auction winner ([auction.md](auction.md#winning)).

## Limits

- At most **5 tickets in one order**.
- At most the event's `maxTicketsPerUser` per customer, counting unpaid and paid booking tickets (auction wins do not
  count).
- There is no way to cancel an order: confirm before booking.

---

## POST /api/v1/orders

Customer. Needs `Idempotency-Key`.

| Field | Type | Rules |
|---|---|---|
| `eventPublicId` | UUID | required |
| `zonePublicId` | UUID | required, a zone of that event |
| `seatPublicIds` | UUID[] | `SEATED` zone: 1 to 5 different seats. Standing zone: leave out |
| `quantity` | integer | standing zone: 1 to 5. Seated zone: leave out |

```json
{ "eventPublicId": "bc8bdb06-...", "zonePublicId": "6a44649d-...", "seatPublicIds": ["e7ecd459-...", "16504878-..."] }
```

```json
{ "eventPublicId": "bc8bdb06-...", "zonePublicId": "5fa1dd3d-...", "quantity": 2 }
```

**201**, seated zone:

```json
{
  "orderCode": "ORDER_NR7JMZ8E42QQ",
  "status": "PENDING_PAYMENT",
  "totalAmount": 3000000,
  "currency": "VND",
  "expiresAt": "2026-11-29T15:25:30.694182435Z",
  "paidAt": null,
  "username": "Alice Nguyen",
  "eventName": "Live in Saigon 2026",
  "address": "240 Duong 3/2, District 10",
  "startsAt": "2026-12-29T15:10:29Z",
  "endsAt": "2026-12-29T18:10:29Z",
  "zoneType": "SEATED",
  "tickets": []
}
```

A standing zone answers the same fields plus `"quantity": 2`, with `"zoneType": "GENERAL_ADMISSION"`. Tell the two apart
by `zoneType`. `username` is the buyer's full name.

`tickets` is empty while the order is unpaid. If the same request is repeated after payment, each ticket is
`{ ticketPublicId, rowLabel, seatNumber }` (seated) or `{ ticketPublicId }` (standing).

| Status | `code` | When | Extra field | What to do |
|---|---|---|---|---|
| 400 | `INVALID_REQUEST` | bad or missing field, duplicate seat, more than 5, no key | `errors[]` for missing ids | fix the request |
| 403 | `FORBIDDEN` | not a customer | | |
| 404 | `EVENT_NOTFOUND` | unknown or not published | | back to the list |
| 404 | `ZONE_NOTFOUND` | not a zone of this event | | reload the event |
| 409 | `EVENT_NOT_ON_SALE` | outside the sale window | | show the window |
| 409 | `SEAT_UNAVAILABLE` | someone else got a seat | `seatPublicIds`: the lost ones | mark them taken, reload the seat map, let the user pick again |
| 409 | `ZONE_SOLD_OUT` | not enough left | `availableQuantity` (**not always present**) | offer a smaller quantity or reload |
| 409 | `TICKET_LIMIT_EXCEEDED` | over the per-user limit | | show `detail`; link to "my orders" |
| 409 | `IDEMPOTENCY_REQUEST_IN_PROGRESS` | the same request is running | | wait, repeat with the same key |
| 422 | `IDEMPOTENCY_KEY_REUSED` | key used for another request | | bug in the client: make a new key per booking |
| 429 | `TOO_MANY_REQUESTS` | rate limit | | wait `Retry-After` |

A booking either takes **all** requested seats or none. After a refusal the server may keep refusing the same seats or
quantity for about 3 seconds, so do not retry in a loop.

If the request times out, repeat it **with the same key**: you get the order that was made, not a second one.

## GET /api/v1/orders

Customer. `page`, `size`. The caller's orders, newest first.

```json
{
  "items": [
    {
      "orderCode": "ORDER_NR7JMZ8E42QQ", "source": "BOOKING", "status": "PENDING_PAYMENT",
      "totalAmount": 3000000, "currency": "VND",
      "createdAt": "2026-11-29T15:10:30.694557Z", "expiresAt": "2026-11-29T15:25:30.694182Z", "paidAt": null,
      "eventPublicId": "bc8bdb06-...", "eventTitle": "Live in Saigon 2026"
    }
  ],
  "page": 0, "size": 20, "totalElements": 1, "totalPages": 1
}
```

Show "Pay now" for `PENDING_PAYMENT` orders whose `expiresAt` is in the future.

## GET /api/v1/orders/{orderCode}

Customer, own orders only. `404 ORDER_NOTFOUND` for an unknown order or someone else's.

```json
{
  "order": { "orderCode": "ORDER_NR7JMZ8E42QQ", "...": "as in the list" },
  "items": [
    { "zonePublicId": "6a44649d-...", "zoneName": "VIP", "seatPublicId": "e7ecd459-...",
      "rowLabel": "A", "seatNumber": 1, "quantity": 1, "unitPrice": 1500000 }
  ]
}
```

A standing line has `seatPublicId`, `rowLabel` and `seatNumber` `null` and may have `quantity` above 1. `unitPrice` is
the price when the order was made.

---

## GET /api/v1/tickets

Customer. `page`, `size`. The caller's tickets, newest first.

```json
{
  "items": [
    {
      "ticketPublicId": "9e899832-56f2-44bc-acfb-1c44280c979f", "status": "VALID",
      "eventPublicId": "bc8bdb06-...", "eventTitle": "Live in Saigon 2026",
      "eventStartsAt": "2026-12-29T15:10:29Z", "zoneName": "VIP", "rowLabel": "A", "seatNumber": 2,
      "orderCode": "ORDER_NR7JMZ8E42QQ", "issuedAt": "2026-11-29T15:10:31.443869Z"
    }
  ],
  "page": 0, "size": 20, "totalElements": 2, "totalPages": 1
}
```

- **The QR code of a ticket is the string `ticketPublicId`**, nothing else. Draw it in the client.
- `status`: `VALID`, `USED` (admitted), `CANCELLED`. Show the QR only for `VALID`.
- `rowLabel` and `seatNumber` are `null` for standing tickets.

---

## Check-in

### POST /api/v1/events/{eventPublicId}/check-ins

The gate scanner. Organizer, owner of the event (there is no separate staff role).

Header `Idempotency-Key`, **one per scan**.

```json
{ "ticketPublicId": "3c1e8d34-3e19-4f7d-9185-3bf61fbd0cfa" }
```

**200**: admit this person.

```json
{
  "ticketPublicId": "3c1e8d34-3e19-4f7d-9185-3bf61fbd0cfa", "eventTitle": "Tonight", "zoneName": "Floor",
  "rowLabel": null, "seatNumber": null, "ownerName": "Bob Tran",
  "orderCode": "ORDER_W5TAZ9DDBNWE", "usedAt": "2026-11-29T15:10:31.721424Z"
}
```

| Status | `code` | Show the gate staff | Extra |
|---|---|---|---|
| 404 | `TICKET_NOT_FOUND` | not a ticket of this event | |
| 409 | `TICKET_ALREADY_USED` | refuse: used before | `usedAt` |
| 409 | `TICKET_CANCELLED` | refuse: cancelled | |
| 409 | `CHECK_IN_NOT_OPEN` | scanning is open from 2 hours before the start until the end of a published event | |
| 403 | `FORBIDDEN` | not your event | |
| 400 | `INVALID_REQUEST` | no key, or no ticket id | |

The key rule, which differs from booking:

- No answer, a timeout or `5xx`: the outcome is unknown. **Send the same ticket with the same key again.** Within 2
  minutes the server answers `200` if that scan had admitted the ticket.
- Any answer you did receive: the next scan gets a new key, even of the same ticket.
- Check the scanned text is a UUID before sending it.

---

## GET /api/v1/admin/events/{eventPublicId}/tickets

Admin. `page`, `size`, and `status` (`VALID`, `USED` or `CANCELLED`; all when left out). Oldest first.

```json
{
  "items": [
    {
      "ticketPublicId": "b02aee5d-...", "status": "VALID", "usedAt": null,
      "zonePublicId": "6a44649d-...", "zoneName": "VIP", "rowLabel": "A", "seatNumber": 1,
      "ownerPublicId": "005c056b-...", "ownerEmail": "alice@example.com",
      "orderCode": "ORDER_NR7JMZ8E42QQ", "createdAt": "2026-11-29T15:10:31.441114Z"
    }
  ],
  "page": 0, "size": 20, "totalElements": 2, "totalPages": 1
}
```

`404 EVENT_NOTFOUND`, `403 FORBIDDEN`.
