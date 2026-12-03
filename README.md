<p align="center">
  <img src="docs/images/logo.svg" alt="BidTix: a ticket with a seat map and an auction gavel coming down on it" width="420">
</p>

<p align="center">
  <a href="https://github.com/tqha1011/BidTix/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/tqha1011/BidTix/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Java 21" src="https://img.shields.io/badge/Java-21-ED8B00?logo=openjdk&logoColor=white">
  <img alt="Spring Boot 4" src="https://img.shields.io/badge/Spring%20Boot-4-6DB33F?logo=springboot&logoColor=white">
  <img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-source%20of%20truth-4169E1?logo=postgresql&logoColor=white">
  <img alt="Redis" src="https://img.shields.io/badge/Redis-cache%20%26%20gate-DC382D?logo=redis&logoColor=white">
  <img alt="Testcontainers" src="https://img.shields.io/badge/tests-Testcontainers-9B59B6">
  <img alt="Status: complete" src="https://img.shields.io/badge/status-complete-2ea44f">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
</p>

# BidTix

A concert ticketing backend with two ways to buy a ticket: **fixed-price booking** (numbered seats and standing
zones) and **English auctions** for premium tickets.

The goal is to get the hard backend problems right rather than to build a long feature list: no overselling, no
double-sold seats, no lost bids, safe client retries, short and correct transactions, and caching that never decides
who gets a ticket.

