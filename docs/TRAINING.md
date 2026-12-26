# International training and assessment

## Upgrade and operation

Install, test, build and host each project independently as in its README. Deploy matching client and API contract revisions. Keep one active API instance and a transaction-capable MongoDB replica set. There are no new packages, root files, environment variables or external services. No data rewrite, seed, or migration command is required for an existing installation. Back up before an upgrade. Let the existing Mongoose startup create the new collections and indexes. Use a staging database and a staging origin for acceptance testing.

Use **Training menu** in the workspace header. Administrators can also open **Workspace settings → International Settings**. A simulated preset sets virtual defaults for new classrooms. Select the defaults before creating a room. Changing the country alone does not change the denomination. The numbers are simulated and there is no FX conversion. The 13 supported currencies use integer hundredths in storage, including JPY, which trades and charges in multiples of 100 hundredths. The catalogue supplies nominal prices. At a session's start the server aligns them to the selected tick and applies the volatility multiplier. Blank tick uses the catalogue. Existing rooms and historical sessions with no region retain INR, India number formatting and Asia/Kolkata. Room currency is immutable. New sessions snapshot the room, including its rules. The report reads the saved session's settings. Changing a classroom's display preferences affects subsequent sessions.

Timestamps for records and schedules use UTC. Candle and order times are seconds on a separate simulated timeline. The clock uses IANA zone offsets on the simulated date. A weekend launch uses the next permitted simulated date. One run spans one local trading day. Ordered intraday breaks jump the simulated clock. Scheduling uses classroom wall time. Avoid ambiguous fall-back times. A repeated wall time resolves to a single UTC instant. Session hours must be within one civil day. These are training presets, with no exchange calendar, live data, real funds or exact exchange claims.

## Storage and access

* Optional region on InstituteSettings and Classroom, rules on Classroom, frozen settings on MarketSession and MarketCheckpoint. The Portfolio collection gains room and optional exam references and book-level risk state, execution evidence and request keys. Existing portfolio, order, trade, position and ledger identities are reused. Practice uses a session run ID. Exam portfolios use the attempt UUID as their run ID. Exam IDs and attempt IDs are never practice market IDs.
* Examination holds one classroom, optional student allowlist, configuration, status, UTC timer anchors, version 1 scenario, private seed and aligned stocks. Each session has its own market. Duplicate within the classroom to change conditions, or create a draft in another classroom. ExaminationAttempt has a unique (exam, user, number) key and stores progress, private chart preferences, final summary, scoring breakdown, feedback and any override. TradingMistake keeps original evidence with separate mutable review fields. Room, user, exam and run references are indexed for filtering. Existing AuditLog receives interventions and override reasons.
* Use an empty selection for the entire enrolled class. Select one or more members for individual assignment. The teacher is authorized by the current room assignment. Students can only access their own work. Staff control the exam. The server freezes settings at launch, which also prevents late edits before a second student joins. A scheduled exam starts on the server. Each student confirms before entering. All students share the session deadline. Late starts and repeat attempts use remaining time. Pause freezes the market and countdown. During an outage an active exam's real deadline continues. On restart the server rebuilds the market from the stored seed and advances each open account from its last committed step. Practice retains its original restart policy.
* Confirmation or expiry cancels all pending orders. Square-off closes holdings through the existing execution model. If disabled, final equity marks open positions to the last quote. With automatic submission disabled the server freezes the result at expiry in Sealed state until the student or teacher hands it in. Teacher end collects attempts. The server records the market cutoff and initiating actor before processing individual accounts. Recovery can finish the remaining accounts at the same quote. An attempt changes out of Trading in the transaction containing settlement. Repeated hand-in cannot repeat settlement. Published visibility requires publication, Immediate shows the submitted result immediately, and Staff only withholds results. An override keeps the calculated score, names the reviewer in the audit log, and requires a reason.

## Risk and marks

All risk checks use simulated quotes and actual entry quantity after any closing portion. The long stop distance is entry minus stop. The short distance is stop minus entry. Planned risk is distance times opening quantity plus optional entry and estimated stop fees and one slippage allowance rounded up to the tradable currency precision. The allowance is entry notional times slippage basis points divided by 10,000. Risk percent is 100 times risk divided by positive pre-trade equity. A missing or invalid stop has unknown risk. Reward / risk uses the direction-adjusted target distance divided by positive stop distance, excluding fees. Missing or invalid inputs give an unknown ratio. Exposure uses gross market value divided by equity. Drawdown is the largest (peak minus equity) divided by peak, guarded against a zero denominator. Daily and session losses refer to the same single simulated day. Negative equity triggers the existing protective closeout.

