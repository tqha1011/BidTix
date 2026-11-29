// One k6 run of the rush: what a ticket sale asks of the application, on purpose harder than real life. Started by
// loadtest/run.sh rush, on data from seed.sql and seed-rush.sql. A closed model: CONCURRENCY clients send the next
// request as soon as the answer arrives, arriving over RAMP seconds; only the DURATION seconds after that are measured.
//
// BOOK_SHARE of the turns book, the others read: the event list (30%), one event, half of the time the hot one (30%),
// the seat map of the block of 1,000 seats that is selling (30%), the caller's own orders (10%).
//
// A booking comes from the next customer in turn, who keeps to the event's real limit of tickets, and asks for 1 to 4
// tickets. SEATED_SHARE of the bookings take neighbouring seats near the front of what is selling, so buyers collide; the
// rest take standing tickets of one zone. RESEND_SHARE are sent a second time with the same Idempotency-Key.
// A refusal the application is meant to give (the seat is gone, the limit is reached) is an answer, not a failure.
//
//   BASE_URL, TOKENS (file made by tokens.sh), SUMMARY, CONCURRENCY, DURATION, RAMP, BOOK_SHARE, SEATED_SHARE,
//   SEAT_BASE (first seat no earlier run on this database has touched), HOT_SEATS (size of the hall),
//   BUYER_BASE (orders made so far, so that this run starts with other customers), SEAT_STEP and SEAT_WINDOW
import http from 'k6/http';
import exec from 'k6/execution';
import { SharedArray } from 'k6/data';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL;
const CONCURRENCY = Number(__ENV.CONCURRENCY || 10);
const DURATION = Number(__ENV.DURATION || 60);
const RAMP = Number(__ENV.RAMP || 10);
const BOOK_SHARE = Number(__ENV.BOOK_SHARE || 0.3);
const SEATED_SHARE = Number(__ENV.SEATED_SHARE || 0.5);
const RESEND_SHARE = Number(__ENV.RESEND_SHARE || 0.05);
const SEAT_BASE = Number(__ENV.SEAT_BASE || 0);
const HOT_SEATS = Number(__ENV.HOT_SEATS || 600000);
const BUYER_BASE = Number(__ENV.BUYER_BASE || 0);
// how far the sale moves along the hall per turn, and how many seats behind that point people choose from
const SEAT_STEP = Number(__ENV.SEAT_STEP || 1);
const SEAT_WINDOW = Number(__ENV.SEAT_WINDOW || 200);

// the pass mark
const MAX_P95_MS = 500;
const MAX_FAILED = 0.01;

const EVENTS = 50;
const HOT_ZONE = '00000000-0000-4000-a000-000000000001';
const eventId = (n) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
const HALL_EVENT = 51;
const hallBlock = (seat) => `00000000-0000-4000-a001-${String(Math.floor(seat / 1000)).padStart(12, '0')}`;
const seatId = (n) => `00000000-0000-4000-b000-${String(n).padStart(12, '0')}`;
// the refusals a healthy application answers a booking with
const REFUSALS = ['SEAT_UNAVAILABLE', 'TICKET_LIMIT_EXCEEDED', 'ZONE_SOLD_OUT'];

const tokens = new SharedArray('tokens', () => JSON.parse(open(__ENV.TOKENS)));

const timeouts = new Counter('timeouts');
const wrong = new Counter('wrong_answers');
const seatRefused = new Counter('seat_refused');
const limitRefused = new Counter('limit_refused');
const resends = new Counter('resends');
const replays = new Counter('replays');

