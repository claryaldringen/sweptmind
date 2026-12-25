# SweptMind

GTD-inspirovaná todo list aplikace (MVP klon Microsoft Todo). Později: Týdenní přehled, Kontexty, Někdy/Možná.

## Komunikace

Komunikuj se mnou vždy v češtině a tykej mi, jako kdybych byl tvůj kolega. Já jsem Martin.

## Stack

- **Framework:** Next.js 16 (App Router, Turbopack)
- **UI:** Tailwind CSS v4 + shadcn/ui + Lucide icons
- **ORM:** Drizzle ORM (PostgreSQL)
- **Auth:** Auth.js v5 (JWT strategie) — Google, Credentials
- **GraphQL:** GraphQL Yoga + Pothos (schema builder) + Apollo Client v4
- **DnD:** @dnd-kit/core + @dnd-kit/sortable
- **Validace:** Zod v4
- **Testy:** Vitest (unit testy domain services)
- **Nativní:** Capacitor 8 (iOS + Android, cílí na Android 16 / API 36, build Java 21), Electron (macOS), Firebase Admin SDK (FCM/APNs)

## Příkazy

```bash
yarn dev                  # Spustit dev server (Turbopack) na http://localhost:3006
yarn build                # Produkční build
yarn lint                 # ESLint kontrola
yarn format:check         # Prettier kontrola formátování
yarn typecheck            # TypeScript kontrola typů
yarn test                 # Spustit testy (Vitest)
yarn test:e2e             # Playwright testy z e2e/ (samy si spustí yarn dev na portu 3006)
yarn check                # Spustit vše: lint + format + typecheck + test
yarn db:push              # Pushnutí Drizzle schématu do DB
yarn db:generate          # Generování SQL migrací do drizzle/ (--name <popis>)
yarn db:migrate           # Aplikace migrací z drizzle/ (server – až po kroku ze scripts/release/baseline-migrations.md)
yarn db:seed              # Seedování testovacích dat (tsx scripts/seed.ts)
yarn db:studio            # Drizzle Studio GUI
docker compose up -d      # Spustit lokální PostgreSQL (127.0.0.1:5432, DB sweptmind)

# Mobile (Capacitor)
cd apps/mobile && npx cap sync android    # Sync web → Android
cd apps/mobile && npx cap sync ios        # Sync web → iOS
cd apps/mobile && npx cap open android    # Otevřít v Android Studio
cd apps/mobile && npx cap open ios        # Otevřít v Xcode
# Debug APK sestavuje CI (.github/workflows/android.yml) → artefakt „sweptmind-debug-apk“ u běhu workflow (ověřuje i sestavení AAB)
# Vydání Android aplikace: zvednout versionCode + versionName v apps/mobile/android/app/build.gradle, commit, push, pak
# git tag android-vX.Y.Z && git push origin android-vX.Y.Z   # .github/workflows/android-release.yml → GitHub Release se SweptMind.apk + SweptMind.aab
# Workflow má čtyři joby: build (bez klíčů) → sign (apksigner/jarsigner s keystorem) → release → play; podpisový klíč nevidí yarn install ani Gradle
# Release APK i AAB podepisuje klíč ze secretů ANDROID_RELEASE_KEYSTORE(_PASSWORD) – stejný klíč je nutný pro každou další verzi (i Google Play)
# Google Play: SweptMind.aab je balíček pro Play Console; v Play Console je stejný klíč nahraný jako app signing key, takže verze z GitHubu a z Play jdou přes sebe aktualizovat
# Se secretem PLAY_SERVICE_ACCOUNT_JSON workflow nahraje AAB do interního testování (status podle proměnné repa PLAY_RELEASE_STATUS, default draft; první AAB se nahrává ručně)
# Nastavení v prohlížeči na Androidu nabídne nejnovější APK přes /api/app-downloads
# Ikony a úvodní obrazovky Android aplikace: node scripts/generate-android-icons.mjs (blesk jako u PWA ikon)

# Desktop (Electron)
cd apps/desktop && yarn dev               # Dev mode (macOS)
cd apps/desktop && yarn build             # Build .dmg (universal, ad-hoc podpis – bez Apple Developer ID); nejdřív pustí testy
cd apps/desktop && yarn test              # Testy čisté logiky (node --test nad dist/, bez Electronu)
# Vydání pro Mac: zvednout "version" v apps/desktop/package.json, commit, push, pak
# git tag desktop-vX.Y.Z && git push origin desktop-vX.Y.Z   # .github/workflows/desktop.yml → GitHub Release
# Nastavení v prohlížeči na Macu odkazuje na releases/latest/download/SweptMind.dmg
# Automatická aktualizace není (Squirrel.Mac chce Developer ID). Aplikace se po startu a pak jednou denně zeptá GitHub Releases
# na nejnovější tag desktop-v* a nabídne stažení („Později“ = 3 dny klid pro tu verzi); v menu je „Zkontrolovat aktualizace…“.
# Electron drž na podporované řadě – starou verzi uživatelům vymění jen nové vydání, které si sami stáhnou.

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
│   ├── src/main.ts        # Main process (okno, navigace jen na web aplikace, oprávnění, menu)
│   ├── src/updater.ts     # Upozornění na novou verzi (update-check.ts = čistá logika s testy)
│   └── src/preload.ts     # electronAPI marker
packages/
├── native-bridge/         # Port/adapter pattern pro nativní funkce
│   ├── src/ports/          # PushPort, LocationPort, ContactsPort interfaces
│   ├── src/adapters/web/   # Web Push, Geolocation API
│   └── src/adapters/capacitor/  # FCM/APNs, Background Geolocation
├── capacitor-geofence/    # Capacitor plugin pro geofence (android/, ios/, src/)
└── cli/                   # npm balíček sweptmind-cli (příkaz `sm` + MCP server), mluví s GraphQL API přes API token
src/
├── proxy.ts               # Next.js proxy (dřív middleware) – pouští jen přihlášené do cest z (app)
├── app/
│   ├── (auth)/           # Přihlášení, Registrace, zapomenuté heslo
│   ├── (app)/            # Autentizované cesty (tasks, planned, lists, tags, nearby, context, search, settings)
│   ├── gtd/, privacy/, terms/, delete-account/   # Veřejné stránky
│   ├── invite/, onboarding/, native-login/, cli/  # Pozvánka, úvodní průvodce, přihlášení z aplikace a z CLI
│   └── api/
│       ├── auth/         # Auth.js route handler + zapomenuté heslo
│       ├── graphql/      # GraphQL Yoga endpoint
│       └── …             # payments, stripe, upload, attachments, push, cron, caldav, calendar, google-calendar, location, cli, app-downloads, health, version
├── domain/                # Čistý TypeScript — žádné framework importy
│   ├── entities/          # Task, List, User, Subscription, PaymentRequest, … + DTO typy
│   ├── repositories/      # Port interfaces (ITaskRepository, IListRepository, ...)
│   ├── ports/             # Rozhraní vnějších služeb (úložiště souborů, LLM, push, Google Calendar, platby)
│   ├── config/            # ai-models.ts
│   └── services/          # Use cases — veškerá business logika
├── infrastructure/
│   ├── persistence/       # Drizzle implementace repository
│   ├── blob/, llm/, notification/, payment/, google-calendar/, recurrence/  # Implementace portů a joby
│   └── container.ts       # Composition root: repos → services
├── server/
│   ├── db/
│   │   ├── index.ts       # Drizzle klient (node-postgres)
│   │   └── schema/        # Tabulky po oblastech (auth.ts, lists.ts, tasks.ts, …), relations.ts, index.ts
│   ├── caldav/            # CalDAV server (handler, iCal převod, XML)
│   └── graphql/
│       ├── builder.ts     # Pothos SchemaBuilder (scope-auth plugin)
│       ├── schema.ts      # Finální sestavení schématu
│       ├── context.ts     # GraphQL kontext (services + userId)
│       ├── request-auth.ts, query-limits.ts, dataloaders.ts
│       └── types/         # refs.ts + jeden soubor na oblast (task.ts, list.ts, sharing.ts, subscription.ts, …)
├── lib/
│   ├── auth.ts            # Auth.js v5 konfigurace
│   ├── apollo/            # Apollo Client (client.ts, provider.tsx, offline fronta, persistence cache)
│   ├── i18n/              # Lokalizace (cs/en/de/it/fr/es slovníky, typy, server.ts)
│   ├── utils.ts           # cn() helper
│   └── validators.ts      # Zod schémata
├── components/
│   ├── ui/                # shadcn/ui primitivy
│   ├── layout/            # app-shell, sidebar, user-menu, web-only
│   ├── tasks/             # task-list, task-item, task-input, task-detail-panel, sortable-*
│   ├── lists/             # create-list-dialog
│   ├── auth/              # login-form, register-form, oauth-buttons
│   ├── settings/          # Sekce Nastavení (premium, API tokeny, sdílení, smazání účtu, …)
│   ├── donate/            # Dialog a panel pro dary
│   └── providers/         # app-data, session, theme, locale, výběr úkolů, DnD (Apollo provider je v lib/apollo)
├── graphql/shared/        # GraphQL operace sdílené mezi komponentami (ostatní jsou `gql` přímo v komponentách; codegen se nepoužívá)
└── hooks/                 # use-keyboard-shortcuts, use-locale, use-today, use-is-native-app, …
e2e/                       # Playwright testy
scripts/                   # seed.ts, seed-gtd.ts, generování ikon
```

