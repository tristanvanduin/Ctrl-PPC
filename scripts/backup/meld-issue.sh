#!/usr/bin/env bash
# Een mislukte back-up als GitHub-issue (sinds 7 december 2026).
#
# WAAROM. De enige melding was een POST naar NOTIFY_URL, en dat secret is niet gezet: een rode
# back-up-run zag je alleen als je zelf in Actions keek. Een issue komt vanzelf bij de eigenaar
# (GitHub mailt bij een nieuw issue en een nieuwe reactie in een repo die je volgt; je eigen repo's
# volg je standaard). De NOTIFY_URL-melding blijft daarnaast bestaan.
#
# WAT HIJ DOET, per soort (dump of herstelproef), met een eigen label per soort:
#   mislukt   -> staat er een OPEN issue met het label: een reactie erop (nog steeds mislukt, met
#                deze run); anders een nieuw issue. Beide met de link naar de run en de eerste
#                foutregel uit het log van de job.
#   afgebroken -> (UITKOMST cancelled, behalve als KLAAR=false) als mislukt, met "afgebroken" in de
#                tekst. Een job die zijn timeout-minutes haalt (een pg_dump die blijft hangen),
#                eindigt in needs.<job>.result als `cancelled`, niet als `failure`; zonder deze tak
#                bleef precies de hangende back-up stil. Prijs: een run die iemand met de hand
#                annuleert, opent ook een issue; dat sluit vanzelf bij de volgende geslaagde run.
#   geslaagd  -> (alleen als de job echt draaide, KLAAR=true) open issues met het label sluiten,
#                met een reactie die de geslaagde run noemt.
#   anders    -> niets (overgeslagen, of niet ingericht).
# Twee labels, niet een: een geslaagde dagelijkse dump zegt niets over een mislukte maandelijkse
# herstelproef, en mag dat issue dus niet sluiten.
#
# Omgeving: SOORT (dump|herstelproef), UITKOMST (de `result` van de job: success, failure,
# cancelled, skipped), KLAAR (true als de secrets ingericht waren en de job echt iets deed),
# JOB_NAAM (de job-id in backup.yml, om het log te vinden), GITHUB_REPOSITORY, GITHUB_RUN_ID,
# GITHUB_SERVER_URL, GH_TOKEN (met issues: write en actions: read). Alleen `gh api` (REST).
set -euo pipefail
: "${SOORT:?SOORT vereist (dump of herstelproef)}"
: "${UITKOMST:?UITKOMST vereist}"
: "${GITHUB_REPOSITORY:?}"
: "${GITHUB_RUN_ID:?}"
R="$GITHUB_REPOSITORY"
RUN_URL="${GITHUB_SERVER_URL:-https://github.com}/$R/actions/runs/$GITHUB_RUN_ID"
LABEL="backup-${SOORT}-mislukt"
case "$SOORT" in
  dump) WAT="De dagelijkse dump" ;;
  herstelproef) WAT="De herstelproef" ;;
  *) echo "onbekende SOORT: $SOORT" >&2; exit 2 ;;
esac

OPEN="$(gh api "repos/$R/issues?labels=$LABEL&state=open&per_page=20" --jq '[.[] | select(.pull_request | not) | .number] | join(" ")')"

if [ "$UITKOMST" = "failure" ] || { [ "$UITKOMST" = "cancelled" ] && [ "${KLAAR:-}" != "false" ]; }; then
  if [ "$UITKOMST" = "cancelled" ]; then
    HOE="is afgebroken (de tijdslimiet van de job verliep, of de run is met de hand geannuleerd)"
  else
    HOE="is mislukt"
  fi
  # De eerste foutregel uit het log van de mislukte job. Lukt dat niet (log nog niet klaar, geen
  # rechten), dan de naam van de mislukte stap; nooit de melding laten vallen om de details.
  FOUT=""
  JOB="$(gh api "repos/$R/actions/runs/$GITHUB_RUN_ID/jobs?per_page=50" --jq "[.jobs[] | select(.name == \"${JOB_NAAM:-$SOORT}\")][0] // empty" 2>/dev/null || true)"
  if [ -n "$JOB" ]; then
    JOB_ID="$(jq -r '.id' <<< "$JOB")"
    FOUT="$(gh api "repos/$R/actions/jobs/$JOB_ID/logs" 2>/dev/null | grep -m1 -E '##\[error\]|::error' | sed -E 's/^[0-9TZ:.-]+ //; s/##\[error\]//; s/::error[^:]*:://' | cut -c1-300 || true)"
    [ -n "$FOUT" ] || FOUT="stap '$(jq -r '[.steps[]? | select(.conclusion == "failure") | .name][0] // "onbekend"' <<< "$JOB")' mislukt (geen foutregel in het log gevonden)"
  fi
  [ -n "$FOUT" ] || FOUT="(foutregel niet op te halen; zie de run)"
  TEKST="$WAT $HOE in run $RUN_URL

Eerste foutregel:
\`\`\`
$FOUT
\`\`\`

Lees de kop van .github/workflows/backup.yml voor wat er bij een rode dump of herstelproef te controleren is. Dit issue sluit vanzelf bij de eerstvolgende geslaagde run van dezelfde soort."
  if [ -n "$OPEN" ]; then
    for n in $OPEN; do
      jq -n --arg b "Nog steeds niet geslaagd. $TEKST" '{body: $b}' | gh api "repos/$R/issues/$n/comments" --input - > /dev/null
      echo "issue #$n bijgewerkt"
    done
  else
    # Het label mag al bestaan (422); dat is geen fout.
    gh api "repos/$R/labels" -f name="$LABEL" -f color="d73a4a" -f description="Automatisch: $WAT van de back-up is mislukt" > /dev/null 2>&1 || true
    jq -n --arg t "Back-up: $(tr '[:upper:]' '[:lower:]' <<< "${WAT:0:1}")${WAT:1} ${HOE%% (*} ($(date -u +%Y-%m-%d))" --arg b "$TEKST" --arg l "$LABEL" \
      '{title: $t, body: $b, labels: [$l]}' | gh api "repos/$R/issues" --input - --jq '"issue #\(.number) geopend"'
  fi
elif [ "$UITKOMST" = "success" ] && [ "${KLAAR:-false}" = "true" ]; then
  for n in $OPEN; do
    jq -n --arg b "$WAT is weer geslaagd in run $RUN_URL. Gesloten door de back-up-workflow." '{body: $b}' | gh api "repos/$R/issues/$n/comments" --input - > /dev/null
    gh api -X PATCH "repos/$R/issues/$n" -f state=closed -f state_reason=completed > /dev/null
    echo "issue #$n gesloten"
  done
  [ -n "$OPEN" ] || echo "geslaagd, geen open issue"
else
  echo "niets te melden ($SOORT: $UITKOMST, klaar=${KLAAR:-onbekend})"
fi
