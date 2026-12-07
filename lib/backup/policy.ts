// W1.5 (Z2): de pure backup-policy. De foutgevoelige beslissingen (welke backups
// verwijderen, of een restore geslaagd is) staan hier, IO-vrij en los getest; de
// shell-scripts en node-helpers roepen dit aan. Verkeerde retentie wist backups die je
// nodig hebt, dus dit is bewust een getest onderdeel en geen shell-eenregelaar.

// Bestandsnaamconventie: backup_YYYY-MM-DD_<sha>.tar.gpg (een versleutelde tar met de dumps, het
// schemabestand en het manifest, zie scripts/backup/dump.sh). De datum draagt de retentie, de
// git-sha maakt reconstrueerbaar tegen welke codeversie de dump hoort.
export function buildDumpFilename(date: Date, gitSha: string): string {
  const dag = date.toISOString().split("T")[0];
  const sha = (gitSha || "unknown").slice(0, 12);
  return `backup_${dag}_${sha}.tar.gpg`;
}

// De datum uit een dumpbestandsnaam; null als het patroon niet klopt (dan blijft het
// bestand met rust: nooit iets verwijderen dat je niet kunt dateren).
export function parseDumpDate(filename: string): string | null {
  const m = filename.match(/backup_(\d{4}-\d{2}-\d{2})_/);
  return m ? m[1] : null;
}

export interface RetentionPolicy {
  dailyKeep: number; // de nieuwste N dagelijkse dumps
  monthlyKeep: number; // plus een per maand voor de laatste M oudere maanden
}

export const DEFAULT_RETENTION: RetentionPolicy = { dailyKeep: 30, monthlyKeep: 12 };

// Grandfather-father-son: houd de nieuwste dailyKeep dumps, plus de nieuwste dump per
// kalendermaand voor monthlyKeep oudere maanden. Alles daarbuiten mag weg. Niet-dateerbare
// bestanden blijven altijd behouden.
export function selectBackupsToDelete(
  filenames: string[],
  policy: RetentionPolicy = DEFAULT_RETENTION
): { keep: string[]; remove: string[] } {
  const dated: Array<{ file: string; date: string }> = [];
  const keep = new Set<string>();

  for (const file of filenames) {
    const date = parseDumpDate(file);
    if (date) dated.push({ file, date });
    else keep.add(file); // onbekend formaat: nooit verwijderen
  }

  dated.sort((a, b) => b.date.localeCompare(a.date)); // nieuwste eerst

  // De nieuwste dailyKeep blijven.
  dated.slice(0, policy.dailyKeep).forEach((d) => keep.add(d.file));

  // Uit de oudere: de nieuwste per maand, tot monthlyKeep maanden.
  const ouder = dated.slice(policy.dailyKeep);
  const nieuwstePerMaand = new Map<string, string>(); // YYYY-MM -> file
  for (const d of ouder) {
    const maand = d.date.slice(0, 7);
    if (!nieuwstePerMaand.has(maand)) nieuwstePerMaand.set(maand, d.file);
  }
  [...nieuwstePerMaand.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, policy.monthlyKeep)
    .forEach(([, file]) => keep.add(file));

  const remove = filenames.filter((f) => !keep.has(f));
  return { keep: filenames.filter((f) => keep.has(f)), remove };
}

// Het manifest dat bij de dump wordt meegeschreven: tabel naar rijaantal op dump-moment.
export type BackupManifest = Record<string, number>;

export const RESTORE_TOLERANCE = 0.02; // rijaantallen binnen 2 procent van de bron

export interface AssertionResult {
  table: string;
  expected: number;
  actual: number;
  ok: boolean;
  detail: string;
}

// Vergelijkt de gerestorede rijaantallen met het manifest binnen de tolerantie. Een
// verwacht aantal van 0 eist exact 0. Een ontbrekende tabel telt als 0 rijen (fail).
export function verifyRestore(
  manifest: BackupManifest,
  actual: Record<string, number>,
  tolerance: number = RESTORE_TOLERANCE
): { ok: boolean; results: AssertionResult[] } {
  const results: AssertionResult[] = [];
  for (const [table, expected] of Object.entries(manifest)) {
    const got = actual[table] ?? 0;
    let ok: boolean;
    if (expected === 0) {
      ok = got === 0;
    } else {
      ok = Math.abs(got - expected) / expected <= tolerance;
    }
    results.push({
      table,
      expected,
      actual: got,
      ok,
      detail: ok
        ? `${got} rijen binnen tolerantie van ${expected}`
        : `${got} rijen wijkt te veel af van ${expected}`,
    });
  }
  return { ok: results.every((r) => r.ok), results };
}

