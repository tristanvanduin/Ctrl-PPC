// De cijfercontrole van een analyse van een ECHT account (fase 0 van "analysekwaliteit naar 8+").
//
// ── WAAROM DIT ER MOET ZIJN ─────────────────────────────────────────────────
//
// De jury van de eerste echte maandanalyse (gads-3905031513, november 2026) telde van de ~200
// getallen er ~165 goed, ~28 fout en ~6 niet herleidbaar. Bijna geen van de fouten was een
// verzonnen getal. Het waren goede getallen met een verkeerd label:
//
//   "CPA 86,0% stijgt ten opzichte van voorgaande maand"   86,0% is de afstand tot het
//                                                            accountgemiddelde; de CPA DAALDE 31,4%
//   "presteert 31,4% minder op CPA dan het accountgemiddelde" en hier staat de maandverandering
//   "MOBILE: CPA (+86,4%)"                                   mobiel tegen desktop, als verandering
//
// De bestaande toetsen (de cijferpoort in weekly-number-gate.ts, de brondata-toets) vragen alleen
// "staat dit getal ergens in de bron?". Op een maandrun met tienduizenden bronwaarden is het antwoord
// op die vraag bijna altijd ja, en dan zegt hij niets. Deze controle vraagt per getal: welk getal is
// dit (metriek), van wie (campagne, apparaat, zoekterm), van wanneer (maand, reeks), en wat voor
// getal (de waarde zelf, de verandering maand op maand of jaar op jaar, de afstand tot een gemiddelde,
// een aandeel)? Pas als dat klopt, telt hij als gevonden.
//
// ── DE DRIE UITKOMSTEN ──────────────────────────────────────────────────────
//
//   gevonden            een feit in het register met dezelfde waarde (binnen de afronding of het
//                       afkappen van de schrijfwijze) EN een passend label: metriek, entiteit,
//                       relatie, periode en richting, voor zover de tekst die noemt.
//   verkeerd_gelabeld   de waarde bestaat, bij dezelfde entiteit en metriek maar met een andere
//                       relatie, periode of richting; of (alleen bij een specifiek getal, drie of meer
//                       significante cijfers) bij een andere entiteit of een andere metriek.
//   niet_herleidbaar    geen feit met die waarde, of alleen toevallige treffers zonder enige
//                       overeenkomst in label.
//
// ── WAT DEZE CONTROLE NIET KAN ──────────────────────────────────────────────
//
// - Het label is GERADEN uit de woorden rond het getal (een venster op dezelfde regel). Een regel die
//   drie campagnes noemt, laat alle drie toe. "Verkeerd gelabeld" is dus een kandidaat voor de
//   beoordelaar, geen vonnis; zie het plafond getalfout in analyse-rubric.ts.
// - Een getal zonder metriek en zonder entiteit in de buurt telt als gevonden zodra de waarde ergens
//   in het register staat. Die treffers zijn gemarkeerd als `zwak`; een percentage zonder context
//   is bij tienduizenden feiten bijna altijd wel ergens raak.
// - Met ~330.000 feiten is een deel van "verkeerd gelabeld" toeval. Proef in de review van fase 0:
//   alle getallen van de run van 8 december 7% verschoven gaf 17 tot 23 verzonnen getallen die als
//   verkeerd gelabeld uitkwamen, met een schijnverklaring. "Gevonden" bleef betrouwbaar (1 tot 3 van
//   156). Daarom is elk NIET GEVONDEN getal (verkeerd gelabeld of niet herleidbaar) een kandidaat voor
//   het plafond, en geldt de dichtstbijzijnde verklaring alleen bij een kerntreffer (`kern`: zelfde
//   entiteit en metriek, een onderdeel van het label anders).
// - Een segment (apparaat, netwerk, doelgroep, dag) telt alleen als het segment in de tekst genoemd
//   wordt. Zonder die regel was "campagne X had 0 conversies" gevonden via het tablet-segment van X:
//   een nul bestaat bijna altijd wel in een of ander segment. Een 0 vraagt daarom ook een feit van
//   precies de genoemde entiteit en periode.
// - Klikken en vertoningen per zoekterm (en wat daaruit volgt: CTR, CPC, CPM, CVR) staan NIET in het
//   register: ads_search_terms_monthly is daar kapot (in november 2026 had een campagne 62 miljoen
//   vertoningen in de zoektermen tegen 85.358 in de campagne zelf). Een getal dat alleen met die
//   tabel klopt, klopt niet. Terugzetten zodra de sync de regel "een zoekterm heeft niet meer
//   vertoningen of klikken dan zijn campagne" waarmaakt (ZOEKTERM_ONBETROUWBAAR).
// - Afgekorte campagnenamen ("Merk TOF" voor de volledige naam) worden niet herkend: dan is de entiteit onbekend.
// - Rangordes ("de hoogste zoekterm") en richting van een conclusie zijn geen getallen en vallen
//   erbuiten. Voor "acuut" is er een aparte, grove controle: acuutZonderUitschieter.
// - Valuta: het teken in de tekst (€, $) wordt niet getoetst, want de valuta van het account staat
//   nog niet in de database.
//
// Zuiver en zonder IO. Het register komt van scripts/cijfercontrole/cijfercontrole-analyse.ts uit de
// database. Getest in lib/eval/__cijfercontrole_test.ts.

import { leesCijfers, leesGetal } from "../analysis/brondata-toets";
import { safeDiv } from "../util/math";
import { GOOGLE_KLANT_ID_BRON } from "@/lib/tenancy/google-klant-id";

export type GetalSoort = "bedrag" | "percentage" | "aantal" | "ratio";

export type Metriek =
  | "kosten" | "conversies" | "waarde" | "klikken" | "vertoningen"
  | "cpa" | "cpc" | "cpm" | "ctr" | "cvr" | "roas" | "aov"
  | "is" | "is_budget" | "is_rang" | "benutting" | "budget"
  // Een telling die geen advertentiemetriek is (uitsluitingen, zoektermen in meer dan één campagne): wat
  // er geteld wordt, staat in de basis van het feit (maand-v3/diagnose-feiten.ts). Geen woord in de tekst
  // wijst naar deze metriek; zo'n getal komt alleen door als de code het zelf invulde ({A12}).
  | "telling";

/**
 * Wat voor getal het is. `waarde`: de metriek zelf. `mom`/`yoy`: relatieve verandering tegen de
 * vorige maand of dezelfde maand vorig jaar. `vs_gemiddelde`: relatieve afstand tot het account, de
 * campagne of het totaal van het niveau. `verschil`: relatieve afstand tussen twee segmenten van
 * hetzelfde niveau (desktop tegen mobiel, EXACT tegen PHRASE). `aandeel`: deel van het totaal.
 * `doel`: afstand tot een doel of target. Het register kent geen doelen (client_targets is voor de
 * echte accounts leeg; wat de run "target" noemde, kwam uit de prognose), dus zo'n getal is nooit
 * gevonden: "+30,0% met maandtarget" was eerder een toevallige treffer.
 */
export type Relatie = "waarde" | "mom" | "yoy" | "vs_gemiddelde" | "verschil" | "aandeel" | "doel";

export type Niveau =
  | "account" | "campagne" | "campagnetype" | "advertentiegroep" | "zoekterm" | "zoekwoordtype"
  | "advertentie" | "apparaat" | "netwerk" | "doelgroep" | "land" | "regio" | "dag"
  // Producten uit ads_product_performance_monthly (stap 6 van de maandanalyse, het feitenblad).
  | "product"
  // Conversieacties uit ads_conversion_action_monthly (blok C6 van de maandanalyse, migratie 127).
  | "conversieactie"
  // Hele weken van het account binnen de focusmaand (ads_account_weekly; lib/analysis/maand-v3/weekverdeling.ts).
  | "week"
  // Plaatsingen (video, Demand Gen en PMax; Display wordt niet per plaatsing gesynct) uit ads_video_placements, opgeteld over de campagnes (maandanalyse stap 12).
  | "plaatsing"
  // RSA-koppen en -beschrijvingen uit google_ads_rsa_assets, per campagne (maandanalyse stap 8). Zonder conversiewaarde.
  | "asset";

