#!/usr/bin/env bash
# W1.5 (Z2): de herstelproef. Ontsleutelt een dump van scripts/backup/dump.sh, herstelt hem in een
# LEGE wegwerp-database en eist dat het herstel klopt met het manifest van de dump: rijen per tabel
# (binnen de tolerantie), en exact dezelfde tabellen, views, functies, triggers, policies,
# constraints, indexen, rechten en tabellen met RLS aan (lib/backup/policy.ts, verifyInventaris).
#
# Wat hij NIET controleert (de kop van scripts/backup/inventaris.sql zegt waarom): sequencewaarden,
# default ACL's, kolomrechten en rechten van andere rollen dan anon/authenticated/service_role/PUBLIC.
# "HERSTEL OK" betekent dus: wat hierboven staat klopt, niet dat het herstel in alles gelijk is.
#
# STORAGE (sinds 7 december 2026). Bevat de dump de bestanden uit de buckets (manifest.storage,
# zie de kop van dump.sh), dan telt hij per bucket de uitgepakte bestanden en hun bytes en eist dat
# die EXACT gelijk zijn aan het manifest. Hij uploadt niets: dit bewijst dat de bestanden compleet
# in de back-up zitten, niet dat ze in een ander project terug te zetten zijn. Bevat de dump geen
# storage (secrets niet gezet, of een oudere dump), dan zegt hij dat met een ::warning en eindigt
# hij met "HERSTELPROEF GESLAAGD (ZONDER STORAGE)": de database is gecontroleerd, de bestanden niet.
# Is storage wel meegenomen maar zijn alle buckets leeg, dan zegt hij "(STORAGE MEEGENOMEN, 0
# OBJECTEN)": gecontroleerd, alleen de storage-zelftest kan dan niet.
#
# Daarna de ZELFTEST: in een transactie die wordt teruggedraaid haalt hij een policy weg, een tabel,
# RLS van een tabel, een GRANT, een constraint en een index, en eist bij elk dat de controle FAALT; met
# storage haalt hij ook een bestand weg uit de uitgepakte kopie. Slaagt de controle op een beschadigd
# herstel, dan faalt dit script: dan zei "HERSTEL OK" hierboven niets. Zelfde regel als de andere
# poorten in deze repo (AGENTS.md, "De zelftest hoort erbij").
#
# Omgeving:
#   DOEL_URL         de wegwerp-database. Moet LEEG zijn (geen tabellen of views in public): het
#                    script gooit public weg en weigert anders. In de workflow is dat de
#                    postgres-service-container van de job; nooit de productiedatabase.
#   BESTAND          het pad naar backup_<datum>_<sha>.tar.gpg.
#   GPG_PRIVATE_KEY  (optioneel) de private sleutel als ASCII-armored blok. Staat hij er, dan wordt
#                    hij in een wegwerp-GNUPGHOME geimporteerd; anders ontsleutelt gpg met je eigen
#                    sleutelring.
#   PGBIN            (optioneel) map met psql en pg_restore, minstens de versie van pg_dump.
#   TSX              (optioneel) het tsx-commando; standaard tsx op PATH, dan node_modules/.bin/tsx.
#                    tsx staat niet in package.json: in een verse checkout is er geen van beide, en
#                    dan stopt het script vooraf met exit 2 (zet TSX=<pad naar tsx>).
set -euo pipefail
: "${DOEL_URL:?DOEL_URL vereist (een lege wegwerp-database)}"
: "${BESTAND:?BESTAND vereist (pad naar de .tar.gpg)}"

HIER="$(cd "$(dirname "$0")" && pwd)"
PG="${PGBIN:+$PGBIN/}"
TSX="${TSX:-$(command -v tsx || echo "$HIER/../../node_modules/.bin/tsx")}"
# Vooraf, en niet pas bij de controle: daar las een ontbrekende tsx als "klopt niet met het manifest".
if ! command -v "$TSX" > /dev/null 2>&1; then
  echo "::error title=tsx ontbreekt::Geen tsx op '$TSX'. tsx staat niet in package.json; installeer hem (npm install -g tsx) of zet TSX=<pad naar tsx>. Er is niets hersteld of gecontroleerd." >&2
  exit 2
fi
START="$(date +%s)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/inhoud"
psql_doel() { "${PG}psql" "$DOEL_URL" -X -q -v ON_ERROR_STOP=1 "$@"; }