These are educational observations. They describe executions without inferring intent. The rolling entry window counts decisions by order identity, with separate session, daily and symbol limits. Re-entry flags compare elapsed simulated seconds, previous risk, loss streak, symbol repetition and activity around the loss. Momentum uses only recent five-second candles observable at execution, with directional movement and a volume spike test. Optional ATR and moving-average thresholds use that same window. A zero threshold switches off the corresponding optional test. Averaging down records both quantities, entry prices, prior and new planned risk, and the loss observed at entry. Continuing loss conditions are latched until they clear. Protective quantity follows partial closes. Tightening and automatic trailing adjustments are allowed. Staff can mark a finding as a false positive or resolved without rewriting trade history. Reviews do not silently change marks. Use an audited override for grading corrections.

The default mark weights sum to 100. Teachers can change them as a group. All components round to the nearest whole mark. Fractions clamp to [0,1]. N is opening decisions, C is distinct fills with a closing quantity. If min(N,C) is below minimum participation, every component is zero and the outcome is Insufficient activity.

| Component | Default | Formula |
| --- | ---: | --- |
| Risk management | 25 | Weight × fraction of entries with a known risk within allowance and within position, concentration, gross and combined risk limits |
| Stop-loss discipline | 20 | Weight × fraction of entries with valid protection |
| Capital preservation | 15 | Weight × (1 − max(0, net loss % / permitted loss %, maximum drawdown % / permitted drawdown %)) |
| Reward / risk | 15 | Weight × fraction of entries with a known planned ratio at least the configured minimum |
| Trading discipline | 15 | max(0, weight − 2 × unique finding IDs configured for Deduct), including frequency rules when so configured |
| Profitability | 10 | Weight × net percentage return in percentage points, capped at one point of return. Net P&L includes realised and unrealised changes less fees. |

Sum awarded marks. The deduction per component is its weight minus the award. A Fail action prevents further entries and fails the attempt regardless of points. Otherwise the configured pass mark applies. Warnings carry no separate penalty, and Reject prevents the prohibited action. Required stop, absolute loss, capital and maximum entry safeguards still apply. A teacher override uses the replacement marks and pass threshold. Stores include individual planned risk, ratio and equity on fills, a running book summary, maximum drawdown, final portfolio values and applied violation identities. The evaluator uses these stored values with the frozen rules. Wins and losses retain the existing gross closing-fill convention.

## REST and Socket.IO

All paths below use the existing /api prefix, cookie authentication, origin policy and CSRF header for changes. The existing public GET /settings and administrator PUT /settings include region. The existing POST /rooms and PUT /rooms/:id use optional regional overrides. All training routes below are relative to /api/rooms/:id. Staff means the assigned teacher or an administrator. Index pages from zero with 50 records per page.

| Method and path | Access and purpose |
| --- | --- |
| PUT /rules | Staff save the next session's policy. |
| GET /mistakes | Own observations or staff classroom report. Filters are user, run, exam, symbol, category, severity, review, UTC from inclusive, UTC to exclusive and page. Returns a page, grouped counts, trend and portfolio statistics. |
| PATCH /mistakes/:mid | Staff edit review status and feedback only. |
| GET /exams and GET /exams/:eid | Staff see configurations, students see assigned exams and their own attempt status. List supports page. Server time and remaining time are milliseconds. |
| POST /exams and PUT /exams/:eid | Staff create and edit before launch. See contracts/exam.ts for validated fields, templates and defaults. |
| POST /exams/:eid/control | Staff send action schedule, start, pause, resume, announce with text, end with confirm, publish, archive or duplicate. |
| POST /exams/:eid/begin | Assigned student confirms with confirm true and the next attempt number. An existing trading attempt resumes. |
| GET /exams/:eid/monitor | Staff page through participant summaries. |
| GET /exams/:eid/attempts/:aid | Staff detail, or the student's own released report. |
| PATCH /exams/:eid/attempts/:aid | Staff feedback and optional override containing marks and reason. |
| POST /exams/:eid/attempts/:aid/submit | Student or assigned staff confirms hand-in with confirm true. |
| GET /exams/:eid/attempts/:aid/portfolio and /history?symbol=… | Current authorized account and historical bars. |
| POST /exams/:eid/attempts/:aid/orders | Trading student only. Use run equal to the attempt UUID and a unique key per decision. Use the existing ticket key on submission and modification. Send a new top-level key for exit, cancellation and protective changes. Both order APIs support protect with a linked stop ID, key and new trigger in hundredths. |
| GET and PUT /exams/:eid/attempts/:aid/{studies,watchlist,drawings} | Attempt-local preferences. Drawings require a symbol query. Student writes require a trading attempt and enforce stock and study allowlists. |

