#!/usr/bin/env bash
# De SQL-proef van migratie 142 (gedeelde accounts) tegen een WEGWERP-Postgres (nooit de echte database): initdb in een
# tijdelijke map, een eigen poort en socket, de stub van 137 met stub-extra.sql, migratie 137, migratie 142 TWEE keer
# (idempotent), dan proef.sql; daarna stoppen op het PID van de server.
#
#   bash scripts/proef-142/proef.sh              de proef en de zelftest
#   PG_BIN=/pad/naar/postgres/bin bash ...       een andere Postgres (standaard /usr/lib/postgresql/16/bin)
#
# DE ZELFTEST: daarna draait dezelfde proef op een database met 137 en ALLEEN de accounts-index van 142 (de indexen van
# 137 over alle bureaus blijven). Daar moet hij falen op eis 4 (B legt hetzelfde Meta-account vast bij zijn eigen
# klant): doet hij dat niet, dan zei "GESLAAGD" hierboven niets over de kanalen. En een tweede: 142 ZONDER punt 0 (de
# primaire sleutels van de entiteittabellen) moet falen op eis 14 (de sync van B schuift de rijen van A naar zich toe).
#
# Exitcodes: 0 geslaagd, 1 gefaald, 3 niet gedraaid (geen Postgres gevonden; overgeslagen is niet groen).
set -euo pipefail
HIER="$(cd "$(dirname "$0")" && pwd)"
M137="$HIER/../migrations/137_kanalen_koppelen.sql"
M142="$HIER/../migrations/142_gedeelde_accounts.sql"
STUB="$HIER/../proef-137/stub.sql"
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

draai() { # $1 database, dan de migratiebestanden in volgorde
  local db="$1"; shift
  "${PSQL[@]}" -d postgres -c "create database $db" >/dev/null
  for f in "$STUB" "$HIER/stub-extra.sql" "$@"; do
    PGOPTIONS="-c client_min_messages=warning" "${PSQL[@]}" -d "$db" -f "$f" >/dev/null
  done
  "${PSQL[@]}" -d "$db" -f "$HIER/proef.sql" 2>&1
}

echo "== proef op migratie 142 (na 137, 142 twee keer)"
if UIT="$(draai proef "$M137" "$M142" "$M142")"; then
  echo "$UIT" | sed -n 's/^psql:[^ ]* NOTICE:  //p; /PROEF 142 GESLAAGD/p'
else
  echo "$UIT" | tail -5; echo "PROEF 142 GEFAALD"; exit 1
fi

echo "== zelftest: met de indexen van 137 over alle bureaus moet de proef falen op eis 4"
ALLEEN_ACCOUNTS="$MAP/alleen-accounts.sql"
grep -A1 '^create unique index if not exists accounts_bureau_bron_extern' "$M142" > "$ALLEEN_ACCOUNTS"
if [[ "$(grep -c 'accounts_bureau_bron_extern' "$ALLEEN_ACCOUNTS")" != "1" ]]; then echo "ZELFTEST ONGELDIG: de accounts-index van 142 niet gevonden"; exit 1; fi
set +e
UIT2="$(draai zelftest "$M137" "$ALLEEN_ACCOUNTS")"; CODE=$?
set -e
if [[ $CODE -ne 0 ]] && echo "$UIT2" | grep -q "EIS MISLUKT: 4 B legt hetzelfde account vast"; then
  echo "ok  zelftest: met de indexen van 137 valt de proef op eis 4"
else
  echo "$UIT2" | tail -5; echo "ZELFTEST GEFAALD: de proef keurde een database zonder 142 niet af"; exit 1
fi
echo "== zelftest 2: 142 zonder punt 0 (de entiteitsleutels) moet falen op eis 14"
ZONDER_PUNT0="$MAP/zonder-punt0.sql"
sed '/^-- ── 0\. de entiteittabellen/,/^end \$\$;/d' "$M142" > "$ZONDER_PUNT0"
if grep -q "client_id, group_urn" "$ZONDER_PUNT0" || ! grep -q "accounts_bureau_bron_extern" "$ZONDER_PUNT0"; then echo "ZELFTEST ONGELDIG: punt 0 niet precies weggehaald"; exit 1; fi
set +e
UIT3="$(draai zelftest2 "$M137" "$ZONDER_PUNT0")"; CODE=$?
set -e
if [[ $CODE -ne 0 ]] && echo "$UIT3" | grep -q "EIS MISLUKT: 14 twee bureaus syncen"; then
  echo "ok  zelftest 2: zonder punt 0 valt de proef op eis 14"
else
  echo "$UIT3" | tail -5; echo "ZELFTEST 2 GEFAALD: de proef keurde 142 zonder entiteitsleutels niet af"; exit 1
fi
echo "PROEF 142 EN ZELFTESTEN GESLAAGD"
