// W1.5 (Z2): legt de inventaris van het herstel naast het manifest van de dump. Beide zijn de
// uitvoer van scripts/backup/inventaris.sql (het manifest heeft daarnaast `dumptijd`). Exit 0 als
// alles klopt, 1 bij een afwijking, 2 bij verkeerd gebruik, zodat restore-test.sh en de workflow
// erop kunnen sturen. De beslissing zelf staat in de geteste lib/backup/policy.ts.
import { readFileSync } from "fs";
import { verifyInventaris } from "../../lib/backup/policy";

const [, , manifestPad, herstelPad] = process.argv;
if (!manifestPad || !herstelPad) {
  console.error("Gebruik: tsx verify-restore.ts <manifest.json> <inventaris-herstel.json>");
  process.exit(2);
}
const manifest = JSON.parse(readFileSync(manifestPad, "utf8"));
const herstel = JSON.parse(readFileSync(herstelPad, "utf8"));
const { ok, rijen, structuur, fouten } = verifyInventaris(manifest, herstel);

if (manifest.dumptijd) console.log(`dump van ${manifest.dumptijd}`);
const rijenOk = rijen.filter((r) => r.ok).length;
console.log(`rijen: ${rijenOk} van ${rijen.length} tabellen binnen de tolerantie`);
for (const s of structuur) console.log(`${s.ok ? "ok  " : "FAIL"} ${s.soort}: ${s.gevonden} hersteld, ${s.verwacht} in het manifest`);
for (const f of fouten) console.log(`FAIL ${f}`);
console.log(ok ? "HERSTEL OK" : "HERSTEL MISLUKT");
process.exit(ok ? 0 : 1);