export interface Feit {
  soort: GetalSoort;
  metriek: Metriek;
  relatie: Relatie;
  /** "2026-11" voor een maand, "2026-09..2026-11" voor een som over maanden, of een vrije periode. */
  periode: string;
  niveau: Niveau;
  naam: string;
  campagne?: string;
  waarde: number;
  /** Leesbaar: waartegen vergeleken (bij vs_gemiddelde, verschil, aandeel) of uit welke tabel. */
  basis?: string;
}

export interface SegmentRij {
  niveau: Niveau;
  naam: string;
  /** De campagne waar het segment onder valt (advertentiegroep, apparaat per campagne, ...). */
  campagne?: string | null;
  /** Campagnetype; alleen op niveau campagne, om per type op te tellen. */
  type?: string | null;
  periode: string;
  kosten: number;
  conversies: number;
  waarde: number;
  klikken: number;
  vertoningen: number;
  /** De verhoudingen zoals de tabel ze opslaat (ctr en cvr als fractie), naast de berekende. */
  opgeslagen?: Partial<Record<Metriek, number>>;
}

export interface ImpressieAandeelRij {
  campagne: string;
  periode: string;
  /** Fracties (0,15 is 15%), zoals de sync ze opslaat. */
  is?: number | null;
  isBudget?: number | null;
  isRang?: number | null;
  benutting?: number | null;
  dagbudget?: number | null;
}

export interface RegisterInvoer {
  /** De focusmaand van de analyse, "2026-11". */
  focusMaand: string;
  rijen: SegmentRij[];
  impressieAandeel?: ImpressieAandeelRij[];
  /** Feiten die al berekend in een tabel staan (ads_country_yoy): de route gaf ze zo aan het model. */
  opgeslagen?: Feit[];
}

export interface Feitenregister {
  focusMaand: string;
  feiten: Feit[];
  /** Per soort, gesorteerd op |waarde|. */
  index: Record<GetalSoort, { abs: Float64Array; feiten: Feit[] }>;
  /** De namen die in een tekst als entiteit herkend kunnen worden, per niveau. */
  entiteiten: Map<string, Niveau>;
  /** Periodes van niet-maandelijkse bronnen (het advertentieschema): standaard toegestaan. */
  vrijePeriodes: Set<string>;
  /** Hoeveel feiten bewust zijn weggelaten omdat de bron onbetrouwbaar is (ZOEKTERM_ONBETROUWBAAR). */
  uitgesloten: number;
  /**
   * Een andere schrijfwijze van een entiteit (in kleine letters) -> de naam zoals het register hem kent. Voor een product:
   * de tekst vóór de eerste komma van de titel, als die maar bij één product hoort (feitenblad.ts, productAliassen; jury
   * maandrun 18 december 2026: de korte productnaam voor de titel met maten en varianten). Weggelaten: geen aliassen.
   */
  aliassen?: Map<string, string>;
}

// ── Maanden ──────────────────────────────────────────────────────────────────

const MAAND_RE = /^(\d{4})-(\d{2})$/;

/** "2026-11" plus n maanden (n mag negatief zijn). */
export function maandPlus(maand: string, n: number): string {
  const m = MAAND_RE.exec(maand);
  if (!m) throw new Error(`cijfercontrole: geen maand: ${maand}`);
  const totaal = Number(m[1]) * 12 + (Number(m[2]) - 1) + n;
  return `${Math.floor(totaal / 12)}-${String((totaal % 12) + 1).padStart(2, "0")}`;
}

function isMaand(p: string): boolean {
  return MAAND_RE.test(p);
}

// ── Het register ─────────────────────────────────────────────────────────────

export interface Totalen {
  kosten: number; conversies: number; waarde: number; klikken: number; vertoningen: number;
  /** De verhoudingen zoals de tabel ze opslaat; alleen bij een enkele rij, niet bij een som. */
  opgeslagen?: Partial<Record<Metriek, number>>;
}

const TOTAAL_METRIEKEN = ["kosten", "conversies", "waarde", "klikken", "vertoningen"] as const;
const PROCENT_METRIEKEN = new Set<Metriek>(["ctr", "cvr", "is", "is_budget", "is_rang", "benutting"]);

type Variant = "berekend" | "opgeslagen";

// Twee varianten per verhouding. Google rekent de conversieratio over de interacties die mee
// mochten tellen, niet over alle klikken: op gads-3905031513 is de CVR van november in de tabel
// 0,79% en conversies/klikken 0,81%. De route gaf het model de tabelwaarde, en "CVR +43,1% MoM" is
// alleen met die variant herleidbaar (met de berekende is het +40,0%). Dus beide, elk tegen zichzelf.
function metriekenVan(t: Totalen, variant: Variant = "berekend"): Array<[Metriek, GetalSoort, number | null]> {
  const pct = (x: number | null) => (x === null ? null : x * 100);
  const rij: Array<[Metriek, GetalSoort, number | null]> = [
    ["kosten", "bedrag", t.kosten],
    ["conversies", "aantal", t.conversies],
    ["waarde", "bedrag", t.waarde],
    ["klikken", "aantal", t.klikken],
    ["vertoningen", "aantal", t.vertoningen],
    ["cpa", "bedrag", safeDiv(t.kosten, t.conversies)],
    ["cpc", "bedrag", safeDiv(t.kosten, t.klikken)],
    ["cpm", "bedrag", safeDiv(t.kosten * 1000, t.vertoningen)],
    ["ctr", "percentage", pct(safeDiv(t.klikken, t.vertoningen))],
    ["cvr", "percentage", pct(safeDiv(t.conversies, t.klikken))],
    ["roas", "ratio", safeDiv(t.waarde, t.kosten)],
    ["aov", "bedrag", safeDiv(t.waarde, t.conversies)],
  ];
  if (variant === "berekend" || !t.opgeslagen) return rij;
  return rij.map(([m, s, w]) => {
    const o = t.opgeslagen![m];
    if (o === undefined || o === null || !Number.isFinite(o)) return [m, s, w];
    // Een CPA van 0 bij 0 conversies is geen meting maar een lege cel.
    if (o === 0 && (m === "cpa" || m === "aov")) return [m, s, null];
    return [m, s, PROCENT_METRIEKEN.has(m) ? o * 100 : o];
  });
}

/**
 * De metrieken van een totaal (kosten, conversies, ..., CPA, ROAS, waarde per conversie), berekend
 * en met CTR en CVR in procenten. Voor het feitenblad van de maandanalyse
 * (lib/analysis/maand-v3/feitenblad.ts), zodat een som over twaalf maanden dezelfde definities krijgt
 * als elk feit in dit register: één conversieratio (conversies/klikken), niet twee.
 */
export function metriekenVanTotalen(t: Totalen): Array<[Metriek, GetalSoort, number | null]> {
  return metriekenVan(t, "berekend");
}

/** Relatieve verandering in procenten, of null als de basis nul of onbekend is. */
export function relatief(nu: number | null, basis: number | null): number | null {
  const q = safeDiv(nu, basis);
  return q === null ? null : (q - 1) * 100;
}

function telOp(rijen: Totalen[]): Totalen {
  const t: Totalen = { kosten: 0, conversies: 0, waarde: 0, klikken: 0, vertoningen: 0 };
  for (const r of rijen) for (const k of TOTAAL_METRIEKEN) t[k] += Number(r[k]) || 0;
  return t;
}

// Niveaus met weinig leden: daar worden ook de onderlinge verschillen uitgerekend (desktop tegen
// mobiel). Bij campagnes of zoektermen zou dat honderden paren per maand geven, en dan is elk
// percentage wel ergens een verschil.
const PAARSGEWIJS = new Set<Niveau>(["apparaat", "zoekwoordtype", "netwerk", "campagnetype", "dag"]);
// Zware niveaus: alleen de waarde, de maandverandering en de afstand tot campagne en account.
const ZWAAR = new Set<Niveau>(["advertentiegroep", "advertentie", "zoekterm", "product", "plaatsing", "asset"]);
// Niveaus met vrije tekst als naam: in het register van entiteiten wijken ze voor elk ander niveau met dezelfde naam.
const VRIJE_TEKST_NIVEAUS: ReadonlySet<Niveau> = new Set<Niveau>(["plaatsing", "asset"]);

/**
 * Metrieken per zoekterm die NIET in het register komen, omdat de bron kapot is: in
 * ads_search_terms_monthly hebben zoektermen meer vertoningen en klikken dan hun campagne (zie de kop).
 * Kosten, conversies en waarde per zoekterm kloppen in de steekproef wel en blijven erin.
 */
