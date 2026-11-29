# Load test log

The raw record of every load test run on this project, in order: when it ran, on what, under which load, and what came
out, including the runs that failed. Method and conclusions are in [benchmarks.md](benchmarks.md).

## Machine and software

One laptop runs everything: the application, PostgreSQL, Redis and the load generator.

| | |
|---|---|
| CPU | 12th Gen Intel Core i5-12450HX: 8 cores (4 performance, 4 efficiency), 12 threads, up to 4.4 GHz |
| Memory | 23 GiB |
| OS | EndeavourOS (Linux 6.18.55-1-lts), power profile balanced-performance, on mains power |
| Docker | Engine 29.9.0, Compose 5.6.0 |
| Load generator | k6 2.0.0, on the host, calling the application container's address directly |
| Java | Temurin 21.0.13 (`eclipse-temurin:21-jre`), G1, `-XX:MaxRAMPercentage=75` |
| Database, cache | `postgres:17.11-alpine`, `redis:8.6.1-alpine` |

**The stack under test** (`loadtest/compose.yaml`), the same in every run unless a run says otherwise:

| container | CPU limit | memory limit | settings |
|---|--:|--:|---|
| application | 2 | 2 GB | Hikari pool 10, Tomcat defaults (200 threads, 8,192 connections), rate limiter on with limits nobody reaches, refund job off |
| PostgreSQL | 2 | 1 GB | defaults (from run 6 on, also logging of checkpoints, lock waits and statements over 1 s) |
| Redis | 1 | 256 MB | defaults |

Application code: commit `6dd5be7` for runs 1 to 13 (the commits after it add only the image build, scripts and documents);
runs 14 and later say which commit they ran.
Scripts were still uncommitted during runs 1 to 9 (committed as `e8bdd7d` and `89ead81`), and the concurrency
profile was not yet committed during runs 10 to 12. What runs 19 to 24 ran uncommitted on top of `37618ae` was committed
afterwards, as of `38315dc`: runs 19 to 21 had its `VIRTUAL_THREADS` and `JAVA_EXTRA` settings only, and the first trial of run 22
an earlier seed. Times are UTC+7.
In the tables, CPU is in percent of one core, so 200% means both of a container's cores are busy.

## 2026-11-25

### Run 1: first rehearsal, failed twice

- **When:** 22:08 to 22:09
- **Command:** `loadtest/run.sh smoke`
- **Load:** 20 req/s for 10 s per profile, no warm-up, on a stack that had just started

| run | target | req/s | p50 ms | p95 ms | p99 ms | failed | dropped | pass | app CPU | db CPU | redis CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|---|--:|--:|--:|--:|--:|
| read smoke | 20 | 20 | 16 | 1137 | 1502 | 0% | 0% | **no** | 95% | 6% | 1% | 6% | 63 MB |

Second attempt, same settings (stack kept running afterwards):

| run | target | req/s | p50 ms | p95 ms | p99 ms | failed | dropped | pass | app CPU | db CPU | redis CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|---|--:|--:|--:|--:|--:|
| read smoke | 20 | 20 | 17 | 975 | 1617 | 0% | 0% | **no** | 89% | 6% | 3% | 6% | 63 MB |

On that kept stack, the same 20 req/s read load three more times in a row:

| attempt | p50 ms | p95 ms | p99 ms | failed |
|--:|--:|--:|--:|--:|
| 1 | 11 | 17 | 20 | 0% |
| 2 | 10 | 15 | 17 | 0% |
| 3 | 8 | 14 | 15 | 0% |

**Notes:** The failures came from the cold JVM, not from the load. A 20 s warm-up was added to the smoke profile.

### Run 2: rehearsal, passed

- **When:** 22:10 to 22:11
- **Command:** `loadtest/run.sh smoke`
- **Load:** 20 s warm-up at 100 req/s, then 20 req/s for 10 s per profile and 100 quick requests from one user

| run | target | req/s | p50 ms | p95 ms | p99 ms | failed | dropped | pass | app CPU | db CPU | redis CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|---|--:|--:|--:|--:|--:|
| read smoke | 20 | 20 | 8 | 14 | 16 | 0% | 0% | yes | 60% | 2% | 2% | 6% | 70 MB |
| book smoke | 20 | 20 | 22 | 27 | 30 | 0% | 0% | yes | 51% | 10% | 2% | 6% | 64 MB |
| mixed smoke | 20 | 20 | 8 | 24 | 26 | 0% | 0% | yes | 24% | 2% | 3% | 8% | 68 MB |

100 quick requests from one user: none refused.

Stock check: 401 tickets taken from the hot zone, 401 in orders.

### Run 3: checking that overload is reported as failure

- **When:** 22:11 to 22:14
- **Command:** `RATES="50 20000" WARMUP=20 STEP=15 CONFIRM=15 COOLDOWN=5 loadtest/run.sh book`
- **Load:** bookings only; a rate far above what the stack can do, on purpose

#### Requests per second: book

| run | target | req/s | p50 ms | p95 ms | p99 ms | failed | dropped | pass | app CPU | db CPU | redis CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|---|--:|--:|--:|--:|--:|
| book ladder | 50 | 50 | 11 | 15 | 18 | 0% | 0% | yes | 110% | 13% | 2% | 6% | 71 MB |
| book ladder | 20000 | 474 | 10000 | 10001 | 10001 | 70.89% | 97.63% | **no** | 195% | 83% | 6% | 64% | 908 MB |
| book between | 10025 | 423 | 10000 | 10001 | 10002 | 70.96% | 95.78% | **no** | 183% | 132% | 10% | 62% | 840 MB |
| book confirm | 50 | 50 | 13 | 17 | 19 | 0% | 0% | yes | 34% | 17% | 3% | 10% | 71 MB |

Stock check: 16339 tickets taken from the hot zone, 16339 in orders.

**book: held 50 req/s for 15s (first failing step: 20000 req/s).**

**Notes:** The 20,000 req/s steps are meant to fail. Timeouts were 10 s.

### Run 4: rehearsal of the users test

- **When:** 22:14 to 22:16
- **Command:** `USER_LEVELS="200" WARMUP=20 CONFIRM=20 RAMP=5 COOLDOWN=5 loadtest/run.sh users`
- **Load:** 200 users, mixed traffic, 1-3 s between a user's requests

#### Users at once (mixed traffic, 1-3 s between a user's requests)

| run | target | req/s | p50 ms | p95 ms | p99 ms | failed | dropped | pass | app CPU | db CPU | redis CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|---|--:|--:|--:|--:|--:|
| mixed users | 200 | 99 | 5 | 19 | 27 | 0% | 0% | yes | 73% | 12% | 4% | 14% | 118 MB |

Stock check: 413 tickets taken from the hot zone, 413 in orders.

**Users at once: 200 held for 20s; first failing level: none.**

### Run 5: request rates and users at once

- **When:** 22:16 to 22:59 (43 min)
- **Command:** `make load-test`
- **Load:** profiles read (half cached event list, half uncached event detail), book (one standing ticket, one zone) and mixed (90% read, 10% book). Fixed arrival rate: 60 s warm-up at 100 req/s, 60 s per step, best step held 180 s. Users: 1,000 to 5,000 with 1-3 s between requests, 180 s each. Pass: p95 < 500 ms, failed < 1%, not sent on time < 1%. Data: 5,000 customers, 50 events, tokens signed beforehand

#### Requests per second: read

| run | target | req/s | p50 ms | p95 ms | p99 ms | failed | dropped | pass | app CPU | db CPU | redis CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|---|--:|--:|--:|--:|--:|
| read ladder | 100 | 100 | 4 | 8 | 9 | 0% | 0% | yes | 42% | 11% | 5% | 15% | 90 MB |
| read ladder | 200 | 200 | 3 | 7 | 9 | 0% | 0% | yes | 51% | 21% | 6% | 28% | 119 MB |
| read ladder | 400 | 400 | 3 | 7 | 10 | 0% | 0% | yes | 80% | 38% | 9% | 51% | 184 MB |
| read ladder | 800 | 781 | 881 | 2123 | 2701 | 0% | 2.42% | **no** | 186% | 100% | 8% | 101% | 563 MB |
| read between | 600 | 600 | 3 | 6 | 16 | 0% | 0% | yes | 106% | 53% | 11% | 73% | 248 MB |
| read confirm | 600 | 600 | 3 | 6 | 15 | 0% | 0% | yes | 106% | 53% | 11% | 70% | 266 MB |

**read: held 600 req/s for 180s (first failing step: 800 req/s).**

#### Requests per second: book

| run | target | req/s | p50 ms | p95 ms | p99 ms | failed | dropped | pass | app CPU | db CPU | redis CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|---|--:|--:|--:|--:|--:|
| book ladder | 100 | 100 | 10 | 16 | 19 | 0% | 0% | yes | 80% | 28% | 4% | 14% | 89 MB |
| book ladder | 200 | 200 | 10 | 17 | 211 | 0% | 0% | yes | 83% | 63% | 7% | 31% | 121 MB |
| book ladder | 400 | 385 | 1897 | 3367 | 3628 | 0% | 3.8% | **no** | 192% | 182% | 11% | 63% | 416 MB |
| book between | 300 | 283 | 12 | 5623 | 6274 | 0% | 5.78% | **no** | 114% | 93% | 6% | 44% | 364 MB |
| book confirm | 200 | 200 | 11 | 27 | 153 | 0% | 0% | yes | 85% | 67% | 6% | 31% | 124 MB |

Stock check: 99164 tickets taken from the hot zone, 99164 in orders.

**book: held 200 req/s for 180s (first failing step: 400 req/s).**

#### Requests per second: mixed

| run | target | req/s | p50 ms | p95 ms | p99 ms | failed | dropped | pass | app CPU | db CPU | redis CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|---|--:|--:|--:|--:|--:|
| mixed ladder | 100 | 100 | 5 | 17 | 21 | 0% | 0% | yes | 49% | 15% | 5% | 15% | 89 MB |
| mixed ladder | 200 | 200 | 4 | 13 | 17 | 0% | 0% | yes | 59% | 25% | 6% | 27% | 119 MB |
| mixed ladder | 400 | 400 | 3 | 12 | 15 | 0% | 0% | yes | 92% | 48% | 8% | 52% | 184 MB |
| mixed ladder | 800 | 650 | 4254 | 5642 | 6413 | 0% | 18.72% | **no** | 191% | 109% | 9% | 91% | 1036 MB |
| mixed between | 600 | 600 | 3 | 11 | 17 | 0% | 0% | yes | 116% | 66% | 11% | 73% | 249 MB |
| mixed confirm | 600 | 600 | 3 | 11 | 21 | 0% | 0% | yes | 116% | 67% | 11% | 71% | 266 MB |

Stock check: 23172 tickets taken from the hot zone, 23172 in orders.

**mixed: held 600 req/s for 180s (first failing step: 800 req/s).**

#### Users at once (mixed traffic, 1-3 s between a user's requests)

| run | target | req/s | p50 ms | p95 ms | p99 ms | failed | dropped | pass | app CPU | db CPU | redis CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|---|--:|--:|--:|--:|--:|
| mixed users | 1000 | 489 | 4 | 239 | 784 | 0% | 0% | yes | 136% | 67% | 10% | 63% | 397 MB |

Stock check: 9958 tickets taken from the hot zone, 9958 in orders.

| run | target | req/s | p50 ms | p95 ms | p99 ms | failed | dropped | pass | app CPU | db CPU | redis CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|---|--:|--:|--:|--:|--:|
| mixed users | 2000 | 539 | 1697 | 3192 | 4311 | 0% | 0% | **no** | 195% | 103% | 9% | 76% | 726 MB |

Stock check: 11274 tickets taken from the hot zone, 11274 in orders.

**Users at once: 1000 held for 180s; first failing level: 2000.**

**Notes:** 600 req/s is the highest rate that was tried and passed for read and mixed, not a measured maximum: the application used about 110% of its 200% CPU there. Runs 6 and 7 showed that results depend on how warm the JVM is, which may also explain failing steps here.

### Run 6: booking measured again, failed at once

- **When:** 23:14 to 23:17
- **Command:** `RATES="200 250 300 350 400" loadtest/run.sh book`
- **Load:** as the book profile of run 5, but the first step after the warm-up was 200 req/s (run 5 had a 100 req/s step in between). GC and PostgreSQL logging switched on

#### Requests per second: book

| run | target | req/s | p50 ms | p95 ms | p99 ms | failed | dropped | pass | app CPU | db CPU | redis CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|---|--:|--:|--:|--:|--:|
| book ladder | 200 | 183 | 4920 | 6678 | 7054 | 0% | 8.62% | **no** | 204% | 94% | 7% | 34% | 423 MB |

Stock check: 16124 tickets taken from the hot zone, 16124 in orders.

**book: no rate was held for 180s.**

**Notes:** In the logs: no ERROR, no statement over 1 s, no lock wait, garbage collections of at most about 110 ms. The application used both cores for the whole step.

### Run 7: is it the warm-up?

- **When:** about 23:19 to 23:27
- **Command:** `a one-off script (not in the repository) using loadtest/script.js`
- **Load:** one fresh stack, 60 s at 100 bookings/s, then 200/s five times in a row and 300/s once, 60 s each, 10 s apart

| attempt | p50 ms | p95 ms | not sent on time | passed | application CPU samples over the run |
|---|--:|--:|--:|---|---|
| warm-up, 100/s | 7,005 | 8,576 | 10.7% | no | 211 201 202 203 201 203 205 202 |
| 200/s, 1st | 13 | 2,839 | 2.8% | no | 220 195 183 151 130 87 81 |
| 200/s, 2nd | 11 | 32 | 0% | yes | 88 84 84 71 93 82 83 |
| 200/s, 3rd | 11 | 199 | 0% | yes | 87 84 90 91 81 81 77 |
| 200/s, 4th | 10 | 14 | 0% | yes | 80 88 76 83 77 75 89 |
| 200/s, 5th | 10 | 14 | 0% | yes | 77 81 80 90 78 80 80 |
| 300/s | 11 | 2,192 | 2.0% | no | 122 133 202 209 118 105 112 |

**Notes:** The same load goes from failing to passing without any change but time under load. The likely cause is the JIT compiler competing for the two cores; no compiler log was taken.

### Run 8: sale day rehearsal

- **When:** 23:27 to 23:32
- **Command:** `MINUTES=3 BASE=20 PEAK=40 BIDDERS=15 SETTLE=70 loadtest/soak.sh`
- **Load:** 3 minutes of the sale day scenario, to find mistakes in the script

- 3 minutes; shoppers 20, peak 40 when the sale opens at minute 0.3; 15 bidders

#### Minute by minute

CPU: 200% = both cores busy. Memory and orders are the last sample of the minute.

| minute | req/s | p95 ms | failed | app CPU | app MB | db CPU | lock waits (max) | orders paid | pending | cancelled |
|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 0 | 18 | 104 | 0% | 70% | 627 | 7% | 0 | 5 | 22 | 0 |
| 1 | 20 | 25 | 0% | 22% | 631 | 5% | 0 | 29 | 17 | 0 |
| 2 | 19 | 22 | 0% | 15% | 622 | 7% | 0 | 45 | 22 | 0 |
| 3 | 3 | 22 | 0% | 4% | 621 | 3% | 0 | 50 | 22 | 0 |

#### By endpoint

| endpoint | requests | p50 ms | p95 ms | p99 ms | max ms | failed |
|---|--:|--:|--:|--:|--:|--:|
| auctions | 87 | 15 | 294 | 391 | 406 | 0% |
| auction | 1523 | 7 | 12 | 23 | 189 | 0% |
| bid-history | 227 | 6 | 10 | 13 | 18 | 0% |
| bid | 398 | 20 | 29 | 41 | 273 | 0% |
| book | 71 | 28 | 61 | 258 | 259 | 0% |
| event-detail | 134 | 10 | 20 | 88 | 122 | 0% |
| event-list | 130 | 7 | 19 | 76 | 204 | 0% |
| ipn | 60 | 25 | 40 | 56 | 58 | 0% |
| leaderboard | 532 | 7 | 13 | 109 | 193 | 0% |
| login | 56 | 90 | 1129 | 1133 | 1137 | 0% |
| orders | 77 | 7 | 10 | 12 | 18 | 0% |
| order | 58 | 9 | 13 | 21 | 28 | 0% |
| pay | 60 | 19 | 30 | 120 | 231 | 0% |
| return | 58 | 6 | 9 | 11 | 11 | 0% |
| seat-map | 38 | 13 | 26 | 46 | 47 | 0% |
| tickets | 50 | 11 | 15 | 16 | 17 | 0% |

Total: 3559 requests, 17 req/s on average.

#### What happened

| | count |
|---|--:|
| bookings | 71 |
| payments ok | 50 |
| payments declined | 8 |
| duplicate ipn answered 02 | 2 |
| abandoned | 12 |
| seat conflicts | 0 |
| sold out | 0 |
| not on sale | 0 |
| bids accepted | 306 |
| bids outbid | 89 |
| bids too late | 3 |
| auction orders paid | 0 |
| auction orders ignored | 1 |
| paid but not applied | 0 |
| unexpected | 0 |

#### Data after the run

| check | found (must be 0) |
|---|--:|
| a seat with two live tickets | 0 |
| a paid order whose tickets do not match its lines | 0 |
| a ticket on an order that is not paid | 0 |
| a standing zone whose counter does not match orders and auctions | 0 |
| a sold seat without a ticket | 0 |
| a ticket on a seat that is not sold | 0 |
| a held seat without an unpaid order | 0 |
| a paid order without exactly one successful payment | 0 |
| a successful payment on an order that is not paid | 0 |
| an auction price that is not its highest bid | 0 |
| an auction whose bid count is wrong | 0 |
| a bid below the one before plus the increment | 0 |
| an auction still live 2 minutes after its end | 0 |
| an unpaid order 12 minutes past its deadline | 0 |
| a stored payment callback that was not processed | 0 |

- auction offers PENDING: 9
- auctions AWAITING_PAYMENT: 9
- auctions FAILED: 1
- bids total: 306
- orders PAID: 50
- orders PENDING_PAYMENT: 30
- payments FAILED: 8
- payments PENDING: 2
- payments SUCCEEDED: 50

#### Health

- app: status running, restarts 0, killed for memory false
- database: status running, restarts 0, killed for memory false
- cache: status running, restarts 0, killed for memory false
- application log: 0 ERROR and 2 WARN lines
- database log: 0 deadlocks, 0 lock waits over 1 s, 0 statements over 1 s
- garbage collection: 63 pauses, 0.5 s in total, longest 40 ms

Most frequent WARN and ERROR messages:

```
      1 WARN o.s.core.events.SpringDocAppInitializer  : SpringDoc /vN/api-docs endpoint is enabled by default. To disable it in production, set the property 'springdoc.api-docs.enabled=false'
      1 WARN o.s.core.events.SpringDocAppInitializer  : SpringDoc /swagger-ui.html endpoint is enabled by default. To disable it in production, set the property 'springdoc.swagger-ui.enabled=false'
```

### Run 9: sale day, 30 minutes

- **When:** 23:33 to 00:05 (30 min of load)
- **Command:** `make sale-day`
- **Load:** 300 shoppers, 1,000 from minute 3 to about 10, then 300; 150 bidders on 10 auctions; real logins; callbacks signed by the script; no warm-up (see benchmarks.md, "Sale day")

- 30 minutes; shoppers 300, peak 1000 when the sale opens at minute 3.0; 150 bidders

#### Minute by minute

CPU: 200% = both cores busy. Memory and orders are the last sample of the minute.

| minute | req/s | p95 ms | failed | app CPU | app MB | db CPU | lock waits (max) | orders paid | pending | cancelled |
|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 0 | 38 | 6652 | 1.79% | 119% | 613 | 7% | 0 | 2 | 12 | 0 |
| 1 | 97 | 18 | 0% | 86% | 627 | 11% | 0 | 40 | 46 | 0 |
| 2 | 105 | 15 | 0% | 49% | 631 | 16% | 0 | 117 | 80 | 0 |
| 3 | 173 | 380 | 0% | 134% | 634 | 14% | 0 | 337 | 383 | 0 |
| 4 | 209 | 18 | 0% | 103% | 636 | 28% | 0 | 1001 | 649 | 0 |
| 5 | 231 | 24 | 0% | 89% | 633 | 33% | 0 | 1650 | 793 | 0 |
| 6 | 225 | 13 | 0% | 66% | 635 | 31% | 0 | 2406 | 1014 | 0 |
| 7 | 216 | 12 | 0% | 64% | 636 | 26% | 0 | 2937 | 955 | 0 |
| 8 | 220 | 12 | 0% | 58% | 636 | 25% | 0 | 3203 | 1035 | 0 |
| 9 | 212 | 12 | 0% | 51% | 637 | 23% | 0 | 3555 | 1142 | 0 |
| 10 | 169 | 12 | 0% | 49% | 636 | 18% | 0 | 3834 | 1117 | 0 |
| 11 | 138 | 10 | 0% | 41% | 634 | 15% | 0 | 3958 | 1121 | 0 |
| 12 | 122 | 9 | 0% | 33% | 645 | 14% | 0 | 4037 | 1142 | 0 |
| 13 | 101 | 12 | 0% | 28% | 645 | 12% | 0 | 4132 | 1178 | 0 |
| 14 | 133 | 11 | 0% | 37% | 645 | 12% | 0 | 4233 | 1199 | 0 |
| 15 | 130 | 11 | 0% | 38% | 645 | 14% | 0 | 4330 | 1231 | 0 |
| 16 | 101 | 12 | 0% | 29% | 646 | 14% | 0 | 4428 | 1232 | 3 |
| 17 | 134 | 10 | 0% | 38% | 646 | 14% | 0 | 4530 | 1251 | 22 |
| 18 | 135 | 10 | 0% | 40% | 646 | 16% | 0 | 4608 | 1258 | 44 |
| 19 | 110 | 14 | 0% | 34% | 646 | 14% | 0 | 4748 | 1183 | 177 |
| 20 | 156 | 12 | 0% | 45% | 646 | 18% | 0 | 4874 | 1086 | 372 |
| 21 | 158 | 12 | 0% | 44% | 646 | 17% | 0 | 5055 | 925 | 566 |
| 22 | 105 | 14 | 0% | 30% | 647 | 12% | 0 | 5225 | 806 | 750 |
| 23 | 161 | 11 | 0% | 44% | 646 | 14% | 0 | 5371 | 711 | 828 |
| 24 | 170 | 8 | 0% | 45% | 647 | 17% | 0 | 5467 | 578 | 981 |
| 25 | 102 | 12 | 0% | 27% | 647 | 12% | 0 | 5566 | 605 | 981 |
| 26 | 167 | 7 | 0% | 42% | 647 | 16% | 0 | 5674 | 581 | 1031 |
| 27 | 200 | 7 | 0% | 50% | 638 | 16% | 0 | 5766 | 587 | 1053 |
| 28 | 58 | 10 | 0% | 17% | 638 | 7% | 0 | 5865 | 577 | 1077 |
| 29 | 39 | 14 | 0% | 12% | 637 | 4% | 0 | 5915 | 557 | 1098 |
| 30 | 1 | 19 | 0% | 1% | 636 | 2% | 0 | 5924 | 523 | 1127 |

#### By endpoint

| endpoint | requests | p50 ms | p95 ms | p99 ms | max ms | failed |
|---|--:|--:|--:|--:|--:|--:|
| auctions | 6355 | 5 | 9 | 3505 | 9601 | 0% |
| auction | 90305 | 4 | 6 | 21 | 5704 | 0% |
| bid-history | 13442 | 4 | 6 | 10 | 588 | 0% |
| bid | 2557 | 12 | 35 | 486 | 1597 | 0% |
| book | 9233 | 13 | 39 | 488 | 10001 | 0.01% |
| event-detail | 28857 | 5 | 8 | 140 | 9440 | 0% |
| event-list | 28853 | 3 | 5 | 100 | 8957 | 0% |
| ipn | 6886 | 13 | 27 | 276 | 8974 | 0% |
| leaderboard | 31527 | 4 | 5 | 20 | 5398 | 0% |
| login | 1190 | 79 | 8566 | 10000 | 10001 | 3.28% |
| orders | 6345 | 3 | 5 | 6 | 72 | 0% |
| order | 6534 | 4 | 7 | 167 | 558 | 0% |
| pay | 6603 | 11 | 32 | 370 | 10000 | 0.02% |
| refresh | 3261 | 8 | 13 | 22 | 258 | 0% |
| return | 6541 | 4 | 6 | 154 | 602 | 0% |
| seat-map | 4599 | 7 | 23 | 317 | 8566 | 0% |
| tickets | 5918 | 3 | 10 | 105 | 605 | 0% |