# 1. Ontsleutelen en uitpakken.
if [ -n "${GPG_PRIVATE_KEY:-}" ]; then
  export GNUPGHOME="$WORK/gnupg"
  mkdir -m 700 "$GNUPGHOME"
  # Zeg wat er mis is met het secret, zonder het te tonen. De eerste run (6 december 2026) eindigde
  # alleen met "gpg: no valid OpenPGP data found": er stond geen sleutelblok in het secret.
  if [[ "$GPG_PRIVATE_KEY" != *"-----BEGIN PGP PRIVATE KEY BLOCK-----"* || "$GPG_PRIVATE_KEY" != *"-----END PGP PRIVATE KEY BLOCK-----"* ]]; then
    regels=$(printf '%s\n' "$GPG_PRIVATE_KEY" | wc -l | tr -d ' ')
    echo "::error title=GPG_PRIVATE_KEY is geen sleutelblok::Het secret moet de HELE inhoud van backup-PRIVE.asc zijn, van -----BEGIN PGP PRIVATE KEY BLOCK----- tot en met -----END PGP PRIVATE KEY BLOCK-----. Nu: $regels regels, $(printf '%s' "$GPG_PRIVATE_KEY" | wc -c | tr -d ' ') tekens, begin-regel $([[ "$GPG_PRIVATE_KEY" == *BEGIN* ]] && echo aanwezig || echo ontbreekt), eind-regel $([[ "$GPG_PRIVATE_KEY" == *END* ]] && echo aanwezig || echo ontbreekt)." >&2
    exit 1
  fi
  printf '%s\n' "$GPG_PRIVATE_KEY" | gpg --batch --quiet --import
  if ! gpg --batch --list-secret-keys --with-colons | grep -q '^sec'; then
    echo "::error title=Geen private sleutel::GPG_PRIVATE_KEY bevat een blok, maar er is geen private sleutel geimporteerd (een publieke sleutel geplakt?)." >&2
    exit 1
  fi
fi
gpg --batch --quiet --decrypt "$BESTAND" | tar -xf - -C "$WORK/inhoud"
for f in manifest.json public.dump auth.dump schema.sql; do
  [ -s "$WORK/inhoud/$f" ] || { echo "::error title=Dump onvolledig::$f ontbreekt of is leeg in $(basename "$BESTAND")" >&2; exit 1; }
done
MANIFEST="$WORK/inhoud/manifest.json"
STORAGE_MEE="$(jq -r '.storage.meegenomen // false' "$MANIFEST")"
if [ "$STORAGE_MEE" = "true" ] && [ ! -s "$WORK/inhoud/storage/buckets.json" ]; then
  echo "::error title=Dump onvolledig::Het manifest zegt dat storage is meegenomen, maar storage/buckets.json ontbreekt in $(basename "$BESTAND")" >&2
  exit 1
fi
echo "Dump van $(jq -r '.dumptijd // "onbekend"' "$MANIFEST"): $(jq '.tabellen | length' "$MANIFEST") tabellen, $(jq '.policies | length' "$MANIFEST") policies"

# 2. Het doel moet leeg zijn. Dit script gooit public weg; op een database met inhoud weigert hij.
BESTAAND="$(psql_doel -tA -c "select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','p','v','m')")"
if [ "$BESTAAND" != "0" ]; then
  echo "::error title=Doel niet leeg::DOEL_URL heeft $BESTAAND tabellen of views in public. De herstelproef draait alleen op een lege wegwerp-database." >&2
  exit 1
fi
psql_doel -c "drop schema if exists public cascade"

# 3. Wat het herstel vooraf nodig heeft: de rollen uit het manifest (als NOLOGIN-stubs), auth- en
#    vault-schema met de auth-functies, en de extensies van de bron voor zover deze PostgreSQL ze
#    heeft. Een extensie die hier niet bestaat (supabase_vault, pg_graphql) is geen fout zolang
#    niets in public hem nodig heeft; heeft iets hem wel nodig, dan faalt pg_restore hieronder hardop.
jq -r '.rollen[]' "$MANIFEST" | while read -r rol; do
  psql_doel -v rol="$rol" <<'SQL'
select format('create role %I nologin', :'rol') where not exists (select 1 from pg_roles where rolname = :'rol') \gexec
SQL
done
psql_doel -f "$HIER/supabase-stubs.sql"
jq -r '.extensies[] | "\(.naam) \(.schema)"' "$MANIFEST" | while read -r naam schema; do
  [ "$schema" = "public" ] && continue  # public bestaat nog niet; hieronder, na het schema
  psql_doel -v naam="$naam" -v schema="$schema" <<'SQL' 2>/dev/null || echo "  extensie $naam ($schema) niet beschikbaar hier; overgeslagen"
