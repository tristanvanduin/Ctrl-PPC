// Test voor W1.5 (Z2): de pure backup-policy plus de nieuwe backup-events.
// Deterministisch, geen IO. Draaien: npx tsx lib/__tests__/__z2_backup_test.ts

import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { buildDumpFilename, parseDumpDate, selectBackupsToDelete, verifyRestore, verifyInventaris, buildRestoreLogRow, DEFAULT_RETENTION, type Inventaris } from "../backup/policy";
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
assert(/uses: actions\/upload-artifact@v4[\s\S]*?retention-days: 35/.test(workflow), "de dump wordt bewaard als artifact met een bewaartermijn");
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

// ── Storage: de back-up bevat de bestanden in de buckets niet, en de documentatie moet dat zeggen ──
// Eerder stond in dump.sh "(de app gebruikt geen buckets)" terwijl app/ en lib/ supabase.storage
// gebruiken (client-files, agency-logos, meta-creatives). Wie dat las, dacht dat alles mee ging.
const agents = readFileSync(join(wortel, "AGENTS.md"), "utf8");
const backupSectie = agents.slice(agents.indexOf("## Back-up met herstelproef"), agents.indexOf("## CI"));
const appGebruiktStorage = ["app/api/analysis/pdf/route.ts", "app/api/analysis/meta-creatives/route.ts"]
  .some((f) => readFileSync(join(wortel, f), "utf8").includes(".storage"));
if (appGebruiktStorage) {
  assert(!/geen buckets/i.test(dumpSh) && !/geen buckets/i.test(workflow) && !/geen buckets/i.test(backupSectie), "nergens staat dat de app geen buckets gebruikt, want hij gebruikt ze");
  for (const [plek, tekst] of [["dump.sh", dumpSh], ["backup.yml", workflow], ["AGENTS.md", backupSectie]] as const) {
    assert(["client-files", "agency-logos", "meta-creatives"].every((b) => tekst.includes(b)) && /storage gaat niet mee/i.test(tekst),
      `${plek} zegt dat storage niet meegaat en noemt de drie buckets`);
  }
}

console.log(`\n=== Results: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