The authenticated socket handshake optionally takes exam and attempt together. Only their enrolled owner can join this stream. Existing market:sync resynchronizes the selected stream. Outgoing events include examination:scheduled, examination:edited, examination:started, examination:paused, examination:resumed, examination:snapshot, examination:tick, examination:portfolio, examination:participant-updated, examination:announcement, examination:submitted, examination:ended and examination:results-published. Exam market updates carry observed quotes and candle tails only. A private portfolio goes to the attempt room. The staff room receives participant notifications. Settings changes emit settings:updated. Private events include trading:mistake-detected, trading:risk-warning, trading:limit-reached, trading:suspended and trading:feedback-added. No new client control event bypasses REST validation. CSV and PDF downloads are created in the browser from authorized data.

## Manual acceptance

1. Start the disposable browser fixture with a fresh TICKROOM_E2E_KEY as documented in both project READMEs. Use separate browser profiles for the fixture administrator, teacher and student. Never run the fixture against a real classroom.
2. Set a synthetic US market in International Settings. Check the example amounts, New York clock and local date. Create a classroom, then change institute defaults to JPY and verify the earlier classroom still displays USD. Check tick, weekday and break settings in a fresh market. Review an old INR session using Reports.
3. Configure classroom risk limits before launching practice. Submit a small simulated order without a stop. Check Trading Insights, then review the observation from Student Mistakes. Mark it as a false positive, add feedback, filter the history and download CSV. Repeat with a required stop. Adjust a linked stop under Pending. Verify a tighter stop passes and a prohibited widening leaves the old stop intact.
4. Select a classroom and create a Risk Management Challenge. Assign one student, set rules, schedule or start, and confirm a different student cannot see it. Open My Examinations, confirm the brief, enter an allowed order, pause as teacher, refresh as student, reconnect, resume and check that the same portfolio and timer remain. Compare the teacher's live monitor with student activity.
5. Hand in, confirm there are no pending orders, inspect the result, add feedback and try a score override with and without a reason. Verify visibility before and after publication. Check the classroom CSV, print layout and individual PDF. In a fresh exam test expiry with automatic submission disabled and collect the sealed attempt. Confirm an empty attempt has insufficient activity.

## Release boundaries

The server continues to require one process. A classroom owns each exam session. Use a separate draft for another classroom. Concurrent attempts in one exam share the same market, and separate exams have independent seeds. A repeat is possible while that exam remains open. One exchange day is simulated per session. Weekly findings use real creation dates in the classroom time zone and compare weeks with observations. Portfolio summaries use the selected sessions, not an aggregate of filtered warnings. Existing historical sessions are not retroactively scored. The existing matcher fills orders atomically and supports partial position exits. The detector groups entry decisions by order identity but does not introduce a new partial-fill exchange. Instructor review remains necessary. The scenario name may be inferred from a descriptive title or instructions, so use neutral wording for blind assessments.

The downloadable PDF uses image-backed pages to preserve the browser's currency glyphs and branding. Use the print view for selectable text. The automated suite uses disposable local replica sets and desktop Chrome with mobile viewport checks. It does not establish capacity limits, third-party host reliability, assistive technology compatibility, or behavior across every browser, timezone and policy combination. No deployment or external database access is part of these tests.

## File inventory

**Modified in backend**

- docs/PROGRESS.md
- package.json
- src/app.ts
- src/books.ts
- src/contracts/analysis.ts
- src/contracts/book.ts
- src/contracts/candles.ts
- src/contracts/contracts.ts
- src/contracts/live.ts
- src/contracts/metrics.ts
- src/db.ts
- src/exchange.ts
- src/market.ts
- src/reports.ts
- src/runtime.ts
- tests/contracts.json

**New in backend**

- docs/TRAINING.md
- src/behaviour.ts
- src/contracts/exam.ts
- src/contracts/region.ts
- src/contracts/rules.ts
- src/examinations.ts
- src/grading.ts
- src/insights.ts
- src/orders.ts
- src/risk.ts
- tests/behaviour.test.cjs
- tests/exams.test.cjs
- tests/grading.test.cjs
- tests/insights.test.cjs
- tests/region.test.cjs
- tests/risk.test.cjs

**Modified in frontend**

- src/Activity.tsx
- src/Chart.tsx
- src/Controls.tsx
- src/Draw.tsx
- src/Manage.tsx
- src/Reports.tsx
- src/Studies.tsx
- src/Terminal.tsx
- src/Ticket.tsx
- src/Workspace.tsx
- src/contracts/analysis.ts
- src/contracts/book.ts
- src/contracts/candles.ts
- src/contracts/contracts.ts
- src/contracts/live.ts
- src/contracts/metrics.ts
- src/live.ts
- tests/analysis.test.cjs
- tests/contracts.json

**New in frontend**

- e2e/exam.spec.ts
- src/ExamEditor.tsx
- src/ExamReport.tsx
- src/Exams.tsx
- src/Insights.tsx
- src/Region.tsx
- src/Rules.tsx
- src/contracts/exam.ts
- src/contracts/region.ts
- src/contracts/rules.ts
- src/reportPDF.ts
- src/training.css
