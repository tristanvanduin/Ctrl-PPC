#!/usr/bin/env bash
# De SQL-proef van migratie 137 tegen een WEGWERP-Postgres (nooit de echte database): initdb in een tijdelijke map, een
# eigen poort en socket, stub.sql + de migratie + proef.sql, en daarna stoppen op het PID van de server.
#
#   bash scripts/proef-137/proef.sh              de proef en de zelftest
#   PG_BIN=/pad/naar/postgres/bin bash ...       een andere Postgres (standaard /usr/lib/postgresql/16/bin)
#
# DE ZELFTEST: daarna draait dezelfde proef op een tweede database waarin de migratie de OUDE leesregel van het grootboek
# heeft (gebruikers lazen binnen hun bureau, review 10 december 2026). De proef moet daar falen op eis 11; doet hij dat
# niet, dan faalt het script, want dan zei "GESLAAGD" hierboven niets.
#
# Exitcodes: 0 geslaagd, 1 gefaald, 3 niet gedraaid (geen Postgres gevonden; overgeslagen is niet groen).
set -euo pipefail
HIER="$(cd "$(dirname "$0")" && pwd)"
MIGRATIE="$HIER/../migrations/137_kanalen_koppelen.sql"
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

draai() { # $1 database, $2 migratiebestand
  "${PSQL[@]}" -d postgres -c "create database $1" >/dev/null
  PGOPTIONS="-c client_min_messages=warning" "${PSQL[@]}" -d "$1" -f "$HIER/stub.sql" >/dev/null
  PGOPTIONS="-c client_min_messages=warning" "${PSQL[@]}" -d "$1" -f "$2" >/dev/null
  "${PSQL[@]}" -d "$1" -f "$HIER/proef.sql" 2>&1
}

echo "== proef op migratie 137"
if UIT="$(draai proef "$MIGRATIE")"; then
  echo "$UIT" | sed -n 's/^psql:[^ ]* NOTICE:  //p; /PROEF 137 GESLAAGD/p'
else
  echo "$UIT" | tail -5; echo "PROEF 137 GEFAALD"; exit 1
fi

echo "== zelftest: de oude leesregel van het grootboek moet afgekeurd worden"
OUD="$MAP/137-oud.sql"
# Verankerd op de policy van het grootboek: alleen de using-regel direct na "create policy kanaal_koppelingen_platform"
# (tweede controle, punt 8: een kale vervanging raakte elke regel met die tekst, ook van een andere policy).
REGEL_OUD='  using (app_is_platform() or (agency_id in (select app_bureaus()) and client_id in (select app_zichtbare_klanten())));'
if [[ "$(grep -c '^create policy kanaal_koppelingen_platform ' "$MIGRATIE")" != "1" ]]; then echo "ZELFTEST ONGELDIG: de policy kanaal_koppelingen_platform staat er niet precies een keer"; exit 1; fi
awk -v oud="$REGEL_OUD" '
  /^create policy kanaal_koppelingen_platform / { na = 1; print; next }
  na == 1 { na = 0; if ($0 == "  using (app_is_platform());") { print oud; vervangen += 1; next } }
  { print }
  END { if (vervangen != 1) exit 4 }
' "$MIGRATIE" > "$OUD" || { echo "ZELFTEST ONGELDIG: de leesregel van het grootboek is niet precies een keer vervangen"; exit 1; }
if [[ "$(diff "$MIGRATIE" "$OUD" | grep -c '^[<>]')" != "2" ]]; then echo "ZELFTEST ONGELDIG: meer dan die ene regel gewijzigd"; exit 1; fi
set +e
UIT2="$(draai zelftest "$OUD")"; CODE=$?
set -e
if [[ $CODE -ne 0 ]] && echo "$UIT2" | grep -q "EIS MISLUKT: 11 gebruiker van A leest het grootboek niet"; then
  echo "ok  zelftest: de oude leesregel valt op eis 11"
else
  echo "$UIT2" | tail -5; echo "ZELFTEST GEFAALD: de proef keurde de oude leesregel niet af"; exit 1
fi
echo "PROEF 137 EN ZELFTEST GESLAAGD"