export const ZOEKTERM_ONBETROUWBAAR: ReadonlySet<Metriek> = new Set<Metriek>(["klikken", "vertoningen", "ctr", "cpc", "cpm", "cvr"]);

/** Bouwt het feitenregister: elke waarde die een analyse van deze klant en maand mag citeren. */
export function bouwFeitenregister(invoer: RegisterInvoer): Feitenregister {
  const focus = invoer.focusMaand;
  const feiten: Feit[] = [];
  let uitgesloten = 0;
  const voeg = (f: Feit) => {
    if (!Number.isFinite(f.waarde)) return;
    if (f.niveau === "zoekterm" && ZOEKTERM_ONBETROUWBAAR.has(f.metriek)) { uitgesloten += 1; return; }
    feiten.push(f);
  };

  // Per campagne ook per type, en per zoekterm ook over campagnes heen.
  const rijen: SegmentRij[] = [...invoer.rijen];
  const perType = new Map<string, SegmentRij[]>();
  const perTerm = new Map<string, SegmentRij[]>();
  for (const r of invoer.rijen) {
    if (r.niveau === "campagne" && r.type) {
      const k = `${r.type}|${r.periode}`;
      perType.set(k, [...(perType.get(k) ?? []), r]);
    }
    if (r.niveau === "zoekterm" && r.campagne) {
      const k = `${r.naam}|${r.periode}`;
      perTerm.set(k, [...(perTerm.get(k) ?? []), r]);
    }
  }
  for (const groep of perType.values()) {
    rijen.push({ niveau: "campagnetype", naam: groep[0].type!, periode: groep[0].periode, ...telOp(groep) });
  }
  for (const groep of perTerm.values()) {
    if (groep.length > 1) rijen.push({ niveau: "zoekterm", naam: groep[0].naam, periode: groep[0].periode, ...telOp(groep) });
  }

  // Groeperen: een reeks per (niveau, naam, campagne), en het totaal per (niveau, campagne, periode).
  const sleutel = (r: { niveau: Niveau; naam: string; campagne?: string | null }) => `${r.niveau}|${r.naam}|${r.campagne ?? ""}`;
  const reeksen = new Map<string, Map<string, Totalen>>();
  const meta = new Map<string, { niveau: Niveau; naam: string; campagne?: string }>();
  const niveauTotaal = new Map<string, Totalen[]>();
  for (const r of rijen) {
    const k = sleutel(r);
    if (!reeksen.has(k)) {
      reeksen.set(k, new Map());
      meta.set(k, { niveau: r.niveau, naam: r.naam, campagne: r.campagne ?? undefined });
    }
    const reeks = reeksen.get(k)!;
    const eerder = reeks.get(r.periode);
    reeks.set(r.periode, eerder ? telOp([eerder, r]) : { ...telOp([r]), opgeslagen: r.opgeslagen });
    const nk = `${r.niveau}|${r.campagne ?? ""}|${r.periode}`;
    niveauTotaal.set(nk, [...(niveauTotaal.get(nk) ?? []), r]);
  }
  const account = reeksen.get("account|account|") ?? new Map<string, Totalen>();
  const campagneReeks = (naam: string) => reeksen.get(`campagne|${naam}||`) ?? reeksen.get(`campagne|${naam}|`);

  for (const [k, reeks] of reeksen) {
    const m = meta.get(k)!;
    const zwaar = ZWAAR.has(m.niveau);
    for (const [periode, t] of reeks) {
      const maandelijks = isMaand(periode);
      // Zware niveaus alleen rond de focusmaand: daar gaat de analyse over, en zo blijft het register
      // klein genoeg dat een toevallige treffer niet de regel wordt.
      if (zwaar && maandelijks && (periode < maandPlus(focus, -3) || periode > maandPlus(focus, 1))) continue;
      const f0 = { niveau: m.niveau, naam: m.naam, campagne: m.campagne, periode };
      const gezien = new Set<string>();
      const varianten: Variant[] = t.opgeslagen ? ["berekend", "opgeslagen"] : ["berekend"];
      for (const variant of varianten) {
        // De opgeslagen variant voegt alleen toe wat verschilt van de berekende.
        const voegV = (f: Feit) => {
          const key = `${f.metriek}|${f.relatie}|${f.basis ?? ""}|${Math.round(f.waarde * 1e6)}`;
          if (gezien.has(key)) return;
          gezien.add(key);
          voeg(f);
        };
        const basis = metriekenVan(t, variant);
        for (const [metriek, soort, w] of basis) if (w !== null) voegV({ ...f0, soort, metriek, relatie: "waarde", waarde: w });

        const veranderingen: Array<[Relatie, string]> = maandelijks
          ? [["mom", maandPlus(periode, -1)], ...(zwaar ? [] : [["yoy", maandPlus(periode, -12)] as [Relatie, string]])]
          : [];
        for (const [relatie, vorigePeriode] of veranderingen) {
          const vorig = reeks.get(vorigePeriode);
          if (!vorig) continue;
          const oud = metriekenVan(vorig, variant);
          basis.forEach(([metriek, , w], i) => {
            const r = relatief(w, oud[i][2]);
            if (r !== null) voegV({ ...f0, soort: "percentage", metriek, relatie, waarde: r, basis: vorigePeriode });
          });
        }

        // Afstand tot gemiddelden en aandelen: het account, de eigen campagne, het totaal van het
        // niveau en het gemiddelde segment ("429% meer conversies dan het campagnegemiddelde" is een
        // advertentiegroep tegen de gemiddelde advertentiegroep van die campagne).
        const bases: Array<[string, Totalen | undefined]> = [];
        if (m.niveau !== "account") bases.push(["account", account.get(periode)]);
        if (m.campagne) bases.push([`campagne ${m.campagne}`, campagneReeks(m.campagne)?.get(periode)]);
        const groep = niveauTotaal.get(`${m.niveau}|${m.campagne ?? ""}|${periode}`);
        if (m.niveau !== "account" && groep && groep.length > 1) {
          const totaal = telOp(groep);
          bases.push([`alle ${m.niveau}${m.campagne ? ` in ${m.campagne}` : ""}`, totaal]);
          const gem: Totalen = { ...totaal };
          for (const tm of TOTAAL_METRIEKEN) gem[tm] = totaal[tm] / groep.length;
          bases.push([`gemiddelde ${m.niveau}${m.campagne ? ` in ${m.campagne}` : ""}`, gem]);
        }
        for (const [naam, b] of bases) {
          if (!b) continue;
          const bm = metriekenVan(b, variant);
          basis.forEach(([metriek, , w], i) => {
            const r = relatief(w, bm[i][2]);
            if (r !== null) voegV({ ...f0, soort: "percentage", metriek, relatie: "vs_gemiddelde", waarde: r, basis: naam });
          });
          if (variant === "berekend" && !naam.startsWith("gemiddelde")) {
            for (const tm of TOTAAL_METRIEKEN) {
              const a = safeDiv(t[tm], b[tm]);
              if (a !== null) voegV({ ...f0, soort: "percentage", metriek: tm, relatie: "aandeel", waarde: a * 100, basis: naam });
            }
          }
        }

        // Onderlinge verschillen binnen een klein niveau.
        if (PAARSGEWIJS.has(m.niveau)) {
          for (const [k2, reeks2] of reeksen) {
            if (k2 === k) continue;
            const m2 = meta.get(k2)!;
            if (m2.niveau !== m.niveau || (m2.campagne ?? "") !== (m.campagne ?? "")) continue;
            const t2 = reeks2.get(periode);
            if (!t2) continue;
            const b2 = metriekenVan(t2, variant);
            basis.forEach(([metriek, , w], i) => {
              const r = relatief(w, b2[i][2]);
              if (r !== null) voegV({ ...f0, soort: "percentage", metriek, relatie: "verschil", waarde: r, basis: m2.naam });
            });
          }
        }
      }
    }

    // Sommen over de laatste 2 en 3 maanden en over de hele reeks tot de focusmaand.
    if (!zwaar || m.niveau === "zoekterm") {
      const maanden = [...reeks.keys()].filter((p) => isMaand(p) && p <= focus).sort();
      const vensters = new Set([2, 3, maanden.length]);
      for (const n of vensters) {
        if (n < 2) continue;
        const begin = maandPlus(focus, -(n - 1));
        const binnen = maanden.filter((p) => p >= begin);
        if (binnen.length < 2) continue;
        const t = telOp(binnen.map((p) => reeks.get(p)!));
        const periode = `${begin}..${focus}`;
        for (const [metriek, soort, w] of metriekenVan(t)) {
          if (w !== null) voeg({ niveau: m.niveau, naam: m.naam, campagne: m.campagne, periode, soort, metriek, relatie: "waarde", waarde: w });
        }
      }
    }
  }

  // Vertoningsaandeel per campagne: waarde en verandering maand op maand.
  const isPerCampagne = new Map<string, Map<string, ImpressieAandeelRij>>();
  for (const r of invoer.impressieAandeel ?? []) {
    if (!isPerCampagne.has(r.campagne)) isPerCampagne.set(r.campagne, new Map());
    isPerCampagne.get(r.campagne)!.set(r.periode, r);
  }
  const isMetrieken = (r: ImpressieAandeelRij): Array<[Metriek, GetalSoort, number | null]> => [
    ["is", "percentage", r.is == null ? null : r.is * 100],
    ["is_budget", "percentage", r.isBudget == null ? null : r.isBudget * 100],
    ["is_rang", "percentage", r.isRang == null ? null : r.isRang * 100],
    ["benutting", "percentage", r.benutting == null ? null : r.benutting * 100],
    ["budget", "bedrag", r.dagbudget ?? null],
  ];
  for (const [campagne, reeks] of isPerCampagne) {
    for (const [periode, r] of reeks) {
      const nu = isMetrieken(r);
      const f0 = { niveau: "campagne" as Niveau, naam: campagne, periode };
      for (const [metriek, soort, w] of nu) if (w !== null) voeg({ ...f0, soort, metriek, relatie: "waarde", waarde: w });
      const vorig = isMaand(periode) ? reeks.get(maandPlus(periode, -1)) : undefined;
      if (vorig) {
        const oud = isMetrieken(vorig);
        nu.forEach(([metriek, , w], i) => {
          const rel = relatief(w, oud[i][2]);
          if (rel !== null) voeg({ ...f0, soort: "percentage", metriek, relatie: "mom", waarde: rel, basis: maandPlus(periode, -1) });
        });
      }
    }
  }

  for (const f of invoer.opgeslagen ?? []) voeg(f);

  // Index per soort.
  const index = {} as Feitenregister["index"];
  for (const soort of ["bedrag", "percentage", "aantal", "ratio"] as GetalSoort[]) {
    const lijst = feiten.filter((f) => f.soort === soort).sort((a, b) => Math.abs(a.waarde) - Math.abs(b.waarde));
    index[soort] = { abs: Float64Array.from(lijst.map((f) => Math.abs(f.waarde))), feiten: lijst };
  }

  // Een plaatsing of RSA-asset is vrije tekst (een videotitel, een kop) en kan letterlijk gelijk zijn aan een
  // advertentiegroep, product of zoekterm. Die laatste wint dan: rangordeFout en herstelGetal (cijferpoort.ts) lezen het
  // niveau van de naam, en "asset" maakte hun werk voor een advertentiegroepzin stuk (review 16 december 2026).
  const entiteiten = new Map<string, Niveau>();
  const zetEntiteit = (naam: string, niveau: Niveau) => {
    const nu = entiteiten.get(naam);
    if (nu && VRIJE_TEKST_NIVEAUS.has(niveau) && !VRIJE_TEKST_NIVEAUS.has(nu)) return;
    entiteiten.set(naam, niveau);
  };
  for (const m of meta.values()) if (m.niveau !== "account") zetEntiteit(m.naam, m.niveau);
  for (const c of isPerCampagne.keys()) entiteiten.set(c, "campagne");
  for (const f of invoer.opgeslagen ?? []) if (f.niveau !== "account") zetEntiteit(f.naam, f.niveau);

  const vrijePeriodes = new Set<string>();
  for (const r of rijen) if (!isMaand(r.periode)) vrijePeriodes.add(r.periode);

  return { focusMaand: focus, feiten, index, entiteiten, vrijePeriodes, uitgesloten };
}

