// Test voor W1.5 (Z2): de pure backup-policy plus de nieuwe backup-events.
// Deterministisch, geen IO. Draaien: npx tsx lib/__tests__/__z2_backup_test.ts

import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildDumpFilename, parseDumpDate, selectBackupsToDelete, verifyRestore, verifyInventaris, buildRestoreLogRow, DEFAULT_RETENTION, verifyStorage, type Inventaris, type StorageManifest } from "../backup/policy";
import { telStorageMap } from "../backup/storage-telling";
import { buildSlackPayload, shouldSendAlert, type AlertEvent } from "../notifications";

let passed = 0, failed = 0;
function assert(condition: boolean, label: string): void {
  if (condition) { passed += 1; } else { failed += 1; console.error(`  FAIL: ${label}`); }
}

// ── Bestandsnaam ──
const naam = buildDumpFilename(new Date("2026-07-03T05:00:00Z"), "091b164abcdef0123456");
assert(naam === "backup_2026-07-03_091b164abcde.tar.gpg", "bestandsnaam draagt datum en ingekorte git-sha, en is de versleutelde tar van dump.sh");
assert(parseDumpDate(naam) === "2026-07-03", "de datum is terug te parsen");
assert(parseDumpDate("willekeurig.sql") === null, "een onbekend patroon geeft null");
assert(buildDumpFilename(new Date("2026-07-03T05:00:00Z"), "").includes("unknown"), "zonder sha valt het terug op unknown");

// ── Retentie: helper om N dagen aan dumps te maken ──
function dumps(vanaf: string, dagen: number): string[] {
  const start = new Date(vanaf);
  const out: string[] = [];
  for (let i = 0; i < dagen; i += 1) {
    const d = new Date(start.getTime() - i * 86_400_000);
    out.push(buildDumpFilename(d, "sha0"));
  }
  return out;
}

// 40 opeenvolgende dagelijkse dumps: de nieuwste 30 blijven, de oudere 10 vallen onder de
// maandregel (dezelfde maand, dus maar een blijft er per maand).
const veertig = dumps("2026-07-03", 40);
const res = selectBackupsToDelete(veertig, DEFAULT_RETENTION);
assert(res.keep.includes(veertig[0]) && res.keep.includes(veertig[29]), "de nieuwste 30 dagelijkse blijven");
assert(res.keep.length + res.remove.length === 40, "elke dump zit in keep of remove");
assert(res.keep.length >= 30, "minstens de 30 dagelijkse blijven behouden");

// Oudere maanden: een dump per maand blijft, tot 12 maanden terug
const perMaand: string[] = [];
for (let m = 0; m < 18; m += 1) {
  // 18 opeenvolgende maanden in 2024 en 2025, allemaal ouder dan het dagelijkse venster
  // van juli 2026, zodat ze zuiver onder de maandregel concurreren.
  perMaand.push(buildDumpFilename(new Date(Date.UTC(2024, m, 1)), "sha0"));
}
const oud = selectBackupsToDelete([...dumps("2026-07-03", 30), ...perMaand], DEFAULT_RETENTION);
const behoudenMaanden = oud.keep.filter((f) => perMaand.includes(f));
assert(behoudenMaanden.length <= 12, "hooguit 12 maandelijkse dumps blijven behouden");
assert(oud.remove.length > 0, "de oudste maanden voorbij 12 worden verwijderd");

// Niet-dateerbare bestanden worden nooit verwijderd
const metOnbekend = selectBackupsToDelete([...dumps("2026-07-03", 5), "handmatig_export.sql", "README.md"]);
assert(metOnbekend.keep.includes("handmatig_export.sql") && metOnbekend.keep.includes("README.md"), "onbekende bestanden blijven altijd behouden");

// ── Restore-assertions ──
const manifest = { ads_account_monthly: 8, ads_campaign_monthly: 46, ads_search_terms_monthly: 3792 };
const perfect = verifyRestore(manifest, { ads_account_monthly: 8, ads_campaign_monthly: 46, ads_search_terms_monthly: 3792 });
assert(perfect.ok, "exact gelijke aantallen slagen");
const binnenTol = verifyRestore(manifest, { ads_account_monthly: 8, ads_campaign_monthly: 46, ads_search_terms_monthly: 3760 });
assert(binnenTol.ok, "een afwijking binnen 2 procent slaagt (3760 van 3792)");
const buitenTol = verifyRestore(manifest, { ads_account_monthly: 8, ads_campaign_monthly: 46, ads_search_terms_monthly: 3000 });
assert(!buitenTol.ok, "een afwijking buiten 2 procent faalt");
assert(buitenTol.results.find((r) => r.table === "ads_search_terms_monthly")?.ok === false, "de falende tabel is aanwijsbaar");
const ontbreekt = verifyRestore(manifest, { ads_account_monthly: 8, ads_campaign_monthly: 46 });
assert(!ontbreekt.ok, "een ontbrekende tabel telt als 0 rijen en faalt");
const nulVerwacht = verifyRestore({ lege_tabel: 0 }, { lege_tabel: 0 });
assert(nulVerwacht.ok, "een verwacht aantal van 0 met 0 rijen slaagt");
assert(!verifyRestore({ lege_tabel: 0 }, { lege_tabel: 3 }).ok, "0 verwacht maar 3 gevonden faalt");

