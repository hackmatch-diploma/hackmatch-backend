# HackMatch backend

Express and TypeScript HTTP skeleton for [DEMO-33](https://hackmatch.youtrack.cloud/issue/DEMO-33/Initialize-backend-skeleton).
Shared requirements and architecture live in [Hackmatch](https://github.com/hackmatch-diploma/Hackmatch).
Backend responsibility: Ilnur Saipiyev ([tatarpower69](https://github.com/tatarpower69)).

This version provides a health endpoint, environment validation, frontend CORS configuration and JSON errors.
Database integration, authentication and business APIs belong to subsequent tasks. PostgreSQL and Docker are not needed for this version.

## Requirements

Verified on Windows with **Node.js 24.20.0** and **npm 11.19.0**. Use the Node 24 LTS line compatible with the `engines` field.
The exact tested Node version is also recorded in `.nvmrc`. These versions are implementation choices; the project proposal specifies the technology stack without pinning versions.

Install Node from [nodejs.org](https://nodejs.org/en/download), then check:

```powershell
node --version
npm --version
```

## Install

Repository URL: `https://github.com/hackmatch-diploma/hackmatch-backend.git`.
After the task branch has been published:

```powershell
git clone --branch codex/DEMO-33-backend-skeleton https://github.com/hackmatch-diploma/hackmatch-backend.git
cd hackmatch-backend
npm ci
Copy-Item .env.example .env
```

For the current local-only delivery, open the prepared `hackmatch-backend-demo33` checkout and run the last two commands there.
The remote repository was empty when work began; cloning the task branch will work only after publication.
Run all npm commands from the checkout root, where `package.json` is located.

On a POSIX shell, use `cp .env.example .env` instead of `Copy-Item`.
The `.env` file is optional. Existing process environment variables take precedence over `.env`.

## Configuration

| Variable | Default when absent | Valid values |
| --- | --- | --- |
| `PORT` | `4000` | Decimal integer from 1 to 65535; surrounding whitespace is trimmed |
| `NODE_ENV` | `development` | `development`, `test`, `production` |
| `CORS_ORIGIN` | `http://localhost:3000` | One canonical HTTP(S) origin, with no credentials, path, query, fragment or trailing slash |

Blank variables are invalid, rather than replaced with defaults.
Examples of valid origins: `http://localhost:3000`, `https://frontend.example`.
`http://127.0.0.1:3000` and `http://localhost:3000` are different origins.
Configuration is checked before opening the HTTP listener. Errors name the invalid fields without echoing their values.

## Run

Development, with restart on source changes:

```powershell
npm run dev
```

Compiled application:

```powershell
npm run build
npm start
```

The server listens on **127.0.0.1**, for local development, and prints the chosen URL.
It does not expose the API on the local network. Stop it with Ctrl+C.
`NODE_ENV=production` selects the environment; it does not turn this skeleton into a deployed or fully secured product.

In another PowerShell terminal:

```powershell
Invoke-RestMethod http://127.0.0.1:4000/api/health
curl.exe -i http://127.0.0.1:4000/api/health
curl.exe -i http://127.0.0.1:4000/missing
```

Health response: HTTP 200, `Content-Type: application/json`, body:

```json
{"status":"ok"}
```

Health confirms that this HTTP application responds. It does not test a database or the rest of HackMatch.
There is no request body or authentication for this endpoint. Express also supplies its standard HEAD response for this GET route.

## Errors

All errors handled by the application use this shape:

```json
{"error":{"code":"NOT_FOUND","message":"Route not found"}}
```

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | `INVALID_JSON` | Request body contains malformed JSON |
| 404 | `NOT_FOUND` | Unknown route or unsupported method |
| 413 | `PAYLOAD_TOO_LARGE` | JSON body exceeds 100 KB |
| 500 | `INTERNAL_ERROR` | Unexpected server error; response contains no exception details or stack trace |

JSON parsing runs before routing. Consequently malformed JSON receives 400 even on a missing route; valid JSON on a missing route receives 404.
There is no public diagnostic endpoint that deliberately raises 500. Tests mount the same error handler on a separate test application to verify failures.

## CORS

Only requests whose `Origin` exactly equals `CORS_ORIGIN` receive an `Access-Control-Allow-Origin` header.
The allowed frontend's preflight receives HTTP 204 and the corresponding CORS headers.
Other origins receive no `Access-Control-*` headers; their preflight falls through to JSON 404.
Requests without `Origin`, such as curl or server-to-server requests, work normally without CORS headers.
CORS controls browser access to a response; it is not authentication and does not prevent direct HTTP requests.

```powershell
curl.exe -i -H "Origin: http://localhost:3000" http://127.0.0.1:4000/api/health
curl.exe -i -X OPTIONS -H "Origin: http://localhost:3000" -H "Access-Control-Request-Method: GET" http://127.0.0.1:4000/api/health
curl.exe -i -H "Origin: https://other.example" http://127.0.0.1:4000/api/health
```

## Checks

```powershell
npm test
npm run typecheck
npm run check
```

`check` performs strict type checking of source and tests, compiles the application, then runs Vitest.
Supertest tests exercise real Express middleware without a persistent listening server or external services.
The startup integration tests also spawn the actual entry point on isolated local ports.
Development and compiled npm scripts are checked separately in the delivery acceptance report.

## Structure

```text
src/app.ts       Application construction; importing it does not open a port
src/server.ts    .env loading, validated startup and shutdown
src/config.ts    Environment parsing and validation
src/errors.ts    JSON 404 and safe error middleware
tests/           API, configuration and process-startup tests
```

## Troubleshooting

- **PORT is already in use:** stop your other instance, or choose another `PORT` in `.env`.
- **Invalid configuration:** correct the field named in the message. Values such as `PORT=abc`, `PORT=0`, blank variables and origins with trailing slashes are rejected.
- **Node/npm incompatibility:** install the tested versions above and rerun `npm ci`.
- **PowerShell prevents npm.ps1 execution:** use `npm.cmd` in place of `npm`; changing the machine's execution policy is unnecessary.
- **Missing dist/server.js:** run `npm run build` before `npm start`.
- **Browser cannot read the response:** verify the frontend's exact origin and `CORS_ORIGIN`; do not use `*` as a workaround.

## Dependencies and licenses

Direct runtime dependencies are Express (MIT), cors (MIT) and dotenv (BSD-2-Clause).
Direct development dependencies are TypeScript (Apache-2.0), tsx (MIT), Vitest (MIT), Supertest (MIT) and their listed type packages (MIT).
Versions are pinned in `package.json`, and transitive versions/integrity are fixed in `package-lock.json`.
Dependency license texts remain with the installed packages. No license for this repository's own code is assigned by this task; the team must choose one separately.

## Scope and review

DEMO-33 ends at the HTTP skeleton. DEMO-29/30 cover PostgreSQL setup/schema, and other tickets cover auth, roles and business APIs.
Passing local checks satisfies the technical portion of DEMO-33. Acceptance criterion 11 additionally requires a pull request reviewed by Elkham or Alisher and merged into `main`.
That external criterion remains pending while this work is local-only.
The repository's initial base-branch setup must be agreed before publishing the first PR; no direct push to `main` is assumed.
