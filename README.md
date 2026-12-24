# Tickroom service

The API, authenticated Socket.IO server, simulation engine and MongoDB models run in one Node.js process. This directory is a standalone npm application. Use Node.js 22.13.1 or a compatible newer LTS. Run these commands from this directory. Windows users can use `npm.cmd` if script execution is restricted.

## Install and configure

```sh
npm install
# For a new checkout without an existing .env
cp .env.example .env
```

Use `Copy-Item .env.example .env` in PowerShell. The service and database check load the .env next to this package.json regardless of the launch directory. Hosting environment variables take precedence. Restart the service after editing .env. On Render, set variables in the service's Environment panel because Git excludes the local file.

| Setting | Meaning |
| --- | --- |
| NODE_ENV | development locally, production on a host. Automated tests select test. |
| PORT | Provider port or 5000. Express and Socket.IO share one HTTP listener on 0.0.0.0. |
| MONGODB_URI | Private connection string for an Atlas replica set or sharded cluster, including a dedicated database name. Required in production. |
| FRONTEND_URL | Comma-separated exact browser origins without paths or wildcards. One trailing slash is accepted. Production requires HTTPS. Default development origin is http://localhost:5173. Add http://localhost:4173 for preview. |
| SESSION_CROSS_SITE_ORIGINS | Optional comma-separated subset of FRONTEND_URL for production frontends on a different site from the API. Leave empty for local development and same-site hosting. |
| APP_ORIGIN | Legacy fallback when FRONTEND_URL is unset. |
| TRUST_PROXY_HOPS | Default 1 in production and no proxy trust locally. Set 0 for direct access. Only count proxies that reliably overwrite forwarded headers. |
| SESSION_SECRET | Reserved for deployment compatibility. The existing opaque cookie sessions use random tokens hashed in MongoDB and require no signing secret. |
| ADMIN_EMAIL, ADMIN_PASSWORD | Only for the first administrator bootstrap. Use a private 12 to 128 character password. Remove from the running service after setup. |

### Atlas and development

