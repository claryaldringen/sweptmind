# SweptMind

GTD-inspirovaná todo list aplikace (MVP klon Microsoft Todo). Později: Týdenní přehled, Kontexty, Někdy/Možná.

## Komunikace

Komunikuj se mnou vždy v češtině a tykej mi, jako kdybych byl tvůj kolega. Já jsem Martin.

## Stack

- **Framework:** Next.js 16 (App Router, Turbopack)
- **UI:** Tailwind CSS v4 + shadcn/ui + Lucide icons
- **ORM:** Drizzle ORM (PostgreSQL)
- **Auth:** Auth.js v5 (JWT strategie) — Google, Facebook, Credentials
- **GraphQL:** GraphQL Yoga + Pothos (schema builder) + Apollo Client v4
- **DnD:** @dnd-kit/core + @dnd-kit/sortable
- **Validace:** Zod v4
- **Testy:** Vitest (unit testy domain services)
- **Nativní:** Capacitor 8 (iOS + Android, cílí na Android 16 / API 36, build Java 21), Electron (macOS), Firebase Admin SDK (FCM/APNs)

## Příkazy

```bash
yarn dev                  # Spustit dev server (Turbopack)
yarn build                # Produkční build
yarn lint                 # ESLint kontrola
yarn format:check         # Prettier kontrola formátování
yarn typecheck            # TypeScript kontrola typů
yarn test                 # Spustit testy (Vitest)
yarn check                # Spustit vše: lint + format + typecheck + test
yarn db:push              # Pushnutí Drizzle schématu do DB
yarn db:generate          # Generování SQL migrací
yarn db:seed              # Seedování testovacích dat (tsx scripts/seed.ts)
yarn db:studio            # Drizzle Studio GUI
yarn codegen              # Generování GraphQL TypeScript typů
docker compose up -d      # Spustit lokální PostgreSQL

# Mobile (Capacitor)
cd apps/mobile && npx cap sync android    # Sync web → Android
cd apps/mobile && npx cap sync ios        # Sync web → iOS
cd apps/mobile && npx cap open android    # Otevřít v Android Studio
cd apps/mobile && npx cap open ios        # Otevřít v Xcode
# Debug APK sestavuje CI (.github/workflows/android.yml) → artefakt „sweptmind-debug-apk“ u běhu workflow (ověřuje i sestavení AAB)
# Vydání Android aplikace: zvednout versionCode + versionName v apps/mobile/android/app/build.gradle, commit, push, pak
# git tag android-vX.Y.Z && git push origin android-vX.Y.Z   # .github/workflows/android-release.yml → GitHub Release se SweptMind.apk + SweptMind.aab
# Release APK i AAB podepisuje klíč ze secretů ANDROID_RELEASE_KEYSTORE(_PASSWORD) – stejný klíč je nutný pro každou další verzi (i Google Play)
# Google Play: SweptMind.aab je balíček pro Play Console; v Play Console je stejný klíč nahraný jako app signing key, takže verze z GitHubu a z Play jdou přes sebe aktualizovat
# Se secretem PLAY_SERVICE_ACCOUNT_JSON workflow nahraje AAB do interního testování (status podle proměnné repa PLAY_RELEASE_STATUS, default draft; první AAB se nahrává ručně)
# Nastavení v prohlížeči na Androidu nabídne nejnovější APK přes /api/app-downloads
# Ikony a úvodní obrazovky Android aplikace: node scripts/generate-android-icons.mjs (blesk jako u PWA ikon)

# Desktop (Electron)
cd apps/desktop && yarn dev               # Dev mode (macOS)
cd apps/desktop && yarn build             # Build .dmg (universal, ad-hoc podpis – bez Apple Developer ID)
# Vydání pro Mac: zvednout "version" v apps/desktop/package.json, commit, push, pak
# git tag desktop-vX.Y.Z && git push origin desktop-vX.Y.Z   # .github/workflows/desktop.yml → GitHub Release
# Nastavení v prohlížeči na Macu odkazuje na releases/latest/download/SweptMind.dmg

# CLI (npm balíček sweptmind-cli) – vydání přes GitHub Actions (npm Trusted Publishing, bez tokenu)
# 1. zvednout "version" v packages/cli/package.json, commit, push
# 2. git tag cli-vX.Y.Z && git push origin cli-vX.Y.Z   # spustí .github/workflows/publish-cli.yml
```

## Struktura projektu

