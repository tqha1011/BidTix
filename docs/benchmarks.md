# Anti-overselling benchmark

Compares five ways of making sure a seat or a standing ticket is sold only once, under concurrent load, on a
real PostgreSQL (Testcontainers). The question is not only "is it correct" (the other concurrency tests answer
that) but "what does correctness cost": throughput, tail latency, retries, false rejections.

## Run it

```bash
make test                       # fast: also runs the benchmark's own self-tests (no benchmark)
make bench                      # the full matrix, slow; needs Docker
make bench ONLY=optimistic      # only strategies whose name contains the text
make bench RUNS=3               # measured runs per cell (default 5, plus one discarded warm-up)
make bench THREADS=500          # simulated users, comma list (default 8,32,64)
make bench SCALE=5              # multiply requests and inventory (see below)
make bench VIRTUAL=true         # run the simulated users on Java 21 virtual threads instead of platform threads
make bench RATIOS=0.1,0.5,1,2,10 REQUESTS=20000   # the stock sweep instead of the four fixed scenarios (see below)
```

The table is printed and also written to `target/benchmark/results-platform.md` (or `results-virtual.md` with
`VIRTUAL=true`, so the two runs do not overwrite each other). Tests tagged `benchmark` are excluded from
`mvn test` (`benchmark.excludedGroups` in `pom.xml`); `make bench` switches the exclusion off.

`SCALE=n` multiplies the number of requests, and the inventory by the same factor, so a run with many threads
still has enough work for all of them (`seat-hot` keeps its single seat: only its requests grow). "Virtual" only
changes how the **load generator** runs: the strategies call JDBC and Lettuce directly and there is no HTTP
server in this benchmark, so `spring.threads.virtual.enabled` would change nothing here.

## What is compared

The strategies live in `src/test/java/com/bidtix/benchmark/strategies/`. Each implements `HoldStrategy`
(`holdSeats` for numbered seats, `takeQuantity` for the standing counter). A method that still throws
`UnsupportedOperationException` is listed under "Not implemented yet" instead of failing the run.

| Strategy | Idea |
|---|---|
| `naive` | read, compare in Java, write. Expected to oversell; the baseline that shows the problem. |
| `conditional-update` | one `UPDATE ... WHERE <still free>` and check the row count (what the application does, ADR-0001/0003). |
| `optimistic` | a `version` column checked in the `UPDATE` (the mechanism of `@Version`, written in plain SQL); the loser of a race retries up to 8 times. |
| `pessimistic` | `SELECT ... FOR UPDATE`, then check and write. |
| `redis-lua-gate` | a Lua script decides atomically in Redis first; PostgreSQL stays the source of truth and still decides for real. |

Only the **inventory step** is measured, not payment or order creation, so the cost of the concurrency control
is not hidden by work every strategy does equally. Every simulated customer already has a `PENDING_PAYMENT` order
(`seats.held_by_order_id` has a foreign key to it).

## Scenarios (each at 8, 32 and 64 threads)

| Scenario | Shape | What it stresses |
|---|---|---|
| `seat-hot` | 1 seat, 200 customers | all contention on one row |
| `seat-spread` | 200 seats, 400 customers wanting 2-3 seats in random order | overlap and deadlocks |
| `ga-hot` | capacity 500, 600 customers wanting 1-4 | one hot counter row; where strategies differ most |
| `ga-soldout-tail` | capacity 50, 1000 customers wanting 1-2 | after the stock is gone, every request is a rejection |

The number of requests is fixed per scenario, so changing the thread count only changes the concurrency.
Every strategy gets exactly the same requests (fixed seed).

The numbers above are the base size. `SCALE=n` multiplies the requests and the inventory by `n` (`seat-hot` keeps
its single seat), which is how longer runs are made.

### Stock sweep (`RATIOS=...`)

The four scenarios above all have **more demand than stock**. The sweep asks what changes when there is plenty:
for each ratio it runs one seated and one standing scenario with the same number of requests (`REQUESTS`, default
20,000) and a stock of `ratio x demand`, where demand is the number of seats / tickets all requests ask for
(on average 2.5 per request). `x0.1` = ten times more tickets wanted than exist; `x10` = ten times more than
anybody asks for. Scenario names: `seat-stock-x0.5`, `ga-stock-x10`, ...

Seat picks are random, so even with plenty of seats some requests collide with an earlier one and are refused
(about 11% at `x10`). That is not scarcity, and it is the same for every strategy.

## Reading the table

| Column | Meaning |
|---|---|
| held / sold out | requests answered "yours" / "no stock". Both are correct answers. |
| gave up | the strategy stopped retrying although stock may remain: a **false rejection** (optimistic locking) |
| errors | deadlocks, timeouts, anything unexpected; the "Errors" section below the table lists the kinds |
| retries | total retries over all requests |
| **oversold** | clients were promised stock that PostgreSQL does not record for them. **Must be 0 for every strategy except `naive`**; the test fails otherwise. |
| leaked | PostgreSQL records stock as taken that nobody was promised (a rollback or compensation that did not happen). Not an oversell, but stock lost. Also must be 0. |
| ops/s, p50/p95/p99 | throughput and latency per request; median over the measured runs |
| run s | how long the load lasted (requests / throughput). Under about a second, start-up effects (thread start, JIT, connection pool) are a large part of the number, so trust that cell less. |

"Oversold" is judged against the database after the run, never against what the strategies said:
seats must be held by the very order that was told it won them; for the counter, tickets promised must equal
`capacity - available_quantity`.

## Caveats

- Absolute numbers are PostgreSQL in Docker on one machine, with a connection pool of 64 (printed in the report).
  Only the relative order of the strategies means something.
- Thread counts above the pool size only queue for connections. At 500 threads and a pool of 64, the latency of
  every strategy includes the wait for a connection, and the pool (not the thread type) is the first bottleneck.
  That is closer to an application with many concurrent users and a small pool than to 500 database sessions.
- Short runs on a warm JVM; use `RUNS=` higher for steadier medians. Oversold/leaked/errors are the **worst** run,
  so one bad run cannot hide. Look at the `run s` column: a very fast strategy finishes a fixed number of requests
  in a fraction of a second, which makes its ops/s the least reliable one in the table.
- The load generator, PostgreSQL and Redis all run on the same machine, so the network cost of Redis is close to
  zero here; with a remote Redis the gate would cost more per request than these numbers show.
- `RedisGateCrashTest` wipes Redis repeatedly during a run and checks PostgreSQL still does not oversell.

## Results and conclusion

Run of 2026-11-15 on platform threads: 500 simulated users, a pool of 64 connections, PostgreSQL 17.11 in Docker,
12 cores, JVM 21. Per cell: 1 warm-up run (discarded) + 3 measured runs; ops/s and latency are the median,
oversold/leaked/errors the worst run. Two runs:

- fixed scenarios: `make bench THREADS=500 SCALE=50 RUNS=3` (10,000 to 50,000 requests per cell)
- stock sweep: `make bench THREADS=500 RATIOS=0.1,0.5,1,2,10 REQUESTS=20000 RUNS=3`

In both, every strategy except `naive` has `oversold = 0`, `leaked = 0` and `errors = 0` (no deadlocks, no lock or
connection timeouts). `RedisGateCrashTest` passed with the fixed-scenario run.

### 1. Fixed scenarios (stock is scarce)

![Throughput of each strategy per scenario at 500 users, platform threads](images/benchmark-ops-platform.svg)

Each panel has its own scale, so compare bars inside a panel, not across panels. `naive` is grey because it
oversells: its speed is not a valid reference. The chart is a static file; if the table is re-measured, redraw it.