Total: 259006 requests, 142 req/s on average.

#### What happened

| | count |
|---|--:|
| bookings | 7562 |
| payments ok | 5918 |
| payments declined | 616 |
| duplicate ipn answered 02 | 345 |
| abandoned | 1130 |
| seat conflicts | 956 |
| sold out | 7831 |
| not on sale | 457 |
| bids accepted | 2017 |
| bids outbid | 505 |
| bids too late | 35 |
| auction orders paid | 5 |
| auction orders ignored | 5 |
| paid but not applied | 0 |
| unexpected | 41 |

#### Data after the run

| check | found (must be 0) |
|---|--:|
| a seat with two live tickets | 0 |
| a paid order whose tickets do not match its lines | 0 |
| a ticket on an order that is not paid | 0 |
| a standing zone whose counter does not match orders and auctions | 0 |
| a sold seat without a ticket | 0 |
| a ticket on a seat that is not sold | 0 |
| a held seat without an unpaid order | 0 |
| a paid order without exactly one successful payment | 0 |
| a successful payment on an order that is not paid | 0 |
| an auction price that is not its highest bid | 0 |
| an auction whose bid count is wrong | 0 |
| a bid below the one before plus the increment | 0 |
| an auction still live 2 minutes after its end | 0 |
| an unpaid order 12 minutes past its deadline | 0 |
| a stored payment callback that was not processed | 0 |

- auction offers ACCEPTED: 5
- auction offers EXPIRED: 2
- auction offers PENDING: 5
- auctions AWAITING_PAYMENT: 5
- auctions SETTLED: 5
- bids total: 2017
- orders CANCELLED: 1173
- orders PAID: 5925
- orders PENDING_PAYMENT: 476
- payments FAILED: 616
- payments PENDING: 62
- payments SUCCEEDED: 5925

#### Health

- app: status running, restarts 0, killed for memory false
- database: status running, restarts 0, killed for memory false
- cache: status running, restarts 0, killed for memory false
- application log: 0 ERROR and 2 WARN lines
- database log: 0 deadlocks, 0 lock waits over 1 s, 0 statements over 1 s
- garbage collection: 942 pauses, 5.4 s in total, longest 41 ms

Most frequent WARN and ERROR messages:

```
      1 WARN o.s.core.events.SpringDocAppInitializer  : SpringDoc /vN/api-docs endpoint is enabled by default. To disable it in production, set the property 'springdoc.api-docs.enabled=false'
      1 WARN o.s.core.events.SpringDocAppInitializer  : SpringDoc /swagger-ui.html endpoint is enabled by default. To disable it in production, set the property 'springdoc.swagger-ui.enabled=false'
```

**Notes:** All 41 unexpected answers were 10 s timeouts between 23:34:02 and 23:34:04: 39 logins, 1 booking, 1 payment start, about 10 s after the 150 bidders logged in at the same moment.

## 2026-11-26

### Run 10: rehearsal of the concurrency test

- **When:** 00:43 to 00:46
- **Command:** `ROUNDS=1 LEVELS="5 20" LEVEL_SECONDS=20 CONFIRM=20 WARM_MIN=2 WARM_MAX=2 COOLDOWN=3 KEEP=1 loadtest/run.sh concurrency`
- **Load:** 70% reads, 30% bookings, 5 and 20 requests open at once, 20 s each

- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 5 20; 20s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

#### Round 1, started 00:43:39

Warm-up, not counted: 2 runs at 50 requests at once, req/s 125 216.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 5 | 206 | 23 | 72 | 80 | 59 | 78 | 0% | 0 | 5 | good |
| ladder | 20 | 310 | 63 | 175 | 190 | 89 | 188 | 0% | 0 | 20 | good |
| confirm | 20 | 365 | 54 | 119 | 184 | 83 | 180 | 0% | 0 | 20 | good |

Server side (CPU: 100% = one core; connections: pool of 10).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 5 |  | 193% | 58% | 8% | 26% | 58 MB |
| ladder | 20 |  | 199% | 95% | 9% | 45% | 67 MB |
| confirm | 20 |  | 198% | 92% | 9% | 54% | 65 MB |

Stock check: 10280 tickets taken from the hot zone, 10280 in orders.

**Highest rate without breaking: 365 req/s**, with 20 requests open, p95 119 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 20** (held for 20s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 00:46:20.

**Notes:** The server-side columns are empty because of a syntax error in the script, fixed right after; the fixed code read the saved samples correctly.

### Run 11: requests open at once, first round (second round lost to sleep)

- **When:** 00:46 to 01:13; the second round started at 01:14 and was cut off
- **Command:** `make load-test PROFILE=concurrency`
- **Load:** 70% reads (half the cached event list, half one uncached event) and 30% bookings (one standing ticket, all in
  one zone). Closed model: every client sends its next request as soon as the answer arrives, so the number of clients is
  the number of requests open. Warm-up in 60 s runs at 50 open requests until the rate changes by under 10% (3 to 6 runs).
  Levels 10 to 9,600, 10 s of arriving then 60 s measured, 15 s between levels; one level between the last good and the
  first slow one; the best good level again for 180 s. Request timeout 10 s. Orders stay payable for 120 minutes so the
  cancellation job stays idle. Thread and connection pool figures are read every few seconds from the actuator metrics,
  on a port of their own (`loadtest/compose.metrics.yaml`)
- **Host at the start:** load average 6.0 (the rehearsal had just ended), a web browser open using about 10% of one core,
  15.6 GiB free

- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 10 25 50 100 200 400 800 1600 3200 6400 9600; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

#### Round 1, started 00:47:06

Warm-up, not counted: 6 runs at 50 requests at once, req/s 196 290 327 380 512 509.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 10 | 588 | 16 | 63 | 68 | 52 | 67 | 0% | 0 | 9 | good |
| ladder | 25 | 533 | 46 | 116 | 170 | 74 | 165 | 0% | 0 | 24 | good |
| ladder | 50 | 519 | 95 | 295 | 386 | 110 | 374 | 0% | 0 | 49 | good |
| ladder | 100 | 505 | 196 | 637 | 868 | 279 | 804 | 0% | 0 | 99 | slow |
| ladder | 200 | 508 | 391 | 1309 | 1809 | 524 | 1705 | 0% | 0 | 199 | slow |
| ladder | 400 | 526 | 756 | 1665 | 2069 | 900 | 1978 | 0% | 0 | 398 | slow |
| ladder | 800 | 520 | 1530 | 2493 | 2906 | 1728 | 2802 | 0% | 0 | 796 | slow |
| ladder | 1600 | 549 | 2922 | 3904 | 4308 | 3216 | 4222 | 0% | 0 | 1605 | slow |
| ladder | 3200 | 547 | 5830 | 6986 | 7425 | 6315 | 7329 | 0% | 0 | 3191 | slow |
| ladder | 6400 | 642 | 8454 | 10001 | 10004 | 10001 | 10001 | 99.74% | 38392 | 5424 | **broken** |
| between | 75 | 503 | 148 | 475 | 607 | 190 | 584 | 0% | 0 | 74 | good |
| confirm | 75 | 514 | 145 | 479 | 605 | 194 | 585 | 0% | 0 | 74 | good |

Server side (CPU: 100% = one core; connections: pool of 10).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 10 | 10 | 10 | 0 | 5.8 | 0.0 | 5.3 | 200% | 153% | 15% | 80% | 69 MB |
| ladder | 25 | 25 | 10 | 15 | 10.7 | 8.6 | 8.7 | 185% | 141% | 12% | 80% | 75 MB |
| ladder | 50 | 50 | 10 | 39 | 11.2 | 38.4 | 9.0 | 198% | 154% | 12% | 85% | 83 MB |
| ladder | 100 | 100 | 10 | 90 | 11.6 | 103.7 | 9.0 | 197% | 153% | 12% | 87% | 101 MB |
| ladder | 200 | 200 | 10 | 190 | 11.3 | 226.7 | 8.7 | 186% | 134% | 11% | 83% | 136 MB |
| ladder | 400 | 200 | 10 | 191 | 11.2 | 225.3 | 8.8 | 178% | 136% | 12% | 89% | 200 MB |
| ladder | 800 | 200 | 10 | 191 | 11.1 | 224.4 | 9.1 | 198% | 155% | 13% | 91% | 335 MB |
| ladder | 1600 | 200 | 10 | 190 | 10.7 | 216.6 | 9.0 | 193% | 159% | 13% | 90% | 604 MB |
| ladder | 3200 | 200 | 10 | 188 | 10.6 | 215.8 | 9.0 | 200% | 150% | 13% | 91% | 1142 MB |
| ladder | 6400 | 200 | 10 | 190 | 11.4 | 231.0 | 9.1 | 196% | 138% | 13% | 111% | 2219 MB |
| between | 75 | 75 | 10 | 65 | 11.6 | 74.1 | 8.8 | 178% | 135% | 12% | 81% | 90 MB |
| confirm | 75 | 75 | 10 | 65 | 11.3 | 70.6 | 8.9 | 193% | 149% | 12% | 84% | 106 MB |

Stock check: 200516 tickets taken from the hot zone, 200516 in orders.

**Highest rate without breaking: 588 req/s**, with 10 requests open, p95 63 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 75** (held for 180s: yes).
**Broke (1% or more failed) at 6400 requests open.**
Round 1 ended 01:13:39.

#### Round 2, started 01:14:00

**What happened to round 2:** the laptop's idle daemon suspended the machine at 01:16:34, 30 minutes after the last
input. It resumed at 05:52:59. The round continued with access tokens that had expired (2 h), so it was stopped and
thrown away. `run.sh` and `soak.sh` now hold a systemd sleep inhibitor while they run.

### Run 12: requests open at once, second round

- **When:** 05:55 to 06:21 (the script calls it round 1 of this invocation)
- **Command:** `ROUNDS=1 make load-test PROFILE=concurrency`
- **Load:** as run 11, on a new stack
- **Host at the start:** load average 3.1 (falling after the stopped run), browser nearly idle, 15.7 GiB free; no suspend
  during the run

- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 10 25 50 100 200 400 800 1600 3200 6400 9600; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

#### Round 2, started 05:55:15

Warm-up, not counted: 6 runs at 50 requests at once, req/s 166 216 265 311 401 506.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 10 | 506 | 19 | 65 | 70 | 53 | 69 | 0% | 0 | 9 | good |
| ladder | 25 | 525 | 46 | 115 | 170 | 75 | 165 | 0% | 0 | 24 | good |
| ladder | 50 | 531 | 93 | 295 | 386 | 106 | 371 | 0% | 0 | 49 | good |
| ladder | 100 | 506 | 196 | 621 | 874 | 279 | 804 | 0% | 0 | 99 | slow |
| ladder | 200 | 502 | 395 | 1313 | 1793 | 527 | 1696 | 0% | 0 | 198 | slow |
| ladder | 400 | 527 | 756 | 1701 | 2124 | 925 | 2018 | 0% | 0 | 399 | slow |
| ladder | 800 | 534 | 1493 | 2477 | 2928 | 1780 | 2809 | 0% | 0 | 797 | slow |
| ladder | 1600 | 507 | 3129 | 4202 | 4675 | 3501 | 4577 | 0% | 0 | 1588 | slow |
| ladder | 3200 | 497 | 6475 | 7779 | 8276 | 7082 | 8156 | 0% | 0 | 3219 | slow |
| ladder | 6400 | 641 | 8137 | 10001 | 10004 | 10001 | 10001 | 99.79% | 38383 | 5216 | **broken** |
| between | 75 | 503 | 148 | 490 | 658 | 198 | 604 | 0% | 0 | 74 | good |
| confirm | 75 | 486 | 153 | 495 | 675 | 201 | 612 | 0% | 0 | 74 | good |

Server side (CPU: 100% = one core; connections: pool of 10).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 10 | 10 | 10 | 0 | 6.3 | 0.0 | 4.9 | 202% | 162% | 15% | 81% | 66 MB |
| ladder | 25 | 25 | 10 | 14 | 10.8 | 8.4 | 8.8 | 198% | 149% | 13% | 80% | 74 MB |
| ladder | 50 | 50 | 10 | 41 | 11.1 | 40.0 | 9.1 | 187% | 151% | 12% | 81% | 85 MB |
| ladder | 100 | 100 | 10 | 90 | 11.4 | 102.2 | 9.0 | 201% | 147% | 12% | 86% | 102 MB |
| ladder | 200 | 200 | 10 | 185 | 11.4 | 230.1 | 8.9 | 195% | 143% | 13% | 86% | 135 MB |
| ladder | 400 | 200 | 10 | 190 | 11.1 | 225.3 | 8.8 | 188% | 149% | 12% | 91% | 202 MB |
| ladder | 800 | 200 | 10 | 190 | 10.8 | 219.7 | 8.8 | 191% | 141% | 13% | 89% | 335 MB |
| ladder | 1600 | 200 | 10 | 188 | 11.4 | 232.9 | 9.0 | 201% | 132% | 11% | 80% | 607 MB |
| ladder | 3200 | 200 | 10 | 189 | 11.8 | 238.9 | 8.8 | 190% | 145% | 12% | 85% | 1137 MB |
| ladder | 6400 | 200 | 10 | 190 | 12.4 | 249.5 | 9.2 | 197% | 130% | 12% | 115% | 2206 MB |
| between | 75 | 75 | 10 | 63 | 11.5 | 71.7 | 9.0 | 200% | 159% | 12% | 86% | 91 MB |
| confirm | 75 | 75 | 10 | 66 | 11.9 | 74.2 | 9.0 | 202% | 154% | 14% | 86% | 104 MB |

Stock check: 188401 tickets taken from the hot zone, 188401 in orders.

**Highest rate without breaking: 534 req/s**, with 800 requests open, p95 2477 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 75** (held for 180s: yes).
**Broke (1% or more failed) at 6400 requests open.**
Round 2 ended 06:21:50.

**Notes on runs 11 and 12:** warm-up used all six runs both times; in run 12 the rate was still climbing at the last one
(401 to 506 req/s), so its first level may be slightly low. `req/s x avg` (Little's law) stays within 5% of the number of
open requests from 25 to 3,200 in both rounds (about 9.5 at 10), which checks the measurement. At 6,400 nearly every request timed out. k6 used
at most about 1.2 of the 7 threads left to it.

### Run 13: smoke check before committing

- **When:** 06:22, a few minutes
- **Command:** `make load-test PROFILE=smoke`
- **Load:** as run 2

| run | target | req/s | p50 ms | p95 ms | p99 ms | failed |
|---|--:|--:|--:|--:|--:|--:|
| read | 20 | 20 | 9 | 17 | 18 | 0% |
| book | 20 | 20 | 25 | 32 | 33 | 0% |
| mixed | 20 | 20 | 8 | 27 | 33 | 0% |

100 quick requests from one user: none refused. 409 tickets taken from the hot zone, 409 in orders.

### Run 14: first trial of two instances behind nginx

- **When:** 08:40 to 08:43, **on battery** (the numbers are only a check that the setup works)
- **Command:** `APP_REPLICAS=2 ROUNDS=1 LEVELS="20" LEVEL_SECONDS=20 CONFIRM=15 WARM_MIN=1 WARM_MAX=1 WARM_CLIENTS=20 loadtest/run.sh concurrency`
- **Scripts:** `loadtest/compose.scale.yaml` and `loadtest/nginx.conf` are new and, like the change to `run.sh`, were not
  yet committed during runs 14 to 18

- Commit 8525aab
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 2 x app 2 CPU / 2 GB behind nginx 1 CPU, PostgreSQL 2 CPU / 1 GB, Redis 1 CPU; pool 10
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 20; 20s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

#### Round 1, started 08:41:11

Warm-up, not counted: 1 runs at 20 requests at once, req/s 128.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 20 | 333 | 59 | 195 | 290 | 84 | 269 | 0% | 0 | 20 | good |
| confirm | 20 | 533 | 37 | 102 | 161 | 66 | 148 | 0% | 0 | 20 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 2).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 20 | 27 | 16 | 2 | 22.1 | 0.5 | 10.6 | 361% | 77% | 9% | 6% | 39% | 64 MB |
| confirm | 20 | 21 | 12 | 0 | 11.2 | 0.1 | 9.3 | 388% | 105% | 13% | 9% | 46% | 67 MB |

Stock check: 6992 tickets taken from the hot zone, 6992 in orders.

Requests answered by each instance since it started: 11637 11637.

**Highest rate without breaking: 533 req/s**, with 20 requests open, p95 102 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 20** (held for 15s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 08:43:14.

**Notes:** both instances started together on an empty database; one applied the 19 migrations, the other found the
schema up to date. No error in any log.

### Run 15: smoke check of the single instance after the script change

- **When:** 08:43, on battery
- **Command:** `loadtest/run.sh smoke`

- Commit 8525aab
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 2 CPU / 2 GB, PostgreSQL 2 CPU / 1 GB, Redis 1 CPU; pool 10
- k6 v2.0.0 on the same machine; pass = p95 < 500 ms, failed < 1%, dropped < 1%
- Other containers running during the test: none

| run | target | req/s | p50 ms | p95 ms | p99 ms | failed | dropped | pass | app CPU | db CPU | redis CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|---|--:|--:|--:|--:|--:|
| read smoke | 20 | 20 | 11 | 63 | 89 | 0% | 0% | yes | 108% | 5% | 4% | 8% | 68 MB |
| book smoke | 20 | 20 | 29 | 97 | 150 | 0% | 0% | yes | 103% | 12% | 3% | 10% | 68 MB |
| mixed smoke | 20 | 20 | 11 | 32 | 39 | 0% | 0% | yes | 48% | 6% | 6% | 10% | 66 MB |

100 quick requests from one user: none refused.

Stock check: 364 tickets taken from the hot zone, 364 in orders.

### Run 16: one or two instances, 2 or 4 database CPUs

- **When:** 17:57 to 20:05, on mains power. CPU settings: energy preference `balance_performance`, governor `powersave`
  (read at the start); firmware profile (`platform_profile`) `balanced-performance`, which the `lenovo-wmi-gamezone` driver uses for Lenovo's
  Performance mode, and power-profiles-daemon `balanced` (both read after the run, at 20:10; the daemon logs that it does
  not know the firmware value)
- **Command:** eight runs of `ROUNDS=1 LEVELS="50 100 150 200 400" LEVEL_SECONDS=60 CONFIRM=60 loadtest/run.sh concurrency`,
  with `APP_REPLICAS` (unset: no nginx), `DB_CPUS` and `WARM_CLIENTS` (50 per instance) per configuration. Four
  configurations, two passes, the second in reverse order
- **Load:** as run 11, apart from the levels

| order | run | started | ended |
|--:|---|---|---|
| 1 | direct-db2, pass 1 | 17:57:47 | 18:16:07 |
| 2 | nginx1-db2, pass 1 | 18:16:07 | 18:27:19 |
| 3 | nginx2-db2, pass 1 | 18:27:19 | 18:43:47 |
| 4 | nginx2-db4, pass 1 | 18:43:47 | 19:00:15 |
| 5 | nginx2-db4, pass 2 | 19:00:15 | 19:16:40 |
| 6 | nginx2-db2, pass 2 | 19:16:40 | 19:34:15 |
| 7 | nginx1-db2, pass 2 | 19:34:15 | 19:51:36 |
| 8 | direct-db2, pass 2 | 19:51:36 | 20:05:38 |

**CPU clock during each run** (sampled every 15 s, cooldowns included: the mean over the 12 threads of
`scaling_cur_freq`, and the hottest thermal zone). It was **not** the same from one configuration to the next.

| run | mean MHz | samples under 1.2 GHz | samples over 2.5 GHz | mean °C | highest °C |
|---|--:|--:|--:|--:|--:|
| direct-db2, pass 1 | 1350 | 64% | 11% | 48 | 63 |
| nginx1-db2, pass 1 | 1537 | 55% | 18% | 49 | 64 |
| nginx2-db2, pass 1 | 1480 | 56% | 14% | 51 | 70 |
| nginx2-db4, pass 1 | 2181 | 36% | 47% | 65 | 86 |
| nginx2-db4, pass 2 | 2320 | 29% | 55% | 67 | 88 |
| nginx2-db2, pass 2 | 1605 | 57% | 20% | 55 | 74 |
| nginx1-db2, pass 2 | 1250 | 68% | 10% | 49 | 84 |
| direct-db2, pass 2 | 1211 | 77% | 7% | 48 | 63 |

#### direct-db2, pass 1

- Commit bff74cf
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 2 CPU / 2 GB, PostgreSQL 2 CPU / 1 GB, Redis 1 CPU; pool 10
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 50 100 150 200 400; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 17:59:13

Warm-up, not counted: 6 runs at 50 requests at once, req/s 113 180 211 291 371 542.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 50 | 534 | 93 | 293 | 371 | 104 | 348 | 0% | 0 | 49 | good |
| ladder | 100 | 557 | 178 | 603 | 804 | 256 | 769 | 0% | 0 | 99 | slow |
| ladder | 150 | 551 | 270 | 961 | 1301 | 396 | 1206 | 0% | 0 | 149 | slow |
| ladder | 200 | 731 | 273 | 1009 | 1466 | 388 | 1335 | 0% | 0 | 199 | slow |
| ladder | 400 | 533 | 744 | 1696 | 2195 | 925 | 2081 | 0% | 0 | 397 | slow |
| between | 75 | 612 | 121 | 411 | 583 | 185 | 532 | 0% | 0 | 74 | good |
| confirm | 75 | 589 | 126 | 414 | 572 | 184 | 517 | 0% | 0 | 74 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 50 | 50 | 10 | 41 | 11.1 | 41.0 | 9.0 | 179% | 147% | 13% | - | 81% | 82 MB |
| ladder | 100 | 100 | 10 | 90 | 10.5 | 94.3 | 8.9 | 187% | 148% | 12% | - | 84% | 103 MB |
| ladder | 150 | 150 | 10 | 139 | 10.5 | 152.5 | 9.0 | 201% | 146% | 12% | - | 85% | 117 MB |
| ladder | 200 | 200 | 10 | 189 | 8.1 | 164.1 | 9.0 | 194% | 146% | 13% | - | 84% | 139 MB |
| ladder | 400 | 200 | 10 | 190 | 10.9 | 221.1 | 9.0 | 199% | 150% | 12% | - | 91% | 202 MB |
| between | 75 | 75 | 10 | 64 | 9.5 | 59.6 | 9.0 | 199% | 155% | 13% | - | 85% | 91 MB |
| confirm | 75 | 75 | 10 | 65 | 9.8 | 62.3 | 9.0 | 199% | 151% | 12% | - | 85% | 93 MB |

Stock check: 118908 tickets taken from the hot zone, 118908 in orders.

Requests answered by each instance since it started: 397669.

**Highest rate without breaking: 731 req/s**, with 200 requests open, p95 1009 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 75** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 18:16:06.

#### nginx1-db2, pass 1

- Commit bff74cf
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 2 CPU / 2 GB behind nginx 1 CPU, PostgreSQL 2 CPU / 1 GB, Redis 1 CPU; pool 10
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 50 100 150 200 400; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 18:16:33

Warm-up, not counted: 3 runs at 50 requests at once, req/s 168 230 234.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 50 | 277 | 178 | 505 | 688 | 207 | 618 | 0% | 0 | 49 | slow |
| ladder | 100 | 346 | 286 | 919 | 1277 | 396 | 1193 | 0% | 0 | 99 | slow |
| ladder | 150 | 525 | 283 | 982 | 1338 | 399 | 1264 | 0% | 0 | 149 | slow |
| ladder | 200 | 474 | 419 | 1405 | 1905 | 579 | 1803 | 0% | 0 | 198 | slow |
| ladder | 400 | 548 | 726 | 1691 | 2160 | 969 | 2055 | 0% | 0 | 398 | slow |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 50 | 50 | 10 | 36 | 21.5 | 64.0 | 9.2 | 198% | 91% | 8% | 7% | 50% | 81 MB |
| ladder | 100 | 99 | 10 | 87 | 17.0 | 146.4 | 9.0 | 187% | 99% | 9% | 8% | 62% | 98 MB |
| ladder | 150 | 150 | 10 | 140 | 11.2 | 162.0 | 9.0 | 183% | 136% | 12% | 10% | 80% | 117 MB |
| ladder | 200 | 200 | 10 | 183 | 12.1 | 239.5 | 8.9 | 189% | 140% | 12% | 10% | 86% | 133 MB |
| ladder | 400 | 200 | 10 | 189 | 10.6 | 215.6 | 8.8 | 188% | 147% | 12% | 10% | 87% | 203 MB |

Stock check: 57128 tickets taken from the hot zone, 57128 in orders.

Requests answered by each instance since it started: 191581.

**Highest rate without breaking: 548 req/s**, with 400 requests open, p95 1691 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 0** (held for 60s: no).
**Never broke; the highest level tried is in the table.**
Round 1 ended 18:27:18.

#### nginx2-db2, pass 1

- Commit bff74cf
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 2 x app 2 CPU / 2 GB behind nginx 1 CPU, PostgreSQL 2 CPU / 1 GB, Redis 1 CPU; pool 10
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 50 100 150 200 400; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 18:27:47

Warm-up, not counted: 5 runs at 100 requests at once, req/s 328 429 568 491 466.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 50 | 451 | 110 | 459 | 653 | 114 | 596 | 0% | 0 | 50 | good |
| ladder | 100 | 512 | 195 | 801 | 1182 | 266 | 1093 | 0% | 0 | 100 | slow |
| ladder | 150 | 502 | 297 | 1357 | 1907 | 428 | 1796 | 0% | 0 | 149 | slow |
| ladder | 200 | 444 | 448 | 1594 | 2126 | 553 | 2006 | 0% | 0 | 199 | slow |
| ladder | 400 | 505 | 782 | 2535 | 3284 | 1066 | 3149 | 0% | 0 | 395 | slow |
| between | 75 | 473 | 157 | 659 | 960 | 192 | 889 | 0% | 0 | 74 | slow |
| confirm | 50 | 595 | 83 | 385 | 619 | 102 | 571 | 0% | 0 | 50 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 2).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 50 | 54 | 20 | 39 | 27.1 | 39.8 | 19.2 | 178% | 198% | 13% | 9% | 68% | 80 MB |
| ladder | 100 | 103 | 20 | 83 | 24.5 | 97.9 | 18.8 | 183% | 187% | 13% | 10% | 79% | 99 MB |
| ladder | 150 | 156 | 20 | 131 | 24.9 | 162.8 | 18.6 | 178% | 190% | 13% | 9% | 76% | 117 MB |
| ladder | 200 | 206 | 20 | 186 | 28.3 | 255.5 | 19.6 | 176% | 203% | 12% | 9% | 72% | 133 MB |
| ladder | 400 | 400 | 20 | 371 | 24.9 | 404.0 | 19.5 | 190% | 204% | 13% | 10% | 77% | 199 MB |
| between | 75 | 76 | 20 | 60 | 26.4 | 71.9 | 19.4 | 179% | 187% | 13% | 9% | 66% | 88 MB |
| confirm | 50 | 53 | 20 | 32 | 20.9 | 30.9 | 18.5 | 172% | 168% | 13% | 10% | 64% | 86 MB |

Stock check: 120399 tickets taken from the hot zone, 120399 in orders.

Requests answered by each instance since it started: 200220 200218.

**Highest rate without breaking: 595 req/s**, with 50 requests open, p95 385 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 50** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 18:43:45.

#### nginx2-db4, pass 1

- Commit bff74cf
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 2 x app 2 CPU / 2 GB behind nginx 1 CPU, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 50 100 150 200 400; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 18:44:15

Warm-up, not counted: 5 runs at 100 requests at once, req/s 245 334 541 1192 1170.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 50 | 1327 | 37 | 141 | 247 | 32 | 203 | 0% | 0 | 50 | good |
| ladder | 100 | 1338 | 74 | 284 | 476 | 77 | 401 | 0% | 0 | 99 | good |
| ladder | 150 | 1114 | 135 | 475 | 1340 | 143 | 1066 | 0% | 0 | 150 | good |
| ladder | 200 | 1400 | 144 | 575 | 845 | 164 | 760 | 0% | 0 | 201 | slow |
| ladder | 400 | 1049 | 380 | 1169 | 2953 | 525 | 2325 | 0% | 0 | 399 | slow |
| between | 175 | 1054 | 165 | 656 | 1482 | 220 | 1246 | 0% | 0 | 174 | slow |
| confirm | 150 | 1332 | 112 | 454 | 608 | 128 | 572 | 0% | 0 | 149 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 2).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 50 | 58 | 20 | 36 | 9.0 | 13.5 | 18.1 | 241% | 247% | 14% | 13% | 78% | 95 MB |
| ladder | 100 | 106 | 20 | 86 | 9.2 | 37.8 | 18.7 | 247% | 274% | 16% | 13% | 85% | 113 MB |
| ladder | 150 | 159 | 20 | 136 | 11.3 | 75.1 | 18.8 | 220% | 248% | 14% | 11% | 76% | 125 MB |
| ladder | 200 | 208 | 20 | 192 | 8.8 | 82.4 | 18.6 | 258% | 270% | 16% | 13% | 90% | 145 MB |
| ladder | 400 | 387 | 20 | 364 | 12.0 | 191.2 | 18.6 | 220% | 229% | 14% | 11% | 79% | 213 MB |
| between | 175 | 184 | 20 | 159 | 11.8 | 94.0 | 18.7 | 235% | 249% | 15% | 12% | 79% | 136 MB |
| confirm | 150 | 155 | 20 | 135 | 9.2 | 61.8 | 18.4 | 251% | 285% | 16% | 12% | 83% | 131 MB |