// ── De inventaris: wat scripts/backup/inventaris.sql op de bron (het manifest) en op het herstel
// (de werkelijkheid) teruggeeft. Rijen mogen binnen RESTORE_TOLERANCE afwijken, omdat het manifest
// en pg_dump niet op hetzelfde moment lezen. De structuur moet EXACT gelijk zijn: een herstel dat
// een policy, een trigger of een GRANT mist, laat de data staan maar niet de bescherming ervan, en dat is
// precies wat een telling van rijen alleen niet ziet.
export interface Inventaris {
  rijen: Record<string, number>;
  tabellen: string[];
  rls: string[];
  views: string[];
  functies: string[];
  triggers: string[];
  policies: string[];
  // "tabel.naam type" (pg_constraint.contype: p, u, f, c, x). Een herstel zonder unique-constraint
  // breekt de upserts van de sync (ON CONFLICT), een zonder FK laat wezen toe.
  constraints: string[];
  // "tabel.index"; ook de indexen achter een primaire sleutel of unique.
  indexen: string[];
  // "tabel <naam> <rol> <recht>" en "functie <handtekening> <rol> EXECUTE", alleen voor anon,
  // authenticated, service_role en PUBLIC: wie wat mag, is net zo goed deel van het herstel.
  rechten: string[];
}

// Niet gecontroleerd (zie de kop van scripts/backup/inventaris.sql): sequencewaarden, default ACL's,
// kolomrechten en rechten van andere rollen dan anon, authenticated, service_role en PUBLIC.
export const STRUCTUURSOORTEN = ["tabellen", "rls", "views", "functies", "triggers", "policies", "constraints", "indexen", "rechten"] as const;

export interface StructuurVerschil {
  soort: (typeof STRUCTUURSOORTEN)[number];
  verwacht: number;
  gevonden: number;
  ontbreekt: string[];
  extra: string[];
  ok: boolean;
}

// Een manifest zonder een van de lijsten (bijvoorbeeld een oude dump met alleen rijtellingen) is
// geen geslaagde vergelijking maar een niet-gedane: die soort faalt, met de reden erbij. Anders
// zou een lege lijst aan beide kanten als "alles aanwezig" lezen.
export function verifyInventaris(
  manifest: Partial<Inventaris>,
  herstel: Partial<Inventaris>,
  tolerance: number = RESTORE_TOLERANCE
): { ok: boolean; rijen: AssertionResult[]; structuur: StructuurVerschil[]; fouten: string[] } {
  const fouten: string[] = [];
  if (!manifest.rijen || Object.keys(manifest.rijen).length === 0) {
    fouten.push("het manifest heeft geen rijtellingen");
  }
  const rijen = verifyRestore(manifest.rijen ?? {}, herstel.rijen ?? {}, tolerance).results;
  for (const r of rijen) if (!r.ok) fouten.push(`rijen ${r.table}: ${r.detail}`);

  const structuur: StructuurVerschil[] = [];
  for (const soort of STRUCTUURSOORTEN) {
    const verwacht = manifest[soort];
    const gevonden = herstel[soort];
    if (!Array.isArray(verwacht) || !Array.isArray(gevonden)) {
      fouten.push(`${soort}: ontbreekt in ${!Array.isArray(verwacht) ? "het manifest" : "de inventaris van het herstel"}, dus niet vergeleken`);
      structuur.push({ soort, verwacht: verwacht?.length ?? 0, gevonden: gevonden?.length ?? 0, ontbreekt: [], extra: [], ok: false });
      continue;
    }
    const v = new Set(verwacht);
    const g = new Set(gevonden);
    const ontbreekt = [...v].filter((x) => !g.has(x)).sort();
    const extra = [...g].filter((x) => !v.has(x)).sort();
    const ok = ontbreekt.length === 0 && extra.length === 0;
    if (!ok) {
      const delen = [];
      if (ontbreekt.length) delen.push(`ontbreekt: ${ontbreekt.join(", ")}`);
      if (extra.length) delen.push(`extra: ${extra.join(", ")}`);
      fouten.push(`${soort} ${g.size} van ${v.size}; ${delen.join("; ")}`);
    }
    structuur.push({ soort, verwacht: v.size, gevonden: g.size, ontbreekt, extra, ok });
  }
  return { ok: fouten.length === 0, rijen, structuur, fouten };
}

