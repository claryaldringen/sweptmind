# Provoz serveru – zálohy a nasazení

Skripty v téhle složce se pouštějí **na serveru** (Hetzner VPS, `/opt/sweptmind`). Nic z nich se samo nenainstaluje ani nespustí – zapnutí je popsané níž.

| Soubor | K čemu |
| --- | --- |
| `backup.sh` | záloha databáze a příloh, retence, volitelná kopie mimo server |
| `backup.env.example` | vzor konfigurace zálohy (`/etc/sweptmind/backup.env`) |
| `systemd/sweptmind-backup.{service,timer}` | denní spouštění zálohy |
| `restore.md` | obnova ze zálohy (zkouška, naostro, nový server) |
| `deploy.sh` | nasazení nové verze s buildem stranou, kontrolou a návratem |

Vydání, která mění schéma databáze, mají vlastní postup v `scripts/release/`.

## Předpoklady o serveru

Soubory `ecosystem.config.cjs`, `Caddyfile` ani systemd jednotky nejsou v repu, takže tohle jsou předpoklady z CLAUDE.md a z plánu migrace na Hetzner – **před prvním použitím je ověř**:

1. Aplikace je git checkout v `/opt/sweptmind`, proces pm2 se jmenuje `sweptmind` a poslouchá na `127.0.0.1:3005`.
2. pm2 spouští build z `/opt/sweptmind/.next` – buď `.next/standalone/server.js`, nebo `next start`. `deploy.sh` počítá s obojím.
3. `pm2 restart sweptmind` stačí k načtení nového buildu (tak to dělá dosavadní postup).
4. `yarn` (corepack), `git`, `curl`, `pg_dump`/`pg_restore`/`psql` jsou na serveru v `PATH` uživatele, pod kterým se skripty pouštějí (root).
5. Na disku je místo na druhou kopii `node_modules` a `.next` (`/opt/sweptmind-build`, řádově 1–2 GB) a na zálohy.
6. `DATABASE_URL` v `.env.local` má tvar `postgres://uživatel:heslo@host:port/databáze`.

Když něco z toho neplatí, dá se většina přenastavit proměnnými (`APP_DIR`, `BUILD_DIR`, `PM2_APP`, `APP_PORT`, …) – jsou na začátku obou skriptů.

## Zálohy

### Co `backup.sh` dělá

1. `pg_dump --format=custom` databáze do `BACKUP_DIR/<čas UTC>/db.dump` a ověří, že dump jde přečíst (`pg_restore --list`).
2. `tar` složky s přílohami do `uploads.tar.gz`.
3. Zapíše `SHA256SUMS` a `MANIFEST`. Záloha vzniká ve složce `.partial-…` a přejmenuje se až celá, takže nedokončený běh nenechá nic, co by vypadalo jako záloha.
4. Nechá `RETENTION_COUNT` nejnovějších záloh (výchozí 14), starší smaže. Počítá se na kusy, ne na dny – když zálohy přestanou běžet, staré nezmizí.
5. Když je nastavený `RCLONE_REMOTE` nebo `RESTIC_REPOSITORY`, zkopíruje zálohu mimo server.

Připojení k databázi bere z `DATABASE_URL` v `/opt/sweptmind/.env.local` (nebo z `/etc/sweptmind/backup.env`). Heslo nikam nevypisuje a nepředává ho na příkazové řádce – jde do `pg_dump` přes proměnné prostředí. Složky se zálohami mají práva jen pro vlastníka (`umask 077`).

**V záloze není `.env.local`** – tajemství si ulož zvlášť (správce hesel). Bez něj se aplikace obnovit dá, ale všichni se odhlásí a přestanou chodit push notifikace.

### Zapnutí

```bash
# 1. ruční zkouška
/opt/sweptmind/scripts/ops/backup.sh
ls -lh /var/backups/sweptmind/*/

# 2. (volitelně) konfigurace
mkdir -p /etc/sweptmind
cp /opt/sweptmind/scripts/ops/backup.env.example /etc/sweptmind/backup.env
chmod 600 /etc/sweptmind/backup.env

# 3. časovač – každý den ve 3:20
cp /opt/sweptmind/scripts/ops/systemd/sweptmind-backup.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now sweptmind-backup.timer
systemctl list-timers sweptmind-backup.timer

# 4. zkouška přes systemd a kontrola
systemctl start sweptmind-backup.service
journalctl -u sweptmind-backup.service -n 30 --no-pager
```