Use a dedicated [Atlas database](https://www.mongodb.com/docs/atlas/connect-to-cluster/) with transaction support. Restrict the database user to this database and allow the service's egress addresses. Percent-encode credentials in the connection string. Use separate environments and backups. Never point the automated browser suite at a real classroom.

```sh
npm run db:check
# On first setup of a new, configured database
npm run seed
npm run bootstrap
# On subsequent runs
npm run dev
```

The connectivity check performs an authenticated ping and topology check. The explicit seed uses upserts for the institute and stock catalogue. Bootstrap also seeds and refuses a second administrator. An existing, initialized database needs neither command for normal startup. The server never falls back to a local database after a configured connection fails.

The original local demo remains available in development with an empty MONGODB_URI. It starts a private replica set on loopback port 27187 and initializes demo data. Save the generated first-run passwords privately. Keep `.local` private and run only one demo instance at once. The local demo and tests can download MongoDB 8.0.16 on first use. Neither Docker nor a separately installed database service is required. Production uses the configured database and needs no persistent disk.

## Build, test and start

```sh
npm ci
npm run build
npm start
```

The compiled entry point is `dist/index.js`. Stop the service before running other commands in the same terminal. The server never serves the web client.

| Command | Purpose |
| --- | --- |
| npm run test | Compile, then run Jest, Node, REST, MongoDB and socket tests |
| npm run test:production | Run the compiled entry point with an isolated database, check repeat seeding, cookie flags, reconnect, recovery and duplicate submission |
| npm run test:e2e | Start the disposable API fixture on loopback port 4087 for an external Playwright runner |
| npm run benchmark | Run the local socket benchmark and write benchmark-latest.json. [Previous results](docs/BENCHMARK.md) are preserved. |

The API tests, fixture and benchmark force an ephemeral replica set. The production smoke test supplies the disposable database URI to its child processes. The contract tests compare `src/contracts/` with the reviewed SHA-256 manifest in `tests/contracts.json`, using LF-normalized text. Coordinate any intentional protocol revision with the client maintainer.

For a browser run, set a temporary, randomly generated `TICKROOM_E2E_KEY` in both the fixture and Playwright shells. Run `npm run test:e2e` here. Wait for the disposable API ready message, then invoke the client's test runner. Stop the fixture with Ctrl+C after each run. To override the defaults, use `E2E_PORT` here, the matching `E2E_BACKEND_URL` on the runner and `E2E_FRONTEND_URL` for the allowed browser origin (default http://127.0.0.1:5187).

## Deployment and health

On [Render](https://render.com/docs/web-services), use a Node web service rooted at this directory. Set the build command to `npm ci --include=dev && npm run build`, start command to `npm start`, and health check path to `/health`. Set NODE_ENV=production, MONGODB_URI and FRONTEND_URL=https://app.example.org. Use the assigned PORT. Configure a custom API domain such as https://api.example.org. Run the seed and first-admin commands once for an empty database from a trusted environment. On Railway or another Node host use the same commands, environment and health path. With a production-only install use `node dist/seed.js` or `node dist/bootstrap.js` after the build.

Run **one active service instance**. Avoid overlapping deployments while a market is active. SIGTERM and SIGINT stop the simulation, save checkpoints and disconnect. On an interrupted production run, a running checkpoint returns paused. A teacher must resume it. Ticks after the last successful checkpoint can be lost on abrupt termination. Orders, fills and portfolios use the original transactional writes and idempotency keys. [Render supports WebSocket connections](https://render.com/docs/websocket). Clients reconnect after transport loss and receive a snapshot. Do not use artificial keep-alive traffic.

GET `/health` returns 200 once connected and recovered. A listening service returns 503 while unavailable. Production startup fails closed on bad configuration or a failed database connection. A host should restart a failed service. Development retries transient Atlas connection failures every 15 seconds.

An optional Linux VPS can run `docker compose up -d --build` with the production variables. The standalone image exposes only the API and Compose binds it on loopback. A TLS reverse proxy can forward /api/ and /socket.io/ to port 5000. Preserve Origin, forward upgrades and overwrite X-Forwarded-For and X-Forwarded-Proto. Review the [Express proxy configuration](https://expressjs.com/en/guide/behind-proxies.html) and restrict direct access to the listener.

## Authentication, CORS and troubleshooting

Credentialed requests accept only configured origins. Preflights allow JSON and X-CSRF-Token. The socket handshake checks the origin, cookie, CSRF token and classroom membership. The eight-hour session cookie is HttpOnly, host-only and Secure in production. Local and same-site requests use SameSite=Strict.

The API sets and clears a `SameSite=None; Secure; HttpOnly; Partitioned` session cookie when an approved production origin is listed in `SESSION_CROSS_SITE_ORIGINS` or the browser sends `Sec-Fetch-Site: cross-site`. Browsers supporting [partitioned cookies](https://web.dev/articles/partitioned-cookies) store the session separately for each top-level site. Preserve Origin through the proxy.

For a Netlify frontend calling a Render API on a different site, set these variables on the **Render backend** so the cookie policy also works when a proxy omits Fetch Metadata. Replace the example hostname with your actual Netlify hostname. Retain any other approved origins in FRONTEND_URL. The server rejects a session origin outside that list.

```dotenv
NODE_ENV=production
FRONTEND_URL=https://your-site.netlify.app
SESSION_CROSS_SITE_ORIGINS=https://your-site.netlify.app
```

The server also recognizes [Render's built-in RENDER flag](https://render.com/docs/environment-variables) and secures cookies there even if NODE_ENV was accidentally left at development. Keep NODE_ENV set to production for the rest of the service. With the settings above the startup log should show `Render NODE_ENV=production Secure=true explicitCrossSiteOrigins=1`. This line reports only the mode, cookie security and number of explicitly configured cross-site origins. Automated test mode stays separate.

* If a Render login response shows Strict with Secure unchecked, verify the deployed commit, check the startup log and remove any development override. For a native Node service, use `npm ci --include=dev && npm run build` and `NODE_ENV=production npm start` as the build and start commands. Redeploy and inspect a fresh POST login response.
* For 403 responses, check the exact origin, cookie host, CSRF token, forwarded protocol and WebSocket upgrade headers.
* If login succeeds but the next rooms request returns 401, inspect the POST login response in the browser. For separate sites, check for SameSite=None, Secure and Partitioned. Verify the session origin setting, the deployed build and that API and socket URLs use the same host. For browsers blocking partitioned cookies, use same-site HTTPS subdomains or one reverse-proxied hostname.
* For a failed health check, check PORT, Atlas network rules, TLS, credentials and replica set support. Use `npm run db:check` with the intended environment. Avoid printing connection strings.
* For missing branding on a new database, run the explicit seed. For a suspended service, wait for recovery and have the teacher resume.

[HTTP and socket API](docs/API.md) · [Migration verification](MIGRATION.md) · [Original simulator guide](docs/README.md) · [Historical deployment checklist](docs/DEPLOYMENT.md) · [Earlier verification notes](docs/PROGRESS.md)
