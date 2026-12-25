# SweptMind

A GTD-inspired to-do list (lists, steps, tags, due dates and recurrence, places, sharing, calendar
sync). It runs as a web app / PWA at [sweptmind.com](https://sweptmind.com), with an Android and a
macOS wrapper and a command-line client.

`CLAUDE.md` is the detailed, maintained description of the project (architecture decisions, DB
schema, release and deployment steps). This file is the short version.

## Stack

- **Next.js 16** (App Router, Turbopack), React 19, TypeScript
- **Tailwind CSS v4**, shadcn/ui, Lucide icons, dnd-kit
- **GraphQL:** GraphQL Yoga + Pothos on the server, Apollo Client v4 in the browser
- **PostgreSQL 16** through Drizzle ORM
- **Auth.js v5** with JWT sessions – Google and e-mail + password
- **Zod v4** for validation, **Vitest** for unit tests, **Playwright** for e2e
- **Serwist** service worker (PWA, offline cache and mutation queue), Web Push and FCM
- **Capacitor 8** (Android, iOS), **Electron** (macOS)

## Local setup

Requires Node 24 (`.nvmrc`), Yarn 4 (via `corepack enable`) and Docker.

```bash
docker compose up -d     # PostgreSQL 16 on 127.0.0.1:5432, database "sweptmind"
yarn install
# create .env.local (see below)
yarn db:push             # create the tables
yarn db:seed             # optional test data (refuses to run against a non-local database)
yarn dev                 # http://localhost:3006
```

### `.env.local`

Required:

- `DATABASE_URL`
- `AUTH_SECRET` (at least 32 characters)
- `AUTH_URL` (locally `http://localhost:3006`)

Optional – the feature is simply off without them:

| Variables                                                           | Feature                                                 |
| ------------------------------------------------------------------- | ------------------------------------------------------- |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`                              | Google sign-in, Google Calendar sync                    |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Web Push                                            |
| `FIREBASE_SERVICE_ACCOUNT`                                          | Push to the native apps (FCM)                           |
| `CRON_SECRET`                                                       | Cron endpoints (they answer 401 without it)             |
| `UCTARNA_URL`, `UCTARNA_API_KEY`, `UCTARNA_WEBHOOK_SECRET`          | Premium purchases and donations                         |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`                        | Legacy Stripe subscriptions only                        |
| `UPLOADS_PATH`                                                      | Attachment storage (default `/opt/sweptmind-uploads`)   |
| `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`                          | AI task analysis (any OpenAI-compatible endpoint)       |

## Commands

```bash
yarn dev            # dev server on port 3006
yarn build          # production build
yarn check          # lint + format:check + typecheck + test (what CI runs, plus a build)
yarn lint           # ESLint
yarn format:check   # Prettier
yarn typecheck      # tsc --noEmit
yarn test           # Vitest
yarn test:e2e       # Playwright (starts the dev server itself)
yarn db:push        # push the Drizzle schema to the database
yarn db:generate    # generate SQL migrations
yarn db:studio      # Drizzle Studio
yarn db:seed        # seed test data
```

After any change in `src/server/db/schema/` run `yarn db:push`.

## Architecture

```
src/
├── domain/           pure TypeScript, no framework imports
│   ├── entities/       types and DTOs
│   ├── repositories/   repository interfaces
│   ├── ports/          interfaces of outside services (file storage, LLM, push, calendar, payments)
│   └── services/       use cases – all business logic
├── infrastructure/   Drizzle repositories, implementations of the ports, container.ts (composition root)
├── server/           db/ (Drizzle client and schema), graphql/ (Pothos schema, context), caldav/
├── app/              Next.js routes: (auth), (app), public pages, api/
├── components/       React components (ui/ = shadcn primitives)
├── graphql/shared/   GraphQL operations shared between components
├── hooks/, lib/      client hooks; auth, Apollo setup, i18n, helpers
packages/
├── cli/                 sweptmind-cli (npm)
├── native-bridge/       ports and adapters for native features (push, location, contacts)
└── capacitor-geofence/  Capacitor geofencing plugin
apps/
├── mobile/           Capacitor shell (the Android project is versioned)
└── desktop/          Electron shell for macOS
```

- GraphQL resolvers only delegate to domain services; services get their repositories and ports
  from `src/infrastructure/container.ts`.
- The client writes its operations inline with `gql` (there is no GraphQL codegen) and works
  offline: the Apollo cache is persisted in IndexedDB and mutations made offline are queued.
- Smart lists (Planned, …) are filtered queries, not rows in the database.
- The UI is translated into cs, en, de, it, fr and es with a small in-house i18n layer
  (`src/lib/i18n`).
- Besides GraphQL the server exposes a CalDAV endpoint and an iCal feed, Google Calendar sync,
  push notifications and file attachments under `src/app/api/`.

## Payments

Premium is a prepaid period (month or year). Payments go through **Účtárna**, a separate in-house
service: SweptMind creates a payment request there and shows the user a QR code, bank details and
a card link; Účtárna reports the payment back through a signed webhook
(`/api/payments/webhook`). Donations use the same flow and unlock nothing. Stripe remains only for
subscriptions created earlier – new ones are not created. The native apps offer neither purchases
nor donations (store rules).

## Native apps and CLI

Each is released by pushing a tag; the workflow checks that the tag matches the version in the
source.

| What                                 | Where                | Tag               | Workflow                                |
| ------------------------------------ | -------------------- | ----------------- | --------------------------------------- |
| Android app (APK + AAB, Google Play) | `apps/mobile`        | `android-vX.Y.Z`  | `.github/workflows/android-release.yml` |
| macOS app (`.dmg`)                   | `apps/desktop`       | `desktop-vX.Y.Z`  | `.github/workflows/desktop.yml`         |
| `sweptmind-cli` on npm (`sm`)        | `packages/cli`       | `cli-vX.Y.Z`      | `.github/workflows/publish-cli.yml`     |

Both apps are shells that load sweptmind.com. `.github/workflows/android.yml` builds a debug APK
whenever the Android sources change, and `ci.yml` runs the checks and a build. The CLI is documented in
[`packages/cli/README.md`](packages/cli/README.md). The exact release steps are in `CLAUDE.md`.

## Deployment

Production is a standalone Next.js build on a VPS behind Caddy, run by pm2, with PostgreSQL on the
same machine and systemd timers for the cron jobs. The deploy command and the server details are in
`CLAUDE.md`, section „Deployment“.