Pak udělej zkoušku obnovy podle `restore.md`, část A.

Selhání zálohy poznáš podle `systemctl --failed` / `systemctl status sweptmind-backup.service`. Upozornění e-mailem nebo jinam součástí není – jde doplnit přes `OnFailure=` v jednotce, nebo sledováním „dead man’s switch“ službou (např. healthchecks.io: `ExecStartPost=curl -fsS https://hc-ping.com/<id>`).

### Kopie mimo server

Záloha na stejném disku jako data chrání před chybou v datech, ne před ztrátou serveru. Výběr úložiště je na tobě; skript umí dvě cesty:

| | rclone | restic |
| --- | --- | --- |
| Co to je | kopíruje složku tak, jak je | šifrovaný repozitář s deduplikací |
| Šifrování | jen když si nastavíš `crypt` remote | vždy, heslem (`RESTIC_PASSWORD_FILE`) |
| Retence | `REMOTE_RETENTION_DAYS` (maže podle stáří souborů) | `RESTIC_KEEP_DAILY` (`forget --prune`) |
| Obnova | `rclone copy` zpět – obyčejné soubory | `restic restore` – potřebuje restic a heslo |
| Kam | S3 a kompatibilní (Backblaze B2, Cloudflare R2, Wasabi), Hetzner Storage Box (SFTP/WebDAV), Google Drive… | S3/B2, SFTP (Storage Box), REST server, nebo přes rclone |

Praktické volby: **Hetzner Storage Box** (stejný poskytovatel, levné, ale stejná firma jako server) nebo **Backblaze B2 / Cloudflare R2** (jiný poskytovatel). Dump obsahuje e-maily a hashe hesel – mimo server ho ukládej šifrovaně (restic, nebo rclone `crypt`). Heslo k repozitáři musí být uložené i jinde než na serveru, jinak je kopie k ničemu.

Nastavení: `rclone config` (vytvoří remote, přihlašovací údaje drží rclone ve vlastním souboru) → `RCLONE_REMOTE=jmeno:cesta` v `/etc/sweptmind/backup.env`. Pro restic: `restic init` → `RESTIC_REPOSITORY` a `RESTIC_PASSWORD_FILE` tamtéž (plus přihlašovací údaje úložiště, např. `AWS_ACCESS_KEY_ID`). Když kopie mimo server selže, běh skončí chybou, ale místní záloha už je hotová.

## Nasazení (`deploy.sh`)

```bash
cd /opt/sweptmind
scripts/ops/deploy.sh --plan     # jen ukáže, co by se nasadilo
scripts/ops/deploy.sh            # nasadí origin/main
scripts/ops/deploy.sh v1.2.3     # nebo konkrétní tag / commit
```

Co udělá:

1. `git fetch`, vypíše commity a souhrn změn mezi tím, co běží (podle `/api/version`), a cílem.
2. **Když se liší `src/server/db/schema` nebo `drizzle/`, zastaví se** (kód 2) a vypíše postup – schéma se mění vždy ručně (viz níž).
3. Postaví novou verzi **stranou** v `/opt/sweptmind-build` (git worktree; `.env.local` je tam symlink): `yarn install --immutable`, `yarn build`. Když instalace nebo build selže, skript skončí a běžící aplikace, její `node_modules` ani `.next` se nedotkl.
4. Teprve po úspěšném buildu přepne `/opt/sweptmind` na nový commit, pustí tam `yarn install --immutable`, hotový `.next` přesune na místo (starý zůstane jako `.next.previous`) a `pm2 restart sweptmind`.
5. Kontrola: do minuty musí `http://127.0.0.1:3005/api/health` vrátit `"status":"ok"` a `/api/version` nový commit. Když ne, vypíše, kam se podívat a jak se vrátit, a skončí chybou. Sám se nevrací – rozhodnutí je na tobě.

Oproti dosavadnímu `git pull && yarn install && yarn build && pm2 restart` to hlavně znamená, že build už nepřepisuje `.next` pod běžící aplikací a že rozbitý build nic neshodí.

