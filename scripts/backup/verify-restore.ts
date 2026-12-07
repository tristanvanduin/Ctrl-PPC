// W1.5 (Z2): legt de inventaris van het herstel naast het manifest van de dump. Beide zijn de
// uitvoer van scripts/backup/inventaris.sql (het manifest heeft daarnaast `dumptijd`). Exit 0 als
// alles klopt, 1 bij een afwijking, 2 bij verkeerd gebruik, zodat restore-test.sh en de workflow
// erop kunnen sturen. De beslissing zelf staat in de geteste lib/backup/policy.ts.
//
// Met --storage <map> (sinds 7 december 2026) telt hij ook de uitgepakte storage-bestanden en legt
// die naast manifest.storage (verifyStorage). Bevat de dump geen storage, dan zegt hij dat met een
// waarschuwing; dat maakt het herstel niet fout, maar het is ook geen controle.
import { readFileSync } from "fs";
import { verifyInventaris, verifyStorage } from "../../lib/backup/policy";
import { telStorageMap } from "../../lib/backup/storage-telling";

const [, , manifestPad, herstelPad, vlag, storageMap] = process.argv;
if (!manifestPad || !herstelPad || (vlag && vlag !== "--storage") || (vlag && !storageMap)) {
  console.error("Gebruik: tsx verify-restore.ts <manifest.json> <inventaris-herstel.json> [--storage <map>]");
  process.exit(2);
}
const manifest = JSON.parse(readFileSync(manifestPad, "utf8"));
const herstel = JSON.parse(readFileSync(herstelPad, "utf8"));
const { ok: dbOk, rijen, structuur, fouten } = verifyInventaris(manifest, herstel);

if (manifest.dumptijd) console.log(`dump van ${manifest.dumptijd}`);
const rijenOk = rijen.filter((r) => r.ok).length;
console.log(`rijen: ${rijenOk} van ${rijen.length} tabellen binnen de tolerantie`);
for (const s of structuur) console.log(`${s.ok ? "ok  " : "FAIL"} ${s.soort}: ${s.gevonden} hersteld, ${s.verwacht} in het manifest`);
for (const f of fouten) console.log(`FAIL ${f}`);

let storageOk = true;
if (storageMap) {
  const uitslag = verifyStorage(manifest.storage, telStorageMap(storageMap));
  storageOk = uitslag.ok;
  if (uitslag.status === "niet_meegenomen") {
    console.log(`WARN storage niet in deze dump: ${uitslag.reden}`);
    console.log(`::warning title=Storage niet gecontroleerd::De dump bevat geen storage-bestanden (${uitslag.reden}). De database is gecontroleerd, de bestanden in de buckets niet.`);
  } else {
    for (const b of manifest.storage.buckets ?? []) console.log(`storage ${b.naam}: ${b.objecten} objecten, ${b.bytes} bytes in het manifest`);
    for (const f of uitslag.fouten) console.log(`FAIL ${f}`);
    if (uitslag.ok) console.log(`ok   storage: ${manifest.storage.objecten} objecten, ${manifest.storage.bytes} bytes, gelijk aan het manifest`);
  }
}
const ok = dbOk && storageOk;
console.log(ok ? "HERSTEL OK" : "HERSTEL MISLUKT");
process.exit(ok ? 0 : 1);