// ── Getallen uit de tekst ────────────────────────────────────────────────────

export interface AnalyseGetal {
  soort: GetalSoort;
  waarde: number;
  stap: number;
  tekst: string;
  start: number;
  eind: number;
  /** Regelnummer, vanaf 1, en de positie in die regel. */
  regel: number;
  kolom: number;
  /** De metrieken die de woorden rond het getal toelaten; null als er geen metriek bij staat. */
  metrieken: Metriek[] | null;
  relaties: Relatie[];
  /** Expliciet genoemde periodes; null als de tekst er geen noemt. */
  periodes: string[] | null;
  /** +1 stijging, -1 daling, 0 onbekend. */
  richting: number;
  /** Entiteiten die op dezelfde regel genoemd worden ("account" voor het account). */
  entiteiten: string[];
  /**
   * Een voorgestelde ingreep ("mobiel bod -50%", "verhoog het budget naar € 150"), geen bewering
   * over de data: niet getoetst en apart geteld.
   */
  voorstel: boolean;
}

const NUM = String.raw`\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?`;
// Wat leesCijfers (brondata-toets) niet leest: een ratio als "3,11x" en een bedrag in dollars.
const EXTRA: Array<{ soort: GetalSoort; re: RegExp }> = [
  { soort: "ratio", re: new RegExp(String.raw`(?<![\d.,])(${NUM})\s?[x×](?![a-zA-Z])`, "g") },
  { soort: "bedrag", re: new RegExp(String.raw`(?:\$|\bUSD\s?)\s?(-?(?:${NUM}))`, "g") },
  { soort: "bedrag", re: new RegExp(String.raw`(?<![\d.,])(${NUM})\s?(?:USD|dollar)\b`, "g") },
];

