// DE CATCH-OPZET NAAST DE SHOPPING-DALING (jury maandrun 11 december 2026, fout e en verbeterpunt 5).
//
// In oktober 2026 startten drie "Catch non-brand"-campagnes; in dezelfde maand zakten de vertoningen van de Shopping-
// campagnes van dezelfde merken (662k naar 395k, 221k naar 68k, 202k naar 45k). De analyse zag beide (S-02: "het aantal
// veilingen kromp, vertoningsaandeel en budget verklaren dat niet"; A-14: "de Catch-campagnes doen niet mee"), maar
// legde het verband niet: non-brand-verkeer dat via uitsluitingen of prioriteit naar een campagne gaat die niet meebiedt.
//
// Deze regel legt het verband als VRAAG, niet als oorzaak (de timing is bevestigd, de oorzaak niet): een campagne die
// niet meedoet (A-14), nieuw in de laatste maanden, en een Shopping-campagne van hetzelfde merk waarvan het aanbod kromp
// (S-02). Het merk is de naamkern zonder de algemene woorden (shopping, catch, non-brand, land).
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__detector_catch_test.ts.

import { maandPlus } from "@/lib/eval/cijfercontrole";
import type { CampagneStrategie } from "@/lib/analysis/actiepoort";
import { metValutateken } from "@/lib/format/bedrag";
import { naamKern } from "./actieregels";
import type { Diagnose } from "./diagnose-types";
import { maandTekst, type FeitenBlad } from "./feitenblad";
import { DREMPELS } from "./drempels";
import { schrijfGetal } from "./feit-render";

type Concept = Omit<Diagnose, "id">;

/** Een campagne is nieuw als haar eerste maand met kosten in zoveel maanden t/m de focusmaand valt. Herkomst: eigen afleiding: hetzelfde venster van drie maanden als een nieuwe conversieactie (CONVERSIEACTIE_NIEUW_RECENT_MAANDEN). */
export const CATCH_NIEUW_MAANDEN = 3;

const ALGEMEEN = new Set(["shopping", "catch", "non", "brand", "branded", "branding", "nonbrand", "nonbranded", "generic", "generiek", "usa", "us", "uk", "nl", "de", "be", "search", "pmax", "campaign", "campagne", "priority", "prioriteit", "high", "low", "medium", "the", "and"]);

/** Het merk in een campagnenaam: de woorden van de naamkern zonder de algemene woorden. */
export function merkWoorden(naam: string): string[] {
  return naamKern(naam).split(" ").filter((w) => w.length >= 2 && !ALGEMEEN.has(w));
}

