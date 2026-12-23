# Tickroom HTTP and live protocol

All routes below are relative to `/api`. Use the configured API and Socket.IO URLs with credentials enabled. The frontend must be an allowed origin. The separate readiness endpoint is `GET /health` (200 ready, 503 unavailable). JSON amounts are integer **paise**. The interface accepts and displays rupees. Quantities are whole shares. Market timestamps are Unix seconds, possibly fractional. Database timestamps use UTC ISO dates. Market clock strings use 24-hour Asia/Kolkata time.

## Identity

1. Fetch `GET /settings` for public branding.
2. POST `/login` with `email` and `password`. Keep the HttpOnly sid cookie and the response's `csrf` field in memory. Reload them via `GET /me`.
3. Send the exact configured `Origin` on writes. Include `X-CSRF-Token` with the value above on every authenticated write. Only login and reset are unauthenticated writes.
4. POST `/logout` to remove the session. POST `/password` with `current` and `password` to rotate your password and revoke sessions.
5. Admins may POST `/users/:uid/reset` to obtain a one-time reset code. Send it over a private channel after verifying identity. POST `/reset` with `token` and `password` within 15 minutes. The code is consumed once and invalidated on password or account version changes.

API failures contain `{"error":"..."}`. Input errors return 400, missing sessions 401, denied actions 403, missing orders 404, trading conflicts 409 and rate limits 429. Unexpected failures return 500. Successful creates use 201 or 200. Actions generally return true, a snapshot or a portfolio.

## Institute

| Method and route | Access and behavior |
| --- | --- |
| PUT /settings | Admin. Complete branding record. Images use PNG, JPEG or WebP data URLs, 250 KB UI limit. |
| GET /audit?page=0 | Admin. Newest activity first, 50 per page. |
| GET /users | Admin. Account directory with password fields excluded. |
| POST /users | Admin. Supply name, email, password and teacher or student role. |
| PATCH /users/:uid | Admin. Supply at least one of name, email, password or boolean active. Updates invalidate sessions and reset codes. Role is fixed. |
| DELETE /users/:uid | Admin. Remove a teacher or student. Send `replacement` with the new active teacher UUID if the teacher owns classrooms. End affected markets first. |
| POST /users/:uid/reset | Admin. Issue a single-use password reset token for a teacher or student. |
| GET /stocks | Staff. Catalogue for classroom setup. |
| PUT /stocks | Admin. Upsert full stock by symbol. Prices and bounds must align with tick size. Existing runs keep frozen stock settings. |
| GET /rooms | Only visible classrooms. Students see enrolled, unarchived rooms. |
| POST /rooms | Staff. Send name, teacher UUID, symbols and capital. Teachers can assign themselves. |

Use [contracts](../src/contracts/contracts.ts), [order fields](../src/contracts/book.ts), [chart data](../src/contracts/analysis.ts) and [scenarios](../src/contracts/scenario.ts) for the exact Zod contracts, field ranges and defaults. Example classroom payload, substituting the assigned teacher's UUID for the marked value.

```json
{"name":"Price Action Lab","teacher":"<teacher UUID>","symbols":["AURIX","VANTA"],"capital":100000000,"interval":500,"open":"09:15","close":"15:30","bps":1,"maxQty":5000}
```

## Classroom routes

Prefix the following with `/rooms/:id`. Room identifiers are UUIDs. A code is a display identifier. Staff means the assigned teacher or an admin. The API checks membership and identity on each request. Students cannot select another account by passing a user field.