const MEASURED = ['timeouts', 'wrong_answers', 'seat_refused', 'limit_refused', 'resends', 'replays'];
const thresholds = {
    'http_req_duration{phase:measure}': [`p(95)<${MAX_P95_MS}`],
    'http_req_failed{phase:measure}': [`rate<${MAX_FAILED}`],
    'http_reqs{phase:measure}': ['count>0'],
    // always pass: they only make k6 report these on their own
    'http_req_duration{kind:read,phase:measure}': ['max>=0'],
    'http_req_duration{kind:book,phase:measure}': ['max>=0'],
    'http_req_duration{name:seat-map,phase:measure}': ['max>=0'],
    'http_req_duration{stock:seat,phase:measure}': ['max>=0'],
    'http_req_duration{stock:standing,phase:measure}': ['max>=0'],
    'http_reqs{stock:seat,phase:measure}': ['count>=0'],
    'http_reqs{stock:standing,phase:measure}': ['count>=0'],
};
for (const name of MEASURED) thresholds[`${name}{phase:measure}`] = ['count>=0'];

export const options = {
    scenarios: {
        load: {
            executor: 'ramping-vus',
            startVUs: 0,
            stages: [{ duration: `${RAMP}s`, target: CONCURRENCY }, { duration: `${DURATION}s`, target: CONCURRENCY }],
            gracefulRampDown: '0s',
            // longer than the request timeout, so every request that was sent is also counted
            gracefulStop: '15s',
        },
    },
    discardResponseBodies: true,
    summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
    thresholds,
};

const phase = () => (exec.instance.currentTestRunDuration < RAMP * 1000 ? 'ramp' : 'measure');

function params(token, name, extra = {}) {
    return Object.assign({
        headers: { Authorization: `Bearer ${token}` },
        tags: { name, kind: name === 'book' ? 'book' : 'read', phase: phase() },
        timeout: '10s',
    }, extra);
}

/** Counts the answers that never came within the timeout, apart from the other failures. */
function note(response, sent) {
    if (response.error_code === 1050) timeouts.add(1, { phase: sent.tags.phase });
}

function get(token, name, path) {
    const sent = params(token, name);
    note(http.get(`${BASE_URL}${path}`, sent), sent);
}

/** The point of the hall the sale has reached: it moves on with every turn, whoever takes it. */
const selling = () => (SEAT_BASE + Math.floor(exec.scenario.iterationInTest * SEAT_STEP)) % (HOT_SEATS - SEAT_WINDOW - 4);

function read() {
    const token = tokens[Math.floor(Math.random() * tokens.length)];
    const r = Math.random();
    if (r < 0.3) {
        get(token, 'event-list', '/api/v1/events?page=0&size=20');
    } else if (r < 0.6) {
        const n = Math.random() < 0.5 ? 1 : 1 + Math.floor(Math.random() * EVENTS);
        get(token, 'event-detail', `/api/v1/events/${eventId(n)}`);
    } else if (r < 0.9) {
        get(token, 'seat-map', `/api/v1/events/${eventId(HALL_EVENT)}/zones/${hallBlock(selling())}/seats`);
    } else {
        get(token, 'orders', '/api/v1/orders?page=0&size=20');
    }
}

// every virtual user has its own copy of this
let bookingsMade = 0;

/** Clients take the customers in turn: client v of n takes customers v, v + n, v + 2n, ... after BUYER_BASE. */
function nextBuyer() {
    return tokens[(BUYER_BASE + bookingsMade++ * CONCURRENCY + exec.vu.idInTest - 1) % tokens.length];
}

function howMany() {
    const r = Math.random();
    return r < 0.45 ? 1 : r < 0.85 ? 2 : r < 0.95 ? 3 : 4;
}

/** Neighbouring seats near the selling point, the front ones wanted most, all in one block. */
function seatedOrder(quantity) {
    let first = selling() + Math.floor(Math.random() * Math.random() * SEAT_WINDOW);
    const beyond = (first % 1000) + quantity - 1000;
    if (beyond > 0) first -= beyond;
    return {
        eventPublicId: eventId(HALL_EVENT), zonePublicId: hallBlock(first),
        seatPublicIds: Array.from({ length: quantity }, (_, i) => seatId(first + i)),
    };
}

