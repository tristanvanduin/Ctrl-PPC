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
#                  tabellen, RLS, views, functies, triggers, policies, rollen en extensies. De
#                  herstelproef (restore-test.sh) eist dat het herstel daarmee klopt.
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
# STORAGE GAAT NIET MEE. De app gebruikt drie Supabase Storage-buckets: client-files (rapport- en
# analyse-PDF's, logo's van klanten), agency-logos (logo's die bureaus uploaden, migratie 068) en
# meta-creatives (beelden van Meta-creatives). storage.objects in de database is alleen de
# metadata; de bestanden zelf staan in de objectopslag van Supabase, buiten Postgres, en pg_dump
# ziet ze niet. Ook de buckets en de policies op storage.objects zitten niet in deze dump (hij dumpt
# public, en van auth alleen users en identities). Na een verloren project zijn die bestanden dus
# weg, en wijzen rijen in public die een storagepad noemen nergens meer naar. Herstel elders:
# agency-logos en zijn vier policies komen terug door migratie 068 opnieuw te draaien; client-files
# en meta-creatives staan in geen migratie en worden met de hand aangemaakt (privé); de logo's
# uploaden bureaus opnieuw, de PDF's maak je opnieuw. Wie de bestanden wel wil bewaren: een tweede
# artifact via de Storage-API met de service-role-sleutel. Dat is nog niet gebouwd.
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
# Omgeving: DATABASE_URL, GPG_RECIPIENT (verplicht); PGBIN (map met pg_dump/psql, standaard PATH);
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

# 3. Versleutelen. Alles in een tar, zodat de vier delen niet los van elkaar kunnen raken.
if [[ "$GPG_RECIPIENT" == *"BEGIN PGP PUBLIC KEY BLOCK"* ]]; then
  export GNUPGHOME="$WORK/gnupg"
  mkdir -m 700 "$GNUPGHOME"
  printf '%s\n' "$GPG_RECIPIENT" | gpg --batch --quiet --import
  ONTVANGER="$(gpg --batch --with-colons --list-keys | awk -F: '$1=="fpr"{print $10; exit}')"
else
  ONTVANGER="$GPG_RECIPIENT"
fi
tar -cf - -C "$WORK/inhoud" manifest.json schema.sql public.dump auth.dump \
  | gpg --batch --yes --trust-model always --encrypt --recipient "$ONTVANGER" --output "$UIT/${BASE}.tar.gpg"

TABELLEN="$(jq '.tabellen | length' "$WORK/inhoud/manifest.json")"
RIJEN="$(jq '[.rijen[]] | add // 0' "$WORK/inhoud/manifest.json")"
echo "Dump klaar: $UIT/${BASE}.tar.gpg ($TABELLEN tabellen in public, $RIJEN rijen, $(du -h "$UIT/${BASE}.tar.gpg" | cut -f1))"
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "bestand=$UIT/${BASE}.tar.gpg" >> "$GITHUB_OUTPUT"
  echo "naam=${BASE}" >> "$GITHUB_OUTPUT"
fi
# Bewaren doet de workflow (actions/upload-artifact, zie de kop van .github/workflows/backup.yml).
# Lokaal blijft het bestand in $UIT staan; dat is versleuteld en mag dus blijven liggen.