### Vydání se změnou schématu

```bash
scripts/ops/backup.sh
scripts/ops/deploy.sh --prepare          # postaví stranou, nic nepřepne
#   … příprava dat podle scripts/release/, pak schéma z build složky:
(cd /opt/sweptmind-build && yarn db:push)      # po přechodu na migrace: yarn db:migrate
scripts/ops/deploy.sh --schema-done      # přepne na už hotový build
```

### Návrat

```bash
scripts/ops/deploy.sh --rollback
```

Vrátí checkout na commit, který běžel před posledním nasazením (`.deploy-previous`), vezme zpět `.next.previous` (bez nového buildu), restartuje a zkontroluje. Checkout pak zůstane v „detached HEAD“ – `deploy.sh` s tím počítá; pro ruční `git pull` nejdřív `git checkout main`.

Ručně, bez skriptu:

```bash
cd /opt/sweptmind
git checkout <předchozí commit>
yarn install --immutable && yarn build && pm2 restart sweptmind
```

Návrat kódu **nevrací databázi**. Když vydání měnilo schéma, starý kód s novým schématem běžet nemusí – pak je součástí návratu obnova zálohy (`restore.md`).

### Co je ověřené a co ne

- Průchod skriptem (plán, selhaný build, nasazení, zastavení na schématu, `--prepare` + `--schema-done`, selhaná kontrola, `--rollback`) byl vyzkoušený lokálně na cvičném repozitáři s napodobeným `yarn`, `pm2` a `curl`. Skutečný build, pm2 ani server u toho nebyly.
- Že build postavený v jedné složce běží po přesunu do jiné, je vyzkoušené pro `.next/standalone/server.js` (odpovídá, vrací správné `buildId`, servíruje statické soubory). Pro `next start` vyzkoušené není.
- Skript po buildu kopíruje `public/` a `.next/static` do `.next/standalone/` (Next to u standalone výstupu sám nedělá). Když to na serveru řeší něco jiného, vypni to přes `COPY_STANDALONE_ASSETS=0`.
- **První použití:** nejdřív `--plan`, pak `--prepare` (ověří, že build stranou na serveru projde), a teprve potom ostré nasazení v klidnou dobu.

### Nasazení z GitHub Actions

Dá se doplnit workflow, které po pushi do `main` zavolá přes SSH `scripts/ops/deploy.sh` (díky kódu 2 by se u změn schématu samo zastavilo). Schválně tu není: potřebovalo by SSH klíč k serveru v GitHub secrets a rozhodnutí, jestli má mít veřejné repo cestu na server. Kdybys ho chtěl, stačí jeden job s `ssh root@server /opt/sweptmind/scripts/ops/deploy.sh`.

## Caddy – zavřít veřejné `/uploads/*`

Přílohy se stahují jen přes přihlášenou routu `GET /api/attachments/[id]`. Blok, který složku s přílohami servíroval komukoli, kdo znal adresu, musí z `/etc/caddy/Caddyfile` pryč – **po** nasazení vydání 2026-12 (starší build na `/uploads/…` ještě odkazuje).

Původní tvar (podle plánu migrace; skutečný soubor může mít navíc další direktivy):

```caddyfile
sweptmind.com {
    handle /uploads/* {
        root * /opt/sweptmind-uploads
        file_server
    }
    handle {
        reverse_proxy localhost:3005
    }
}
```

Nový tvar:

```caddyfile
sweptmind.com {
    # /uploads/* is intentionally not served – attachments go through the app
    # (/api/attachments/<id>, signed-in users only).
    handle /uploads/* {
        respond 404
    }
    handle {
        reverse_proxy localhost:3005
    }
}
```

(Stačilo by blok `handle /uploads/*` jen smazat – požadavek by pak šel do aplikace a ta by vrátila 404 nebo přesměrování na přihlášení. Výslovné `respond 404` je čitelnější a nezávisí na aplikaci.)

```bash
cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak-$(date +%F)
# … úprava …
caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy

# kontrola zvenku: existující soubor už nesmí jít stáhnout
f="$(cd /opt/sweptmind-uploads && find . -type f | head -n 1)"
curl -s -o /dev/null -w '%{http_code}\n' "https://sweptmind.com/uploads/${f#./}"    # 404
```