Stock check: 253931 tickets taken from the hot zone, 253931 in orders.

Requests answered by each instance since it started: 423631 423630.

**Highest rate without breaking: 1400 req/s**, with 200 requests open, p95 575 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 150** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 19:00:13.

#### nginx2-db4, pass 2

- Commit bff74cf
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 2 x app 2 CPU / 2 GB behind nginx 1 CPU, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 50 100 150 200 400; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 19:00:43

Warm-up, not counted: 5 runs at 100 requests at once, req/s 308 509 1525 1034 1122.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 50 | 1115 | 44 | 164 | 491 | 37 | 371 | 0% | 0 | 50 | good |
| ladder | 100 | 1604 | 62 | 256 | 346 | 68 | 325 | 0% | 0 | 99 | good |
| ladder | 150 | 1229 | 122 | 453 | 1094 | 130 | 774 | 0% | 0 | 149 | good |
| ladder | 200 | 1305 | 153 | 498 | 949 | 153 | 715 | 0% | 0 | 199 | good |
| ladder | 400 | 1317 | 302 | 911 | 1880 | 353 | 1174 | 0% | 0 | 398 | slow |
| between | 300 | 1034 | 284 | 949 | 2487 | 364 | 1821 | 0% | 0 | 293 | slow |
| confirm | 200 | 1262 | 158 | 672 | 971 | 186 | 851 | 0% | 0 | 199 | slow |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 2).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 50 | 54 | 20 | 34 | 10.8 | 16.5 | 18.1 | 205% | 239% | 14% | 11% | 71% | 90 MB |
| ladder | 100 | 112 | 20 | 84 | 7.5 | 31.2 | 18.2 | 271% | 289% | 17% | 13% | 95% | 121 MB |
| ladder | 150 | 160 | 20 | 132 | 9.7 | 65.5 | 18.6 | 229% | 248% | 15% | 12% | 79% | 127 MB |
| ladder | 200 | 208 | 20 | 184 | 9.4 | 87.6 | 18.9 | 252% | 272% | 15% | 13% | 84% | 150 MB |
| ladder | 400 | 390 | 20 | 377 | 9.2 | 157.5 | 18.5 | 250% | 262% | 15% | 12% | 90% | 215 MB |
| between | 300 | 308 | 20 | 285 | 11.5 | 149.8 | 18.7 | 196% | 253% | 13% | 9% | 76% | 179 MB |
| confirm | 200 | 210 | 20 | 184 | 9.6 | 91.2 | 18.3 | 234% | 275% | 14% | 12% | 83% | 144 MB |

Stock check: 276777 tickets taken from the hot zone, 276777 in orders.

Requests answered by each instance since it started: 460976 460975.

**Highest rate without breaking: 1604 req/s**, with 100 requests open, p95 256 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 200** (held for 60s: no).
**Never broke; the highest level tried is in the table.**
Round 1 ended 19:16:39.

#### nginx2-db2, pass 2

- Commit bff74cf
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 2 x app 2 CPU / 2 GB behind nginx 1 CPU, PostgreSQL 2 CPU / 1 GB, Redis 1 CPU; pool 10
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 50 100 150 200 400; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 19:17:09

Warm-up, not counted: 6 runs at 100 requests at once, req/s 210 343 461 616 475 491.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 50 | 484 | 102 | 423 | 633 | 112 | 592 | 0% | 0 | 49 | good |
| ladder | 100 | 577 | 172 | 713 | 1112 | 234 | 1021 | 0% | 0 | 99 | slow |
| ladder | 150 | 582 | 257 | 1088 | 1608 | 373 | 1489 | 0% | 0 | 150 | slow |
| ladder | 200 | 599 | 333 | 1491 | 2304 | 502 | 2170 | 0% | 0 | 199 | slow |
| ladder | 400 | 518 | 766 | 2632 | 3477 | 1255 | 3313 | 0% | 0 | 397 | slow |
| between | 75 | 536 | 140 | 594 | 970 | 191 | 884 | 0% | 0 | 75 | slow |
| confirm | 50 | 486 | 102 | 419 | 630 | 109 | 592 | 0% | 0 | 49 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 2).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 50 | 55 | 20 | 32 | 25.6 | 37.2 | 19.3 | 178% | 202% | 12% | 10% | 66% | 81 MB |
| ladder | 100 | 107 | 20 | 83 | 21.9 | 87.5 | 18.7 | 191% | 192% | 14% | 9% | 77% | 100 MB |
| ladder | 150 | 157 | 20 | 136 | 21.8 | 143.3 | 19.3 | 201% | 204% | 13% | 10% | 79% | 116 MB |
| ladder | 200 | 203 | 20 | 185 | 20.8 | 192.5 | 18.4 | 184% | 180% | 13% | 9% | 77% | 134 MB |
| ladder | 400 | 348 | 20 | 331 | 24.1 | 320.0 | 18.7 | 168% | 182% | 12% | 8% | 69% | 200 MB |
| between | 75 | 82 | 20 | 58 | 23.7 | 65.2 | 19.2 | 197% | 196% | 13% | 9% | 73% | 92 MB |
| confirm | 50 | 53 | 20 | 40 | 25.6 | 37.0 | 19.3 | 180% | 203% | 13% | 9% | 66% | 81 MB |

Stock check: 132521 tickets taken from the hot zone, 132521 in orders.

Requests answered by each instance since it started: 221004 221004.

**Highest rate without breaking: 599 req/s**, with 200 requests open, p95 1491 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 50** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 19:34:13.

#### nginx1-db2, pass 2

- Commit bff74cf
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 2 CPU / 2 GB behind nginx 1 CPU, PostgreSQL 2 CPU / 1 GB, Redis 1 CPU; pool 10
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 50 100 150 200 400; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 19:34:39

Warm-up, not counted: 6 runs at 50 requests at once, req/s 159 238 276 333 395 560.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 50 | 614 | 80 | 269 | 356 | 101 | 323 | 0% | 0 | 49 | good |
| ladder | 100 | 484 | 205 | 681 | 898 | 288 | 859 | 0% | 0 | 99 | slow |
| ladder | 150 | 494 | 302 | 1023 | 1411 | 413 | 1325 | 0% | 0 | 149 | slow |
| ladder | 200 | 469 | 424 | 1397 | 1908 | 581 | 1802 | 0% | 0 | 199 | slow |
| ladder | 400 | 470 | 847 | 1881 | 2390 | 1009 | 2288 | 0% | 0 | 398 | slow |
| between | 75 | 472 | 157 | 495 | 637 | 200 | 603 | 0% | 0 | 74 | good |
| confirm | 75 | 507 | 146 | 478 | 606 | 194 | 586 | 0% | 0 | 74 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 50 | 50 | 10 | 40 | 9.6 | 34.4 | 8.9 | 179% | 144% | 10% | 10% | 78% | 84 MB |
| ladder | 100 | 100 | 10 | 90 | 12.1 | 106.4 | 9.1 | 198% | 154% | 13% | 11% | 88% | 100 MB |
| ladder | 150 | 150 | 10 | 137 | 11.8 | 169.1 | 8.9 | 192% | 144% | 11% | 10% | 85% | 114 MB |
| ladder | 200 | 200 | 10 | 190 | 12.7 | 251.2 | 9.2 | 192% | 154% | 13% | 10% | 88% | 132 MB |
| ladder | 400 | 200 | 10 | 190 | 12.4 | 248.8 | 9.1 | 194% | 150% | 14% | 11% | 91% | 199 MB |
| between | 75 | 75 | 10 | 65 | 12.4 | 76.6 | 8.8 | 188% | 146% | 12% | 10% | 86% | 91 MB |
| confirm | 75 | 75 | 10 | 65 | 11.4 | 70.2 | 9.0 | 198% | 151% | 13% | 11% | 86% | 92 MB |

Stock check: 111724 tickets taken from the hot zone, 111724 in orders.

Requests answered by each instance since it started: 371672.

**Highest rate without breaking: 614 req/s**, with 50 requests open, p95 269 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 75** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 19:51:34.

#### direct-db2, pass 2

- Commit bff74cf
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 2 CPU / 2 GB, PostgreSQL 2 CPU / 1 GB, Redis 1 CPU; pool 10
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 50 100 150 200 400; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 19:52:00

Warm-up, not counted: 3 runs at 50 requests at once, req/s 207 283 311.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 50 | 375 | 132 | 397 | 506 | 183 | 494 | 0% | 0 | 49 | good |
| ladder | 100 | 502 | 197 | 636 | 883 | 280 | 807 | 0% | 0 | 99 | slow |
| ladder | 150 | 523 | 285 | 926 | 1284 | 390 | 1184 | 0% | 0 | 149 | slow |
| ladder | 200 | 551 | 362 | 1240 | 1696 | 506 | 1586 | 0% | 0 | 199 | slow |
| ladder | 400 | 560 | 712 | 1694 | 2184 | 931 | 2063 | 0% | 0 | 399 | slow |
| between | 75 | 521 | 142 | 466 | 597 | 190 | 574 | 0% | 0 | 74 | good |
| confirm | 75 | 533 | 139 | 458 | 591 | 191 | 568 | 0% | 0 | 74 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 50 | 50 | 10 | 39 | 15.5 | 50.8 | 9.1 | 200% | 109% | 9% | - | 59% | 81 MB |
| ladder | 100 | 100 | 10 | 89 | 11.3 | 101.1 | 8.8 | 191% | 144% | 12% | - | 83% | 99 MB |
| ladder | 150 | 150 | 10 | 140 | 11.1 | 160.6 | 8.8 | 184% | 141% | 12% | - | 85% | 117 MB |
| ladder | 200 | 200 | 10 | 190 | 10.5 | 209.7 | 8.9 | 185% | 145% | 11% | - | 84% | 137 MB |
| ladder | 400 | 200 | 10 | 189 | 10.5 | 211.5 | 9.1 | 201% | 150% | 12% | - | 88% | 201 MB |
| between | 75 | 75 | 10 | 65 | 11.2 | 70.8 | 9.0 | 196% | 147% | 12% | - | 84% | 92 MB |
| confirm | 75 | 75 | 10 | 65 | 10.9 | 67.7 | 8.9 | 198% | 151% | 13% | - | 85% | 92 MB |

Stock check: 91682 tickets taken from the hot zone, 91682 in orders.

Requests answered by each instance since it started: 304168.

**Highest rate without breaking: 560 req/s**, with 400 requests open, p95 1694 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 75** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 20:05:37.

**Notes on run 16**

- No request failed and the stock check matched after all eight runs; with two instances each answered the same number of
  requests (within 2). No `ERROR` line or deadlock in the application, database or nginx logs.
- With two instances, 8 to 46 updates of the hot zone's counter per run took over 1 s (longest about 1.7 s); with one
  instance none did.
- Warm-up stopped too early in `nginx1-db2, pass 1` (3 runs, last rate 234 req/s) and in `direct-db2, pass 2` (3 runs,
  311 req/s): their first levels are low. In `direct-db2, pass 1` and `nginx1-db2, pass 2` the rate was still climbing at
  the sixth and last warm-up run.

### Run 17: one instance, a larger database, then a larger application

- **When:** 20:18 to 20:51, on mains power; CPU settings as in run 16, the same at the start and the end
- **Command:** `APP_CPUS=2` then `4`, each with `DB_CPUS=4 ROUNDS=1 LEVELS="50 100 150 200" LEVEL_SECONDS=60 CONFIRM=60
  WARM_MIN=5 WARM_MAX=7 loadtest/run.sh concurrency` (no `APP_REPLICAS`, so one instance and no nginx)
- **Load:** as run 11, apart from the levels. One pass of each

**CPU clock** (sampled as in run 16):

| run | mean MHz | samples under 1.2 GHz | samples over 2.5 GHz | mean °C | highest °C |
|---|--:|--:|--:|--:|--:|
| app2-db4 | 1387 | 74% | 18% | 48 | 68 |
| app4-db4 | 2188 | 34% | 44% | 63 | 78 |

#### app2-db4

- Commit bff74cf
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 2 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 50 100 150 200; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 20:19:05

Warm-up, not counted: 7 runs at 50 requests at once, req/s 182 216 262 344 436 600 553.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 50 | 547 | 90 | 286 | 375 | 106 | 341 | 0% | 0 | 49 | good |
| ladder | 100 | 557 | 178 | 597 | 793 | 227 | 726 | 0% | 0 | 99 | slow |
| ladder | 150 | 540 | 276 | 923 | 1276 | 392 | 1183 | 0% | 0 | 149 | slow |
| ladder | 200 | 537 | 369 | 1262 | 1672 | 500 | 1538 | 0% | 0 | 198 | slow |
| between | 75 | 547 | 136 | 430 | 570 | 183 | 523 | 0% | 0 | 74 | good |
| confirm | 75 | 545 | 136 | 432 | 595 | 190 | 569 | 0% | 0 | 74 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 50 | 50 | 10 | 40 | 10.9 | 37.7 | 9.1 | 198% | 147% | 12% | - | 84% | 83 MB |
| ladder | 100 | 100 | 10 | 89 | 10.5 | 94.6 | 9.1 | 194% | 144% | 13% | - | 83% | 101 MB |
| ladder | 150 | 150 | 10 | 138 | 10.6 | 155.6 | 8.9 | 200% | 145% | 13% | - | 86% | 116 MB |
| ladder | 200 | 200 | 10 | 188 | 10.8 | 216.8 | 9.0 | 196% | 145% | 13% | - | 88% | 139 MB |
| between | 75 | 75 | 10 | 65 | 10.7 | 68.6 | 8.8 | 182% | 139% | 11% | - | 82% | 92 MB |
| confirm | 75 | 75 | 10 | 64 | 10.5 | 65.8 | 8.8 | 189% | 141% | 11% | - | 84% | 92 MB |

Stock check: 119342 tickets taken from the hot zone, 119342 in orders.

Requests answered by each instance since it started: 396827.

**Highest rate without breaking: 557 req/s**, with 100 requests open, p95 597 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 75** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 20:35:39.

#### app4-db4

- Commit bff74cf
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 50 100 150 200; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 20:36:03

Warm-up, not counted: 7 runs at 50 requests at once, req/s 224 525 1768 1318 1803 1614 1808.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 50 | 1492 | 33 | 103 | 269 | 39 | 239 | 0% | 0 | 49 | good |
| ladder | 100 | 1433 | 69 | 246 | 509 | 88 | 475 | 0% | 0 | 99 | good |
| ladder | 150 | 1802 | 83 | 245 | 584 | 87 | 476 | 0% | 0 | 149 | good |
| ladder | 200 | 1444 | 138 | 429 | 1126 | 193 | 1015 | 0% | 0 | 199 | good |
| confirm | 200 | 1503 | 134 | 418 | 1093 | 167 | 945 | 0% | 0 | 201 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 50 | 50 | 10 | 40 | 3.9 | 16.3 | 8.8 | 252% | 202% | 17% | - | 103% | 96 MB |
| ladder | 100 | 100 | 10 | 90 | 4.1 | 40.0 | 8.7 | 238% | 204% | 15% | - | 105% | 113 MB |
| ladder | 150 | 150 | 10 | 140 | 3.1 | 49.1 | 8.5 | 274% | 212% | 17% | - | 114% | 135 MB |
| ladder | 200 | 200 | 10 | 190 | 4.1 | 85.0 | 8.7 | 237% | 186% | 17% | - | 104% | 150 MB |
| confirm | 200 | 200 | 10 | 190 | 3.9 | 81.7 | 8.6 | 244% | 194% | 16% | - | 107% | 158 MB |

Stock check: 344668 tickets taken from the hot zone, 344668 in orders.

Requests answered by each instance since it started: 1151841.

**Highest rate without breaking: 1802 req/s**, with 150 requests open, p95 245 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 200** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 20:51:11.

**Notes on run 17**

- No request failed and the stock check matched after both runs.
- A database on 4 CPUs changed nothing for an application on 2 (about 545 req/s and 75 open requests, as in run 16 with
  2 database CPUs). The application was at its 2 CPU limit.
- With 4 application CPUs no tested level failed the mark, so the limit was not found (200 open requests was the highest).
  The mark is on all requests together: bookings alone had a p95 under 500 ms at 50, 100 and 150 open, but 945 to
  1,015 ms at 200.
- With 4 CPUs each, neither container reached its limit (application about 240-270%, database about 190-210% of 400%),
  while about 9 of the 10 pool connections were busy. The pool is the suspect; another pool size was not measured.
- The clock differed between the two runs, as in run 16, so the ratio between them is not the effect of the CPUs alone.

### Run 18: the 4 CPU instance twice more

- **When:** 21:44 to 22:15, on mains power; CPU settings as in run 16, the same at the start and the end
- **Command:** as the `app4-db4` run of run 17, two passes
- **Host:** a web browser was closed during the second warm-up run of the first pass; nothing was measured before that

**CPU clock** (sampled as in run 16):

| run | mean MHz | samples under 1.2 GHz | samples over 2.5 GHz | mean °C | highest °C |
|---|--:|--:|--:|--:|--:|
| app4-db4, pass 2 | 2389 | 30% | 54% | 64 | 82 |
| app4-db4, pass 3 | 2340 | 29% | 53% | 57 | 75 |

#### app4-db4, pass 2

- Commit bff74cf
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 50 100 150 200; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 21:45:06

Warm-up, not counted: 5 runs at 50 requests at once, req/s 235 1302 1321 1809 1758.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 50 | 1787 | 28 | 79 | 206 | 25 | 128 | 0% | 0 | 49 | good |
| ladder | 100 | 1312 | 76 | 252 | 652 | 90 | 588 | 0% | 0 | 99 | good |
| ladder | 150 | 1452 | 103 | 331 | 817 | 133 | 753 | 0% | 0 | 149 | good |
| ladder | 200 | 1751 | 114 | 337 | 812 | 119 | 615 | 0% | 0 | 199 | good |
| confirm | 200 | 1768 | 113 | 336 | 805 | 117 | 621 | 0% | 0 | 199 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 50 | 50 | 10 | 40 | 3.1 | 13.3 | 8.6 | 279% | 218% | 18% | - | 107% | 104 MB |
| ladder | 100 | 100 | 10 | 90 | 4.5 | 44.0 | 8.8 | 239% | 189% | 15% | - | 99% | 115 MB |
| ladder | 150 | 150 | 10 | 140 | 4.0 | 61.8 | 8.9 | 251% | 200% | 17% | - | 106% | 133 MB |
| ladder | 200 | 200 | 10 | 190 | 3.2 | 68.9 | 8.6 | 277% | 212% | 18% | - | 114% | 160 MB |
| confirm | 200 | 200 | 10 | 190 | 3.2 | 68.3 | 8.6 | 276% | 220% | 19% | - | 115% | 160 MB |

Stock check: 297571 tickets taken from the hot zone, 297571 in orders.

Requests answered by each instance since it started: 992069.

**Highest rate without breaking: 1787 req/s**, with 50 requests open, p95 79 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 200** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 21:57:58.

#### app4-db4, pass 3

- Commit bff74cf
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 50 100 150 200; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 21:58:23

