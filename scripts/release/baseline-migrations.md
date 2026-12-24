# Přechod z `db:push` na migrace

Cíl: změny schématu na serveru přestanou jít přes interaktivní `drizzle-kit push` (hádá přejmenování, ptá se, neběží v transakci) a půjdou přes verzované SQL soubory ve složce `drizzle/`, které aplikuje `yarn db:migrate`. Lokálně zůstává `yarn db:push`.

Stav v repu:

- `drizzle/0000_baseline.sql` – celé aktuální schéma jako jedna migrace („baseline“), k tomu `drizzle/meta/`.
- `yarn db:generate --name <popis>` – z rozdílu mezi schématem v kódu a posledním snapshotem vyrobí další migraci.
- `yarn db:migrate` – aplikuje migrace, které v databázi ještě nejsou.
- `node scripts/release/baseline-sql.mjs` – vypíše SQL, které baseline označí za hotový (viz níže). K žádné databázi se nepřipojuje.

**Na serveru se zatím nic nezměnilo.** Dokud neproběhne jednorázový krok níže, platí dál `yarn db:push` podle CLAUDE.md.

## Proč je potřeba jednorázový krok

Databáze na serveru už všechny tabulky má. Kdyby se na ní pustilo `yarn db:migrate` rovnou, zkusilo by spustit `0000_baseline.sql` a spadlo na `relation "…" already exists`. Baseline se proto do evidence migrací jen **zapíše jako hotový, aniž by se spustil**.

## Jak si drizzle pamatuje, co už běželo

Ověřeno ve zdrojácích nainstalované verze (drizzle-orm 0.45.4 – `node_modules/drizzle-orm/migrator.js` a `pg-core/dialect.js`; drizzle-kit 0.31.11 používá totéž):

- evidence je tabulka `drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)`,
- `hash` = SHA-256 (hex) celého `.sql` souboru tak, jak je na disku,
- `created_at` = hodnota `when` (ms) z `drizzle/meta/_journal.json`,
- při `migrate` se vezme řádek s nejvyšším `created_at` a spustí se jen migrace, jejichž `when` je větší. Rozhoduje tedy `created_at`; `hash` je jen pro informaci (nekontroluje se).

Pro baseline v tomhle commitu to vychází na:

```sql
INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at")
VALUES ('5d003923818eeb83de599c8867d4847b8bd4aa49498274b1026836dbb064fdc4', 1798104735112);
```

Čísla neopisuj odsud – **baseline se po sloučení ostatních větví přegeneruje** (viz konec) a hodnoty se změní. Vždy použij výstup `node scripts/release/baseline-sql.mjs`, který je spočítá z aktuálních souborů.

## Jednorázový krok na serveru

Předpoklad: vydání 2026-12 je nasazené (`README.md` v téhle složce) a v `main` je baseline vygenerovaný ze stejného schématu, jaké běží na serveru.

```bash
cd /opt/sweptmind
git pull && yarn install --immutable
export DATABASE_URL="$(sed -n 's/^DATABASE_URL=//p' .env.local | tail -n 1 | tr -d "\"'")"

# 1. Záloha
scripts/ops/backup.sh

# 2. Databáze musí přesně odpovídat schématu v kódu – jinak baseline neoznačuj
yarn db:push
#    → musí vypsat „No changes detected“. Když nabídne změny, zvol „No, abort“,
#      zjisti proč se liší, a pokračuj, až bude čisto.

# 3. Podívej se, co se bude zapisovat
node scripts/release/baseline-sql.mjs

# 4. Zapiš
node scripts/release/baseline-sql.mjs | psql "$DATABASE_URL" -v ON_ERROR_STOP=1

# 5. Ověř – nesmí se nic spustit a v evidenci zůstane jeden řádek
yarn db:migrate
psql "$DATABASE_URL" -c 'SELECT id, hash, created_at FROM drizzle.__drizzle_migrations'
```

SQL z kroku 4 je v transakci a jde pustit opakovaně (řádek vloží, jen když v evidenci není žádný se stejným nebo novějším `created_at`).

Kdyby krok 5 skončil chybou `already exists`, znamená to, že se řádek nezapsal (nebo má menší `created_at` než `when` v journalu, protože se baseline mezitím přegeneroval). Chyba nic nerozbije – `migrate` běží v transakci a vrátí se. Oprav řádek (`DELETE FROM drizzle.__drizzle_migrations;` a znovu krok 4).

Po úspěšném kroku 5 uprav v CLAUDE.md sekci „Workflow pravidla“: odstavec „Po přechodu na migrace“ se stává platným postupem a starý řádek s `yarn db:push` na serveru smaž.

## Jak se pak dělá změna schématu

```bash
# lokálně
# 1. uprav src/server/db/schema/*
yarn db:push                              # lokální DB, jako doteď
yarn db:generate --name add_whatever      # vznikne drizzle/000N_add_whatever.sql
# 2. PŘEČTI vygenerované SQL. Když je potřeba příprava dat (nový unikátní index,
#    NOT NULL sloupec, cizí klíč), dopiš ji přímo do toho souboru před příslušný příkaz –
#    příkazy odděluj řádkem „--> statement-breakpoint“.
# 3. commitni schema + drizzle/ dohromady

# na serveru (scripts/ops/deploy.sh se při změně schématu zastaví a napíše totéž)
scripts/ops/backup.sh
scripts/ops/deploy.sh --prepare           # postaví novou verzi stranou
(cd /opt/sweptmind-build && yarn db:migrate)
scripts/ops/deploy.sh --schema-done
```

`yarn db:migrate` se na nic neptá a všechny čekající migrace pustí v jedné transakci – buď projdou všechny, nebo žádná.

Pozor na jedno: `generate` se při přejmenování tabulky nebo sloupce taky ptá (created/renamed), ale lokálně a jednou – odpověď je pak zapsaná v SQL souboru, který projde review.

Lokální databáze spravovaná přes `db:push` evidenci migrací nemá a nepotřebuje ji. Kdo chce lokálně vyzkoušet `db:migrate`, ať použije prázdnou databázi.

## Přegenerování baseline (pro toho, kdo slučuje větve)

Dokud jednorázový krok na serveru neproběhl, je baseline jen odvozený soubor a po každé změně schématu ho stačí vyrobit znovu:

```bash
rm -rf drizzle && yarn db:generate --name baseline
```

(K databázi se nepřipojuje.) Kontrola na prázdné databázi: `DATABASE_URL=postgres://…/prazdna_db yarn db:migrate` a pak `yarn db:push` proti téže databázi musí říct „No changes detected“.

**Jakmile jednorázový krok na serveru proběhl, baseline se už nikdy nepřegenerovává ani needituje** – další změny jsou vždy nové soubory přes `yarn db:generate`.

## Co bylo ověřeno (lokálně, na pomocné databázi `sweptmind_migtest`, která je už smazaná)

- `yarn db:migrate` na prázdné databázi vytvoří 24 tabulek a následný `drizzle-kit push` hlásí „No changes detected“ (baseline = schéma v kódu).
- V evidenci vznikl řádek s `hash` = `shasum -a 256 drizzle/0000_baseline.sql` a `created_at` = `when` z journalu – tedy přesně to, co vypisuje `node scripts/release/baseline-sql.mjs`.
- Na databázi se schématem vytvořeným přes `db:push` (bez evidence) a s daty: SQL z `baseline-sql.mjs` (puštěné dvakrát) vložilo jeden řádek, následné `yarn db:migrate` nic nespustilo a data zůstala.