type MetriekPatroon = [RegExp, Metriek[]];
// Volgorde: specifiek voor algemeen. Bij gelijke afstand wint het patroon dat eerder staat.
const METRIEK_PATRONEN: MetriekPatroon[] = [
  [/lost\s*is\s*\(?\s*budget\)?|budget\s*lost\s*is|budgetverlies|is\s*verlies\s*\(?budget/gi, ["is_budget"]],
  [/lost\s*is\s*\(?\s*rank\)?|rank\s*lost\s*is|rangverlies/gi, ["is_rang"]],
  [/impression share|vertoningsaandeel/gi, ["is"]],
  // Hoofdletters: "is" is ook een werkwoord.
  [/\bIS\b/g, ["is"]],
  [/benutting|utili[sz]ation/gi, ["benutting"]],
  [/\bCPA\b|kosten per conversie|cost per conv\w*/gi, ["cpa"]],
  [/\bROAS\b/gi, ["roas"]],
  [/\bAOV\b|orderwaarde|waarde per conversie/gi, ["aov"]],
  [/\bCVR\b|conversieratio|conversion rate|conversiepercentage/gi, ["cvr"]],
  [/\bCTR\b/gi, ["ctr"]],
  [/\bCPC\b|klikprijs\w*/gi, ["cpc"]],
  [/\bCPM\b/gi, ["cpm"]],
  [/omzet|conversiewaarde|revenue|\bwaarde\b/gi, ["waarde"]],
  [/\bconversies\b|\bconversions\b|\bconv\b/gi, ["conversies"]],
  [/\bklikken\b|\bkliks\b|\bclicks\b/gi, ["klikken"]],
  [/vertoningen|impressies|impressions/gi, ["vertoningen"]],
  [/\bspend\w*|\bkosten\b|\bcost\b|uitgave\w*|verbrand\w*|absorbe\w*|kostte|\bbudget\b|mediakosten/gi, ["kosten"]],
];

function metriekIn(venster: string, voorkeur: "laatste" | "eerste"): { metrieken: Metriek[]; pos: number } | null {
  let beste: { metrieken: Metriek[]; pos: number; prio: number } | null = null;
  METRIEK_PATRONEN.forEach(([re, metrieken], prio) => {
    for (const m of venster.matchAll(re)) {
      const pos = voorkeur === "laatste" ? (m.index ?? 0) + m[0].length : (m.index ?? 0);
      const beter = !beste
        || (voorkeur === "laatste" ? pos > beste.pos : pos < beste.pos)
        || (pos === beste.pos && prio < beste.prio);
      if (beter) beste = { metrieken, pos, prio };
    }
  });
  return beste;
}

const RELATIE_PATRONEN: Array<[RegExp, Relatie[]]> = [
  [/\bMoM\b|maand op maand|(?:t\.o\.v\.|ten opzichte van|tov|vs\.?)\s+(?:de\s+)?(?:voorgaande|vorige)\s+maand|maand daarvoor/i, ["mom"]],
  [/\bYoY\b|jaar op jaar|(?:t\.o\.v\.|ten opzichte van|tov|vs\.?)\s+vorig jaar/i, ["yoy"]],
  // Niet "gemiddeld met 43,1% gestegen": dat is een gemiddelde verandering, geen afstand.
  // "t.o.v. de mediaan van 12 maanden" is ook een afstand tot een middenwaarde (het feitenblad).
  [/(?:onder|boven)gemiddeld|gemiddelde\b|\bdan (?:het )?gemiddeld|\bmediaan\b/i, ["vs_gemiddelde"]],
  [/\b(?:dan|versus|tegenover)\s+(?!het\s+(?:\w+\s+)?\w*gemiddeld|gemiddeld|target|doel)/i, ["verschil"]],
  // "vs" alleen in kleine letters: "VS" is de Verenigde Staten ("in de VS laat ... zien" was een verschil).
  [/\bvs\.?\s+(?!het\s+(?:\w+\s+)?\w*gemiddeld|gemiddeld|target|doel)/, ["verschil"]],
  [/van het\s+\w*budget|van de (?:spend|kosten|uitgaven)|\baandeel\b|van het account/i, ["aandeel"]],
  [/\w*target\w*|\bdoel\b|doelstelling/i, ["doel"]],
];
const OMHOOG = /stijg\w*|steeg|steg\w*|hoger|\bmeer\b|toename|groei\w*|omhoog|duurder|opgelopen|verhoog\w*/gi;
const OMLAAG = /daal\w*|daald\w*|lager|minder|afname|kelder\w*|implodeer\w*|zakt\w*|zakte|instort\w*|omlaag|goedkoper|krimp\w*|gedaald/gi;

// Een getal dat een voorgestelde ingreep is, geen meting.
const VOORSTEL = /(?:\bbod\w*|\bbid\w*|bodaanpassing|bid adjust\w*|verhoog\w*|verlaag\w*|verschuif\w*|zet\s+\w+\s+op|naar\s+een\s+doel\s+van|t(?:arget)?\s?(?:cpa|roas)\s+(?:van|op))\s*(?:[-+]?\d+(?:[.,]\d+)?%?\s*\/\s*)?[-+]?\s*(?:€|\$)?\s*$/i;

const MAANDNAMEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
const MAANDNAMEN_EN = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function periodesIn(venster: string, focus: string): string[] | null {
  const uit = new Set<string>();
  const laag = venster.toLowerCase();
  MAANDNAMEN.forEach((naam, i) => {
    for (const treffer of laag.matchAll(new RegExp(`\\b(?:${naam}|${MAANDNAMEN_EN[i]})\\b(?:\\s+(\\d{4})\\b)?`, "g"))) {
      // Met een jaartal erbij ("november 2025") is het die maand; het feitenblad schrijft een maand
      // buiten de focusmaand zo. Zonder jaartal: de laatste maand met die naam op of voor de focusmaand.
      if (treffer[1]) { uit.add(`${treffer[1]}-${String(i + 1).padStart(2, "0")}`); continue; }
      let m = focus;
      for (let n = 0; n < 12; n++, m = maandPlus(m, -1)) if (Number(m.slice(5)) === i + 1) break;
      uit.add(m);
    }
  });
  for (const m of venster.matchAll(/\b(\d{4})-(\d{2})-\d{2}\b/g)) uit.add(`${m[1]}-${m[2]}`);
  if (/\b(?:afgelopen|laatste|deze|vorige kalender)\s+maand\b/i.test(venster) && !/maand daarvoor/i.test(venster)) uit.add(focus);
  const over = /over\s+(?:de\s+)?(?:laatste\s+|afgelopen\s+)?(twee|2|drie|3)\s+(?:opeenvolgende\s+)?maanden/i.exec(venster);
  if (over) {
    const n = /twee|2/.test(over[1]) ? 2 : 3;
    uit.add(`${maandPlus(focus, -(n - 1))}..${focus}`);
  }
  return uit.size ? [...uit] : null;
}

const ACCOUNT_RE = new RegExp(`\\baccount\\w*|\\b${GOOGLE_KLANT_ID_BRON}|Account:\\s*Account`, "i");
// Hoe een segment in Nederlandse tekst heet, naast zijn naam in de data.
const ALIASSEN: Array<[RegExp, string]> = [
  [/\bmobiel\w*|\bmobile\b/i, "MOBILE"],
  [/\bdesktop\b/i, "DESKTOP"],
  [/\btablet\w*/i, "TABLET"],
  [/\bcontent\b|\bdisplay\b/i, "CONTENT"],
  // Het zoeknetwerk en de zoekpartners: zonder alias las de cijferpoort van de maandanalyse "Het
  // Search-netwerk kostte ..." als een getal zonder entiteit (en dus als een accountgetal).
  [/\bsearch[- ]?netwerk\w*|\bzoeknetwerk\w*|\bsearch network\b/i, "SEARCH"],
  [/\bzoekpartner\w*|\bsearch partners?\b/i, "SEARCH_PARTNERS"],
  // "US" vlak vóór een dollarteken is de valuta ("US$ 28.758,10"), niet het land (review 11 december: zo werd elk
  // bedrag in een Amerikaans account een landcijfer, en een accounttotaal bij een campagne een "landfeit").
  [/\bUS\b(?!\s?\$)|\bVS\b|Verenigde Staten|\bUnited States\b/, "US"],
  [/\bzondag/i, "SUNDAY"], [/\bmaandag/i, "MONDAY"], [/\bdinsdag/i, "TUESDAY"], [/\bwoensdag/i, "WEDNESDAY"],
  [/\bdonderdag/i, "THURSDAY"], [/\bvrijdag/i, "FRIDAY"], [/\bzaterdag/i, "SATURDAY"],
];

/** Herkent de entiteiten op een regel: langste treffer wint, een naam binnen een langere telt niet. */
export function entiteitenOpRegel(regel: string, register: Pick<Feitenregister, "entiteiten" | "aliassen">): string[] {
  const treffers: Array<{ naam: string; start: number; eind: number }> = [];
  const laag = regel.toLowerCase();
  const zoekIn = (zoek: string, naam: string) => {
    let i = laag.indexOf(zoek);
    while (i >= 0) {
      const voor = i === 0 ? " " : laag[i - 1];
      const na = laag[i + zoek.length] ?? " ";
      if (!/[a-z0-9]/.test(voor) && !/[a-z0-9]/.test(na)) treffers.push({ naam, start: i, eind: i + zoek.length });
      i = laag.indexOf(zoek, i + 1);
    }
  };
  // Een alias telt als zijn entiteit (een kortere schrijfwijze); een langere naam waar hij in staat, wint gewoon.
  for (const [alias, naam] of register.aliassen ?? []) if (register.entiteiten.has(naam)) zoekIn(alias, naam);
  for (const [naam, niveau] of register.entiteiten) {
    // Korte namen ("sofa", "US") alleen via een alias of als heel woord met een spatie erin:
    // anders is elke regel over banken een regel over de zoekterm "sofa".
    if (naam.length < 4 && niveau !== "land") continue;
    if (niveau === "zoekterm" && !naam.includes(" ")) continue;
    if (niveau === "land" || niveau === "apparaat" || niveau === "netwerk" || niveau === "dag") continue;
    zoekIn(naam.toLowerCase(), naam);
  }
  const binnen = (a: { start: number; eind: number }) =>
    treffers.some((b) => b !== a && b.start <= a.start && b.eind >= a.eind && b.eind - b.start > a.eind - a.start);
  const uit = new Set(treffers.filter((t) => !binnen(t)).map((t) => t.naam));
  for (const [re, naam] of ALIASSEN) if (register.entiteiten.has(naam) && re.test(regel)) uit.add(naam);
  if (ACCOUNT_RE.test(regel)) uit.add("account");
  return [...uit];
}

function knipVenster(s: string, kant: "voor" | "na"): string {
  // Een venster stopt bij een zinseinde, een puntkomma, "), " of een " - " tussen twee beweringen.
  // Een " - " tussen twee getallen is een bereik ("CVR 1,54% - 4,94%") en knipt niet.
  const grens = /(?:\.\s|;|\),|\s[-–]\s(?![\d€$+−-])|\n)/g;
  if (kant === "na") {
    const m = grens.exec(s);
    return m ? s.slice(0, m.index) : s;
  }
  let laatste = -1;
  for (const m of s.matchAll(grens)) {
    const eind = (m.index ?? 0) + m[0].length;
    if (eind === s.length && /[-–]\s$/.test(m[0])) continue;
    laatste = eind;
  }
  return laatste >= 0 ? s.slice(laatste) : s;
}