select format('create schema if not exists %I', :'schema') \gexec
select format('create extension if not exists %I schema %I', :'naam', :'schema') \gexec
SQL
done

# 4. Herstellen. auth eerst, met zijn primaire sleutels (de FK's in public wijzen ernaar) maar
#    zonder zijn triggers (die kunnen een functie in public aanroepen die er dan nog niet is); dan
#    public helemaal; dan de triggers van auth. Zonder --exit-on-error gaat pg_restore door na een
#    fout en eindigt hij met een waarschuwing; dan zou een half herstel hier verder gaan.
"${PG}pg_restore" -l "$WORK/inhoud/auth.dump" > "$WORK/auth.lijst"
grep -v ' TRIGGER ' "$WORK/auth.lijst" > "$WORK/auth-zonder-triggers.lijst" || true
grep -e '^;' -e ' TRIGGER ' "$WORK/auth.lijst" > "$WORK/auth-triggers.lijst" || true
"${PG}pg_restore" -d "$DOEL_URL" --no-owner --exit-on-error -L "$WORK/auth-zonder-triggers.lijst" "$WORK/inhoud/auth.dump"
"${PG}pg_restore" -l "$WORK/inhoud/public.dump" > "$WORK/public.lijst"
if jq -e '.extensies[] | select(.schema == "public")' "$MANIFEST" > /dev/null; then
  # Extensies in public: eerst het schema, dan de extensie, dan de rest.
  psql_doel -c "create schema if not exists public"
  jq -r '.extensies[] | select(.schema == "public") | .naam' "$MANIFEST" | while read -r naam; do
    psql_doel -v naam="$naam" <<'SQL'
select format('create extension if not exists %I schema public', :'naam') \gexec
SQL
  done
  grep -v ' SCHEMA - public ' "$WORK/public.lijst" > "$WORK/public.lijst2" && mv "$WORK/public.lijst2" "$WORK/public.lijst"
fi
"${PG}pg_restore" -d "$DOEL_URL" --no-owner --exit-on-error -L "$WORK/public.lijst" "$WORK/inhoud/public.dump"
"${PG}pg_restore" -d "$DOEL_URL" --no-owner --exit-on-error -L "$WORK/auth-triggers.lijst" "$WORK/inhoud/auth.dump"

# 5. De controle.
psql_doel -tA -f "$HIER/inventaris.sql" > "$WORK/herstel.json"
DUUR=$(( $(date +%s) - START ))
if ! "$TSX" "$HIER/verify-restore.ts" "$MANIFEST" "$WORK/herstel.json" --storage "$WORK/inhoud/storage"; then
  echo "::error title=Herstelproef mislukt::Het herstel van $(basename "$BESTAND") klopt niet met het manifest (zie hierboven)." >&2
  exit 1
fi
echo "Herstel klopt met het manifest, in ${DUUR}s."

# 6. De zelftest. Elke beschadiging draait in een transactie die wordt teruggedraaid; de inventaris
#    leest binnen die transactie, dus hij ziet de beschadiging en de database blijft heel.
[ "${ZELFTEST:-ja}" = "nee" ] && { echo "Zelftest overgeslagen (ZELFTEST=nee)."; exit 0; }
EEN_POLICY="$(jq -r '.policies[0] // empty' "$MANIFEST")"
EEN_TABEL="$(jq -r '.tabellen[0] // empty' "$MANIFEST")"
EEN_RLS="$(jq -r '.rls[0] // empty' "$MANIFEST")"
# Een recht van een tabel, als "tabel <naam> <rol> <RECHT>"; tabelnamen hebben geen spaties.
EEN_RECHT="$(jq -r '[.rechten[] | select(startswith("tabel "))][0] // empty' "$MANIFEST")"
# Een constraint als "tabel.naam type", en een index die NIET achter een constraint staat (die laat
# zich niet los droppen; ze heten als hun constraint).
EEN_CONSTRAINT="$(jq -r '.constraints[0] // empty' "$MANIFEST")"
EEN_INDEX="$(jq -r '([.constraints[] | split(" ")[0]]) as $c | [.indexen[] | select(. as $i | $c | index($i) | not)][0] // empty' "$MANIFEST")"
if [ -z "$EEN_POLICY" ] || [ -z "$EEN_TABEL" ] || [ -z "$EEN_RLS" ] || [ -z "$EEN_RECHT" ] || [ -z "$EEN_CONSTRAINT" ] || [ -z "$EEN_INDEX" ]; then
  echo "::error title=Zelftest kan niet::Het manifest heeft geen policy, tabel, tabel met RLS, tabelrecht, constraint of losse index om weg te laten; dan toetst deze proef niet wat hij belooft." >&2
  exit 1