## Klíčová architektonická rozhodnutí

- **Clean Architecture:** Domain vrstva (entities, repositories, services) je oddělená od infrastructure (Drizzle) a serveru (GraphQL resolvery). Resolvery jsou jednořádkové delegáty na services.
- **Chytré seznamy** (Plánované) jsou vypočítané pohledy (filtrované dotazy), ne řádky v DB
- **Panel detailu úkolu** se otevírá přes `?task=<id>` URL search param
- **Pothos type refs** žijí v `types/refs.ts` aby se zabránilo kruhovým závislostem mezi typy
- **Apollo Client v4:** hooky se importují z `@apollo/client/react`, core z `@apollo/client`. `ApolloClient` + `InMemoryCache` z `@apollo/client-integration-nextjs` pro provider.
- **JWT sessions** (žádná sessions tabulka) — Credentials provider vyžaduje JWT strategii. JWT nese otisk hesla (`src/lib/session-version.ts`), takže změna hesla nebo smazání účtu staré sessions ukončí
- **Obnovení hesla** (`PasswordResetService`, stránky `/forgot-password` a `/reset-password?token=…`, mutace `requestPasswordReset` a `resetPassword` bez přihlášení): odkaz chodí e-mailem přes SMTP (`IMailer` → `SmtpMailer`). Bez `SMTP_*`/`MAIL_FROM` nebo `AUTH_URL` se obnovení nenabízí (odkaz na přihlašovací stránce zmizí, stránka to řekne). Odpověď na žádost je vždy stejná a nečeká na odeslání; limit 3 žádosti/hod na e-mail a 10/15 min na IP. Token je 32 náhodných bajtů, v DB jen SHA-256 (`verification_tokens`, identifikátor `password-reset:<userId>`), platí 60 minut, jde použít jednou a nový ruší starší. Účet bez hesla (jen Google) dostane e-mail, že se přihlašuje přes Google. Tokeny, odkazy ani SMTP údaje se nelogují
- **API token není session:** mutace, které spravují přístup nebo platby (tokeny, kalendářový token, odpojení Googlu, platby, smazání účtu), mají `authScopes: { session: true }` – nová taková mutace ho musí mít taky. `src/proxy.ts` musí v matcheru vyjmenovat každou složku z `src/app/(app)` (hlídá test `proxy-matcher.test.ts`)
- **Mutace z offline fronty jdou s klíčem** `X-Idempotency-Key` (vzniká v `offline-link.ts` při prvním odeslání a ukládá se s položkou fronty). Server (`idempotency-plugin.ts` + `IdempotencyService`, tabulka `idempotency_keys`) mutaci s daným klíčem provede jednou na uživatele a opakování vrátí uloženou odpověď; odmítnutá mutace se neukládá. Požadavky bez klíče (CLI) běží beze změny
- **Cizí ID od klienta** (seznam, místo, skupina, blokující úkol) ověřuje služba proti `userId` dřív, než ho uloží; repozitáře filtrují podle `userId`
- **„Dnes“ je vždy datum uživatele**, ne serveru (UTC): klient bere `useToday()`, server `localToday(timeZone)` z `task-notifications.ts`. `isFutureTask`/`getVisibleDate` mají `today` povinné
- **Opakování** je řetězec (`DAILY:2`, `WEEKLY:1:1,3`, `MONTHLY`, `MONTHLY_LAST`, `YEARLY`); měsíční/roční může nést zapamatovaný den (`MONTHLY:1:31`), který doplňuje `TaskService` přes `withRecurrenceAnchor`. Kód nesmí porovnávat řetězec na shodu, vždy `parseRecurrence`
- **Hromadné operace s úkoly** (`setManyCompleted`, `updateMany`, `deleteMany`) jdou stejnou logikou jako jednotlivé (opakování, kalendář, sdílení)
- **Nativní aplikace (Android/iOS) nenabízí nákup Premium ani donace** – pravidla Google Play / App Store zakazují platby mimo obchod. Platí i pro výzvy „upgradujte“. Hlídá to `useIsNativeApp()` / `<WebOnly>`, v Nastavení `isNativeApp`.
- **Platby jdou přes Účtárnu** (vlastní služba; jako jediná čte účet ve Fio a mluví se Stripe za jednorázové platby). Premium je předplacené období (měsíc/rok, `PRICES_CZK`): `PaymentService.startPremiumPurchase` založí v Účtárně požadavek (ta přidělí VS), uživatel vidí QR (`/api/payments/qr/[id]`), účet + VS a odkaz na kartu. Zaplacení připisuje jen `PaymentService.applyPaidRequest` – volá ho webhook `/api/payments/webhook` (podpis `X-Uctarna-Signature`) i „ověřit platbu“, stav si vždy přečte z Účtárny a díky unikátnímu `payment_credits.payment_request_id` připíše platbu právě jednou; období naváže na konec zaplaceného. Dary jsou požadavek `kind: "donation"` a nic nedávají. Premium = nejpozdější `subscriptions.current_period_end` uživatele je v budoucnu (sloupec vždy znamená „zaplaceno do“, stav řádku je jen informace). Stripe zůstává jen pro dobíhající předplatná (`SubscriptionService.applyStripeSubscription`), nová se nezakládají. Tabulka `bank_payments` je historie převodů z doby před Účtárnou, nic do ní nezapisuje.
- **Smazání účtu** (`AccountService`, Nastavení + veřejná stránka `/delete-account`, kterou chce Google Play) – data mizí přes `ON DELETE CASCADE`; nová tabulka s daty uživatele musí mít kaskádu na `users`, soubory na disku maže služba zvlášť. Mutace nejde přes API token.
- **Zod v4:** používá `.issues` (ne `.errors`) na ZodError
- **i18n:** Vlastní lokalizace (cs, en, de, it, fr, es) bez externích knihoven. Seznam jazyků je `USER_LOCALES` v `src/domain/entities/user.ts` (používá ho i server pro notifikace), klient ho bere přes `src/lib/i18n/locales.ts`. `useLocale()` hook (localStorage + cookie `sweptmind-locale`, jinak jazyk prohlížeče), `useTranslations()` vrací `t(key, params?)`. Slovníky v `src/lib/i18n/dictionaries/` – nový klíč patří do `types.ts` a všech šesti slovníků (test `i18n.test.ts` hlídá shodu s angličtinou). Pro server components: `dictionaries` z `@/lib/i18n/dictionaries` + `getRequestLocale()` z `@/lib/i18n/server` (cookie, jinak Accept-Language). Texty stránky GTD jsou v `src/app/gtd/content/`. Jazyk se přepíná v Settings. Klientský kód nesmí importovat `dictionaries` staticky – do prohlížeče jde jen slovník aktivního jazyka (root layout ho předá `LocaleProvider`, ostatní se dotahují dynamicky); v klientu použij `useTranslations()`.