**Contents:** [Project summary](#project-summary) · [Architecture](#architecture) · [Database](#database) ·
[Data flows](#data-flows) ·
[Engineering decisions](#engineering-decisions) · [Measured results](#measured-results) · [Testing](#testing) ·
[Getting started](#getting-started) · [Limitations and roadmap](#limitations-and-roadmap) ·
[Documentation](#documentation)

## Project summary

The facts about this project in one place, for a portfolio, a CV or a quick review.

| | |
|---|---|
| **Name** | BidTix |
| **One line** | A concert ticketing backend (fixed-price booking and live auctions) built to stay correct under heavy concurrency |
| **Type** | Personal portfolio project, backend only |
| **Author** | Tran Quang Ha ([@tqha1011](https://github.com/tqha1011)) |
| **Period** | November 2026 |
| **Stack** | Java 21, Spring Boot 4 (Web MVC, Data JPA, Security), PostgreSQL, Flyway, Redis, VNPAY, JUnit 5, Testcontainers, k6, Prometheus, Grafana, Docker, GitHub Actions |
| **Architecture** | Modular monolith, package-by-feature, layered inside each module |
| **Evidence** | 665 automated tests, reproducible [benchmarks](docs/benchmarks.md), [load test log](docs/load-test-log.md), 6 [architecture decision records](docs/ADR) |

**The problem.** When a popular concert goes on sale, thousands of requests compete for the same seats within seconds,
clients retry, payment results arrive late or twice, and unpaid orders must give their stock back. Each of these can
sell a ticket twice, lose money or lock inventory for good.

**What was built.** Registration and login with rotating refresh tokens, venue and event management, booking of seated
and standing tickets, English auctions with anti-sniping and second-chance offers, VNPAY payments and a refund job, event cancellation with refunds, ticket check-in, a per-user ticket limit,
all on one PostgreSQL database with Redis used only where losing it cannot break correctness.

**Highlights**

- **No overselling:** stock is taken by one conditional `UPDATE` whose affected-row count is checked, backed by database
  constraints. In the benchmark, naive read-then-write oversold in every scenario and the chosen approach never did.
- **Chosen by measurement:** five concurrency strategies were compared at 500 simulated users. On a contended counter
  the conditional update handled about 7.6 times more operations per second than optimistic locking, which also turned
  away 35% of requests while tickets remained.
- **Fast refusals:** a short-lived Redis flag rejects requests already known to fail. On the booking flow in a sell-out
  scenario it raised throughput 2.2 times and cut median latency from 113 ms to 54 ms (median of three runs; another run
  the same day gave 1.8 times).
- **Payments that survive bad timing:** signed callbacks are stored, applied exactly once, and marked for refund when
  the order can no longer take the money. A card payment was confirmed end to end on VNPAY's sandbox
  ([how](#trying-a-payment-on-the-sandbox)).
- **Safe with several instances:** background jobs claim their rows with `FOR UPDATE SKIP LOCKED`.
- **Load tested as a ticket rush:** 1,458 to 1,766 requests/s with p95 370 to 424 ms at 200 concurrent requests, 0.00%
  failed (70% reads including 1,000-seat maps, 30% bookings by buyers competing for seats; one application instance and
  PostgreSQL, 4 CPUs each; one laptop; six [measurements](#measured-results) over three runs). The stock counter and the
  seats matched the orders after every run.
- **Tuned by measurement:** reading the seat map with projections instead of 1,000 entities gave 2.3 times the throughput
  and cut application CPU per request from 5.4 to 2.2 ms
  ([before and after, in turn](docs/benchmarks.md#seat-map-read-with-projections-before-and-after)).
- **Settings checked by measurement:** a connection pool of 30 gave 38 to 57% of the throughput of the default 10, and
  Java 21 virtual threads showed no gain in throughput, so both defaults stayed
  ([measured](docs/load-test-log.md) on 2026-11-27 on earlier code with standing tickets only).
- **Checked under a simulated sale:** in 30 minutes with 3,000 shoppers waiting for the opening and 150 bidders (362,863
  requests, one run on 2 CPUs) 99.99% of requests succeeded and all 16 data integrity checks passed. The opening minute
  was slow: p95 6.6 s.

**Skills shown:** concurrency control and transaction design, PostgreSQL locking and constraints, idempotent APIs,
payment gateway integration, caching and rate limiting with Redis, JWT authentication, integration and concurrency
testing, benchmarking and load testing, writing architecture decision records.

**Scope of these claims.** Payments run against VNPAY's sandbox only: a successful card payment was confirmed there,
refunds are not proven there yet. All performance figures come from simulated traffic on one laptop. There is no web or mobile client. See [Limitations and roadmap](#limitations-and-roadmap).

**Quoting the performance figures** (for a portfolio or a CV):

- Keep the conditions with the number: 4 CPUs each for the application and PostgreSQL, 70% reads and 30% bookings, one
  laptop that also ran the load generator. They are not production capacity.
- The p95 under 500 ms at 200 concurrent requests is over **all** requests. Bookings alone took 509 to 711 ms. At 100
  concurrent requests bookings stayed under 500 ms too (p95 266 to 323 ms at 1,240 to 1,668 requests/s, three
  measurements).
- 200 is the highest level tried, not the limit of the system.
- "Concurrent requests" means requests open at the same moment, not users.
- A booking in the load test reserves stock; it does not pay.
- The rush, the sale day (2 CPUs) and the booking gate benchmark are different tests: do not combine their figures.
- Figures from earlier scenarios or earlier code (such as 700, 1,300 or 2,000 requests/s) were measured before the seat
  map change or on lighter traffic. Do not quote them as current.
- The runs with several instances in the load test log are inconclusive experiments, not results to quote.

## Architecture

BidTix is a **modular monolith**: one deployable Spring Boot application and one PostgreSQL database, split into
business modules by feature.

```mermaid
flowchart LR
    user(["Customer, organizer, admin"])
    vnpay(["VNPAY"])

    subgraph app["BidTix, one Spring Boot application"]
        direction TB
        edge["JWT security, idempotency, rate limit"]
        core["Modules<br/>auth, event, booking, auction, payment"]
        jobs["Scheduled jobs"]
        edge --> core
    end

    pg[("PostgreSQL<br/>source of truth")]
    redis[("Redis<br/>cache, booking gate,<br/>leaderboard, rate limits")]

    user -->|"HTTPS requests"| edge
    user -->|"pays on VNPAY's page"| vnpay
    vnpay -->|"signed payment callback"| edge
    jobs -->|"refund and status query"| vnpay
    core <-->|"transactions"| pg
    jobs <-->|"claim work, update"| pg
    edge -->|"idempotency keys"| pg
    edge <-->|"counters"| redis
    core <-->|"hints and cached reads"| redis
```

- **Layers in a module:** `controller` (HTTP and DTOs) → `service` (business rules and transactions) →
  `infrastructure` (Spring Data repositories, Redis, external clients), with `domain` holding entities.
- **PostgreSQL decides.** Redis holds only data that can be lost or stale: a missing key means a slower answer or a
  database check, never a ticket sold twice.
- **One error format:** RFC 9457 `ProblemDetail` with a stable error code, including errors raised inside security
  filters.

Dependencies between the business modules go one way: `auction` uses `booking`, `event` and `payment`; `booking` uses
`event` and `payment`; `auth`, `event`, `booking` and `auction` use `user`.

Why a monolith: inventory, locking and transactions are easiest to get right, and to test, with one transactional
database. Entities in different modules refer to each other by id only, which keeps a later split possible without
paying for distributed transactions now.

## Database

One PostgreSQL database with fifteen tables. The overview shows the twelve that carry the business, with the columns the
rules depend on. The lines in italics are rules the database keeps by itself, with unique indexes, when requests race.

[![Overview of the BidTix database](docs/images/database-overview.svg)](docs/images/database-overview.svg)

- **On sale:** an event has ticket zones. A seated zone has seats; a standing zone counts `available_quantity`.
- **Booking:** an order has items and payments. Tickets are issued only when a payment succeeds.
- **Auction:** bids belong to an auction. The right to buy is an offer, which gets an order of its own.

[Full diagram](docs/images/database.svg) with every table, column and foreign key (`*` marks a required column);
`refresh_tokens`, `idempotency_keys` and `payment_webhook_events` appear only there. Details:
[`docs/database-schema.md`](docs/database-schema.md). Both pictures come from PlantUML files in `docs/`; after a
migration, edit them and export again with `java -jar plantuml.jar -tsvg -o images 'docs/database*.puml'`.

## Data flows

### Booking: taking the stock

Booking only reserves. The ticket is issued after payment.

```mermaid
sequenceDiagram
    actor C as Customer
    participant A as API filters
    participant B as Booking service
    participant R as Redis
    participant DB as PostgreSQL

    C->>A: Order request with idempotency key
    A->>DB: Claim the key (committed first)
    Note over A,DB: A repeated key replays the stored answer
    A->>B: Book seats or a quantity
    B->>R: Already known to be unavailable?
    alt Flag says unavailable
        B-->>C: Refused, no transaction opened
    else No flag, expired flag or Redis down
        rect rgba(127, 127, 127, 0.15)
            Note over B,DB: One transaction
            B->>DB: Lock this buyer and event, check the ticket limit
            B->>DB: Insert order, PENDING_PAYMENT
            B->>DB: Conditional UPDATE takes seats or counter stock
        end
        alt Affected rows short
            B->>DB: Roll back everything
            B->>R: Remember the refusal for 3 seconds
            B-->>C: Sold out or seat unavailable
        else Stock taken
            B->>DB: Commit
            B-->>C: Order with a payment deadline
            A->>DB: Store the answer under the key
        end
    end
```

### Payment: from redirect to ticket

VNPAY's server-to-server callback records a payment, and when none arrives a job asks VNPAY. The page the browser
returns to is read-only.

```mermaid
sequenceDiagram
    actor C as Customer
    participant P as Payment module
    participant O as Booking module
    participant DB as PostgreSQL
    participant V as VNPAY

    C->>P: Pay this order
    P->>DB: Store a PENDING payment
    P-->>C: Signed VNPAY page URL
    C->>V: Pays on VNPAY's page
    V->>P: Signed callback
    P->>P: Verify signature
    P->>DB: Store the callback (own transaction)
    rect rgba(127, 127, 127, 0.15)
        Note over P,DB: One transaction
        P->>DB: Check amount and that the payment is PENDING
        P->>O: Apply the payment to the order
        alt Order can still take it
            O->>DB: Order PAID, seats SOLD, tickets issued
            P->>DB: Payment SUCCEEDED
        else Cancelled or already paid
            P->>DB: Payment REFUND_PENDING
        end
    end
    P-->>V: Confirmed (VNPAY retries otherwise)
    Note over P,V: A job later requests the refund outside any transaction,<br/>then queries VNPAY before marking it REFUNDED
```

For an auction order, the same transaction also accepts the offer and settles the auction.

### Auction: placing a bid

```mermaid
sequenceDiagram
    actor C as Customer
    participant B as Bid service
    participant DB as PostgreSQL
    participant R as Redis

    C->>B: Bid an amount (with idempotency key)
    B->>DB: Read the auction
    B->>B: Refuse an obviously bad bid
    B->>DB: One conditional UPDATE: is it LIVE, not over, high enough?
    Note over B,DB: The update and the bid insert share one transaction
    alt 0 rows changed
        B-->>C: Outbid or auction over
    else 1 row changed (price, leader, later end for a late bid)
        B->>DB: Insert the bid and commit
        B->>R: Raise the score, if the leaderboard is cached
        B-->>C: Bid accepted
    end
    Note over DB,R: A missing leaderboard is rebuilt<br/>from PostgreSQL on the next read
```

### Background jobs

| Job | Runs | What it moves |
|---|---|---|
| Auction activation | every 5 s | `SCHEDULED` auctions whose start time passed become `LIVE` |
| Auction closing | every minute | ended auctions go to the winner, or fail and release the ticket |
| Offer expiry | every minute | an unpaid offer passes to the next bidder, at that bidder's own bid |
| Unpaid order cancellation | every minute | expired booking orders are cancelled and their stock returns, 100 per transaction |
| Payment status query | every minute | asks VNPAY about payments still unconfirmed, and records the result |
| Refunds | every minute | requests refunds from VNPAY and confirms their outcome |
| Cancelled events, auctions | every 5 s | calls off open auctions, with their offer and unpaid order |
| Cancelled events, orders | every 5 s | cancels unpaid orders, and paid ones with their tickets, marking the payment for refund |

Every job claims rows with `FOR UPDATE SKIP LOCKED`, so several application instances can run them. An expired order
or offer with a payment still unconfirmed is kept 15 minutes longer, so a late or lost callback does not punish a
customer who paid in time.

### Cancelling an event

An organizer can cancel only more than 3 days before the start. The request only changes the event's status. The jobs look for cancelled events and undo what was sold, so a crash or a
request that was still running is picked up by a later run.

The jobs call off open auctions, cancel unpaid orders and give their stock back, and cancel paid orders with their
tickets, one transaction per order, marking each payment for refund. An event is marked as cleaned up at least 5 minutes
after the cancellation.

### Lifecycles

**Order:** `PENDING_PAYMENT` → `PAID`, or `CANCELLED` when the deadline passes. Cancelling the event cancels both
unpaid and paid orders.

<details>
<summary>State diagrams of a seat, an auction and a payment</summary>

**Seat**

```mermaid
stateDiagram-v2
    direction LR
    [*] --> AVAILABLE
    AVAILABLE --> HELD: booked
    HELD --> SOLD: paid
    HELD --> AVAILABLE: not paid in time, or event cancelled
    AVAILABLE --> RESERVED_FOR_AUCTION: auctioned
    RESERVED_FOR_AUCTION --> SOLD: winner pays
    RESERVED_FOR_AUCTION --> AVAILABLE: auction failed or cancelled
```

**Auction**

```mermaid
stateDiagram-v2
    direction LR
    [*] --> SCHEDULED
    SCHEDULED --> LIVE: start time
    SCHEDULED --> CANCELLED: auction or event cancelled
    LIVE --> CANCELLED: no bids, or event cancelled
    AWAITING_PAYMENT --> CANCELLED: event cancelled
    LIVE --> AWAITING_PAYMENT: winner meets the reserve
    LIVE --> FAILED: no winner
    AWAITING_PAYMENT --> AWAITING_PAYMENT: next bidder gets the offer
    AWAITING_PAYMENT --> SETTLED: paid
    AWAITING_PAYMENT --> FAILED: no bidder left
```

**Payment**

```mermaid
stateDiagram-v2
    direction LR
    [*] --> PENDING
    PENDING --> SUCCEEDED: applied to the order
    PENDING --> FAILED: declined
    PENDING --> CANCELLED: still unpaid at the last query
    PENDING --> REFUND_PENDING: money cannot be applied
    FAILED --> SUCCEEDED: late success, applied
    FAILED --> REFUND_PENDING: late success, too late
    CANCELLED --> SUCCEEDED: late success, applied
    CANCELLED --> REFUND_PENDING: late success, too late
    SUCCEEDED --> REFUND_PENDING: event cancelled
    REFUND_PENDING --> REFUNDED: VNPAY confirms
```

</details>

## Engineering decisions

| Problem | Decision | Proven by |
|---|---|---|
| Two people buy the last seat | Conditional `UPDATE` on `AVAILABLE` seats with a row-count check; a partial unique index on active tickets as the last line of defence ([ADR-0001](docs/ADR/0001-hold-seats-with-a-conditional-update.md)) | 30 users race for one seat: one wins. 60 users over 10 seats: no double sale, no deadlock |
| Overselling standing tickets | Atomic decrement guarded by "enough left", plus a `CHECK` constraint on the counter ([ADR-0003](docs/ADR/0003-take-general-admission-stock-with-a-conditional-update.md)) | 60 users over 20 tickets: never oversold, no lost update |
| Concurrent bids | One conditional `UPDATE` decides status, deadline and minimum price; unique amount per auction | 12 parallel bids: the highest leads. Same amount: one accepted |
| Payment results arrive late, twice or for a dead order | Reserve first, apply on the signed callback, guard with the payment's status ([ADR-0005](docs/ADR/0005-confirm-vnpay-payments-in-the-ipn-callback.md)) | 8 identical callbacks in parallel: paid once |
| A refund request that may or may not have arrived | Commit a claim before calling; release it only when the request certainly never left | Tested against a local stand-in, not proven on the sandbox |
| Clients retry requests | Idempotency key and request hash for orders, bids and payments; the stored answer is replayed | 10 identical requests at once: runs once |
| Most requests lose once an event sells out | Redis flag that can only refuse, never grant; fails open ([ADR-0004](docs/ADR/0004-refuse-known-sold-out-requests-with-a-redis-flag.md)) | Benchmarked on and off |
| Unpaid orders keep stock locked | Batched cancellation with `SKIP LOCKED`; a failing batch is retried order by order | Several jobs at once give each order back once |
| An event is called off after tickets were sold | One status change, then jobs that look for cancelled events; one transaction per paid order; an event is marked done only after a settle window | Several jobs at once refund each order once |
| One buyer sends many orders at once to get past the ticket limit | A PostgreSQL advisory lock per buyer and event, then a count of their unpaid and paid tickets | 12 requests at once with a limit of 4: exactly 4 succeed |
| Two gates scan the same QR code | One conditional `UPDATE` from `VALID` to `USED`; the row count decides who gets in | 10 scans at once: one admitted |
| Many requests miss the cache together | Cache-aside with TTLs, evicted on write, with a locking cache writer | 16 simultaneous misses: one database load |
| Stolen refresh token | Rotation with reuse detection; only token hashes are stored | Reuse revokes all of that user's sessions |
| Abuse and floods | Redis rate limits: fixed window for login and registration (fail-closed), token bucket per user | Parallel requests: exactly the limit gets through |

## Measured results

Full method, raw numbers and caveats are in [`docs/benchmarks.md`](docs/benchmarks.md). Everything ran on one machine,
so compare the figures with each other rather than reading them as production capacity.

**Concurrency strategies** (inventory step only, 500 simulated users, one hot standing-ticket counter, 30,000 requests)

| Strategy | Operations/s | Oversold tickets |
|---|--:|--:|
| Naive read-then-write | 5,791 | 73,593 |
| Redis Lua gate, then database | 13,173 | 0 |
| **Conditional `UPDATE`** (used) | **11,151** | **0** |
| Pessimistic lock | 4,577 | 0 |
| Optimistic lock | 1,466 (35% gave up with stock left) | 0 |

![Throughput of each strategy per scenario at 500 users](docs/images/benchmark-ops-platform.svg)

**Booking gate on the booking flow** (500 users, connection pool of 10, one buyer per request, booking takes no payment;
2026-11-29, median of three runs)

| Scenario | Gate off | Gate on |
|---|--:|--:|
| Selling out, operations/s | 2,636 | 5,775 |
| Selling out, median latency | 113 ms | 54 ms |
| One seat everybody wants, operations/s | 3,872 | 9,003 |
| Plentiful stock, operations/s | 1,157 | 1,132 (no gain) |

The direction is repeatable, the factor less so: another run the same day gave 1.8 times selling out and 2.4 times on one
seat, and trials with one run per cell 2.4 and 2.9 times selling out.

**Cancelling unpaid orders** (2026-11-18): 100 orders per transaction was 20 to 35 times faster than one per transaction.

**Load test over HTTP: the rush** (k6; one application instance and PostgreSQL limited to 4 CPUs each, connection pool
of 10; 70% reads, among them maps of 1,000 seats; 30% bookings of 1 to 4 tickets under the real per-buyer limit, half of
them contested seats, 5% sent twice; 200,000 old orders; 60 s per level; 2026-11-29, commit `6e2a50c`, three passes; raw
results in the [load test log](docs/load-test-log.md), run 30). Lowest to highest over the passes:

| Requests open at once | Measurements | Requests/s | p95 ms, all requests | p95 ms, bookings only |
|--:|--:|--:|--:|--:|
| 25 | 3 | 1,529 - 1,615 | 49 - 56 | 63 - 74 |
| 50 | 3 | 1,377 - 1,658 | 99 - 124 | 145 - 165 |
| 100 | 3 | 1,240 - 1,668 | 195 - 230 | 266 - 323 |
| **200** | 6 | **1,458 - 1,766** | **370 - 424** | 509 - 711 |

Failed requests were 0.00% at every level, with no timeout and no wrong answer. After each pass the tickets taken and the
seats held matched the orders and no buyer was above the limit (2.69 million requests in all, warm-up included). The
application used 77 to 97% of its 4 CPUs, about 2.3 ms per request, and the connection pool was almost full; PostgreSQL
used 52 to 65% of its 4. The seeded data nearly ran out, so some of the later measurements had up to 10% of bookings
refused by the per-buyer limit ([details](docs/benchmarks.md#rush-a-ticket-sale-harsher-than-real-life)).

Before the seat map change the same scenario gave about 700 requests/s and met the same rule at 100 concurrent requests.
The laptop's clock was also lower then, so the change itself is measured by an alternating
[before and after run](docs/benchmarks.md#seat-map-read-with-projections-before-and-after): 2.3 times the throughput.

**Sale day** (30 minutes, 300 visitors, then 3,000 waiting for the opening, 150 bidders, 2 CPUs, 362,863 requests, one
run): p95 was **6.6 s in the minute the sale opened**, 169 ms in the minute after, 6.4 s in the first minute after
start-up and 7 to 72 ms in all others. 48 requests (0.013%) timed out, 47 in the first minute and 1 in the opening
minute, and all 16 data checks passed.

**Earlier measurements** on lighter traffic and earlier code (up to about 2,000 requests/s, connection pool 10 against
30, virtual threads, 2 CPUs) are in [`docs/benchmarks.md`](docs/benchmarks.md) and the
[load test log](docs/load-test-log.md). They are not comparable with the figures above.

## Testing

Integration tests run the whole application against real PostgreSQL and Redis containers (Testcontainers), with Flyway
building the schema. Where concurrency matters they start many requests at the same instant and assert what must stay
true: no seat sold twice, counters equal to tickets taken, the highest bid leading, one payment applied, and each job
item processed once. VNPAY is replaced by self-signed callbacks and a local stand-in for its refund and query API.
GitHub Actions runs the suite on every pull request into `main` and every push to it.

```bash
./mvnw test                                       # everything (Docker must be running)
./mvnw test -Dtest=BidConcurrencyTest             # one class

make bench                                        # compare the anti-overselling strategies
make bench-gate                                   # booking gate on and off
make bench-cancel                                 # transaction size when cancelling orders
make load-test                                    # load test over HTTP with k6
make sale-day                                     # 30 simulated minutes, then data checks
make load-campaign                                # the published figures: rush x3, sale day, gate (about 100 min)
```

## Getting started

Requirements: JDK 21 and Docker. Spring Boot starts PostgreSQL and Redis from `compose.yaml` automatically.

```bash
make run-local      # creates the JWT signing keys if needed, then starts the app
make run-seed       # same, and fills an empty database with sample data (dev only)
make help           # all other commands
```

Without `make`:

```bash
mkdir -p keys
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out keys/private.pem
openssl pkey -in keys/private.pem -pubout -out keys/public.pem
# the refresh cookie is "Secure": switch that off only for plain-http local testing
BIDTIX_AUTH_REFRESHCOOKIE_SECURE=false ./mvnw spring-boot:run
```

The API reference is generated from the code: <http://localhost:8080/swagger-ui/index.html>.

**Sample data** creates `admin@bidtix.dev`, `organizer@bidtix.dev` and `customer1..3@bidtix.dev` (password
`Password123!`), venues, published events and paid tickets. Never enable it in production.

**Payments** need `VNP_TMNCODE` and `VNP_HASH_SECRET` from a VNPAY sandbox account as environment variables (the app
does not read `.env` by itself). VNPAY must be able to reach the callback URL over public HTTPS, so local testing
needs a tunnel. Setting `bidtix.payment.refund-cron` to `-` turns the refund jobs off.

#### Trying a payment on the sandbox

```bash
set -a; source .env; set +a     # VNP_TMNCODE and VNP_HASH_SECRET
make run-local
ngrok http 8080                 # in another terminal; any HTTPS tunnel will do
```

Register `https://<tunnel-host>/api/v1/payments/vnpay/ipn` as the IPN URL on VNPAY's side, with HMAC-SHA512 as the hash
type (setting `VNP_IPN_URL` does nothing). Then book, call `POST /api/v1/orders/{orderCode}/payments` and pay on the
page it returns, with a test card from VNPAY's sandbox documentation. The tunnel exposes the whole application, so do
not open one over the sample data, whose passwords are written above.

Tried on 2026-11-29: a domestic test card (NCB), 100,000 VND. VNPAY's callback (user agent `VNPAY GATEWAY/2.0`) reached
the application through ngrok and was answered `RspCode` `00`; the order became `PAID`, the payment `SUCCEEDED`, and one
ticket was issued. A declined or cancelled payment, a refund and the status query were not tried this way.

### Monitoring

Runs the application in a container, with Prometheus and Grafana beside it:

```bash
make keys           # once: the application will not start without the signing keys
docker compose -f compose.yaml -f compose-app.yaml -f monitoring/compose.observability.yaml up -d --build
```

| Address | What it is |
|---|---|
| <http://localhost:3000/d/bidtix-overview> | Grafana, "BidTix Overview" dashboard (`admin` / `admin` unless `GRAFANA_ADMIN_USER` and `GRAFANA_ADMIN_PASSWORD` are set) |
| <http://localhost:9090/alerts> | Prometheus alerts |
| <http://localhost:8080/swagger-ui/index.html> | the API |

- The dashboard shows HTTP traffic and latency, the JVM, database connections and request threads, payments and
  background work.
- Five [alert rules](monitoring/prometheus/alert.rule.yml): application down, many server errors, the application short
  of CPU, a background job that skipped an item, a refund that needs a person. The command for their unit tests is at the
  top of [the test file](monitoring/prometheus/alert.rule.test.yml).
- The metrics port (9001) is not published. The application listens on it only on an internal Docker network that it
  shares with Prometheus; the Docker host can still reach it.
- The application container runs as UID and GID 1000 so that it can read the private key: set `HOST_UID` and
  `HOST_GID` if yours differ. `VNP_*` variables from the shell or `.env` are passed to it.
- The network uses the subnet `10.89.0.0/24`; change it in `compose-app.yaml` if it is already taken.

## Limitations and roadmap

Known limits:

- Neither refunds nor the query about unconfirmed payments have been seen to work on the VNPAY sandbox. A payment whose
  last query, a day later, gets no usable answer stays pending.
- An idempotency key is stored outside the business transaction: a crash between the two lets the same request run
  once more. A repeated booking then gets the order it already made, because the order keeps the key; a repeated bid is
  refused by the price rule and a repeated payment request makes another attempt.
- This is not hexagonal architecture: entities are JPA entities and services call repositories directly. Module
  boundaries are a convention that no test enforces.
- Only customers can register; organizer and admin accounts come from the seed or from SQL.
- A cancelled event is cleaned up within seconds, not in the request. It is marked done 5 minutes later, which
  assumes no request that was running at the cancellation takes longer.
- The minute a sale opens is slow: with 3,000 shoppers waiting, on 2 CPUs, p95 was 6.6 s (one run), and a just-started
  application let 44 logins time out in its first minute. When the same crowd arrived within about 40 seconds in a short
  rehearsal on earlier code, almost every request timed out and the application had not recovered when the run ended; the
  cause was not verified ([load test log](docs/load-test-log.md), run 26).
- The sample data's paid orders have no payment, so cancelling a seeded event leaves them paid and logs an error on
  every run.
- Reading an event counts its free seats with a query that PostgreSQL can plan as a scan of the whole seat table. With
  600,000 seats in one zone it did, and the database used all its CPUs on it. The load test spreads those seats over
  zones of 1,000; the query is unchanged ([load test log](docs/load-test-log.md), run 22).
- The monitoring stack is a local setup, not a production one: no Alertmanager, so nobody is notified of an alert,
  default passwords, no TLS, `latest` images of Prometheus and Grafana, and CI does not run the alert tests.

Done:

- [x] Authentication with rotating refresh tokens, roles, one error format
- [x] Venues, events, zones and seats
- [x] Booking of seats and standing tickets, cancellation of unpaid orders
- [x] Auctions: bidding, anti-sniping, closing, second-chance offers, leaderboard
- [x] VNPAY payments, idempotent callback, grace period, refund job
- [x] Asking VNPAY about payments whose callback never came
- [x] Idempotency keys, Redis cache, rate limits, booking gate
- [x] Concurrency tests, benchmarks and load tests
- [x] Cancelling an event: auctions called off, orders cancelled, payments marked for refund
- [x] Ticket check-in at the gate
- [x] Per-user ticket limit
- [x] Observability: custom metrics, a Prometheus endpoint kept off the public ports, a Grafana dashboard and alert rules
- [x] A payment on the VNPAY sandbox confirmed end to end through the callback (2026-11-29)

Next:

- [ ] Refunds proven on the VNPAY sandbox

## Documentation

- [`docs/fe-guide/`](docs/fe-guide/README.md): the HTTP API for a front end, module by module, with TypeScript types
- [`docs/database-schema.md`](docs/database-schema.md): tables, constraints and the concurrency strategy
- [`docs/ADR/`](docs/ADR): architecture decision records
  - [ADR-0001](docs/ADR/0001-hold-seats-with-a-conditional-update.md): hold seats with a conditional UPDATE
  - [ADR-0002](docs/ADR/0002-take-payment-outside-the-transaction.md): take payment outside the transaction (superseded by ADR-0005)
  - [ADR-0003](docs/ADR/0003-take-general-admission-stock-with-a-conditional-update.md): take standing-zone stock with a conditional UPDATE
  - [ADR-0004](docs/ADR/0004-refuse-known-sold-out-requests-with-a-redis-flag.md): refuse known sold-out requests with a short-lived Redis flag
  - [ADR-0005](docs/ADR/0005-confirm-vnpay-payments-in-the-ipn-callback.md): confirm VNPAY payments in the IPN callback
  - [ADR-0006](docs/ADR/0006-ask-vnpay-about-payments-left-pending.md): ask VNPAY about payments left pending
- [`docs/benchmarks.md`](docs/benchmarks.md): benchmarks and load tests, with method and caveats
- [`docs/load-test-log.md`](docs/load-test-log.md): every load test run with its raw results
- [`CLAUDE.md`](CLAUDE.md): conventions and rules for working in this repository

## License

MIT, see [`LICENSE`](LICENSE).
