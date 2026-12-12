// Is de conversiewaarde van een klant BETEKENISVOL? (besluit eigenaar 12 december 2026)
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// Een leadklant stuurt vaak een conversiewaarde mee die geen omzet is: een vaste telwaarde van 1 per lead,
// of een schatting die bij elke conversie hetzelfde is. De oude regel (heeftOmzetIn: ergens een waarde
// groter dan nul) telde dat als omzet, en dan las een Leadgen B2B-klant "Omzet" en een ROAS die niets
// zegt. De eigenaar: "Kunnen we geen combinatie doen? Als er goede offline conversies zijn of daadwerkelijk
// op waarde gestuurd wordt, denk ook aan max conversion value biedstrategie etc. Kan dat ook relevant zijn.
// Dus waarom niet en roas en cpa laten zien?" Leads en CPL blijven leidend; ROAS en conversiewaarde staan
// er ALLEEN naast als de waarde betekenisvol is. Die vraag beantwoordt deze ene functie.
//
// ── DE REGEL ────────────────────────────────────────────────────────────────
//
// Betekenisvol als één van deze drie geldt:
//   1. STUREN OP WAARDE. Campagnes met een waardebiedstrategie (MAXIMIZE_CONVERSION_VALUE of TARGET_ROAS)
//      maken minstens WAARDESTURING_MIN_AANDEEL (25%) van de kosten. tROAS op één campagne met 5% van de
//      kosten is geen sturing van het account.
//   2. OFFLINE OF GEIMPORTEERDE WAARDE. Een conversieactie van een importtype (OFFLINE_TYPEN: upload van
//      klikken of gesprekken, Salesforce, winkelverkopen, ...) brengt waarde binnen die geen telwaarde is
//      (gemiddeld meer dan TELWAARDE_MAX per conversie), en die "echte" waarde is minstens
//      ECHTE_WAARDE_MIN_AANDEEL (50%) van alle conversiewaarde.
//   3. DE WAARDE VARIEERT ECHT. Een actie waarvan de waarde per conversie van maand tot maand verschilt,
//      zonder dat dat te verklaren is uit een vaste waarde (zie TELWAARDE), en ook die echte waarde is
//      minstens de helft van alle conversiewaarde.
//
// TELWAARDE (per actie, nooit betekenisvol): geen waarde (0); "altijd de standaardwaarde" aan; in elke maand
// dezelfde waarde per conversie (binnen VAST_MARGE); of per maand nooit meer dan de standaardwaarde van de
// actie (een mix van conversies MET de vaste waarde en conversies ZONDER, wat een wisselend gemiddelde
// geeft maar geen omzet is); of per maand nooit meer dan TELWAARDE_MAX (1 euro: een telling).
//
// De "helft van de waarde"-eis vangt de mix op ACCOUNTniveau: een kleine actie met echte bedragen naast
// een grote telwaarde maakt de ROAS van het account nog steeds een telling.
//
// Onbekend (null) als geen enkele bron te lezen was. De aanroeper (kiesKanaaltaal) toont dan GEEN ROAS:
// niet bewezen is niet betekenisvol.

export const WAARDESTURING_MIN_AANDEEL = 0.25;
export const ECHTE_WAARDE_MIN_AANDEEL = 0.5;
/** Een waarde per conversie tot en met dit bedrag is een telling, geen omzet (1 per lead). */
export const TELWAARDE_MAX = 1;
/** Relatieve marge waarbinnen de waarde per conversie "elke maand dezelfde" heet (afronding van Google). */
export const VAST_MARGE = 0.02;

/** De biedstrategieën die op waarde sturen (campaign.bidding_strategy_type). */
export const WAARDE_BIEDSTRATEGIEEN: ReadonlySet<string> = new Set(["MAXIMIZE_CONVERSION_VALUE", "TARGET_ROAS"]);

/** De typen conversieacties die offline of van buiten komen (conversion_action.type). */
export const OFFLINE_TYPEN: ReadonlySet<string> = new Set([
  "UPLOAD", "UPLOAD_CLICKS", "UPLOAD_CALLS", "SALESFORCE", "STORE_SALES", "STORE_SALES_DIRECT_UPLOAD",
  "STORE_SALES_CRM", "STORE_SALES_PAYMENT_NETWORK", "STORE_SALES_DIRECT", "THIRD_PARTY_APP_ANALYTICS",
]);

export interface WaardeInvoer {
  /** Per campagne de kosten in het venster en de biedstrategie; null = niet te lezen. */
  campagnes: ReadonlyArray<{ kosten: number; biedstrategie: string | null }> | null;
  /** De conversieacties; null = niet te lezen. */
  acties: ReadonlyArray<{ id: string; type: string | null; standaardwaarde?: number | null; altijdStandaard?: boolean | null }> | null;
  /** Per actie en maand de conversies en de waarde (opgeteld over campagnes); null = niet te lezen. */
  actieMaanden: ReadonlyArray<{ actieId: string; maand: string; conversies: number; waarde: number }> | null;
}