## DB Schéma

- `users` — Auth.js uživatelé + hashedPassword; `timezone`/`locale` hlásí klient (notifikace v místním čase a jazyce)
- `accounts` — OAuth účty (Auth.js adaptér)
- `verification_tokens` — tabulka Auth.js; ukládají se do ní i tokeny pro obnovení hesla (`password-reset:<userId>`, jen hash). Nemá cizí klíč na `users` – řádky maže `DrizzleUserRepository.delete`
- `list_groups` — Seskupení seznamů
- `lists` — Uživatelovy seznamy úkolů (jeden výchozí "Tasks" na uživatele)
- `tasks` — Úkoly s title, notes, isCompleted, dueDate a dueDateEnd (string `YYYY-MM-DD` nebo `YYYY-MM-DDTHH:mm`), reminderAt (YYYY-MM-DD string, přebíjí automatickou viditelnost), sortOrder. Visibility pravidla: bez dueDate=vždy viditelný; date-only dueDate=viditelný ten den; dueDate s časem=viditelný den předem; reminderAt přebíjí automatiku
- `steps` — Podúkoly v rámci úkolu
- `tags`, `task_tags`, `locations` — štítky a místa (místo může mít úkol, seznam i štítek)
- `task_attachments` — přílohy (soubor na disku, řádek mizí kaskádou s úkolem; soubor maže `AttachmentService`)
- `user_connections`, `connection_invites`, `shared_tasks` — propojení uživatelů a sdílené úkoly (příjemce má vlastní kopii úkolu; jeden úkol jde jednomu propojení sdílet jen jednou – unikátní `(source_task_id, connection_id)`)
- `subscriptions`, `payment_requests`, `payment_credits` — Premium (zaplaceno do `current_period_end`), požadavky na platbu v Účtárně a kniha připsaných plateb; `bank_payments` je jen historie
- `calendar_sync` — vazba úkolu na událost (CalDAV UID, Google event id)
- `api_tokens`, `push_subscriptions`, `task_ai_analyses`, `ai_usage` — tokeny CLI, zařízení pro push, AI analýzy a měsíční limit
- `idempotency_keys` — odpovědi na mutace s klíčem (uživatel + klíč), týden staré řádky maže `IdempotencyService` sám
- `users.calendar_target_list_id`, `google_calendar_target_list_id`, `sharing_default_list_id` mají cizí klíč na `lists` s `ON DELETE SET NULL`

