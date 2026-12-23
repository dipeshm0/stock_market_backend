# Tickroom migration verification

## Before restructuring

The original root commands ran on Windows with Node 22.13.1 and npm 10.9.2. The tests used disposable MongoDB 8.0.16 replica sets. No configured database was used. The workspace had no Git metadata.

| Command | Result |
| --- | --- |
| `npm test` | 41 Jest checks in 5 suites and 4 Node integration tests passed |
| `npm run build` | API and Vite builds passed under NODE_ENV=test. Vite reported a chunk size warning. |
| `npm run test:e2e` | 2 Chrome tests passed using the original Vite proxy |

The suites exercise password and session controls, CSRF, classroom boundaries, account lifecycle, authenticated Socket.IO synchronization and reconnect, replay and recovery, market scenarios, OHLC aggregation, indicator values, execution, protective orders, performance metrics and trading history. The browser flows cover administrator accounts and branding, teacher and student trading, pause, resume, drawings, indicators, journal, CSV, PDF and a mobile order view.

The original browser addressed /api and /socket.io on its own origin. The API checked a single APP_ORIGIN, issued an eight-hour HttpOnly Strict cookie, and used MongoDB for hashed session IDs. The original entry point initialized the catalogue on startup. Running checkpoints resumed at stored simulation time. The old local default port was 4000.

## After restructuring

The frontend and backend were installed with separate lockfiles in two fresh Windows temporary directories outside the project, with no ancestor node_modules and no project configuration or private .env copied. Tests used an application-local MongoDB 8.0.16 binary. Application source and imports stayed within each copy. npm reported deprecations for ESLint 9 and transitive glob versions during installation. The migration kept the existing version pins. A subsequent npm install in both copies left the lockfiles unchanged.

| Verification | Observed result |
| --- | --- |
| Frontend npm ci, build, test and lint | Passed. 19 original indicator checks and 7 contract revision checks. |
| Backend npm ci, build and test | Passed. 22 original Jest checks, 7 contract checks, 1 origin and health check, and all 4 original Node integration tests. |
| Chrome against two separate origins | All 3 Playwright flows passed with Vite development and again with the production preview. The two original flows are retained. Added live OHLC changes, deep-link refresh and logout checks. |
| CLI smoke checks | Development API, npm start with production settings, Vite development and preview responded successfully. The production entry is dist/index.js. |
| Production test with a disposable replica set | Seed ran twice. Login issued Secure HttpOnly Strict cookies. An abrupt restart restored the same session paused, reconnected the student socket, preserved the portfolio and accepted an identical retry without a duplicate fill. Resume delivered another tick. |
| Atlas | The existing read-only db:check authenticated and verified replica set support. All writes and recovery tests used temporary databases. |
| Deployment configuration | Docker Compose configuration validated with dummy variables. No container images were built or deployed. |
| File checks | Verified all seven contract copies, unchanged UI sources apart from import paths and network configuration, byte-identical production CSS, matching trading and market engine sources, local data, example assets, old benchmark files and absence of existing secrets in the built client. |

The applications keep their pre-existing package versions. The root concurrently runner is obsolete. The frontend owns its lint tooling, formatting, browser setup and tests. The backend owns the API and deployment guides, historical documents, benchmarks, optional container files and database scripts. The original archives, local database directory and Microsoft cache remain untouched. The backend has its own verified copy of the inactive local demo files.

### Configuration differences

* The default API port moved from 4000 to 5000. Vite now uses public build URLs and credentials. Exact origins are validated for both HTTP and socket handshakes. Cookie policy, CSRF, session lookup, order execution and payloads remain unchanged.
* Configured databases are seeded explicitly. The existing offline demo still initializes itself. After a production interruption, an active market is restored paused for teacher review. Development retains its previous recovery behavior.
* The original workspace also displayed the opening screen after some logouts. A replay with the original client sources and API confirmed the cookie was removed and the sign-in form returned on refresh. The same result was verified after the move. The client behavior was preserved.

No live hosting, DNS, managed HTTPS/WSS, browser cookie delivery across real custom subdomains, Linux container runtime, Atlas writes, sustained load, backup restoration or cloud shutdown behavior was tested. The earlier benchmark results are historical.