export type WaardeReden = "waardesturing" | "offline_waarde" | "waarde_varieert" | "geen_waarde" | "telwaarde";

export interface WaardeOordeel {
  betekenisvol: boolean;
  reden: WaardeReden;
}

const getal = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

type ActieSoort = "geen" | "tel" | "echt";

/** Telwaarde, geen waarde of echte waarde, voor één actie over zijn maanden. */
function soortVan(
  maanden: ReadonlyArray<{ conversies: number; waarde: number }>,
  actie: { standaardwaarde?: number | null; altijdStandaard?: boolean | null } | undefined,
  offline: boolean,
): { soort: ActieSoort; waarde: number } {
  const waarde = maanden.reduce((s, m) => s + Math.max(0, getal(m.waarde)), 0);
  const conversies = maanden.reduce((s, m) => s + Math.max(0, getal(m.conversies)), 0);
  if (waarde <= 0 || conversies <= 0) return { soort: "geen", waarde: 0 };
  if (actie?.altijdStandaard === true) return { soort: "tel", waarde };
  const perMaand = maanden.filter((m) => getal(m.conversies) > 0).map((m) => Math.max(0, getal(m.waarde)) / getal(m.conversies));
  const hoog = Math.max(...perMaand);
  if (hoog <= TELWAARDE_MAX) return { soort: "tel", waarde };
  const standaard = getal(actie?.standaardwaarde);
  if (standaard > 0 && hoog <= standaard * (1 + VAST_MARGE)) return { soort: "tel", waarde };
  // Offline: elke waarde boven een telling telt, ook een vaste die het CRM meestuurt (een gekwalificeerde lead
  // van 250); alleen de eigen standaardwaarde van de actie (hierboven) is een telwaarde.
  if (offline) return { soort: "echt", waarde };
  const laag = Math.min(...perMaand.filter((x) => x > 0));
  if (perMaand.length < 2 || hoog <= laag * (1 + VAST_MARGE)) return { soort: "tel", waarde };
  return { soort: "echt", waarde };
}

/** Het oordeel. Zuiver: alleen de invoer, geen klok en geen database. Null als niets te lezen was. */
export function waardeBetekenisvol(p: WaardeInvoer): WaardeOordeel | null {
  if (p.campagnes === null && p.acties === null && p.actieMaanden === null) return null;

  // 1. Sturen op waarde.
  if (p.campagnes && p.campagnes.length > 0) {
    const totaal = p.campagnes.reduce((s, c) => s + Math.max(0, getal(c.kosten)), 0);
    const opWaarde = p.campagnes
      .filter((c) => WAARDE_BIEDSTRATEGIEEN.has(String(c.biedstrategie ?? "").toUpperCase()))
      .reduce((s, c) => s + Math.max(0, getal(c.kosten)), 0);
    if (totaal > 0 && opWaarde / totaal >= WAARDESTURING_MIN_AANDEEL) return { betekenisvol: true, reden: "waardesturing" };
  }

  // 2 en 3. Per actie: telwaarde of echte waarde.
  const maanden = p.actieMaanden ?? [];
  const perActie = new Map<string, Map<string, { conversies: number; waarde: number }>>();
  for (const r of maanden) {
    const a = perActie.get(r.actieId) ?? new Map<string, { conversies: number; waarde: number }>();
    const m = a.get(r.maand) ?? { conversies: 0, waarde: 0 };
    m.conversies += getal(r.conversies);
    m.waarde += getal(r.waarde);
    a.set(r.maand, m);
    perActie.set(r.actieId, a);
  }
  const acties = new Map((p.acties ?? []).map((a) => [String(a.id), a]));
  let totaal = 0;
  let echt = 0;
  let echtOffline = 0;
  for (const [id, rijen] of perActie) {
    const actie = acties.get(id);
    const offline = OFFLINE_TYPEN.has(String(actie?.type ?? "").toUpperCase());
    const s = soortVan([...rijen.values()], actie, offline);
    totaal += s.waarde;
    if (s.soort === "echt") {
      echt += s.waarde;
      if (offline) echtOffline += s.waarde;
    }
  }
  if (totaal <= 0) return { betekenisvol: false, reden: "geen_waarde" };
  if (echt / totaal >= ECHTE_WAARDE_MIN_AANDEEL) {
    return { betekenisvol: true, reden: echtOffline > 0 ? "offline_waarde" : "waarde_varieert" };
  }
  return { betekenisvol: false, reden: "telwaarde" };
}