/** Elk getal uit een analysetekst met zijn label, voor zover de woorden eromheen dat zeggen. */
export function haalGetallen(tekst: string, register: Pick<Feitenregister, "entiteiten" | "focusMaand" | "aliassen">): AnalyseGetal[] {
  const ruw: Array<{ soort: GetalSoort; waarde: number; stap: number; tekst: string; start: number; eind: number }> = [];
  const bezet: Array<[number, number]> = [];
  for (const c of leesCijfers(tekst)) {
    const soort: GetalSoort = c.soort === "aantal" && /^\s*ROAS\b/i.test(c.tekst) ? "ratio" : c.soort;
    ruw.push({ soort, waarde: c.getal.waarde, stap: c.getal.stap, tekst: c.tekst, start: c.start, eind: c.eind });
    bezet.push([c.start, c.eind]);
  }
  for (const { soort, re } of EXTRA) {
    for (const m of tekst.matchAll(re)) {
      const start = m.index ?? 0;
      const eind = start + m[0].length;
      if (bezet.some(([a, b]) => start < b && eind > a)) continue;
      // Een Engelse duizendtalkomma ("1,234.56") leest leesGetal goed; "3,11" is een decimaal.
      const getal = leesGetal(m[1]);
      if (!getal) continue;
      ruw.push({ soort, waarde: getal.waarde, stap: getal.stap, tekst: m[0], start, eind });
      bezet.push([start, eind]);
    }
  }
  ruw.sort((a, b) => a.start - b.start);
  // "ROAS binnen 7 dagen" is een termijn, geen ROAS.
  const termijn = /^\s*(?:dagen|dag|weken|week|maanden|maand|uur)\b/i;
  const getallen = ruw.filter((c) => !((c.soort === "aantal" || c.soort === "ratio") && termijn.test(tekst.slice(c.eind, c.eind + 12))));

  const regelStarts: number[] = [0];
  for (let i = 0; i < tekst.length; i++) if (tekst[i] === "\n") regelStarts.push(i + 1);
  const regelVan = (pos: number) => {
    let lo = 0, hi = regelStarts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (regelStarts[mid] <= pos) lo = mid; else hi = mid - 1; }
    return lo;
  };
  const entiteitCache = new Map<number, string[]>();

  return getallen.map((c) => {
    const r = regelVan(c.start);
    const regelStart = regelStarts[r];
    const regelEind = r + 1 < regelStarts.length ? regelStarts[r + 1] - 1 : tekst.length;
    const regel = tekst.slice(regelStart, regelEind);
    if (!entiteitCache.has(r)) entiteitCache.set(r, entiteitenOpRegel(regel, register));
    const voor = knipVenster(tekst.slice(Math.max(regelStart, c.start - 70), c.start), "voor");
    const na = knipVenster(tekst.slice(c.eind, Math.min(regelEind, c.eind + 70)), "na");

    // Metriek: een woord direct na het getal ("€ 608 spend", "0 conversies"), anders het dichtstbij
    // ervoor, anders kort erna ("31,4% minder op CPA").
    let metrieken: Metriek[] | null = null;
    const direct = /^\s?[a-zA-Z]/.test(na) ? metriekIn(na.slice(0, 20), "eerste") : null;
    // "37,04 conversies", "CPA € 39,29", "ROAS 0,13": de metriek staat in de vondst zelf.
    const zelf = metriekIn(c.tekst.replace(/[\d.,]+/g, " "), "eerste");
    // "31,4% minder op CPA": de metriek komt na het getal.
    const opNa = /^\s*(?:meer|minder|hoger|lager|beter|slechter)\s+op\s+/i.exec(na);
    if (zelf) metrieken = zelf.metrieken;
    else if (direct && direct.pos <= 2) metrieken = direct.metrieken;
    else if (opNa) metrieken = metriekIn(na.slice(opNa[0].length, opNa[0].length + 25), "eerste")?.metrieken ?? null;
    else {
      const ervoor = metriekIn(voor, "laatste");
      const erna = metriekIn(na.slice(0, 25), "eerste");
      metrieken = ervoor?.metrieken ?? erna?.metrieken ?? null;
    }
    // "verliest 70,8% vertoningsaandeel": verlies van vertoningsaandeel, door budget of rang.
    if (metrieken?.length === 1 && (metrieken[0] === "is" || metrieken[0] === "vertoningen") && /verlie\w*\s*$/i.test(voor)) {
      metrieken = ["is_budget", "is_rang"];
    }
    // Een percentage bij kosten of conversies zonder verandering is een aandeel; een ratio is een ROAS.
    if (c.soort === "ratio") metrieken = ["roas"];

    const omgeving = `${voor} ${c.tekst} ${na}`;
    // Voor de relatie telt links alleen het eigen zinsdeel: in "73,1% lager dan het account gemiddelde
    // en daalde met 94,4% ten opzichte van de maand daarvoor" hoort "gemiddelde" bij de 73,1%.
    // Rechts niet knippen: "31,4% minder op CPA en 94,4% minder op Omzet dan het accountgemiddelde"
    // zegt het voor beide.
    const voorRel = voor.split(/,\s|\sen\s/).pop() ?? "";
    const relOmgeving = `${voorRel} ${c.tekst} ${na}`;
    // Het relatiewoord dat het dichtst bij het getal staat, wint: in "presteert ondergemiddeld
    // afgelopen maand, waarbij CPA 86,0% stijgt ten opzichte van voorgaande maand" zegt de tekst
    // maand op maand, en juist dat is hier fout (het is de afstand tot het gemiddelde).
    const numStart = voorRel.length + 1;
    const numEind = numStart + c.tekst.length;
    let relaties: Relatie[] = [];
    let dichtst = Infinity;
    for (const [re, rel] of RELATIE_PATRONEN) {
      for (const m of relOmgeving.matchAll(new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`))) {
        const a = m.index ?? 0;
        const b = a + m[0].length;
        const afstand = b <= numStart ? numStart - b : a >= numEind ? a - numEind : 0;
        if (afstand < dichtst) { dichtst = afstand; relaties = [...rel]; }
        else if (afstand === dichtst) relaties.push(...rel);
      }
    }
    // "65,5% van het budget": een aandeel van de kosten, wat er ook eerder in de zin stond.
    if (c.soort === "percentage" && /^\s*van (?:het|de)\s+\w*(?:budget|spend|kosten|uitgaven)/i.test(na)) {
      metrieken = ["kosten"];
      relaties = ["aandeel"];
    }
    // Richting: het teken, anders het dichtstbijzijnde woord.
    let richting = 0;
    if (c.soort === "percentage") {
      if (/^\s*[+]/.test(c.tekst)) richting = 1;
      else if (/^\s*[-−]/.test(c.tekst)) richting = -1;
    }
    if (richting === 0) {
      const kort = `${voor.slice(-25)}\u0000${na.slice(0, 30)}`;
      const midden = kort.indexOf("\u0000");
      let beste = Infinity;
      for (const [re, r2] of [[OMHOOG, 1], [OMLAAG, -1]] as Array<[RegExp, number]>) {
        for (const m of kort.matchAll(re)) {
          const afstand = Math.abs((m.index ?? 0) - midden);
          if (afstand < beste) { beste = afstand; richting = r2; }
        }
      }
    }
    if (c.soort === "percentage") {
      if (relaties.length === 0) relaties = richting !== 0 ? ["mom", "yoy"] : ["waarde", "aandeel"];
      // Een percentage dat een metriek zelf is (CTR, CVR, IS) mag ook als waarde, ook als er "dan" staat.
      if (metrieken && metrieken.every((m) => PROCENT_METRIEKEN.has(m))) relaties.push("waarde");
    } else {
      relaties = ["waarde"];
    }

    return {
      ...c,
      regel: r + 1,
      kolom: c.start - regelStart,
      metrieken,
      relaties: [...new Set(relaties)],
      // "van 3,11x naar 0,13x": het eerste getal is per definitie een eerdere periode dan de genoemde.
      periodes: /\bvan\s*$/i.test(voor) && /^\s*naar\b/i.test(na) ? null : periodesIn(omgeving, register.focusMaand),
      richting,
      entiteiten: entiteitCache.get(r)!,
      voorstel: VOORSTEL.test(voor.slice(-25)) || /^\s*(?:\/\s*[-+]?\d|bod\b|bodaanpassing)/i.test(na),
    };
  });
}

// ── Toetsen ──────────────────────────────────────────────────────────────────

export type Oordeel = "gevonden" | "verkeerd_gelabeld" | "niet_herleidbaar";

export interface GetoetstGetal {
  getal: AnalyseGetal;
  oordeel: Oordeel;
  /** Gevonden zonder metriek en zonder entiteit in de tekst: een treffer op waarde alleen. */
  zwak: boolean;
  /**
   * Het feit dat het best past (bij gevonden het passende, anders het dichtstbij). Bij een getal dat
   * niet gevonden is, is dat alleen een verklaring als `kern` waar is; anders is het vaak toeval.
   */
  feit?: Feit;
  /** Niet gevonden, maar wel bij dezelfde entiteit en metriek met hooguit een ander labelonderdeel. */
  kern?: boolean;
  /** Bij verkeerd gelabeld: welke onderdelen van het label niet kloppen. */
  afwijking?: Array<"entiteit" | "metriek" | "relatie" | "periode" | "richting">;
}

function significanteCijfers(g: AnalyseGetal): number {
  // Zoals geschreven, zonder voorloopnullen en zonder de nullen van een rond getal: "€ 31.000" en
  // "450%" hebben er twee, "339,72" vijf, "0,56%" twee.
  const v = Math.abs(g.waarde);
  if (v === 0) return 1;
  const decimalen = g.stap < 1 ? Math.round(-Math.log10(g.stap)) : 0;
  const cijfers = v.toFixed(decimalen).replace(".", "").replace(/^0+/, "");
  return Math.max(1, (decimalen === 0 ? cijfers.replace(/0+$/, "") : cijfers).length);
}

/** Een rond getal ("450%", "€ 31.000") is afgerond, niet afgekapt. */
function isRond(g: AnalyseGetal): boolean {
  return g.stap >= 1 && /0\s*(?:%|x|×)?\s*$/.test(g.tekst.replace(/[^\d%x×]/g, ""));
}

function kandidaten(g: AnalyseGetal, register: Feitenregister): Feit[] {
  const idx = register.index[g.soort];
  const v = Math.abs(g.waarde);
  // Binnen de afronding OF afgekapt: "€ 1.255" voor 1.255,93 en "305,5%" voor 305,59%.
  const lo = v - g.stap / 2 - g.stap * 1e-6;
  const hi = v + (isRond(g) ? g.stap / 2 : g.stap) - g.stap * 1e-6;
  let a = 0, b = idx.abs.length;
  while (a < b) { const m = (a + b) >> 1; if (idx.abs[m] < lo) a = m + 1; else b = m; }
  const uit: Feit[] = [];
  for (let i = a; i < idx.abs.length && idx.abs[i] <= hi; i++) uit.push(idx.feiten[i]);
  return uit;
}

function periodeOk(f: Feit, g: AnalyseGetal, register: Feitenregister): boolean {
  if (g.periodes) return g.periodes.includes(f.periode);
  const focus = register.focusMaand;
  // Een 0 zonder genoemde periode: alleen de focusmaand. Een nul is in een van de maanden ervoor
  // bijna altijd wel ergens te vinden.
  if (g.waarde === 0) return f.periode === focus;
  if (isMaand(f.periode)) return f.periode <= focus && f.periode >= maandPlus(focus, -3);
  if (f.periode.endsWith(`..${focus}`)) return true;
  return register.vrijePeriodes.has(f.periode);
}

function entiteitOk(f: Feit, g: AnalyseGetal, register: Pick<Feitenregister, "entiteiten">): boolean {
  const nul = g.waarde === 0;
  // Geen entiteit in de tekst: alles mag, behalve bij een 0; die moet van het account zelf zijn.
  if (g.entiteiten.length === 0) return !nul || f.niveau === "account";
  if (f.niveau === "account") return g.entiteiten.includes("account");
  // Het feit moet van een genoemde entiteit zijn. Een segment (apparaat, netwerk, doelgroep, dag) van
  // een genoemde campagne telt NIET als het segment zelf niet genoemd is: "campagne X had 0
  // conversies" was anders gevonden via het tabletsegment van X.
  if (!g.entiteiten.includes(f.naam)) return false;
  if (!f.campagne) return true;
  // Een onderdeel van een campagne (segment, advertentiegroep, zoekterm): noemt de tekst een
  // campagne, dan moet het die zijn. Bij een 0 moet de campagne genoemd zijn.
  const campagnes = g.entiteiten.filter((e) => e !== f.naam && register.entiteiten.get(e) === "campagne");
  if (campagnes.length > 0) return campagnes.includes(f.campagne);
  return !nul;
}

function toets1(g: AnalyseGetal, register: Feitenregister): GetoetstGetal {
  const c = kandidaten(g, register);
  if (c.length === 0) return { getal: g, oordeel: "niet_herleidbaar", zwak: false };
  const beoordeel = (f: Feit) => ({
    entiteit: entiteitOk(f, g, register),
    metriek: !g.metrieken || g.metrieken.includes(f.metriek),
    relatie: g.relaties.includes(f.relatie),
    periode: periodeOk(f, g, register),
    richting: g.richting === 0 || f.relatie === "waarde" || f.relatie === "aandeel" || f.waarde === 0
      || Math.sign(f.waarde) === g.richting,
  });
  const zwak = !g.metrieken && g.entiteiten.length === 0;
  let beste: { f: Feit; s: ReturnType<typeof beoordeel>; score: number } | null = null;
  for (const f of c) {
    const s = beoordeel(f);
    if (s.entiteit && s.metriek && s.relatie && s.periode && s.richting) return { getal: g, oordeel: "gevonden", zwak, feit: f };
    // Bij gelijke stand: liever de genoemde entiteit zelf dan een segment ervan, en liever de focusmaand.
    const score = (s.entiteit ? 8 : 0) + (s.metriek ? 4 : 0) + (s.relatie ? 2 : 0) + (s.periode ? 1 : 0) + (s.richting ? 1 : 0)
      + (g.entiteiten.includes(f.naam) || (f.niveau === "account" && g.entiteiten.includes("account")) ? 0.5 : 0)
      + (f.periode === register.focusMaand ? 0.25 : 0);
    if (!beste || score > beste.score) beste = { f, s, score };
  }
  const { f, s } = beste!;
  const afwijking = (Object.keys(s) as Array<keyof typeof s>).filter((k) => !s[k]);
  const specifiek = significanteCijfers(g) >= 3;
  const benoemd = g.entiteiten.length > 0;
  // Zelfde entiteit en metriek, ander soort getal, andere periode of richting: dat is het kerngeval.
  // Hooguit een van relatie, periode en richting fout: drie fouten tegelijk is eerder toeval.
  const kern = s.entiteit && s.metriek && (benoemd || !!g.metrieken)
    && [s.relatie, s.periode, s.richting].filter((x) => !x).length <= 1;
  // Alles klopt behalve de entiteit, of behalve de metriek: alleen bij een specifiek getal, want een
  // "26%" staat bij tienduizenden feiten altijd wel bij een andere campagne.
  const andereEntiteit = specifiek && benoemd && !!g.metrieken && !s.entiteit && s.metriek && s.relatie && s.periode && s.richting;
  const andereMetriek = specifiek && benoemd && !!g.metrieken && s.entiteit && !s.metriek && s.relatie && s.periode;
  if (kern || andereEntiteit || andereMetriek) return { getal: g, oordeel: "verkeerd_gelabeld", zwak: false, feit: f, afwijking, kern };
  return { getal: g, oordeel: "niet_herleidbaar", zwak: false, feit: f, afwijking, kern: false };
}

/**
 * Eén getal opnieuw toetsen, tegen een (deel)register. Voor de cijferpoort van de maandanalyse, die
 * een getal zonder genoemde entiteit alleen tegen de accountfeiten wil leggen; de uitslag van
 * controleerCijfers (de jury) verandert er niet door.
 */
export function toetsGetal(g: AnalyseGetal, register: Feitenregister): GetoetstGetal {
  return toets1(g, register);
}

export interface CijfercontroleUitslag {
  getallen: GetoetstGetal[];
  /** Voorgestelde ingrepen: geen bewering over de data, dus niet getoetst. */
  voorstellen: AnalyseGetal[];
  /**
   * niet_gevonden = verkeerd_gelabeld + niet_herleidbaar: elk ervan is een kandidaat voor het
   * plafond getalfout. Het onderscheid tussen de twee zegt weinig (zie de kop).
   */
  telling: Record<Oordeel, number> & { zwak: number; totaal: number; voorstellen: number; niet_gevonden: number };
}

/** Toetst elk getal in een analysetekst tegen het feitenregister. */
export function controleerCijfers(tekst: string, register: Feitenregister): CijfercontroleUitslag {
  const alle = haalGetallen(tekst, register);
  const voorstellen = alle.filter((g) => g.voorstel);
  const getallen = alle.filter((g) => !g.voorstel).map((g) => toets1(g, register));
  const telling = { gevonden: 0, verkeerd_gelabeld: 0, niet_herleidbaar: 0, zwak: 0, totaal: getallen.length, voorstellen: voorstellen.length, niet_gevonden: 0 };
  for (const g of getallen) {
    telling[g.oordeel] += 1;
    if (g.zwak) telling.zwak += 1;
  }
  telling.niet_gevonden = telling.verkeerd_gelabeld + telling.niet_herleidbaar;
  return { getallen, voorstellen, telling };
}

/** Leesbaar label van een feit: "CPA van campagne X, 2026-11, t.o.v. account". */
export function feitLabel(f: Feit): string {
  const wie = f.niveau === "account" ? "account" : `${f.niveau} "${f.naam}"${f.campagne ? ` in "${f.campagne}"` : ""}`;
  const wat: Record<Relatie, string> = {
    waarde: "", mom: " verandering t.o.v. vorige maand", yoy: " verandering t.o.v. vorig jaar",
    vs_gemiddelde: ` afstand tot ${f.basis ?? "gemiddelde"}`, verschil: ` verschil met ${f.basis ?? "ander segment"}`,
    aandeel: ` aandeel van ${f.basis ?? "totaal"}`,
    doel: ` afstand tot doel ${f.basis ?? ""}`,
  };
  const w = Math.round(f.waarde * 100) / 100;
  return `${f.metriek}${wat[f.relatie]} van ${wie}, ${f.periode}: ${w.toLocaleString("nl-NL")}${f.soort === "percentage" ? "%" : ""}`;
}

export interface MaandrunDeel {
  /** "volledige uitvoer" of "stap 7 Demand & Search Intelligence". */
  naam: string;
  tekst: string;
}

/**
 * Leest een opgeslagen maandrun (monthly.json): de volledige uitvoer EN elke stap apart, met de klant
 * en de focusmaand (de maand van period.end). `delen` is wat getoetst moet worden. De stappen staan
 * er los in, want ze zijn niet allemaal terug te vinden in de volledige uitvoer: op de run van 8
 * december gaf de volledige uitvoer 195 getallen en de stappen 402, met fouten die de jury noemt en
 * die alleen in een stap staan ("target €831 (+364,6%)" in stap 1, "ROAS 11,70x" in stap 12).
 * `tekst` is alles achter elkaar, voor wie een enkele tekst wil.
 */
export function leesMaandrun(json: unknown): { tekst: string; delen: MaandrunDeel[]; klant: string | null; focusMaand: string | null } {
  const o = (json ?? {}) as {
    fullOutput?: unknown; steps?: Array<{ output?: unknown; step?: unknown; name?: unknown }>; clientId?: unknown; period?: { end?: unknown };
  };
  const delen: MaandrunDeel[] = [];
  if (typeof o.fullOutput === "string" && o.fullOutput.trim()) delen.push({ naam: "volledige uitvoer", tekst: o.fullOutput });
  (o.steps ?? []).forEach((s, i) => {
    if (typeof s.output !== "string" || !s.output.trim()) return;
    const nr = typeof s.step === "number" || typeof s.step === "string" ? String(s.step) : String(i + 1);
    delen.push({ naam: `stap ${nr}${typeof s.name === "string" && s.name.trim() ? ` ${s.name.trim()}` : ""}`, tekst: s.output });
  });
  const eind = typeof o.period?.end === "string" ? o.period.end : null;
  return {
    tekst: delen.map((d) => d.tekst).join("\n\n"),
    delen,
    klant: typeof o.clientId === "string" ? o.clientId : null,
    focusMaand: eind && /^\d{4}-\d{2}/.test(eind) ? eind.slice(0, 7) : null,
  };
}

// ── "Acuut" zonder uitschieter ───────────────────────────────────────────────

const ALARM_RE = /\bacu+te?\b|breuklijn\w*|trendbreuk\w*|\bbreuk\b|ineenstort\w*|\binstort\w*|implodeer\w*|implosie|collaps\w*/gi;

export interface AcuutKandidaat {
  /** De alarmwoorden zoals ze in de tekst staan, met regelnummer. */
  woorden: Array<{ woord: string; regel: number }>;
  /** Waarom het een kandidaat is: per metriek de focusmaand tegen het bereik van de 12 maanden ervoor. */
  bewijs: string;
}

/**
 * Een kandidaat voor het plafond hoofddiagnose_fout, deterministisch: de tekst gebruikt een
 * alarmwoord ("acuut", "breuklijn", "instorting") terwijl de focusmaand op ELKE accountmetriek
 * (kosten, conversies, waarde, CPA, ROAS) binnen het bereik van de twaalf maanden ervoor ligt. Dan is
 * er niets wat het jaar niet al eerder liet zien. Zo kreeg de run van 8 december zijn "acute
 * breuklijn" (ROAS 0,13 in november), terwijl de ROAS in die twaalf maanden van 0,03 tot 3,11 liep.
 *
 * Grof en bewust aan de voorzichtige kant: een echte breuk op een enkele metriek valt buiten het
 * bereik en geeft dan GEEN kandidaat. Null zonder alarmwoord, zonder focusmaand of met minder dan
 * zes eerdere maanden. De beoordelaar bevestigt; de controle leest geen zinsbouw.
 */
export function acuutZonderUitschieter(tekst: string, rijen: SegmentRij[], focusMaand: string): AcuutKandidaat | null {
  const woorden: AcuutKandidaat["woorden"] = [];
  const regels = tekst.split("\n");
  regels.forEach((r, i) => { for (const m of r.matchAll(ALARM_RE)) woorden.push({ woord: m[0], regel: i + 1 }); });
  if (woorden.length === 0) return null;
  const perMaand = new Map<string, Totalen>();
  for (const r of rijen) {
    if (r.niveau !== "account" || !isMaand(r.periode)) continue;
    const eerder = perMaand.get(r.periode);
    perMaand.set(r.periode, eerder ? telOp([eerder, r]) : telOp([r]));
  }
  const nu = perMaand.get(focusMaand);
  if (!nu) return null;
  const eerder: Totalen[] = [];
  for (let n = 1; n <= 12; n++) { const t = perMaand.get(maandPlus(focusMaand, -n)); if (t) eerder.push(t); }
  if (eerder.length < 6) return null;
  const METRIEKEN: Metriek[] = ["kosten", "conversies", "waarde", "cpa", "roas"];
  const waarde = (t: Totalen, m: Metriek) => metriekenVan(t).find(([x]) => x === m)?.[2] ?? null;
  const delen: string[] = [];
  for (const m of METRIEKEN) {
    const w = waarde(nu, m);
    const reeks = eerder.map((t) => waarde(t, m)).filter((x): x is number => x !== null);
    if (w === null || reeks.length === 0) continue;
    const lo = Math.min(...reeks);
    const hi = Math.max(...reeks);
    if (w < lo || w > hi) return null;
    const f = (x: number) => (Math.round(x * 100) / 100).toLocaleString("nl-NL");
    delen.push(`${m} ${f(w)} binnen ${f(lo)} tot ${f(hi)}`);
  }
  if (delen.length === 0) return null;
  return {
    woorden,
    bewijs: `${focusMaand} ligt op elke accountmetriek binnen het bereik van de ${eerder.length} maanden ervoor (ads_account_monthly): ${delen.join("; ")}`,
  };
}