Warm-up, not counted: 7 runs at 50 requests at once, req/s 211 428 1683 1787 1495 1798 1392.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 50 | 1417 | 35 | 111 | 316 | 39 | 273 | 0% | 0 | 49 | good |
| ladder | 100 | 1758 | 57 | 165 | 425 | 58 | 381 | 0% | 0 | 99 | good |
| ladder | 150 | 1452 | 103 | 343 | 767 | 140 | 711 | 0% | 0 | 149 | good |
| ladder | 200 | 1405 | 142 | 512 | 1004 | 196 | 939 | 0% | 0 | 199 | slow |
| between | 175 | 1792 | 97 | 291 | 690 | 100 | 542 | 0% | 0 | 174 | good |
| confirm | 175 | 1765 | 99 | 290 | 711 | 102 | 565 | 0% | 0 | 174 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 50 | 50 | 10 | 40 | 4.2 | 17.4 | 8.7 | 228% | 195% | 15% | - | 97% | 101 MB |
| ladder | 100 | 100 | 10 | 90 | 3.2 | 32.3 | 8.7 | 271% | 219% | 18% | - | 111% | 125 MB |
| ladder | 150 | 150 | 10 | 140 | 4.0 | 61.8 | 8.7 | 236% | 197% | 16% | - | 105% | 137 MB |
| ladder | 200 | 200 | 10 | 190 | 4.1 | 86.8 | 8.8 | 253% | 185% | 17% | - | 107% | 156 MB |
| between | 175 | 175 | 10 | 165 | 3.1 | 58.3 | 8.6 | 281% | 213% | 18% | - | 115% | 151 MB |
| confirm | 175 | 175 | 10 | 165 | 3.2 | 59.5 | 8.6 | 288% | 217% | 18% | - | 112% | 151 MB |

Stock check: 379357 tickets taken from the hot zone, 379357 in orders.

Requests answered by each instance since it started: 1266762.

**Highest rate without breaking: 1792 req/s**, with 175 requests open, p95 291 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 175** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 22:14:57.

**The three passes together** (`app4-db4` of run 17 is pass 1)

| open requests | req/s, pass 1 / 2 / 3 | p95 ms, all requests | p95 ms, bookings only |
|--:|--:|--:|--:|
| 50 | 1492 / 1787 / 1417 | 103 / 79 / 111 | 239 / 128 / 273 |
| 100 | 1433 / 1312 / 1758 | 246 / 252 / 165 | 475 / 588 / 381 |
| 150 | 1802 / 1452 / 1452 | 245 / 331 / 343 | 476 / 753 / 711 |
| 200 | 1444 / 1751 / 1405 | 429 / 337 / 512 | 1015 / 615 / 939 |

- At 50 to 150 open requests every measurement of all three passes gave at least 1,312 req/s and a p95 (all requests) of
  343 ms or less. No request failed in any measured level.
- At 200 open requests one pass of three missed the mark (p95 512 ms).
- The p95 of bookings alone is not stable from 100 open requests up.
- The same level differs by up to about 35% between passes. The cause was not isolated.
- Across the three passes, warm-up included, 1,021,596 bookings were taken from the hot zone and the stock matched the
  orders after each. No `ERROR` line or deadlock in the logs.

## 2026-11-27

### Run 19: trial of the pool size and virtual thread settings

- **When:** 00:00 to 00:03
- **Purpose:** check that `POOL`, `VIRTUAL_THREADS` and `JAVA_EXTRA` reach the application. Application and database
  on 2 CPUs, 15 s measured after almost no warm-up: **the figures mean nothing**
- **Seen:** request threads named `nio-8080-exec-N` with virtual threads off and `tomcat-handler-N` with them on; 30
  connections in use with pool 30; no pinned thread trace. "Busy threads" reads 0 with virtual threads, so that column
  says nothing about them

#### pool 30, platform threads

- Commit 37618ae
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 2 CPU / 2 GB, PostgreSQL 2 CPU / 1 GB, Redis 1 CPU; pool 30; virtual threads false; JVM -Djdk.tracePinnedThreads=short -Dlogging.level.org.springframework.web.servlet.DispatcherServlet=DEBUG
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 300; 15s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 00:01:05

Warm-up, not counted: 1 runs at 10 requests at once, req/s 73.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 300 | 116 | 2385 | 5711 | 7201 | 3110 | 6937 | 0.06% | 1 | 276 | slow |