| Method and suffix | Access and behavior |
| --- | --- |
| PUT / | Staff. Full class replacement, including archived. Finish the active run first. |
| GET /members | Staff. Students, active state, drawing consent and trading block. |
| POST /members | Staff. Existing email, new name/email/password or an object with a csv string. At most 100 distinct emails per transaction. |
| PATCH /members/:uid | Staff. Set blocked. Cancels pending entry orders that reserve funds. |
| DELETE /members/:uid | Staff. Remove after ending the run. |
| GET /market | Current sanitized snapshot, or null before first start. |
| GET /history?symbol=AURIX | Current run ID, sequence and base 5-second bars, including the forming bar and warm-up. |
| GET /runs?page=0 | Session identifiers and status. No seeds or future events. |
| GET, POST /scenarios | Staff. Saved presets by name. POST includes the full scenario and name. |
| POST /control | Staff. Actions described below. |
| GET /portfolio | Current student's own portfolio, orders and executions. |
| POST /orders | Student. Mutations described below. |
| POST /reset-capital | Staff. Send user, current run UUID and confirm true. Archive the prior book, cancel pending orders, close open positions and restore starting capital. |
| GET /trades?run=UUID&page=0 | Own fill history. Staff must include user UUID. |
| GET, PUT /watchlist | Personal array of favourite symbols. |
| GET, PUT /studies | Personal indicator array or null for defaults. |
| GET, PUT /drawings?symbol=AURIX | Personal drawing array. Coordinates are market time and rupee price. |
| GET, PUT /sharing | GET returns boolean. PUT accepts an object with boolean share. |
| POST /broadcast | Staff. Send symbol to share your own latest saved drawings with the connected class over teacher:drawings. |
| GET /annotations?user=UUID&symbol=AURIX | Staff. Requires current student consent for that classroom. |
| GET /reports?run=UUID | Latest or selected session. Students get only their own row. Staff receive ranked rows. |
| POST, GET /journal | Append text to current run or browse personal entries. Staff see the journal in reports. |
| POST, GET /messages | Staff post text for user UUID or * for the classroom. Recipients read their messages. |

Historical list routes for audit, fills, runs, journal and messages accept a zero-based page with 50 entries per page.

## Teacher actions

Use action start, pause, resume or end. Speed accepts 0.5, 1, 2, 5, 10, 30 and 60. Step advances a paused market to the next frame boundary in seconds. Reset and restart require confirm true. Reset starts with fresh randomness. Restart reproduces the seed and planned scenarios from the start. Replay accepts a completed run UUID and opens an independent book.

```json
{"action":"scenario","symbol":"*","kind":"Market crash","duration":300,"move":-10,"volatility":1.2,"volume":2,"start":"10:15"}
```

Omit start to apply on the next simulated tick. End overrides duration. Target in paise overrides move. A later scenario replaces an overlapping active scenario for each affected symbol. Explicit gaps apply immediately. Other paths are noisy and targets are approximate.

## Student orders

```json
{"action":"submit","run":"<current run UUID>","ticket":{"key":"<new UUID>","symbol":"AURIX","type":"Bracket","side":"Buy","qty":10,"stop":120000,"target":130000}}
```

Use a new key for a new intent and the same key on retry. Include run on all requests. For modify, include the pending order id and a new complete ticket with a new key. Cancel needs id. Square accepts an optional symbol and exits the account when omitted. A linked exit cancels its partner. The server derives execution price, fees, limits and margin from current state.

| Type | Prices |
| --- | --- |
| Market | None |
| Limit, Target | limit |
| Stop market | trigger |
| Stop limit | trigger and limit |
| Trailing stop | trail in paise |
| Bracket | stop and target with a market entry |

Optional stop and target may attach to opening orders. Target and trailing tickets require sufficient opposing holdings. Limit execution requires a marketable quote after slippage. Stops trigger on the simulated last price. A stop market can fill through its trigger after a gap.

## Socket.IO

Connect to the configured API origin using credentialed WebSocket transport and auth containing room UUID and csrf. The browser sends the sid cookie. The server checks origin, session and room membership and assigns public, staff and per-user channels. No client-specified channel joins are accepted.

- Begin with market:snapshot. It may be null. Fetch /history for the selected symbol and buffer newer sequences during the request.
- market:tick carries session id, seq, market now, status, speed, quotes and the changed 5-second bars. Replace bars at equal timestamps. Append newer ones. market:candle carries the boundary and sequence. Do not count both as separate price samples.
- On a gap send market:sync. Reconnection automatically sends a new snapshot. All trading and controls use the checked HTTP routes. The server disconnects unsupported inbound events and excessive sync requests. Socket.IO handles heartbeat.
- market:started, market:paused, market:resumed, market:ended and market:speed describe lifecycle changes. Future scenarios and random state stay on the server.
- order:created, order:executed, order:cancelled, position:updated and portfolio:updated are private. student:online and student:offline are for staff. teacher:announcement targets a room or an individual.