// ── Log-rij conform 016 ──
const rij = buildRestoreLogRow({ testDate: "2026-07-03", dumpFile: naam, ok: true, durationS: 42, notes: "maandtest" });
assert(rij.test_date === "2026-07-03" && rij.dump_file === naam && rij.result === "ok" && rij.duration_s === 42 && rij.notes === "maandtest", "de log-rij matcht de 016-kolommen");
assert(buildRestoreLogRow({ testDate: "2026-07-03", dumpFile: naam, ok: false }).result === "failed", "een mislukte test geeft result failed");

// ── Nieuwe backup-events ──
const gefaald: AlertEvent = { type: "backup_failed", kernfeit: "pg_dump exit 1" };
assert(buildSlackPayload(gefaald).text.includes("Backup mislukt"), "backup_failed heeft een kop");
assert(buildSlackPayload({ type: "backup_restore_failed", kernfeit: "assertie faalde" }).text.includes("Restore-test mislukt"), "backup_restore_failed heeft een kop");
assert(buildSlackPayload({ type: "backup_restore_ok", kernfeit: "maandtest groen" }).text.includes("Restore-test geslaagd"), "backup_restore_ok heeft een kop");
const nu = new Date("2026-07-03T12:00:00Z");
assert(shouldSendAlert(gefaald, new Date(nu.getTime() - 5 * 3_600_000), nu) === false, "backup_failed volgt de 6-uurs dedupe");

// ── De inventaris: manifest tegen herstel (scripts/backup/inventaris.sql aan beide kanten) ──
const bron: Inventaris = {
  rijen: { "public.user_roles": 2, "public.llm_usage": 1200, "auth.users": 3 },
  tabellen: ["llm_usage", "user_roles"],
  rls: ["llm_usage", "user_roles"],
  views: ["blended_account_monthly"],
  functies: ["app_role()"],
  triggers: ["agencies.second_opinion_trial_bij_upgrade"],
  policies: ["user_roles.user_roles_read"],
  constraints: ["llm_usage.llm_usage_pkey p", "user_roles.user_roles_user_id_fkey f", "user_roles.user_roles_user_id_key u"],
  indexen: ["llm_usage.llm_usage_pkey", "llm_usage.llm_usage_created_at_idx", "user_roles.user_roles_user_id_key"],
  rechten: ["functie app_role() anon EXECUTE", "tabel user_roles authenticated SELECT"],
};
const kopie = (w: Partial<Inventaris> = {}): Inventaris => ({ ...JSON.parse(JSON.stringify(bron)), ...w });
assert(verifyInventaris(bron, kopie()).ok, "een herstel dat gelijk is aan het manifest slaagt");
assert(verifyInventaris(bron, kopie({ rijen: { ...bron.rijen, "public.llm_usage": 1190 } })).ok, "rijen binnen 2 procent slagen (de dump leest niet uit dezelfde snapshot als het manifest)");

const zonderPolicy = verifyInventaris(bron, kopie({ policies: [] }));
assert(!zonderPolicy.ok, "een herstel zonder een policy faalt, ook als alle rijen er zijn");
assert(zonderPolicy.fouten.some((f) => f.includes("user_roles.user_roles_read")), "de ontbrekende policy wordt bij naam genoemd");
assert(!verifyInventaris(bron, kopie({ tabellen: ["llm_usage"] })).ok, "een ontbrekende tabel faalt");
assert(!verifyInventaris(bron, kopie({ rls: ["llm_usage"] })).ok, "een tabel zonder RLS na het herstel faalt");
assert(!verifyInventaris(bron, kopie({ triggers: [] })).ok, "een ontbrekende trigger faalt");
assert(!verifyInventaris(bron, kopie({ functies: [] })).ok, "een ontbrekende functie faalt");
assert(!verifyInventaris(bron, kopie({ views: [] })).ok, "een ontbrekende view faalt");
// Constraints en indexen: zonder alle CONSTRAINT-, INDEX- en FK CONSTRAINT-entries gaf de proef
// eerder HERSTEL OK. Een herstel zonder unique breekt de upserts van de sync (ON CONFLICT).
const zonderUnique = verifyInventaris(bron, kopie({ constraints: ["llm_usage.llm_usage_pkey p", "user_roles.user_roles_user_id_fkey f"] }));
assert(!zonderUnique.ok && zonderUnique.fouten.some((f) => f.includes("ontbreekt: user_roles.user_roles_user_id_key u")), "een ontbrekende unique-constraint faalt, bij naam");
assert(!verifyInventaris(bron, kopie({ constraints: ["llm_usage.llm_usage_pkey p", "user_roles.user_roles_user_id_key u"] })).ok, "een ontbrekende FK faalt");
assert(!verifyInventaris(bron, kopie({ constraints: [] })).ok, "een herstel zonder constraints faalt");
const zonderIndex = verifyInventaris(bron, kopie({ indexen: ["llm_usage.llm_usage_pkey", "user_roles.user_roles_user_id_key"] }));
assert(!zonderIndex.ok && zonderIndex.fouten.some((f) => f.includes("ontbreekt: llm_usage.llm_usage_created_at_idx")), "een ontbrekende index faalt, bij naam");
assert(!verifyInventaris({ ...kopie(), constraints: undefined } as Partial<Inventaris>, kopie()).ok, "een manifest van voor de constraints (zonder die lijst) faalt in plaats van als gelijk te lezen");
assert(!verifyInventaris(bron, kopie({ rechten: ["tabel user_roles authenticated SELECT"] })).ok, "een ontbrekend recht (GRANT) faalt");
const extraRecht = verifyInventaris(bron, kopie({ rechten: [...bron.rechten, "tabel user_roles anon SELECT"] }));
assert(!extraRecht.ok && extraRecht.fouten.some((f) => f.includes("extra: tabel user_roles anon SELECT")), "een recht dat de bron niet had, faalt ook: het herstel mag niet ruimer zijn");
assert(!verifyInventaris(bron, kopie({ rijen: { "public.user_roles": 2, "public.llm_usage": 1200 } })).ok, "ontbrekende auth.users-rijen falen");