## Workflow pravidla

- Po jakékoliv změně DB schématu (`src/server/db/schema/`) vždy automaticky spusť `yarn db:push` pro aplikaci změn do lokální databáze.
- **Po deployi na produkci (push na main):** Pokud se změnilo DB schéma, musíš pushout schéma i na produkční DB:
  ```bash
  ssh root@204.168.176.128 "cd /opt/sweptmind && yarn db:push"
  ```
  `db:push` se u přejmenování a mazání ptá – vydání s takovou změnou má postup a přípravu dat ve `scripts/release/` (aktuálně `scripts/release/README.md` pro vydání 2026-12).
- **Po přechodu na migrace** (platí, až na serveru proběhne jednorázový krok ze `scripts/release/baseline-migrations.md` – do té doby platí bod výše; kdo krok provede, ať starý bod smaže a tuhle závorku taky): ke každé změně schématu patří migrace – `yarn db:generate --name <popis>`, vygenerované SQL v `drizzle/` přečíst, případnou přípravu dat dopsat do něj a commitnout spolu se schématem. Lokálně dál `yarn db:push`. Na serveru se schéma mění jen přes `yarn db:migrate` (neptá se, běží v transakci), nikdy přes `db:push`. Soubor `drizzle/0000_baseline.sql` se po tom kroku už nepřegenerovává ani needituje.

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
  Po změně `.env.local` nestačí `pm2 restart sweptmind` (pm2 si drží staré prostředí) – použij `pm2 restart ecosystem.config.cjs --only sweptmind --update-env`.
