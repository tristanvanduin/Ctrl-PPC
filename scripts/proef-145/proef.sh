#!/usr/bin/env bash
# De SQL-proef van migratie 145 (de analysewachtrij) tegen een WEGWERP-Postgres (nooit de echte database): initdb in een
# tijdelijke map, een eigen poort en socket, de stub, migratie 145 TWEE keer (idempotent), proef.sql, dan de parallelle
# claims; daarna stoppen op het PID van de server.
#
#   bash scripts/proef-145/proef.sh              de proef en de zelftest
#   PG_BIN=/pad/naar/postgres/bin bash ...       een andere Postgres (standaard /usr/lib/postgresql/16/bin)
#
# DE PARALLELLE CLAIMS. 150 rijen, plafond 8, 40 claims via 20 sessies tegelijk (xargs -P 20). Om het racevenster groot
# te maken staat er in BEIDE varianten een pg_sleep van 50 ms tussen het tellen van wat loopt en het claimen (de regel
# "-- PROEF-VERTRAGING" in 145). Eisen: daarna precies 8 lopend, geen klant twee keer, geen claim_token twee keer, en
# anon en authenticated kunnen niets uitvoeren.
# DE ZELFTEST: dezelfde parallelle claims op 145 ZONDER de rijlock op analyse_capaciteit (de regel "-- CAPACITEIT-LOCK")
# MOETEN boven 8 uitkomen. Doen ze dat niet, dan zei "nooit boven het plafond" hierboven niets.
#
# Exitcodes: 0 geslaagd, 1 gefaald, 3 niet gedraaid (geen Postgres gevonden; overgeslagen is niet groen).
set -euo pipefail
HIER="$(cd "$(dirname "$0")" && pwd)"
M145="$HIER/../migrations/145_analyse_wachtrij.sql"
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
"${ALS[@]}" "$PG_BIN/pg_ctl" -D "$MAP/data" -l "$MAP/log" -w -o "-p $POORT -k $MAP -c listen_addresses='' -c max_connections=60" start >/dev/null
PID="$(head -1 "$MAP/data/postmaster.pid")"
PSQL=(psql -h "$MAP" -p "$POORT" -U postgres -X -q -v ON_ERROR_STOP=1)

MET_VERTRAGING="$MAP/145-vertraagd.sql"
sed 's/^  -- PROEF-VERTRAGING$/  perform pg_sleep(0.05);/' "$M145" > "$MET_VERTRAGING"
if ! grep -q "perform pg_sleep(0.05);" "$MET_VERTRAGING"; then echo "PROEF ONGELDIG: de regel PROEF-VERTRAGING staat niet in 145"; exit 1; fi
ZONDER_LOCK="$MAP/145-zonder-lock.sql"
sed 's/ for update; -- CAPACITEIT-LOCK$/; -- CAPACITEIT-LOCK (weg)/' "$MET_VERTRAGING" > "$ZONDER_LOCK"
if grep -q "for update; -- CAPACITEIT-LOCK$" "$ZONDER_LOCK" || ! grep -q "CAPACITEIT-LOCK (weg)" "$ZONDER_LOCK"; then echo "ZELFTEST ONGELDIG: de lock niet precies weggehaald"; exit 1; fi

maak() { # $1 database, $2 migratiebestand
  "${PSQL[@]}" -d postgres -c "create database $1" >/dev/null
  PGOPTIONS="-c client_min_messages=warning" "${PSQL[@]}" -d "$1" -f "$HIER/stub.sql" >/dev/null
  PGOPTIONS="-c client_min_messages=warning" "${PSQL[@]}" -d "$1" -f "$2" >/dev/null
  PGOPTIONS="-c client_min_messages=warning" "${PSQL[@]}" -d "$1" -f "$2" >/dev/null   # twee keer: idempotent
}