function eersteKostenmaand(blad: FeitenBlad, naam: string): string | null {
  const maanden = blad.feiten
    .filter((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && /^\d{4}-\d{2}$/.test(f.periode) && f.waarde > 0)
    .map((f) => f.periode).sort();
  return maanden[0] ?? null;
}

export interface CatchPaar { hoofd: string; nieuw: string; vanaf: string }

/** De paren: een hoofdcampagne waarvan het aanbod kromp (S-02) en een nieuwe campagne van hetzelfde merk die niet meedoet (A-14). */
export function catchParen(blad: FeitenBlad, krimp: readonly string[], nietMee: readonly string[]): CatchPaar[] {
  const vanaf = maandPlus(blad.focusMaand, -(CATCH_NIEUW_MAANDEN - 1));
  const uit: CatchPaar[] = [];
  for (const n of nietMee) {
    const eerste = eersteKostenmaand(blad, n);
    if (!eerste || eerste < vanaf) continue;
    const merk = merkWoorden(n);
    if (merk.length === 0) continue;
    for (const h of krimp) {
      if (h === n) continue;
      const hm = merkWoorden(h);
      if (merk.every((w) => hm.includes(w))) uit.push({ hoofd: h, nieuw: n, vanaf: eerste });
    }
  }
  return uit;
}

export const CATCH_VRAAG = (p: readonly CatchPaar[]): string =>
  `Sinds ${maandTekst(p[0].vanaf)} staan er nieuwe campagnes naast de Shopping-campagnes van dezelfde merken (${p.slice(0, 3).map((x) => `"${x.nieuw}" naast "${x.hoofd}"`).join(", ")}). Die nieuwe campagnes doen vrijwel niet mee, en de hoofdcampagnes verloren in dezelfde maanden veilingen. Is het non-brand-verkeer bewust naar de nieuwe campagnes geleid (uitsluitingen of prioriteit), en met welk bod?`;

// ── Het mechanisme STELLIG (jury maandrun 12 december 2026, verbeterpunt 4) ─────────────────
//
// De vraag "wordt het verkeer weggeleid?" stond er, terwijl de data het antwoord had: de drie Catch-campagnes op
// shopping_priority 2 tegen 0 voor de hoofdcampagnes (Google kiest bij overlap de hoogste prioriteit, wat het bod ook is),
// 243 productgroepen met een bod van 0,05 in de wijzigingsgeschiedenis, en 209 geschikte producten met de Google-issue
// "low_manual_bids". Met de prioriteit en een laag bod van die campagne uit de geschiedenis is het een vastgesteld
// mechanisme, met een actie en een harde vraag.

type Rij = Record<string, unknown>;

/** Een productgroepbod tot en met dit bedrag heet laag: een bod dat in een veiling voor meubels niets wint. Herkomst: eigen afleiding, de 0,05 van de run is ruim tien keer lager dan de laagste CPC van de hoofdcampagnes. */
export const CATCH_BOD_LAAG_MAX = 0.1;
/** Het herkenbare deel van de harde vraag: kiesVragen (format.ts) zet die vraag direct na de eerste meetvraag. */
export const CATCH_VRAAG_KERN = "staat op een hogere Shopping-prioriteit dan";

export interface CatchMechanisme {
  paar: CatchPaar;
  prioriteitNieuw: number;
  prioriteitHoofd: number;
  /** Het laagste productgroepbod in de nieuwe campagne uit de wijzigingsgeschiedenis, met het aantal groepen en de datum. */
  bod: { bedrag: number; groepen: number; datum: string } | null;
  /** Geschikte producten met de Google-issue "low_manual_bids" (ads_shopping_products); null: niet gemeten. */
  lageBiedingen: number | null;
  /** Het verlies door rang van de nieuwe campagne in de focusmaand (feit op het blad); null: niet gebruikt of niet gemeten. */
  rang: { id: string; waarde: number } | null;
  /**
   * Uitsluitingen in de nieuwe campagne met een merkwoord van haar naam (ads_negative_keywords, laadMerkUitsluitingen); null:
   * niet gemeten. Met een laag bod erbij is de opzet waarschijnlijk bewuste sculpting (isSculpting).
   */
  merkUitsluitingen: number | null;
}

/**
 * Jury maandrun 19 december 2026, verbeterpunt 10 (webshop met meubels): de Catch-campagnes hadden een bod van enkele
 * centen EN uitsluitingen met de merknaam uit hun eigen campagnenaam: merkloos Shopping-verkeer bewust naar een campagne die laag
 * biedt, het merkverkeer naar de hoofdcampagne. Dat is een opzet (sculpting), geen fout; de analyse zette hem als rood
 * mechanisme met "van Hoog naar Laag". Een laag bod plus merkuitsluitingen in dezelfde campagne is daarom oranje en een
 * vraag ("klopt het dat dit bewust is? dan meten we de verkopen voor en na"), geen ingreep zonder bevestiging.
 */
export const isSculpting = (m: CatchMechanisme): boolean => !!m.bod && (m.merkUitsluitingen ?? 0) > 0;

/**
 * Jury maandrun 17 december 2026, verbeterpunt 5: een hogere Shopping-prioriteit PLUS een groot verlies door rang van de
 * nieuwe campagne is al een vastgesteld mechanisme, ook als het lage bod niet in de (30 dagen korte) geschiedenis staat:
 * het rangverlies is gemeten PER CAMPAGNE (anders dan de accountbrede "low_manual_bids", review ronde 2). Dezelfde grens
 * als "doet niet mee" (A-14).
 */
export const CATCH_RANG_GROOT = DREMPELS.nietMeedoenMinRangverlies;

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * Het mechanisme van een catch-paar: de nieuwe campagne staat op een HOGERE Shopping-prioriteit dan de hoofdcampagne, en
 * biedt laag: productgroepen van DIE campagne op hoogstens CATCH_BOD_LAAG_MAX in de wijzigingsgeschiedenis. Producten met
 * "low_manual_bids" in de catalogus (accountbreed, zonder campagne) staan er alleen als context bij.
 * Null als een van beide niet vast te stellen is: dan blijft het een vraag.
 */
export function catchMechanisme(paar: CatchPaar, opts: { strategieen?: readonly CampagneStrategie[] | null; wijzigingen?: readonly Rij[] | null; catalogus?: readonly Rij[] | null; rangVerlies?: (naam: string) => { id: string; waarde: number } | null; merkUitsluitingen?: ReadonlyMap<string, number> | null }): CatchMechanisme | null {
  const prio = (naam: string) => opts.strategieen?.find((c) => c.naam.toLowerCase() === naam.toLowerCase())?.shoppingPrioriteit ?? null;
  const pn = prio(paar.nieuw), ph = prio(paar.hoofd);
  if (pn === null || pn === undefined || ph === null || ph === undefined || !(pn > ph)) return null;
  // De productgroepen van de nieuwe campagne met hun bod (AD_GROUP_CRITERION met een listingGroup en cpcBidMicros).
  const biedingen: Array<{ bod: number; datum: string }> = [];
  for (const r of opts.wijzigingen ?? []) {
    if (String(r.campaign_name ?? "").trim().toLowerCase() !== paar.nieuw.toLowerCase()) continue;
    if (String(r.resource_type ?? "").toUpperCase() !== "AD_GROUP_CRITERION") continue;
    const nv = String(r.new_value ?? "");
    if (!/listingGroup/.test(nv)) continue;
    const m = nv.match(/"cpcBidMicros"\s*:\s*"?(\d+)/);
    if (m) biedingen.push({ bod: Number(m[1]) / 1_000_000, datum: String(r.change_datetime ?? "").slice(0, 10) });
  }
  const laag = biedingen.filter((b) => b.bod <= CATCH_BOD_LAAG_MAX);
  const bod = laag.length > 0 ? { bedrag: Math.min(...laag.map((b) => b.bod)), groepen: laag.length, datum: laag.map((b) => b.datum).sort()[0] } : null;
  const lageBiedingen = opts.catalogus ? opts.catalogus.filter((p) => /low_manual_bids/i.test(String(p.issues ?? "")) && String(p.status ?? "").toUpperCase() !== "NOT_ELIGIBLE").length : null;
  // Alleen een laag bod VAN DEZE CAMPAGNE maakt het stellig (review ronde 2): de catalogus heeft geen campagne, dus een
  // telling van "low_manual_bids" over het hele account zegt niets over de Catch-campagne. Die telling staat er alleen
  // als context bij een bod uit de geschiedenis; zonder zo'n bod blijft het een vraag.
  const rangFeit = opts.rangVerlies?.(paar.nieuw) ?? null;
  const rang = rangFeit && rangFeit.waarde >= CATCH_RANG_GROOT ? rangFeit : null;
  if (!bod && !rang) return null;
  const merkUitsluitingen = opts.merkUitsluitingen ? opts.merkUitsluitingen.get(paar.nieuw.trim().toLowerCase()) ?? 0 : null;
  return { paar, prioriteitNieuw: pn, prioriteitHoofd: ph, bod, lageBiedingen, rang, merkUitsluitingen };
}

const nl = (v: number, dec = 2) => new Intl.NumberFormat("nl-NL", { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(v);

/** De vaststelling in gewone taal. */
export function catchVaststelling(m: CatchMechanisme, valuta: string | null, verwijzing = true): string {
  // In de toelichting een verwijzing (de code vult het getal in); in de velden van een actie, die niet worden ingevuld,
  // het getal zelf in de schrijfwijze van het blad ("<10%", ">90%").
  const rangTekst = m.rang ? (verwijzing ? `{${m.rang.id}:waarde}` : schrijfGetal({ soort: "percentage", metriek: "is_rang", relatie: "waarde", waarde: m.rang.waarde }, valuta)) : "";
  return [
    `"${m.paar.nieuw}" ${CATCH_VRAAG_KERN} "${m.paar.hoofd}" (${m.prioriteitNieuw} tegen ${m.prioriteitHoofd}): bij overlap wint de campagne met de hoogste prioriteit, wat het bod ook is`,
    m.bod ? `en haar productgroepen bieden ${metValutateken(nl(m.bod.bedrag), valuta)} (${m.bod.groepen} groepen, aangemaakt op ${m.bod.datum})` : "",
    m.rang ? `en ze verliest ${rangTekst} van haar vertoningen op rang (bod of kwaliteit, niet budget): wat ze van de hoofdcampagne overneemt, wordt nauwelijks vertoond` : "",
    m.merkUitsluitingen && m.merkUitsluitingen > 0 ? `en ze sluit ${m.merkUitsluitingen} zoekwoorden met de merknaam uit (het merkverkeer blijft zo bij de hoofdcampagne)` : "",
    m.lageBiedingen && m.lageBiedingen > 0 ? `daarnaast meldt Google in het hele account bij ${m.lageBiedingen} geschikte producten "low_manual_bids" (bod te laag om te vertonen)` : "",
  ].filter(Boolean).join("; ");
}

/**
 * Het aanbod (S-02) met de catch-opzet erbij: de toelichting noemt het verband, de vraag komt vooraan en de actie loopt
 * eerst de nieuwe opzet na. Zonder paar: het aanbod ongewijzigd.
 */
export function koppelCatchAanAanbod(aanbod: readonly Concept[], budget: readonly Concept[], blad: FeitenBlad, mechanismeOpts: Parameters<typeof catchMechanisme>[1] = {}): Concept[] {
  const nietMee = budget.filter((d) => d.regel === "A-14" && d.uitkomst === "rood").flatMap((d) => d.campagnes ?? []);
  if (nietMee.length === 0) return [...aanbod];
  return aanbod.map((d) => {
    if (d.regel !== "S-02" || d.uitkomst !== "rood") return d;
    const paren = catchParen(blad, d.campagnes ?? [], nietMee);
    if (paren.length === 0) return d;
    // Stellig als de data het mechanisme laat zien (prioriteit plus een laag bod): een vastgesteld feit, een actie die
    // het bod of de prioriteit terugzet als het niet bewust is, en een harde vraag vooraan.
    const rangVerlies = mechanismeOpts.rangVerlies ?? ((naam: string) => {
      const f = blad.feiten.find((x) => x.niveau === "campagne" && x.naam === naam && x.metriek === "is_rang" && x.relatie === "waarde" && !x.basis && x.periode === blad.focusMaand);
      return f ? { id: f.id, waarde: f.waarde } : null;
    });
    const mech = paren.map((p) => catchMechanisme(p, { ...mechanismeOpts, rangVerlies })).filter((x): x is CatchMechanisme => !!x);
    if (mech.length > 0 && mech.every(isSculpting)) return sculptingConcept(d, mech, blad);
    if (mech.length > 0) {
      const vast = mech.slice(0, 3).map((m) => catchVaststelling(m, blad.valuta)).join(". ");
      const hard = `${mech.slice(0, 3).map((m) => `"${m.paar.nieuw}" ${CATCH_VRAAG_KERN} "${m.paar.hoofd}"`).join("; ")}, ${mech.some((m) => m.bod) ? "met een bod dat niets wint" : "en verliest bijna al haar vertoningen op rang"}. Is dat bewust? Zo niet, dan zetten wij het bod naar een realistische ondergrens of de prioriteit gelijk, want de hoofdcampagnes krijgen dat verkeer nu niet.`;
      return {
        ...d,
        label: `Shopping wordt afgeknepen door de Catch-opzet: de nieuwe campagnes staan op een hogere prioriteit ${mech.some((m) => m.bod) ? "met een bod dat niet meedoet" : "en verliezen bijna alles op rang"} (${mech.slice(0, 3).map((m) => m.paar.hoofd).join(", ")})`,
        toelichting: `${d.toelichting}. Vastgesteld: ${vast}.`,
        zekerheid: "hoog",
        campagnes: [...new Set([...(d.campagnes ?? []), ...mech.map((m) => m.paar.nieuw)])],
        catchOpzet: { hoofd: [...new Set(mech.map((m) => m.paar.hoofd))], nieuw: [...new Set(mech.map((m) => m.paar.nieuw))] },
        gevolgen: {
          ...d.gevolgen,
          vragen: [hard, ...d.gevolgen.vragen],
          kandidaatActies: [{
            object: mech[0].paar.nieuw,
            ingreep: `Bevestigen of de Catch-opzet bewust is; zo niet, het bod van de productgroepen in ${mech.slice(0, 3).map((m) => `"${m.paar.nieuw}"`).join(", ")} naar een realistische ondergrens (het niveau van de hoofdcampagne), of de prioriteit gelijk aan die van ${mech.slice(0, 3).map((m) => `"${m.paar.hoofd}"`).join(", ")}`,
            waarom: "De nieuwe campagnes staan op een hogere Shopping-prioriteit dan de hoofdcampagnes en worden zelf nauwelijks vertoond: het verkeer dat ze vangen, verliest het account",
            verwachtEffect: "De hoofdcampagnes krijgen hun veilingen terug; geen bedrag te noemen",
            risico: "Laag: een bod of prioriteit terugzetten is met één wijziging terug te draaien",
            wanneer: "nu, na de bevestiging",
            // Jury maandrun 17 december 2026, verbeterpunt 5: een bod of een prioriteit is bijsturing, geen herbouw; en
            // een vastgesteld mechanisme staat in de top drie (voorrang), niet als aanvulling achteraan.
            laag: "bijsturing",
            voorrang: true,
            waaromNuZo: `Gemeten: ${mech.slice(0, 3).map((m) => catchVaststelling(m, blad.valuta, false)).join(". ")}`,
            conflicten: [],
            bijSucces: "De geschikte vertoningen van de hoofdcampagnes herstellen",
            bijMislukking: "De vorige prioriteit en het vorige bod terugzetten",
            bewijs: d.bewijs,
            wie: "Bureau, met de klant",
          }, ...d.gevolgen.kandidaatActies],
        },
      };
    }
    const zin = `Samen met de nieuwe opzet: ${paren.slice(0, 3).map((p) => `"${p.nieuw}" (nieuw sinds ${maandTekst(p.vanaf)}, doet niet mee) naast "${p.hoofd}"`).join("; ")}: wordt het non-brand-verkeer weggeleid naar een campagne die niet meebiedt? Een vraag, geen oorzaak: de timing valt samen, de reden staat niet in de data`;
    return {
      ...d,
      label: `${d.label}; in dezelfde maanden startten campagnes van dezelfde merken die niet meedoen (verkeer weggeleid?)`,
      toelichting: `${d.toelichting}. ${zin}.`,
      campagnes: [...new Set([...(d.campagnes ?? []), ...paren.map((p) => p.nieuw)])],
      gevolgen: {
        ...d.gevolgen,
        vragen: [CATCH_VRAAG(paren), ...d.gevolgen.vragen],
        kandidaatActies: d.gevolgen.kandidaatActies.map((k) => ({
          ...k,
          ingreep: `Eerst de nieuwe opzet naast de Shopping-campagnes nalopen (${paren.slice(0, 2).map((p) => `"${p.nieuw}"`).join(", ")}): als het non-brand-verkeer daarheen moest, het bod daar naar een realistisch niveau of de uitsluitingen in de hoofdcampagnes terug; daarna ${k.ingreep.charAt(0).toLowerCase()}${k.ingreep.slice(1)}`,
          waaromNuZo: "De timing is gemeten (nieuwe campagnes van dezelfde merken in de maanden van de krimp); of het verkeer bewust werd weggeleid, weet alleen het bureau of de klant",
        })),
      },
    };
  });
}

/**
 * De Catch-opzet als waarschijnlijk bewuste sculpting (isSculpting voor elk paar): oranje, de vraag vooraan, en een actie die
 * met de bevestiging begint en bij "ja" meet (verkopen en kosten van de hoofdcampagnes vóór en na de start), bij "nee" het bod
 * of de prioriteit terugzet. Geen ingreep zonder bevestiging.
 */
function sculptingConcept(d: Concept, mech: readonly CatchMechanisme[], blad: FeitenBlad): Concept {
  const drie = mech.slice(0, 3);
  const nieuw = drie.map((m) => `"${m.paar.nieuw}"`).join(", ");
  const hoofd = drie.map((m) => `"${m.paar.hoofd}"`).join(", ");
  const vanaf = drie.map((m) => m.paar.vanaf).sort()[0];
  const vast = drie.map((m) => catchVaststelling(m, blad.valuta)).join(". ");
  const vraag = `${drie.map((m) => `"${m.paar.nieuw}" ${CATCH_VRAAG_KERN} "${m.paar.hoofd}"`).join("; ")}, met een laag bod en uitsluitingen met de merknaam: dat lijkt bewuste sculpting (merkloos verkeer naar een campagne die laag biedt, het merkverkeer naar de hoofdcampagne). Klopt dat? Dan leggen we de verkopen en kosten van de hoofdcampagnes van vóór ${maandTekst(vanaf)} naast die van daarna; zo niet, dan zetten wij het bod naar een realistische ondergrens of de prioriteit gelijk.`;
  return {
    ...d,
    uitkomst: "oranje",
    label: `Shopping-verkeer gaat via een Catch-opzet die waarschijnlijk bewust is (sculpting: hogere prioriteit, laag bod en merkuitsluitingen); de hoofdcampagnes (${drie.map((m) => m.paar.hoofd).join(", ")}) verloren in dezelfde maanden veilingen`,
    toelichting: `${d.toelichting}. Gemeten: ${vast}. Of de opzet bewust is, staat niet in de data; de merkuitsluitingen en het lage bod wijzen daarop.`,
    zekerheid: "middel",
    campagnes: [...new Set([...(d.campagnes ?? []), ...mech.map((m) => m.paar.nieuw)])],
    catchOpzet: { hoofd: [...new Set(mech.map((m) => m.paar.hoofd))], nieuw: [...new Set(mech.map((m) => m.paar.nieuw))] },
    gevolgen: {
      ...d.gevolgen,
      vragen: [vraag, ...d.gevolgen.vragen],
      kandidaatActies: [{
        object: mech[0].paar.nieuw,
        ingreep: `Bevestigen of de sculpting met ${nieuw} bewust is. Zo ja: de verkopen en kosten van ${hoofd} van vóór ${maandTekst(vanaf)} naast die van daarna leggen, en pas daarna beslissen. Zo niet: het bod van de productgroepen naar een realistische ondergrens (het niveau van de hoofdcampagne) of de prioriteit gelijk`,
        waarom: "De Catch-campagnes staan op een hogere prioriteit met een laag bod en sluiten de merknaam uit: een bekende opzet om merkloos verkeer goedkoop te vangen, die de hoofdcampagnes ook veilingen kan kosten",
        verwachtEffect: "Zekerheid of de opzet werkt zoals bedoeld; pas daarna een wijziging, geen bedrag te noemen",
        risico: "Laag: bevestigen en meten verandert niets; een bod of prioriteit terugzetten is met één wijziging terug te draaien",
        wanneer: "nu de vraag; een wijziging pas na de bevestiging",
        laag: "bijsturing",
        voorrang: true,
        waaromNuZo: `Gemeten: ${drie.map((m) => catchVaststelling(m, blad.valuta, false)).join(". ")}`,
        conflicten: ["Niet tegelijk het bod of de prioriteit van de hoofdcampagnes wijzigen: dan is het effect van de opzet niet te lezen"],
        bijSucces: "De opzet is bevestigd en gemeten op verkopen van de hoofdcampagnes",
        bijMislukking: "Blijkt de opzet niet bewust, dan het vorige bod of de vorige prioriteit terug",
        bewijs: d.bewijs,
        wie: "Bureau, met de klant",
      }, ...d.gevolgen.kandidaatActies],
    },
  };
}
