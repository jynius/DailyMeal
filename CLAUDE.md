# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

DailyMeal is a meal-logging / restaurant-sharing social app (Korean UI; most docs and comments are in Korean). Three independent npm projects live in one repo — there is no npm workspace, each has its own `package.json` and lockfile:

- `frontend/` — Next.js 15 App Router, React 18, TypeScript, Tailwind 3, TanStack Query, Zustand, Socket.IO client (port 3000)
- `backend/` — NestJS 11, TypeORM + PostgreSQL 16, JWT/Passport, Socket.IO, Multer (port 8000, all routes under `/api`)
- `app/` — Expo SDK 54 React Native shell that is essentially a WebView around the web frontend

## Commands

Root (Node >= 20):

```bash
npm run install:all     # installs root, frontend, backend, app
npm run dev             # backend (nest --watch) + frontend (next dev) via concurrently
npm run dev:pm2         # same via PM2 using ecosystem.dev.config.js (logs in ./logs)
npm run build:all       # frontend + backend production builds
npm run lint:all        # eslint in frontend and backend
npm run stop            # stop PM2 processes (bin/stop-pm2.sh)
```

Backend (`cd backend`):

```bash
npm run start:dev                         # watch mode
npm run lint                              # eslint --fix
npm test                                  # jest, rootDir=src, *.spec.ts
npx jest src/path/to/file.spec.ts         # single test file
npx jest -t "test name"                   # single test by name
npm run test:e2e                          # test/jest-e2e.json
npm run migration:generate -- src/db/migrations/Name
npm run migration:run
```

Frontend (`cd frontend`): `npm run dev`, `npm run build`, `npm run start` (requires a prior `build` — "Could not find production build" otherwise), `npm run lint`. There is no frontend test suite.

Mobile (`cd app`): `npm start` (Expo), `npm run build:android:preview|production` (EAS).

Swagger is at `http://localhost:8000/api-docs` only when `ENABLE_SWAGGER=true`.

## Architecture

### Backend

