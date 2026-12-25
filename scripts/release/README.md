# Vydání 2026-12 – postup na serveru

> **Nasazeno 25. 12. 2026** (commit `008ed6e`; kroky 1–9, schéma neinteraktivní cestou, příprava dat neměnila žádný řádek). Zbývá krok 10 – úklid schématu `release_2026_12` – a případně přechod na migrace. Záloha před vydáním je v `/var/backups/sweptmind/pre-2026-12` (včetně kopie původního `.env.local`).

Tohle vydání mění schéma databáze, takže ho nejde nasadit jen přes `git pull && yarn build`. Všechny kroky pouštíš ručně na serveru v `/opt/sweptmind`; nic z téhle složky se samo nespouští.

## Co se ve schématu mění (oproti `main`)

| Změna                                                                                                                                                   | Potřebuje přípravu dat?    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| Cizí klíče `users.calendar_target_list_id`, `users.google_calendar_target_list_id`, `users.sharing_default_list_id` → `lists.id` (`ON DELETE SET NULL`) | ano – ID smazaných seznamů |
| Unikátní index `subscriptions_stripe_subscription_id_key` (místo obyčejného `subscriptions_stripe_subscription_id_idx`)                                 | ano – duplicity            |
| Unikátní index `shared_tasks_source_connection_key` na `(source_task_id, connection_id)`                                                                | ano – duplicity            |
| Nové tabulky `payment_requests`, `payment_credits`, `idempotency_keys`, nové typy `payment_request_kind`, `payment_request_status`                      | ne                         |
| Nová hodnota `prepaid` v typu `payment_method`                                                                                                          | ne                         |
| Nové sloupce `subscriptions.cancel_at_period_end` (default `false`), `subscriptions.stripe_event_at`                                                    | ne                         |
| Smazaná tabulka `fio_api_calls`                                                                                                                         | ne (jeden technický řádek) |

Přípravu dat dělá `2026-12-pre-push.sql`. Pravidla, podle kterých opravuje:

- **ID neexistujícího seznamu** → `NULL` (nastavení už stejně nic nedělalo).
- **Duplicitní Stripe předplatné** → zůstane řádek s nejpozdějším `current_period_end` (ten rozhoduje o Premium, takže nikdo nepřijde o zaplacený čas), ostatní se smažou. Kdyby stejné Stripe ID měli dva různí uživatelé, skript se zastaví a nic nezmění – to je potřeba rozhodnout ručně.
- **Úkol sdílený dvakrát stejnému člověku** → zůstane nejstarší vazba, novější vazby se smažou. Kopie úkolu u příjemce zůstávají jako obyčejné úkoly, jen přestanou sledovat originál.
- Všechno, co skript změní nebo smaže, si nejdřív uloží do schématu `release_2026_12` (tabulky `nulled_user_list_ids`, `removed_subscriptions`, `removed_shared_tasks`).

Skript je v jedné transakci a jde pustit opakovaně (druhý běh hlásí nuly).

## Postup

Odstávka není potřeba, ale mezi krokem 5 a 7 běží starý kód proti novému schématu (pár minut): nic nespadne, jen stará verze v té chvíli nezvládne stahování plateb z Fio. Dělej to v klidnou dobu.

### 1. Záloha

```bash
mkdir -p /var/backups/sweptmind/pre-2026-12 && cd /var/backups/sweptmind/pre-2026-12
export DATABASE_URL="$(sed -n 's/^DATABASE_URL=//p' /opt/sweptmind/.env.local | tail -n 1 | tr -d "\"'")"
pg_dump --format=custom --no-owner --file=db.dump "$DATABASE_URL"
pg_restore --list db.dump > /dev/null && echo "dump OK"
tar -C /opt -czf uploads.tar.gz sweptmind-uploads
ls -lh
```

(Od tohohle vydání to samé dělá `scripts/ops/backup.sh`, ale ten na serveru bude až po kroku 2.)

### 2. Kód a závislosti (aplikace dál běží na starém buildu)

```bash
cd /opt/sweptmind
git rev-parse HEAD        # poznamenej si – commit pro případný návrat
git pull
yarn install --immutable
```

### 3. Příprava dat – nejdřív nanečisto

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v dry_run=1 -f scripts/release/2026-12-pre-push.sql
```

Přečti si tabulku „BEFORE“. Samé nuly = nic se měnit nebude. Nenulová čísla = tolik řádků skript opraví podle pravidel výše. Běh nanečisto končí `ROLLBACK`.

### 4. Příprava dat – naostro

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/release/2026-12-pre-push.sql
```

V tabulce „AFTER“ musí být všude 0 a na konci „Committed.“.

### 5. Schéma