| strategy | scenario | requests | held | sold out | gave up | errors | retries | **oversold** | leaked | ops/s | p50 ms | p95 ms | p99 ms | run s |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| naive | seat-hot | 10,000 | 10,000 | 0 | 0 | 0 | 0 | **9,999** | 0 | 674 | 658.95 | 1959.20 | 2722.44 | 14.84 |
| naive | seat-spread | 20,000 | 20,000 | 0 | 0 | 0 | 0 | **40,168** | 0 | 14,567 | 5.44 | 153.78 | 289.48 | 1.37 |
| naive | ga-hot | 30,000 | 30,000 | 0 | 0 | 0 | 0 | **73,593** | 0 | 5,791 | 10.69 | 502.10 | 998.55 | 5.18 |
| naive | ga-soldout-tail | 50,000 | 50,000 | 0 | 0 | 0 | 0 | **73,985** | 0 | 5,215 | 12.09 | 541.28 | 1079.35 | 9.59 |
| conditional-update | seat-hot | 10,000 | 1 | 9,999 | 0 | 0 | 0 | **0** | 0 | 15,786 | 4.55 | 124.85 | 219.90 | 0.63 |
| conditional-update | seat-spread | 20,000 | 3,239 | 16,761 | 0 | 0 | 0 | **0** | 0 | 19,988 | 3.58 | 112.19 | 194.07 | 1.00 |
| conditional-update | ga-hot | 30,000 | 10,041 | 19,959 | 0 | 0 | 0 | **0** | 0 | 11,151 | 2.92 | 148.98 | 1021.12 | 2.69 |
| conditional-update | ga-soldout-tail | 50,000 | 1,658 | 48,342 | 0 | 0 | 0 | **0** | 0 | 27,047 | 2.19 | 94.15 | 228.07 | 1.85 |
| optimistic | seat-hot | 10,000 | 1 | 9,999 | 0 | 0 | 33 | **0** | 0 | 24,527 | 2.85 | 93.53 | 156.05 | 0.41 |
| optimistic | seat-spread | 20,000 | 3,214 | 16,786 | 0 | 0 | 80 | **0** | 0 | 19,570 | 3.61 | 121.08 | 213.15 | 1.02 |
| optimistic | ga-hot | 30,000 | 10,058 | 9,558 | 10,384 | 0 | 116,732 | **0** | 0 | 1,466 | 306.56 | 805.73 | 900.83 | 20.46 |
| optimistic | ga-soldout-tail | 50,000 | 1,653 | 46,769 | 1,578 | 0 | 19,604 | **0** | 0 | 12,261 | 1.32 | 308.22 | 673.56 | 4.08 |
| pessimistic | seat-hot | 10,000 | 1 | 9,999 | 0 | 0 | 0 | **0** | 0 | 8,078 | 11.49 | 225.63 | 389.54 | 1.24 |
| pessimistic | seat-spread | 20,000 | 3,211 | 16,789 | 0 | 0 | 0 | **0** | 0 | 17,770 | 4.10 | 130.59 | 223.78 | 1.13 |
| pessimistic | ga-hot | 30,000 | 10,040 | 19,960 | 0 | 0 | 0 | **0** | 0 | 4,577 | 8.46 | 686.41 | 1517.94 | 6.55 |
| pessimistic | ga-soldout-tail | 50,000 | 1,671 | 48,329 | 0 | 0 | 0 | **0** | 0 | 7,943 | 7.68 | 401.97 | 1144.49 | 6.29 |
| redis-lua-gate | seat-hot | 10,000 | 1 | 9,999 | 0 | 0 | 0 | **0** | 0 | 92,546 | 3.84 | 9.09 | 10.35 | 0.11 |
| redis-lua-gate | seat-spread | 20,000 | 3,247 | 16,753 | 0 | 0 | 0 | **0** | 0 | 45,368 | 5.68 | 37.68 | 69.24 | 0.44 |
| redis-lua-gate | ga-hot | 30,000 | 10,063 | 19,937 | 0 | 0 | 0 | **0** | 0 | 13,173 | 3.50 | 126.59 | 193.55 | 2.28 |
| redis-lua-gate | ga-soldout-tail | 50,000 | 1,680 | 48,320 | 0 | 0 | 0 | **0** | 0 | 77,031 | 3.10 | 5.75 | 111.88 | 0.65 |

- **Correctness.** `naive` oversells in every cell (9,999 on the single hot seat, about 74,000 tickets on the
  counters), so the benchmark does detect the problem.
- **Seats.** `redis-lua-gate` is fastest (92,546 ops/s on `seat-hot`, 45,368 on `seat-spread`),
  but those cells ran for only 0.11 s and 0.44 s, so read them as "much faster", not as a precise factor. Among the
  database-only strategies, `optimistic` is fastest on one contended seat (24,527 vs 15,786 for
  `conditional-update` and 8,078 for `pessimistic`), and `conditional-update` and `optimistic` are level when
  contention is spread (19,988 and 19,570; `pessimistic` 17,770).
- **Standing tickets.** On `ga-hot`: `redis-lua-gate` 13,173 ~ `conditional-update` 11,151 >
  `pessimistic` 4,577 >> `optimistic` 1,466. Optimistic locking is the clear loser:
  10,384 of 30,000 requests (35%) gave up after the retry limit although stock remained, after
  116,732 retries. When stock runs out (`ga-soldout-tail`) the gate answers most requests without
  touching PostgreSQL: 77,031 ops/s against 27,047 for `conditional-update`.

### 2. Stock sweep (what changes when there is plenty)

![Throughput of each strategy as stock grows, seats and standing tickets](images/benchmark-ops-sweep.svg)

ops/s, 500 users, 20,000 requests per point. `x0.1` = scarce, `x10` = plentiful (see "Stock sweep" above).

**Standing tickets (one counter row)**

| strategy | x0.1 | x0.5 | x1 | x2 | x10 |
|---|--:|--:|--:|--:|--:|
| conditional-update | 18,545 | 7,855 | 4,633 | 4,111 | 4,492 |
| optimistic | 4,844 | 1,091 | 1,080 | 1,080 | 1,089 |
| pessimistic | 7,719 | 4,450 | 3,054 | 3,142 | 2,967 |
| redis-lua-gate | 37,617 | 7,785 | 3,948 | 4,050 | 4,190 |

**Seats**

| strategy | x0.1 | x0.5 | x1 | x2 | x10 |
|---|--:|--:|--:|--:|--:|
| conditional-update | 20,441 | 16,683 | 16,586 | 15,956 | 15,089 |
| optimistic | 19,862 | 17,680 | 16,068 | 13,495 | 10,037 |
| pessimistic | 19,284 | 16,437 | 14,920 | 11,759 | 10,545 |
| redis-lua-gate | 44,690 | 28,566 | 24,653 | 19,234 | 12,088 |

- **Plenty of stock does not make a standing-ticket counter easy.** Every accepted request must change the same
  row, so once the stock is no longer scarce the row is the bottleneck: `conditional-update` falls from
  18,545 to about 4,633 ops/s and stays flat from `x1` on, `pessimistic` to about 3,000.
  When most requests are refused (`x0.1`) a refusal is cheap and everything is faster.
- **The Redis gate stops helping.** On the counter it is 37,617 vs 18,545 at `x0.1`, but from `x1` on it is level
  with `conditional-update` (3,948 to 4,190 vs 4,111 to 4,633): the gate rejects nothing, and every
  request still has to write the same row in PostgreSQL. What it changes is the shape of the latency: at `x10`
  p99 is 232.31 ms (vs 1368.35 ms for `conditional-update` and 2031.62 ms for `pessimistic`) but the median is higher
  (113.62 ms vs 13.46 ms). I did not investigate why.
- **Optimistic locking on the counter turns plenty into false rejections.** From `x0.5` on it manages about 1,080
  ops/s, with about half of all requests (10,281 of 20,000 at `x1`) giving up after 8 retries and no request
  being refused for lack of stock (`sold out` is 0): customers are turned away although tickets exist.
- **For seats the gate's advantage disappears as stock grows.** `redis-lua-gate` is 44,690 vs 20,441 for
  `conditional-update` at `x0.1`, 24,653 vs 16,586 at `x1`, and at `x10` it is slower (12,088 vs 15,089).
  A likely reason, not measured: with little to reject, each request pays the Redis round trip and the database write.
- **`conditional-update` is the steadiest.** For seats it goes from 20,441 to 15,089 (-26%), while `optimistic`
  (19,862 to 10,037) and `pessimistic` (19,284 to 10,545) lose about half. At `x10` it is the fastest of the
  database-only strategies on both seats and the counter. `optimistic` barely retries on seats (14 retries at `x10`),
  so its slowdown there is not retries.
- **`naive` is wrong even with plenty of stock.** It oversells at every ratio: 2,469 seats at `x10`, and about 49,000
  of the roughly 50,000 tickets promised on the counter at every ratio, because the lost updates leave the counter
  almost untouched. Plenty of stock does not make the race harmless.

<details>
<summary>Full sweep table</summary>

