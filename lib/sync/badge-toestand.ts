// De keuze van de syncbadge op het klantdashboard (components/dashboard/sync-status-badge.tsx),
// puur en zonder server-imports, zodat hij in de browser draait EN los te toetsen is.
//
// WAAROM UIT DE COMPONENT GEHAALD (kettingtest, december 2026, docs/kettingtest.md). De badge volgt
// de datastand: zolang de nieuwste maand de verwachte is, stond hij groen op "Cijfers actueel",
// ook naast een laatste run die mislukte, onvolledig was of op een verlopen token stukliep. Dat is
// de stille groene badge waar de kettingtest naar zocht. Nu:
//   - toegang verlopen gaat vóór de datastand (zoals niet_gekoppeld): rood "Opnieuw koppelen";
//   - een mislukte laatste sync bij actuele cijfers: amber "Laatste sync mislukt";
//   - een onvolledige laatste sync bij actuele cijfers: amber "Cijfers actueel, laatste sync onvolledig".
// De cijfers zelf zijn dan waar; de kleur zegt dat er iets aan de sync te doen is.
//   - een sync die door het dagquotum van Google niet (verder) kon (last_sync_status "quotum_op",
//     lib/sync/quotum.ts): nooit groen, ook niet uit de klok; bij actuele cijfers amber "Sync uitgesteld
//     (Google-quotum op)". Geen "opnieuw koppelen": aan de koppeling mankeert niets.
//
// Regels 1, 2, 4, 5 en 8 hieronder zijn letterlijk de keuze die vóór deze ronde in de component
// stond; __kettingtest_weergave_test.ts legt elke oude combinatie naast een kopie van die logica.

export type BadgeBasis = "fresh" | "stale" | "partial" | "missing" | "unknown" | "niet_gekoppeld" | "toegang_verlopen";

export interface BadgeDatastand {
  toestand: string;
  bron?: string;
  syncDraait?: boolean;
}

export interface BadgeInvoer {
  freshnessStatus: BadgeBasis;
  lastSyncStatus: string | null;
  datastand: BadgeDatastand | null;
  kanalen: readonly string[] | null;
}

export interface BadgeKeuze {
  basis: BadgeBasis;
  label?: string;
  icoonCheck?: boolean;
}

/**
 * Een klant die alleen Meta/LinkedIn/Microsoft draait heeft nooit Google-rijen: "geen Google-data"
 * is daar een eigenschap van het account, geen storing. Alleen bij een echte lezing (de
 * leesfout-variant heeft geen `bron`) en alleen als de kanalen bekend zijn.
 */
export function isGeenGoogleKanaal(datastand: BadgeDatastand | null, kanalen: readonly string[] | null): boolean {
  return datastand?.toestand === "geen" && datastand.bron === "Google" &&
    !!kanalen && kanalen.length > 0 && !kanalen.includes("google");
}

/** client_sync_status.last_sync_status na het dagquotum (QUOTUM_OP in lib/sync/quotum.ts; hier als
 *  letterlijke waarde, want dit bestand draait in de browser en quotum.ts niet). */
const QUOTUM_OP = "quotum_op";

export function badgeToestand(inp: BadgeInvoer): BadgeKeuze {
  const { freshnessStatus, lastSyncStatus, datastand, kanalen } = inp;
  const geenGoogleKanaal = isGeenGoogleKanaal(datastand, kanalen);
  // Niet gekoppeld en toegang verlopen gaan vóór de datastand: die beoordeelt de rijen die er
  // staan, maar er komen er geen meer bij. Alleen een klant zonder Google-kanaal heeft hier niets
  // te herstellen.
  if (freshnessStatus === "niet_gekoppeld" && !geenGoogleKanaal) return { basis: "niet_gekoppeld" };
  if (freshnessStatus === "toegang_verlopen" && !geenGoogleKanaal) return { basis: "toegang_verlopen" };
  // Zonder datastand (de lezing faalde) is de laatste run het enige wat er is: een mislukte of
  // onvolledige run maakt een "fresh" uit de klok niet groen (review kettingtest).
  if (!datastand) {
    if (freshnessStatus === "fresh" && lastSyncStatus === "failed") return { basis: "stale" };
    if (freshnessStatus === "fresh" && lastSyncStatus === "partial") return { basis: "partial" };
    if (freshnessStatus === "fresh" && lastSyncStatus === QUOTUM_OP) return { basis: "stale" };
    return { basis: freshnessStatus };
  }
  if (geenGoogleKanaal || (datastand.syncDraait && datastand.toestand !== "actueel")) {
    return { basis: "unknown", label: geenGoogleKanaal ? "Geen Google-kanaal" : "Sync draait, geen nieuwe data", icoonCheck: true };
  }
  if (datastand.toestand === "actueel" && lastSyncStatus === "failed") return { basis: "stale", label: "Laatste sync mislukt" };
  if (datastand.toestand === "actueel" && lastSyncStatus === "partial") return { basis: "partial", label: "Cijfers actueel, laatste sync onvolledig" };
  if (datastand.toestand === "actueel" && lastSyncStatus === QUOTUM_OP) return { basis: "stale", label: "Sync uitgesteld (Google-quotum op)" };
  switch (datastand.toestand) {
    case "actueel": return { basis: "fresh", label: "Cijfers actueel" };
    case "achter": return { basis: "stale", label: "Cijfers lopen achter" };
    case "dood": return { basis: "missing", label: "Sync staat stil" };
    default: return { basis: "missing", label: "Geen data" };
  }
}

/**
 * De versheid uit de uren sinds de laatste run, zoals de badge hem herrekent. Niet bij
 * niet_gekoppeld en toegang_verlopen (daar draait geen geslaagde run meer, en een last_sync_at van
 * gisteren las als "fresh"), en niet na een mislukte run: die maakte niets vers. Na een onvolledige
 * run "partial" (binnen 24 uur) of "stale".
 */
export function herrekendeFreshness(inp: { opgeslagen: BadgeBasis; lastSyncStatus: string | null; urenSindsSync: number }): BadgeBasis {
  if (inp.opgeslagen === "niet_gekoppeld" || inp.opgeslagen === "toegang_verlopen" || inp.lastSyncStatus === "failed") return inp.opgeslagen;
  // Uitgesteld door het dagquotum: er kwam niets (nieuws) binnen, en last_sync_at kan nog van een
  // geslaagde run van gisteren zijn. Nooit "fresh" uit de klok.
  if (inp.lastSyncStatus === QUOTUM_OP) return inp.opgeslagen === "fresh" ? "stale" : inp.opgeslagen;
  // Een onvolledige run maakt hooguit "onvolledig" vers, nooit "fresh": zonder datastand werd dat
  // anders groen "Data actueel" naast een halve sync (review kettingtest, december 2026).
  if (inp.lastSyncStatus === "partial") return inp.urenSindsSync <= 24 ? "partial" : "stale";
  return inp.urenSindsSync <= 24 ? "fresh" : "stale";
}
