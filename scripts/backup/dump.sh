#!/usr/bin/env bash
# W1.5 (Z2): de dagelijkse dump. Maakt EEN versleuteld bestand, backup_<datum>_<sha>.tar.gpg, met:
#
#   public.dump    pg_dump -Fc van het schema public: tabellen, data, views, functies, triggers,
#                  policies, RLS en de rechten (GRANTs aan anon/authenticated/service_role).
#   auth.dump      pg_dump -Fc van auth.users en auth.identities. public verwijst er met FK's naar
#                  (user_roles, user_agencies, ...); zonder die rijen is een herstel niet te laden,
#                  en zonder accounts horen de rollen in public bij niemand.
#   schema.sql     alleen het schema van public, als leesbare tekst (diffen, nalezen, noodgeval
#                  zonder pg_restore). --no-owner: de eigenaarsrollen van Supabase bestaan elders niet.
#   manifest.json  scripts/backup/inventaris.sql op de bron plus `dumptijd`: rijen per tabel,
#                  tabellen, RLS, views, functies, triggers, policies, rollen en extensies, en
#                  `storage` (per bucket objecten en bytes, of meegenomen: false met de reden). De
#                  herstelproef (restore-test.sh) eist dat het herstel daarmee klopt.
#   storage/       buckets.json, policies.json en objecten/<bucket>/<pad> (zie hieronder).
#
# Waarom -Fc en niet --no-owner --no-privileges bij het dumpen: het custom-formaat bewaart alles en
# laat het herstel kiezen. restore-test.sh herstelt met --no-owner (supabase_admin en co bestaan
# elders niet), maar MET de rechten: welke rol welke functie mag aanroepen IS het beveiligingsmodel
# (zie check-rpc-rechten), en een herstel zonder GRANTs is een andere database. De rollen die die
# rechten noemen staan in het manifest, zodat het herstel ze eerst als stub kan aanmaken.
#
# Wat er NIET in zit, met opzet: de vault (vault.secrets, de OAuth-refresh-tokens per bureau). Die is
# versleuteld met een sleutel die Supabase buiten de database bewaart; een kopie ervan is elders
# onleesbaar. Na een herstel naar een ander project koppelen de bureaus opnieuw. Ook niet: de rest
# van het auth-schema (sessies, refresh tokens: na een herstel logt iedereen opnieuw in, en dat is
# de bedoeling).
#
# STORAGE GAAT MEE, SINDS 7 DECEMBER 2026, ALS DE SECRETS ER ZIJN. De bestanden in de buckets
# (client-files: rapport- en analyse-PDF's en klantlogo's; agency-logos: bureaulogo's, migratie 068;
# en elke andere bucket die er staat, zoals meta-creatives zodra die bestaat) staan in de
# objectopslag van Supabase, buiten Postgres; pg_dump ziet alleen de metadata in storage.objects.
# Met SUPABASE_URL en SUPABASE_SERVICE_ROLE_KEY haalt scripts/backup/storage-dump.mjs ALLE objecten
# van ALLE buckets op via de Storage-API, met de lijst van buckets en hun instellingen
# (storage/buckets.json), en eist dat het aantal per bucket gelijk is aan storage.objects. De
# policies op storage.objects gaan als tekst mee (storage/policies.json, uit pg_policies), om ze
# elders met de hand terug te zetten. Alles in dezelfde versleutelde tar, en de aantallen en bytes
# per bucket in manifest.storage; de herstelproef telt ze na. Zonder die twee secrets gaat de
# databasedump door zonder bestanden, met een notice en `storage.meegenomen: false` in het
# manifest. Terugzetten in een ander project is handwerk: buckets aanmaken volgens buckets.json
# (publiek/prive), policies uit policies.json, bestanden uploaden. Dat is niet geautomatiseerd en
# niet getest; de herstelproef bewijst alleen dat de bestanden compleet in de back-up zitten.
#
# No-go: nooit een onversleuteld bestand buiten de tijdelijke map (die wordt altijd opgeruimd), nooit
# secrets in de repo. GPG_RECIPIENT is de PUBLIEKE sleutel (ASCII-armored blok); de runner heeft geen
# sleutelring, dus hij wordt hier in een wegwerp-GNUPGHOME geimporteerd. Lokaal mag GPG_RECIPIENT ook
# een sleutel-id uit je eigen sleutelring zijn.
#
# Faalt de eerste stap met "password authentication failed for user postgres" (6 december 2026, de
# eerste run): dan bereikt de runner de pooler wel, maar klopt het wachtwoord in DATABASE_URL niet.
# Meestal een leesteken als @ # / ? % : in het wachtwoord (URL-codeer het, of reset naar alleen
# letters en cijfers) of nog het oude wachtwoord.
#
# Omgeving: DATABASE_URL, GPG_RECIPIENT (verplicht); SUPABASE_URL en SUPABASE_SERVICE_ROLE_KEY
# (optioneel, voor storage; node 20+ op PATH); PGBIN (map met pg_dump/psql, standaard PATH);
# UIT (doelmap, standaard ./backup-uit). Schrijft `bestand=<pad>` naar GITHUB_OUTPUT als die bestaat.
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL vereist}"
: "${GPG_RECIPIENT:?GPG_RECIPIENT vereist}"

HIER="$(cd "$(dirname "$0")" && pwd)"
PG="${PGBIN:+$PGBIN/}"
UIT="${UIT:-backup-uit}"
SHA="$(git rev-parse --short=12 HEAD 2>/dev/null || echo unknown)"
DATE="$(date -u +%Y-%m-%d)"
BASE="backup_${DATE}_${SHA}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/inhoud" "$UIT"