| strategy | scenario | requests | held | sold out | gave up | errors | retries | **oversold** | leaked | ops/s | p50 ms | p95 ms | p99 ms | run s |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| naive | seat-stock-x0.1 | 20,000 | 20,000 | 0 | 0 | 0 | 0 | **45,124** | 0 | 13,334 | 5.96 | 166.44 | 286.90 | 1.50 |
| naive | seat-stock-x0.5 | 20,000 | 20,000 | 0 | 0 | 0 | 0 | **28,510** | 0 | 13,959 | 5.38 | 166.44 | 300.18 | 1.43 |
| naive | seat-stock-x1 | 20,000 | 20,000 | 0 | 0 | 0 | 0 | **18,495** | 0 | 14,078 | 5.51 | 151.69 | 263.47 | 1.42 |
| naive | seat-stock-x2 | 20,000 | 20,000 | 0 | 0 | 0 | 0 | **10,803** | 0 | 16,078 | 4.55 | 141.20 | 243.85 | 1.24 |
| naive | seat-stock-x10 | 20,000 | 20,000 | 0 | 0 | 0 | 0 | **2,469** | 0 | 15,289 | 5.54 | 141.03 | 245.70 | 1.31 |
| naive | ga-stock-x0.1 | 20,000 | 20,000 | 0 | 0 | 0 | 0 | **49,458** | 0 | 6,286 | 9.72 | 492.71 | 1156.38 | 3.18 |
| naive | ga-stock-x0.5 | 20,000 | 20,000 | 0 | 0 | 0 | 0 | **49,582** | 0 | 5,341 | 11.19 | 574.22 | 1165.22 | 3.74 |
| naive | ga-stock-x1 | 20,000 | 20,000 | 0 | 0 | 0 | 0 | **49,601** | 0 | 5,524 | 10.21 | 596.16 | 1231.08 | 3.62 |
| naive | ga-stock-x2 | 20,000 | 20,000 | 0 | 0 | 0 | 0 | **49,291** | 0 | 5,518 | 10.61 | 578.14 | 1288.39 | 3.62 |
| naive | ga-stock-x10 | 20,000 | 20,000 | 0 | 0 | 0 | 0 | **49,176** | 0 | 5,705 | 10.06 | 553.45 | 1217.79 | 3.51 |
| conditional-update | seat-stock-x0.1 | 20,000 | 1,843 | 18,157 | 0 | 0 | 0 | **0** | 0 | 20,441 | 3.58 | 120.79 | 212.66 | 0.98 |
| conditional-update | seat-stock-x0.5 | 20,000 | 6,208 | 13,792 | 0 | 0 | 0 | **0** | 0 | 16,683 | 4.53 | 142.09 | 247.66 | 1.20 |
| conditional-update | seat-stock-x1 | 20,000 | 9,334 | 10,666 | 0 | 0 | 0 | **0** | 0 | 16,586 | 4.55 | 142.65 | 244.06 | 1.21 |
| conditional-update | seat-stock-x2 | 20,000 | 12,483 | 7,517 | 0 | 0 | 0 | **0** | 0 | 15,956 | 4.66 | 140.47 | 251.17 | 1.25 |
| conditional-update | seat-stock-x10 | 20,000 | 17,830 | 2,170 | 0 | 0 | 0 | **0** | 0 | 15,089 | 5.14 | 150.96 | 268.98 | 1.33 |
| conditional-update | ga-stock-x0.1 | 20,000 | 2,027 | 17,973 | 0 | 0 | 0 | **0** | 0 | 18,545 | 2.54 | 125.29 | 461.50 | 1.08 |
| conditional-update | ga-stock-x0.5 | 20,000 | 10,025 | 9,975 | 0 | 0 | 0 | **0** | 0 | 7,855 | 5.12 | 392.14 | 983.75 | 2.55 |
| conditional-update | ga-stock-x1 | 20,000 | 19,999 | 1 | 0 | 0 | 0 | **0** | 0 | 4,633 | 12.58 | 675.30 | 1427.18 | 4.32 |
| conditional-update | ga-stock-x2 | 20,000 | 20,000 | 0 | 0 | 0 | 0 | **0** | 0 | 4,111 | 15.50 | 709.50 | 1291.44 | 4.87 |
| conditional-update | ga-stock-x10 | 20,000 | 20,000 | 0 | 0 | 0 | 0 | **0** | 0 | 4,492 | 13.46 | 681.91 | 1368.35 | 4.45 |
| optimistic | seat-stock-x0.1 | 20,000 | 1,788 | 18,212 | 0 | 0 | 99 | **0** | 0 | 19,862 | 3.42 | 110.01 | 186.70 | 1.01 |
| optimistic | seat-stock-x0.5 | 20,000 | 6,206 | 13,794 | 0 | 0 | 78 | **0** | 0 | 17,680 | 3.86 | 133.44 | 238.77 | 1.13 |
| optimistic | seat-stock-x1 | 20,000 | 9,349 | 10,651 | 0 | 0 | 53 | **0** | 0 | 16,068 | 4.48 | 137.75 | 245.85 | 1.24 |
| optimistic | seat-stock-x2 | 20,000 | 12,470 | 7,530 | 0 | 0 | 36 | **0** | 0 | 13,495 | 5.80 | 172.30 | 292.86 | 1.48 |
| optimistic | seat-stock-x10 | 20,000 | 17,824 | 2,176 | 0 | 0 | 14 | **0** | 0 | 10,037 | 7.76 | 217.21 | 365.32 | 1.99 |
| optimistic | ga-stock-x0.1 | 20,000 | 2,003 | 16,168 | 1,829 | 0 | 22,932 | **0** | 0 | 4,844 | 1.62 | 639.04 | 764.10 | 4.13 |
| optimistic | ga-stock-x0.5 | 20,000 | 9,809 | 0 | 10,191 | 0 | 112,744 | **0** | 0 | 1,091 | 545.55 | 753.37 | 830.86 | 18.33 |
| optimistic | ga-stock-x1 | 20,000 | 9,719 | 0 | 10,281 | 0 | 113,623 | **0** | 0 | 1,080 | 548.82 | 758.91 | 841.65 | 18.53 |
| optimistic | ga-stock-x2 | 20,000 | 9,859 | 0 | 10,141 | 0 | 112,988 | **0** | 0 | 1,080 | 538.36 | 782.17 | 877.86 | 18.53 |
| optimistic | ga-stock-x10 | 20,000 | 9,785 | 0 | 10,215 | 0 | 113,103 | **0** | 0 | 1,089 | 546.12 | 750.66 | 830.38 | 18.36 |
| pessimistic | seat-stock-x0.1 | 20,000 | 1,818 | 18,182 | 0 | 0 | 0 | **0** | 0 | 19,284 | 3.68 | 123.18 | 220.96 | 1.04 |
| pessimistic | seat-stock-x0.5 | 20,000 | 6,230 | 13,770 | 0 | 0 | 0 | **0** | 0 | 16,437 | 4.32 | 144.87 | 257.30 | 1.22 |
| pessimistic | seat-stock-x1 | 20,000 | 9,324 | 10,676 | 0 | 0 | 0 | **0** | 0 | 14,920 | 5.14 | 154.55 | 269.97 | 1.34 |
| pessimistic | seat-stock-x2 | 20,000 | 12,553 | 7,447 | 0 | 0 | 0 | **0** | 0 | 11,759 | 6.09 | 194.97 | 337.93 | 1.70 |
| pessimistic | seat-stock-x10 | 20,000 | 17,833 | 2,167 | 0 | 0 | 0 | **0** | 0 | 10,545 | 8.54 | 207.69 | 347.42 | 1.90 |
| pessimistic | ga-stock-x0.1 | 20,000 | 1,998 | 18,002 | 0 | 0 | 0 | **0** | 0 | 7,719 | 7.58 | 438.11 | 939.55 | 2.59 |
| pessimistic | ga-stock-x0.5 | 20,000 | 9,957 | 10,043 | 0 | 0 | 0 | **0** | 0 | 4,450 | 8.03 | 708.44 | 1542.48 | 4.49 |
| pessimistic | ga-stock-x1 | 20,000 | 19,999 | 1 | 0 | 0 | 0 | **0** | 0 | 3,054 | 21.25 | 932.34 | 1798.18 | 6.55 |
| pessimistic | ga-stock-x2 | 20,000 | 20,000 | 0 | 0 | 0 | 0 | **0** | 0 | 3,142 | 20.27 | 942.03 | 1823.96 | 6.36 |
| pessimistic | ga-stock-x10 | 20,000 | 20,000 | 0 | 0 | 0 | 0 | **0** | 0 | 2,967 | 21.60 | 1019.81 | 2031.62 | 6.74 |
| redis-lua-gate | seat-stock-x0.1 | 20,000 | 1,811 | 18,189 | 0 | 0 | 0 | **0** | 0 | 44,690 | 7.37 | 22.30 | 57.71 | 0.45 |
| redis-lua-gate | seat-stock-x0.5 | 20,000 | 6,189 | 13,811 | 0 | 0 | 0 | **0** | 0 | 28,566 | 1.80 | 72.44 | 123.87 | 0.70 |
| redis-lua-gate | seat-stock-x1 | 20,000 | 9,365 | 10,635 | 0 | 0 | 0 | **0** | 0 | 24,653 | 1.83 | 73.34 | 101.50 | 0.81 |
| redis-lua-gate | seat-stock-x2 | 20,000 | 12,539 | 7,461 | 0 | 0 | 0 | **0** | 0 | 19,234 | 25.74 | 70.54 | 101.38 | 1.04 |
| redis-lua-gate | seat-stock-x10 | 20,000 | 17,832 | 2,168 | 0 | 0 | 0 | **0** | 0 | 12,088 | 41.90 | 88.28 | 124.27 | 1.65 |
| redis-lua-gate | ga-stock-x0.1 | 20,000 | 2,013 | 17,987 | 0 | 0 | 0 | **0** | 0 | 37,617 | 3.29 | 105.70 | 133.13 | 0.53 |
| redis-lua-gate | ga-stock-x0.5 | 20,000 | 9,951 | 10,049 | 0 | 0 | 0 | **0** | 0 | 7,785 | 4.59 | 175.59 | 244.52 | 2.57 |
| redis-lua-gate | ga-stock-x1 | 20,000 | 19,999 | 1 | 0 | 0 | 0 | **0** | 0 | 3,948 | 119.65 | 184.76 | 243.60 | 5.07 |
| redis-lua-gate | ga-stock-x2 | 20,000 | 20,000 | 0 | 0 | 0 | 0 | **0** | 0 | 4,050 | 114.46 | 186.86 | 245.08 | 4.94 |
| redis-lua-gate | ga-stock-x10 | 20,000 | 20,000 | 0 | 0 | 0 | 0 | **0** | 0 | 4,190 | 113.62 | 174.25 | 232.31 | 4.77 |

</details>

### Reliability of the numbers