```
apps/
├── mobile/                # Capacitor (iOS + Android) — WebView shell
│   ├── capacitor.config.ts
│   ├── android/           # Android projekt (verzovaný – nativní úpravy, AppInfo plugin, FCM meta-data)
│   └── ios/               # Auto-generated (gitignored)
├── desktop/               # Electron (macOS) — Dock persistence
│   ├── src/main.ts        # Main process
│   └── src/preload.ts     # electronAPI marker
packages/
└── native-bridge/         # Port/adapter pattern pro nativní funkce
    ├── src/ports/          # PushPort, LocationPort interfaces
    ├── src/adapters/web/   # Web Push, Geolocation API
    └── src/adapters/capacitor/  # FCM/APNs, Background Geolocation
src/
├── app/
│   ├── (auth)/           # Přihlášení, Registrace stránky
│   ├── (app)/            # Autentizované cesty (Plánované, Seznamy, Nastavení)
│   └── api/
│       ├── auth/         # Auth.js route handler
│       └── graphql/      # GraphQL Yoga endpoint
├── domain/                # Čistý TypeScript — žádné framework importy
│   ├── entities/          # Task, Step, List, ListGroup, User + DTO typy
│   ├── repositories/      # Port interfaces (ITaskRepository, IListRepository, ...)
│   └── services/          # Use cases — veškerá business logika
├── infrastructure/
│   ├── persistence/       # Drizzle implementace repository
│   └── container.ts       # Composition root: repos → services
├── server/
│   ├── db/
│   │   ├── index.ts       # Drizzle klient (node-postgres)
│   │   └── schema/        # auth.ts, lists.ts, tasks.ts, relations.ts
│   └── graphql/
│       ├── builder.ts     # Pothos SchemaBuilder (scope-auth plugin)
│       ├── schema.ts      # Finální sestavení schématu
│       ├── context.ts     # GraphQL kontext (services + userId)
│       └── types/         # refs.ts, user.ts, task.ts, step.ts, list.ts, list-group.ts, register.ts
├── lib/
│   ├── auth.ts            # Auth.js v5 konfigurace
│   ├── apollo/            # Apollo Client nastavení (client.ts, rsc-client.ts, provider.tsx)
│   ├── i18n/              # Lokalizace (cs/en/de/it/fr/es slovníky, typy, provider)
│   ├── utils.ts           # cn() helper
│   └── validators.ts      # Zod schémata
├── components/
│   ├── ui/                # shadcn/ui primitivy
│   ├── layout/            # sidebar, user-menu
│   ├── tasks/             # task-list, task-item, task-input, task-detail-panel, sortable-*
│   ├── lists/             # create-list-dialog
│   ├── auth/              # login-form, register-form, oauth-buttons
│   └── providers/         # apollo, session, theme providers
├── graphql/               # Klientské .graphql operace (queries/, mutations/)
└── hooks/                 # use-keyboard-shortcuts, use-locale, use-task-count-mode
```

## Klíčová architektonická rozhodnutí

- **Clean Architecture:** Domain vrstva (entities, repositories, services) je oddělená od infrastructure (Drizzle) a serveru (GraphQL resolvery). Resolvery jsou jednořádkové delegáty na services.
- **Chytré seznamy** (Plánované) jsou vypočítané pohledy (filtrované dotazy), ne řádky v DB
- **Panel detailu úkolu** se otevírá přes `?task=<id>` URL search param
- **Pothos type refs** žijí v `types/refs.ts` aby se zabránilo kruhovým závislostem mezi typy
- **Apollo Client v4:** hooky se importují z `@apollo/client/react`, core z `@apollo/client`. `ApolloClient` + `InMemoryCache` z `@apollo/client-integration-nextjs` pro provider.
- **JWT sessions** (žádná sessions tabulka) — Credentials provider vyžaduje JWT strategii
- **Nativní aplikace (Android/iOS) nenabízí nákup Premium ani donace** – pravidla Google Play / App Store zakazují platby mimo obchod. Platí i pro výzvy „upgradujte“. Hlídá to `useIsNativeApp()` / `<WebOnly>`, v Nastavení `isNativeApp`.
- **Platby jdou přes Účtárnu** (vlastní služba; jako jediná čte účet ve Fio a mluví se Stripe za jednorázové platby). Premium je předplacené období (měsíc/rok, `PRICES_CZK`): `PaymentService.startPremiumPurchase` založí v Účtárně požadavek (ta přidělí VS), uživatel vidí QR (`/api/payments/qr/[id]`), účet + VS a odkaz na kartu. Zaplacení připisuje jen `PaymentService.applyPaidRequest` – volá ho webhook `/api/payments/webhook` (podpis `X-Uctarna-Signature`) i „ověřit platbu“, stav si vždy přečte z Účtárny a díky unikátnímu `payment_credits.payment_request_id` připíše platbu právě jednou; období naváže na konec zaplaceného. Dary jsou požadavek `kind: "donation"` a nic nedávají. Premium = nejpozdější `subscriptions.current_period_end` uživatele je v budoucnu (sloupec vždy znamená „zaplaceno do“, stav řádku je jen informace). Stripe zůstává jen pro dobíhající předplatná (`SubscriptionService.applyStripeSubscription`), nová se nezakládají. Tabulka `bank_payments` je historie převodů z doby před Účtárnou, nic do ní nezapisuje.
- **Smazání účtu** (`AccountService`, Nastavení + veřejná stránka `/delete-account`, kterou chce Google Play) – data mizí přes `ON DELETE CASCADE`; nová tabulka s daty uživatele musí mít kaskádu na `users`, soubory na disku maže služba zvlášť. Mutace nejde přes API token.
- **Zod v4:** používá `.issues` (ne `.errors`) na ZodError
- **i18n:** Vlastní lokalizace (cs, en, de, it, fr, es) bez externích knihoven. Seznam jazyků je `USER_LOCALES` v `src/domain/entities/user.ts` (používá ho i server pro notifikace), klient ho bere přes `src/lib/i18n/locales.ts`. `useLocale()` hook (localStorage + cookie `sweptmind-locale`, jinak jazyk prohlížeče), `useTranslations()` vrací `t(key, params?)`. Slovníky v `src/lib/i18n/dictionaries/` – nový klíč patří do `types.ts` a všech šesti slovníků (test `i18n.test.ts` hlídá shodu s angličtinou). Pro server components: `dictionaries` z `@/lib/i18n/dictionaries` + `getRequestLocale()` z `@/lib/i18n/server` (cookie, jinak Accept-Language). Texty stránky GTD jsou v `src/app/gtd/content/`. Jazyk se přepíná v Settings.