- **Zálohy:** od 25. 12. 2026 běží denně `sweptmind-backup.timer` (3:20 UTC) do `/var/backups/sweptmind/` (14 posledních; obnova vyzkoušená podle `scripts/ops/restore.md`). Kopie mimo server zatím není nastavená.
- **Skripty pro server** (`scripts/ops/`, popis v `scripts/ops/README.md`; pouští se ručně na serveru, samy se nenasadí): `backup.sh` (dump DB + přílohy, retence, volitelně kopie mimo server; systemd jednotky v `scripts/ops/systemd/`, obnova v `restore.md`) a `deploy.sh` (build stranou v `/opt/sweptmind-build`, při změně schématu se zastaví, kontrola `/api/health` + `/api/version`, `--rollback`). Dokud nejsou na serveru vyzkoušené, platí postup výše.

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
- Přihlášení přes Google v nativní aplikaci jde přes systémový prohlížeč (Google OAuth ve WebView odmítá): `/native-login` → Google → potvrzení „přihlásit se do aplikace jako…“ (kód vzniká až po kliknutí, `POST /native-login/confirm`) → jednorázový kód přes `com.sweptmind.app://auth` → provider `native-code` (`src/lib/native-login.ts`, kód svázaný s tajemstvím aplikace jako PKCE; použité kódy si drží proces v paměti, takže počítá s jedním procesem pm2)
- App Links: odkazy `https://sweptmind.com/…` do přihlášené části a na pozvánky (`APP_LINK_SEGMENTS` v `src/lib/app-links.ts`, stejný seznam je v intent filtru manifestu – hlídá test) se otevírají v aplikaci; WebView na ně přejde přes `NativeAppLinks` v root layoutu. Android je ověřuje podle `/.well-known/assetlinks.json` (otisky z `ANDROID_APP_LINKS_SHA256`, bez nich `[]` a odkazy zůstanou v prohlížeči). Otisk: Play Console → Integrita aplikace → Podepisování aplikace (SHA-256), pro APK z GitHubu `keytool -list -v -keystore <keystore>`. Ověření: `adb shell pm get-app-links com.sweptmind.app` (má být `verified`), znovu `adb shell pm verify-app-links --re-verify com.sweptmind.app`. Návrat z přihlášení dál používá `com.sweptmind.app://auth`
- Kontakty: u úkolu „zavolat…“ najde číslo `ContactLookupPlugin` (v `apps/mobile/android`, jen `READ_CONTACTS`, hledá v telefonu a vrací jen shody). O oprávnění se žádá až po klepnutí na „Najít číslo v kontaktech“; bez pluginu (starší build, iOS) se funkce nenabízí
- Upozornění podle polohy: opt-in v Nastavení (poloha „vždy“), geofence registruje `packages/capacitor-geofence`, notifikaci zobrazí OS lokálně – poloha se na server neposílá
  - Geofence se mění, jen když aplikace běží (úkol splněný na webu by jinak dál upozorňoval). Před zobrazením se proto Android zeptá `GET /api/location/geofences?today=<datum v telefonu>` (cookie z WebView, bez polohy a bez místa), jestli tam ještě je nesplněný úkol, a vezme aktuální text. Odhlášený (401) = nic neukáže, bez odpovědi do 8 s ukáže uložený text. Server se tak dozví jen čas vstupu do některého z míst (ne kterého) a nikam ho neloguje. Server i aplikace počítají místa stejnou funkcí (`src/domain/services/geofence-registrations.ts`)