Cells where the load lasted under one second (`run s` < 1), excluding `naive`: conditional-update / seat-hot (0.63 s), optimistic / seat-hot (0.41 s), redis-lua-gate / seat-hot (0.11 s), redis-lua-gate / seat-spread (0.44 s), redis-lua-gate / ga-soldout-tail (0.65 s), conditional-update / seat-stock-x0.1 (0.98 s), redis-lua-gate / seat-stock-x0.1 (0.45 s), redis-lua-gate / seat-stock-x0.5 (0.70 s), redis-lua-gate / seat-stock-x1 (0.81 s), redis-lua-gate / ga-stock-x0.1 (0.53 s).
Their ops/s mix the measurement with start-up effects; the ranking in them is believable, the exact factor is not.
Everything runs on one machine in Docker, with Redis on the same host, so the network cost of the gate is close to
zero here; with a remote Redis it would cost more per request than these numbers show.

<details>
<summary>Earlier run (SCALE=5, much shorter, superseded)</summary>

The first run used 1,000 to 5,000 requests per cell, so most cells lasted between 0.02 and 2 s. Its ops/s differed
from the longer run by up to a factor of two for the same cell (`conditional-update` on `seat-hot`: 8,719 then,
15,786 now), which is why the runs were made longer. It also compared platform threads with virtual threads
for the simulated users: the order of the strategies was the same and there was no consistent throughput difference
(mixed in sign, within what 3 runs can tell apart); the bottleneck looked like the 64-connection pool and PostgreSQL,
not the thread type. The virtual-thread comparison was not repeated with the longer runs.

**Platform threads**

| strategy | scenario | held | sold out | gave up | errors | retries | **oversold** | leaked | ops/s | p50 ms | p95 ms | p99 ms |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| naive | seat-hot | 1000 | 0 | 0 | 0 | 0 | **999** | 0 | 1270 | 259.80 | 507.38 | 575.45 |
| naive | seat-spread | 2000 | 0 | 0 | 0 | 0 | **4038** | 0 | 10696 | 9.98 | 79.43 | 103.55 |
| naive | ga-hot | 3000 | 0 | 0 | 0 | 0 | **7414** | 0 | 5694 | 14.61 | 386.24 | 482.04 |
| naive | ga-soldout-tail | 5000 | 0 | 0 | 0 | 0 | **7422** | 0 | 5632 | 13.12 | 465.62 | 778.67 |
| conditional-update | seat-hot | 1 | 999 | 0 | 0 | 0 | **0** | 0 | 8719 | 6.62 | 29.50 | 49.91 |
| conditional-update | seat-spread | 322 | 1678 | 0 | 0 | 0 | **0** | 0 | 11861 | 7.31 | 61.39 | 88.18 |
| conditional-update | ga-hot | 1008 | 1992 | 0 | 0 | 0 | **0** | 0 | 7953 | 9.56 | 290.40 | 351.03 |
| conditional-update | ga-soldout-tail | 171 | 4829 | 0 | 0 | 0 | **0** | 0 | 21022 | 2.62 | 122.78 | 216.73 |
| optimistic | seat-hot | 1 | 999 | 0 | 0 | 40 | **0** | 0 | 16015 | 4.10 | 28.81 | 38.59 |
| optimistic | seat-spread | 321 | 1679 | 0 | 0 | 57 | **0** | 0 | 15951 | 5.53 | 50.64 | 68.06 |
| optimistic | ga-hot | 1017 | 1082 | 901 | 0 | 12119 | **0** | 0 | 1355 | 342.29 | 794.25 | 892.11 |
| optimistic | ga-soldout-tail | 166 | 4834 | 0 | 0 | 2095 | **0** | 0 | 10704 | 1.43 | 369.39 | 447.43 |
| pessimistic | seat-hot | 1 | 999 | 0 | 0 | 0 | **0** | 0 | 6315 | 64.70 | 127.43 | 135.51 |
| pessimistic | seat-spread | 316 | 1684 | 0 | 0 | 0 | **0** | 0 | 15180 | 6.79 | 73.89 | 91.69 |
| pessimistic | ga-hot | 1005 | 1995 | 0 | 0 | 0 | **0** | 0 | 4527 | 11.95 | 451.54 | 629.43 |
| pessimistic | ga-soldout-tail | 167 | 4833 | 0 | 0 | 0 | **0** | 0 | 7228 | 8.78 | 387.75 | 645.59 |
| redis-lua-gate | seat-hot | 1 | 999 | 0 | 0 | 0 | **0** | 0 | 42224 | 7.46 | 11.62 | 11.86 |
| redis-lua-gate | seat-spread | 320 | 1680 | 0 | 0 | 0 | **0** | 0 | 34013 | 10.87 | 25.60 | 36.51 |
| redis-lua-gate | ga-hot | 999 | 2001 | 0 | 0 | 0 | **0** | 0 | 10994 | 1.83 | 141.27 | 183.22 |
| redis-lua-gate | ga-soldout-tail | 172 | 4828 | 0 | 0 | 0 | **0** | 0 | 83879 | 4.12 | 7.95 | 38.72 |

**Virtual threads**

| strategy | scenario | held | sold out | gave up | errors | retries | **oversold** | leaked | ops/s | p50 ms | p95 ms | p99 ms |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| naive | seat-hot | 1000 | 0 | 0 | 0 | 0 | **999** | 0 | 1215 | 318.95 | 486.04 | 561.25 |
| naive | seat-spread | 2000 | 0 | 0 | 0 | 0 | **4038** | 0 | 10560 | 11.31 | 162.93 | 184.34 |
| naive | ga-hot | 3000 | 0 | 0 | 0 | 0 | **7415** | 0 | 5456 | 50.71 | 282.16 | 429.65 |
| naive | ga-soldout-tail | 5000 | 0 | 0 | 0 | 0 | **7431** | 0 | 5442 | 45.85 | 325.53 | 486.92 |
| conditional-update | seat-hot | 1 | 999 | 0 | 0 | 0 | **0** | 0 | 9121 | 23.57 | 103.17 | 108.78 |
| conditional-update | seat-spread | 319 | 1681 | 0 | 0 | 0 | **0** | 0 | 10291 | 7.27 | 184.46 | 191.33 |
| conditional-update | ga-hot | 1014 | 1986 | 0 | 0 | 0 | **0** | 0 | 8084 | 8.61 | 236.59 | 357.51 |
| conditional-update | ga-soldout-tail | 173 | 4827 | 0 | 0 | 0 | **0** | 0 | 25180 | 1.93 | 137.13 | 192.05 |
| optimistic | seat-hot | 1 | 999 | 0 | 0 | 55 | **0** | 0 | 12929 | 23.51 | 71.67 | 74.51 |
| optimistic | seat-spread | 316 | 1684 | 0 | 0 | 59 | **0** | 0 | 16187 | 5.56 | 100.99 | 112.06 |
| optimistic | ga-hot | 997 | 1213 | 790 | 0 | 11349 | **0** | 0 | 1264 | 341.63 | 883.19 | 956.47 |
| optimistic | ga-soldout-tail | 166 | 4834 | 0 | 0 | 2001 | **0** | 0 | 11053 | 1.55 | 353.84 | 444.83 |
| pessimistic | seat-hot | 1 | 999 | 0 | 0 | 0 | **0** | 0 | 6058 | 74.62 | 144.28 | 155.71 |
| pessimistic | seat-spread | 322 | 1678 | 0 | 0 | 0 | **0** | 0 | 15770 | 5.65 | 113.30 | 125.14 |
| pessimistic | ga-hot | 1020 | 1980 | 0 | 0 | 0 | **0** | 0 | 4150 | 51.34 | 475.30 | 669.43 |
| pessimistic | ga-soldout-tail | 170 | 4830 | 0 | 0 | 0 | **0** | 0 | 7152 | 9.01 | 277.06 | 458.21 |
| redis-lua-gate | seat-hot | 1 | 999 | 0 | 0 | 0 | **0** | 0 | 30587 | 15.45 | 17.43 | 17.56 |
| redis-lua-gate | seat-spread | 327 | 1673 | 0 | 0 | 0 | **0** | 0 | 42135 | 8.80 | 33.02 | 38.28 |
| redis-lua-gate | ga-hot | 1012 | 1988 | 0 | 0 | 0 | **0** | 0 | 10284 | 1.51 | 153.09 | 190.43 |
| redis-lua-gate | ga-soldout-tail | 172 | 4828 | 0 | 0 | 0 | **0** | 0 | 56713 | 4.17 | 8.95 | 72.65 |

</details>

### Choice

For the booking flow the choice is `conditional-update` with a Redis flag in front that can only refuse (measured on
the real flow in the next section). Decision and trade-offs: [ADR-0004](ADR/0004-refuse-known-sold-out-requests-with-a-redis-flag.md). What the numbers above support:

- `naive` is not acceptable, and optimistic locking should not be used for the standing-ticket counter (slow, and it
  refuses customers while tickets remain).
- `conditional-update` (what ADR-0001 / ADR-0003 describe) is the best database-only option, or within about 6% of
  it, everywhere except one contended seat, where `optimistic` is about 55% faster; and it degrades the least when
  stock is plentiful.
- The Redis gate pays off when most requests would be refused (a popular event selling out, the `ga-soldout-tail`
  shape): there it is about 3x faster than `conditional-update` here (that cell lasted only 0.65 s, so the factor is rough). When stock is plentiful it adds nothing on the
  counter and costs throughput on seats. Whether that is worth a Redis to run, and the failure mode (a counter that
  stays short if the process dies between taking stock and giving it back), is the decision for the ADR.
