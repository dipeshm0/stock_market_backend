> Historical record from before the split. Use the [current service guide](../README.md) for commands, environments, deployment and restart behavior.

# Single-institute deployment

Each installation has its own environment, DNS name, TLS certificate, MongoDB database and administrator. No billing service or external trading connection is required.

## MongoDB Atlas

1. Create a dedicated Atlas deployment supporting multi-document transactions. Create a database user scoped to readWrite on one application database. Restrict the Atlas project IP access list to the backend's egress IP or configure private networking. See the [Atlas connection guide](https://www.mongodb.com/docs/atlas/connect-to-cluster/) and [Node driver transactions guide](https://www.mongodb.com/docs/drivers/node/current/fundamentals/transactions/).
2. Set MONGODB_URI on the backend with the database name included. Use the Atlas connection string, percent-encoded credentials and retryWrites=true with majority writes. Store the connection string in the deployment secret manager. Keep it out of frontend environment variables and build arguments.
3. Use a blank dedicated database. The app creates collections and indexes at startup. If operations provision indexes separately, grant appropriate temporary migration permissions. Check the replica set and index creation before admitting users.
4. Schedule encrypted backups and practice a restoration into an isolated database. Keep ledger, reports, completed runs, account resets and trade data according to institute retention policy. Sessions and reset tokens expire via TTL.

## Docker and Nginx

Use Docker Desktop in Linux container mode or Docker Engine with Compose. Copy deploy/.env.example to the project root as .env. Fill in MONGODB_URI and the exact HTTPS APP_ORIGIN without trailing slash. The default binding is loopback on port 8443. Supply a matching trusted certificate chain and private key in deploy/tls/fullchain.pem and deploy/tls/privkey.pem. Restrict file permissions. The certificate files are mounted read-only and excluded from the image.

```powershell
docker compose config --quiet
docker compose build
```

For first installation, inject ADMIN_EMAIL and ADMIN_PASSWORD through the invoking process environment for one command. Choose a unique password of 12–128 characters. The bootstrap refuses an existing administrator and seeds the catalogue. Clear bootstrap values immediately afterwards.

```powershell
docker compose run --rm -e ADMIN_EMAIL -e ADMIN_PASSWORD api node backend/dist/backend/src/bootstrap.js
docker compose up -d
docker compose ps
```

The API is private to Compose. Nginx terminates TLS, forwards the original Origin and WebSocket upgrades, resets proxy headers and serves the React router fallback. Only enable an external bind address after release approval. To stop, run `docker compose down`. To update, back up data, end active sessions, rebuild, recreate the services and verify login and a practice order. Keep previous images for rollback. Never use a test database for a live installation.

## Windows development with Atlas

Keep NODE_ENV=development and APP_ORIGIN=http://127.0.0.1:5173 in the root .env and point MONGODB_URI at a separate development database. Set ADMIN_EMAIL and ADMIN_PASSWORD securely in the terminal, run `npm run bootstrap` once, clear both and run `npm run dev`. A configured database never gets generated demo users. The default no-URI local replica set is bound to loopback without database authentication and intended for a trusted workstation only.

## Release checklist

- [ ] Verify the institute's own Atlas account, IP rules, TLS, backups, recovery time, index permissions and database separation.
- [ ] Provision the first administrator once. Verify password changes, time-limited recovery, identity verification and session revocation.
- [ ] Check login, enrollments, access boundaries and teacher/student sessions from different browser profiles and the intended classroom network.
- [ ] Review cookies, Origin checks, proxy trust, rate limits behind shared campus NAT and outbound network rules. Consult [OWASP session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) and [password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).
- [ ] Review dependencies, infrastructure, browser accessibility, audit coverage, local privacy obligations, retention and acceptable classroom use with the institute.
- [ ] Retain TradingView attribution on the public login page and the chart library license. Review other package notices and terms for distribution.
- [ ] Test report pagination, printing, CSV import and export with realistic sizes. Run sustained load with trading, concurrent lessons, slow clients, reconnects, restarts and Atlas latency.
- [ ] Set up uptime, database latency, disk, checkpoint failures and event-loop lag alerts. Record the release, verify deployment permissions and obtain approval before public access.

## Process model

Use a single Node replica. A per-classroom queue serializes actions and market work. Timers advance the simulation in quarter-second model steps and broadcast at the configured interval. Checkpoints, chart deltas and financial writes are grouped into transactions. A clean shutdown saves active engines. An abrupt termination may roll back uncheckpointed price changes. Recovery resumes from persisted simulation time without adding wall-clock downtime.

Adding web replicas requires a leader lease with fencing per simulation, durable command routing, cross-process account and session invalidation, shared sequence recovery, distributed rate limiting, and a Socket.IO adapter with a common broadcast transport. A shared database alone cannot prevent competing price authorities.