// Een vergelijking die niets vergelijkt, is geen geslaagde: een leeg of oud manifest faalt.
const oudManifest = verifyInventaris({ rijen: { "public.user_roles": 2 } } as Partial<Inventaris>, kopie());
assert(!oudManifest.ok && oudManifest.fouten.some((f) => f.startsWith("policies: ontbreekt in het manifest")), "een manifest zonder structuurlijsten faalt met de reden erbij");
assert(!verifyInventaris({ ...kopie(), rijen: {} }, kopie()).ok, "een manifest zonder rijtellingen faalt");
assert(!verifyInventaris(bron, { rijen: bron.rijen }).ok, "een herstel-inventaris zonder structuurlijsten faalt");

// ── De bedrading: de back-up bewaart iets en de proef draait echt ──
// Eerder eindigde dump.sh met exit 1 ("niet bewaard") en de herstelproef met een vaste fout; en
// daarvoor met een stap die altijd slaagde. Deze controles houden vast dat de stukken aan elkaar zitten.
const wortel = join(__dirname, "..", "..");
const workflow = readFileSync(join(wortel, ".github/workflows/backup.yml"), "utf8");
const dumpSh = readFileSync(join(wortel, "scripts/backup/dump.sh"), "utf8");
const herstelSh = readFileSync(join(wortel, "scripts/backup/restore-test.sh"), "utf8");
assert(/uses: actions\/upload-artifact@v7[\s\S]*?retention-days: 35/.test(workflow), "de dump wordt bewaard als artifact met een bewaartermijn");
assert(!/^exit 1\s*$/m.test(dumpSh) && !dumpSh.includes("Back-up niet bewaard"), "dump.sh faalt niet meer met opzet aan het eind");
assert(dumpSh.includes("inventaris.sql") && herstelSh.includes("inventaris.sql"), "manifest en herstel tellen met dezelfde query");
assert(/services:\s*\n\s*postgres:/.test(workflow) && !workflow.includes("SCRATCH_DATABASE_URL"), "de herstelproef herstelt in een service-container, niet in een externe database");
assert(workflow.includes("bash scripts/backup/restore-test.sh") && !workflow.includes("Herstelproef bestaat nog niet"), "de workflow draait de echte herstelproef");
assert(/--exit-on-error/.test(herstelSh) && (herstelSh.match(/zelftest "/g) ?? []).length >= 4, "het herstel stopt bij de eerste fout, en de zelftest beschadigt minstens vier dingen");

assert((herstelSh.match(/zelftest "/g) ?? []).length >= 6 && herstelSh.includes('zelftest "constraint') && herstelSh.includes('zelftest "index'), "de zelftest laat ook een constraint en een index weg");
const inventarisSql = readFileSync(join(wortel, "scripts/backup/inventaris.sql"), "utf8");
assert(inventarisSql.includes("'constraints'") && inventarisSql.includes("'indexen'"), "de inventaris telt constraints en indexen");
// Zonder tsx mislukte verify met "No such file" en meldde het script "klopt niet met het manifest":
// de verkeerde kant op. Nu stopt hij vooraf, met exit 2 en een eigen fout, nog voor er iets gebeurt.
const zonderTsx = spawnSync("bash", [join(wortel, "scripts/backup/restore-test.sh")], {
  env: { ...process.env, DOEL_URL: "postgresql://niemand@127.0.0.1:1/niets", BESTAND: "/bestaat/niet.tar.gpg", TSX: "/bestaat/niet/tsx" },
  encoding: "utf8",
});
assert(zonderTsx.status === 2, `restore-test.sh zonder tsx eindigt met exit 2 (kreeg ${zonderTsx.status})`);
assert(zonderTsx.stderr.includes("tsx ontbreekt") && !zonderTsx.stderr.includes("klopt niet met het manifest"), "en zegt dat tsx ontbreekt, niet dat het herstel niet klopt");

// ── Storage (sinds 7 december 2026): de bestanden gaan mee, en de documentatie zegt dat ──
// Tot 7 december stond overal "storage gaat niet mee"; die zin klopt niet meer en mag nergens meer staan.
const agents = readFileSync(join(wortel, "AGENTS.md"), "utf8");
const backupSectie = agents.slice(agents.indexOf("## Back-up met herstelproef"), agents.indexOf("## Modellen kiezen"));
for (const [plek, tekst] of [["dump.sh", dumpSh], ["backup.yml", workflow], ["AGENTS.md", backupSectie], ["restore-test.sh", herstelSh]] as const) {
  assert(!/storage gaat niet mee/i.test(tekst), `${plek} zegt niet meer dat storage niet meegaat`);
}
for (const [plek, tekst] of [["dump.sh", dumpSh], ["backup.yml", workflow], ["AGENTS.md", backupSectie]] as const) {
  assert(/storage gaat mee/i.test(tekst) && tekst.includes("SUPABASE_SERVICE_ROLE_KEY") && /vault/i.test(tekst), `${plek} zegt dat storage meegaat, met welk secret, en dat de vault eruit blijft`);
  assert(["client-files", "agency-logos"].every((b) => tekst.includes(b)), `${plek} noemt de live buckets`);
}
assert(/tar -cf - -C "\$WORK\/inhoud" manifest\.json schema\.sql public\.dump auth\.dump storage/.test(dumpSh), "de storage-map zit in dezelfde versleutelde tar");
assert(/node "\$HIER\/storage-dump\.mjs" "\$WORK\/inhoud\/storage" "\$\{TABEL_ARG\[@\]\}"/.test(dumpSh) && dumpSh.includes("from storage.objects group by bucket_id"), "dump.sh haalt de objecten op en telt ze tegen storage.objects");
assert(/if \[ -n "\$\{SUPABASE_URL:-\}" \] && \[ -n "\$\{SUPABASE_SERVICE_ROLE_KEY:-\}" \]; then/.test(dumpSh) && /::notice title=Storage overgeslagen::/.test(dumpSh) && /meegenomen: false/.test(dumpSh), "zonder de secrets: storage overslaan met een notice, de dump gaat door");
assert(/'\. \+ \{storage: \$s\[0\]\}'/.test(dumpSh), "de storagesamenvatting staat in het manifest");
const dumpStap = workflow.slice(workflow.indexOf("- name: Dump plus versleutelen"), workflow.indexOf("- name: Bewaren als artifact"));
assert(dumpStap.includes("SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}") && dumpStap.includes("SUPABASE_URL: ${{ secrets.SUPABASE_URL }}"), "de dumpstap krijgt de twee storage-secrets");
assert((workflow.match(/secrets\.SUPABASE_SERVICE_ROLE_KEY/g) ?? []).length === 1, "en alleen de dumpstap: de service-rolsleutel staat er precies een keer");
assert(/"\$TSX" "\$HIER\/verify-restore\.ts" "\$MANIFEST" "\$WORK\/herstel\.json" --storage "\$WORK\/inhoud\/storage"/.test(herstelSh), "de herstelproef controleert storage tegen het manifest");
assert(/rm -f "\$EEN_OBJECT"/.test(herstelSh) && herstelSh.includes("zelftest ok: zonder een storage-object afgekeurd"), "de zelftest haalt een storage-object weg en eist afkeuring");
assert(herstelSh.includes("HERSTELPROEF GESLAAGD (ZONDER STORAGE)"), "zonder storage zegt de herstelproef dat hardop");
// Review ronde 1: meegenomen met 0 objecten is NIET "zonder storage" (dan zoekt de eigenaar naar
// secrets die er wel staan). De tak voor meegenomen moet vóór de else voor zonder storage staan.
{
  const mee0 = herstelSh.indexOf('elif [ "$STORAGE_MEE" = "true" ]; then');
  const zonder = herstelSh.indexOf('echo "HERSTELPROEF GESLAAGD (ZONDER STORAGE)');
  assert(mee0 > 0 && mee0 < zonder && herstelSh.includes("HERSTELPROEF GESLAAGD (STORAGE MEEGENOMEN, 0 OBJECTEN)"), "meegenomen met 0 objecten heeft een eigen slotregel");
}
assert(!/upload|curl/i.test(herstelSh.replace(/^#.*$/gm, "")), "de herstelproef uploadt niets");

// ── verifyStorage: exact, per bucket ──
const stManifest: StorageManifest = {
  meegenomen: true, objecten: 91, bytes: 2287075,
  buckets: [
    { naam: "agency-logos", publiek: true, objecten: 1, bytes: 68 },
    { naam: "client-files", publiek: false, objecten: 90, bytes: 2287007 },
  ],
};
const stGoed = { "agency-logos": { objecten: 1, bytes: 68 }, "client-files": { objecten: 90, bytes: 2287007 } };
assert(verifyStorage(stManifest, stGoed).ok && verifyStorage(stManifest, stGoed).status === "gecontroleerd", "storage gelijk aan het manifest slaagt");
const stMinEen = verifyStorage(stManifest, { ...stGoed, "client-files": { objecten: 89, bytes: 2280000 } });
assert(!stMinEen.ok && stMinEen.fouten.some((f) => f.includes("client-files: 89 objecten, 90")), "een ontbrekend object faalt, bij bucket");
assert(!verifyStorage(stManifest, { ...stGoed, "client-files": { objecten: 90, bytes: 2287006 } }).ok, "een afgekapt bestand (een byte minder) faalt");
assert(!verifyStorage(stManifest, { "client-files": stGoed["client-files"] }).ok, "een hele ontbrekende bucket faalt");
assert(!verifyStorage(stManifest, { ...stGoed, vreemd: { objecten: 1, bytes: 1 } }).ok, "een bucket die het manifest niet kent faalt");
const nietMee = verifyStorage({ meegenomen: false, reden: "SUPABASE_URL of SUPABASE_SERVICE_ROLE_KEY niet gezet" }, {});
assert(nietMee.ok && nietMee.status === "niet_meegenomen" && nietMee.reden!.includes("SUPABASE_URL"), "niet meegenomen: geen fout, wel als niet gecontroleerd gemeld, met de reden");
assert(verifyStorage(undefined, {}).status === "niet_meegenomen", "een oud manifest zonder storage: niet gecontroleerd, geen fout");
assert(!verifyStorage({ meegenomen: true } as unknown as StorageManifest, {}).ok, "meegenomen zonder bucketlijst faalt");

// ── telStorageMap: telt de uitgepakte map ──
const tmp = mkdtempSync(join(tmpdir(), "z2-storage-"));
mkdirSync(join(tmp, "objecten", "client-files", "klant1", "diep"), { recursive: true });
mkdirSync(join(tmp, "objecten", "agency-logos"), { recursive: true });
writeFileSync(join(tmp, "objecten", "client-files", "klant1", "a.pdf"), Buffer.alloc(100));
writeFileSync(join(tmp, "objecten", "client-files", "klant1", "diep", "b.pdf"), Buffer.alloc(23));
writeFileSync(join(tmp, "objecten", "agency-logos", "logo.png"), Buffer.alloc(68));
const telling = telStorageMap(tmp);
assert(telling["client-files"]?.objecten === 2 && telling["client-files"]?.bytes === 123 && telling["agency-logos"]?.bytes === 68, "de telling loopt recursief door de mappen en telt bytes");
assert(Object.keys(telStorageMap(join(tmp, "bestaat-niet"))).length === 0, "zonder objectenmap een lege telling");

// ── verify-restore.ts met --storage, als script (de herstelproef roept precies dit aan) ──
// Dezelfde node met dezelfde loader als deze test (tsx zet die in execArgv): geen pad naar tsx nodig.
const tsxNode = (args: string[]) => spawnSync(process.execPath, [...process.execArgv, ...args], { encoding: "utf8" });
const tsxGeladen = process.execArgv.some((a) => a.includes("tsx"));
const mapM = join(tmp, "manifest.json");
const mapH = join(tmp, "herstel.json");
writeFileSync(mapM, JSON.stringify({ ...bron, storage: { meegenomen: true, objecten: 3, bytes: 191, buckets: [{ naam: "client-files", publiek: false, objecten: 2, bytes: 123 }, { naam: "agency-logos", publiek: true, objecten: 1, bytes: 68 }] } }));
writeFileSync(mapH, JSON.stringify(bron));
if (tsxGeladen) {
  const goed = tsxNode([join(wortel, "scripts/backup/verify-restore.ts"), mapM, mapH, "--storage", tmp]);
  assert(goed.status === 0 && goed.stdout.includes("ok   storage: 3 objecten"), `verify-restore met storage slaagt (exit ${goed.status}: ${goed.stdout.slice(-200)}${goed.stderr.slice(-200)})`);
  rmSync(join(tmp, "objecten", "client-files", "klant1", "diep", "b.pdf"));
  const kapot = tsxNode([join(wortel, "scripts/backup/verify-restore.ts"), mapM, mapH, "--storage", tmp]);
  assert(kapot.status === 1 && kapot.stdout.includes("FAIL storage client-files: 1 objecten, 2"), "zonder een bestand: exit 1 en de bucket bij naam");
  writeFileSync(mapM, JSON.stringify({ ...bron, storage: { meegenomen: false, reden: "secrets niet gezet" } }));
  const zonder = tsxNode([join(wortel, "scripts/backup/verify-restore.ts"), mapM, mapH, "--storage", tmp]);
  assert(zonder.status === 0 && zonder.stdout.includes("::warning title=Storage niet gecontroleerd::"), "zonder storage in de dump: exit 0 met een waarschuwing");
} else {
  failed += 1;
  console.error("  FAIL: verify-restore.ts als script niet gedraaid: deze test draait niet onder tsx");
}

// ── De melding: een GitHub-issue bij een rode back-up (scripts/backup/meld-issue.sh) ──
const melding = workflow.slice(workflow.indexOf("\n  melding:"));
assert(/permissions:\s*\n\s*contents: read\s*\n\s*issues: write/.test(melding), "de job melding heeft issues: write");
assert((workflow.replace(/^\s*#.*$/gm, "").match(/issues: write/g) ?? []).length === 1, "en alleen die job");
assert(/if: always\(\) && \(needs\.dump\.result != 'skipped' \|\| needs\.restore-test\.result != 'skipped'\)/.test(melding), "melding draait ook na een mislukte job");
assert(/UITKOMST: \$\{\{ needs\.dump\.result \}\}/.test(melding) && /UITKOMST: \$\{\{ needs\.restore-test\.result \}\}/.test(melding), "per soort de uitkomst van de eigen job");
assert(/klaar: \$\{\{ steps\.guard\.outputs\.klaar \}\}/.test(workflow) && /KLAAR: \$\{\{ needs\.dump\.outputs\.klaar \}\}/.test(melding), "niet ingericht sluit geen issue (klaar gaat mee)");
assert(workflow.includes("NOTIFY_URL: ${{ secrets.NOTIFY_URL }}"), "de NOTIFY_URL-melding blijft");

// Met een nep-gh op PATH: welke API-aanroepen doet het script per situatie?
function meld(env: Record<string, string>, openIssues: number[], log = "2026-12-07T03:00:05.1Z ##[error]pg_dump: password authentication failed\n") {
  const map = mkdtempSync(join(tmpdir(), "z2-gh-"));
  const aanroepen = join(map, "aanroepen.txt");
  const gh = join(map, "gh");
  writeFileSync(join(map, "log.txt"), log);
  writeFileSync(join(map, "open.txt"), openIssues.join(" "));
  writeFileSync(gh, `#!/usr/bin/env bash
invoer=""; for a in "$@"; do [ "$a" = "--input" ] && invoer="$(cat)"; done
echo "$* | $invoer" >> "${aanroepen}"
case "$*" in
  *"/issues?labels="*) cat "${join(map, "open.txt")}" ;;
  *"/jobs?per_page"*) echo '{"id": 77, "name": "dump", "steps": [{"name": "Dump plus versleutelen", "conclusion": "failure"}]}' ;;
  *"/actions/jobs/77/logs"*) cat "${join(map, "log.txt")}" ;;
  *"repos/o/r/issues --input"*) echo "issue #12 geopend" ;;
esac
`);
  chmodSync(gh, 0o755);
  const r = spawnSync("bash", [join(wortel, "scripts/backup/meld-issue.sh")], {
    env: { PATH: `${map}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "555", GITHUB_SERVER_URL: "https://github.com", ...env } as unknown as NodeJS.ProcessEnv,
    encoding: "utf8",
  });
  const calls = existsSync(aanroepen) ? readFileSync(aanroepen, "utf8") : "";
  rmSync(map, { recursive: true, force: true });
  return { status: r.status, uit: r.stdout + r.stderr, calls };
}
const nieuw = meld({ SOORT: "dump", UITKOMST: "failure", JOB_NAAM: "dump", KLAAR: "true" }, []);
assert(nieuw.status === 0 && /repos\/o\/r\/issues --input/.test(nieuw.calls), `mislukt zonder open issue: een nieuw issue (${nieuw.uit})`);
assert(nieuw.calls.includes("https://github.com/o/r/actions/runs/555") && nieuw.calls.includes("pg_dump: password authentication failed"), "met de link naar de run en de eerste foutregel");
assert(/"labels":\s*\[\s*"backup-dump-mislukt"\s*\]/.test(nieuw.calls) && /repos\/o\/r\/labels -f name=backup-dump-mislukt/.test(nieuw.calls), "met het label van de soort (en het label wordt aangemaakt)");
const geenLog = meld({ SOORT: "dump", UITKOMST: "failure", JOB_NAAM: "dump", KLAAR: "true" }, [], "geen fout hier\n");
assert(geenLog.calls.includes("stap 'Dump plus versleutelen' mislukt"), "zonder foutregel in het log: de mislukte stap bij naam");
const weer = meld({ SOORT: "herstelproef", UITKOMST: "failure", JOB_NAAM: "restore-test", KLAAR: "true" }, [9]);
assert(/repos\/o\/r\/issues\/9\/comments --input/.test(weer.calls) && !/repos\/o\/r\/issues --input/.test(weer.calls), "mislukt met een open issue: een reactie, geen tweede issue");
assert(weer.calls.includes("labels=backup-herstelproef-mislukt"), "de herstelproef zoekt op zijn eigen label");
const dicht = meld({ SOORT: "dump", UITKOMST: "success", JOB_NAAM: "dump", KLAAR: "true" }, [9]);
assert(/issues\/9\/comments --input/.test(dicht.calls) && /-X PATCH repos\/o\/r\/issues\/9 -f state=closed/.test(dicht.calls), "geslaagd na mislukt: reactie en sluiten");
const nietIngericht = meld({ SOORT: "dump", UITKOMST: "success", JOB_NAAM: "dump", KLAAR: "false" }, [9]);
assert(!/PATCH|comments|issues --input/.test(nietIngericht.calls), "geslaagd maar niet ingericht: niets sluiten");
const overgeslagen = meld({ SOORT: "dump", UITKOMST: "skipped", JOB_NAAM: "dump", KLAAR: "" }, [9]);
assert(!/PATCH|comments|issues --input/.test(overgeslagen.calls) && overgeslagen.status === 0, "overgeslagen: niets");
// Review ronde 1: een job die zijn timeout-minutes haalt, staat in needs.<job>.result als
// cancelled. Een hangende dump mag niet stil blijven.
const afgebroken = meld({ SOORT: "dump", UITKOMST: "cancelled", JOB_NAAM: "dump", KLAAR: "true" }, []);
assert(afgebroken.status === 0 && /repos\/o\/r\/issues --input/.test(afgebroken.calls) && afgebroken.calls.includes("is afgebroken (de tijdslimiet"), `afgebroken (timeout): een issue met "afgebroken" (${afgebroken.uit})`);
assert(/"title":\s*"Back-up: de dagelijkse dump is afgebroken \(/.test(afgebroken.calls), "de titel zegt afgebroken, zonder de uitleg tussen haakjes");
assert(/"title":\s*"Back-up: de dagelijkse dump is mislukt \(/.test(nieuw.calls), "de titel bij mislukt blijft gelijk");
const afgebrokenNietIngericht = meld({ SOORT: "dump", UITKOMST: "cancelled", JOB_NAAM: "dump", KLAAR: "false" }, []);
assert(!/issues --input/.test(afgebrokenNietIngericht.calls), "afgebroken maar niet ingericht: niets");

// ── storage-dump.mjs met een nep-Storage-API ──
async function storageDump() {
  const mod = (await import("../../scripts/backup/storage-dump.mjs")) as unknown as {
    PAGINA: number;
    supabaseBasis(ruw: unknown): string;
    storageHeaders(s: string): Record<string, string>;
    codeerPad(p: string): string;
    veiligPad(p: string): string;
    lijstBucket(f: unknown, b: string, h: Record<string, string>, bucket: string): Promise<{ pad: string; bytes: number | null }[]>;
    vergelijkMetTabel(s: { buckets: { naam: string; objecten: number }[] }, t: Record<string, number>): string[];
    dumpStorage(o: { fetchFn: unknown; basis: string; sleutel: string; doel: string }): Promise<{ meegenomen: boolean; objecten: number; bytes: number; buckets: { naam: string; publiek: boolean; objecten: number; bytes: number }[] }>;
  };
  // De dump van 7 december 2026 faalde met PGRST125: het secret had een pad erachter (/rest/v1/).
  assert(mod.supabaseBasis("https://abc.supabase.co/rest/v1/") === "https://abc.supabase.co"
    && mod.supabaseBasis(" https://abc.supabase.co/ ") === "https://abc.supabase.co"
    && mod.supabaseBasis("https://abc.supabase.co") === "https://abc.supabase.co"
    && mod.supabaseBasis("") === "" && mod.supabaseBasis("geen url") === "" && mod.supabaseBasis(undefined) === "",
    "SUPABASE_URL: alleen de oorsprong telt, ook met /rest/v1/ of spaties erachter");
  assert(/const basis = supabaseBasis\(process\.env\.SUPABASE_URL\)/.test(readFileSync(join(import.meta.dirname, "../../scripts/backup/storage-dump.mjs"), "utf8")), "main gebruikt supabaseBasis");
  assert(mod.storageHeaders("eyJ.x.y").Authorization === "Bearer eyJ.x.y" && !("Authorization" in mod.storageHeaders("sb_secret_abc")), "legacy JWT in beide headers, een sb_secret-sleutel alleen in apikey");
  assert(mod.codeerPad("klant 1/rapport #3.pdf") === "klant%201/rapport%20%233.pdf", "paden per segment gecodeerd");
  let geweigerd = 0;
  for (const p of ["../x", "a/../../x", "/abs", ""]) { try { mod.veiligPad(p); } catch { geweigerd += 1; } }
  assert(geweigerd === 4 && mod.veiligPad("klant/a.pdf") === "klant/a.pdf", "een objectnaam die buiten de map schrijft, wordt geweigerd");

  // Een bucket met een map, een submap en meer dan een pagina aan objecten in de wortel.
  const veel = mod.PAGINA + 3;
  const bestanden: Record<string, Record<string, number>> = {
    "client-files": Object.fromEntries([
      ...Array.from({ length: veel }, (_, i) => [`los-${String(i).padStart(5, "0")}.pdf`, 10]),
      ["klant1/a.pdf", 100], ["klant1/diep/b.pdf", 23],
    ]),
    "agency-logos": { "bureau/logo.png": 68 },
  };
  const opgevraagd: string[] = [];
  const nepFetch = async (url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => {
    opgevraagd.push(`${init?.method ?? "GET"} ${url}`);
    const antwoord = (data: unknown) => ({ ok: true, status: 200, json: async () => data, text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) });
    if (url.endsWith("/storage/v1/bucket")) return antwoord([{ id: "client-files", public: false, file_size_limit: null }, { id: "agency-logos", public: true }]);
    const lijst = url.match(/\/storage\/v1\/object\/list\/([^/]+)$/);
    if (lijst) {
      const bucket = decodeURIComponent(lijst[1]);
      const { prefix, limit, offset } = JSON.parse(init!.body!) as { prefix: string; limit: number; offset: number };
      const onder = Object.keys(bestanden[bucket]).filter((k) => (prefix ? k.startsWith(`${prefix}/`) : true)).map((k) => (prefix ? k.slice(prefix.length + 1) : k));
      const regels = [...new Set(onder.map((k) => (k.includes("/") ? `map:${k.split("/")[0]}` : k)))].sort()
        .map((k) => (k.startsWith("map:") ? { name: k.slice(4), id: null, metadata: null } : { name: k, id: `id-${k}`, metadata: { size: bestanden[bucket][prefix ? `${prefix}/${k}` : k] } }));
      return antwoord(regels.slice(offset, offset + limit));
    }
    const obj = url.match(/\/storage\/v1\/object\/([^/]+)\/(.+)$/);
    if (obj) {
      const grootte = bestanden[decodeURIComponent(obj[1])][obj[2].split("/").map(decodeURIComponent).join("/")];
      return { ok: grootte !== undefined, status: grootte === undefined ? 404 : 200, json: async () => null, text: async () => "", arrayBuffer: async () => new ArrayBuffer(grootte ?? 0) };
    }
    return { ok: false, status: 404, json: async () => null, text: async () => "onbekend", arrayBuffer: async () => new ArrayBuffer(0) };
  };
  const lijst = await mod.lijstBucket(nepFetch, "https://p.supabase.co", {}, "client-files");
  assert(lijst.length === veel + 2 && lijst.some((o) => o.pad === "klant1/diep/b.pdf"), `de lijst pagineert en loopt door mappen (${lijst.length} van ${veel + 2})`);
  const doel = mkdtempSync(join(tmpdir(), "z2-dump-"));
  const sam = await mod.dumpStorage({ fetchFn: nepFetch, basis: "https://p.supabase.co", sleutel: "eyJ.x.y", doel });
  assert(sam.meegenomen && sam.objecten === veel + 3 && sam.bytes === veel * 10 + 100 + 23 + 68, `de samenvatting telt alle objecten en bytes (${sam.objecten}, ${sam.bytes})`);
  assert(sam.buckets.find((b) => b.naam === "agency-logos")?.publiek === true && sam.buckets.find((b) => b.naam === "client-files")?.publiek === false, "met publiek/prive per bucket");
  assert(existsSync(join(doel, "buckets.json")) && existsSync(join(doel, "objecten", "client-files", "klant1", "diep", "b.pdf")), "buckets.json en de bestanden op hun pad");
  const t = telStorageMap(doel);
  assert(verifyStorage(sam as StorageManifest, t).ok, "wat de dump schrijft, keurt de herstelcontrole goed (dezelfde indeling aan beide kanten)");
  assert(mod.vergelijkMetTabel(sam, { "client-files": veel + 2, "agency-logos": 1 }).length === 0, "gelijk aan storage.objects: geen afwijking");
  assert(mod.vergelijkMetTabel(sam, { "client-files": veel + 3, "agency-logos": 1 })[0] === `client-files: ${veel + 2} opgehaald, ${veel + 3} in storage.objects`, "een object minder dan de tabel: afwijking bij naam");
  assert(mod.vergelijkMetTabel(sam, { "client-files": veel + 2, "agency-logos": 1, leeg: 2 }).length === 1, "een bucket die alleen in de tabel staat, telt ook");
  rmSync(doel, { recursive: true, force: true });

  // Een download die korter binnenkomt dan metadata.size: de dump faalt, met het object bij naam.
  const kort = async (url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => {
    const r = await nepFetch(url, init);
    if (/\/object\/agency-logos\//.test(url)) return { ...r, arrayBuffer: async () => new ArrayBuffer(60) };
    return r;
  };
  const doelKort = mkdtempSync(join(tmpdir(), "z2-dump-kort-"));
  let kortFout = "";
  try { await mod.dumpStorage({ fetchFn: kort, basis: "https://p.supabase.co", sleutel: "eyJ.x.y", doel: doelKort }); } catch (e) { kortFout = e instanceof Error ? e.message : String(e); }
  assert(kortFout === "object agency-logos/bureau/logo.png onvolledig: 60 bytes ontvangen, Storage zegt 68", `een te korte download laat de dump falen (${kortFout})`);
  rmSync(doelKort, { recursive: true, force: true });

  // Geeft Storage geen size op, dan is er niets om tegen te leggen: geen fout, null in de lijst.
  const zonderSize = async (url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => {
    const r = await nepFetch(url, init);
    if (/\/object\/list\/agency-logos$/.test(url)) {
      const regels = (await r.json()) as { metadata: unknown }[];
      return { ...r, json: async () => regels.map((x) => ({ ...x, metadata: x.metadata ? {} : x.metadata })) };
    }
    return r;
  };
  const lijstZonder = await mod.lijstBucket(zonderSize, "https://p.supabase.co", {}, "agency-logos");
  assert(lijstZonder.length === 1 && lijstZonder[0].bytes === null, "zonder metadata.size: bytes null, niet 0");
}

// ── Node 24: geen actie meer op een versie die op Node 20 draait ──
const poorten = readFileSync(join(wortel, ".github/workflows/pr-poorten.yml"), "utf8");
for (const [plek, tekst] of [["backup.yml", workflow], ["pr-poorten.yml", poorten]] as const) {
  const acties = [...tekst.matchAll(/uses: (actions\/[a-z-]+)@(v\d+)/g)].map((m) => `${m[1]}@${m[2]}`);
  assert(acties.length > 0 && acties.every((a) => /@v7$/.test(a)), `${plek}: alle actions op v7 (Node 24): ${acties.join(", ")}`);
}

storageDump()
  .catch((e) => { failed += 1; console.error(`  FAIL: storage-dump.mjs gooide: ${e instanceof Error ? e.stack : String(e)}`); })
  .finally(() => {
    rmSync(tmp, { recursive: true, force: true });
    console.log(`\n=== Results: ${passed} passed, ${failed} failed ===\n`);
    if (failed > 0) process.exit(1);
  });