- If the single counter row turns out to be the limit for a real standing zone with plenty of tickets, splitting the
  counter into several rows is an idea to test; it has not been measured here.

## Booking gate on the real flow

The strategy benchmark above times one SQL statement. This one times `BookingService.bookTicket` itself (validation,
the buyer's lock and ticket count, order insert, stock update; booking takes no payment) on the whole application,
PostgreSQL 17.12 and Redis in Docker, and compares the booking gate (`BookingGateway`) ON and OFF.

```bash
make bench-gate                        # gate on, then off; writes target/benchmark/booking-gate-{on,off}.md
make bench-gate RUNS=5 THREADS=200 SCALE=2
```

**What the gate is.** A flag in Redis that can only refuse, never grant. When the database refuses a quantity (standing
zone) or some seats, the flag remembers it for `bidtix.booking.gate-ttl-seconds` (3). The next requests for that quantity
or those seats are refused before any transaction is opened. No flag, an expired flag or Redis down means the request goes
to PostgreSQL, whose conditional `UPDATE` still decides. A flag holds the quantity the database refused: that quantity and
any larger one are refused, smaller ones still go through. Seat flags are keyed by zone and seat.

Run of 2026-11-29 on commit `6e2a50c`: 500 simulated users on platform threads, **connection pool 10** (the
application's default), 12 cores, JVM 21, one buyer per request (so that requests do not queue on one buyer's lock). Per
scenario: 1 warm-up run (discarded) + 3 measured runs on a fresh zone; each row is the run with the median throughput.
The gate on and off are two separate runs of the test, one after the other.

| scenario | gate | requests | sold | refused by DB | refused by gate | refused (seat) | errors | false rejections | ops/s | p50 ms | p95 ms | p99 ms | run s |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ga-soldout-tail (capacity 50, 1-2 tickets each) | off | 5,000 | 33 | 4,967 | 0 | 0 | 0 | 0 | 2,636 | 113.26 | 606.73 | 966.98 | 1.90 |
| ga-soldout-tail | **on** | 5,000 | 33 | 756 | 4,211 | 0 | 0 | 0 | **5,775** | 53.82 | 332.44 | 450.71 | 0.87 |
| ga-plentiful (capacity 20,000) | off | 5,000 | 5,000 | 0 | 0 | 0 | 0 | 0 | 1,157 | 414.33 | 1286.16 | 1749.45 | 4.32 |
| ga-plentiful | on | 5,000 | 5,000 | 0 | 0 | 0 | 0 | 0 | 1,132 | 432.98 | 489.20 | 499.20 | 4.42 |
| seat-hot (1 seat, everybody wants it) | off | 3,000 | 1 | 0 | 0 | 2,999 | 0 | 0 | 3,872 | 78.42 | 383.87 | 558.33 | 0.77 |
| seat-hot | **on** | 3,000 | 1 | 0 | 0 | 2,999 | 0 | 0 | **9,003** | 35.74 | 150.15 | 229.84 | 0.33 |

("refused (seat)": a seat refusal is the same `SEAT_UNAVAILABLE` from the gate or the database, so it is not split.)

- **Correctness held.** Gate on or off, the test found no broken invariant (the quantity ordered equals the stock taken,
  the hot seat is held by the one order that has it) and no unexpected error. **False rejections are 0**: a refused
  request counts as false when it would have fitted in the stock left at the end (stock never returns in this benchmark,
  so that is exact).
- **When most requests are refused the gate pays.** `ga-soldout-tail` is 2.2x faster (2,636 to 5,775 ops/s) and the
  median latency drops from 113 ms to 54 ms: 4,211 of 4,967 refusals came from the gate, without an order insert or a
  rollback. `seat-hot` is 2.3x faster (3,872 to 9,003 ops/s).
- **It does not help when stock is plentiful.** `ga-plentiful` is 1,132 vs 1,157 ops/s with the gate on: nothing is
  refused, so the gate only adds one Redis read per request. The p95 differs a lot (489 vs 1,286 ms) although the gate
  refuses nothing there; that difference is not explained, so do not read it as a gain.
- **The first wave still reaches the database.** All 500 users start at the same instant, before any flag exists, so 756
  refusals in `ga-soldout-tail` were still the database's. A real sale ramps up more slowly, which would favour the gate.
- **The factors are not stable.** Another run of three measured runs per cell the same day, on commit `5dc05fe` (the
  booking code was the same), gave 1.8x selling out (2,828 to 5,212 ops/s) and 2.4x on the hot seat (3,510 to 8,599).
  Earlier trials with one measured run per cell, while the benchmark was being repaired, gave 4,562 and 4,952 against
  1,890 and 1,733 ops/s selling out (2.4x and 2.9x). In the same two trials `ga-plentiful` with the gate on reached only
  398 and 386 ops/s, with a p95 of about 5.05 s, against 1,136 and 1,022 with the gate off. Neither median of three
  showed it, but only the median run is kept. The cause was not investigated.
- **Earlier figures** (run of 2026-11-16: 969 to 2,301 ops/s and a median of 479 to 4.6 ms selling out) were measured
  when booking also issued the tickets and had no limit per buyer. Do not compare them with these.

**Caveats.**
- The pool of 10 is a main reason for the gain: a refused request that skips the transaction does not wait for a connection.
  With a much larger pool the difference would shrink; it was not measured.
- Redis runs on the same machine, so its round trip is close to free. A remote Redis would cost more per request.
- Short cells: `seat-hot` lasted 0.33 s (on) and 0.77 s (off). The direction is clear, the factor is not.
- **False rejections are 0 here only because nothing returns stock during a run.** The cost of this design is that after
  seats or tickets come back (an order cancelled), a flag can still refuse for up to the TTL (3 s). The jobs that return
  stock clear the flags after their commit, which shortens that window; the benchmark does not measure it.


## Cancelling unpaid orders: one transaction per order or per many

`OrderCancellationJob` returns the stock of orders nobody paid. This benchmark asks what the transaction size costs.
`OrderCancellationBenchmarkTest` writes the job's steps again (lock the order, cancel it, release seats, add the
quantity back) and changes only how many orders share one transaction: 1, 10, 100 or 500. It uses the real application
and PostgreSQL 17 in Docker, connection pool 40.

```bash
make bench-cancel                      # writes target/benchmark/order-cancellation.md
make bench-cancel RUNS=5 SIZES=1,25,100 BOOKERS=32 POOL=40
```

Run of 2026-11-18: 12 cores, JVM 21, per cell 1 warm-up run (discarded) + 3 measured runs on fresh data, the row is the median.

**1. The job alone**, 5,000 expired orders (seated: 2 seats each; standing: 1-2 tickets each, all from one zone counter)

| orders | per transaction | transactions | seconds | orders/s |
|---|--:|--:|--:|--:|
| seated | 1 | 5,000 | 14.61 | 342 |
| seated | 10 | 500 | 1.95 | 2,570 |
| seated | 100 | 50 | 0.57 | 8,764 |
| seated | 500 | 10 | 0.55 | 9,131 |
| standing | 1 | 5,000 | 19.41 | 258 |
| standing | 10 | 500 | 2.14 | 2,332 |
| standing | 100 | 50 | 0.64 | 7,852 |
| standing | 500 | 10 | 0.54 | 9,279 |

**2. The job next to customers**: 3,000 expired standing orders in a zone while 16 threads keep buying 1 ticket of the
same zone (`bookTicket`, mock payment). "before" is the 2 s before the job starts, "during" is the job's run.

| per transaction | job s | before: req/s | p50 ms | p99 ms | max ms | during: req/s | p50 ms | p99 ms | max ms | errors |
|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 1 | 117.51 | 135 | 90.0 | 484.1 | 598.9 | 375 | 28.3 | 274.3 | 1120.0 | 0 |
| 10 | 9.25 | 602 | 21.0 | 89.7 | 145.3 | 522 | 23.2 | 126.2 | 213.6 | 0 |
| 100 | 2.02 | 115 | 100.4 | 622.2 | 783.7 | 426 | 24.9 | 226.4 | 495.6 | 0 |
| 500 | 0.90 | 593 | 21.3 | 98.7 | 147.3 | 582 | 21.4 | 94.6 | 144.4 | 0 |

**What the numbers say**
- **Many small transactions are much slower for the job**: 20-35x slower at 1 order per transaction than at 100 (about 260-340
  orders/s against 7,900-8,800), because every transaction pays its own round trips and its own commit.
- **Next to customers the gap is larger**: 117 s for 3,000 orders (about 26 orders/s) at 1 per transaction, against 2 s at 100.
  Each refund has to queue for the zone counter row, which the 16 buyers update all the time, and with 1 order per transaction
  every order pays that wait. At that speed a flash sale that leaves 20,000 unpaid orders needs more than 10 minutes to give
  the stock back; the tickets stay unsold that long.
- **No harm to customers from the bigger transactions was measured.** At 500 per transaction the buyers' p99 was 94.6 ms during
  the job and 98.7 ms before it, with no errors. The refund is one of the last statements of the transaction, so the counter row is
  locked only until the commit. The worry that a long transaction would block buyers did not show up here.