Server side (CPU: 100% = one core; connections: pool of 30 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 300 | 200 | 30 | 134 | 156.4 | 690.8 | 29.6 | 201% | 55% | 5% | - | 23% | 163 MB |

Stock check: 1355 tickets taken from the hot zone, 1355 in orders.

Requests answered by each instance since it started: 4424.

**Highest rate without breaking: 116 req/s**, with 300 requests open, p95 5711 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 0** (held for 5s: no).
**Never broke; the highest level tried is in the table.**
Round 1 ended 00:02:15.

#### pool 30, virtual threads

- Commit 37618ae
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 2 CPU / 2 GB, PostgreSQL 2 CPU / 1 GB, Redis 1 CPU; pool 30; virtual threads true; JVM -Djdk.tracePinnedThreads=short -Dlogging.level.org.springframework.web.servlet.DispatcherServlet=DEBUG
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 300; 15s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 00:02:41

Warm-up, not counted: 1 runs at 10 requests at once, req/s 94.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 300 | 128 | 2024 | 4403 | 5412 | 3778 | 5037 | 0% | 0 | 258 | slow |

Server side (CPU: 100% = one core; connections: pool of 30 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 300 | 0 | 30 | 148 | 137.0 | 507.1 | 26.5 | 164% | 50% | 6% | - | 29% | 164 MB |

Stock check: 1471 tickets taken from the hot zone, 1471 in orders.

Requests answered by each instance since it started: 4925.

**Highest rate without breaking: 128 req/s**, with 300 requests open, p95 4403 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 0** (held for 5s: no).
**Never broke; the highest level tried is in the table.**
Round 1 ended 00:03:52.

### Run 20: connection pool 10 against 30

- **When:** 00:04 to 00:58, on mains power; platform profile `balanced-performance`, energy preference
  `balance_performance`, the same at the start and the end
- **Command:** `APP_CPUS=4 DB_CPUS=4 POOL=<10|30> JAVA_EXTRA=-Djdk.tracePinnedThreads=short ROUNDS=1
  LEVELS="100 200 400" LEVEL_SECONDS=60 CONFIRM=60 WARM_MIN=5 WARM_MAX=7 loadtest/run.sh concurrency`, order 10, 30, 30, 10
- **Code:** commit 37618ae with the `VIRTUAL_THREADS` and `JAVA_EXTRA` settings of `loadtest/` not yet committed
- **Host:** the IDE and a web browser were closed during the warm-up of the first run

**CPU clock** (mean of all cores, sampled every 15 s over the whole run) and the application container's memory:

| run | mean MHz | samples under 1.2 GHz | samples over 2.5 GHz | mean °C | highest °C | highest app memory |
|---|--:|--:|--:|--:|--:|--:|
| pool10-1 | 2361 | 30% | 52% | 56 | 68 | 715 MiB |
| pool30-1 | 1918 | 36% | 31% | 48 | 57 | 660 MiB |
| pool30-2 | 2163 | 24% | 45% | 48 | 64 | 686 MiB |
| pool10-2 | 2280 | 33% | 53% | 53 | 66 | 732 MiB |

#### pool10-1

- Commit 37618ae
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false; JVM -Djdk.tracePinnedThreads=short
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 100 200 400; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 00:04:38

Warm-up, not counted: 7 runs at 50 requests at once, req/s 233 988 1974 1334 1635 1384 1723.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 100 | 1942 | 51 | 160 | 199 | 50 | 190 | 0% | 0 | 99 | good |
| ladder | 200 | 1707 | 117 | 369 | 459 | 124 | 437 | 0% | 0 | 199 | good |
| ladder | 400 | 1439 | 279 | 731 | 1444 | 525 | 1351 | 0% | 0 | 402 | slow |
| between | 300 | 1480 | 202 | 554 | 1250 | 349 | 1154 | 0% | 0 | 299 | slow |
| confirm | 200 | 1767 | 113 | 336 | 795 | 117 | 644 | 0% | 0 | 199 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 100 | 100 | 10 | 90 | 2.8 | 28.9 | 8.2 | 283% | 222% | 18% | - | 115% | 128 MB |
| ladder | 200 | 200 | 10 | 190 | 3.3 | 70.8 | 8.6 | 288% | 220% | 19% | - | 116% | 162 MB |
| ladder | 400 | 200 | 10 | 190 | 4.0 | 85.6 | 8.9 | 255% | 196% | 17% | - | 109% | 226 MB |
| between | 300 | 200 | 10 | 190 | 3.8 | 81.6 | 8.8 | 255% | 196% | 17% | - | 109% | 190 MB |
| confirm | 200 | 200 | 10 | 190 | 3.2 | 68.3 | 8.5 | 265% | 212% | 16% | - | 113% | 158 MB |

Stock check: 355853 tickets taken from the hot zone, 355853 in orders.

Requests answered by each instance since it started: 1185929.

**Highest rate without breaking: 1942 req/s**, with 100 requests open, p95 160 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 200** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 00:19:49.

#### pool30-1

- Commit 37618ae
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 30; virtual threads false; JVM -Djdk.tracePinnedThreads=short
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 100 200 400; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 00:20:13

Warm-up, not counted: 6 runs at 50 requests at once, req/s 197 694 829 932 712 759.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 100 | 734 | 136 | 526 | 1038 | 114 | 916 | 0% | 0 | 100 | slow |
| ladder | 200 | 764 | 261 | 905 | 2012 | 318 | 1860 | 0% | 0 | 200 | slow |
| ladder | 400 | 771 | 516 | 1215 | 2601 | 777 | 2266 | 0% | 0 | 398 | slow |

Server side (CPU: 100% = one core; connections: pool of 30 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 100 | 100 | 30 | 71 | 26.1 | 60.6 | 28.9 | 141% | 311% | 11% | - | 60% | 108 MB |
| ladder | 200 | 200 | 30 | 170 | 25.4 | 144.9 | 29.1 | 147% | 289% | 11% | - | 62% | 145 MB |
| ladder | 400 | 200 | 30 | 170 | 24.4 | 139.6 | 28.5 | 142% | 314% | 10% | - | 62% | 212 MB |

Stock check: 129352 tickets taken from the hot zone, 129352 in orders.

Requests answered by each instance since it started: 432117.

**Highest rate without breaking: 771 req/s**, with 400 requests open, p95 1215 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 0** (held for 60s: no).
**Never broke; the highest level tried is in the table.**
Round 1 ended 00:31:24.

#### pool30-2

- Commit 37618ae
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 30; virtual threads false; JVM -Djdk.tracePinnedThreads=short
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 100 200 400; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 00:31:49

Warm-up, not counted: 6 runs at 50 requests at once, req/s 217 688 939 887 771 733.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 100 | 689 | 144 | 590 | 1120 | 144 | 992 | 0% | 0 | 99 | slow |
| ladder | 200 | 789 | 253 | 874 | 1908 | 288 | 1749 | 0% | 0 | 200 | slow |
| ladder | 400 | 860 | 464 | 1107 | 1702 | 620 | 1548 | 0% | 0 | 399 | slow |

Server side (CPU: 100% = one core; connections: pool of 30 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 100 | 100 | 30 | 71 | 27.6 | 64.0 | 29.2 | 140% | 288% | 11% | - | 56% | 108 MB |
| ladder | 200 | 200 | 30 | 170 | 24.5 | 140.1 | 29.0 | 150% | 289% | 11% | - | 65% | 147 MB |
| ladder | 400 | 200 | 30 | 170 | 22.2 | 127.2 | 28.4 | 155% | 336% | 11% | - | 68% | 212 MB |

Stock check: 134413 tickets taken from the hot zone, 134413 in orders.

Requests answered by each instance since it started: 448401.

**Highest rate without breaking: 860 req/s**, with 400 requests open, p95 1107 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 0** (held for 60s: no).
**Never broke; the highest level tried is in the table.**
Round 1 ended 00:43:03.

#### pool10-2

- Commit 37618ae
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false; JVM -Djdk.tracePinnedThreads=short
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 100 200 400; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 00:43:26

Warm-up, not counted: 7 runs at 50 requests at once, req/s 213 608 1827 2054 1787 1409 1719.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 100 | 1795 | 55 | 161 | 412 | 55 | 276 | 0% | 0 | 99 | good |
| ladder | 200 | 1808 | 110 | 323 | 786 | 114 | 612 | 0% | 0 | 199 | good |
| ladder | 400 | 1502 | 264 | 708 | 1551 | 530 | 1342 | 0% | 0 | 397 | slow |
| between | 300 | 1765 | 169 | 399 | 942 | 190 | 672 | 0% | 0 | 299 | good |
| confirm | 300 | 1428 | 209 | 603 | 1492 | 373 | 1336 | 0% | 0 | 299 | slow |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 100 | 100 | 10 | 90 | 3.1 | 31.5 | 8.6 | 280% | 223% | 18% | - | 111% | 125 MB |
| ladder | 200 | 200 | 10 | 190 | 3.1 | 67.5 | 8.7 | 282% | 212% | 18% | - | 116% | 161 MB |
| ladder | 400 | 200 | 10 | 190 | 3.7 | 79.3 | 8.7 | 237% | 198% | 16% | - | 109% | 224 MB |
| between | 300 | 200 | 10 | 190 | 3.2 | 68.8 | 8.6 | 278% | 214% | 18% | - | 119% | 197 MB |
| confirm | 300 | 200 | 10 | 190 | 4.0 | 84.2 | 8.9 | 246% | 191% | 16% | - | 107% | 189 MB |

Stock check: 367222 tickets taken from the hot zone, 367222 in orders.

Requests answered by each instance since it started: 1223542.

**Highest rate without breaking: 1808 req/s**, with 200 requests open, p95 323 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 300** (held for 60s: no).
**Never broke; the highest level tried is in the table.**
Round 1 ended 00:58:27.

**Side by side** (pass 1 / pass 2)

| open requests | req/s, pool 10 | req/s, pool 30 | p95 ms, pool 10 | p95 ms, pool 30 | booking p95 ms, pool 10 | booking p95 ms, pool 30 |
|--:|--:|--:|--:|--:|--:|--:|
| 100 | 1942 / 1795 | 734 / 689 | 160 / 161 | 526 / 590 | 190 / 276 | 916 / 992 |
| 200 | 1707 / 1808 | 764 / 789 | 369 / 323 | 905 / 874 | 437 / 612 | 1860 / 1749 |
| 400 | 1439 / 1502 | 771 / 860 | 731 / 708 | 1215 / 1107 | 1351 / 1342 | 2266 / 1548 |

- Pool 30 gave 38 to 57% of the requests per second of pool 10 at every level, in both passes. No request failed.
- With pool 30 a connection was held 22 to 28 ms (pool 10: 3 to 4 ms), the database used more CPU (288 to 336% against
  191 to 223%) and the application less (140 to 155% against 237 to 288%).
- The database logged 389 and 331 statements over 1 s in the two pool 30 runs (median 1.2 s in the first). Every one was
  the update of the counter of the one standing zone that all bookings take from. The pool 10 runs logged none. So the
  likely limit is that row: more connections put more transactions behind it. Wait events were not sampled.
- 986,840 bookings in the four runs; the stock matched the orders after each. No `ERROR` line or deadlock in the logs.

### Run 21: platform against virtual threads

- **When:** 00:58 to 01:54, following run 20, same machine state
- **Command:** as run 20 with pool 10, `VIRTUAL_THREADS=<false|true>` and `LEVELS="200 400 800 1600"`, order off, on, on, off

**CPU clock and memory** (as in run 20; the heap figure is the largest left after a collection, from the GC log):

| run | mean MHz | samples under 1.2 GHz | samples over 2.5 GHz | mean °C | highest °C | highest app memory | heap after GC |
|---|--:|--:|--:|--:|--:|--:|--:|
| vtoff-1 | 1876 | 45% | 36% | 49 | 63 | 800 MiB | 210 MB |
| vton-1 | 2370 | 25% | 49% | 55 | 71 | 1270 MiB | 629 MB |
| vton-2 | 2405 | 33% | 54% | 54 | 72 | 1094 MiB | 598 MB |
| vtoff-2 | 2277 | 32% | 49% | 52 | 65 | 776 MiB | 208 MB |

#### vtoff-1

- Commit 37618ae
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false; JVM -Djdk.tracePinnedThreads=short
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 200 400 800 1600; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 00:58:51

Warm-up, not counted: 6 runs at 50 requests at once, req/s 224 459 1615 1519 1894 1817.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 200 | 1241 | 161 | 669 | 1215 | 249 | 1134 | 0% | 0 | 200 | slow |
| ladder | 400 | 1782 | 224 | 477 | 1088 | 304 | 860 | 0% | 0 | 399 | good |
| ladder | 800 | 1406 | 568 | 1437 | 2193 | 1251 | 2069 | 0% | 0 | 799 | slow |
| ladder | 1600 | 1486 | 1094 | 2862 | 3649 | 2719 | 3531 | 0% | 0 | 1626 | slow |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 200 | 200 | 10 | 190 | 4.9 | 100.4 | 9.1 | 225% | 179% | 15% | - | 99% | 155 MB |
| ladder | 400 | 200 | 10 | 191 | 3.1 | 68.3 | 8.6 | 282% | 215% | 19% | - | 120% | 233 MB |
| ladder | 800 | 200 | 10 | 190 | 4.2 | 87.8 | 8.8 | 240% | 197% | 16% | - | 111% | 359 MB |
| ladder | 1600 | 200 | 10 | 191 | 4.0 | 84.3 | 8.8 | 262% | 192% | 17% | - | 114% | 632 MB |

Stock check: 275249 tickets taken from the hot zone, 275249 in orders.

Requests answered by each instance since it started: 918303.

**Highest rate without breaking: 1782 req/s**, with 400 requests open, p95 477 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 0** (held for 60s: no).
**Never broke; the highest level tried is in the table.**
Round 1 ended 01:11:31.

#### vton-1

- Commit 37618ae
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads true; JVM -Djdk.tracePinnedThreads=short
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 200 400 800 1600; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 01:11:55

Warm-up, not counted: 5 runs at 50 requests at once, req/s 312 1202 1838 1736 1660.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 200 | 1558 | 129 | 436 | 949 | 167 | 811 | 0% | 0 | 201 | good |
| ladder | 400 | 1835 | 217 | 697 | 1473 | 268 | 1124 | 0% | 0 | 399 | slow |
| ladder | 800 | 1695 | 470 | 1503 | 3242 | 666 | 2720 | 0% | 0 | 798 | slow |
| ladder | 1600 | 1809 | 849 | 2855 | 4282 | 1061 | 3749 | 0% | 1 | 1536 | slow |
| between | 300 | 1356 | 222 | 889 | 1704 | 363 | 1556 | 0% | 0 | 302 | slow |
| confirm | 200 | 1814 | 110 | 346 | 758 | 132 | 549 | 0% | 0 | 199 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 200 | 0 | 10 | 190 | 3.7 | 78.7 | 8.5 | 252% | 187% | 15% | - | 104% | 159 MB |
| ladder | 400 | 0 | 10 | 390 | 3.0 | 136.6 | 8.6 | 286% | 204% | 18% | - | 111% | 232 MB |
| ladder | 800 | 0 | 10 | 790 | 3.3 | 300.3 | 8.3 | 258% | 194% | 17% | - | 113% | 369 MB |
| ladder | 1600 | 0 | 10 | 1594 | 3.0 | 556.5 | 8.3 | 288% | 199% | 18% | - | 116% | 634 MB |
| between | 300 | 0 | 10 | 290 | 4.4 | 141.2 | 8.9 | 231% | 179% | 15% | - | 103% | 189 MB |
| confirm | 200 | 0 | 10 | 190 | 3.1 | 66.9 | 8.6 | 271% | 211% | 18% | - | 110% | 160 MB |

Stock check: 347379 tickets taken from the hot zone, 347379 in orders.

Requests answered by each instance since it started: 1158592.

**Highest rate without breaking: 1835 req/s**, with 400 requests open, p95 697 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 200** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 01:26:25.

#### vton-2

- Commit 37618ae
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads true; JVM -Djdk.tracePinnedThreads=short
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 200 400 800 1600; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 01:26:50

Warm-up, not counted: 6 runs at 50 requests at once, req/s 339 1562 1854 1417 1604 1502.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 200 | 1349 | 148 | 570 | 1128 | 233 | 1033 | 0% | 0 | 200 | slow |
| ladder | 400 | 1697 | 235 | 747 | 1703 | 313 | 1262 | 0% | 0 | 399 | slow |
| ladder | 800 | 1238 | 650 | 2121 | 8488 | 713 | 7957 | 0.02% | 13 | 804 | slow |
| ladder | 1600 | 1530 | 1086 | 3553 | 10000 | 1233 | 10000 | 1.66% | 1521 | 1662 | **broken** |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 200 | 0 | 10 | 190 | 4.3 | 89.6 | 8.9 | 238% | 184% | 15% | - | 98% | 155 MB |
| ladder | 400 | 0 | 10 | 390 | 3.3 | 148.3 | 8.7 | 264% | 196% | 17% | - | 109% | 230 MB |
| ladder | 800 | 0 | 10 | 791 | 4.9 | 420.7 | 9.0 | 220% | 146% | 14% | - | 86% | 361 MB |
| ladder | 1600 | 0 | 10 | 1663 | 4.3 | 707.4 | 8.9 | 233% | 148% | 15% | - | 87% | 636 MB |

Stock check: 288145 tickets taken from the hot zone, 288145 in orders.

Requests answered by each instance since it started: 962076.

**Highest rate without breaking: 1697 req/s**, with 400 requests open, p95 747 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 0** (held for 60s: no).
**Broke (1% or more failed) at 1600 requests open.**
Round 1 ended 01:39:29.

#### vtoff-2

- Commit 37618ae
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false; JVM -Djdk.tracePinnedThreads=short
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 200 400 800 1600; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)

##### Round 1, started 01:39:53

Warm-up, not counted: 5 runs at 50 requests at once, req/s 212 911 1565 1722 1655.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 200 | 1446 | 138 | 456 | 1034 | 185 | 970 | 0% | 0 | 199 | good |
| ladder | 400 | 1792 | 223 | 476 | 1081 | 295 | 761 | 0% | 0 | 399 | good |
| ladder | 800 | 1552 | 521 | 1285 | 2024 | 1138 | 1880 | 0% | 0 | 808 | slow |
| ladder | 1600 | 1758 | 910 | 1635 | 3283 | 1449 | 2035 | 0% | 0 | 1600 | slow |
| between | 600 | 1764 | 340 | 699 | 1412 | 630 | 1154 | 0% | 0 | 599 | slow |
| confirm | 400 | 1750 | 228 | 481 | 1201 | 282 | 690 | 0% | 0 | 399 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 200 | 200 | 10 | 190 | 4.0 | 84.5 | 8.9 | 250% | 195% | 16% | - | 106% | 156 MB |
| ladder | 400 | 200 | 10 | 190 | 3.1 | 68.2 | 8.6 | 274% | 219% | 18% | - | 121% | 235 MB |
| ladder | 800 | 200 | 10 | 190 | 3.8 | 80.3 | 8.8 | 251% | 197% | 17% | - | 117% | 369 MB |
| ladder | 1600 | 200 | 10 | 190 | 3.2 | 69.4 | 8.6 | 276% | 234% | 18% | - | 121% | 635 MB |
| between | 600 | 200 | 10 | 190 | 3.1 | 68.4 | 8.6 | 269% | 221% | 19% | - | 124% | 305 MB |
| confirm | 400 | 200 | 10 | 190 | 3.2 | 69.6 | 8.7 | 262% | 212% | 19% | - | 120% | 238 MB |

Stock check: 336477 tickets taken from the hot zone, 336477 in orders.

Requests answered by each instance since it started: 1119686.

**Highest rate without breaking: 1792 req/s**, with 400 requests open, p95 476 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 400** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 01:54:18.

**Side by side** (pass 1 / pass 2; off = platform threads, on = virtual threads)

| open requests | req/s, off | req/s, on | p95 ms, off | p95 ms, on | read p95 ms, off | read p95 ms, on | booking p95 ms, off | booking p95 ms, on |
|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 200 | 1241 / 1446 | 1558 / 1349 | 669 / 456 | 436 / 570 | 249 / 185 | 167 / 233 | 1134 / 970 | 811 / 1033 |
| 400 | 1782 / 1792 | 1835 / 1697 | 477 / 476 | 697 / 747 | 304 / 295 | 268 / 313 | 860 / 761 | 1124 / 1262 |
| 800 | 1406 / 1552 | 1695 / 1238 | 1437 / 1285 | 1503 / 2121 | 1251 / 1138 | 666 / 713 | 2069 / 1880 | 2720 / 7957 |
| 1600 | 1486 / 1758 | 1809 / 1530 | 2862 / 1635 | 2855 / 3553 | 2719 / 1449 | 1061 / 1233 | 3531 / 2035 | 3749 / 10000 |

- No difference in requests per second that these runs can show.
- Virtual threads: reads were faster at 800 and 1600 open requests in both passes; the p95 of bookings was higher at 400
  and 800 in both passes.
- Platform threads: no failed request. Virtual threads: 1 timeout in pass 1 (1600), and in pass 2 13 timeouts at 800 and
  1,521 (1.66%) at 1600.
- The database stalled twice during `vton-2` (01:37 and 01:39: 24 statements of 1 to 5 s, three of them `COMMIT`), and
  `vtoff-2` logged 20 such statements at 01:41 to 01:42. The failures of `vton-2` therefore cannot be put down to virtual
  threads alone. The cause of the stalls was not isolated.
- With virtual threads every open request is inside the application and waits for a connection there (up to 1,663 waiting,
  against 190). A booking takes a connection at least three times (claim the idempotency key, the booking, store the
  response), which would explain the slower bookings; this was not measured separately.
- No pinned thread trace in any log.
- 1,247,250 bookings in the four runs; the stock matched the orders after each. No `ERROR` line or deadlock in the logs.

### Run 22: trials of seat bookings; one very large zone slowed every event detail

- **When:** 07:22 to 07:38, an IDE and a web browser open, 15 s per level: **only the failure of the first trial says
  anything about speed**
- **Command:** `SEATED_SHARE=0.5 APP_CPUS=4 DB_CPUS=4 ROUNDS=1 LEVELS="20 50" LEVEL_SECONDS=15 loadtest/run.sh concurrency`
- **Code:** commit 37618ae with uncommitted changes: the seat lookup of the booking reads only the requested seats, and
  the new `SEATED_SHARE` setting of `loadtest/`

#### first trial: all 600,000 seats of the hall in one zone

- Commit 37618ae with uncommitted changes in src or pom.xml
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 20 50; 15s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Bookings: 50% take one numbered seat, 50% one standing ticket; a hall of 600000 seats is seeded

##### Round 1, started 07:23:31

Warm-up, not counted: 2 runs at 50 requests at once, req/s 52 56.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 20 | 49 | 402 | 969 | 1208 | 964 | 972 | 0% | 0 | 20 | slow |
| ladder | 50 | 56 | 897 | 2461 | 3043 | 1596 | 2859 | 0% | 0 | 50 | slow |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 20 | 20 | 10 | 11 | 130.8 | 123.3 | 10.0 | 45% | 392% | 4% | - | 8% | 74 MB |
| ladder | 50 | 50 | 10 | 40 | 108.1 | 432.5 | 9.9 | 46% | 394% | 4% | - | 9% | 83 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 20 | 109 | 1034 | 126 | 889 |
| ladder | 50 | 143 | 2785 | 119 | 3060 |

Stock check: 829 tickets taken from the hot zone, 829 in orders.
Seat check: 793 seats of the hall held, 793 in orders, 0 not held by their order; seats used up to number 1814 of 600000.

Requests answered by each instance since it started: 5356.

**Highest rate without breaking: 56 req/s**, with 50 requests open, p95 2461 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 0** (held for 15s: no).
**Never broke; the highest level tried is in the table.**
Round 1 ended 07:25:23.

- The database used 392 to 394% of its 4 CPUs and the whole application did about 50 requests per second, reads included.
  The slow statements (16 over 1 s) were the count of free seats behind `GET /events/{id}`
  (`countAvailableByEventId`), for events that have 100 seats.
- `EXPLAIN ANALYZE` for such an event: a parallel sequential scan of the whole seat table, 32 ms. With the same seats
  spread over 600 zones of 1,000 (changed in a transaction and rolled back): index scans, 0.1 to 0.4 ms. The likely reason is
  that one huge zone makes the planner expect every zone to be large.
- The seed was changed to spread the hall over 600 zones. **The query of the application was not changed**, and no fix
  for it was verified.
- Later trials with the new seed: no failed request, stock and seats matched the orders. On such a stack the same
  statement, typed with the event id taken from a subquery, was still planned as a sequential scan (37 ms); the
  application's requests were not: a later trial counted 12 scans of the whole seat table in all.

### Run 23: standing tickets only against standing tickets and seats

- **When:** 07:39 to 08:24, on mains power; platform profile `balanced-performance`, energy preference
  `balance_performance`, the same at the start and the end; the IDE and the web browser closed
- **Command:** `SEATED_SHARE=<0.5|0> HOT_SEATS=600000 APP_CPUS=4 DB_CPUS=4 ROUNDS=1 LEVELS="100 150" LEVEL_SECONDS=60
  CONFIRM=60 WARM_MIN=5 WARM_MAX=6 loadtest/run.sh concurrency`, order mixed, standing, standing, mixed
- **Code:** as run 22; the same seed (hall of 600,000 seats in 600 zones) in all four runs

**CPU clock** (mean of all cores, sampled every 15 s over the whole run) and the application container's memory:

| run | mean MHz | samples under 1.2 GHz | samples over 2.5 GHz | mean °C | highest °C | highest app memory |
|---|--:|--:|--:|--:|--:|--:|
| mixed-1 | 2386 | 35% | 57% | 63 | 79 | 743 MiB |
| standing-1 | 2146 | 38% | 45% | 63 | 75 | 684 MiB |
| standing-2 | 2228 | 37% | 46% | 63 | 76 | 721 MiB |
| mixed-2 | 2489 | 26% | 61% | 64 | 83 | 906 MiB |

#### mixed-1

- Commit 37618ae with uncommitted changes in src or pom.xml
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 100 150; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Bookings: 50% take one numbered seat, 50% one standing ticket; a hall of 600000 seats is seeded

##### Round 1, started 07:39:28

Warm-up, not counted: 5 runs at 50 requests at once, req/s 213 470 1896 2317 2324.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 100 | 2063 | 48 | 154 | 342 | 65 | 301 | 0% | 0 | 99 | good |
| ladder | 150 | 2233 | 67 | 216 | 409 | 90 | 350 | 0% | 0 | 149 | good |
| confirm | 150 | 2009 | 74 | 253 | 505 | 105 | 465 | 0% | 0 | 149 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 100 | 100 | 10 | 90 | 2.6 | 26.4 | 8.1 | 344% | 225% | 19% | - | 135% | 137 MB |
| ladder | 150 | 150 | 10 | 140 | 2.3 | 38.3 | 8.0 | 371% | 245% | 20% | - | 144% | 154 MB |
| confirm | 150 | 150 | 10 | 140 | 2.7 | 43.7 | 8.2 | 351% | 229% | 20% | - | 135% | 150 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 100 | 18576 | 288 | 18655 | 314 |
| ladder | 150 | 20086 | 341 | 20200 | 358 |
| confirm | 150 | 18139 | 446 | 18153 | 482 |

Stock check: 136956 tickets taken from the hot zone, 136956 in orders.
Scans of the whole seat table since the database was created: 9.
Seat check: 137066 seats of the hall held, 137066 in orders, 0 not held by their order; seats used up to number 181986 of 600000.

Requests answered by each instance since it started: 912183.

**Highest rate without breaking: 2233 req/s**, with 150 requests open, p95 216 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 150** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 07:49:37.

#### standing-1

- Commit 37618ae with uncommitted changes in src or pom.xml
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 100 150; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Bookings: 0% take one numbered seat, 100% one standing ticket; a hall of 600000 seats is seeded

##### Round 1, started 07:50:13

Warm-up, not counted: 6 runs at 50 requests at once, req/s 205 1148 1776 1628 1455 1684.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 100 | 1772 | 56 | 164 | 423 | 55 | 271 | 0% | 0 | 99 | good |
| ladder | 150 | 1445 | 103 | 333 | 841 | 131 | 774 | 0% | 0 | 149 | good |
| confirm | 150 | 1556 | 96 | 285 | 785 | 125 | 720 | 0% | 0 | 150 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 100 | 100 | 10 | 90 | 3.2 | 31.6 | 8.7 | 289% | 210% | 18% | - | 111% | 136 MB |
| ladder | 150 | 150 | 10 | 140 | 4.0 | 61.7 | 8.7 | 254% | 178% | 16% | - | 105% | 145 MB |
| confirm | 150 | 150 | 10 | 140 | 3.7 | 57.9 | 8.8 | 267% | 192% | 18% | - | 109% | 144 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 100 | 0 | 0 | 31923 | 271 |
| ladder | 150 | 0 | 0 | 26090 | 774 |
| confirm | 150 | 0 | 0 | 27877 | 720 |

Stock check: 255103 tickets taken from the hot zone, 255103 in orders.
Scans of the whole seat table since the database was created: 12.
Seat check: 0 seats of the hall held, 0 in orders, 0 not held by their order; seats used up to number 0 of 600000.

Requests answered by each instance since it started: 848774.

**Highest rate without breaking: 1772 req/s**, with 100 requests open, p95 164 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 150** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 08:01:27.

#### standing-2

- Commit 37618ae with uncommitted changes in src or pom.xml
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 100 150; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Bookings: 0% take one numbered seat, 100% one standing ticket; a hall of 600000 seats is seeded

##### Round 1, started 08:02:04

Warm-up, not counted: 6 runs at 50 requests at once, req/s 208 1179 1383 1766 1425 1795.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 100 | 1618 | 61 | 180 | 488 | 67 | 441 | 0% | 0 | 99 | good |
| ladder | 150 | 1777 | 84 | 252 | 602 | 87 | 508 | 0% | 0 | 150 | good |
| confirm | 150 | 1792 | 83 | 243 | 621 | 85 | 452 | 0% | 0 | 149 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 100 | 100 | 10 | 90 | 3.5 | 34.8 | 8.8 | 271% | 200% | 18% | - | 108% | 130 MB |
| ladder | 150 | 150 | 10 | 140 | 3.2 | 49.8 | 8.4 | 267% | 197% | 18% | - | 114% | 151 MB |
| confirm | 150 | 150 | 10 | 140 | 3.1 | 49.6 | 8.7 | 286% | 207% | 19% | - | 114% | 152 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 100 | 0 | 0 | 29131 | 441 |
| ladder | 150 | 0 | 0 | 32022 | 508 |
| confirm | 150 | 0 | 0 | 32305 | 452 |

Stock check: 259524 tickets taken from the hot zone, 259524 in orders.
Scans of the whole seat table since the database was created: 117.
Seat check: 0 seats of the hall held, 0 in orders, 0 not held by their order; seats used up to number 0 of 600000.

Requests answered by each instance since it started: 865255.

**Highest rate without breaking: 1792 req/s**, with 150 requests open, p95 243 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 150** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 08:13:19.

#### mixed-2

- Commit 37618ae with uncommitted changes in src or pom.xml
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 100 150; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Bookings: 50% take one numbered seat, 50% one standing ticket; a hall of 600000 seats is seeded

##### Round 1, started 08:13:54

Warm-up, not counted: 5 runs at 50 requests at once, req/s 185 409 1987 2017 2002.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 100 | 1894 | 52 | 185 | 351 | 72 | 317 | 0% | 0 | 99 | good |
| ladder | 150 | 2170 | 69 | 225 | 426 | 93 | 372 | 0% | 0 | 149 | good |
| confirm | 150 | 2230 | 67 | 213 | 449 | 91 | 391 | 0% | 0 | 149 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 100 | 100 | 10 | 90 | 2.9 | 29.1 | 8.3 | 361% | 236% | 21% | - | 135% | 136 MB |
| ladder | 150 | 150 | 10 | 140 | 2.4 | 39.3 | 8.1 | 380% | 243% | 21% | - | 141% | 154 MB |
| confirm | 150 | 150 | 10 | 140 | 2.4 | 39.0 | 8.1 | 363% | 238% | 20% | - | 144% | 163 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 100 | 16814 | 304 | 16896 | 331 |
| ladder | 150 | 19488 | 369 | 19723 | 375 |
| confirm | 150 | 20132 | 367 | 20096 | 413 |

Stock check: 129696 tickets taken from the hot zone, 129696 in orders.
Scans of the whole seat table since the database was created: 9.
Seat check: 129145 seats of the hall held, 129145 in orders, 0 not held by their order; seats used up to number 170208 of 600000.

Requests answered by each instance since it started: 863624.

**Highest rate without breaking: 2230 req/s**, with 150 requests open, p95 213 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 150** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 08:24:02.

**Side by side** (pass 1 / pass 2; mixed = half of the bookings take one seat, half one standing ticket)

| level | req/s, mixed | req/s, standing | p95 ms, mixed | p95 ms, standing | booking p95 ms, mixed | booking p95 ms, standing |
|---|--:|--:|--:|--:|--:|--:|
| 100 | 2063 / 1894 | 1772 / 1618 | 154 / 185 | 164 / 180 | 301 / 317 | 271 / 441 |
| 150 | 2233 / 2170 | 1445 / 1777 | 216 / 225 | 333 / 252 | 350 / 372 | 774 / 508 |
| 150, held again | 2009 / 2230 | 1556 / 1792 | 253 / 213 | 285 / 243 | 465 / 391 | 720 / 452 |

- All six measurements of the mixed bookings gave more requests per second (1,894 to 2,233) than all six of standing
  tickets only (1,445 to 1,792). No request failed or timed out.
- With mixed bookings a connection was held 2.3 to 2.9 ms (standing only: 3.1 to 4.0), and both the application and the
  database got more CPU time. The likely reason is that only half of the bookings queue on the one counter row (compare
  run 20). It was not isolated: the clock was also higher in the mixed runs, which may be an effect of doing more work.
- Seat and standing bookings took about the same time within a mixed run (p95 288 to 446 ms against 314 to 482).
- Not covered: each seat request asks for its own seat, so buyers never compete for a seat; one seat per order; the seat
  map is not read; levels 50 and 200 were not measured.
- 1,047,490 bookings in the four runs (266,211 of them seats). Stock and seats matched the orders after each run, and no
  seat was in two live orders. No `ERROR` line, deadlock or connection timeout in the logs.
- `standing-2` counted 117 scans of the whole seat table (the others 9 to 12). Their source was not looked into; they are
  few against some 860,000 requests.

### Run 24: standing tickets and seats at 200 and 300 requests open, three passes

- **When:** 08:28 to 09:04, on mains power; CPU settings as in run 23, the same at the start and the end; the IDE and the
  web browser closed
- **Command:** as the mixed runs of run 23 with `LEVELS="200 300"`, three passes
- **Code:** as run 22
- **Mark, set before the runs:** a level is claimed only if every measurement of it in all three passes has no failed
  request and a p95 under 500 ms (under 350 ms to keep the figure claimed so far for 150)

**CPU clock** (sampled as in run 23):

| run | mean MHz | samples under 1.2 GHz | samples over 2.5 GHz | mean °C | highest °C | highest app memory |
|---|--:|--:|--:|--:|--:|--:|
| mixed200-1 | 2343 | 35% | 54% | 63 | 79 | 735 MiB |
| mixed200-2 | 2340 | 38% | 57% | 63 | 79 | 751 MiB |
| mixed200-3 | 1799 | 49% | 27% | 61 | 78 | 900 MiB |

#### mixed200-1

- Commit 37618ae with uncommitted changes in src or pom.xml
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 200 300; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Bookings: 50% take one numbered seat, 50% one standing ticket; a hall of 600000 seats is seeded

##### Round 1, started 08:29:07

Warm-up, not counted: 6 runs at 50 requests at once, req/s 193 414 1844 2250 2480 2276.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 200 | 1917 | 104 | 377 | 676 | 145 | 614 | 0% | 0 | 199 | good |
| ladder | 300 | 1734 | 172 | 575 | 903 | 288 | 841 | 0% | 0 | 298 | slow |
| between | 250 | 1984 | 126 | 386 | 770 | 200 | 699 | 0% | 0 | 249 | good |
| confirm | 250 | 1980 | 126 | 390 | 758 | 198 | 692 | 0% | 0 | 249 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 200 | 200 | 10 | 190 | 2.8 | 62.1 | 8.3 | 340% | 234% | 19% | - | 137% | 169 MB |
| ladder | 300 | 200 | 10 | 190 | 3.1 | 67.3 | 8.2 | 323% | 205% | 19% | - | 138% | 209 MB |
| between | 250 | 200 | 10 | 190 | 2.7 | 60.8 | 8.4 | 356% | 226% | 21% | - | 141% | 192 MB |
| confirm | 250 | 200 | 10 | 191 | 2.7 | 61.2 | 8.3 | 339% | 232% | 20% | - | 139% | 192 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 200 | 17224 | 593 | 17289 | 638 |
| ladder | 300 | 15914 | 813 | 15664 | 861 |
| between | 250 | 17819 | 678 | 17995 | 721 |
| confirm | 250 | 17779 | 661 | 17822 | 718 |

Stock check: 173009 tickets taken from the hot zone, 173009 in orders.
Scans of the whole seat table since the database was created: 10.
Seat check: 174102 seats of the hall held, 174102 in orders, 0 not held by their order; seats used up to number 238467 of 600000.

Requests answered by each instance since it started: 1155598.

**Highest rate without breaking: 1984 req/s**, with 250 requests open, p95 386 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 250** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 08:41:49.

#### mixed200-2

- Commit 37618ae with uncommitted changes in src or pom.xml
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 200 300; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Bookings: 50% take one numbered seat, 50% one standing ticket; a hall of 600000 seats is seeded

##### Round 1, started 08:42:25

Warm-up, not counted: 5 runs at 50 requests at once, req/s 184 382 1942 2300 2274.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 200 | 2054 | 97 | 325 | 628 | 137 | 571 | 0% | 0 | 198 | good |
| ladder | 300 | 1983 | 151 | 435 | 796 | 248 | 726 | 0% | 0 | 298 | good |
| confirm | 300 | 1948 | 153 | 457 | 806 | 262 | 745 | 0% | 0 | 299 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 200 | 200 | 10 | 191 | 2.5 | 56.5 | 8.0 | 345% | 231% | 19% | - | 136% | 170 MB |
| ladder | 300 | 200 | 10 | 190 | 2.7 | 60.0 | 8.1 | 335% | 215% | 20% | - | 142% | 209 MB |
| confirm | 300 | 200 | 10 | 190 | 2.8 | 62.3 | 8.4 | 354% | 225% | 21% | - | 141% | 211 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 200 | 18547 | 555 | 18535 | 588 |
| ladder | 300 | 18131 | 709 | 17831 | 744 |
| confirm | 300 | 17535 | 712 | 17633 | 773 |

Stock check: 131561 tickets taken from the hot zone, 131561 in orders.
Scans of the whole seat table since the database was created: 9.
Seat check: 131410 seats of the hall held, 131410 in orders, 0 not held by their order; seats used up to number 179851 of 600000.

Requests answered by each instance since it started: 874055.

**Highest rate without breaking: 2054 req/s**, with 200 requests open, p95 325 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 300** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 08:52:28.

#### mixed200-3

- Commit 37618ae with uncommitted changes in src or pom.xml
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 200 300; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Bookings: 50% take one numbered seat, 50% one standing ticket; a hall of 600000 seats is seeded

##### Round 1, started 08:53:03

Warm-up, not counted: 6 runs at 50 requests at once, req/s 189 390 1510 2178 1636 2017.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 200 | 2267 | 88 | 283 | 526 | 111 | 458 | 0% | 0 | 199 | good |
| ladder | 300 | 2092 | 144 | 336 | 854 | 174 | 640 | 0% | 0 | 302 | good |
| confirm | 300 | 1461 | 205 | 726 | 1207 | 352 | 980 | 0% | 0 | 299 | slow |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 200 | 200 | 10 | 190 | 2.3 | 52.1 | 8.1 | 390% | 250% | 22% | - | 142% | 178 MB |
| ladder | 300 | 200 | 10 | 190 | 2.6 | 58.3 | 8.3 | 342% | 221% | 20% | - | 138% | 212 MB |
| confirm | 300 | 200 | 10 | 190 | 3.9 | 83.3 | 8.8 | 299% | 202% | 19% | - | 127% | 201 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 200 | 20560 | 442 | 20305 | 482 |
| ladder | 300 | 18611 | 604 | 18862 | 680 |
| confirm | 300 | 13184 | 949 | 13187 | 1011 |

Stock check: 139251 tickets taken from the hot zone, 139251 in orders.
Scans of the whole seat table since the database was created: 10.
Seat check: 139177 seats of the hall held, 139177 in orders, 0 not held by their order; seats used up to number 187745 of 600000.

Requests answered by each instance since it started: 927602.

**Highest rate without breaking: 2267 req/s**, with 200 requests open, p95 283 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 300** (held for 60s: no).
**Never broke; the highest level tried is in the table.**
Round 1 ended 09:04:15.

**The three passes together**

| open requests | measurements | req/s | p95 ms, all requests | p95 ms, bookings only |
|--:|--:|--:|--:|--:|
| 200 | 3 | 1917 / 2054 / 2267 | 377 / 325 / 283 | 614 / 571 / 458 |
| 250 | 2 (pass 1) | 1984, 1980 | 386, 390 | 699, 692 |
| 300 | 5 | 1734; 1983, 1948; 2092, 1461 | 575; 435, 457; 336, 726 | 841; 726, 745; 640, 980 |

- 200 meets the 500 ms mark in all three passes, not the 350 ms one (pass 1: 377 ms). 300 does not meet it (two of five
  measurements over 500 ms).
- No request failed or timed out in any level.
- The slowest measurement (pass 3, 300 held again, 09:03 to 09:04) coincides with a low CPU clock: the three samples
  inside it read 1.1 to 1.7 GHz. The database logged 12 statements over 1 s in pass 3 (`COMMIT` and the update of the
  counter row, at 08:59 during the warm-up and at 09:02 at the end of the first 300 level), none during the slowest
  measurement. The cause of the stalls was not isolated.
- 888,510 bookings in the three runs (444,689 of them seats). Stock and seats matched the orders after each run, and no
  seat was in two live orders. No `ERROR` line, deadlock or connection timeout in the logs.

## 2026-11-29

### Run 25: first campaign, stopped: it measured a mistake of the load test

- **When:** 12:46 to 13:48, on mains power, platform profile `balanced-performance`; stopped during the fourth of six runs
- **Command:** `loadtest/run.sh concurrency` with 4 CPUs each, mixed and standing-only bookings in turn, from a script
  outside the repository
- **Code:** commit `6f08751`, one test file uncommitted

**Do not use these figures.** The script gave every k6 client one customer, and the seed raised the ticket limit, so each
customer collected thousands of orders. The count of a buyer's tickets then read `order_items` from start to end: the
database statistics showed 69,744 such scans and 2,436,153,296 rows read, and one count for a buyer with 1,373 orders took
93.9 ms (`EXPLAIN ANALYZE`). A real buyer is held to the event's limit and cannot get there. Since commit `336a029` every
booking comes from the next customer in turn. Logs and database statistics were also read while the standing-only runs
went on.

CPU clock (mean of all cores, sampled every 15 s): mixed-1 1,455 MHz (64% of samples under 1.2 GHz), standing-1 1,616
(52%), standing-2 1,468 (67%), mixed-2 1,426 (72%).

#### mixed-1

- Commit 6f08751 with uncommitted changes in src or pom.xml
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 100 150 200 300; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Bookings: 50% take one numbered seat, 50% one standing ticket; a hall of 600000 seats is seeded

##### Round 1, started 12:46:59

Warm-up, not counted: 6 runs at 50 requests at once, req/s 180 396 1396 740 603 463.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 100 | 911 | 109 | 394 | 561 | 147 | 519 | 0% | 0 | 99 | good |
| ladder | 150 | 1280 | 117 | 414 | 599 | 153 | 554 | 0% | 0 | 149 | good |
| ladder | 200 | 1287 | 155 | 548 | 772 | 200 | 713 | 0% | 0 | 199 | slow |
| ladder | 300 | 1719 | 174 | 472 | 690 | 226 | 639 | 0% | 0 | 299 | good |
| between | 175 | 634 | 275 | 965 | 1264 | 372 | 1190 | 0% | 0 | 175 | slow |
| confirm | 150 | 610 | 244 | 915 | 1215 | 320 | 1158 | 0% | 0 | 149 | slow |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 100 | 100 | 10 | 90 | 6.4 | 60.5 | 9.1 | 232% | 394% | 15% | - | 90% | 107 MB |
| ladder | 150 | 150 | 10 | 140 | 4.5 | 69.1 | 8.9 | 264% | 382% | 16% | - | 99% | 131 MB |
| ladder | 200 | 200 | 10 | 190 | 4.5 | 93.6 | 8.7 | 274% | 386% | 16% | - | 101% | 147 MB |
| ladder | 300 | 200 | 10 | 191 | 3.3 | 70.9 | 8.4 | 279% | 360% | 16% | - | 110% | 189 MB |
| between | 175 | 175 | 10 | 166 | 9.6 | 165.2 | 9.1 | 197% | 385% | 13% | - | 78% | 129 MB |
| confirm | 150 | 150 | 10 | 141 | 9.9 | 143.7 | 9.2 | 175% | 374% | 12% | - | 69% | 121 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 100 | 8285 | 519 | 8163 | 519 |
| ladder | 150 | 11494 | 551 | 11586 | 556 |
| ladder | 200 | 11675 | 715 | 11738 | 710 |
| ladder | 300 | 15422 | 635 | 15260 | 645 |
| between | 175 | 5727 | 1198 | 5762 | 1180 |
| confirm | 150 | 5473 | 1165 | 5519 | 1149 |

Stock check: 99562 tickets taken from the hot zone, 99562 in orders.
Scans of the whole seat table since the database was created: 9.
Seat check: 99721 seats of the hall held, 99721 in orders, 0 not held by their order; seats used up to number 129274 of 600000.

Requests answered by each instance since it started: 662865.

**Highest rate without breaking: 1719 req/s**, with 300 requests open, p95 472 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 150** (held for 60s: no).
**Never broke; the highest level tried is in the table.**
Round 1 ended 13:02:37.

#### standing-1

- Commit 6f08751 with uncommitted changes in src or pom.xml
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 50 100 150 200; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Bookings: 0% take one numbered seat, 100% one standing ticket; a hall of 600000 seats is seeded

##### Round 1, started 13:04:12

Warm-up, not counted: 6 runs at 50 requests at once, req/s 201 1149 1204 575 469 507.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 50 | 386 | 129 | 469 | 590 | 164 | 566 | 0% | 0 | 50 | good |
| ladder | 100 | 707 | 141 | 524 | 728 | 191 | 684 | 0% | 0 | 99 | slow |
| ladder | 150 | 1280 | 117 | 426 | 652 | 145 | 606 | 0% | 0 | 150 | good |
| ladder | 200 | 1387 | 144 | 517 | 862 | 177 | 794 | 0% | 0 | 199 | slow |
| between | 75 | 353 | 212 | 705 | 897 | 256 | 864 | 0% | 0 | 75 | slow |
| confirm | 50 | 241 | 206 | 686 | 831 | 206 | 796 | 0% | 0 | 50 | slow |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 50 | 50 | 10 | 41 | 15.9 | 62.6 | 9.6 | 140% | 403% | 11% | - | 56% | 81 MB |
| ladder | 100 | 100 | 10 | 90 | 8.5 | 78.8 | 9.0 | 195% | 383% | 14% | - | 81% | 105 MB |
| ladder | 150 | 150 | 10 | 140 | 4.6 | 69.8 | 8.9 | 245% | 365% | 15% | - | 91% | 130 MB |
| ladder | 200 | 200 | 10 | 191 | 4.2 | 87.6 | 8.9 | 241% | 362% | 15% | - | 91% | 153 MB |
| between | 75 | 75 | 10 | 66 | 17.5 | 114.7 | 9.5 | 123% | 404% | 9% | - | 52% | 89 MB |
| confirm | 50 | 50 | 10 | 41 | 25.8 | 102.7 | 9.8 | 95% | 400% | 7% | - | 38% | 80 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 50 | 0 | 0 | 6995 | 566 |
| ladder | 100 | 0 | 0 | 12817 | 684 |
| ladder | 150 | 0 | 0 | 23125 | 606 |
| ladder | 200 | 0 | 0 | 24912 | 794 |
| between | 75 | 0 | 0 | 6398 | 864 |
| confirm | 50 | 0 | 0 | 4417 | 796 |

Stock check: 166706 tickets taken from the hot zone, 166706 in orders.
Scans of the whole seat table since the database was created: 12.
Seat check: 0 seats of the hall held, 0 in orders, 0 not held by their order; seats used up to number 0 of 600000.

Requests answered by each instance since it started: 554198.

**Highest rate without breaking: 1387 req/s**, with 200 requests open, p95 517 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 50** (held for 60s: no).
**Never broke; the highest level tried is in the table.**
Round 1 ended 13:19:43.

#### standing-2

- Commit 6f08751 with uncommitted changes in src or pom.xml
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 50 100 150 200; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Bookings: 0% take one numbered seat, 100% one standing ticket; a hall of 600000 seats is seeded

##### Round 1, started 13:21:17

Warm-up, not counted: 6 runs at 50 requests at once, req/s 196 438 1433 721 575 511.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 50 | 419 | 118 | 398 | 499 | 144 | 485 | 0% | 0 | 50 | good |
| ladder | 100 | 798 | 125 | 462 | 626 | 166 | 586 | 0% | 0 | 100 | good |
| ladder | 150 | 1256 | 119 | 445 | 690 | 160 | 630 | 0% | 0 | 150 | good |
| ladder | 200 | 1378 | 145 | 530 | 805 | 177 | 757 | 0% | 0 | 199 | slow |
| between | 175 | 771 | 226 | 812 | 1084 | 296 | 1017 | 0% | 0 | 174 | slow |
| confirm | 150 | 533 | 280 | 972 | 1269 | 355 | 1190 | 0% | 0 | 149 | slow |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 50 | 50 | 10 | 41 | 14.7 | 58.2 | 9.4 | 142% | 401% | 10% | - | 61% | 81 MB |
| ladder | 100 | 100 | 10 | 91 | 7.6 | 70.8 | 9.2 | 200% | 371% | 13% | - | 82% | 105 MB |
| ladder | 150 | 150 | 10 | 140 | 4.6 | 70.3 | 8.8 | 238% | 395% | 15% | - | 95% | 130 MB |
| ladder | 200 | 200 | 10 | 191 | 4.2 | 88.8 | 8.9 | 248% | 366% | 15% | - | 94% | 155 MB |
| between | 175 | 175 | 10 | 165 | 8.0 | 138.0 | 9.2 | 208% | 395% | 14% | - | 84% | 134 MB |
| confirm | 150 | 150 | 10 | 141 | 11.2 | 162.9 | 9.2 | 166% | 371% | 12% | - | 69% | 119 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 50 | 0 | 0 | 7497 | 485 |
| ladder | 100 | 0 | 0 | 14383 | 586 |
| ladder | 150 | 0 | 0 | 22622 | 630 |
| ladder | 200 | 0 | 0 | 24730 | 757 |
| between | 175 | 0 | 0 | 13971 | 1017 |
| confirm | 150 | 0 | 0 | 9801 | 1190 |

Stock check: 177591 tickets taken from the hot zone, 177591 in orders.
Scans of the whole seat table since the database was created: 12.
Seat check: 0 seats of the hall held, 0 in orders, 0 not held by their order; seats used up to number 0 of 600000.

Requests answered by each instance since it started: 590685.

**Highest rate without breaking: 1378 req/s**, with 200 requests open, p95 530 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 150** (held for 60s: no).
**Never broke; the highest level tried is in the table.**
Round 1 ended 13:36:49.

#### mixed-2 (stopped)

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 100 | 858 | 116 | 415 | 577 | 155 | 542 | 0% | 0 | 99 | good |
| ladder | 150 | 1209 | 124 | 445 | 675 | 169 | 608 | 0% | 0 | 149 | good |

### Run 26: rehearsals of the new scripts

- **When:** 12:25 to 14:43, between and after run 25
- **Code:** commit `6f08751`, the later ones with the scripts of `903e280` and `336a029` still uncommitted. The scripts
  changed between these runs, so their figures are not results.

| time | run | outcome |
|---|---|---|
| 12:25 | smoke | passed |
| 12:39 | sale day, 3 minutes, 20 to 40 shoppers | passed, no unexpected answer |
| 13:56 | rush, one 30 s level of 50 on a small seed | ran; 204 requests/s, p95 656 ms |
| 14:00 | sale day, 4 minutes, 30 to 300 shoppers | passed, 16 checks clean, no unexpected answer |
| 14:06 | rush, 4 CPUs, 30 s levels | ran, table below |
| 14:16 | sale day squeezed into 5 minutes with the full 3,000 shoppers | **the application collapsed**, tables below |
| 14:23 | sale day at the real pace, stopped on purpose after 9 minutes | table below |
| 14:41 | smoke on the scripts as committed | passed |

#### Rush rehearsal, 14:06

- Commit 6f08751 with uncommitted changes in src or pom.xml
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 25 100; 30s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Rush (rush.js): 200000 customers booking in turn under the real ticket limit, 1 to 4 tickets an order, seats near the front of what is selling, reads include seat maps and own orders, 5% of bookings sent twice; 200000 old orders in the database

##### Round 1, started 14:10:57

Warm-up, not counted: 2 runs at 50 requests at once, req/s 127 220.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 25 | 310 | 79 | 183 | 210 | 112 | 202 | 0% | 0 | 25 | good |
| ladder | 100 | 465 | 212 | 644 | 898 | 308 | 839 | 0% | 0 | 99 | slow |
| between | 62 | 639 | 96 | 284 | 387 | 141 | 365 | 0% | 0 | 61 | good |
| confirm | 62 | 657 | 93 | 274 | 366 | 135 | 342 | 0% | 0 | 61 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 25 | 25 | 10 | 10 | 17.0 | 13.6 | 8.7 | 360% | 103% | 9% | - | 51% | 603 MB |
| ladder | 100 | 100 | 10 | 88 | 11.1 | 102.2 | 8.8 | 365% | 146% | 11% | - | 69% | 632 MB |
| between | 62 | 61 | 10 | 48 | 8.1 | 41.4 | 8.8 | 393% | 177% | 16% | - | 84% | 610 MB |
| confirm | 62 | 62 | 10 | 51 | 8.0 | 40.3 | 9.0 | 403% | 186% | 15% | - | 86% | 612 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 25 | 1458 | 208 | 1449 | 195 |
| ladder | 100 | 2193 | 862 | 2171 | 812 |
| between | 62 | 2965 | 372 | 2914 | 360 |
| confirm | 62 | 2028 | 343 | 2027 | 339 |

Rush (shares of the seat bookings and of all bookings; a wrong answer counts as failed).

| run | open requests | seat map p95 | seats refused | limit refused | resent | same order again | wrong answers |
|---|--:|--:|--:|--:|--:|--:|--:|
| ladder | 25 | 163 | 15.4% | 0.2% | 135 | 125 | 0 |
| ladder | 100 | 352 | 16.3% | 0.6% | 216 | 197 | 0 |
| between | 62 | 170 | 15.4% | 0.4% | 267 | 251 | 0 |
| confirm | 62 | 161 | 15.5% | 0.3% | 187 | 173 | 0 |

Customers: 22133 made orders in this stack, at most 2 each; 0 above an event's ticket limit.
Scans of the whole order_items table before these checks: 4.

Stock check: 22645 tickets taken from the hot zone, 22645 in orders.
Scans of the whole seat table since the database was created: 12.
Seat check: 18710 seats of the hall held, 18710 in orders, 0 not held by their order; seats used up to number 88215 of 1000000.

Requests answered by each instance since it started: 88970.

**Highest rate without breaking: 657 req/s**, with 62 requests open, p95 274 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 62** (held for 20s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 14:16:10.

#### Sale day squeezed into 5 minutes, 14:16

300 visitors in the first 12 s, the crowd of 3,000 between second 15 and 57, the sale open at minute 1. The likely cause, password hashing on 2 cores plus simulated people who try again, was not verified. The data checks found nothing.

| minute | req/s | p95 ms | failed | app CPU | app MB | db CPU | lock waits (max) | orders paid | pending | cancelled |
|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 0 | 125 | 10001 | 92.55% | 197% | 710 | 3% | 0 | 0 | 2 | 0 |
| 1 | 208 | 10001 | 100% | 196% | 865 | 5% | 0 | 0 | 18 | 0 |
| 2 | 51 | 10000 | 100% | 198% | 867 | 2% | 0 | 0 | 20 | 0 |
| 3 | 34 | 10001 | 100% | 194% | 866 | 4% | 0 | 0 | 20 | 0 |
| 4 | 32 | 10001 | 100% | 194% | 876 | 3% | 0 | 0 | 20 | 0 |
| 5 | 1 | 10001 | 100% | 197% | 878 | 5% | 0 | 0 | 20 | 0 |

| endpoint | requests | p50 ms | p95 ms | p99 ms | max ms | failed |
|---|--:|--:|--:|--:|--:|--:|
| auctions | 180 | 5432 | 10001 | 10001 | 10003 | 94.44% |
| book | 24 | 10001 | 10001 | 10003 | 10004 | 100% |
| event-detail | 2952 | 5931 | 10001 | 10001 | 10005 | 96.85% |
| event-list | 2946 | 5949 | 10001 | 10001 | 10007 | 94.2% |
| login | 20529 | 6957 | 10001 | 10002 | 10013 | 98.65% |
| orders | 165 | 7972 | 10001 | 10001 | 10002 | 100% |
| refresh | 149 | 6948 | 10001 | 10001 | 10002 | 100% |
| seat-map | 26 | 10000 | 10001 | 10001 | 10001 | 65.38% |

Total: 26971 requests, 83 req/s on average.

#### Sale day at the real pace, first 9 minutes, 14:23

Stopped on purpose once the opening had passed; the data checks found nothing.

| minute | req/s | p95 ms | failed | app CPU | app MB | db CPU | lock waits (max) | orders paid | pending | cancelled |
|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 0 | 47 | 6708 | 1.35% | 112% | 617 | 6% | 0 | 10 | 26 | 0 |
| 1 | 116 | 69 | 0% | 101% | 627 | 11% | 0 | 70 | 67 | 0 |
| 2 | 128 | 72 | 0% | 102% | 630 | 11% | 0 | 179 | 95 | 0 |
| 3 | 128 | 72 | 0% | 101% | 631 | 10% | 0 | 272 | 105 | 0 |
| 4 | 128 | 72 | 0% | 97% | 629 | 9% | 0 | 356 | 127 | 0 |
| 5 | 144 | 66 | 0% | 84% | 629 | 12% | 0 | 437 | 155 | 0 |
| 6 | 339 | 8737 | 0.22% | 194% | 1136 | 92% | 0 | 1042 | 1736 | 0 |
| 7 | 480 | 1574 | 0% | 159% | 1134 | 74% | 0 | 2776 | 1220 | 0 |
| 8 | 472 | 12 | 0% | 117% | 1135 | 56% | 0 | 3607 | 1476 | 0 |
| 9 | 84 | 11 | 0% | 114% | 1136 | 50% | 0 | 3896 | 1555 | 0 |

| endpoint | requests | p50 ms | p95 ms | p99 ms | max ms | failed |
|---|--:|--:|--:|--:|--:|--:|
| auctions | 1172 | 5 | 4443 | 7634 | 8803 | 0% |
| auction | 21745 | 3 | 1376 | 6006 | 9124 | 0% |
| bid-history | 3253 | 3 | 1089 | 6541 | 8501 | 0% |
| bid | 1599 | 9 | 554 | 5180 | 9326 | 0% |
| book | 9425 | 1089 | 8994 | 9664 | 10005 | 0.32% |
| event-detail | 24897 | 4 | 4566 | 7056 | 10004 | 0.02% |
| event-list | 20004 | 3 | 2263 | 5451 | 8540 | 0% |
| ipn | 4530 | 14 | 5032 | 6880 | 8976 | 0% |
| leaderboard | 7637 | 3 | 1688 | 6348 | 9036 | 0% |
| login | 3187 | 74 | 3508 | 9975 | 10002 | 1.13% |
| orders | 1027 | 2 | 77 | 2047 | 7572 | 0% |
| order | 4302 | 4 | 3687 | 5020 | 8758 | 0% |
| pay | 4664 | 14 | 8700 | 9454 | 10004 | 0.26% |
| refresh | 2383 | 8 | 6650 | 8160 | 8778 | 0% |
| return | 4312 | 4 | 3946 | 5491 | 8522 | 0% |
| seat-map | 5867 | 1815 | 8203 | 8646 | 9616 | 0% |
| tickets | 3894 | 4 | 3496 | 4001 | 8496 | 0% |

Total: 123898 requests, 225 req/s on average.

### Run 27: the rush, three passes

- **When:** 14:43 to 15:43, on mains power; platform profile `balanced-performance`, energy preference
  `balance_performance`; the IDE and the web browser closed
- **Command:** `make load-campaign` (`loadtest/campaign.sh`), each pass
  `APP_CPUS=4 DB_CPUS=4 ROUNDS=1 LEVELS="25 50 100 200" LEVEL_SECONDS=60 CONFIRM=60 WARM_MIN=5 WARM_MAX=6 loadtest/run.sh rush`
- **Code:** commit `5dc05fe`, nothing uncommitted
- **Claim rule, set before the runs:** a level of open requests is claimed only if every measurement of it in all three
  passes has under 1% failed requests (a wrong answer counts) and a p95 under 500 ms over all requests

**CPU clock** (mean of all cores, sampled every 15 s):

| pass | mean MHz, whole pass | samples under 1.2 GHz | mean MHz while the application ran | samples under 1.2 GHz | mean °C while it ran | highest °C, whole pass |
|---|--:|--:|--:|--:|--:|--:|
| rush-1 | 1626 | 61% | 1237 | 74% | 43 | 90 |
| rush-2 | 1531 | 66% | 1123 | 79% | 42 | 89 |
| rush-3 | 1699 | 58% | 1345 | 68% | 44 | 89 |

#### rush-1

- Commit 5dc05fe
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 25 50 100 200; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Rush (rush.js): 200000 customers booking in turn under the real ticket limit, 1 to 4 tickets an order, seats near the front of what is selling, reads include seat maps and own orders, 5% of bookings sent twice; 200000 old orders in the database

##### Round 1, started 14:47:43

Warm-up, not counted: 6 runs at 50 requests at once, req/s 166 313 536 791 667 725.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 25 | 781 | 31 | 84 | 99 | 62 | 96 | 0% | 0 | 24 | good |
| ladder | 50 | 719 | 69 | 197 | 268 | 99 | 249 | 0% | 0 | 49 | good |
| ladder | 100 | 770 | 129 | 398 | 560 | 193 | 512 | 0% | 0 | 99 | good |
| ladder | 200 | 706 | 281 | 881 | 1199 | 400 | 1113 | 0% | 0 | 199 | slow |
| between | 150 | 699 | 213 | 653 | 1145 | 302 | 916 | 0% | 0 | 149 | slow |
| confirm | 100 | 795 | 125 | 382 | 533 | 183 | 496 | 0% | 0 | 99 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 25 | 25 | 10 | 14 | 6.5 | 6.6 | 8.7 | 377% | 191% | 15% | - | 87% | 599 MB |
| ladder | 50 | 50 | 10 | 40 | 7.2 | 26.9 | 8.9 | 400% | 195% | 15% | - | 88% | 615 MB |
| ladder | 100 | 100 | 10 | 90 | 6.7 | 63.3 | 8.9 | 397% | 190% | 15% | - | 89% | 635 MB |
| ladder | 200 | 200 | 10 | 187 | 7.3 | 150.3 | 8.8 | 391% | 179% | 15% | - | 90% | 635 MB |
| between | 150 | 150 | 10 | 141 | 7.5 | 112.0 | 8.9 | 351% | 164% | 13% | - | 83% | 648 MB |
| confirm | 100 | 100 | 10 | 90 | 6.5 | 61.5 | 8.8 | 367% | 177% | 15% | - | 88% | 622 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 25 | 7337 | 97 | 7298 | 94 |
| ladder | 50 | 6689 | 252 | 6630 | 244 |
| ladder | 100 | 7066 | 527 | 7136 | 501 |
| ladder | 200 | 6590 | 1139 | 6500 | 1096 |
| between | 150 | 6500 | 932 | 6478 | 903 |
| confirm | 100 | 7488 | 503 | 7455 | 487 |

Rush (shares of the seat bookings and of all bookings; a wrong answer counts as failed).

| run | open requests | seat map p95 | seats refused | limit refused | resent | same order again | wrong answers |
|---|--:|--:|--:|--:|--:|--:|--:|
| ladder | 25 | 72 | 15.8% | 0.3% | 714 | 660 | 0 |
| ladder | 50 | 113 | 15.1% | 0.9% | 636 | 582 | 0 |
| ladder | 100 | 213 | 16.1% | 0.5% | 691 | 635 | 0 |
| ladder | 200 | 439 | 15.5% | 0.6% | 583 | 536 | 0 |
| between | 150 | 336 | 15.6% | 0.5% | 619 | 554 | 0 |
| confirm | 100 | 205 | 15.7% | 0.5% | 687 | 628 | 0 |

Customers: 130990 made orders in this stack, at most 3 each; 0 above an event's ticket limit.
Scans of the whole order_items table before these checks: 4.

Stock check: 133297 tickets taken from the hot zone, 133297 in orders.
Scans of the whole seat table since the database was created: 13.
Seat check: 109152 seats of the hall held, 109152 in orders, 0 not held by their order; seats used up to number 516477 of 1000000.

Requests answered by each instance since it started: 523027.

**Highest rate without breaking: 795 req/s**, with 100 requests open, p95 382 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 100** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 15:03:33.

#### rush-2

- Commit 5dc05fe
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 25 50 100 200; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Rush (rush.js): 200000 customers booking in turn under the real ticket limit, 1 to 4 tickets an order, seats near the front of what is selling, reads include seat maps and own orders, 5% of bookings sent twice; 200000 old orders in the database

##### Round 1, started 15:08:47

Warm-up, not counted: 5 runs at 50 requests at once, req/s 160 287 493 708 770.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 25 | 679 | 36 | 89 | 104 | 68 | 100 | 0% | 0 | 24 | good |
| ladder | 50 | 695 | 71 | 201 | 278 | 102 | 258 | 0% | 0 | 49 | good |
| ladder | 100 | 684 | 145 | 444 | 602 | 206 | 568 | 0% | 0 | 99 | good |
| ladder | 200 | 657 | 303 | 931 | 1539 | 413 | 1266 | 0% | 0 | 199 | slow |
| between | 150 | 689 | 216 | 676 | 1139 | 314 | 948 | 0% | 0 | 149 | slow |
| confirm | 100 | 764 | 130 | 399 | 566 | 191 | 515 | 0% | 0 | 99 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 25 | 25 | 10 | 13 | 7.7 | 7.1 | 8.6 | 381% | 176% | 14% | - | 86% | 602 MB |
| ladder | 50 | 50 | 10 | 36 | 7.4 | 27.8 | 8.8 | 384% | 188% | 14% | - | 87% | 613 MB |
| ladder | 100 | 100 | 10 | 88 | 7.6 | 70.8 | 8.8 | 383% | 178% | 14% | - | 87% | 623 MB |
| ladder | 200 | 200 | 10 | 191 | 7.9 | 162.6 | 8.8 | 351% | 171% | 13% | - | 82% | 637 MB |
| between | 150 | 150 | 10 | 140 | 7.7 | 114.2 | 9.0 | 353% | 162% | 13% | - | 82% | 644 MB |
| confirm | 100 | 100 | 10 | 90 | 6.8 | 64.2 | 9.0 | 387% | 187% | 15% | - | 88% | 621 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 25 | 6131 | 102 | 6342 | 99 |
| ladder | 50 | 6515 | 266 | 6386 | 251 |
| ladder | 100 | 6316 | 578 | 6379 | 557 |
| ladder | 200 | 6204 | 1286 | 6078 | 1237 |
| between | 150 | 6309 | 957 | 6375 | 938 |
| confirm | 100 | 7218 | 525 | 7127 | 506 |

Rush (shares of the seat bookings and of all bookings; a wrong answer counts as failed).

| run | open requests | seat map p95 | seats refused | limit refused | resent | same order again | wrong answers |
|---|--:|--:|--:|--:|--:|--:|--:|
| ladder | 25 | 77 | 15% | 0.2% | 617 | 568 | 0 |
| ladder | 50 | 122 | 15.8% | 0.6% | 649 | 602 | 0 |
| ladder | 100 | 240 | 15% | 0.8% | 598 | 553 | 0 |
| ladder | 200 | 479 | 16.2% | 0.6% | 586 | 527 | 0 |
| between | 150 | 350 | 15.6% | 0.5% | 615 | 562 | 0 |
| confirm | 100 | 210 | 15.9% | 0.4% | 701 | 640 | 0 |

Customers: 113075 made orders in this stack, at most 2 each; 0 above an event's ticket limit.
Scans of the whole order_items table before these checks: 4.

Stock check: 115047 tickets taken from the hot zone, 115047 in orders.
Scans of the whole seat table since the database was created: 13.
Seat check: 94787 seats of the hall held, 94787 in orders, 0 not held by their order; seats used up to number 447230 of 1000000.

Requests answered by each instance since it started: 452695.

**Highest rate without breaking: 764 req/s**, with 100 requests open, p95 399 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 100** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 15:23:33.

#### rush-3

- Commit 5dc05fe
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 25 50 100 200; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Rush (rush.js): 200000 customers booking in turn under the real ticket limit, 1 to 4 tickets an order, seats near the front of what is selling, reads include seat maps and own orders, 5% of bookings sent twice; 200000 old orders in the database

##### Round 1, started 15:28:41

Warm-up, not counted: 5 runs at 50 requests at once, req/s 166 293 645 737 755.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 25 | 791 | 31 | 83 | 101 | 60 | 96 | 0% | 0 | 24 | good |
| ladder | 50 | 686 | 72 | 203 | 278 | 102 | 261 | 0% | 0 | 49 | good |
| ladder | 100 | 707 | 140 | 434 | 595 | 203 | 562 | 0% | 0 | 99 | good |
| ladder | 200 | 758 | 262 | 819 | 1151 | 387 | 1080 | 0% | 0 | 199 | slow |
| between | 150 | 810 | 184 | 576 | 801 | 272 | 748 | 0% | 0 | 149 | slow |
| confirm | 100 | 772 | 128 | 398 | 538 | 190 | 500 | 0% | 0 | 99 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 25 | 25 | 10 | 15 | 6.5 | 7.0 | 8.9 | 389% | 189% | 15% | - | 86% | 604 MB |
| ladder | 50 | 50 | 10 | 38 | 7.6 | 28.4 | 8.7 | 382% | 178% | 15% | - | 86% | 615 MB |
| ladder | 100 | 100 | 10 | 88 | 7.4 | 68.7 | 8.9 | 404% | 190% | 14% | - | 87% | 635 MB |
| ladder | 200 | 200 | 10 | 190 | 6.9 | 141.3 | 8.9 | 394% | 184% | 15% | - | 89% | 638 MB |
| between | 150 | 150 | 10 | 140 | 6.4 | 96.8 | 8.9 | 391% | 188% | 15% | - | 90% | 646 MB |
| confirm | 100 | 100 | 10 | 89 | 6.6 | 62.8 | 8.6 | 391% | 186% | 15% | - | 92% | 642 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 25 | 7397 | 97 | 7425 | 96 |
| ladder | 50 | 6401 | 264 | 6305 | 259 |
| ladder | 100 | 6612 | 573 | 6396 | 542 |
| ladder | 200 | 7026 | 1101 | 6986 | 1051 |
| between | 150 | 7415 | 759 | 7518 | 727 |
| confirm | 100 | 7187 | 505 | 7256 | 497 |

Rush (shares of the seat bookings and of all bookings; a wrong answer counts as failed).

| run | open requests | seat map p95 | seats refused | limit refused | resent | same order again | wrong answers |
|---|--:|--:|--:|--:|--:|--:|--:|
| ladder | 25 | 72 | 15.9% | 0.4% | 714 | 658 | 0 |
| ladder | 50 | 118 | 15% | 0.6% | 590 | 545 | 0 |
| ladder | 100 | 236 | 15.9% | 0.5% | 618 | 565 | 0 |
| ladder | 200 | 419 | 15.5% | 0.6% | 661 | 602 | 0 |
| between | 150 | 302 | 15.4% | 0.5% | 704 | 639 | 0 |
| confirm | 100 | 207 | 15.4% | 0.4% | 675 | 622 | 0 |

Customers: 121736 made orders in this stack, at most 2 each; 0 above an event's ticket limit.
Scans of the whole order_items table before these checks: 4.

Stock check: 123564 tickets taken from the hot zone, 123564 in orders.
Scans of the whole seat table since the database was created: 13.
Seat check: 102419 seats of the hall held, 102419 in orders, 0 not held by their order; seats used up to number 480217 of 1000000.

Requests answered by each instance since it started: 486149.

**Highest rate without breaking: 810 req/s**, with 150 requests open, p95 576 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 100** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 15:43:25.

#### The three passes together

| open requests | measurements | req/s | p95 ms, all requests | p95 ms, bookings only |
|--:|--:|--:|--:|--:|
| 25 | 3 | 781 / 679 / 791 | 84 / 89 / 83 | 96 / 100 / 96 |
| 50 | 3 | 719 / 695 / 686 | 197 / 201 / 203 | 249 / 258 / 261 |
| 100 | 6 | 770, 795; 684, 764; 707, 772 | 398, 382; 444, 399; 434, 398 | 512, 496; 568, 515; 562, 500 |
| 150 | 3 | 699 / 689 / 810 | 653 / 676 / 576 | 916 / 948 / 748 |
| 200 | 3 | 706 / 657 / 758 | 881 / 931 / 819 | 1113 / 1266 / 1080 |

- 100 meets the claim rule (all six measurements); 150 and 200 do not.
- Failed requests show as 0% in every measured level (rounded to two decimals), with no timeout and no wrong answer. The
  raw summaries in `target/loadtest/runs/` have exactly 0 for the third pass; each pass overwrites those of the one
  before, so the first two can only be quoted as rounded.
- 1,461,871 requests answered, warm-up included. Tickets and seats matched the orders after each pass, no buyer was above
  the limit, no `ERROR` line in the application logs.

### Run 28: sale day, 30 minutes

- **When:** 15:44 to 16:16, straight after run 27 on the same machine settings
- **Command:** `loadtest/soak.sh` (from `make load-campaign`)
- **Code:** commit `5dc05fe`
- **CPU clock:** mean 1,172 MHz, 67% of samples under 1.2 GHz, highest 60 °C
- While this run went on, result files, documents and source files were read a few times (small file reads and `git log`;
  nothing was built, and neither the database nor the containers were queried).

#### Report

- Commit 5dc05fe; 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads
- app 2 CPU / 2 GB, PostgreSQL 2 CPU / 1 GB, Redis 1 CPU, pool 10; k6 on the same machine
- 30 minutes; shoppers 300, peak 3000 waiting for the sale that opens at minute 6.0; 150 bidders

##### Minute by minute

CPU: 200% = both cores busy. Memory and orders are the last sample of the minute.

| minute | req/s | p95 ms | failed | app CPU | app MB | db CPU | lock waits (max) | orders paid | pending | cancelled |
|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 0 | 48 | 5927 | 0.79% | 120% | 657 | 6% | 0 | 9 | 25 | 0 |
| 1 | 116 | 66 | 0% | 96% | 664 | 12% | 0 | 69 | 57 | 0 |
| 2 | 127 | 72 | 0% | 103% | 669 | 10% | 0 | 144 | 87 | 0 |
| 3 | 128 | 71 | 0% | 96% | 670 | 9% | 0 | 224 | 109 | 0 |
| 4 | 128 | 71 | 0% | 98% | 668 | 9% | 0 | 324 | 124 | 0 |
| 5 | 141 | 66 | 0% | 82% | 672 | 12% | 0 | 411 | 157 | 0 |
| 6 | 342 | 8752 | 0.17% | 202% | 940 | 98% | 0 | 1090 | 1727 | 0 |
| 7 | 467 | 1653 | 0% | 152% | 923 | 69% | 0 | 2698 | 1264 | 0 |
| 8 | 475 | 11 | 0% | 123% | 922 | 57% | 0 | 3577 | 1484 | 0 |
| 9 | 481 | 11 | 0% | 116% | 922 | 58% | 0 | 4610 | 1746 | 0 |
| 10 | 479 | 11 | 0% | 120% | 923 | 55% | 0 | 5457 | 1980 | 0 |
| 11 | 460 | 11 | 0% | 116% | 924 | 51% | 0 | 6449 | 2240 | 0 |
| 12 | 319 | 11 | 0% | 80% | 923 | 39% | 0 | 7374 | 2305 | 0 |
| 13 | 108 | 12 | 0% | 29% | 915 | 14% | 0 | 7547 | 2257 | 0 |
| 14 | 139 | 10 | 0% | 38% | 827 | 16% | 0 | 7646 | 2288 | 0 |
| 15 | 129 | 9 | 0% | 34% | 793 | 12% | 0 | 7733 | 2323 | 0 |
| 16 | 100 | 12 | 0% | 35% | 771 | 13% | 0 | 7827 | 2341 | 8 |
| 17 | 134 | 9 | 0% | 44% | 766 | 16% | 0 | 7907 | 2345 | 28 |
| 18 | 134 | 12 | 0% | 50% | 760 | 20% | 0 | 8004 | 2345 | 51 |
| 19 | 105 | 14 | 0% | 40% | 760 | 17% | 0 | 8084 | 2329 | 78 |
| 20 | 139 | 8 | 0% | 47% | 756 | 20% | 0 | 8179 | 2343 | 93 |
| 21 | 140 | 8 | 0% | 48% | 756 | 18% | 0 | 8256 | 2337 | 125 |
| 22 | 108 | 17 | 0% | 42% | 749 | 19% | 0 | 8400 | 1937 | 638 |
| 23 | 166 | 14 | 0% | 57% | 748 | 22% | 0 | 8566 | 1766 | 864 |
| 24 | 170 | 13 | 0% | 57% | 746 | 25% | 0 | 8763 | 1543 | 1121 |
| 25 | 108 | 15 | 0% | 42% | 740 | 18% | 0 | 8916 | 1273 | 1395 |
| 26 | 170 | 13 | 0% | 58% | 741 | 26% | 0 | 9061 | 1080 | 1639 |
| 27 | 200 | 9 | 0% | 69% | 740 | 28% | 0 | 9176 | 840 | 1888 |
| 28 | 64 | 16 | 0% | 21% | 740 | 12% | 0 | 9256 | 690 | 2065 |
| 29 | 38 | 15 | 0% | 13% | 740 | 7% | 0 | 9318 | 646 | 2097 |
| 30 | 1 | 20 | 0% | 0% | 739 | 2% | 0 | 9323 | 626 | 2116 |

##### By endpoint

| endpoint | requests | p50 ms | p95 ms | p99 ms | max ms | failed |
|---|--:|--:|--:|--:|--:|--:|
| auctions | 6221 | 5 | 9 | 3778 | 8400 | 0% |
| auction | 88641 | 4 | 7 | 2006 | 9195 | 0% |
| bid-history | 13210 | 5 | 7 | 1764 | 8676 | 0% |
| bid | 2506 | 10 | 72 | 5074 | 9249 | 0% |
| book | 17636 | 14 | 8571 | 9458 | 10002 | 0.14% |
| event-detail | 61171 | 5 | 1446 | 5500 | 10001 | 0.01% |
| event-list | 55767 | 3 | 12 | 3293 | 8437 | 0% |
| ipn | 10833 | 12 | 4137 | 5787 | 9222 | 0% |
| leaderboard | 30961 | 4 | 6 | 2010 | 8994 | 0% |
| login | 3173 | 73 | 3274 | 9622 | 10001 | 0.69% |
| orders | 6211 | 4 | 5 | 12 | 8399 | 0% |
| order | 10311 | 4 | 2929 | 4263 | 8418 | 0% |
| pay | 10476 | 10 | 7926 | 9203 | 10001 | 0.05% |
| refresh | 6442 | 8 | 3695 | 6894 | 9017 | 0% |
| return | 10325 | 4 | 3380 | 4819 | 8390 | 0% |
| seat-map | 8414 | 8 | 7867 | 8599 | 9299 | 0% |
| tickets | 9309 | 3 | 2595 | 3693 | 8401 | 0% |

Total: 351607 requests, 192 req/s on average.

##### What happened

| | count |
|---|--:|
| bookings | 12043 |
| payments ok | 9309 |
| payments declined | 1002 |
| duplicate ipn answered 02 | 508 |
| abandoned | 1874 |
| seat conflicts | 3167 |
| sold out | 19213 |
| limit refusals | 691 |
| not on sale | 1293 |
| bids accepted | 2015 |
| bids outbid | 491 |
| bids too late | 0 |
| auction orders paid | 8 |
| auction orders ignored | 5 |
| paid but not applied | 0 |
| unexpected | 57 |

##### Data after the run

| check | found (must be 0) |
|---|--:|
| a seat with two live tickets | 0 |
| a paid order whose tickets do not match its lines | 0 |
| a ticket on an order that is not paid | 0 |
| a standing zone whose counter does not match orders and auctions | 0 |
| a sold seat without a ticket | 0 |
| a ticket on a seat that is not sold | 0 |
| a held seat without an unpaid order | 0 |
| a paid order without exactly one successful payment | 0 |
| a successful payment on an order that is not paid | 0 |
| an auction price that is not its highest bid | 0 |
| an auction whose bid count is wrong | 0 |
| a bid below the one before plus the increment | 0 |
| an auction still live 2 minutes after its end | 0 |
| an unpaid order 12 minutes past its deadline | 0 |
| a stored payment callback that was not processed | 0 |
| a customer with more tickets than the event allows | 0 |

- auction offers ACCEPTED: 8
- auction offers EXPIRED: 4
- auction offers PENDING: 2
- auctions AWAITING_PAYMENT: 2
- auctions SETTLED: 8
- bids total: 2015
- orders CANCELLED: 2156
- orders PAID: 9323
- orders PENDING_PAYMENT: 586
- payments FAILED: 1002
- payments PENDING: 151
- payments SUCCEEDED: 9323

##### Health

- app: status running, restarts 0, killed for memory false
- database: status running, restarts 0, killed for memory false
- cache: status running, restarts 0, killed for memory false
- application log: 0 ERROR and 2 WARN lines
- database log: 0 deadlocks, 0 lock waits over 1 s, 0 statements over 1 s
- garbage collection: 667 pauses, 5.2 s in total, longest 94 ms

Most frequent WARN and ERROR messages:

```
      1 WARN o.s.core.events.SpringDocAppInitializer  : SpringDoc /vN/api-docs endpoint is enabled by default. To disable it in production, set the property 'springdoc.api-docs.enabled=false'
      1 WARN o.s.core.events.SpringDocAppInitializer  : SpringDoc /swagger-ui.html endpoint is enabled by default. To disable it in production, set the property 'springdoc.swagger-ui.enabled=false'
```

#### The 57 failed requests

All timed out after 10 s. 15:45 (first minute): 22 logins, 1 event page. 15:51 (the sale opens): 25 bookings, 5 payment
starts, 4 event pages.

The booking gate benchmark ran after this (16:17 to 16:20, CPU mean 1,828 MHz); its result is in
[benchmarks.md](benchmarks.md#booking-gate-on-the-real-flow).

### Run 29: the seat map before and after projections, old and new in turn

- **When:** 17:55 to 18:54, on mains power, platform profile `balanced-performance`; the IDE and the web browser closed
  (the background service of JetBrains Toolbox kept running; it had used 10 s of CPU in 89 minutes)
- **Command:** four passes of `APP_CPUS=4 DB_CPUS=4 ROUNDS=1 LEVELS="100" LEVEL_SECONDS=60 CONFIRM=60 WARM_MIN=5
  WARM_MAX=6 loadtest/run.sh rush`, from a script outside the repository
- **Code:** old `c72ac09`, new `734443e`, each in a detached worktree of its own, with the same load test scripts
- **Rule, set before the runs:** the change counts as an improvement in application CPU per request (app CPU / req/s)
  only if all four measurements of the new code are below all four of the old code
- A first start at 17:41 measured nothing: it took the Toolbox service for an open IDE and went on waiting.

**CPU clock** (mean of all cores, sampled every 15 s):

| pass | mean MHz, whole pass | samples under 1.2 GHz | mean MHz while the application ran | samples under 1.2 GHz | highest °C |
|---|--:|--:|--:|--:|--:|
| old-1 | 1824 | 49% | 1329 | 62% | 91 |
| new-1 | 1975 | 45% | 1601 | 53% | 90 |
| old-2 | 1746 | 58% | 1110 | 76% | 90 |
| new-2 | 2095 | 47% | 1676 | 59% | 90 |

#### old-1

- Commit c72ac09
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 100; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Rush (rush.js): 200000 customers booking in turn under the real ticket limit, 1 to 4 tickets an order, seats near the front of what is selling, reads include seat maps and own orders, 5% of bookings sent twice; 200000 old orders in the database

##### Round 1, started 18:00:43

Warm-up, not counted: 6 runs at 50 requests at once, req/s 168 310 583 706 797 718.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 100 | 796 | 125 | 386 | 545 | 187 | 499 | 0% | 0 | 99 | good |
| confirm | 100 | 730 | 136 | 415 | 583 | 200 | 540 | 0% | 0 | 99 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 100 | 100 | 10 | 90 | 6.5 | 61.1 | 8.9 | 386% | 191% | 14% | - | 88% | 644 MB |
| confirm | 100 | 100 | 10 | 90 | 7.1 | 66.9 | 8.7 | 371% | 179% | 14% | - | 87% | 642 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 100 | 7470 | 505 | 7428 | 493 |
| confirm | 100 | 6723 | 547 | 6777 | 532 |

Rush (shares of the seat bookings and of all bookings; a wrong answer counts as failed).

| run | open requests | seat map p95 | seats refused | limit refused | resent | same order again | wrong answers |
|---|--:|--:|--:|--:|--:|--:|--:|
| ladder | 100 | 210 | 15.6% | 0.2% | 677 | 621 | 0 |
| confirm | 100 | 231 | 15.4% | 0.7% | 630 | 575 | 0 |

Customers: 80967 made orders in this stack, at most 2 each; 0 above an event's ticket limit.
Scans of the whole order_items table before these checks: 4.

Stock check: 81678 tickets taken from the hot zone, 81678 in orders.
Scans of the whole seat table since the database was created: 13.
Seat check: 67031 seats of the hall held, 67031 in orders, 0 not held by their order; seats used up to number 314979 of 1000000.

Requests answered by each instance since it started: 318960.

**Highest rate without breaking: 796 req/s**, with 100 requests open, p95 386 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 100** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 18:10:40.

#### new-1

- Commit 734443e
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 100; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Rush (rush.js): 200000 customers booking in turn under the real ticket limit, 1 to 4 tickets an order, seats near the front of what is selling, reads include seat maps and own orders, 5% of bookings sent twice; 200000 old orders in the database

##### Round 1, started 18:16:34

Warm-up, not counted: 5 runs at 50 requests at once, req/s 196 508 1503 1555 1457.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 100 | 1786 | 56 | 178 | 265 | 81 | 236 | 0% | 0 | 99 | good |
| confirm | 100 | 1605 | 62 | 209 | 333 | 87 | 299 | 0% | 0 | 99 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 100 | 100 | 10 | 89 | 2.7 | 26.9 | 7.9 | 380% | 253% | 18% | - | 122% | 641 MB |
| confirm | 100 | 100 | 10 | 90 | 3.0 | 30.5 | 8.4 | 373% | 245% | 19% | - | 118% | 657 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 100 | 16643 | 239 | 16615 | 232 |
| confirm | 100 | 14889 | 299 | 14915 | 299 |

Rush (shares of the seat bookings and of all bookings; a wrong answer counts as failed).

| run | open requests | seat map p95 | seats refused | limit refused | resent | same order again | wrong answers |
|---|--:|--:|--:|--:|--:|--:|--:|
| ladder | 100 | 88 | 15.9% | 0.2% | 1608 | 1481 | 0 |
| confirm | 100 | 97 | 15.6% | 0.2% | 1369 | 1257 | 0 |

Customers: 146414 made orders in this stack, at most 2 each; 0 above an event's ticket limit.
Scans of the whole order_items table before these checks: 4.

Stock check: 146977 tickets taken from the hot zone, 146977 in orders.
Scans of the whole seat table since the database was created: 11.
Seat check: 121506 seats of the hall held, 121506 in orders, 0 not held by their order; seats used up to number 566534 of 1000000.

Requests answered by each instance since it started: 574341.

**Highest rate without breaking: 1786 req/s**, with 100 requests open, p95 178 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 100** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 18:25:25.

#### old-2

- Commit c72ac09
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 100; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Rush (rush.js): 200000 customers booking in turn under the real ticket limit, 1 to 4 tickets an order, seats near the front of what is selling, reads include seat maps and own orders, 5% of bookings sent twice; 200000 old orders in the database

##### Round 1, started 18:30:36

Warm-up, not counted: 5 runs at 50 requests at once, req/s 159 283 613 713 772.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 100 | 660 | 150 | 463 | 610 | 212 | 584 | 0% | 0 | 99 | good |
| confirm | 100 | 688 | 144 | 440 | 597 | 207 | 566 | 0% | 0 | 99 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 100 | 100 | 10 | 88 | 7.9 | 73.3 | 8.9 | 399% | 179% | 15% | - | 86% | 642 MB |
| confirm | 100 | 100 | 10 | 86 | 7.5 | 70.2 | 8.9 | 399% | 183% | 14% | - | 85% | 637 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 100 | 6127 | 592 | 6112 | 571 |
| confirm | 100 | 6315 | 575 | 6435 | 554 |

Rush (shares of the seat bookings and of all bookings; a wrong answer counts as failed).

| run | open requests | seat map p95 | seats refused | limit refused | resent | same order again | wrong answers |
|---|--:|--:|--:|--:|--:|--:|--:|
| ladder | 100 | 252 | 15.4% | 0.5% | 572 | 522 | 0 |
| confirm | 100 | 243 | 15.6% | 0.8% | 588 | 537 | 0 |

Customers: 65489 made orders in this stack, at most 2 each; 0 above an event's ticket limit.
Scans of the whole order_items table before these checks: 4.

Stock check: 65911 tickets taken from the hot zone, 65911 in orders.
Scans of the whole seat table since the database was created: 12.
Seat check: 54236 seats of the hall held, 54236 in orders, 0 not held by their order; seats used up to number 255221 of 1000000.

Requests answered by each instance since it started: 258259.

**Highest rate without breaking: 688 req/s**, with 100 requests open, p95 440 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 100** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 18:39:18.

#### new-2

- Commit 734443e
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 100; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Rush (rush.js): 200000 customers booking in turn under the real ticket limit, 1 to 4 tickets an order, seats near the front of what is selling, reads include seat maps and own orders, 5% of bookings sent twice; 200000 old orders in the database

##### Round 1, started 18:44:27

Warm-up, not counted: 5 runs at 50 requests at once, req/s 201 379 1013 1513 1612.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 100 | 1799 | 55 | 175 | 247 | 81 | 224 | 0% | 0 | 99 | good |
| confirm | 100 | 1511 | 66 | 227 | 336 | 91 | 310 | 0% | 0 | 99 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 100 | 100 | 10 | 87 | 2.6 | 26.5 | 8.0 | 389% | 270% | 19% | - | 122% | 653 MB |
| confirm | 100 | 100 | 10 | 90 | 3.3 | 32.6 | 8.3 | 350% | 248% | 17% | - | 115% | 650 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 100 | 16634 | 227 | 16759 | 219 |
| confirm | 100 | 13996 | 306 | 14158 | 314 |

Rush (shares of the seat bookings and of all bookings; a wrong answer counts as failed).

| run | open requests | seat map p95 | seats refused | limit refused | resent | same order again | wrong answers |
|---|--:|--:|--:|--:|--:|--:|--:|
| ladder | 100 | 90 | 15.5% | 0.3% | 1632 | 1508 | 0 |
| confirm | 100 | 104 | 15.3% | 0.5% | 1347 | 1244 | 0 |

Customers: 135486 made orders in this stack, at most 2 each; 0 above an event's ticket limit.
Scans of the whole order_items table before these checks: 4.

Stock check: 135977 tickets taken from the hot zone, 135977 in orders.
Scans of the whole seat table since the database was created: 13.
Seat check: 111423 seats of the hall held, 111423 in orders, 0 not held by their order; seats used up to number 522182 of 1000000.

Requests answered by each instance since it started: 529302.

**Highest rate without breaking: 1799 req/s**, with 100 requests open, p95 175 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 100** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 18:53:19.

#### The four passes together

All four measurements of the new code used less application CPU per request (2.13 to 2.32 ms) than any of the old
(4.85 to 6.05 ms). The raw summaries show 0 failed requests, wrong answers and timeouts in all eight measurements; no
`ERROR` line in the application logs. Conclusions and what the runs do not show are in
[benchmarks.md](benchmarks.md#seat-map-read-with-projections-before-and-after).

### Run 30: the rush, three passes, after the seat map change

- **When:** 19:03 to 20:00, on mains power; platform profile `balanced-performance`, energy preference
  `balance_performance`; the IDE and the web browser closed (the background service of JetBrains Toolbox kept running)
- **Command:** `loadtest/campaign.sh`, each pass
  `APP_CPUS=4 DB_CPUS=4 ROUNDS=1 LEVELS="25 50 100 200" LEVEL_SECONDS=60 CONFIRM=60 WARM_MIN=5 WARM_MAX=6 loadtest/run.sh rush`
- **Code:** commit `6e2a50c`. One uncommitted change, in `loadtest/campaign.sh`: its check for an open IDE no longer
  counts `jetbrainsd`
- **Claim rule, set before the runs:** as in run 27
- At 19:04, before the first measured level, the campaign's output and its CPU samples were read once (nothing was built,
  and neither the database nor the containers were queried).

**CPU clock** (mean of all cores, sampled every 15 s):

| pass | mean MHz, whole pass | samples under 1.2 GHz | mean MHz while the application ran | samples under 1.2 GHz | mean °C while it ran | highest °C, whole pass |
|---|--:|--:|--:|--:|--:|--:|
| rush-1 | 2131 | 37% | 1891 | 39% | 52 | 91 |
| rush-2 | 1833 | 54% | 1483 | 64% | 48 | 90 |
| rush-3 | 1921 | 49% | 1633 | 56% | 51 | 90 |

#### rush-1

- Commit 6e2a50c
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 25 50 100 200; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Rush (rush.js): 200000 customers booking in turn under the real ticket limit, 1 to 4 tickets an order, seats near the front of what is selling, reads include seat maps and own orders, 5% of bookings sent twice; 200000 old orders in the database

##### Round 1, started 19:08:16

Warm-up, not counted: 5 runs at 50 requests at once, req/s 175 358 1207 1487 1462.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 25 | 1529 | 16 | 51 | 69 | 27 | 65 | 0% | 0 | 24 | good |
| ladder | 50 | 1377 | 36 | 124 | 180 | 49 | 165 | 0% | 0 | 49 | good |
| ladder | 100 | 1443 | 69 | 230 | 346 | 94 | 313 | 0% | 0 | 99 | good |
| ladder | 200 | 1766 | 112 | 370 | 565 | 152 | 509 | 0% | 0 | 199 | good |
| confirm | 200 | 1642 | 121 | 407 | 621 | 163 | 561 | 0% | 0 | 199 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 25 | 25 | 10 | 15 | 3.1 | 3.0 | 8.2 | 384% | 248% | 19% | - | 116% | 621 MB |
| ladder | 50 | 50 | 10 | 41 | 3.6 | 14.7 | 8.6 | 361% | 237% | 18% | - | 112% | 632 MB |
| ladder | 100 | 100 | 10 | 90 | 3.4 | 33.5 | 8.2 | 355% | 236% | 19% | - | 115% | 637 MB |
| ladder | 200 | 200 | 10 | 190 | 2.7 | 60.4 | 8.1 | 374% | 246% | 19% | - | 121% | 663 MB |
| confirm | 200 | 200 | 10 | 190 | 2.9 | 64.1 | 8.4 | 373% | 252% | 19% | - | 120% | 666 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 25 | 14340 | 63 | 14450 | 66 |
| ladder | 50 | 12751 | 159 | 12873 | 170 |
| ladder | 100 | 13587 | 317 | 13425 | 310 |
| ladder | 200 | 16356 | 514 | 16557 | 502 |
| confirm | 200 | 15247 | 559 | 15428 | 561 |

Rush (shares of the seat bookings and of all bookings; a wrong answer counts as failed).

| run | open requests | seat map p95 | seats refused | limit refused | resent | same order again | wrong answers |
|---|--:|--:|--:|--:|--:|--:|--:|
| ladder | 25 | 31 | 15.6% | 0.2% | 1356 | 1263 | 0 |
| ladder | 50 | 55 | 15.6% | 0.3% | 1241 | 1140 | 0 |
| ladder | 100 | 107 | 15.5% | 0.6% | 1276 | 1175 | 0 |
| ladder | 200 | 173 | 15.4% | 1.3% | 1622 | 1471 | 0 |
| confirm | 200 | 190 | 12.7% | 9.4% | 1444 | 1183 | 0 |

Customers: 186274 made orders in this stack, at most 4 each; 0 above an event's ticket limit.
Scans of the whole order_items table before these checks: 4.

Stock check: 212742 tickets taken from the hot zone, 212742 in orders.
Scans of the whole seat table since the database was created: 11.
Seat check: 176593 seats of the hall held, 176593 in orders, 0 not held by their order; seats used up to number 838130 of 1000000.

Requests answered by each instance since it started: 849617.

**Highest rate without breaking: 1766 req/s**, with 200 requests open, p95 370 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 200** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 19:21:34.

#### rush-2

- Commit 6e2a50c
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 25 50 100 200; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Rush (rush.js): 200000 customers booking in turn under the real ticket limit, 1 to 4 tickets an order, seats near the front of what is selling, reads include seat maps and own orders, 5% of bookings sent twice; 200000 old orders in the database

##### Round 1, started 19:26:45

Warm-up, not counted: 5 runs at 50 requests at once, req/s 194 380 1336 1491 1494.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 25 | 1615 | 15 | 49 | 68 | 25 | 63 | 0% | 0 | 24 | good |
| ladder | 50 | 1567 | 31 | 103 | 161 | 45 | 146 | 0% | 0 | 49 | good |
| ladder | 100 | 1240 | 80 | 220 | 562 | 98 | 323 | 0% | 0 | 99 | good |
| ladder | 200 | 1458 | 137 | 424 | 1003 | 196 | 711 | 0% | 0 | 199 | good |
| confirm | 200 | 1475 | 135 | 423 | 730 | 173 | 598 | 0% | 0 | 199 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 25 | 25 | 10 | 14 | 3.0 | 2.9 | 8.1 | 388% | 253% | 19% | - | 118% | 625 MB |
| ladder | 50 | 50 | 10 | 41 | 3.2 | 12.7 | 8.4 | 372% | 244% | 18% | - | 116% | 629 MB |
| ladder | 100 | 100 | 10 | 91 | 4.0 | 39.3 | 8.7 | 308% | 209% | 16% | - | 100% | 651 MB |
| ladder | 200 | 200 | 10 | 191 | 3.4 | 73.5 | 8.4 | 326% | 217% | 17% | - | 109% | 658 MB |
| confirm | 200 | 200 | 10 | 191 | 3.3 | 70.8 | 8.5 | 339% | 218% | 18% | - | 111% | 662 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 25 | 14988 | 62 | 15025 | 65 |
| ladder | 50 | 14574 | 143 | 14563 | 148 |
| ladder | 100 | 11538 | 321 | 11649 | 324 |
| ladder | 200 | 13509 | 709 | 13632 | 712 |
| confirm | 200 | 13675 | 606 | 13847 | 589 |

Rush (shares of the seat bookings and of all bookings; a wrong answer counts as failed).

| run | open requests | seat map p95 | seats refused | limit refused | resent | same order again | wrong answers |
|---|--:|--:|--:|--:|--:|--:|--:|
| ladder | 25 | 29 | 15.9% | 0.1% | 1468 | 1353 | 0 |
| ladder | 50 | 51 | 15.4% | 0.4% | 1381 | 1273 | 0 |
| ladder | 100 | 120 | 15.3% | 0.8% | 1164 | 1076 | 0 |
| ladder | 200 | 239 | 15.3% | 1.2% | 1245 | 1138 | 0 |
| confirm | 200 | 206 | 13.2% | 9.4% | 1285 | 1076 | 0 |

Customers: 185681 made orders in this stack, at most 4 each; 0 above an event's ticket limit.
Scans of the whole order_items table before these checks: 4.

Stock check: 210985 tickets taken from the hot zone, 210985 in orders.
Scans of the whole seat table since the database was created: 11.
Seat check: 174239 seats of the hall held, 174239 in orders, 0 not held by their order; seats used up to number 829063 of 1000000.

Requests answered by each instance since it started: 840400.

**Highest rate without breaking: 1615 req/s**, with 25 requests open, p95 49 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 200** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 19:39:59.

#### rush-3

- Commit 6e2a50c
- 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads; 1 x app 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU; pool 10; virtual threads false
- k6 v2.0.0 on the same machine
- Other containers running during the test: none
- Traffic: 70% reads, 30% bookings; every client sends its next request when the answer arrives; levels: 25 50 100 200; 60s each after 10s of arriving
- Marks: good = p95 < 500 ms and < 1% failed; broken = 1% or more failed (a request times out after 10 s)
- Rush (rush.js): 200000 customers booking in turn under the real ticket limit, 1 to 4 tickets an order, seats near the front of what is selling, reads include seat maps and own orders, 5% of bookings sent twice; 200000 old orders in the database

##### Round 1, started 19:45:14

Warm-up, not counted: 6 runs at 50 requests at once, req/s 200 389 1185 1685 1476 1832.

| run | open requests | req/s | avg ms | p95 ms | p99 ms | read p95 | book p95 | failed | timeouts | req/s x avg | mark |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| ladder | 25 | 1554 | 16 | 56 | 79 | 21 | 74 | 0% | 0 | 24 | good |
| ladder | 50 | 1658 | 30 | 99 | 161 | 43 | 145 | 0% | 0 | 49 | good |
| ladder | 100 | 1668 | 59 | 195 | 294 | 85 | 266 | 0% | 0 | 99 | good |
| ladder | 200 | 1551 | 128 | 398 | 640 | 163 | 550 | 0% | 0 | 199 | good |
| confirm | 200 | 1705 | 117 | 397 | 621 | 151 | 571 | 0% | 0 | 199 | good |

Server side (CPU: 100% = one core; connections: pool of 10 per instance, figures added up over 1).

| run | open requests | busy threads (max) | connections in use (max) | waiting for one (max) | held ms | waited ms | connections busy on average | app CPU | db CPU | redis CPU | nginx CPU | k6 CPU | k6 RAM |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ladder | 25 | 25 | 10 | 15 | 3.1 | 3.6 | 8.3 | 362% | 259% | 19% | - | 111% | 625 MB |
| ladder | 50 | 50 | 10 | 40 | 2.9 | 11.8 | 8.2 | 356% | 243% | 18% | - | 115% | 641 MB |
| ladder | 100 | 100 | 10 | 89 | 2.8 | 28.6 | 8.2 | 378% | 260% | 19% | - | 122% | 658 MB |
| ladder | 200 | 200 | 10 | 191 | 3.1 | 68.0 | 8.4 | 340% | 226% | 17% | - | 113% | 660 MB |
| confirm | 200 | 200 | 10 | 191 | 2.8 | 61.9 | 8.3 | 372% | 241% | 18% | - | 121% | 664 MB |

Bookings by kind (counts and p95 of the measured part).

| run | open requests | seat bookings | seat p95 | standing bookings | standing p95 |
|---|--:|--:|--:|--:|--:|
| ladder | 25 | 14587 | 69 | 14429 | 78 |
| ladder | 50 | 15572 | 140 | 15353 | 149 |
| ladder | 100 | 15617 | 267 | 15493 | 266 |
| ladder | 200 | 14293 | 544 | 14539 | 554 |
| confirm | 200 | 15825 | 571 | 15814 | 570 |

Rush (shares of the seat bookings and of all bookings; a wrong answer counts as failed).

| run | open requests | seat map p95 | seats refused | limit refused | resent | same order again | wrong answers |
|---|--:|--:|--:|--:|--:|--:|--:|
| ladder | 25 | 25 | 15.6% | 0.3% | 1355 | 1257 | 0 |
| ladder | 50 | 49 | 15.9% | 0.3% | 1476 | 1355 | 0 |
| ladder | 100 | 93 | 14.6% | 4.3% | 1456 | 1280 | 0 |
| ladder | 200 | 187 | 12.3% | 9.7% | 1374 | 1176 | 0 |
| confirm | 200 | 184 | 12.4% | 10% | 1462 | 1226 | 0 |

Customers: 189679 made orders in this stack, at most 4 each; 0 above an event's ticket limit.
Scans of the whole order_items table before these checks: 4.

Stock check: 244247 tickets taken from the hot zone, 244247 in orders.
Scans of the whole seat table since the database was created: 11.
Seat check: 204723 seats of the hall held, 204723 in orders, 0 not held by their order; seats used up to number 989720 of 1000000.

Requests answered by each instance since it started: 1003386.

**Highest rate without breaking: 1705 req/s**, with 200 requests open, p95 397 ms.
**Most requests open at once with p95 < 500 ms and < 1% failed: 200** (held for 60s: yes).
**Never broke; the highest level tried is in the table.**
Round 1 ended 19:59:40.

#### The three passes together

| open requests | measurements | req/s | p95 ms, all requests | p95 ms, bookings only |
|--:|--:|--:|--:|--:|
| 25 | 3 | 1529 / 1615 / 1554 | 51 / 49 / 56 | 65 / 63 / 74 |
| 50 | 3 | 1377 / 1567 / 1658 | 124 / 103 / 99 | 165 / 146 / 145 |
| 100 | 3 | 1443 / 1240 / 1668 | 230 / 220 / 195 | 313 / 323 / 266 |
| 200 | 6 | 1766, 1642; 1458, 1475; 1551, 1705 | 370, 407; 424, 423; 398, 397 | 509, 561; 711, 598; 550, 571 |

- 200, the highest level tried, meets the claim rule (all six measurements). Bookings alone were above 500 ms there.
- Failed requests show as 0% in every measured level (rounded to two decimals), with no timeout and no wrong answer. The
  raw summaries in `target/loadtest/runs/` have exactly 0 for the third pass; each pass overwrites those of the one
  before, so the first two can only be quoted as rounded.
- 2,693,403 requests answered, warm-up included. Tickets and seats matched the orders after each pass, no buyer was above
  the limit, no `ERROR` line in the application logs.
- The seeded data nearly ran out: pass 3 reached seat 989,720 of 1,000,000. Buyers who came round again met the ticket
  limit: 9.4 to 10% of bookings in each second measurement at 200 and in the first of pass 3, 4.3% at 100 in pass 3,
  0.1 to 1.3% in the others.

### Run 31: sale day, 30 minutes, after the seat map change

- **When:** 20:00 to 20:33, straight after run 30 on the same machine settings
- **Command:** `loadtest/soak.sh` (from `loadtest/campaign.sh`)
- **Code:** commit `6e2a50c`, and the uncommitted change of run 30
- **CPU clock:** mean 1,188 MHz, 71% of samples under 1.2 GHz, highest 57 °C
- At 20:14, while this run went on, the campaign log and the result files of run 30 were read once (nothing was built,
  and neither the database nor the containers were queried).

#### Report

- Commit 6e2a50c; 12th Gen Intel(R) Core(TM) i5-12450HX, 12 threads
- app 2 CPU / 2 GB, PostgreSQL 2 CPU / 1 GB, Redis 1 CPU, pool 10; k6 on the same machine
- 30 minutes; shoppers 300, peak 3000 waiting for the sale that opens at minute 6.0; 150 bidders

##### Minute by minute

CPU: 200% = both cores busy. Memory and orders are the last sample of the minute.

| minute | req/s | p95 ms | failed | app CPU | app MB | db CPU | lock waits (max) | orders paid | pending | cancelled |
|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 0 | 46 | 6374 | 1.7% | 110% | 625 | 6% | 0 | 5 | 29 | 0 |
| 1 | 115 | 68 | 0% | 101% | 646 | 10% | 0 | 64 | 61 | 0 |
| 2 | 127 | 72 | 0% | 103% | 650 | 9% | 0 | 146 | 95 | 0 |
| 3 | 127 | 72 | 0% | 97% | 650 | 8% | 0 | 247 | 120 | 0 |
| 4 | 127 | 72 | 0% | 94% | 651 | 8% | 0 | 322 | 132 | 0 |
| 5 | 139 | 67 | 0% | 86% | 651 | 12% | 0 | 413 | 164 | 0 |
| 6 | 421 | 6649 | 0% | 200% | 929 | 108% | 0 | 1449 | 1546 | 0 |
| 7 | 482 | 169 | 0% | 129% | 917 | 61% | 0 | 2870 | 1306 | 0 |
| 8 | 481 | 12 | 0% | 121% | 917 | 54% | 0 | 3780 | 1480 | 0 |
| 9 | 476 | 14 | 0% | 120% | 921 | 59% | 0 | 4799 | 1735 | 0 |
| 10 | 485 | 11 | 0% | 118% | 922 | 55% | 0 | 5653 | 1951 | 0 |
| 11 | 490 | 11 | 0% | 122% | 922 | 55% | 0 | 6629 | 2192 | 0 |
| 12 | 328 | 12 | 0% | 77% | 922 | 36% | 0 | 7499 | 2282 | 0 |
| 13 | 130 | 11 | 0% | 45% | 906 | 18% | 0 | 7659 | 2237 | 0 |
| 14 | 151 | 12 | 0% | 52% | 905 | 22% | 0 | 7758 | 2259 | 0 |
| 15 | 147 | 8 | 0% | 50% | 905 | 20% | 0 | 7838 | 2275 | 0 |
| 16 | 100 | 13 | 0% | 37% | 904 | 16% | 0 | 7925 | 2302 | 9 |
| 17 | 134 | 8 | 0% | 48% | 904 | 18% | 0 | 7998 | 2304 | 31 |
| 18 | 137 | 12 | 0% | 52% | 904 | 19% | 0 | 8098 | 2310 | 61 |
| 19 | 103 | 13 | 0% | 39% | 905 | 16% | 0 | 8197 | 2291 | 100 |
| 20 | 145 | 8 | 0% | 46% | 900 | 20% | 0 | 8272 | 2332 | 100 |
| 21 | 141 | 8 | 0% | 45% | 905 | 18% | 0 | 8363 | 2348 | 122 |
| 22 | 106 | 16 | 0% | 39% | 907 | 20% | 0 | 8493 | 1907 | 665 |
| 23 | 164 | 14 | 0% | 53% | 907 | 25% | 0 | 8710 | 1706 | 895 |
| 24 | 175 | 13 | 0% | 55% | 907 | 24% | 0 | 8865 | 1502 | 1137 |
| 25 | 106 | 16 | 0% | 34% | 907 | 19% | 0 | 9044 | 1289 | 1379 |
| 26 | 170 | 11 | 0% | 53% | 908 | 24% | 0 | 9152 | 1043 | 1632 |
| 27 | 198 | 7 | 0% | 51% | 908 | 27% | 0 | 9252 | 845 | 1859 |
| 28 | 59 | 13 | 0% | 20% | 908 | 9% | 0 | 9331 | 671 | 2052 |
| 29 | 38 | 12 | 0% | 11% | 907 | 6% | 0 | 9386 | 643 | 2078 |
| 30 | 0 | 18 | 0% | 0% | 907 | 2% | 0 | 9388 | 625 | 2097 |

##### By endpoint

| endpoint | requests | p50 ms | p95 ms | p99 ms | max ms | failed |
|---|--:|--:|--:|--:|--:|--:|
| auctions | 6529 | 5 | 9 | 2803 | 8895 | 0% |
| auction | 93654 | 4 | 7 | 1360 | 7117 | 0% |
| bid-history | 13942 | 5 | 8 | 1294 | 6820 | 0% |
| bid | 2514 | 10 | 56 | 2198 | 7065 | 0% |
| book | 17402 | 15 | 6651 | 7400 | 10001 | 0.01% |
| event-detail | 62578 | 5 | 709 | 4361 | 10008 | 0% |
| event-list | 57174 | 3 | 11 | 1726 | 6548 | 0% |
| ipn | 10993 | 12 | 2273 | 3421 | 7226 | 0% |
| leaderboard | 32711 | 4 | 6 | 1727 | 7328 | 0% |
| login | 3195 | 74 | 3673 | 10000 | 10001 | 1.38% |
| orders | 6519 | 3 | 5 | 13 | 6498 | 0% |
| order | 10450 | 4 | 1676 | 2597 | 6363 | 0% |
| pay | 10611 | 11 | 5942 | 7098 | 9316 | 0% |
| refresh | 6431 | 8 | 1794 | 5271 | 6992 | 0% |
| return | 10460 | 4 | 1888 | 2866 | 6633 | 0% |
| seat-map | 8321 | 5 | 6261 | 6637 | 10001 | 0.01% |
| tickets | 9379 | 3 | 1489 | 2379 | 6487 | 0% |

Total: 362863 requests, 198 req/s on average.

##### What happened

| | count |
|---|--:|
| bookings | 12099 |
| payments ok | 9379 |
| payments declined | 1071 |
| duplicate ipn answered 02 | 533 |
| abandoned | 1810 |
| seat conflicts | 3088 |
| sold out | 20032 |
| limit refusals | 584 |
| not on sale | 1315 |
| bids accepted | 2017 |
| bids outbid | 494 |
| bids too late | 3 |
| auction orders paid | 9 |
| auction orders ignored | 1 |
| paid but not applied | 0 |
| unexpected | 48 |

##### Data after the run

| check | found (must be 0) |
|---|--:|
| a seat with two live tickets | 0 |
| a paid order whose tickets do not match its lines | 0 |
| a ticket on an order that is not paid | 0 |
| a standing zone whose counter does not match orders and auctions | 0 |
| a sold seat without a ticket | 0 |
| a ticket on a seat that is not sold | 0 |
| a held seat without an unpaid order | 0 |
| a paid order without exactly one successful payment | 0 |
| a successful payment on an order that is not paid | 0 |
| an auction price that is not its highest bid | 0 |
| an auction whose bid count is wrong | 0 |
| a bid below the one before plus the increment | 0 |
| an auction still live 2 minutes after its end | 0 |
| an unpaid order 12 minutes past its deadline | 0 |
| a stored payment callback that was not processed | 0 |
| a customer with more tickets than the event allows | 0 |

- auction offers ACCEPTED: 9
- auction offers EXPIRED: 1
- auction offers PENDING: 1
- auctions AWAITING_PAYMENT: 1
- auctions SETTLED: 9
- bids total: 2017
- orders CANCELLED: 2150
- orders PAID: 9388
- orders PENDING_PAYMENT: 573
- payments FAILED: 1073
- payments PENDING: 150
- payments SUCCEEDED: 9388

##### Health

- app: status running, restarts 0, killed for memory false
- database: status running, restarts 0, killed for memory false
- cache: status running, restarts 0, killed for memory false
- application log: 0 ERROR and 3 WARN lines
- database log: 0 deadlocks, 0 lock waits over 1 s, 0 statements over 1 s
- garbage collection: 594 pauses, 4.1 s in total, longest 89 ms

Most frequent WARN and ERROR messages:

```
      1 WARN o.s.core.events.SpringDocAppInitializer  : SpringDoc /vN/api-docs endpoint is enabled by default. To disable it in production, set the property 'springdoc.api-docs.enabled=false'
      1 WARN o.s.core.events.SpringDocAppInitializer  : SpringDoc /swagger-ui.html endpoint is enabled by default. To disable it in production, set the property 'springdoc.swagger-ui.enabled=false'
      1 WARN c.b.c.exceptions.GlobalExceptionHandler  : Response already committed. Ignoring: org.springframework.http.converter.HttpMessageNotWritableException: Could not write JSON: ServletOutputStream failed to write: java.io
```

#### The 48 failed requests

All timed out after 10 s. 20:01:41 to 20:01:42 (first minute): 44 logins, 2 bookings, 1 seat map. 20:07:19 (the sale
opens): 1 event page. Besides the two start-up warnings of SpringDoc, the one `WARN` line (20:01:42) is a response that
could no longer be written.

The booking gate benchmark ran after this (20:34 to 20:36, CPU mean 1,969 MHz); its result is in
[benchmarks.md](benchmarks.md#booking-gate-on-the-real-flow).