Bez dotazů (ověřeno 25. 12. 2026 na kopii produkčního schématu – `db:push` pak skončí `Changes applied` a druhý běh `No changes detected`):

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/release/2026-12-new-tables.sql
yarn db:push
```

`2026-12-new-tables.sql` založí tři nové tabulky a smaže `fio_api_calls` v jedné transakci, takže drizzle-kit nemá na co se ptát a doplní jen cizí klíče, indexy, sloupce a hodnotu výčtu. Když se přesto zeptá, zvol `No, abort` a podívej se proč.

Druhá možnost je samotný `yarn db:push` s ručními odpověďmi:

drizzle-kit se zeptá na každou novou tabulku a jednou na smazání. Na kopii schématu z `main` byly ověřené tři dotazy níže; od té doby přibyla tabulka `idempotency_keys`, takže čekej ještě jeden dotaz stejného druhu jako 1 a 2 (`Is idempotency_keys table created or renamed…` → první možnost **`+ idempotency_keys  create table`**, Enter):

1. `Is payment_credits table created or renamed from another table?`
   → nech vybranou první možnost **`+ payment_credits  create table`** a dej Enter. (Druhá možnost `~ fio_api_calls › payment_credits rename table` je špatně.)
2. `Is payment_requests table created or renamed from another table?`
   → zase první možnost **`+ payment_requests  create table`**, Enter.
3. `Warning  Found data-loss statements: · You're about to delete fio_api_calls table with 1 items … Do you still want to push changes?`
   → předvybrané je `No, abort`. Šipkou dolů na **`Yes, I want to remove 1 table,`** a Enter.

Skončí to `[✓] Changes applied`. Když se zeptá na cokoli jiného (jiná tabulka, `truncate`, smazání sloupce), zvol `No, abort` – znamená to, že databáze na serveru neodpovídá schématu z `main` a je potřeba se nejdřív podívat proč. Když push spadne na porušení unikátního indexu nebo cizího klíče, pusť znovu krok 4 (mezitím mohl vzniknout nový řádek) a pak znovu krok 5.

### 6. Build

```bash
yarn build
```

### 7. Restart

```bash
pm2 restart sweptmind
```

### 8. Kontroly

```bash
curl -s http://127.0.0.1:3005/api/health      # {"status":"ok",…}
curl -s http://127.0.0.1:3005/api/version     # buildId = git rev-parse --short HEAD
pm2 logs sweptmind --lines 50 --nostream      # bez chyb při startu
yarn db:push                                  # musí říct „No changes detected“
psql "$DATABASE_URL" -c '\d payment_requests' -c '\d payment_credits' \
  -c "SELECT conname FROM pg_constraint WHERE conrelid = 'users'::regclass AND contype = 'f'" \
  -c "SELECT indexname FROM pg_indexes WHERE indexname IN ('subscriptions_stripe_subscription_id_key', 'shared_tasks_source_connection_key')" \
  -c "SELECT to_regclass('public.fio_api_calls') AS fio_api_calls_should_be_empty"
systemctl list-timers 'sweptmind-*'
```

V prohlížeči: přihlášení, splnění úkolu, stažení přílohy u úkolu, stránka Nastavení → Premium.

### 9. Caddy – zavřít veřejné `/uploads/*`

Přílohy teď jdou jen přes přihlášenou routu `/api/attachments/[id]`. Blok s `file_server` musí z `/etc/caddy/Caddyfile` pryč – přesný rozdíl je v `scripts/ops/README.md` (sekce Caddy). Udělej to až po kroku 8, ne dřív: starý build na `/uploads/…` ještě odkazuje.

### 10. Úklid (za pár dní, až je jisté, že je vše v pořádku)

```bash
psql "$DATABASE_URL" -c 'DROP SCHEMA release_2026_12 CASCADE'
```

## Když se něco pokazí

- **Krok 3–4 selže** – transakce se vrátí, nic se nezměnilo. Oprav příčinu a pusť znovu.
- **Krok 5 selže nebo ho přerušíš** – starý build běží dál. drizzle-kit ale nedělá push v jedné transakci, takže část změn už může být v databázi; po opravě stačí `yarn db:push` pustit znovu (doplní zbytek).
- **Krok 6 selže** – starý proces dál běží z paměti, ale `.next` je rozbitý; oprav chybu a pusť build znovu, nebo se vrať: `git checkout <commit z kroku 2> && yarn install --immutable && yarn build`. (Od příštího vydání tohle řeší `scripts/ops/deploy.sh`, který staví stranou.)
- **Po restartu aplikace neběží** – `pm2 logs sweptmind --lines 100`. Návrat ke starému kódu znamená i návrat schématu: nejjistější je obnovit zálohu z kroku 1 podle `scripts/ops/restore.md` (přijdeš o data vzniklá po záloze). Starý kód by s novým schématem většinou běžel (změny jen přidávají), až na `fio_api_calls` – tu jde případně vytvořit zpět: `CREATE TABLE fio_api_calls (id text PRIMARY KEY DEFAULT 'singleton', last_call_at timestamptz NOT NULL);`

## Potom: přechod z `db:push` na migrace

Není součástí tohoto vydání. Až bude 2026-12 nasazené a ověřené, pokračuj podle `baseline-migrations.md`.