**Caveats**
- **Experiment 2 is noisy and its latency columns should not be compared across rows.** The "before" column was measured with
  the same setup in every row and still varies from 115 to 602 req/s (the rows of size 1 and 100 had a slow baseline). Read
  only the job duration, the absence of errors and the during/before comparison inside the 500 row. A bigger RUNS would help.
- Only the standing zone was run next to customers. The seated job next to buyers of the same zone was not measured.
- One machine, PostgreSQL in Docker, mock payment, 16 buyers. Redis gate clearing is left out (same for every size).
- The orders per transaction here are the only change; the job's batch read (100 ids) is part of the 1 / 10 / 100 rows.
- A larger transaction means that one bad order rolls back all the others in it. The benchmark measures speed, not that risk.

**Decision.** `OrderCancellationJob` uses one transaction per batch of 100 orders. If a batch fails, its orders are retried one
per transaction, so a single bad order does not hold back the others (a test covers it: without the retry, one order that
cannot be cancelled made every batch containing it roll back, once a minute, for good).

## Rush: a ticket sale harsher than real life

The current load test of the whole application over HTTP (k6, `loadtest/rush.js`). The two sections after it are older
and lighter scenarios on earlier code.

```bash
make load-test PROFILE=rush            # one pass, about 20 minutes
make load-campaign                     # three passes, the sale day and the booking gate benchmark, about 100 minutes
```

**Setup.** Application 4 CPU / 2 GB, PostgreSQL 4 CPU / 1 GB, Redis 1 CPU, connection pool 10, platform threads, k6 on
the same laptop (i5-12450HX, 12 threads). Data: 200,000 customers, 200,000 old orders, a hall of 1,000,000 seats in blocks
of 1,000, one hot standing zone. Tokens are signed beforehand, so login is not measured.

**Traffic.** Every client sends its next request when the answer arrives, so the number of clients is the number of
requests open.

| share | what |
|---|---|
| 70% reads | event list (30% of reads), one event, half of the time the hot one (30%), the seat map of the block of 1,000 seats that is selling (30%), the buyer's own orders (10%) |
| 30% bookings | buyers take turns, under the real limit of 4 tickets per buyer; 1 to 4 tickets an order (45/40/10/5%); half take neighbouring seats near the front of what is selling, so buyers collide, half standing tickets of one zone; 5% are sent twice with the same `Idempotency-Key` |

A refusal the application is meant to give (seat taken, limit reached, sold out) is an answer; a wrong answer (such as a
second order for a resent request) counts as failed.

**Claim rule, set before the runs:** a number of open requests is claimed only if every measurement of it in all three
passes has under 1% failed requests and a p95 under 500 ms over all requests.

**Result** (2026-11-29, commit `6e2a50c`, three passes, each on a fresh stack warmed up for 5 to 6 runs, 60 s per level;
[raw tables](load-test-log.md), run 30). Values per pass, 1 / 2 / 3; at 200 each pass measured twice:

| requests open | req/s | p95 ms, all | p95 ms, bookings | p95 ms, reads | p95 ms, seat map |
|--:|--:|--:|--:|--:|--:|
| 25 | 1,529 / 1,615 / 1,554 | 51 / 49 / 56 | 65 / 63 / 74 | 27 / 25 / 21 | 31 / 29 / 25 |
| 50 | 1,377 / 1,567 / 1,658 | 124 / 103 / 99 | 165 / 146 / 145 | 49 / 45 / 43 | 55 / 51 / 49 |
| 100 | 1,443 / 1,240 / 1,668 | 230 / 220 / 195 | 313 / 323 / 266 | 94 / 98 / 85 | 107 / 120 / 93 |
| **200**, first | 1,766 / 1,458 / 1,551 | **370 / 424 / 398** | 509 / 711 / 550 | 152 / 196 / 163 | 173 / 239 / 187 |
| **200**, again | 1,642 / 1,475 / 1,705 | **407 / 423 / 397** | 561 / 598 / 571 | 163 / 173 / 151 | 190 / 206 / 184 |

- **200 requests open at once is the figure claimed**: p95 370 to 424 ms at 1,458 to 1,766 req/s in all six
  measurements. Bookings alone were slower, 509 to 711 ms; at 100 open they too stayed under 500 ms (266 to 323 ms).
- **200 is the highest level tried, not the limit:** nothing broke.
- **The rate stays between about 1,240 and 1,770 req/s** from 25 open requests upward.
- **Failed requests: 0.00% in every measured level** (the tables round to two decimals), no timeout and no wrong answer.
  The raw summaries of the third pass show exactly 0; those of the first two were overwritten by the next pass. No
  `ERROR` line in the application logs.
- **Nothing was sold twice.** After each pass the tickets taken from the hot zone equalled those in orders (212,742 /
  210,985 / 244,247), the seats held equalled the seats in orders (176,593 / 174,239 / 204,723, none held by another
  order), and no buyer was above the limit. 2,693,403 requests answered in the three passes, warm-up included.
- **Contention was real:** 12.3 to 15.9% of seat bookings found a seat already taken.
- **The seeded data nearly ran out.** It was sized for slower code: pass 3 reached seat 989,720 of 1,000,000, and 185,681
  to 189,679 of the 200,000 buyers made orders in a pass. Buyers who came round again met the ticket limit: it refused
  9.4 to 10% of bookings in every second measurement at 200 and in the first of pass 3, 4.3% at 100 in pass 3, and 0.1 to
  1.3% elsewhere. A refused booking takes no stock, so those measurements carried lighter bookings. The first
  measurements at 200 of passes 1 and 2 (1.2 and 1.3% refused) had a p95 of 370 and 424 ms. A next campaign needs more
  seeded seats and buyers.
- **What limits it is less clear than before.** The application used 308 to 388% of its 400%; the pool was all but full
  (8.1 to 8.7 of 10 connections busy on average), and at 200 open a request waited 60 to 74 ms for a connection.
  PostgreSQL used 209 to 260% of its 400%. Neither the CPU limit nor the pool size was changed, so which to raise first
  is not known.
