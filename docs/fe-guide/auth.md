# Auth module

Four routes under `/api/v1/auth` (**send no `Authorization` header to them**) and `GET /api/v1/me`, which needs the
token.

## How a session works

- `login` returns a short-lived **access token** (JWT, 5 minutes) in the body and a **refresh token** in a cookie.
- The cookie is `refresh_token; Path=/api/v1/auth; Max-Age=604800; HttpOnly; Secure; SameSite=Strict`. JavaScript cannot
  read it; the browser sends it by itself to these routes. (`Secure` is off under `make run-local` and `run-seed`.)
- `refresh` exchanges the cookie for a new access token **and a new cookie**. The old cookie is dead from that moment.
- Using a dead cookie again revokes **all** sessions of the user.

### What the client must do

1. Keep the access token in memory, not in `localStorage`.
2. On start, call `refresh` once to restore the session. `401 INVALID_REFRESH_TOKEN` means "not logged in".
3. Before a request, or on `401 UNAUTHORIZED`, refresh and repeat the request **once**.
4. **Never run two refreshes at the same time**: share one pending promise inside a tab, and guard across tabs, for
   example with `navigator.locks.request('bidtix-refresh', ...)`. Let the other tabs reuse the new token (for example
   through `BroadcastChannel`) or wait for the lock and then refresh with the new cookie.
5. If `refresh` answers `401`, drop the token and go to the login screen.

### Reading the access token

The payload (base64url) tells who is logged in. Use it for what to show; the server checks every request anyway.

```json
{ "iss": "bidtix", "sub": "005c056b-095f-488d-bd95-75005cba0d89", "aud": "bidtix-api",
  "iat": 1795965176, "exp": 1795965476, "roles": ["CUSTOMER"] }
```

`sub` is the user's public id; `roles` holds exactly one of `CUSTOMER`, `ORGANIZER`, `ADMIN`. The token holds no name or
email: ask [`GET /me`](#get-apiv1me).

---

## POST /api/v1/auth/register

Creates a **customer**. It does not log in: call `login` next.

Limit: 3 a minute per IP address.

| Field | Type | Rules |
|---|---|---|
| `email` | string | required, a valid address, at most 255 characters; stored trimmed and in lower case |
| `password` | string | required, 8 to 72 characters, and at most 72 bytes in UTF-8 |
| `fullName` | string | required, not blank, at most 100 characters; other users see it in auction histories |

```json
{ "email": "alice@example.com", "password": "Password123!", "fullName": "Alice Nguyen" }
```

**201**

```json
{ "id": "005c056b-095f-488d-bd95-75005cba0d89", "email": "alice@example.com", "fullName": "Alice Nguyen", "role": "CUSTOMER" }
```

| Status | `code` | When |
|---|---|---|
| 400 | `INVALID_REQUEST` | a rule above is broken; see `errors[]` |
| 409 | `EMAIL_ALREADY_EXISTS` | the address is registered |
| 429 | `TOO_MANY_REQUESTS` | over the limit; wait `Retry-After` seconds |
| 503 | `RATE_LIMITER_UNAVAILABLE` | the server cannot check the limit; try later |

## POST /api/v1/auth/login

Limit: 5 a minute per IP address.

| Field | Type | Rules |
|---|---|---|
| `email` | string | required, at most 255 characters |
| `password` | string | required, at most 72 characters |

**200**, with `Set-Cookie: refresh_token=...`

```json
{ "accessToken": "eyJhbGciOiJSUzI1NiJ9...", "tokenType": "Bearer", "expiresIn": 300 }
```

`expiresIn` is in seconds.

| Status | `code` | When |
|---|---|---|
| 400 | `INVALID_REQUEST` | a field is missing |
| 401 | `INVALID_CREDENTIALS` | wrong password, unknown address or locked account: the server does not say which |
| 429 | `TOO_MANY_REQUESTS` | over the limit |
| 503 | `RATE_LIMITER_UNAVAILABLE` | try later |

## POST /api/v1/auth/refresh

No body. The browser sends the cookie (`fetch` does so on the same origin).

**200**: the same body as `login`, and a new cookie.

| Status | `code` | When |
|---|---|---|
| 401 | `INVALID_REFRESH_TOKEN` | no cookie, expired (7 days), logged out, already used, or the account is locked |

## POST /api/v1/auth/logout

No body. Ends this session and clears the cookie.

**204**, always, even when the cookie was already invalid. Drop the access token as well: it stays valid until it
expires.

## GET /api/v1/me

Any logged-in user, with the `Authorization` header. The caller's own account; call it once after login or after
restoring a session.

**200**

```json
{ "id": "1a221494-5184-4f0e-a633-bc97f2b6bd09", "email": "alice@example.com",
  "fullName": "Alice Nguyen", "role": "CUSTOMER" }
```

| Status | `code` | When |
|---|---|---|
| 401 | `UNAUTHORIZED` | no token, or an expired one |
| 404 | `USER_NOTFOUND` | the account of the token no longer exists: log out |