// De rij voor backup_restore_log (migratie 016): test_date, dump_file, result, duration_s, notes.
export function buildRestoreLogRow(input: {
  testDate: string;
  dumpFile: string;
  ok: boolean;
  durationS?: number;
  notes?: string;
}): Record<string, unknown> {
  return {
    test_date: input.testDate,
    dump_file: input.dumpFile,
    result: input.ok ? "ok" : "failed",
    duration_s: input.durationS ?? null,
    notes: input.notes ?? null,
  };
}

// ── Storage (sinds 7 december 2026) ─────────────────────────────────────────────────────────
// dump.sh haalt met scripts/backup/storage-dump.mjs alle objecten van alle buckets op en zet per
// bucket het aantal en de bytes in manifest.storage. De herstelproef telt de uitgepakte bestanden
// na (telStorageMap in lib/backup/storage-telling.ts) en legt ze hier naast het manifest: EXACT
// gelijk, per bucket, want hier speelt geen snapshotverschil (beide kanten zijn dezelfde tar).
// Er wordt niets geupload: dit bewijst dat de bestanden in de back-up zitten en heel zijn, niet
// dat ze in een ander project terug te zetten zijn.
export interface StorageBucketManifest {
  naam: string;
  publiek: boolean;
  objecten: number;
  bytes: number;
  file_size_limit?: number | null;
  allowed_mime_types?: string[] | null;
}

export type StorageManifest =
  | { meegenomen: true; buckets: StorageBucketManifest[]; objecten: number; bytes: number; tabel?: Record<string, number> | null }
  | { meegenomen: false; reden: string };

export type StorageTelling = Record<string, { objecten: number; bytes: number }>;

export interface StorageUitslag {
  // "gecontroleerd": aantallen en bytes vergeleken. "niet_meegenomen": de dump bevat geen storage
  // (secrets niet gezet, of een dump van voor deze stap). Dat is geen fout van het herstel, maar
  // ook geen controle: de herstelproef zegt het hardop.
  status: "gecontroleerd" | "niet_meegenomen";
  ok: boolean;
  fouten: string[];
  reden?: string;
}

export function verifyStorage(manifest: StorageManifest | undefined | null, gevonden: StorageTelling): StorageUitslag {
  if (!manifest) return { status: "niet_meegenomen", ok: true, fouten: [], reden: "het manifest heeft geen storage (een dump van voor 7 december 2026)" };
  if (manifest.meegenomen !== true) return { status: "niet_meegenomen", ok: true, fouten: [], reden: manifest.reden || "geen reden opgegeven" };
  if (!Array.isArray(manifest.buckets)) {
    return { status: "gecontroleerd", ok: false, fouten: ["storage: het manifest zegt meegenomen maar heeft geen bucketlijst"] };
  }
  const fouten: string[] = [];
  const verwacht = new Map(manifest.buckets.map((b) => [b.naam, b]));
  for (const naam of [...new Set([...verwacht.keys(), ...Object.keys(gevonden)])].sort()) {
    const v = verwacht.get(naam);
    const g = gevonden[naam] ?? { objecten: 0, bytes: 0 };
    if (!v) { fouten.push(`storage ${naam}: ${g.objecten} objecten in de back-up, maar de bucket staat niet in het manifest`); continue; }
    if (g.objecten !== v.objecten) fouten.push(`storage ${naam}: ${g.objecten} objecten, ${v.objecten} in het manifest`);
    if (g.bytes !== v.bytes) fouten.push(`storage ${naam}: ${g.bytes} bytes, ${v.bytes} in het manifest`);
  }
  const totaalObjecten = Object.values(gevonden).reduce((s, b) => s + b.objecten, 0);
  const totaalBytes = Object.values(gevonden).reduce((s, b) => s + b.bytes, 0);
  if (totaalObjecten !== manifest.objecten || totaalBytes !== manifest.bytes) {
    fouten.push(`storage totaal: ${totaalObjecten} objecten en ${totaalBytes} bytes, ${manifest.objecten} en ${manifest.bytes} in het manifest`);
  }
  return { status: "gecontroleerd", ok: fouten.length === 0, fouten };
}
