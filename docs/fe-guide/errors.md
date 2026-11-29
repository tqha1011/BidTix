# Errors

Every error is `application/problem+json`:

```json
{
  "title": "Conflict",
  "status": 409,
  "detail": "Some seats are unavailable",
  "instance": "/api/v1/orders",
  "code": "SEAT_UNAVAILABLE",
  "seatPublicIds": ["16504878-2cf7-4105-827a-35b4cab54268"]
}
```

- **Branch on `code`.** `detail` is English text that may change; show your own messages (the examples of
  `INVALID_REQUEST` and `TICKET_LIMIT_EXCEEDED` have a `detail` worth showing).
- **`code` can be missing.** Errors raised by the web framework have none: an unreadable body (`400`), a path or query
  value of the wrong type such as a bad UUID or an unknown `status` (`400`), an unknown route (`404`), a wrong method
  (`405`). Fall back to `status`.
- A proxy or a crash can answer something that is not JSON: handle that too.

Field errors:

```json
{ "title": "Bad Request", "status": 400, "detail": "Request is invalid", "instance": "/api/v1/auth/register",
  "code": "INVALID_REQUEST",
  "errors": [ { "field": "email", "message": "must be a well-formed email address" },
              { "field": "password", "message": "size must be between 8 and 72" } ] }
```

`errors[].field` may be a path such as `rows[0].rowLabel`. Their order is not fixed. A rule that compares several fields
gives `INVALID_REQUEST` **without** `errors`, explained in `detail`.

Extra fields:

| Field | With |
|---|---|
| `errors` | `INVALID_REQUEST` for field rules |
| `seatPublicIds` | `SEAT_UNAVAILABLE` |
| `availableQuantity` | `ZONE_SOLD_OUT` (not always) |
| `usedAt` | `TICKET_ALREADY_USED` |

## All codes

| `code` | Status | Meaning, and what the client does |
|---|---|---|
| `INVALID_REQUEST` | 400 | fix the input |
| `INVALID_MONEY_BID` | 400 | bid too low: reload the auction |
| `BID_NO_LONGER_AVAILABLE` | 400 | auction not open for bids: reload |
| `UNAUTHORIZED` | 401 | token missing or expired: refresh once, then log in (`WWW-Authenticate: Bearer`) |
| `INVALID_CREDENTIALS` | 401 | wrong login |
| `INVALID_REFRESH_TOKEN` | 401 | session over: log in |
| `FORBIDDEN` | 403 | wrong role or not the owner |
| `NOT_FOUND` | 404 | generic |
| `USER_NOTFOUND` | 404 | the token's user no longer exists: log out |
| `EVENT_NOTFOUND` | 404 | unknown, or not visible to this user |
| `VENUE_NOTFOUND` | 404 | |
| `ZONE_NOTFOUND` | 404 | |
| `ORDER_NOTFOUND` | 404 | unknown, or someone else's |
| `TICKET_NOT_FOUND` | 404 | not a ticket of this event |
| `AUCTION_NOT_FOUND` | 404 | |
| `CONFLICT` | 409 | generic clash with stored data: reload |
| `CONCURRENT_UPDATE` | 409 | changed by someone else: reload and retry |
| `IDEMPOTENCY_REQUEST_IN_PROGRESS` | 409 | wait, repeat with the same key |
| `EMAIL_ALREADY_EXISTS` | 409 | |
| `VENUE_IN_USE` | 409 | an event uses the venue |
| `ZONE_NAME_TAKEN` | 409 | |
| `EVENT_NOT_EDITABLE` | 409 | the event's status or orders forbid the change |
| `EVENT_HAS_NO_ZONES` | 409 | add a zone before publishing |
| `EVENT_NOT_ON_SALE` | 409 | outside the sale window |
| `EVENT_NOT_PUBLISHED` | 409 | auctions need a published event |
| `SEAT_UNAVAILABLE` | 409 | seat taken |
| `ZONE_SOLD_OUT` | 409 | not enough tickets |
| `TICKET_LIMIT_EXCEEDED` | 409 | per-user limit |
| `ORDER_NOT_PAYABLE` | 409 | the order can no longer be paid |
| `TICKET_ALREADY_USED` | 409 | refuse entry |
| `TICKET_CANCELLED` | 409 | refuse entry |
| `CHECK_IN_NOT_OPEN` | 409 | outside check-in hours |
| `AUCTION_NOT_CANCELLABLE` | 409 | it has bids or is over |
| `IDEMPOTENCY_KEY_REUSED` | 422 | one key, two different requests: client bug |
| `TOO_MANY_REQUESTS` | 429 | wait `Retry-After` seconds |
| `INTERNAL_ERROR` | 500 | server fault: offer to retry (with the same idempotency key) |
| `RATE_LIMITER_UNAVAILABLE` | 503 | login and registration only: try later |