- `src/app.module.ts` wires feature modules: `auth`, `users`, `meal-records`, `friends`, `share`, `restaurants`, `realtime`, `email`, plus `common/crypto`. Each follows module/controller/service; DTOs are centralized in `src/dto/`, entities in `src/entities/`.
- `data-source.ts` (at backend root, outside `src/`) is the single TypeORM config used by both the Nest app and the TypeORM CLI. **New entities must be added to its `entities` array.** `synchronize` is on whenever `NODE_ENV !== 'production'`, so dev schema changes apply automatically; production needs migrations. Because `data-source.ts` sits outside `src/`, the build emits to `dist/src/main.js` (that's what the prod PM2 config runs).
- Config: use the custom `src/config/config.service.ts` (`ConfigService.get`) rather than `process.env` in services; it validates required config at boot (DB_*, `JWT_SECRET`, `ENCRYPTION_KEY`, upload settings `UPLOAD_DIR`, `UPLOAD_MAX_FILE_SIZE`, `UPLOAD_MAX_FILES`). Code that must run at module-import time uses `requireEnv()` from `src/config/load-secrets.ts` — never a hardcoded fallback secret.
- `main.ts` sets global prefix `api`, a strict `ValidationPipe` (`whitelist` + `forbidNonWhitelisted` — unknown DTO fields cause 400s), and CORS from `CORS_ORIGINS`.
- Uploads: `common/upload.utils.ts` builds sharded paths (`meals/YYYY/MM/DD/...`, `profiles/<hash>/...`); files are served by `ServeStaticModule` at `/uploads` (outside the `/api` prefix). See `docs/backend/UPLOAD_PATH_REFACTORING.md`.
- Share links: `share.service.ts` uses `common/crypto.service.ts` (AES-256-CBC) to produce share IDs; public share pages track views via `ShareTracking`.
- Realtime: `realtime/realtime.gateway.ts` — clients emit `userAuth` / `joinRoom` / `leaveRoom`; server broadcasts `newMeal`, `newRestaurant`, `likeUpdate`, `newComment`, `notification`, `userCount`. Other services push events through `realtime.service.ts`.

### Frontend

- Route groups in `src/app/`: `(auth)` login/signup/reset, `(main)` tabbed pages with bottom nav, `(detail)` add/meal/restaurant detail pages, `(public)` share/privacy/terms.
- **All HTTP goes through `src/lib/api/`** (`apiRequest` in `client.ts`) — never raw `fetch`. It attaches the JWT, handles 401/403 by clearing the token and redirecting to `/login`, applies timeouts, and feeds the `/api-monitor` page. To add an endpoint: backend controller → function in `src/lib/api/<module>.ts` → export from `index.ts`. See `src/lib/api/README.md`.
- Auth token is stored in **both** localStorage and a `token` cookie (`lib/api/token.ts`); `src/middleware.ts` reads the cookie to gate non-public routes. When adding a public route, update `publicPaths` in the middleware.
- Global state via React contexts in `src/contexts/` (auth, location, socket). The socket connects after authentication.
- Env vars come from `src/lib/constants.ts` (`APP_CONFIG`), fed by `NEXT_PUBLIC_API_URL` (`http://localhost:8000/api` in dev, `/api` in prod), `NEXT_PUBLIC_SERVER_URL`, `NEXT_PUBLIC_LOG_LEVEL`. Image URLs from the backend go through `transformImageUrl` / `lib/image-loader.ts`.
- Use `lib/logger.ts` instead of `console.*` (see `docs/frontend/LOGGER_README.md`).
- Kakao integrations: map (`components/kakao-map.tsx`, `hooks/use-kakao-map.ts`), Local place search (`lib/kakao-local.ts`), and KakaoTalk share (`lib/kakao-share.ts`, `lib/kakao-sdk-loader.ts`). See `docs/features/KAKAO_*.md`.
- UI primitives in `components/ui/` (Radix + Tailwind).
- Both `next.config.js` and `next.config.ts` exist; Next.js loads `next.config.js` first, so that is the effective config. Keep them in mind when changing image domains or build options.

### Mobile app

`app/App.js` loads the web frontend in a WebView (`extra.webUrl` in dev, production URL otherwise) and handles deep links. Native features are bridged with `postMessage`: the web sends `{type: 'pickImage' | 'takePhoto', ...}`, the app runs the Expo API and posts the result back. `frontend/src/lib/webview-utils.ts` is the web side of that bridge.

## Operations: what goes in git vs. local

This repo is also where web deployment, production server operations, and mobile app releases are managed. Full map: `docs/operations/README.md`.

- **Git** holds reproducible procedures and templates only: workflows, `bin/` scripts, `ecosystem*.config.js`, proxy configs, `*.example` env files, runbooks, store listing docs.
- **Local only** (gitignored): `.local/` (server inventory, secrets map, env backups, app signing files, DB dumps, release-note drafts) and `CLAUDE.local.md`. Real secrets live in `.env` files, AWS Secrets Manager, GitHub Secrets, or EAS credentials.
- Never copy real IPs, account IDs, passwords, or keys into tracked files; use placeholders like `<EC2_HOST>` in `docs/`.
- Production server actions (SSH, pm2, nginx, DB changes) and EAS builds/store submissions need explicit confirmation before running.

## Deployment

- CI/CD: `.github/workflows/deploy.yml`. PRs and pushes run backend tests/build and the frontend build; push to `prod` deploys production, push to `dev` deploys staging only when `vars.STAGING_EC2_HOST` is set; manual dispatch can deploy either and optionally run migrations.
- Deploy jobs rsync the source and run `bin/deploy.sh` on the server, which builds once there (NEXT_PUBLIC_* values come from the server's `frontend/.env.production`), builds the frontend into `.next-build` then swaps it, does `pm2 startOrReload`, checks `GET /api/health`, and rolls back to `dist.prev`/`.next.prev` on failure. Migrations only run with `--migrate`.
- Backend requires `JWT_SECRET` and `ENCRYPTION_KEY` with no fallback; Secrets Manager values are injected into `process.env` before `AppModule` is imported (`src/config/load-secrets.ts`, `main.ts`). Keep it that way: modules read env at import time.
- `frontend/next.config.js` (the effective config) honors `NEXT_BUILD_DIR` for the swap build.
- Details and GitHub variable names: `docs/operations/README.md`.

## Docs

`docs/` holds all design notes and past fix write-ups (`docs/fixes/` is useful when debugging recurring issues like JWT, Socket.IO behind Nginx, image paths, WebView navigation). `docs/features/SCENARIOS.md` describes the user flows, and `docs/features/TWO_PHASE_MEAL_SYSTEM.md` covers the core "photo first, evaluate later" meal flow.
