# Tickroom international training extension · 25 December 2026

See the [training guide](TRAINING.md) for routes, timing, controls, scoring, storage, verification and limitations.

Baseline inspected before editing. Two independent Git worktrees with installed dependencies, Node 22.13.1 and npm 10.9.2. Existing frontend changes to README.md and netlify.toml excluded. The original engine uses hundredths, embedded run settings, per-class queues, MongoDB transactions, five-second candles and cookie-authenticated Socket.IO rooms. Keep the independent local protocol copies and manifest checks.

Baseline builds passed, backend Jest 41/41, frontend Jest 26/26 and frontend lint passed. All 3 Playwright flows, 4 Node integration flows and production-mode smoke checks passed on disposable local replica sets.

- [x] International settings, money, time and presets
- [x] Trading rules and risk
- [x] Behaviour detection
- [x] Student and teacher analytics
- [x] Exams and attempt terminal
- [x] Monitoring and scoring
- [x] Report cards and export
- [x] Regression and integration checks

### Verified extension build

| Check | Result |
| --- | --- |
| Backend npm test | Build passed. 70 Jest cases in 11 suites and 12 Node integration flows passed. |
| Frontend npm test, build and lint | 30 Jest cases in two suites passed. Vite production build and ESLint passed. |
| Frontend Playwright against compiled disposable API | 4/4 Chrome workflows passed. The exam flow tests preset saving, live trading, refresh while paused, timeframe changes, offline recovery, hand-in, publication, CSV contents, a PDF download and mobile report rendering. |
| Backend production smoke | Passed against a private temporary replica set with cross-site cookie, CSRF, restart, reconnect and order recovery checks. |
| Repository checks | Local contract copies match and whitespace checks passed for the implementation. No production data, public deployment or push. |

The integration tests use the original Node test runner with Supertest and Socket.IO. An initial database run under Jest failed during MongoDB driver negotiation, so database-backed tests follow the existing Node integration pattern. Jest covers the business calculations and the two application contract manifests. The emergency shutdown checks reconstruct stored interruption states. They do not exhaustively inject every possible host, network or database failure. See [release boundaries](TRAINING.md#release-boundaries).

---

> Historical record from before the split. Use the [current service guide](../README.md) for commands, environments, deployment and restart behavior.

# Tickroom progress

## Phase checklist

The checks identify implemented demonstration milestones. See the release work below for coverage boundaries.

- [x] **1. Foundation** — strict frontend and backend, local replica set, Atlas configuration, hashed accounts, role checks, settings, stock catalogue, CSV enrollment and classroom management.
- [x] **2. Simulation** — seeded instruments, common and sector shocks, 5-second base bars, ten timeframes, classroom sockets, clock, speed, stepping and 21 scenario presets.
- [x] **3. Terminal** — desktop and mobile layouts, portfolio values, confirmations, transaction-backed order execution, pending orders, exit controls and trade activity.
- [x] **4. Analysis** — 18 studies, separate panes, configurable study preferences, price and time drawings, consent and teacher broadcasts.
- [x] **5. Teaching** — live class monitor, trading controls, journal, feedback, announcements, risk-adjusted reports, branding, CSV and print-to-PDF.
- [x] **6. Extended demonstration** — scheduled and saved scenarios, independent replay, recovery, seven order types, advanced chart tools, benchmarks, Docker, Compose and Nginx.

## Verification on Windows

| Area | Observed |
| --- | --- |
| Installation and compilation | Dependencies installed with npm. TypeScript API compilation and Vite production builds passed. The workspace and chart are separately loaded bundles. |
| Development | Ran the root dev command on alternate loopback ports in test mode. Vite proxied /api/settings successfully. Ran the seed command twice on the dedicated persistent local replica set. A separate first-run smoke test verified three generated logins, idempotent initialization, membership and all 20 stocks. |
| Atlas development | Authenticated ping and transaction topology check passed on the dedicated development database. Verified settings on the API and Vite, login HTML, Socket.IO polling and WebSocket upgrade. A Chrome check with the first settings request returning 503 verified automatic recovery to the sign-in form and just one session check. |
| Jest | 41 cases across five suites. Includes startup gating, connection diagnostics, redaction, retry classification, manual OHLC and indicator references, causality checks for all 18 studies, deterministic isolation, crash, bull, bear, breakout, fake breakout, order math, OCO, stop limits, trailing exits, losses and ranking. |
| Supertest and Socket.IO | Four integration flows against a fresh replica set. Admin checks cover creation, profile changes, password and status updates, duplicate email handling, session revocation, classroom handover, protected roles and historical access after deletion. Includes three logins, CSRF, classroom access, deactivation, reset token reuse, drawing isolation, teacher sharing, scenario control permissions, pause, step, speed, resume, reconnect, simultaneous duplicate orders, closeout, journal, reports, capital reset and checkpoint reconstruction in a fresh server instance. |
| Playwright | Two Chrome flows passed. The [Accounts screen](examples/accounts.png) was tested for both roles, including creation, editing, activation, search, filtering, deletion, cancellation and missing replacement teacher handling. The trading flow used separate profiles for the three roles. Checked branding, a market buy, pause and resume, scenario submission, exit, RSI and a horizontal drawing across a timeframe change, journal access, CSV download, PDF rendering and the mobile order sheet. |
| Capacity experiment | 10, 30, 50 and 100 authenticated local sockets with 20 instruments. [Method, observations and constraints](BENCHMARK.md). |
| Packaging | Both production images built. Compose configuration and build passed. Nginx syntax tested in an isolated container with a temporary local certificate. |

## Open release work

- [ ] Verify the intended Atlas project, production domain, institute-specific credentials, backup restoration and TLS chain.
- [ ] Test longer multi-class lessons with trading traffic, rate limits behind shared IP addresses, slow networks, large histories and failures during financial commits.
- [ ] Confirm all parameter combinations and chart tools with instructors. Current tests cover representative workflows and mathematical reference points. They do not certify every visual, order or scenario permutation.
- [ ] Review release security, access logs, retention, package licenses, browser accessibility and commercial acceptance. Follow [the deployment checklist](DEPLOYMENT.md).

No public deployment was performed. [Known limitations](README.md#known-limitations-and-release-boundaries) describe current simulation and reporting choices.