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
//      kosten is geen sturing van het account. EN de waarde waarop geboden wordt is niet alleen telwaarde:
//      Max Conversion Value op een vaste 1 per lead is in feite Max Conversions (review 12 december 2026).
//      Alleen als er nog geen enkele actiemaand te lezen is, telt de biedstrategie alleen.
//   2. OFFLINE OF GEIMPORTEERDE WAARDE. Een conversieactie van een importtype (OFFLINE_TYPEN: upload van
//      klikken of gesprekken, Salesforce, winkelverkopen, ...) brengt waarde binnen die geen telwaarde is
//      (gemiddeld meer dan TELWAARDE_MAX per conversie), en die "echte" waarde is minstens
//      ECHTE_WAARDE_MIN_AANDEEL (50%) van alle conversiewaarde.
//   3. DE WAARDE VARIEERT ECHT. Een actie waarvan de waarde per conversie van maand tot maand verschilt,
//      zonder dat dat te verklaren is uit een vaste waarde (zie TELWAARDE), en ook die echte waarde is
//      minstens de helft van alle conversiewaarde.
//
// TELWAARDE (per actie, nooit betekenisvol): geen waarde (0); "altijd de standaardwaarde" aan; per maand
// nooit meer dan TELWAARDE_MAX (1 euro: een telling); en, alleen voor acties die NIET offline zijn:
//   - de standaardwaarde verklaart de reeks: het hoogste maandgemiddelde ligt OP de standaardwaarde (binnen
//     VAST_MARGE) en de andere maanden eronder, of elke maand brengt een geheel aantal keer de standaardwaarde
//     binnen (conversies met de vaste waarde en conversies zonder). Echte,
//     wisselende waarden die ONDER een ruime standaardwaarde liggen (een terugvalwaarde van 100 of de gemiddelde
//     dealwaarde) zijn geen telwaarde; bij offline acties zegt de standaardwaarde alleen iets met "altijd".
//   - de reeks is een TRAP: hoogstens twee niveaus (binnen VAST_MARGE), elk aaneengesloten in de tijd, met
//     hoogstens één overgangsmaand ertussen (een vaste leadwaarde die één keer is aangepast: 50, 50, 62,5, 75,
//     75). Meer dan twee niveaus, of twee niveaus die door elkaar lopen, is echte variatie. Met alleen
//     maandgemiddelden is variatie BINNEN een maand niet te zien; conversiewaarderegels op een vaste leadwaarde
//     (+20% voor een regio) die het gemiddelde elke maand anders maken, zijn dus niet van echte waarde te
//     onderscheiden.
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
/** Hoe dicht "een geheel aantal keer de standaardwaarde" bij een geheel getal moet liggen (centen, optelling). */
const GEHEEL_MARGE = 0.02;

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

const gelijk = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(a, b) * VAST_MARGE;

/**
 * Is deze reeks maandgemiddelden (in volgorde van de tijd) een trap: hoogstens twee niveaus, elk aaneengesloten,
 * met hoogstens één overgangsmaand ertussen? Eén niveau (elke maand dezelfde waarde) is ook een trap.
 */
export function isTrap(reeks: readonly number[]): boolean {
  if (reeks.length === 0) return true;
  // Niveaus: gesorteerd, gegroepeerd binnen VAST_MARGE van het begin van de groep.
  const gesorteerd = [...reeks].sort((a, b) => a - b);
  const begin: number[] = [];
  for (const x of gesorteerd) if (begin.length === 0 || !gelijk(begin[begin.length - 1], x)) begin.push(x);
  const niveauVan = (x: number): number => {
    let n = 0;
    for (let i = 0; i < begin.length; i++) if (x >= begin[i]) n = i;
    return n;
  };
  const niveaus = reeks.map(niveauVan);
  const telling = new Map<number, number>();
  for (const n of niveaus) telling.set(n, (telling.get(n) ?? 0) + 1);
  // Een overgangsmaand: een niveau van één maand, tussen twee buren op verschillende niveaus van meer dan één
  // maand, en in waarde ertussen.
  const blijft = niveaus.filter((n, i) => {
    if (telling.get(n) !== 1 || i === 0 || i === niveaus.length - 1) return true;
    const [vorige, volgende] = [niveaus[i - 1], niveaus[i + 1]];
    // De buren zijn zelf geen losse maanden (twee overgangen na elkaar is een helling, geen trap).
    if (vorige === volgende || telling.get(vorige)! < 2 || telling.get(volgende)! < 2) return true;
    const lo = Math.min(reeks[i - 1], reeks[i + 1]);
    const hi = Math.max(reeks[i - 1], reeks[i + 1]);
    return !(reeks[i] > lo && reeks[i] < hi);
  });
  const verschillend = new Set(blijft);
  if (verschillend.size > 2) return false;
  // Aaneengesloten: elk niveau komt in één stuk voor (geen A, B, A).
  const gezien = new Set<number>();
  for (let i = 0; i < blijft.length; i++) {
    if (i > 0 && blijft[i] === blijft[i - 1]) continue;
    if (gezien.has(blijft[i])) return false;
    gezien.add(blijft[i]);
  }
  return true;
}