## DB Schéma

- `users` — Auth.js uživatelé + hashedPassword; `timezone`/`locale` hlásí klient (notifikace v místním čase a jazyce)
- `accounts` — OAuth účty (Auth.js adaptér)
- `verification_tokens` — Ověření emailu
- `list_groups` — Seskupení seznamů
- `lists` — Uživatelovy seznamy úkolů (jeden výchozí "Tasks" na uživatele)
- `tasks` — Úkoly s title, notes, isCompleted, dueDate (string), reminderAt (YYYY-MM-DD string, přebíjí automatickou viditelnost), sortOrder. Visibility pravidla: bez dueDate=vždy viditelný; date-only dueDate=viditelný ten den; dueDate s časem=viditelný den předem; reminderAt přebíjí automatiku
- `steps` — Podúkoly v rámci úkolu

## Workflow pravidla

- Po jakékoliv změně DB schématu (`src/server/db/schema/`) vždy automaticky spusť `yarn db:push` pro aplikaci změn do lokální databáze.
- **Po deployi na produkci (push na main):** Pokud se změnilo DB schéma, musíš pushout schéma i na produkční DB:
  ```bash
  ssh root@204.168.176.128 "cd /opt/sweptmind && yarn db:push"
  ```

## Deployment

- **Hosting:** Hetzner VPS (204.168.176.128), standalone Next.js za Caddy reverse proxy
- **Databáze:** PostgreSQL 16 na stejném serveru (localhost:5432, DB `sweptmind`)
- **Process manager:** pm2 (`sweptmind`), ecosystem config v `/opt/sweptmind/ecosystem.config.cjs`
- **Reverse proxy:** Caddy (auto HTTPS via Let's Encrypt), config v `/etc/caddy/Caddyfile`
- **Cron joby:** systemd timery (`sweptmind-push` každou minutu – notifikace v čas úkolu + ranní přehled 8–12 h, `sweptmind-gcal-sync`, `sweptmind-gcal-renew`)
- **Přílohy:** Lokální filesystem (`/opt/sweptmind-uploads/`, náhodné názvy souborů). Nahrává se přes `POST /api/upload` (soubor i řádek v DB najednou, jen Premium), stahuje jen přes přihlášenou routu `GET /api/attachments/[id]` (vždy jako download). Caddy složku veřejně neservíruje – `/uploads/*` nesmí být dostupné bez přihlášení
- **Deploy postup:**
  ```bash
  ssh root@204.168.176.128 "cd /opt/sweptmind && git pull && yarn install && yarn build && pm2 restart sweptmind"
  ```

## Mobilní roadmap

### Fáze 1 (aktuální): PWA

- Responsivní UI (sidebar → drawer na mobilu)
- PWA manifest, ikony, service worker (Serwist)
- Offline režim: Apollo cache se ukládá do IndexedDB (`src/lib/apollo/cache-persistence.ts`, obnova je asynchronní – `AppDataProvider` na ni čeká přes `useCacheReady()`), retry link opakuje jen dotazy, mutace bez spojení jdou do fronty v IndexedDB a do cache se zapíše jejich `optimisticResponse` (`offline-link.ts`, `sync-manager.ts` – přehrání po startu i po připojení, mutace odmítnuté serverem se zahodí a uživatel dostane hlášku). Při odhlášení volat `clearClientData()` z `src/lib/apollo/clear-client-data.ts`
- Push notifikace (Web Push API, VAPID, systemd timer)

### Fáze 2 (implementováno): Capacitor + Electron

- Capacitor wrapper (iOS + Android) — WebView shell načítající sweptmind.com
  - Android kreslí edge-to-edge; WebView odsazuje od systémových lišt a klávesnice `MainActivity` (SystemBars `insetsHandling: "disable"`) – web má `viewport-fit=cover`, ale safe-area nepaduje. Barva pod lištami = pozadí webu (`res/values(-night)/colors.xml`), řídí se systémovým tmavým režimem
- Electron wrapper (macOS) — Dock persistence, nativní menu
- Nativní push přes FCM/APNs (Firebase Admin SDK) — hybridní model (web: VAPID, nativní: FCM)
  - Android potřebuje `apps/mobile/android/app/google-services.json` (Firebase projekt `sweptmind-app` → Android app `com.sweptmind.app`). Soubor je v `.gitignore` (veřejné repo) – CI ho zapisuje z GitHub secretu `GOOGLE_SERVICES_JSON`, lokálně ho stačí mít ve složce. Bez něj aplikace push nenabízí (plugin `AppInfo` hlásí `pushConfigured: false`), jinak by registrace aplikaci shodila.
  - Server posílá na kanál `reminders` (vytváří ho aplikace při registraci)
- Přihlášení přes Google v nativní aplikaci jde přes systémový prohlížeč (Google OAuth ve WebView odmítá): `/native-login` → Google → jednorázový kód přes `com.sweptmind.app://auth` → provider `native-code` (`src/lib/native-login.ts`, kód svázaný s tajemstvím aplikace jako PKCE)
- Upozornění podle polohy: opt-in v Nastavení (poloha „vždy“), geofence registruje `packages/capacitor-geofence`, notifikaci zobrazí OS lokálně – poloha se na server neposílá
  - Geofence se mění, jen když aplikace běží (úkol splněný na webu by jinak dál upozorňoval). Před zobrazením se proto Android zeptá `GET /api/location/geofences?today=<datum v telefonu>` (cookie z WebView, bez polohy a bez místa), jestli tam ještě je nesplněný úkol, a vezme aktuální text. Odhlášený (401) = nic neukáže, bez odpovědi do 8 s ukáže uložený text. Server se tak dozví jen čas vstupu do některého z míst (ne kterého) a nikam ho neloguje. Server i aplikace počítají místa stejnou funkcí (`src/domain/services/geofence-registrations.ts`)
- Background geolocation + geofencing (stabilní lokace: nativní geofencing, ad-hoc: periodické kontroly)
- Port/adapter pattern v `packages/native-bridge/` pro clean architecture
- Později: Biometrics, App badge count, Home screen widgets, Share target

## Prostředí

Vyžaduje `.env.local` s: `DATABASE_URL`, `AUTH_SECRET`, `AUTH_URL`, `AUTH_GOOGLE_ID/SECRET`, `AUTH_FACEBOOK_ID/SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `CRON_SECRET`, `FIREBASE_SERVICE_ACCOUNT` (JSON string Firebase service account pro FCM/APNs push; na serveru na jednom řádku v jednoduchých uvozovkách s `\n` v klíči – `ecosystem.config.cjs` čte `.env.local` po řádcích a víceřádkovou hodnotu usekne), `UCTARNA_URL` (adresa Účtárny, https), `UCTARNA_API_KEY` (klíč aplikace z `npm run apikey -- add sweptmind …`), `UCTARNA_WEBHOOK_SECRET` (tajemství webhooku; bez těchto tří se nákup Premium ani dary nenabízejí a nic nespadne, bez tajemství se platba pozná jen tlačítkem „Už jsem zaplatil/a“), `STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET` (jen pro dobíhající předplatná ve Stripe – webhook `/api/stripe/webhook` a zákaznický portál), `UPLOADS_PATH` (cesta k úložišti příloh, default `/opt/sweptmind-uploads`), `LLM_PROVIDER` (`ollama` nebo `openai`, default `ollama`), `OLLAMA_BASE_URL` (default `http://localhost:11434`), `OLLAMA_MODEL` (default `llama3.1`), `LLM_API_KEY` (API klíč pro cloud LLM), `LLM_BASE_URL` (default `https://api.openai.com/v1`, OpenAI-compatible endpoint), `LLM_MODEL` (default `gpt-4o-mini`)