parallel() { # $1 database: 150 rijen, plafond 8, 40 claims in 20 sessies; schrijft "lopend dubbelKlant dubbelToken"
  "${PSQL[@]}" -d "$1" -c "delete from analyse_wachtrij; delete from generation_jobs; update analyse_capaciteit set plafond = 8, effectief = 8, budget_dicht_tot = null, afkoelen_tot = null;
    insert into analyse_wachtrij (client_id, agency_id, soort, channel, sop_type, afrond_sectie, cyclus, status, venster_van, venster_tot, prioriteit, reservering_eur, reservering_usd)
    select 'p' || g, case when g % 2 = 0 then 'A' else 'B' end, 'monthly', 'google_ads', 'monthly', 'full', '2027-02', 'rij', now() - interval '5 minutes', now() + interval '3 hours', 50, 0.85, 0.92
    from generate_series(1, 150) g;
    select zet_budget(jsonb_build_object('gelezen_op', now(), 'bureaus', '{\"A\": null, \"B\": null}'::jsonb, 'sleutel_over_usd', null, 'zonder_grens', true));" >/dev/null
  seq 1 40 | xargs -P 20 -I{} "${PSQL[@]}" -d "$1" -c "select count(*) from claim_analyse('w{}', now())" >/dev/null
  "${PSQL[@]}" -d "$1" -t -A -c "select (select count(*) from analyse_wachtrij where status = 'loopt') || ' ' ||
    (select count(*) from (select client_id from analyse_wachtrij where status = 'loopt' group by client_id having count(*) > 1) d) || ' ' ||
    (select count(*) from (select claim_token from analyse_wachtrij where claim_token is not null group by claim_token having count(*) > 1) t)"
}

echo "== proef op migratie 145 (twee keer gedraaid)"
maak proef "$MET_VERTRAGING"
if UIT="$("${PSQL[@]}" -d proef -f "$HIER/proef.sql" 2>&1)"; then
  echo "$UIT" | sed -n 's/^psql:[^ ]* NOTICE:  //p; /PROEF 145 GESLAAGD/p'
else
  echo "$UIT" | tail -5; echo "PROEF 145 GEFAALD"; exit 1
fi

echo "== rechten: anon en authenticated kunnen niets uitvoeren of lezen"
for rol in anon authenticated; do
  for q in "select claim_analyse('x')" "select zet_budget('{}'::jsonb)" "select * from analyse_wachtrij" "select * from analyse_capaciteit" "select llm_maandsom_per_bureau(now(), 1.08)"; do
    if "${PSQL[@]}" -d proef -c "set role $rol; $q" >/dev/null 2>&1; then echo "EIS MISLUKT: $rol mag: $q"; echo "PROEF 145 GEFAALD"; exit 1; fi
  done
done
echo "ok rechten: alleen de service-rol"

echo "== parallelle claims: 40 claims, 20 sessies tegelijk, plafond 8"
read -r LOPEND DUBBELK DUBBELT <<<"$(parallel proef)"
if [[ "$LOPEND" != "8" || "$DUBBELK" != "0" || "$DUBBELT" != "0" ]]; then
  echo "EIS MISLUKT: parallel lopend $LOPEND (moet 8), dubbele klant $DUBBELK, dubbel token $DUBBELT"; echo "PROEF 145 GEFAALD"; exit 1
fi
echo "ok parallel: precies 8 lopend, geen klant of token twee keer"

echo "== zelftest: zonder de rijlock op analyse_capaciteit MOET de proef de overschrijding vinden"
maak zelftest "$ZONDER_LOCK"
read -r LOPEND2 _ _ <<<"$(parallel zelftest)"
if [[ "$LOPEND2" -gt 8 ]]; then
  echo "ok zelftest: zonder lock $LOPEND2 lopend (boven 8), de proef ziet het"
else
  echo "ZELFTEST GEFAALD: zonder lock bleef het op $LOPEND2; dan zei de parallelle eis niets"; exit 1
fi
echo "PROEF 145 EN ZELFTEST GESLAAGD"