/**
 * Verklaart de standaardwaarde de reeks? Ja als het hoogste maandgemiddelde OP de standaardwaarde ligt (de rest
 * eronder door conversies zonder waarde), of als elke maand een GEHEEL aantal keer de standaardwaarde binnenbrengt,
 * niet meer dan er conversies waren (conversies met de vaste waarde naast conversies zonder). Echte waarden onder
 * een ruime standaardwaarde (70 tot 82 bij een standaardwaarde van 100) vallen daar niet onder.
 */
function standaardVerklaart(maanden: ReadonlyArray<{ conversies: number; waarde: number }>, standaard: number, hoog: number): boolean {
  if (gelijk(hoog, standaard)) return true;
  return maanden.every((m) => {
    const w = Math.max(0, getal(m.waarde));
    const keer = w / standaard;
    return Math.abs(keer - Math.round(keer)) <= GEHEEL_MARGE && keer <= Math.max(0, getal(m.conversies)) * (1 + VAST_MARGE) + GEHEEL_MARGE;
  });
}

/** Telwaarde, geen waarde of echte waarde, voor één actie over zijn maanden (in elke volgorde). */
export function soortVan(
  maanden: ReadonlyArray<{ maand: string; conversies: number; waarde: number }>,
  actie: { standaardwaarde?: number | null; altijdStandaard?: boolean | null } | undefined,
  offline: boolean,
): { soort: ActieSoort; waarde: number } {
  const waarde = maanden.reduce((s, m) => s + Math.max(0, getal(m.waarde)), 0);
  const conversies = maanden.reduce((s, m) => s + Math.max(0, getal(m.conversies)), 0);
  if (waarde <= 0 || conversies <= 0) return { soort: "geen", waarde: 0 };
  if (actie?.altijdStandaard === true) return { soort: "tel", waarde };
  const perMaand = [...maanden]
    .filter((m) => getal(m.conversies) > 0)
    .sort((a, b) => (a.maand < b.maand ? -1 : a.maand > b.maand ? 1 : 0))
    .map((m) => Math.max(0, getal(m.waarde)) / getal(m.conversies));
  const hoog = Math.max(...perMaand);
  if (hoog <= TELWAARDE_MAX) return { soort: "tel", waarde };
  // Offline: elke waarde boven een telling telt, ook een vaste die het CRM meestuurt (een gekwalificeerde lead
  // van 250), en ook onder de standaardwaarde van de actie; alleen "altijd de standaardwaarde" (hierboven) is
  // daar een telwaarde.
  if (offline) return { soort: "echt", waarde };
  const standaard = getal(actie?.standaardwaarde);
  if (standaard > 0 && standaardVerklaart(maanden, standaard, hoog)) return { soort: "tel", waarde };
  // Maanden zonder waarde horen niet bij de niveaus (een mix met conversies zonder waarde zonder standaardwaarde).
  const metWaarde = perMaand.filter((x) => x > 0);
  if (metWaarde.length < 2 || isTrap(metWaarde)) return { soort: "tel", waarde };
  return { soort: "echt", waarde };
}

/** Het oordeel. Zuiver: alleen de invoer, geen klok en geen database. Null als niets te lezen was. */
export function waardeBetekenisvol(p: WaardeInvoer): WaardeOordeel | null {
  if (p.campagnes === null && p.acties === null && p.actieMaanden === null) return null;

  // Per actie: telwaarde of echte waarde (regels 2 en 3, en de voorwaarde van regel 1).
  const maanden = p.actieMaanden ?? [];
  const perActie = new Map<string, Map<string, { maand: string; conversies: number; waarde: number }>>();
  for (const r of maanden) {
    const a = perActie.get(r.actieId) ?? new Map<string, { maand: string; conversies: number; waarde: number }>();
    const m = a.get(r.maand) ?? { maand: r.maand, conversies: 0, waarde: 0 };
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

  // 1. Sturen op waarde, op een waarde die niet alleen een telling is (of nog niets te lezen over de acties).
  if (p.campagnes && p.campagnes.length > 0 && (perActie.size === 0 || echt > 0)) {
    const kosten = p.campagnes.reduce((s, c) => s + Math.max(0, getal(c.kosten)), 0);
    const opWaarde = p.campagnes
      .filter((c) => WAARDE_BIEDSTRATEGIEEN.has(String(c.biedstrategie ?? "").toUpperCase()))
      .reduce((s, c) => s + Math.max(0, getal(c.kosten)), 0);
    if (kosten > 0 && opWaarde / kosten >= WAARDESTURING_MIN_AANDEEL) return { betekenisvol: true, reden: "waardesturing" };
  }

  if (totaal <= 0) return { betekenisvol: false, reden: "geen_waarde" };
  if (echt / totaal >= ECHTE_WAARDE_MIN_AANDEEL) {
    return { betekenisvol: true, reden: echtOffline > 0 ? "offline_waarde" : "waarde_varieert" };
  }
  return { betekenisvol: false, reden: "telwaarde" };
}
