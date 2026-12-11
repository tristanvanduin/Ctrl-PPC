#!/usr/bin/env bash
# De SQL-proef van migratie 139 tegen een WEGWERP-Postgres (nooit de echte database): initdb in een tijdelijke map, een
# eigen poort en socket, en daarna stoppen op het PID van de server. Niet in scripts/gates.sh (die moet snel blijven
# en heeft geen Postgres nodig); draaien na elke wijziging aan 139 of aan de RLS-functies die hij vervangt.
#
#   bash scripts/proef-139/proef.sh              de proef en de zelftest
#   PG_BIN=/pad/naar/postgres/bin bash ...       een andere Postgres (standaard /usr/lib/postgresql/16/bin)
#
# Wat hij doet:
#   1. Database "voor": stub.sql + data.sql (de stand van vóór 139), en een momentopname van wat elke gebruiker met
#      hoogstens één bureau via RLS ziet (snapshot.sql).
#   2. Database "na": hetzelfde plus migratie 139, TWEE keer (idempotent), en dezelfde momentopname. Die moet gelijk
#      zijn, op het ene bedoelde verschil na: een beheerder ziet de user_clients-rijen van collega's niet meer voor een
#      klant buiten zijn bureau (de regels "clients" van gebruiker 1 en 5). Die regels laat de vergelijking weg; eis
#      2a van proef.sql toetst ze apart.
#   3. proef.sql op "na": gemengde lidmaatschappen, rechten, de domeinfunctie.
#
# DE ZELFTEST: daarna draait dezelfde proef op databases waarin de migratie een bekende fout terugkrijgt; de proef moet
# daar op de genoemde eis falen, anders faalt het script (dan zei "GESLAAGD" hierboven niets):
#   - zonder de klantgrens in user_clients_read (review 10 december 2026): eis 2a;
#   - zonder het filter op gedeactiveerde en verwijderde beheerders (tweede controle 10 december 2026): eis 5g.
#
# Exitcodes: 0 geslaagd, 1 gefaald, 3 niet gedraaid (geen Postgres gevonden; overgeslagen is niet groen).
set -euo pipefail
HIER="$(cd "$(dirname "$0")" && pwd)"
MIGRATIE="$HIER/../migrations/139_uitnodigingen_en_aansluiten.sql"
PG_BIN="${PG_BIN:-/usr/lib/postgresql/16/bin}"
if [[ ! -x "$PG_BIN/initdb" || ! -x "$PG_BIN/pg_ctl" ]] || ! command -v psql >/dev/null; then
  echo "NIET GEDRAAID: geen Postgres in $PG_BIN (zet PG_BIN)"; exit 3
fi
MAP="$(mktemp -d)"
POORT="${PROEF_POORT:-$((20000 + RANDOM % 20000))}"
ALS=()
if [[ "$(id -u)" == "0" ]]; then chown postgres "$MAP"; ALS=(runuser -u postgres --); fi
PID=""
stop() {
  if [[ -n "$PID" ]] && kill -0 "$PID" 2>/dev/null; then kill -INT "$PID" 2>/dev/null || true; for _ in $(seq 1 50); do kill -0 "$PID" 2>/dev/null || break; sleep 0.1; done; fi
  rm -rf "$MAP"
}
trap stop EXIT
"${ALS[@]}" "$PG_BIN/initdb" -D "$MAP/data" -U postgres -A trust >/dev/null
"${ALS[@]}" "$PG_BIN/pg_ctl" -D "$MAP/data" -l "$MAP/log" -w -o "-p $POORT -k $MAP -c listen_addresses=''" start >/dev/null
PID="$(head -1 "$MAP/data/postmaster.pid")"
PSQL=(psql -h "$MAP" -p "$POORT" -U postgres -X -q -v ON_ERROR_STOP=1)
STIL=(env PGOPTIONS="-c client_min_messages=warning")