# 1. Het manifest eerst. Het leest niet uit dezelfde snapshot als pg_dump; daarom vergelijkt de
#    herstelproef rijen met de tolerantie uit lib/backup/policy.ts. Om 03:00 schrijft er niets (de
#    sync is om 05:00), dus in de praktijk tellen ze gelijk.
DUMPTIJD="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
"${PG}psql" "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -tA -f "$HIER/inventaris.sql" > "$WORK/inventaris.json"
jq --arg t "$DUMPTIJD" --arg sha "$SHA" '. + {dumptijd: $t, git_sha: $sha}' "$WORK/inventaris.json" > "$WORK/inhoud/manifest.json"

# 2. De dumps.
"${PG}pg_dump" "$DATABASE_URL" -Fc --schema=public -f "$WORK/inhoud/public.dump"
"${PG}pg_dump" "$DATABASE_URL" -Fc --table=auth.users --table=auth.identities -f "$WORK/inhoud/auth.dump"
"${PG}pg_dump" "$DATABASE_URL" --schema-only --schema=public --no-owner -f "$WORK/inhoud/schema.sql"

# 2b. Storage. De policies en de telling uit storage.objects komen uit de database en mogen falen
#     (een rol zonder leesrecht op storage): dan alleen geen tegenproef, met een waarschuwing. De
#     bestanden zelf: alleen met beide secrets; een fout DAARIN laat de dump falen, want een
#     back-up die zegt dat hij storage heeft maar bestanden mist, is erger dan geen.
mkdir -p "$WORK/inhoud/storage"
if ! "${PG}psql" "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -tA -c "select coalesce(json_agg(json_build_object('naam', policyname, 'tabel', tablename, 'cmd', cmd, 'rollen', roles, 'permissive', permissive, 'using', qual, 'check', with_check) order by tablename, policyname), '[]') from pg_policies where schemaname = 'storage'" > "$WORK/inhoud/storage/policies.json"; then
  echo "::warning title=Storage-policies niet gelezen::pg_policies voor schema storage was niet leesbaar; de policies zitten niet in deze dump."
  echo '[]' > "$WORK/inhoud/storage/policies.json"
fi
TABEL_ARG=()
if "${PG}psql" "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -tA -c "select coalesce(json_object_agg(bucket_id, n), '{}') from (select bucket_id, count(*) n from storage.objects group by bucket_id) t" > "$WORK/storage-tabel.json"; then
  TABEL_ARG=(--tabel "$WORK/storage-tabel.json")
else
  echo "::warning title=Geen tegenproef voor storage::storage.objects was niet leesbaar; de opgehaalde objecten worden niet tegen de tabel geteld."
  echo 'null' > "$WORK/storage-tabel.json"
fi
if [ -n "${SUPABASE_URL:-}" ] && [ -n "${SUPABASE_SERVICE_ROLE_KEY:-}" ]; then
  node "$HIER/storage-dump.mjs" "$WORK/inhoud/storage" "${TABEL_ARG[@]}" > "$WORK/storage.json"
  jq --slurpfile t "$WORK/storage-tabel.json" '. + {tabel: $t[0]}' "$WORK/storage.json" > "$WORK/storage-met-tabel.json"
else
  echo "::notice title=Storage overgeslagen::SUPABASE_URL of SUPABASE_SERVICE_ROLE_KEY staat niet in de repo-secrets. De databasedump gaat door, ZONDER de bestanden in de buckets. Zie de kop van .github/workflows/backup.yml."
  jq -n '{meegenomen: false, reden: "SUPABASE_URL of SUPABASE_SERVICE_ROLE_KEY niet gezet"}' > "$WORK/storage-met-tabel.json"
fi
jq --slurpfile s "$WORK/storage-met-tabel.json" '. + {storage: $s[0]}' "$WORK/inhoud/manifest.json" > "$WORK/manifest.tmp" && mv "$WORK/manifest.tmp" "$WORK/inhoud/manifest.json"

# 3. Versleutelen. Alles in een tar, zodat de delen niet los van elkaar kunnen raken.
if [[ "$GPG_RECIPIENT" == *"BEGIN PGP PUBLIC KEY BLOCK"* ]]; then
  export GNUPGHOME="$WORK/gnupg"
  mkdir -m 700 "$GNUPGHOME"
  printf '%s\n' "$GPG_RECIPIENT" | gpg --batch --quiet --import
  ONTVANGER="$(gpg --batch --with-colons --list-keys | awk -F: '$1=="fpr"{print $10; exit}')"
else
  ONTVANGER="$GPG_RECIPIENT"
fi
tar -cf - -C "$WORK/inhoud" manifest.json schema.sql public.dump auth.dump storage \
  | gpg --batch --yes --trust-model always --encrypt --recipient "$ONTVANGER" --output "$UIT/${BASE}.tar.gpg"

TABELLEN="$(jq '.tabellen | length' "$WORK/inhoud/manifest.json")"
RIJEN="$(jq '[.rijen[]] | add // 0' "$WORK/inhoud/manifest.json")"
STORAGE="$(jq -r 'if .storage.meegenomen then "\(.storage.objecten) storage-objecten in \(.storage.buckets | length) buckets" else "storage niet meegenomen" end' "$WORK/inhoud/manifest.json")"
echo "Dump klaar: $UIT/${BASE}.tar.gpg ($TABELLEN tabellen in public, $RIJEN rijen, $STORAGE, $(du -h "$UIT/${BASE}.tar.gpg" | cut -f1))"
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "bestand=$UIT/${BASE}.tar.gpg" >> "$GITHUB_OUTPUT"
  echo "naam=${BASE}" >> "$GITHUB_OUTPUT"
fi
# Bewaren doet de workflow (actions/upload-artifact, zie de kop van .github/workflows/backup.yml).
# Lokaal blijft het bestand in $UIT staan; dat is versleuteld en mag dus blijven liggen.