- **About 2.3 ms of application CPU per request** (2.1 to 2.6 over the 15 measurements). It was not profiled.
- **The difference from the [earlier rush result](#earlier-rush-result-2026-11-29-commit-5dc05fe) is not all the
  code's:** the clock was also higher in this campaign (means of 1.48 to 1.89 GHz while the application ran, against 1.12
  to 1.35). The controlled comparison is [before and after](#seat-map-read-with-projections-before-and-after).

**Caveats:** one laptop with k6 on it (k6 used 1.0 to 1.2 cores and at most 666 MB); the cause of the varying clock was
not found (while the application ran the CPU averaged only 48 to 52 °C); a closed model slows its own sending when
answers are slow; the shares and quantities are assumed, not taken from real traffic; a booking reserves stock and does
not pay.

### Seat map read with projections: before and after

The result above includes this change; the [earlier rush result](#earlier-rush-result-2026-11-29-commit-5dc05fe) was
measured before it. Commit `734443e` changes only how `GET .../seats` reads: the seats go straight from the query into
the response (a projection) instead of being loaded as 1,000 entities first, and one query instead of two says whether
the event exists, who may see it and whether it has the zone.

**Method** (2026-11-29, [raw tables](load-test-log.md), run 29): the code before (`c72ac09`, the application code of the
earlier rush result) and after (`734443e`), each built from a checkout of its own, in the order before, after, before,
after; the rush with 100 requests open, 4 CPUs each, a fresh stack and warm-up per pass, two measurements of 60 s per
pass.
**Rule, set before the runs:** it counts as less application CPU per request only if all four measurements of the new
code are below all four of the old.

Values are first and second measurement of the pass:

| pass | req/s | p95 ms, all | p95 ms, bookings | p95 ms, seat map | app CPU ms per request |
|---|--:|--:|--:|--:|--:|
| before 1 | 796 / 730 | 386 / 415 | 499 / 540 | 210 / 231 | 4.85 / 5.08 |
| **after 1** | 1,786 / 1,605 | 178 / 209 | 236 / 299 | 88 / 97 | 2.13 / 2.32 |
| before 2 | 660 / 688 | 463 / 440 | 584 / 566 | 252 / 243 | 6.05 / 5.80 |
| **after 2** | 1,799 / 1,511 | 175 / 227 | 224 / 310 | 90 / 104 | 2.16 / 2.32 |

- **The rule is met.** On average the new code answered 2.3 times as many requests (1,675 against 719 per second) with 59%
  less application CPU per request (2.2 against 5.4 ms).
- **Bookings gained too**, although their code did not change. A connection was held 2.6 to 3.3 ms on average instead of
  6.5 to 7.9, and a request waited 27 to 33 ms for one instead of 61 to 73. PostgreSQL used 245 to 270% of its 400%
  instead of 179 to 191%.
- **Still correct:** no failed request, timeout or wrong answer in any measurement, tickets and seats matched the orders
  after every pass, no `ERROR` line in the application logs.
- **Part of the gain may be the clock.** While the application ran, the CPU averaged 1.60 and 1.68 GHz in the passes after
  and 1.33 and 1.11 GHz in those before; the cause was not found. Even if CPU time shrank fully in proportion to the
  clock, the new code would still need about 1.8 times less of it.
- **Not shown:** how much each of the two changes contributes, and, as a controlled comparison, other numbers of open
  requests and the sale day (the later campaign measured both after the change only). The load generator also worked
  harder after the change (115 to 122% of a core, against 85 to 88%).

### Earlier rush result (2026-11-29, commit `5dc05fe`)

Before the seat map change; the same scenario and claim rule, three passes ([raw tables](load-test-log.md), run 27).

| requests open | req/s | p95 ms, all | p95 ms, bookings | p95 ms, reads | p95 ms, seat map |
|--:|--:|--:|--:|--:|--:|
| 25 | 781 / 679 / 791 | 84 / 89 / 83 | 96 / 100 / 96 | 62 / 68 / 60 | 72 / 77 / 72 |
| 50 | 719 / 695 / 686 | 197 / 201 / 203 | 249 / 258 / 261 | 99 / 102 / 102 | 113 / 122 / 118 |
| **100**, first | 770 / 684 / 707 | **398 / 444 / 434** | 512 / 568 / 562 | 193 / 206 / 203 | 213 / 240 / 236 |
| **100**, again | 795 / 764 / 772 | **382 / 399 / 398** | 496 / 515 / 500 | 183 / 191 / 190 | 205 / 210 / 207 |
| 150 | 699 / 689 / 810 | 653 / 676 / 576 | 916 / 948 / 748 | 302 / 314 / 272 | 336 / 350 / 302 |
| 200 | 706 / 657 / 758 | 881 / 931 / 819 | 1,113 / 1,266 / 1,080 | 400 / 413 / 387 | 439 / 479 / 419 |

- 100 open met the claim rule (684 to 795 req/s). 0.00% failed at every level, stock and seats matched the orders,
  1,461,871 requests.
- The application used 351 to 404% of its 400%, about 5 ms of CPU per request; 8.6 to 9.0 of 10 connections were busy and
  PostgreSQL used 162 to 195% of its 400%.
- **Do not compare it with the runs before it.** Three things differ at once: the traffic is heavier (seat maps, up to 4
  tickets, contested seats, resends, old orders), booking does more work (the per-buyer limit, the key kept on the
  order), and the laptop's clock was lower (means of 1.5 to 1.7 GHz per pass, against 1.8 to 2.5 GHz in runs 23 and 24).
- **For the application's CPU, the traffic weighed most.** A run at midday the same day, with the same application code
  and the earlier, lighter traffic, used 1.6 to 3.9 ms of application CPU per request over its 18 measured levels (1.6 to
  2.1 ms at those that reached 1,256 to 1,719 req/s); the 18 levels of the rush used 4.6 to 5.7 ms, and run 24 used 1.6
  to 2.0 ms. That midday run is not a result: a mistake of the load test kept the database busy (run 25), so it serves
  only for this comparison. It does not show the database's share or what the lower clock cost.

## Load test through the API

How many requests per second, and how many users at once, the whole application carries: real HTTP requests from k6
against the application in Docker, with PostgreSQL and Redis. The raw record of every run, with the machine, times and
conditions, is in [load-test-log.md](load-test-log.md). **The results below are from 2026-11-25 on commit `6dd5be7`,
before the per-user ticket limit and later changes, and were not run again.**

```bash
make load-test                         # everything, about 45 minutes; needs Docker, k6, openssl, jq, curl
make load-test PROFILE=smoke           # a few minutes: does the setup work
make load-test PROFILE=book            # one of read | book | mixed | users
POOL=30 make load-test PROFILE=book    # another connection pool size; also APP_CPUS, DB_CPUS, RATES, USER_LEVELS
```

Results are written to `target/loadtest/results-<time>.md`; the raw k6 output and CPU samples of each run are in
`target/loadtest/runs/` (overwritten by the next run).

**Setup** (`loadtest/`): its own compose project with a fresh database per profile; application 2 CPU / 2 GB, PostgreSQL
2 CPU / 1 GB, Redis 1 CPU; connection pool 10 and Tomcat's defaults. Data: 5,000 customers, 50 published events, and one
standing zone that never sells out. Access tokens are signed beforehand with a throwaway key, so **login is not
measured** (it would measure BCrypt). The rate limiter stays on with a limit nobody reaches, so each request still pays
for its Redis call. The refund job is off, and no payment route is called.

**Traffic**

| profile | requests |
|---|---|
| read | half `GET /events` (cached in Redis), half `GET /events/{id}` (not cached) |
| book | `POST /orders`, one standing ticket, every request in the same zone, each with a new `Idempotency-Key` |
| mixed | 90% read, 10% book |

**Pass mark:** p95 under 500 ms, under 1% failed requests, and under 1% of requests k6 could not send on time. A step
holds a fixed rate for 60 s; the best passing rate is then held for 180 s. In the users test every user waits 1-3 s
between two requests; users arrive over 30 s and only the 180 s after that are measured.

### Results

Run of 2026-11-25 on commit `6dd5be7`: 12th Gen Intel i5-12450HX (12 threads), k6 2.0.0 on the same machine, no other
containers running, one run per cell.

| profile | held for 180 s | p50 ms | p95 ms | p99 ms | failed | first failing step |
|---|--:|--:|--:|--:|--:|--:|
| read | **600 req/s** | 3 | 6 | 15 | 0% | 800 req/s |
| mixed (90/10) | **600 req/s** | 3 | 11 | 21 | 0% | 800 req/s |
| book | **200 req/s**, once warm (see below) | 11 | 27 | 153 | 0% | 400 req/s (300 also failed) |

| users at once | req/s | p50 ms | p95 ms | p99 ms | failed | pass |
|--:|--:|--:|--:|--:|--:|---|
| **1,000** | 489 | 4 | 239 | 784 | 0% | yes |
| 2,000 | 539 | 1,697 | 3,192 | 4,311 | 0% | no |

What the failing steps looked like (CPU is the average over the run; 200% = both cores busy):

| step | req/s reached | p95 ms | requests not sent on time | app CPU | database CPU |
|---|--:|--:|--:|--:|--:|
| read, 800 req/s | 781 | 2,123 | 2.4% | 186% | 100% |
| mixed, 800 req/s | 650 | 5,642 | 18.7% | 191% | 109% |
| book, 400 req/s | 385 | 3,367 | 3.8% | 192% | 182% |
| book, 300 req/s | 283 | 5,623 | 5.8% | 114% | 93% |
| users, 2,000 | 539 | 3,192 | - | 195% | 103% |

- **600 req/s is the highest rate tried that passed, not the limit.** The application used only about 110% of its 200%
  there. At 800 req/s it used both cores while the database used about one of its two, but the later runs showed that
  results depend on warm-up (below), so the limit for reads and mixed traffic was not established here. For a 70/30 mix
  it was measured later, in [Requests open at once](#requests-open-at-once).
- **Booking costs far more than reading.** At 400 req/s both the application and the database are busy. The real limit
  for booking is **not established**, because it depends on how warm the JVM is (below). The 300 req/s step of this run
  failed with a median of 12 ms and a p95 of 5.6 s.
- **Booking capacity depends on warm-up.** A second run that went from the 60 s warm-up at 100 req/s straight to 200 req/s
  failed there (p95 6.7 s, application at 204% CPU), with no error, slow statement, lock wait or long garbage collection
  in the logs. Repeating the same step on one stack showed why:

  | on one fresh stack, in this order | p95 | passed | application CPU |
  |---|--:|---|---|
  | warm-up, 100 req/s | 8.6 s | no | about 200% |
  | 200 req/s, 1st time | 2.8 s | no | 220% falling to 81% |
  | 200 req/s, 2nd to 5th time | 14-199 ms | yes | about 80% |
  | 300 req/s | 2.2 s (median 11 ms) | no | about 110%, with a burst to 200% midway |

  The likely reason is the JIT compiler, which competes with the requests for the same two cores; this was not verified
  with compiler logs. A just-started instance carries less than half of the bookings it carries a few minutes later, so
  warm it up before sending it a sale.
- **About 1,000 users at this pace, not 2,000.** 1,000 users make about 500 req/s. Their p95 (239 ms) is far above that
  of the mixed profile at 600 req/s (11 ms), probably because each level starts on a fresh JVM warmed with only 100
  req/s: the application used both cores for roughly the first half minute of the measurement and about 1.25 afterwards.
- **Overload slowed requests down but broke nothing.** No step had a failed request, and after the book profile, the mixed
  profile and each users level, the tickets taken from the zone matched the tickets in live orders exactly.
- A just-started JVM is much slower: without a warm-up, the first 10 s at 20 req/s had a p95 above 1 s, and the same
  stack answered with a p95 of about 15 ms right after.

**Caveats**
- One laptop, one application instance, k6 next to it (it used at most about 1.5 cores of the 7 left over). Real
  networks, TLS and a separate database host would change the numbers.
- One run per cell; no medians. A step of 60 s is short for tail latency.
- The data is small (50 events), and booking uses one zone, which is the worst case for the counter row.
- Nothing was tuned. Pool size, JVM flags and CPU limits were not varied.

## Requests open at once

How many requests per second at most, and how many requests the application can have open at the same moment.

```bash
make load-test PROFILE=concurrency     # about 55 minutes; LEVELS, ROUNDS, LEVEL_SECONDS, BOOK_SHARE change the run
SEATED_SHARE=0.5 make load-test PROFILE=concurrency   # half of the bookings take a numbered seat
```

`SEATED_SHARE` seeds a hall of 600,000 seats in zones of 1,000 (`HOT_SEATS`) and gives every seat booking its own seat;
`POOL`, `VIRTUAL_THREADS` and `JAVA_EXTRA` change the application. Bookings now come from customers taking turns (the
runs below had one customer per client).

**Measured on earlier code and not run again.** The later runs on 4 CPUs (seats, pool size, virtual threads; commits
`bff74cf` to `38315dc`, 2026-11-26 and 27) are in the [load test log](load-test-log.md), runs 17 to 24; the results below
are the earlier ones on 2 CPUs.

70% reads and 30% bookings (one standing ticket, all in one zone). Every client sends its next request as soon as the
answer arrives, so the number of clients is the number of requests open. Each stack is first warmed up at 50 open
requests until the rate settles (at most six minutes); each level is then measured for 60 s. Same stack and limits as
above: application 2 CPU, PostgreSQL 2 CPU, pool 10, Tomcat defaults. **Good** = p95 under 500 ms and under 1% failed;
**broken** = 1% or more failed (a request times out after 10 s).

Two rounds on 2026-11-26, each on a new stack ([raw results](load-test-log.md), runs 11 and 12):

| requests open | req/s, round 1 / 2 | p95 ms, round 1 / 2 | failed | mark |
|--:|--:|--:|--:|---|
| 10 | 588 / 506 | 63 / 65 | 0% | good |
| 25 | 533 / 525 | 116 / 115 | 0% | good |
| 50 | 519 / 531 | 295 / 295 | 0% | good |
| **75** (held 180 s) | 514 / 486 | **479 / 495** | 0% | good |
| 100 | 505 / 506 | 637 / 621 | 0% | slow |
| 200 | 508 / 502 | 1,309 / 1,313 | 0% | slow |
| 400 | 526 / 527 | 1,665 / 1,701 | 0% | slow |
| 800 | 520 / 534 | 2,493 / 2,477 | 0% | slow |
| 1,600 | 549 / 507 | 3,904 / 4,202 | 0% | slow |
| 3,200 | 547 / 497 | 6,986 / 7,779 | 0% | slow |
| 6,400 | - | 10,000 (timeout) | 99.7 / 99.8% | **broken** |

- **At most about 500-590 requests per second**, usually 500-550. Beyond 25 open requests the rate no longer rises; more
  open requests only wait longer.
- **About 75 requests open at once with p95 under 500 ms.** There is no margin at that level (479 and 495 ms).
- **No failed request up to 3,200 open**, but each then waits 6 s on average.
- **Broken at 6,400**, where almost every request times out. This follows from Little's law (requests open = rate x time
  each stays open): 6,400 / 530 per second is about 12 s, past the 10 s timeout. The edge would be near 5,000-5,500 open
  requests; no level was measured between 3,200 and 6,400.
- **Where the open requests are** (200 or more open): at most 200 have a Tomcat thread, the rest queue for one. Of those
  200 only 10 hold a database connection; 185-190 wait for one, about 230 ms.
- **What limits it:** the application used both its cores at every level, and the pool was all but full (about 9 of 10
  connections busy on average, each held about 11 ms). PostgreSQL used 130-160% of its 200%. Neither the CPU limit nor the
  pool size was changed, so which of the two to raise first is not known.
- Stock stayed right: the tickets taken from the zone equalled the tickets in live orders after both rounds.

**Caveats:** one laptop with k6 on it (k6 used about one of the seven threads left over); one hot zone, the worst case
for booking; the 70/30 mix is an assumption; a closed model slows its own sending down when answers are slow, so it does
not show what happens when requests keep arriving at a fixed rate beyond the limit.

## Sale day: 30 minutes of people buying and bidding

The load tests above send requests as fast as answers come back. This one lets simulated people behave like customers
for half an hour (`loadtest/realistic.js`), on 2 CPUs for the application and 2 for PostgreSQL, and then checks the data.

```bash
make sale-day                                   # 30 minutes; MINUTES, BASE, PEAK, BIDDERS change the load
MINUTES=3 BASE=20 PEAK=40 BIDDERS=15 make sale-day    # a short rehearsal
```

- **Shoppers:** 300 everyday visitors. Between minute 1.5 and 5.7 a crowd grows to 3,000, logs in and waits on the page
  of the hot concert (4,000 tickets); its sale opens at minute 6 and they go for it within 10 s. From minute 13 it is 300
  again. Each logs in with a password (later renews the token with the refresh cookie) and browses; many visitors who did
  not come for the opening leave. The others pick seats or standing tickets, 1 or 2, under the event's real limit, and
  book; most pay, 15% walk away, 10% of payments are declined and some of those are retried. Seconds of thinking between
  steps.
- **Bidders:** 150 on 10 auctions that end one after another. They poll the auction and its leaderboard, bid up to a
  budget (more eagerly in the last minute) and pay what they win, except 30% who let the right pass to the next bidder.
- **VNPAY** is played by the script: it signs each callback with a secret that exists only in this stack and calls the
  IPN, 5% of them twice. Nothing calls VNPAY. The limits per IP address (login, IPN, return) are raised, because every
  simulated person comes from one address.
- The application has just started: there is no warm-up.

### Result (2026-11-29, commit `6e2a50c`, one run)

362,863 requests ([raw report](load-test-log.md), run 31). CPU: 200% = both cores of the application busy.

| phase | minutes | req/s | p95 ms | failed | app CPU |
|---|--:|--:|--:|--:|--:|
| just started, visitors arriving, bidders join at second 30 | 0 | 46 | 6,374 | 1.7% | 110% |
| the crowd arrives and waits | 1-5 | 115-139 | 67-72 | 0% | 86-103% |
| **the sale opens** | 6 | 421 | **6,649** | 0.00% | **200%** |
| the queue drains | 7 | 482 | 169 | 0% | 129% |
| the rush | 8-11 | 476-490 | 11-14 | 0% | 118-122% |
| calming down and the long tail | 12-29 | 38-328 | 7-16 | 0% | 11-77% |

- **The opening minute is the weak point.** The application used both its cores and the 95th request in a hundred took
  6.6 s. Over the whole run booking had a median of 15 ms and a p95 of 6.7 s, payment starts 11 ms and 5.9 s, the seat
  map 5 ms and 6.3 s.
- **48 requests failed (0.013%), all timeouts after 10 s:** 47 in the first minute (44 logins, 2 bookings, 1 seat map)
  and 1 event page in the opening minute.
- **All 16 data checks found nothing**, among them: no seat with two tickets, every standing counter equal to its orders
  and auctions, every paid order with its tickets and exactly one successful payment, no buyer above the ticket limit, no
  bid below the previous one plus the increment, no stored callback left unprocessed.
- No restart, no `ERROR` in the application log, no deadlock, no lock wait or statement over 1 s in the database log.
  One warning besides those of start-up: a response that could no longer be written, in a second when requests timed out.
  Application memory peaked at 1,085 MB of its 2 GB in the opening minute and ended at 907 MB. 594 garbage collections
  took 4.1 s in total, the longest 89 ms.
- **What happened:** 12,099 bookings, 9,379 successful payments by shoppers, 1,071 declined payments, 533 repeated
  callbacks answered "already confirmed", 3,088 attempts at a seat somebody else got first, 20,032 "sold out" answers,
  584 refusals by the ticket limit, 1,315 tries before the sale was open, 2,150 orders cancelled. 2,017 bids accepted,
  494 outbid, 3 too late. Of 10 auctions, 9 were settled and 1 still awaited payment at the end.
- **Against the run before the seat map change** (below, the same day, similar clock: means of 1,188 and 1,172 MHz), the
  p95 of the opening minute went from 8.8 to 6.6 s and that of the next minute from 1.7 s to 169 ms; timeouts went from
  57 to 48. One run each, so this is not a measured effect of the change.
- **A limit to watch in production:** the IPN route allows 20 callbacks per second per address (burst 100), raised here.
  VNPAY calls from few addresses. In minute 7 this run paid about 1,400 orders, so at least 23 callbacks per second.
- **A faster crowd breaks it.** A 5-minute rehearsal on commit `5dc05fe` squeezed the same 3,000 visitors into about 40
  seconds: almost every request timed out from the first minute (20,529 login attempts, 98.65% failed) and the
  application had not recovered when the run ended. The likely cause, password hashing on 2 cores plus clients that try
  again, was not verified ([load test log](load-test-log.md), run 26). It was not repeated after the change.

**Caveats:** one run on one laptop with k6 next to the application, with a low CPU clock (mean 1.2 GHz); the behaviour
(think times, shares who buy, walk away or pay) is assumed, not taken from real traffic; once the hot concert sold out,
most later traffic was browsing, other events and auctions.

### Earlier results

**2026-11-29, commit `5dc05fe`, before the seat map change** (run 28): 351,607 requests, p95 8.8 s in the opening minute,
1.7 s in the next and 5.9 s in the first; 57 timeouts (23 in the first minute, 34 in the opening one), 16 of 16 data
checks clean.

**2026-11-25, commit `6dd5be7`, a gentler scenario** (1,000 shoppers instead of 3,000, rising within a minute, no limit
per buyer): 259,006 requests, p95 380 ms in the opening minute, 41 timeouts, all in the first minute, 15 of 15 data
checks clean. Its raw report is run 9 in the [load test log](load-test-log.md). Not comparable with the results above.
