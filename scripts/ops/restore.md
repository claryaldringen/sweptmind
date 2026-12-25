# Obnova ze zálohy

Záloha z `scripts/ops/backup.sh` je složka `/var/backups/sweptmind/<čas v UTC>/`:

| Soubor           | Co to je                                                                  |
| ---------------- | ------------------------------------------------------------------------- |
| `db.dump`        | `pg_dump --format=custom --no-owner --no-privileges` databáze `sweptmind` |
| `uploads.tar.gz` | složka s přílohami (v archivu jako `sweptmind-uploads/…`)                 |
| `SHA256SUMS`     | kontrolní součty obou souborů                                             |
| `MANIFEST`       | čas, databáze, verze `pg_dump`, commit aplikace v době zálohy             |

Příkazy pro dump a obnovu byly vyzkoušené na lokálním PostgreSQL 16 (pomocná databáze): záloha skriptem → smazání databáze → obnova níže uvedeným `pg_restore` → stejné počty řádků, indexů a omezení, a `drizzle-kit push` proti obnovené databázi hlásil „No changes detected“. Na serveru vyzkoušené nejsou – **první zkoušku obnovy (část A) udělej hned po zapnutí záloh**, ne až bude potřeba.

Všude níž:

```bash
B=/var/backups/sweptmind/<čas>          # vybraná záloha
(cd "$B" && sha256sum -c SHA256SUMS)    # obě řádky musí být OK
cat "$B/MANIFEST"
```

Z off-site kopie si složku nejdřív stáhni: `rclone copy <remote>/<čas> "$B"`, nebo `restic restore latest --tag sweptmind --target /var/backups/sweptmind/restored` (složka pak bude pod `…/restored/var/backups/sweptmind/<čas>`).

## A. Zkouška obnovy (nic neohrozí, dělej občas)

Obnoví zálohu do vedlejší databáze a přílohy do `/tmp`.

```bash
sudo -u postgres createdb sweptmind_restore_test
sudo -u postgres pg_restore --no-owner --no-privileges --exit-on-error --single-transaction \
  --dbname=sweptmind_restore_test "$B/db.dump"

sudo -u postgres psql sweptmind_restore_test -c \
  "SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM tasks) AS tasks, (SELECT max(created_at) FROM tasks) AS newest_task"

mkdir -p /tmp/restore-test && tar -xzf "$B/uploads.tar.gz" -C /tmp/restore-test
find /tmp/restore-test -type f | wc -l     # porovnej s: find /opt/sweptmind-uploads -type f | wc -l

sudo -u postgres dropdb sweptmind_restore_test
rm -r /tmp/restore-test
```

Když `pg_restore` hlásí `unsupported version … in file header`, je starší než `pg_dump`, který zálohu psal (řádek `pg_dump=` v `MANIFEST`) – použij stejnou verzi, např. `/usr/lib/postgresql/17/bin/pg_restore`. Dump psaný verzí 17 jde do serveru 16 obnovit jen bez `--exit-on-error --single-transaction` (jediná chyba `unrecognized configuration parameter "transaction_timeout"` je neškodná); to se týká zálohy `pre-2026-12`, zálohy z `backup.sh` píše `pg_dump` ve verzi serveru. Zkouška obnovy proběhla 25. 12. 2026.

(`sudo -u postgres` předpokládá běžnou instalaci, kde má systémový uživatel `postgres` přístup přes peer auth. Jinak použij `psql`/`pg_restore` s `--dbname="$DATABASE_URL"` na úrovni serveru – `createdb` vyžaduje právo `CREATEDB`.)

## B. Obnova naostro na stejném serveru

Přepíše současná data stavem ze zálohy. Všechno, co vzniklo po záloze, zmizí.

```bash
# 1. Zastav aplikaci a časovače, ať do databáze nic nepíše
pm2 stop sweptmind
systemctl stop sweptmind-push.timer sweptmind-gcal-sync.timer sweptmind-gcal-renew.timer sweptmind-backup.timer

# 2. Schovej si současný stav (kdyby byla záloha horší, než čekáš)
sudo -u postgres pg_dump --format=custom --file=/var/backups/sweptmind/before-restore.dump sweptmind
mv /opt/sweptmind-uploads /opt/sweptmind-uploads.before-restore

# 3. Databáze: novou vedle, pak prohodit jména (stará zůstane jako sweptmind_old)
OWNER="$(sudo -u postgres psql -Atc "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = 'sweptmind'")"
sudo -u postgres createdb --owner="$OWNER" sweptmind_new
sudo -u postgres pg_restore --no-owner --no-privileges --role="$OWNER" --exit-on-error --single-transaction \
  --dbname=sweptmind_new "$B/db.dump"
sudo -u postgres psql -v ON_ERROR_STOP=1 \
  -c "ALTER DATABASE sweptmind RENAME TO sweptmind_old" \
  -c "ALTER DATABASE sweptmind_new RENAME TO sweptmind"

# 4. Přílohy
tar -xzf "$B/uploads.tar.gz" -C /opt
ls -ld /opt/sweptmind-uploads      # vlastník a práva jako u …before-restore? (tar je zachovává)

# 5. Kód musí odpovídat schématu v záloze – commit je v MANIFESTu (app_commit)
cd /opt/sweptmind && git rev-parse HEAD
#    Když se liší a mezi nimi se měnilo schéma, vrať i kód:
#    git checkout <app_commit> && yarn install --immutable && yarn build

# 6. Start a kontrola
pm2 start sweptmind
systemctl start sweptmind-push.timer sweptmind-gcal-sync.timer sweptmind-gcal-renew.timer sweptmind-backup.timer
curl -s http://127.0.0.1:3005/api/health

# 7. Až je jisté, že je vše v pořádku (dny, ne minuty)
sudo -u postgres dropdb sweptmind_old
rm -r /opt/sweptmind-uploads.before-restore
rm /var/backups/sweptmind/before-restore.dump
```

Poznámky:

- `--role="$OWNER"` zařídí, že obnovené tabulky patří uživateli, pod kterým se aplikace připojuje (dump je bez vlastníků). Když aplikace používá přímo `postgres`, nic se tím nemění.
- Krok 3 selže na `database "sweptmind" is being accessed by other users`, když ještě něco drží spojení – zkontroluj `pm2 list` a časovače, případně `sudo -u postgres psql -c "SELECT pid, application_name, state FROM pg_stat_activity WHERE datname = 'sweptmind'"`.
- Dump obsahuje i schéma `drizzle` (evidence migrací), pokud už existuje, takže po obnově `yarn db:migrate` naváže správně.

## C. Obnova na nový server

1. Postav server podle CLAUDE.md „Deployment“ (Node, yarn, pm2, Caddy, PostgreSQL 16 nebo novější – starší verze dump z novější nepřečte) a obnov `/opt/sweptmind/.env.local`. **`.env.local` v záloze není** (jsou v něm tajemství) – měj jeho kopii bezpečně jinde; bez `AUTH_SECRET` se všichni odhlásí, bez `VAPID_*` přestanou chodit web push notifikace na už přihlášená zařízení.
2. Vytvoř databázového uživatele a prázdnou databázi `sweptmind`, pak `pg_restore` jako v části B, krok 3 (bez přejmenovávání – obnov rovnou do `sweptmind`).
3. Rozbal přílohy (`tar -xzf uploads.tar.gz -C /opt`).
4. `git checkout <app_commit z MANIFESTu>` (nebo novější, pokud se neměnilo schéma), `yarn install --immutable && yarn build`, start přes pm2, časovače, Caddy.