/** One request for an order. Returns the answer's status and, as far as it has them, its order code or error code. */
function send(token, stock, body, key) {
    const sent = params(token, 'book', {
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
        responseType: 'text',
        responseCallback: http.expectedStatuses(201, 409),
    });
    sent.tags.stock = stock;
    const response = http.post(`${BASE_URL}/api/v1/orders`, body, sent);
    note(response, sent);
    let json = {};
    try {
        json = JSON.parse(response.body) || {};
    } catch (e) {
        // no body: a timeout or a broken connection, already counted as failed
    }
    const tags = { phase: sent.tags.phase };
    if (response.status === 409) {
        if (!REFUSALS.includes(json.code)) wrong.add(1, tags);
        else if (json.code === 'SEAT_UNAVAILABLE') seatRefused.add(1, tags);
        else if (json.code === 'TICKET_LIMIT_EXCEEDED') limitRefused.add(1, tags);
    }
    return { status: response.status, order: json.orderCode, tags };
}

function book() {
    const token = nextBuyer();
    const seated = Math.random() < SEATED_SHARE;
    const quantity = howMany();
    const body = JSON.stringify(seated
        ? seatedOrder(quantity)
        : { eventPublicId: eventId(1), zonePublicId: HOT_ZONE, quantity });
    const stock = seated ? 'seat' : 'standing';
    const key = crypto.randomUUID();
    const first = send(token, stock, body, key);
    if (Math.random() >= RESEND_SHARE || (first.status !== 201 && first.status !== 409)) return;
    const again = send(token, stock, body, key);
    resends.add(1, again.tags);
    if (first.status !== 201) return;      // a refused request runs again, and may be refused for another reason
    // the same request has to get the same order back, never a second one
    if (again.status === 201 && again.order === first.order) replays.add(1, again.tags);
    else if (again.status === 201 || again.status === 409) wrong.add(1, again.tags);
}

export default function () {
    if (Math.random() < BOOK_SHARE) {
        book();
    } else {
        read();
    }
}

export function handleSummary(data) {
    const value = (metric, key) => (data.metrics[metric] ? data.metrics[metric].values[key] : 0) || 0;
    const counted = (name) => value(`${name}{phase:measure}`, 'count');
    const requests = value('http_reqs{phase:measure}', 'count');
    const wrongAnswers = counted('wrong_answers');
    const result = {
        profile: 'rush',
        mode: 'concurrency',
        target: CONCURRENCY,
        seconds: DURATION,
        requests,
        rps: requests / DURATION,
        avg: value('http_req_duration{phase:measure}', 'avg'),
        p50: value('http_req_duration{phase:measure}', 'med'),
        p95: value('http_req_duration{phase:measure}', 'p(95)'),
        p99: value('http_req_duration{phase:measure}', 'p(99)'),
        readP95: value('http_req_duration{kind:read,phase:measure}', 'p(95)'),
        bookP95: value('http_req_duration{kind:book,phase:measure}', 'p(95)'),
        seatMapP95: value('http_req_duration{name:seat-map,phase:measure}', 'p(95)'),
        seatBookings: value('http_reqs{stock:seat,phase:measure}', 'count'),
        seatP95: value('http_req_duration{stock:seat,phase:measure}', 'p(95)'),
        standingBookings: value('http_reqs{stock:standing,phase:measure}', 'count'),
        standingP95: value('http_req_duration{stock:standing,phase:measure}', 'p(95)'),
        seatRefused: counted('seat_refused'),
        limitRefused: counted('limit_refused'),
        resends: counted('resends'),
        replays: counted('replays'),
        wrongAnswers,
        timeouts: counted('timeouts'),
        // the share of requests that got a status nothing healthy answers with, or an answer that was wrong
        failed: requests ? value('http_req_failed{phase:measure}', 'rate') + wrongAnswers / requests : 0,
    };
    result.pass = requests > 0 && result.p95 < MAX_P95_MS && result.failed < MAX_FAILED;
    // Little's law: requests open at once = rate x average time each one stays open; has to be close to CONCURRENCY
    result.open = result.rps * result.avg / 1000;
    result.broken = requests === 0 || result.failed >= MAX_FAILED;
    return {
        [__ENV.SUMMARY]: JSON.stringify(result),
        stdout: `${JSON.stringify(result)}\n`,
    };
}
