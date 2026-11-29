# Payment module (VNPAY)

The customer pays on VNPAY's page, not in the client. **Only the server decides whether an order is paid**: VNPAY tells
the server directly (the IPN callback). What the browser brings back is for display.

## The flow

```
1. POST /orders/{orderCode}/payments        -> { paymentUrl }
2. window.location.assign(paymentUrl)          the customer pays on VNPAY
3. VNPAY -> server: IPN                        the order becomes PAID and tickets are issued
4. VNPAY -> browser: redirect to the return URL with vnp_... parameters
5. return page: GET /payments/vnpay/return?<those parameters>, then poll the order until it is settled
```

Steps 3 and 4 happen in either order.

## POST /api/v1/orders/{orderCode}/payments

Customer, own unpaid order (booking or auction). Needs `Idempotency-Key`. No body.

**201**

```json
{ "paymentUrl": "https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?vnp_Amount=..." }
```

- Redirect the whole page to it. Do not open it in an iframe, and do not change the URL: it is signed.
- The page closes after 15 minutes, or at the order's deadline if that is sooner.
- Each new key makes another payment attempt; the same key returns the same URL. If the customer comes back to try again,
  use a new key.

| Status | `code` | When |
|---|---|---|
| 404 | `ORDER_NOTFOUND` | unknown order or someone else's |
| 409 | `ORDER_NOT_PAYABLE` | not waiting for payment, or less than 1 minute left |
| 400, 409, 422 | idempotency errors | see [README](README.md#idempotency-key) |
| 500 | `INTERNAL_ERROR` | among other causes, the server has no VNPAY credentials |

## GET /api/v1/payments/vnpay/return

Public (signed). Make the return URL a **page of the client**, and have that page pass its query string on unchanged:

```ts
const res = await fetch('/api/v1/payments/vnpay/return' + window.location.search);
```

Do not add, remove or re-encode parameters: the signature covers all of them. Send no `Authorization` header (the
customer may arrive with an expired token). Reading changes nothing.

**200**

```json
{ "orderCode": "ORDER_NR7JMZ8E42QQ", "amount": 3000000, "paidAtProvider": true, "paymentStatus": "PENDING" }
```

- `paidAtProvider`: what VNPAY's signed parameters say happened on its page.
- `paymentStatus`: what the server has recorded.

| `paidAtProvider` | `paymentStatus` | Show |
|---|---|---|
| true | `PENDING` | "Confirming your payment…" and poll |
| true | `SUCCEEDED` | success; link to the tickets |
| true | `REFUND_PENDING` or `REFUNDED` | the money arrived but the order could not take it (expired, cancelled or already paid): it is to be refunded |
| false | `PENDING` or `FAILED` | payment not completed; offer to try again while the order is unpaid |
| true | `FAILED` or `CANCELLED` | not recorded as paid; poll the order briefly, then tell the user to check "my orders" later |

Errors: `400 INVALID_REQUEST` (bad signature), `404 ORDER_NOTFOUND`, `429`.

### Polling after the return

The customer must be logged in to read the order (refresh the session first). Poll
`GET /orders/{orderCode}` every 3 to 5 seconds until `status` leaves `PENDING_PAYMENT`, for about a minute; then say the
confirmation is delayed and let the customer check "my orders". Never show tickets as bought before the order is `PAID`.

If the callback never arrives, the server asks VNPAY itself about 3, 10, 17 and 24 minutes after the attempt, then after
1 and 24 hours.

## GET /api/v1/payments/vnpay/ipn

For VNPAY only. **The client never calls it.**

## Running it locally

The server needs sandbox credentials, and its return URL must point at your page:

```bash
set -a; source .env; set +a                               # VNP_TMNCODE, VNP_HASH_SECRET
export VNP_RETURN_URL=http://localhost:5173/payment/vnpay-return
make run-local
```

`.env` may already set `VNP_RETURN_URL`; export yours after sourcing it. For the order to become `PAID`, VNPAY must reach
the IPN URL through a public HTTPS tunnel, registered at VNPAY (README of the project, "Trying a payment on the
sandbox"). Without it the payment stays `PENDING`.

Refunds and the server's status queries have not been seen to work on the VNPAY sandbox. Do not promise refund timings in
the interface.