fi
zelftest() {
  local wat="$1" sql="$2"
  { echo "set client_min_messages = warning; begin;"; echo "$sql"; cat "$HIER/inventaris.sql"; echo "rollback;"; } \
    | psql_doel -tA > "$WORK/beschadigd.json"
  if "$TSX" "$HIER/verify-restore.ts" "$MANIFEST" "$WORK/beschadigd.json" > "$WORK/beschadigd.uit"; then
    echo "::error title=Zelftest mislukt::Het herstel zonder $wat werd goedgekeurd. De controle zegt dus niets." >&2
    exit 1
  fi
  echo "zelftest ok: zonder $wat afgekeurd ($(grep -m1 '^FAIL' "$WORK/beschadigd.uit" | cut -c1-120))"
}
zelftest "policy ${EEN_POLICY}" \
  "$(jq -rn --arg p "$EEN_POLICY" '($p | index(".")) as $i | "drop policy \"\($p[$i+1:])\" on public.\"\($p[:$i])\";"')"
zelftest "tabel ${EEN_TABEL}" "drop table public.\"${EEN_TABEL}\" cascade;"
zelftest "RLS op ${EEN_RLS}" "alter table public.\"${EEN_RLS}\" disable row level security;"
read -r _ R_TABEL R_ROL R_RECHT <<< "$EEN_RECHT"
zelftest "recht ${R_RECHT} van ${R_ROL} op ${R_TABEL}" "revoke ${R_RECHT} on public.\"${R_TABEL}\" from ${R_ROL};"
C_NAAM="${EEN_CONSTRAINT% *}"
zelftest "constraint ${EEN_CONSTRAINT}" \
  "$(jq -rn --arg p "$C_NAAM" '($p | index(".")) as $i | "alter table public.\"\($p[:$i])\" drop constraint \"\($p[$i+1:])\" cascade;"')"
zelftest "index ${EEN_INDEX}" \
  "$(jq -rn --arg p "$EEN_INDEX" '($p | index(".")) as $i | "drop index public.\"\($p[$i+1:])\";"')"

# Storage: een bestand weg uit de uitgepakte kopie (de tar zelf blijft heel) moet afgekeurd worden.
if [ "$STORAGE_MEE" = "true" ] && [ "$(jq -r '.storage.objecten // 0' "$MANIFEST")" -gt 0 ]; then
  EEN_OBJECT="$(find "$WORK/inhoud/storage/objecten" -type f | sort | head -1)"
  if [ -z "$EEN_OBJECT" ]; then
    echo "::error title=Zelftest kan niet::Het manifest noemt storage-objecten, maar er staat geen bestand in de uitgepakte dump." >&2
    exit 1
  fi
  rm -f "$EEN_OBJECT"
  if "$TSX" "$HIER/verify-restore.ts" "$MANIFEST" "$WORK/herstel.json" --storage "$WORK/inhoud/storage" > "$WORK/storage-beschadigd.uit"; then
    echo "::error title=Zelftest mislukt::De back-up zonder storage-object ${EEN_OBJECT#"$WORK"/inhoud/storage/objecten/} werd goedgekeurd. De storagecontrole zegt dus niets." >&2
    exit 1
  fi
  echo "zelftest ok: zonder een storage-object afgekeurd ($(grep -m1 '^FAIL storage' "$WORK/storage-beschadigd.uit" | cut -c1-120))"
  echo "HERSTELPROEF GESLAAGD: $(basename "$BESTAND")"
elif [ "$STORAGE_MEE" = "true" ]; then
  # Storage IS meegenomen en gecontroleerd (de buckets bestaan, alleen leeg). Niet "zonder storage"
  # zeggen: dan gaat de eigenaar zoeken naar secrets die er wel staan. Alleen de zelftest kan niet,
  # want er is geen bestand om weg te halen.
  echo "HERSTELPROEF GESLAAGD (STORAGE MEEGENOMEN, 0 OBJECTEN): $(basename "$BESTAND"); de buckets zijn leeg, de storage-zelftest kon daarom niet"
else
  echo "HERSTELPROEF GESLAAGD (ZONDER STORAGE): $(basename "$BESTAND"); de bestanden in de buckets zitten niet in deze dump"
fi
