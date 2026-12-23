> Historical record from before the split. Use the [current service guide](../README.md) for commands, environments, deployment and restart behavior.

# Tickroom

Tickroom is a single-institute simulator for teaching price action and execution with virtual rupees. Each classroom has its own server-generated market. The application has no exchange credentials, real orders, payments or recurring billing.

[Terminal preview](examples/terminal.png) · [Sample performance report](examples/report.pdf) · [Local benchmark](BENCHMARK.md)

## Run on Windows in VS Code

Use Node 22.13.1 or a newer compatible LTS release, npm, a recent browser and a trusted local Windows account. Open the project root and run the following in the VS Code terminal.

```powershell
npm install
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173) after the API reports ready. Use the exact address so cookies, CSRF and sockets use the same origin. PowerShell users with restricted script execution policies can invoke `npm.cmd` in place of `npm`.

### Development with Atlas

Set `MONGODB_URI` in the project root `.env` to the Atlas connection string. Include a dedicated database such as `/tickroom` before the query string. Keep credentials private. Allow this machine's current public IP in the [Atlas project IP Access List](https://www.mongodb.com/docs/atlas/security/add-ip-address-to-list/) and wait for the change to take effect. Use a database user with read and write access to the chosen database.

1. Run `npm.cmd run db:check` for an authenticated ping and a topology check. It never seeds data or creates accounts.
2. For a new database, set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12–128 characters). Run `npm.cmd run bootstrap` once and keep the login in a password manager. Remove the bootstrap credentials from the environment after setup.
3. Run `npm.cmd run dev` and open [Tickroom](http://127.0.0.1:5173). Sign in and use **Accounts** to manage teachers and students.

With an Atlas URI configured, a connection error never switches development to a local database. During startup, the development API returns HTTP 503 until the database and market state are ready. It retries temporary connection failures after 15 seconds. The browser retries automatically.

If Vite reports `ECONNREFUSED 127.0.0.1:4000`, check the first `[api]` error and run `npm.cmd run db:check`. For a TLS alert before authentication, check the Atlas access list, cluster status and network filtering. For a DNS error, check the cluster hostname and DNS connectivity. For an authentication error, check the database credentials and password encoding. Restart the dev command after changing `.env`.

### Local demonstration

Leave MONGODB_URI unset for the local demonstration. No Atlas account, Docker daemon or preinstalled MongoDB service is needed for this path. On the first run MongoDB 8.0.16 is downloaded if absent. The local replica set uses loopback port 27187 and persists in .local/data. On Windows a verified binary at .local/mongodb/mongod-x64-8.0.16.exe is also recognized. Keep .local private. Run one development instance at a time and stop it with Ctrl+C before running seed or bootstrap commands against that directory.

**First local login** — the API generates individual random passwords for admin@tickroom.test, teacher@tickroom.test and student@tickroom.test when no first administrator exists. Copy the three values from the local terminal into your password manager. They are printed once. The application only saves Argon2id hashes. Do not record or share the setup terminal. If a staff or student password is lost, use the admin's Accounts panel to issue a one-time code. For a configured database use the [bootstrap instructions](DEPLOYMENT.md). Demo accounts are never seeded there.

## Five-minute classroom demonstration

1. Sign in as the teacher in a normal browser profile. Sign in as the student in a separate profile or private window. Both accounts are assigned to Price Action Lab with 20 fictional instruments.
2. Click **Start market**. Select AURIX and a 15-second chart in both windows. In the teacher window choose 10× speed. A one-minute candle takes six real seconds at that setting. Pause and step a candle, then resume.
3. In the student window review and confirm a market buy. For a bracket choose an aligned stop below the ask and a target above it. Demo instruments use ₹0.05 price ticks. Show the entry and exit levels in the chart, pending orders and live portfolio value.
4. In the teacher controls select Market crash, scope it to AURIX, set −10% and 300 simulated seconds, and apply. A falling market with noise forms over about 30 real seconds at 10×. A stop can cross its trigger and fill at the available bid. Try a support bounce or recovery next.
5. Add RSI, EMA or Bollinger Bands in Indicators. Pick a drawing tool and drag across the price pane. Change the timeframe to see the same anchoring coordinates. The journal includes an explicit drawing consent control.
6. Review holdings by clicking a student name. Send an announcement or private feedback. Open Reports, choose the run, download CSV or use Print / Save PDF and choose Save as PDF in the browser. End the market, then replay it with fresh accounts. The prior run remains available.
7. Sign in separately as admin. Under Workspace settings change the institute identity, add teacher accounts or edit the fictional catalogue. To create a new class first ensure there is an active teacher. Assign students by email or validated CSV in the Students panel.

A new-student CSV uses the header `email,name,password`. Previously registered students need only an `email` column. Do not leave CSV files containing temporary credentials on shared drives. Import at most 100 students per file. New passwords require 12–128 characters.

## Manage teachers and students

Sign in as an administrator and open **Workspace settings → [Accounts](examples/accounts.png)**. Search by name or email and use the role filter to show teachers or students.

- Choose **Add account**, enter the name, email, role and a password of at least 12 characters, then select **Create account**.
- Choose **Edit** to update the name, email, status or password. Leave the password blank to keep it. Saving changes signs the account out and invalidates outstanding reset codes. Roles stay fixed.
- Choose **Deactivate** for a temporary suspension. **Activate** restores sign-in access.
- Choose **Delete**, review the account and select **Delete account** to confirm. End any affected market sessions first. If a teacher owns classrooms, choose an active replacement to take over all of them, including archives.

Deletion removes login credentials, frees the email, and removes student enrollments. The ID and display name remain for historical trading records. Reusing the email creates a separate identity with no access to the old account’s history. Administrator accounts are protected.

## Commands

| Command | Purpose |
| --- | --- |
| npm install | Install the pinned dependencies from the root lockfile |
| npm run dev | Start the Node API on 4000 and Vite on 5173 |
| npm run db:check | Verify MongoDB access and transaction topology without writing data |
| npm run seed | Idempotently populate institute defaults and the stock catalogue |
| npm run bootstrap | Create the first administrator using ADMIN_EMAIL and ADMIN_PASSWORD |
| npm run build | Strict-check TypeScript and produce backend/dist and frontend/dist |
| npm run test | Compile the backend, run Jest units, then Supertest and live Socket.IO integration checks with Node's test runner |
| npm run test:e2e | Launch a temporary replica set, Vite, API and Playwright with isolated users |
| npm run benchmark | Run local Socket.IO measurements and rewrite BENCHMARK.json |
| npm start | Run the compiled API after a build |

Playwright uses installed Chrome on Windows. For another browser set PW_CHANNEL to a supported Chromium channel such as msedge. On Linux run `npx playwright install --with-deps chromium` once. Test and benchmark processes force an ephemeral replica set and ignore MONGODB_URI. Supertest runs in Node directly because Jest's VM produced a BSON handshake error with this driver version.

## Architecture

- **frontend/src** contains React, Router, TanStack Query, Zustand, React Hook Form, Zod and Lightweight Charts. Tick subscribers update only the components needing quotes. The main price series uses incremental updates. Studies are calculated locally from existing bars, with independent indicator panes and an SVG drawing layer.
- **shared** defines request contracts, integer-paise portfolio math, indicator formulas, report metrics and candle bucketing. The server independently validates submitted fields. The browser's charge and margin previews are estimates.
- **backend/src** contains Express handlers, authenticated Socket.IO, the simulation scheduler, transaction persistence, the order engine and classroom reporting. Each room has independent RNG, state, queue, events, clock and market history. One simulation process owns all rooms.
- **backend/tests** and **e2e** contain unit, database, socket, load and browser tests. See [verification status](PROGRESS.md), [HTTP and socket contracts](API.md) and [deployment and release checklist](DEPLOYMENT.md).

### Simulation and execution

A seeded xorshift sequence drives regime persistence, common index and sector shocks, noisy momentum, reversion to a moving reference, volatility clustering, channel bounces, breakouts, spread, volume and depth. The generator warms up on the preceding synthetic session. Live simulation advances in 250 ms model steps. Configurable 250–1000 ms publication intervals batch those steps. The clock uses elapsed monotonic time and the selected speed. Candles bucket the same 5-second base at the classroom opening anchor. Daily bars use Kolkata midnight. A scheduled intervention overrides the selected instruments' drift, with pullbacks, optional target and temporary volatility and liquidity settings.

Money uses integer paise. Positions store signed quantity and total remaining basis. A partial close releases the proportionate rounded basis. A final close releases all remaining basis. The opposite side of a reversal opens at the fill price. Simulated slippage moves one tick per full quoted depth consumed. Fees are flat brokerage plus rounded basis points of notional per fill. Trade and daily-loss limits restrict entries. Closing and safety exits remain possible. Crossing the configured loss threshold while holding positions closes the book and locks new trades. Ending the session cancels outstanding orders and closes holdings.

### Report definitions

| Field | Calculation |
| --- | --- |
| Starting / ending capital | Starting allocation and current equity, including mark-to-market |
| Realised / unrealised | Closed gross P&L less all fees, and signed open price movement against remaining basis |
| Total P&L / return | Realised plus unrealised, divided by starting capital for return |
| Used / reserved / available | Long basis plus configured fraction of short basis, pending entry reserves, and equity minus both |
| Exposure | Absolute marked notional summed across holdings |
| Trades, wins, losses | Total fills and positive or negative gross closing fills. A partial close counts once |
| Win percentage | Positive closing fills divided by all closing fills, including flat closes |
| Average win / loss | Mean gross gain or absolute gross loss on the corresponding closing fills |
| Profit factor / reward to risk | Gross wins divided by gross losses, and average win divided by average loss. A missing denominator displays a dash |
| Drawdown | Worst percentage fall from a recorded equity peak, tracked during open exposure |
| Stop use | Fraction of opening fills with an attached stop |
| Overtrading | At least 80% of the configured fill budget consumed |
| Discipline | Up to 60 points for stop use, 20 for staying under the overtrading threshold and 20 for avoiding a risk lock. Zero for no entries |
| Ranking | Return percentage minus administrator-selected weight times drawdown percentage, plus discipline divided by 100 |
| Equity curve | Starting, sampled, fill-time and current account equity in chronological point order |
| Journal | Student-written entries associated with a classroom practice run |

### Persistence and indexes

Mongoose creates users (unique normalized email), sessions (hashed token and TTL), institute settings, classrooms (unique code and teacher index), classroom members (room and user), stocks (symbol), market sessions, scenarios (room and name), checkpoints and candle batches (run and sequence). Portfolios (run and user) contain the active practice book. Orders enforce uniqueness on run, user and idempotency key. Trades and ledger entries share execution IDs. Positions are unique per run, user and symbol. Account resets archive the previous book. User-specific watchlists, drawing and study preferences use room, user and symbol keys. Trading journals, notification history, audit records and report snapshots have separate collections. Every collection has timestamp indexes. Checkpoints, executions and account changes are committed together. Temporary authentication records have expiry indexes.

### Known limitations and release boundaries

- The pricing process is synthetic and uncalibrated. It simulates full fills with depth-based slippage and supports partial position exits. There is no exchange queue, borrow inventory, partial liquidity fill model or externally validated market replay. The starting history covers up to one prior session, so long daily studies need more data.
- Daily loss applies per practice session. A reset starts a fresh practice book. Prior executions are retained in trade history. Report rows show the latest book in that run. The cohort is assembled from current enrollment plus accounts with saved activity.
- Indicators have shared parameters where meaningful. Ichimoku renders boundary lines, SAR uses a line plot, and position drawings use a fixed 2-to-1 reward multiple. Undo, redo, visibility and locking are local to a mounted chart. A saved drawing can be deleted and redrawn. Student consent gates a teacher's snapshot of drawings. Browser PDF export uses the print dialog.
- Each session has one authoritative Node process. Active orders and portfolios are kept in memory and checkpointed. UI studies recalculate over the selected history. Active reports fetch whole portfolios every two seconds. Test sustained high-speed lessons, large books and the institute's network before setting enrolment limits. Check campus shared-IP rate limits.
- Local tests cover selected workflows. Atlas connectivity, commercial acceptance, permission review, penetration testing, external TLS and backup restoration require separate production validation. No public deployment has been made.

### Chart attribution

TradingView Lightweight Charts™
Copyright (с) 2025 TradingView, Inc. [https://www.tradingview.com/](https://www.tradingview.com/)

The chart library is distributed under the [Apache 2.0 license](charts-license.txt). Keep the public notice, link and license when white-labelling. See [attribution requirements](https://tradingview.github.io/lightweight-charts/docs) and [chart extension APIs](https://tradingview.github.io/lightweight-charts/docs/plugins/intro). The indicators, synthetic data, drawings and order simulator are implemented in the application.