basis() { # $1 database
  "${PSQL[@]}" -d postgres -c "create database $1" >/dev/null
  "${STIL[@]}" "${PSQL[@]}" -d "$1" -f "$HIER/stub.sql" >/dev/null
  "${STIL[@]}" "${PSQL[@]}" -d "$1" -f "$HIER/data.sql" >/dev/null
}
momentopname() { # $1 database, $2 uitvoerbestand
  "${STIL[@]}" "${PSQL[@]}" -d "$1" -v uit="$2" -f "$HIER/snapshot.sql" >/dev/null
}
BEDOELD='^(10000000-0000-0000-0000-000000000001|50000000-0000-0000-0000-000000000005) clients\|'

echo "== 1. vóór 139"
basis voor
momentopname voor "$MAP/snap.voor"
echo "== 2. 139, twee keer"
basis na
"${STIL[@]}" "${PSQL[@]}" -d na -f "$MIGRATIE" >/dev/null
"${STIL[@]}" "${PSQL[@]}" -d na -f "$MIGRATIE" >/dev/null && echo "ok  139 twee keer zonder fout (idempotent)"
momentopname na "$MAP/snap.na"
REGELS="$(wc -l < "$MAP/snap.na")"
if [[ "$REGELS" -lt 90 ]]; then echo "PROEF 139 GEFAALD: de momentopname is te kort ($REGELS regels)"; exit 1; fi
if diff <(grep -Ev "$BEDOELD" "$MAP/snap.voor") <(grep -Ev "$BEDOELD" "$MAP/snap.na"); then
  echo "ok  gebruikers met hoogstens één bureau zien na 139 hetzelfde ($REGELS regels, op het bedoelde verschil na)"
else
  echo "PROEF 139 GEFAALD: de momentopname verschilt buiten het bedoelde verschil"; exit 1
fi
if [[ "$(diff "$MAP/snap.voor" "$MAP/snap.na" | grep -c '^[<>]')" != "4" ]]; then
  echo "PROEF 139 GEFAALD: het bedoelde verschil (twee regels) is er niet"; exit 1
fi
echo "== 3. de eisen"
if UIT="$("${PSQL[@]}" -d na -f "$HIER/proef.sql" 2>&1)"; then
  echo "$UIT" | sed -n 's/^psql:[^ ]* NOTICE:  //p; s/^ *\(PROEF 139 GESLAAGD\)$/\1/p'
else
  echo "$UIT" | tail -5; echo "PROEF 139 GEFAALD"; exit 1
fi

echo "== zelftest: een bekende fout terugzetten moet de proef laten falen"
zelftest() { # $1 naam, $2 de regel die eruit gaat (exact, precies $3 keer), $3 aantal, $4 de eis die moet falen
  local fout="$MAP/139-$1.sql"
  grep -vxF "$2" "$MIGRATIE" > "$fout" || true
  if [[ "$(diff "$MIGRATIE" "$fout" | grep -c '^<')" != "$3" ]]; then echo "ZELFTEST ONGELDIG ($1): de regel staat er niet precies $3 keer"; exit 1; fi
  basis "z_$1"
  "${STIL[@]}" "${PSQL[@]}" -d "z_$1" -f "$fout" >/dev/null
  set +e
  local uit; uit="$("${PSQL[@]}" -d "z_$1" -f "$HIER/proef.sql" 2>&1)"; local code=$?
  set -e
  if [[ $code -ne 0 ]] && echo "$uit" | grep -q "EIS MISLUKT: $4"; then
    echo "ok  zelftest $1: valt op eis $4"
  else
    echo "$uit" | tail -5; echo "ZELFTEST GEFAALD ($1): de proef keurde de fout niet af op eis $4"; exit 1
  fi
}
zelftest klantgrens "      and client_id in (select a.client_id from accounts a where a.agency_id in (select app_bureaus_beheer()))" 1 "2a "
zelftest gebande_beheerder "    and (u.banned_until is null or u.banned_until <= now())" 1 "5g "
echo "PROEF 139 EN ZELFTEST GESLAAGD"