- Background geolocation + geofencing (stabilní lokace: nativní geofencing, ad-hoc: periodické kontroly)
- Port/adapter pattern v `packages/native-bridge/` pro clean architecture
- Později: Biometrics, App badge count, Home screen widgets, Share target

## Prostředí

Vyžaduje `.env.local` s: `DATABASE_URL`, `AUTH_SECRET`, `AUTH_URL`, `AUTH_GOOGLE_ID/SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `CRON_SECRET` (bez něj cron endpointy vracejí 401), `FIREBASE_SERVICE_ACCOUNT` (JSON string Firebase service account pro FCM/APNs push; na serveru na jednom řádku v jednoduchých uvozovkách s `\n` v klíči – `ecosystem.config.cjs` čte `.env.local` po řádcích a víceřádkovou hodnotu usekne), `UCTARNA_URL` (adresa Účtárny, https), `UCTARNA_API_KEY` (klíč aplikace z `npm run apikey -- add sweptmind …`), `UCTARNA_WEBHOOK_SECRET` (tajemství webhooku; bez těchto tří se nákup Premium ani dary nenabízejí a nic nespadne, bez tajemství se platba pozná jen tlačítkem „Už jsem zaplatil/a“), `STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET` (jen pro dobíhající předplatná ve Stripe – webhook `/api/stripe/webhook` a zákaznický portál), `UPLOADS_PATH` (cesta k úložišti příloh, default `/opt/sweptmind-uploads`), `LLM_API_KEY` (API klíč pro LLM), `LLM_BASE_URL` (default `https://api.openai.com/v1`, OpenAI-compatible endpoint), `LLM_MODEL` (default `gpt-4o-mini`). AI vždy volá OpenAI-compatible endpoint (`container.ts`) – `LLM_PROVIDER` se nikde nečte a `OllamaProvider` (`OLLAMA_BASE_URL`, `OLLAMA_MODEL`) není zapojený. Lokálně je `AUTH_URL` `http://localhost:3006` (port dev serveru). Volitelně `ANDROID_APP_LINKS_SHA256` (SHA-256 otisky podpisových certifikátů Android aplikace oddělené čárkou – pro App Links; prázdné = `/.well-known/assetlinks.json` vrací `[]`). Obnovení hesla: `SMTP_HOST`, `SMTP_PORT` (default 587), `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` (odesílatel, např. `SweptMind <noreply@sweptmind.com>`), volitelně `SMTP_SECURE` (`true`/`false`, default `true` jen pro port 465) – bez `SMTP_HOST` + `MAIL_FROM` (a bez `AUTH_URL`, ze které se staví odkaz) se obnovení hesla nenabízí a nic nespadne; jméno a heslo jdou vynechat jen obojí najednou.
