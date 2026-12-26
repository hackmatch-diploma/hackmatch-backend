# HackMatch backend

Node.js / Express / TypeScript REST API with PostgreSQL and explainable team formation.
Backend owner: [Ilnur Saipiyev](https://github.com/tatarpower69).
[Shared requirements and prototype](https://github.com/hackmatch-diploma/Hackmatch).

## Implemented scope

- Participant registration, login, current user and persistent skill profiles.
- Server-side participant/organizer/judge access with event ownership and judge assignment checks.
- Event creation/editing/listing and event registration.
- Draft/ready teams, invitations, accept/decline and transactional manual moves.
- Rule-based and weighted matching, stored proposals, apply/discard and stale-state protection.
- Deadline-protected project links, judging rubrics, judge assignments, evaluations and leaderboard.
- SQL migrations, operator role command, synthetic seed, API examples, Postman and benchmark.

The implementation contract is a review draft: [API and business rules](docs/API.md).
Team agreement, independent review, shared Postman access, frontend integration and human usability testing remain external acceptance steps. Working API code alone does not complete those steps.

## Requirements

Tested locally: Windows, Node **24.20.0**, npm **11.19.0**, PostgreSQL **17.12**.
Node 24 is recorded in .nvmrc. Exact package versions and integrity are in package-lock.json.
PostgreSQL is the application's persistent store. The development test helper starts a real PostgreSQL server, not an in-memory substitute.

## Setup from a new machine

```powershell
git clone https://github.com/hackmatch-diploma/hackmatch-backend.git
cd hackmatch-backend
npm ci
Copy-Item .env.example .env
```

If using the prepared local checkout, its folder is named hackmatch-backend-demo33. Run npm commands from that folder. Do not overwrite an existing private .env.
POSIX equivalent of Copy-Item: cp .env.example .env.

Set private values in .env:

```dotenv
PORT=4000
HOST=127.0.0.1
NODE_ENV=development
CORS_ORIGIN=http://localhost:3000
DATABASE_URL=postgres://hackmatch:YOUR_PRIVATE_PASSWORD@127.0.0.1:5432/hackmatch
JWT_SECRET=YOUR_PRIVATE_RANDOM_VALUE_AT_LEAST_32_CHARACTERS
POSTGRES_PASSWORD=YOUR_PRIVATE_PASSWORD
SEED_PASSWORD=YOUR_PRIVATE_DEMO_PASSWORD
```

Replace placeholders; never commit actual values. Generate a secret locally with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

For the supplied Docker database, start Docker Desktop, then:

```powershell
docker compose up -d --wait db
npm run db:migrate
npm run db:seed -- 60
npm run dev
```

Alternatively provision PostgreSQL 17 normally, create the database/user, set DATABASE_URL, then run the same migration/seed/start commands. Docker is optional.
Seed is optional for normal use; it requires SEED_PASSWORD of 10–128 characters and is blocked in production. It creates organizer@example.test, judge@example.test, participant001@example.test ... with the private seed password. It adds a demo event and registrations; repeat runs preserve existing teams/submissions/profiles. It does not reset an event's deadlines or delete other data.

To stop the Docker database without deleting its volume: docker compose stop db.
Do not use docker compose down -v unless you deliberately want to destroy the database.

## Configuration

| Variable | Meaning |
| --- | --- |
| PORT | Defaults 4000 when absent; decimal integer 1–65535 |
| HOST | Defaults 127.0.0.1; supported bind addresses 127.0.0.1,0.0.0.0,::1,:: |
| NODE_ENV | development/test/production; defaults development |
| CORS_ORIGIN | One canonical HTTP(S) origin without path/trailing slash; defaults http://localhost:3000 |
| DATABASE_URL | PostgreSQL connection string; required in production |
| JWT_SECRET | At least 32 private characters when DATABASE_URL is configured |
| POSTGRES_PASSWORD | Docker database password |
| SEED_PASSWORD | Only for explicitly running demo seed; not used for normal account registration |

Existing process variables override .env. Invalid configuration prevents startup.
With DATABASE_URL absent in development/test, the original DEMO-33 health-only skeleton starts; business APIs are not mounted and readiness returns 503. This mode never pretends that database-backed workflows are ready.
With DATABASE_URL set, the database must be reachable and migrated before HTTP startup. Failure exits nonzero. Production has no database-free fallback.
CORS is browser policy, not authorization. localhost and127.0.0.1 are distinct origins; configure the frontend's actual origin.

## Commands

```powershell
npm run dev
npm run build
npm start
npm test
npm run typecheck
npm run check
npm run db:migrate
npm run db:seed -- 60
npm run users:set-role -- organizer@example.test organizer
npm run benchmark
```

Role provisioning is an operator-only local database command after the account exists. Public signup cannot grant organizer/judge. JWTs expire after 2 hours; every protected request reads the current database role. Logout discards the client token; there is no refresh-token/session-revocation store in this version.

For production containers, compile-time tools are absent. Apply migrations as:

```text
node dist/scripts/migrate.js
```

Then start dist/server.js. The Dockerfile binds0.0.0.0 inside the container; expose only the intended service behind a configured TLS ingress. No cloud hosting credentials or hosting service are configured by this repository.

## Verify

```powershell
curl.exe -i http://127.0.0.1:4000/api/health
curl.exe -i http://127.0.0.1:4000/api/ready
```

Health returns 200 and {"status":"ok"}; ready returns 200 and {"status":"ready"} only with a reachable configured database. Unknown routes use JSON 404; unexpected errors use safe JSON 500. JSON input is limited to100 KB.

Tests cover HTTP/configuration/startup, PostgreSQL migrations, auth, ownership, profiles, registration, invitations/concurrent acceptance, matching proposal transactions, deadlines, judging and seed repeatability.
By default the test helper uses temporary isolated PostgreSQL clusters. On Windows it copies bundled test binaries to an ASCII temporary path because initdb cannot re-execute reliably through a non-ASCII binary path. Temporary clusters are stopped, with files retained under the OS temporary directory for debugging. It does not modify an installed production database.
Alternatively set TEST_DATABASE_URL to a disposable PostgreSQL instance. Tests create an isolated randomly named schema, then remove only that schema. Never point tests at a production system.

## Troubleshoot a local 404

Use the same base URL in Postman or Insomnia: `http://127.0.0.1:4000/api` when `PORT=4000`. Append the path once. A browser address bar sends GET, so use `POST /api/auth/login` from an HTTP client for login.

Start with these requests:

| Request | Expected result | If it differs |
| --- | --- | --- |
| `GET /api/health` | 200, `{"status":"ok"}` | Check the backend process, host, port and `/api` prefix. |
| `GET /api/ready` | 200, `{"status":"ready"}` | `503 DATABASE_NOT_CONFIGURED` means the server started without `DATABASE_URL`. Fill `DATABASE_URL` and `JWT_SECRET` in the backend's `.env`, start PostgreSQL, run `npm run db:migrate`, then restart the server. |
| `GET /api/events` | 200 and a JSON array, empty on a fresh database | If ready is 200 but this gives 404, compare the method and full URL against the [endpoint index](docs/API.md#endpoint-index). |

In health-only mode, business routes such as `/api/events` and `/api/auth/login` return 404. For Insomnia, set your environment URL to the base URL above or paste the full URL directly. Check the resolved URL before sending a request.

## API and Postman

[Endpoint index, all request/response examples, permission rules and unresolved review decisions](docs/API.md).
Import postman/HackMatch.postman_collection.json and postman/local.postman_environment.json. Fill private password/token and created resource IDs locally. Exported environment values contain no active secrets. Sharing a local JSON file is not proof that everyone has access to a hosted workspace.

For Insomnia, import insomnia/HackMatch.insomnia.json, then fill `email` and `password` in the base environment. Login and register save the token automatically.

For the Next.js frontend, see the [local API configuration and browser checks](docs/API.md#frontend-and-postman-handoff).

## Matching evaluation

npm run benchmark records 270 synthetic runs: 30 seeds,30/60/100 profiles, baseline/weighted/random comparators. Output benchmark-results.json includes the revision, hardware, parameters, times, constraint violations, duplicates, unassigned counts and role/skill measures. Random violations are reported, not removed from results.
Generator and the default dataset are versioned. [Algorithm definitions](docs/MATCHING.md).
Synthetic preference scores do not demonstrate better human collaboration. Manual allocation and consented usability trials remain the team's separate evaluation work.

## Structure and integrity

src/app.ts and server.ts separate app construction/startup.
src/api.ts validates HTTP input, checks event permissions and calls transactional logic.
src/db.ts and migrations/ implement PostgreSQL access and versioned schema.
src/matching.ts is the pure matching module; src/dataset.ts is deterministic synthetic data.
src/scripts/ contains operator, migration, seed and benchmark commands.

All writes to event-scoped team/proposal/judging state serialize on the event row. Database keys prevent duplicate registration/membership and cross-event references. Profile changes also acquire registered-event locks. Raw SQL is parameterized.
No submitted code is fetched or executed. Repository/demo links are stored only.

## Known boundaries

Business rules in API.md need team confirmation; contract cards43/47 currently duplicate one another. Human acceptance, actual shared-workspace access and independent review are not fabricated. GitHub publication is source delivery, not a running hosted API.
There is no password recovery, account-email verification, refresh tokens, external invitation email, public results publication or announcement/schedule module. These were not implemented implicitly as extras to the listed backend tickets. Production ingress, backup/restore rehearsal and operational monitoring require the deployment environment.
The process-wide authentication limiter is a basic development guard (100 requests/minute); use an appropriate ingress/IP limiter for production.

## Dependencies and licenses

Runtime packages: Express/cors/pg/zod/jsonwebtoken (MIT), dotenv (BSD-2-Clause). Development packages include TypeScript (Apache-2.0), Vitest/Supertest/tsx/type packages and embedded-postgres (MIT); upstream PostgreSQL binaries carry their bundled notices. Exact direct/transitive versions are in the lockfile. No license for the project's own source is invented by this change.

## Review and traceability

DEMO-29/30: PostgreSQL and schema;31: auth;32: events;33: HTTP skeleton;34: teams/invitations;41: profiles/registration/RBAC/matching;42: moves/submission/judging/results/seed/docs;44/45: matching proposals.
Source publication and passing checks do not replace the reviewed pull request and merge required by task acceptance. QA48–53 and contract43/47 remain owned by their recorded assignees.
