// De DETECTOREN VAN BLOK C-b: wat de specialist van de gouden standaard (een meubelwebshop, dure
// producten, orderwaarde rond 5k) zag en de maandanalyse van 8 december niet, op data die we al hebben.
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// De maandanalyse vond de meting als hoofdprobleem, net als de specialist, maar miste zijn tweede
// (versnippering), zag remarketing alleen als iets om af te bouwen, voegde drie uitsluitingen toe zonder
// de ~76k bestaande te lezen, noemde de zoektermen "grotendeels relevant" terwijl TOF en BOF dezelfde
// termen kregen, en las de CPA zonder de orderwaarde ("een CPA van 300 is acceptabel bij 5k"). Vijf
// detectoren, elk met zijn regel uit de lessen (R-nummers) en de expertregels:
//
//   structuur      C1, R3, B-06  MEERDERE campagnes onder de lat van slim bieden (dertig conversies per
//                                campagne per maand, over vijf volle maanden; antwoord van de specialist en
//                                8b), en de bundels met hetzelfde type en dezelfde strategie en minstens twee
//                                campagnes onder de lat. Eén campagne onder de lat is geen versnippering.
//                                Samenvoegen heeft risico hoog en komt pas na de meting, de feed en de
//                                doelgroepen (R1, R2).
//   overlap        C13, R18,     zoektermen in meer dan één Search-campagne, en de naam als claim: TOF en
//                  B-05          BOF die dezelfde termen krijgen. Een observatie met een vraag; routeren
//                                pas boven vijftien procent van de zoektermkosten; nooit een bedrag aan
//                                "kannibalisatie".
//   remarketing    C3, R13, L-07 vrijwel alles op één brede lijst, lijsten met productkijkers zonder
//                                bereik; dynamisch staat in de data (de feedkoppeling uit ads_campaign_metadata),
//                                de match rate en RLSA niet (een vraag, geen "er is geen").
//                                Opbouwen staat naast afbouwen; pauzeren is nooit de enige remarketingactie.
//   uitsluitingen  C4, R15, B-05 de inventaris: los tegenover lijsten, per matchtype, dubbel met een lijst
//                                en conflicten met eigen zoekwoorden als "na te kijken". Ordenen in lijsten
//                                is opruimwerk met laag risico: een bijzaak, nooit hoofddiagnose (R20).
//   orderwaarde    C7, R7, R8    de gemiddelde productprijs (8b: AOV is de waarde per product, niet omzet per
//                                conversie) en de afgeleide CPA-bandbreedte met een benoemde marge; een oordeel
//                                alleen per order (A-03), nooit een doel (A-16), een doel van de klant gaat voor.
//
// Wat niet gesynct wordt, is ONBEKEND, niet goed en niet fout (GO7, V-01): de feedkoppeling van een
// remarketingcampagne, de match rate, RLSA op Search, uniek en conflicten zonder migratie 133.
//
// Zuiver en zonder IO; leest het blad (en de biedstrategieën voor de bundels). Getest in
// lib/analysis/maand-v3/__blok_c_detectoren_test.ts.

import { formatBedrag } from "@/lib/format/bedrag";
import { kleineLijsten } from "./detectoren-sync-stand";
import type { CampagneStrategie, Strategiesoort } from "@/lib/analysis/actiepoort";
import { isMerkCampagne, themaWoorden } from "@/lib/second-opinion/zoektermen";
import { LABELSTRATEGIE, LABELSTRATEGIE_VRAAG, rolVan } from "./rollen";
import { opsomming } from "@/lib/util/tekst";
import { maandPlus } from "@/lib/eval/cijfercontrole";
import {
  BASIS_AOV_OMZET, BASIS_AOV_PRODUCTEN, BASIS_AOV_PRODUCTPRIJS, BASIS_CPA_BAND_BOVEN, BASIS_CPA_BAND_BOVEN_TERUGVAL, BASIS_CPA_BAND_ONDER, BASIS_CPA_BAND_ONDER_TERUGVAL, BASIS_DOELGROEP_AANDEEL, BASIS_MARGE_AANNAME,
  BASIS_MARGE_KLANT, BASIS_OVERLAP, BASIS_OVERLAP_TERMEN, BASIS_STRUCTUUR, BASIS_STRUCTUUR_AANDEEL,
  BASIS_UITSL_CONFLICT, BASIS_UITSL_DUBBEL, BASIS_UITSL_KOPPELINGEN, BASIS_UITSL_LIJSTEN, BASIS_UITSL_LOS, BASIS_UITSL_LOS_AANDEEL,
  BASIS_UITSL_UNIEK_LIJST, BASIS_PMAX_MERK_CONVERSIES, BASIS_PMAX_MERK_KOSTEN, basisUitslLosMatch, structuurVenster,
} from "./diagnose-feiten";
import type { Diagnose, KandidaatActie } from "./diagnose-types";
import { wachtOpMeetfix } from "./actielagen";
import { bewijsPost, referentieCpa, verlieslatend } from "./budgetlat";
import { DREMPELS } from "./drempels";
import { BASIS_DOEL, maandTekst, type BladFeit, type FeitenBlad } from "./feitenblad";

type Concept = Omit<Diagnose, "id">;

const v = (f: BladFeit | null | undefined) => (f ? `{${f.id}}` : "");
const ids = (...f: Array<BladFeit | null | undefined>): string[] => f.filter((x): x is BladFeit => !!x).map((x) => x.id);
const geenGevolgen = (): Concept["gevolgen"] => ({ verboden: [], verplicht: [], vragen: [], kandidaatActies: [] });
const nietBeoordeeld = (detector: Concept["detector"], regel: string, label: string, reden: string): Concept => ({
  regel, detector, uitkomst: "niet_beoordeeld", label, toelichting: reden, bewijs: [], zekerheid: "laag", redenNietBeoordeeld: reden, gevolgen: geenGevolgen(),
});
const q = (naam: string) => `"${naam}"`;
const accountFeit = (blad: FeitenBlad, basis: string) => blad.feiten.find((f) => f.niveau === "account" && f.basis === basis) ?? null;
const kostenAandeel = (blad: FeitenBlad, naam: string) =>
  blad.feiten.find((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === "kosten" && f.relatie === "aandeel" && f.basis === "account" && f.periode === blad.focusMaand) ?? null;

/** Het type van een campagne: de metadata gaat voor, anders de campagnerijen van het blad. */
function typeVan(blad: FeitenBlad, strategieen: readonly CampagneStrategie[] | null | undefined, naam: string): string {
  const s = (strategieen ?? []).find((x) => x.naam === naam);
  return (s?.type || blad.campagneTypes?.get(naam) || "").toUpperCase();
}

// ── C1: structuur ───────────────────────────────────────────────────────────

const STRATEGIE_NAAM: Partial<Record<Strategiesoort, string>> = {
  handmatig: "handmatige CPC", max_klikken: "Max. klikken", max_conversies: "Max. conversies", max_conversiewaarde: "Max. conversiewaarde",
  doel_cpa: "Doel-CPA", doel_roas: "Doel-ROAS", doel_vertoningsaandeel: "Doel-vertoningsaandeel",
};
/** Types zonder zoekwoorden: het thema is de productfeed of de doelgroep, niet de naam (Shopping van twee merken, T03). */
const THEMA_IS_TYPE: ReadonlySet<string> = new Set(["SHOPPING"]);
const TYPE_NAAM: Record<string, string> = { SEARCH: "Search", SHOPPING: "Shopping", DEMAND_GEN: "Demand Gen", DISPLAY: "Display", VIDEO: "Video" };

export interface StructuurOpties {
  strategieen: readonly CampagneStrategie[] | null | undefined;
  metingRood: boolean;
  piek: boolean;
  /**
   * Halen alle campagnes hun conversies uit dezelfde acties (biedlat.zelfdeActies)? Performance Max samenvoegen alleen bij
   * true (eigenaar, vraag 17 (10 dec 2026), C). Weggelaten of null: onbekend, dan geen PMax-bundel.
   */
  zelfdeActies?: boolean | null;
}

// Merk of generiek en de labelstrategie staan in rollen.ts (één huis met biedlat.ts en de actiepoort).
export { LABELSTRATEGIE, LABELSTRATEGIE_VRAAG } from "./rollen";
/** De zin van 8c bij elk samenvoegen (eigenaar, vraag 17 (10 dec 2026), C). */
export const SAMEN_NOG_NIET_HAALBAAR = "ook samen kan slim bieden met een doel nog niet haalbaar zijn (onder vijftien conversies per maand, 8c)";

/** Een campagne in het structuurvenster: conversies over het venster en gemiddeld per maand met kosten. */
export interface VensterCampagne {
  naam: string;
  /** Het feit met de conversies over het venster (BASIS_STRUCTUUR). */
  conv: BladFeit;
  /** Gemiddeld per maand MET KOSTEN in het venster: een campagne die in augustus begon, telt over vier maanden. */
  perMaand: number;
  /** Het deel (%) van de kosten van het account over het venster. */
  aandeelVenster: number;
  /** Het kostenaandeel in de focusmaand (feit), als het op het blad staat. */
  aandeel: BladFeit | null;
  type: string;
  strategie: Strategiesoort;
}

/**
 * De campagnes van het structuurvenster met hun conversies per maand: gedeeld door C1 (structuur) en C6b
 * (slim bieden), zodat beide dezelfde campagnes tegen dezelfde lat leggen (8b: versnippering en "te weinig
 * data voor slim bieden" komen uit dezelfde dertig per campagne per maand). Alleen campagnes met minstens
 * DREMPELS.structuurMinAandeelKosten van de kosten over het venster: een catch-campagne van centen telt niet.
 */
export function vensterCampagnes(blad: FeitenBlad, strategieen: readonly CampagneStrategie[] | null | undefined): { periode: string; venster: string; leden: VensterCampagne[] } {
  const periode = structuurVenster(blad.focusMaand);
  const [van] = periode.split("..");
  const venster = `${maandTekst(van)} t/m ${maandTekst(blad.focusMaand)}`;
  const conv = blad.feiten.filter((f) => f.basis === BASIS_STRUCTUUR && f.niveau === "campagne" && f.periode === periode);
  const kostenPerMaand = (niveau: "account" | "campagne", naam: string) => blad.feiten
    .filter((f) => f.niveau === niveau && f.naam === naam && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && !f.campagne && /^\d{4}-\d{2}$/.test(f.periode) && f.periode >= van && f.periode <= blad.focusMaand);
  const accountKosten = kostenPerMaand("account", "account").reduce((x, f) => x + f.waarde, 0);
  const strategie = new Map((strategieen ?? []).map((x) => [x.naam, x.strategie] as const));
  const leden = conv.map((f): VensterCampagne => {
    const maanden = kostenPerMaand("campagne", f.naam);
    const kosten = maanden.reduce((x, m) => x + m.waarde, 0);
    const metKosten = Math.max(1, maanden.filter((m) => m.waarde > 0).length);
    return {
      naam: f.naam, conv: f, perMaand: f.waarde / metKosten, aandeelVenster: accountKosten > 0 ? (kosten / accountKosten) * 100 : 0,
      aandeel: kostenAandeel(blad, f.naam), type: typeVan(blad, strategieen, f.naam), strategie: strategie.get(f.naam) ?? "onbekend",
    };
  }).filter((l) => l.aandeelVenster >= DREMPELS.structuurMinAandeelKosten);
  return { periode, venster, leden };
}

/** Onder de lat voor slim bieden: minder dan DREMPELS.slimBiedenMinConversiesPerMaand conversies per maand. */
export const onderDeLat = (l: Pick<VensterCampagne, "perMaand">): boolean => l.perMaand < DREMPELS.slimBiedenMinConversiesPerMaand;
/** Ver onder de lat: minder dan DREMPELS.structuurMinConversies over het hele venster (een markering). */
export const verOnderDeLat = (l: Pick<VensterCampagne, "conv">): boolean => l.conv.waarde < DREMPELS.structuurMinConversies;

/**
 * C1 (R3, B-06; antwoord van de specialist van 9 december, punt 2, en aanvulling 8b, bindend). De lat is die
 * van slim bieden: DREMPELS.slimBiedenMinConversiesPerMaand conversies per campagne per maand, gemiddeld over
 * de maanden met kosten in het venster van DREMPELS.structuurVensterMaanden volle maanden (vensterCampagnes;
 * dezelfde campagnes en dezelfde lat als C6b). Versnippering is alleen een diagnose als MEERDERE campagnes
 * (DREMPELS.structuurMinCampagnesOnder) onder die lat zitten: met één is er niets te bundelen, dan is het een
 * vraag over slim bieden en volume (C6b), en geen "samenvoegen". Ver onder de lat (minder dan
 * DREMPELS.structuurMinConversies over het hele venster) staat vooraan, als markering.
 *
 * Een BUNDEL (review C-b, punt 3) bestaat uit minstens DREMPELS.structuurMinCampagnesOnder campagnes onder de
 * lat met hetzelfde type en dezelfde biedstrategie, plus hooguit één PARTNER boven de lat van hetzelfde merk of
 * thema (de woorden van de naam, themaWoorden). Eén zwakke campagne met een sterke is geen bundel (8b: "ook
 * geen samenvoegen-actie bij één campagne van dat type"). Bij Search en Demand Gen telt alleen een gedeeld
 * merk- of themawoord; bij Shopping is de productfeed het thema (de specialist bundelde Shopping van twee
 * merken, T03). Bundels met slim bieden gaan vóór handmatige: bij handmatige CPC levert bundelen alleen
 * overzicht op, en "onder één portfoliostrategie" bestaat daar niet. Performance Max telt niet mee (geen
 * portfoliostrategie, B-06). Handmatige CPC wel (de specialist nam ze mee).
 *
 * Rood als minstens DREMPELS.slimBiedenGrootDeelCampagnes van de campagnes onder de lat zit, er een bundel is,
 * en de campagnes onder de lat samen minstens DREMPELS.structuurRoodMinAandeelKosten van de kosten van de
 * FOCUSMAAND dragen: dan is het de tweede hoofddiagnose naast een rode meting (C14). Oranje bij meerdere
 * campagnes onder de lat zonder dat; groen bij hooguit één.
 */
export function diagnoseStructuur(blad: FeitenBlad, opts: StructuurOpties): Concept {
  // Het kostenaandeel in HETZELFDE venster als de conversies ernaast (jury 12 december, punt 8: 25,8% was alleen november,
  // over het venster 15,8%).
  const aandeelVenster = (l: VensterCampagne) => blad.feiten.find((f) => f.niveau === "campagne" && f.naam === l.naam && f.basis === BASIS_STRUCTUUR_AANDEEL && f.periode === l.conv.periode) ?? null;
  const { venster, leden: alle } = vensterCampagnes(blad, opts.strategieen);
  if (!blad.feiten.some((f) => f.basis === BASIS_STRUCTUUR && f.niveau === "campagne")) {
    return nietBeoordeeld("structuur", "B-06", "versnippering niet te beoordelen",
      "Geen vijf volle maanden campagnecijfers, of geen campagne die het hele venster draaide: te weinig data per campagne is dan niet te tellen.");
  }
  const leden = alle.filter((l) => l.type !== "PERFORMANCE_MAX");
  const perMaandFeit = (l: VensterCampagne) => `${v(l.conv)} over ${venster}`;
  const onder = leden.filter(onderDeLat)
    .sort((a, b) => Number(verOnderDeLat(b)) - Number(verOnderDeLat(a)) || (b.aandeel?.waarde ?? 0) - (a.aandeel?.waarde ?? 0));
  // Eigenaar, vraag 17 (10 dec 2026), C: ook Performance Max samenvoegen, maar alleen bij dezelfde feed (Merchant Center en
  // feedlabel, migratie 135), hetzelfde doel en dezelfde conversieacties. Zonder bekende feed of acties: geen bundel.
  const meta = new Map((opts.strategieen ?? []).map((x) => [x.naam, x] as const));
  const pmaxGroepen = new Map<string, VensterCampagne[]>();
  for (const l of alle) {
    if (l.type !== "PERFORMANCE_MAX" || !onderDeLat(l) || opts.zelfdeActies !== true || LABELSTRATEGIE.test(l.naam)) continue;
    const m = meta.get(l.naam);
    if (!m?.shoppingMerchantId) continue;
    const k = `${l.strategie}|${m.shoppingMerchantId}|${m.shoppingFeedLabel ?? ""}|${m.doel ?? "geen"}|${rolVan(l.naam)}`;
    pmaxGroepen.set(k, [...(pmaxGroepen.get(k) ?? []), l]);
  }
  const pmaxBundels = [...pmaxGroepen.values()].filter((g) => g.length >= DREMPELS.structuurMinCampagnesOnder);
  // Vraag 17 en 19: de labelstrategie over ALLE campagnes, ook Performance Max (hero- en zombie-opzetten zitten vaak juist
  // in PMax), en vóór de vroege terugkeer hieronder: de vraag en de bakcontrole gelden ook als er niets te bundelen is
  // (review beslisbomen, punt 8). Een bak onder vijftien per maand krijgt te weinig conversies om iets te doen (vraag 19;
  // de lat van 8c).
  const labelCampagnes = alle.filter((l) => LABELSTRATEGIE.test(l.naam));
  const labelKlein = labelCampagnes.filter((l) => l.perMaand < DREMPELS.latDoelOnder);
  const labelZin = labelCampagnes.length > 0 ? `labelstrategie (niet samenvoegen, vraag 17): ${labelCampagnes.map((l) => q(l.naam)).join(", ")}${labelKlein.length > 0 ? `; de bakken onder vijftien per maand (${labelKlein.map((l) => `${q(l.naam)} ${v(l.conv)}`).join(", ")}) krijgen te weinig conversies om iets te doen (vraag 19)` : ""}` : "";
  const labelVragen = labelCampagnes.length > 0 ? [LABELSTRATEGIE_VRAAG] : [];
  if (onder.length < DREMPELS.structuurMinCampagnesOnder && pmaxBundels.length === 0) {
    // Jury maandrun 18 december 2026, punt 7: zonder één campagne buiten Performance Max is er niets getoetst; dan geen groen
    // oordeel "elke campagne haalde dertig" met een lege lijst ("de minste: .").
    if (leden.length === 0 && labelKlein.length === 0) {
      const reden = alle.length > 0
        ? "Alle campagnes met noemenswaardige kosten zijn Performance Max: die hoort niet in een bundel (geen portfoliostrategie, B-06); of hun volume genoeg is voor slim bieden, staat bij de biedendiagnose."
        : "Geen campagne met een noemenswaardig deel van de kosten over het venster.";
      return { ...nietBeoordeeld("structuur", "B-06", "versnippering niet beoordeeld: geen campagne buiten Performance Max om te bundelen", reden), gevolgen: { ...geenGevolgen(), vragen: labelVragen } };
    }
    // 8b: één campagne onder de lat is geen versnippering. Wel kritisch op slim bieden (C6b, detector bieden).
    const basis = onder.length === 0
      ? `Over ${venster}; de minste: ${[...leden].sort((a, b) => a.perMaand - b.perMaand).slice(0, 3).map((l) => `${q(l.naam)} ${v(l.conv)}`).join(", ")}.`
      : `Alleen ${q(onder[0].naam)} zit onder dertig conversies per maand (${perMaandFeit(onder[0])}). Met één campagne is er niets te bundelen; of slim bieden met dit volume haalbaar is, staat bij de biedendiagnose.`;
    return {
      regel: "B-06", detector: "structuur", uitkomst: labelKlein.length > 0 ? "oranje" : "groen",
      label: labelKlein.length > 0 ? "labelstrategie met bakken die te weinig conversies krijgen om iets te doen"
        : onder.length === 0 ? "geen versnippering: elke campagne met kosten haalde dertig conversies per maand" : "geen versnippering: maar één campagne onder dertig conversies per maand, niets te bundelen",
      toelichting: labelZin ? `${basis} ${labelZin.replace(/^./, (c) => c.toUpperCase())}.` : basis,
      bewijs: [...new Set(ids(...labelKlein.map((l) => l.conv), ...leden.map((l) => l.conv)))].slice(0, 8), zekerheid: "middel", gevolgen: { ...geenGevolgen(), vragen: labelVragen },
    };
  }
  // Bundels: per type en strategie de campagnes onder de lat, gegroepeerd op een gedeeld merk- of themawoord
  // (Shopping: de feed is het thema). Een bundel heeft minstens twee campagnes onder de lat (8b); een partner
  // boven de lat met hetzelfde thema mag erbij.
  const groepen = new Map<string, VensterCampagne[]>();
  // Vraag 16 (B): merk nooit met generiek: de rol hoort bij de sleutel. Vraag 17: een labelstrategie niet samenvoegen.
  for (const l of leden) {
    if (!l.type || l.strategie === "onbekend" || l.strategie === "overig" || LABELSTRATEGIE.test(l.naam)) continue;
    const k = `${l.type}|${l.strategie}|${rolVan(l.naam)}`;
    groepen.set(k, [...(groepen.get(k) ?? []), l]);
  }
  const themaIsType = (type: string) => THEMA_IS_TYPE.has(type);
  const gedeeld = (a: string, b: string) => [...themaWoorden(a)].filter((w) => themaWoorden(b).has(w)).length;
  const bundels: VensterCampagne[][] = [];
  for (const g of groepen.values()) {
    const zwak = g.filter(onderDeLat);
    const sterk = g.filter((l) => !onderDeLat(l));
    const clusters: VensterCampagne[][] = [];
    for (const l of zwak) {
      const bij = themaIsType(l.type) ? clusters[0] : clusters.find((c) => c.some((x) => gedeeld(x.naam, l.naam) > 0));
      if (bij) bij.push(l); else clusters.push([l]);
    }
    for (const c of clusters) {
      if (c.length < DREMPELS.structuurMinCampagnesOnder) continue;
      // De partner: het meeste gedeelde woorden, dan de kleinste (een samenvoeging stoort hem het minst).
      const partner = sterk
        .map((l) => ({ l, w: themaIsType(l.type) ? 1 : Math.max(...c.map((x) => gedeeld(x.naam, l.naam))) }))
        .filter((x) => x.w > 0)
        .sort((x, y) => y.w - x.w || x.l.conv.waarde - y.l.conv.waarde)[0]?.l;
      const bundel = [...c].sort((a, b) => (b.aandeel?.waarde ?? 0) - (a.aandeel?.waarde ?? 0));
      if (partner) bundel.push(partner);
      bundels.push(bundel);
    }
  }
  bundels.push(...pmaxBundels);
  const aandeelZwak = (g: VensterCampagne[]) => g.filter(onderDeLat).reduce((x, l) => x + (l.aandeel?.waarde ?? 0), 0);
  bundels.sort((a, b) => Number(a[0].strategie === "handmatig") - Number(b[0].strategie === "handmatig") || aandeelZwak(b) - aandeelZwak(a));
  const inBundel = new Set(bundels.flat().map((l) => l.naam));
  const zonderPartner = onder.filter((l) => !inBundel.has(l.naam));
  const aandeelOnder = onder.reduce((x, l) => x + (l.aandeel?.waarde ?? 0), 0);
  const grootDeel = leden.length > 0 && (onder.length / leden.length) * 100 >= DREMPELS.slimBiedenGrootDeelCampagnes;
  const rood = bundels.length > 0 && grootDeel && aandeelOnder >= DREMPELS.structuurRoodMinAandeelKosten;
  const handmatig = bundels.some((g) => g[0].strategie === "handmatig");
  const ver = onder.filter(verOnderDeLat);
  const bundelTekst = (g: VensterCampagne[]) => `${opsomming(g.map((l) => q(l.naam)))} (${TYPE_NAAM[g[0].type] ?? g[0].type}, ${STRATEGIE_NAAM[g[0].strategie] ?? g[0].strategie})`;
  const toelichting = [
    `Onder dertig conversies per campagne per maand (de lat voor slim bieden), conversies over ${venster}: ${onder.map((l) => `${q(l.naam)} ${v(l.conv)}${aandeelVenster(l) ? ` (${v(aandeelVenster(l))})` : ""}`).join(", ")}`,
    ver.length > 0 ? `ver onder de lat (minder dan dertig over het hele venster): ${ver.map((l) => q(l.naam)).join(", ")}` : "",
    bundels.length > 0 ? `bundelkandidaten met hetzelfde type, dezelfde biedstrategie en hetzelfde merk of thema: ${bundels.map(bundelTekst).join("; ")}` : "",
    zonderPartner.length > 0 ? `zonder tweede campagne onder de lat met hetzelfde type, dezelfde strategie en hetzelfde merk of thema (niets te bundelen): ${zonderPartner.map((l) => q(l.naam)).join(", ")}` : "",
    opts.strategieen ? "" : "de biedstrategieën zijn niet geladen: bundels zijn niet te bepalen",
    handmatig ? "bij handmatige CPC is de winst van bundelen overzicht en data per zoekwoord, niet het algoritme" : "",
    labelZin,
  ].filter(Boolean).join("; ");
  const label = rood
    ? "versnipperd: het grootste deel van de campagnes haalt geen dertig conversies per maand, met campagnes die samen kunnen (zelfde type en strategie)"
    : bundels.length > 0 ? "meerdere campagnes onder dertig conversies per maand; bundelen kan, maar het is geen hoofdzaak"
      : "meerdere campagnes onder dertig conversies per maand, zonder bundel met hetzelfde type en dezelfde strategie";
  const wanneer = opts.metingRood ? "pas na de meetfix, de feed en remarketing; niet in een piek"
    : opts.piek ? "pas na de piek, en na de feed en remarketing" : "pas na de evaluatie van de andere acties; niet in een piek";
  const kandidaatActies = bundels.slice(0, 2).map((g): KandidaatActie => ({
    object: g.map((l) => l.naam).join(" + "),
    // Bij handmatige CPC bestaat "onder één portfoliostrategie" niet: dan alleen samenvoegen.
    ingreep: `Pas na de meting, de feed en de doelgroepen: ${opsomming(g.map((l) => q(l.naam)))} ${g[0].type === "PERFORMANCE_MAX" ? "samenvoegen (zelfde feed, hetzelfde doel en dezelfde conversieacties)" : g[0].strategie === "handmatig" ? "samenvoegen (zelfde type, handmatige CPC)" : "samenvoegen of onder één portfoliostrategie brengen (zelfde type en biedstrategie)"}, als de splitsing geen zakelijke reden heeft${g[0].type === "SHOPPING" ? "; eerst per advertentiegroep nalopen welke productselectie elke campagne target (Shopping kan per advertentiegroep een andere selectie hebben)" : ""}`,
    waarom: "Meerdere campagnes van hetzelfde type en dezelfde strategie halen elk geen dertig conversies per maand: samen is er meer data om op te sturen",
    verwachtEffect: "Meer conversies per campagne om op te sturen en minder versnipperd budget; geen bedrag te noemen",
    // Vraag 17 (C): samenvoegen staat altijd onderaan, risico hoog, met de zin van 8c; samen onder vijftien zegt het erbij.
    risico: `Hoog: een samenvoeging zet de historie en de leerfase op nul en is lastig terug te draaien; nooit vóór de meetfix, nooit in een piek; ${g.reduce((x, l) => x + l.perMaand, 0) < DREMPELS.latDoelOnder ? "samen nog onder vijftien conversies per maand: ook samen is slim bieden met een doel nog niet haalbaar (8c)" : SAMEN_NOG_NIET_HAALBAAR}`,
    wanneer,
    laag: "structuur",
    waaromNuZo: "Onbekend: waarom het account zo gesplitst is (merk, productlijn, trechterfase); zie de vraag waarom deze structuur",
    conflicten: [
      "Botst met elke andere wijziging in deze campagnes: eerst die evalueren, dan pas samenvoegen",
      ...(opts.metingRood ? ["Botst met de meetfix: samengevoegd op een onbetrouwbare kolom Conversies leert het algoritme de verkeerde conversies"] : []),
      ...(g[0].strategie === "handmatig" ? ["Bij handmatige CPC levert bundelen vooral overzicht op, geen sterker algoritme"] : []),
    ],
    bijSucces: "Genoeg conversies per campagne om slim bieden en bijsturen op te baseren, met minder campagnes om te beheren",
    bijMislukking: "De oude splitsing komt alleen terug door de campagnes opnieuw op te bouwen; hun historie niet. Daarom als laatste, met een testperiode",
    bewijs: ids(...g.flatMap((l) => [l.conv, l.aandeel])),
  }));
  return {
    regel: "B-06", detector: "structuur", uitkomst: rood ? "rood" : "oranje", label, toelichting: `${toelichting}.`,
    bewijs: [...new Set(ids(...[...onder, ...pmaxBundels.flat()].flatMap((l) => [l.conv, l.aandeel]), ...labelKlein.map((l) => l.conv)))], zekerheid: opts.strategieen ? "hoog" : "middel", campagnes: [...onder, ...pmaxBundels.flat()].map((l) => l.naam),
    gevolgen: { ...geenGevolgen(), verboden: ["geen_samenvoegen_zonder_voorwaarde"], vragen: labelVragen, kandidaatActies },
  };
}

// ── C13: overlap en naam tegen inhoud ───────────────────────────────────────

const FUNNEL = /\b(TOF|MOF|BOF)\b/i;

interface Paar { a: string; b: string; termen: Array<{ term: string; kosten: number }>; funnel: boolean; merk: string[] }

/**
 * C13 (R18, B-05). Zoektermen met kosten in meer dan één Search-campagne in de focusmaand, per paar
 * campagnes. Een paar met TOF en BOF (of MOF) in de naam dat dezelfde termen krijgt, maakt de naam niet
 * waar: de splitsing is dan eerder merk tegen model dan funnel (de specialist: telkens hetzelfde merk).
 * Uitkomst: een observatie met een vraag; een actie (routeren met een exacte uitsluiting) pas boven
 * DREMPELS.overlapRouterenMinAandeel van de zoektermkosten in Search. Nooit een bedrag aan
 * "kannibalisatie" (B-05). Null als er minder dan twee Search-campagnes met zoektermen zijn.
 */
export function diagnoseOverlap(blad: FeitenBlad, opts: { wanneer: string }): Concept | null {
  const focus = blad.focusMaand;
  const termFeiten = blad.feiten.filter((f) => f.niveau === "zoekterm" && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && f.periode === focus && f.campagne
    && (blad.campagneTypes?.get(f.campagne) ?? "").toUpperCase() === "SEARCH");
  const search = new Set(termFeiten.map((f) => f.campagne as string));
  if (search.size < 2) return null;
  if (blad.afgekapt.zoekterm) {
    return nietBeoordeeld("overlap", "B-05", "overlap tussen Search-campagnes niet te beoordelen", "De zoektermen zijn niet volledig geladen: welke termen in meer dan één campagne staan, is niet te zeggen.");
  }
  const aandeel = accountFeit(blad, BASIS_OVERLAP);
  const aantal = accountFeit(blad, BASIS_OVERLAP_TERMEN);
  const perTerm = new Map<string, Map<string, number>>();
  for (const f of termFeiten) {
    if (!(f.waarde > 0)) continue;
    const m = perTerm.get(f.naam) ?? new Map<string, number>();
    m.set(f.campagne as string, (m.get(f.campagne as string) ?? 0) + f.waarde);
    perTerm.set(f.naam, m);
  }
  const paren = new Map<string, Paar>();
  // TOF vóór MOF vóór BOF: "TOF tegen BOF" leest als de trechter.
  const fase = (naam: string) => ({ TOF: 0, MOF: 1, BOF: 2 } as Record<string, number>)[FUNNEL.exec(naam)?.[1]?.toUpperCase() ?? ""] ?? 3;
  for (const [term, m] of perTerm) {
    const campagnes = [...m.keys()].sort((x, y) => fase(x) - fase(y) || x.localeCompare(y));
    if (campagnes.length < 2) continue;
    const kosten = [...m.values()].reduce((a, b) => a + b, 0);
    for (let i = 0; i < campagnes.length; i++) {
      for (let j = i + 1; j < campagnes.length; j++) {
        const [a, b] = [campagnes[i], campagnes[j]];
        const k = `${a}\u0001${b}`;
        const fa = FUNNEL.exec(a)?.[1]?.toUpperCase(), fb = FUNNEL.exec(b)?.[1]?.toUpperCase();
        const gedeeld = [...themaWoorden(a)].filter((w) => themaWoorden(b).has(w));
        const p = paren.get(k) ?? { a, b, termen: [], funnel: !!fa && !!fb && fa !== fb, merk: gedeeld };
        p.termen.push({ term, kosten });
        paren.set(k, p);
      }
    }
  }
  const paarKosten = (p: Paar) => p.termen.reduce((s, t) => s + t.kosten, 0);
  const alleParen = [...paren.values()].sort((x, y) => Number(y.funnel) - Number(x.funnel) || paarKosten(y) - paarKosten(x));
  // Een paar telt pas met genoeg gedeelde termen en genoeg kosten erop: één term van een paar cent is toeval.
  const searchKosten = termFeiten.reduce((a, f) => a + (f.waarde > 0 ? f.waarde : 0), 0);
  const lijst = alleParen.filter((p) => p.termen.length >= DREMPELS.overlapPaarMinTermen && searchKosten > 0 && (paarKosten(p) / searchKosten) * 100 >= DREMPELS.overlapPaarMinAandeel);
  const funnelParen = lijst.filter((p) => p.funnel);
  const routeren = !!aandeel && aandeel.waarde >= DREMPELS.overlapRouterenMinAandeel;
  // Zonder zoektermkosten in Search is er niets om te overlappen.
  if (!aandeel) return null;
  if (alleParen.length === 0) {
    return {
      regel: "B-05", detector: "overlap", uitkomst: "groen", label: "geen zoektermen met kosten in meer dan één Search-campagne",
      toelichting: `In de focusmaand kwam geen zoekterm met kosten in twee Search-campagnes voor (${v(aandeel)}).`, bewijs: ids(aandeel, aantal), zekerheid: "middel", gevolgen: geenGevolgen(),
    };
  }
  const paarTekst = (p: Paar) => {
    const merk = p.merk.length > 0 && p.termen.every((t) => p.merk.some((w) => t.term.split(/[^\p{L}\p{N}]+/u).includes(w)));
    const voorbeelden = [...p.termen].sort((x, y) => y.kosten - x.kosten).slice(0, 3).map((t) => q(t.term));
    const fa = FUNNEL.exec(p.a)?.[1]?.toUpperCase(), fb = FUNNEL.exec(p.b)?.[1]?.toUpperCase();
    return `${q(p.a)} en ${q(p.b)}${p.funnel ? ` (${fa} tegen ${fb})` : ""}: termen als ${opsomming(voorbeelden)}${merk ? `, telkens met ${p.merk.length === 1 ? "het merk" : "de woorden"} ${opsomming(p.merk.map(q))} uit beide namen` : ""}`;
  };
  const toon = (funnelParen.length > 0 ? funnelParen : lijst.length > 0 ? lijst : alleParen).slice(0, 3);
  const uitkomst = routeren || funnelParen.length > 0 ? "oranje" : "groen";
  const label = funnelParen.length > 0
    ? `naam tegen inhoud: campagnes met een trechterfase in de naam krijgen dezelfde zoektermen${routeren ? "; de overlap is groot genoeg om te routeren" : ""}`
    : routeren ? "zoektermen in meer dan één Search-campagne boven de grens: routeren"
      : lijst.length === 0 ? "weinig overlap tussen Search-campagnes: geen paar met meer dan een enkele gedeelde term" : "weinig overlap tussen Search-campagnes";
  const gevolgen = geenGevolgen();
  gevolgen.verboden.push("geen_kannibalisatiebedrag");
  if (funnelParen.length > 0) {
    const p = funnelParen[0];
    gevolgen.vragen.push(`Wat is het bedoelde verschil tussen ${q(p.a)} en ${q(p.b)}: andere zoekwoorden, een andere doelgroep of een ander bod? Nu krijgen ze dezelfde zoektermen.`);
  }
  if (routeren) {
    const p = lijst[0] ?? alleParen[0];
    gevolgen.kandidaatActies.push({
      object: `${p.a} + ${p.b}`,
      ingreep: "Zoektermen routeren: een term die in twee Search-campagnes kosten maakt, met een exacte uitsluiting naar één campagne sturen (exact gaat voor)",
      waarom: "Een groot deel van de zoektermkosten in Search gaat naar termen die in meer dan één campagne staan",
      verwachtEffect: "Elke term in één campagne: cijfers per campagne zijn weer te lezen; geen bedrag te noemen",
      risico: "Een uitsluiting op de verkeerde campagne haalt een term weg die daar converteerde: per term nalopen",
      wanneer: opts.wanneer,
      laag: "hygiene",
      waaromNuZo: "Onbekend: waarom de campagnes dezelfde zoekwoorden of matchtypes hebben; zie de vraag naar het verschil",
      conflicten: ["Raakt de zoekwoorden van beide campagnes: niet in dezelfde twee weken als een bod- of zoekwoordwijziging daar"],
      bijSucces: "Elke zoekterm in één campagne, met een eigen bod en een eigen advertentie",
      bijMislukking: "De uitsluiting weghalen; de term komt dan terug in beide campagnes",
      bewijs: ids(aandeel, aantal),
    });
  }
  return {
    regel: "B-05", detector: "overlap", uitkomst, label,
    toelichting: `Op termen in meer dan één Search-campagne ${v(aandeel)}${aantal ? ` (${v(aantal)})` : ""}. ${toon.map(paarTekst).join("; ")}.${funnelParen.length > 0 ? " De naam belooft een fase in de trechter; de zoektermen zijn dezelfde. Een observatie met een vraag, geen bedrag." : ""}`,
    bewijs: ids(aandeel, aantal), zekerheid: "middel", campagnes: [...new Set(toon.flatMap((p) => [p.a, p.b]))], gevolgen,
  };
}

// ── C13: de naam als claim (R18) ────────────────────────────────────────────

const REMARKETING_NAAM = /\bremarketing\w*|\bretarget\w*/i;
// Een lijst van eigen bezoekers, kijkers, kopers of klanten: daar hoort remarketing het geld aan te geven.
const REMARKETINGLIJST = /visitors?|bezoekers?|viewers?|bekeken|\bcart\b|winkelwagen|winkelmand|checkout|purchas\w*|kopers?|buyers?|customers?|klanten\w*|abandon\w*|converters?|remarketing|retarget\w*|\busers?\b|gebruikers?|subscribers?|nieuwsbrief|customer match|website|app users?/i;
// Een naam die hoge conversie belooft.
const CLAIM_HOGE_CONVERSIE = /\bhigh[\s.-]*conv\w*|\bhoge\s+conversie\w*|\bbest[\s-]*(?:sellers?|performers?)\b|\bbestsellers?\b|\btop[\s-]*performers?\b|\bwinners?\b/i;

/**
 * C13 (R18): de naam van een campagne is een claim. Twee toetsen naast de overlap van TOF en BOF
 * (diagnoseOverlap), review C-b punt 8:
 *   - een remarketingnaam tegen de lijst die het geld krijgt: minstens DREMPELS.naamRemarketingMinAandeelAnders
 *     van de doelgroepkosten op lijsten die geen bezoekers- of klantenlijst zijn (de specialist: "Audience
 *     doet wat anders dan de campagne naam zegt"). Rijen zonder lijstnaam tellen niet: wat niet te herleiden
 *     is, is onbekend, niet "anders".
 *   - een naam die hoge conversie belooft ("High Conv.") tegen de conversieratio van de focusmaand: lager dan
 *     het account, dan maakt de naam het niet waar.
 * "Catch non-brand" toetst A-14 al (staat aan, doet niet mee; diagnoseBudget). Een observatie met een vraag,
 * geen actie. Null als geen naam iets claimt.
 */
export function diagnoseNaamTegenInhoud(blad: FeitenBlad): Concept | null {
  const focus = blad.focusMaand;
  const bevindingen: string[] = [];
  const vragen: string[] = [];
  const bewijs: string[] = [];
  const campagnes: string[] = [];
  const getoetst: string[] = [];
  // Remarketing in de naam, tegen de lijsten.
  const aandelen = blad.feiten.filter((f) => f.basis === BASIS_DOELGROEP_AANDEEL && f.niveau === "doelgroep" && f.periode === focus && f.campagne && REMARKETING_NAAM.test(f.campagne));
  for (const c of [...new Set(aandelen.map((f) => f.campagne as string))]) {
    if (!getoetst.includes("remarketing")) getoetst.push("remarketing");
    const anders = aandelen.filter((f) => f.campagne === c && !REMARKETINGLIJST.test(f.naam));
    const aandeel = anders.reduce((a, f) => a + f.waarde, 0);
    if (aandeel < DREMPELS.naamRemarketingMinAandeelAnders) continue;
    const top = [...anders].sort((a, b) => b.waarde - a.waarde).slice(0, 3);
    bevindingen.push(`${q(c)} heet remarketing, maar het geld gaat vooral naar lijsten die geen bezoekers of klanten zijn: ${top.map((f) => `${q(f.naam)} ${v(f)}`).join(", ")}`);
    vragen.push(`${q(c)} heet remarketing, maar de meeste kosten gaan naar ${opsomming(top.map((f) => q(f.naam)))}. Is dat de bedoeling (prospectie), of hoort de campagne op eigen bezoekers te draaien?`);
    bewijs.push(...ids(...top));
    campagnes.push(c);
  }
  // Hoge conversie in de naam, tegen de conversieratio.
  const cvr = (niveau: "account" | "campagne", naam: string) =>
    blad.feiten.find((f) => f.niveau === niveau && f.naam === naam && f.metriek === "cvr" && f.relatie === "waarde" && f.periode === focus && !f.basis && !f.campagne) ?? null;
  const accountCvr = cvr("account", "account");
  const claimers = [...new Set(blad.feiten.filter((f) => f.niveau === "campagne" && f.periode === focus && CLAIM_HOGE_CONVERSIE.test(f.naam)).map((f) => f.naam))];
  for (const c of claimers) {
    const eigen = cvr("campagne", c);
    if (!eigen || !accountCvr) continue;
    if (!getoetst.includes("conversie")) getoetst.push("conversie");
    if (eigen.waarde >= accountCvr.waarde) continue;
    bevindingen.push(`${q(c)} belooft hoge conversie in de naam, maar de conversieratio ${v(eigen)} ligt onder die van het account ${v(accountCvr)}`);
    vragen.push(`Waar staat de naam ${q(c)} voor: de zoekwoorden die ooit het best converteerden, of een doel? Nu converteert hij onder het account.`);
    bewijs.push(...ids(eigen, accountCvr));
    campagnes.push(c);
  }
  if (getoetst.length === 0) return null;
  if (bevindingen.length === 0) {
    return {
      regel: "R18", detector: "overlap", uitkomst: "groen", label: "naam tegen inhoud: de namen die iets beloven, maken het waar",
      toelichting: `${[
        getoetst.includes("remarketing") ? "Remarketing in de naam draait vooral op bezoekers- of klantenlijsten" : "",
        getoetst.includes("conversie") ? "een naam met hoge conversie converteert niet onder het account" : "",
      ].filter(Boolean).join("; ").replace(/^./, (c) => c.toUpperCase())}.`, bewijs: [], zekerheid: "middel", gevolgen: geenGevolgen(),
    };
  }
  return {
    regel: "R18", detector: "overlap", uitkomst: "oranje", label: "naam tegen inhoud: een campagnenaam belooft iets wat de cijfers niet laten zien",
    toelichting: `${bevindingen.join("; ")}. Een observatie met een vraag, geen actie.`,
    bewijs: [...new Set(bewijs)], zekerheid: "middel", campagnes, gevolgen: { ...geenGevolgen(), vragen },
  };
}

// ── C3: remarketing-opbouw ───────────────────────────────────────────────────

// Een brede lijst: alle bezoekers of gebruikers, zonder product of gedrag.
const BREDE_LIJST = /\b(?:all|alle)\s+(?:website\s+)?(?:visitors|users|bezoekers|gebruikers)\b/i;
// Een lijst met productkijkers of winkelwagens (de dynamische kant). "Viewers" alleen zonder video of kanaal:
// "YouTube video viewers" zijn geen productkijkers (review C-b, punt 7). Niet alleen met "product" of
// "categorie" erbij: de categorielijst van de specialist heet "Sofa and sectional viewers 30d".
const PRODUCTLIJST = /\bproduct\w*|\bcategor\w*|\bviewers?\b|\bbekeken\b|\bwinkelwagen\w*|\bwinkelmand\w*|\bcart\b|\bcheckout\b/i;
const VIDEOLIJST = /\bvideo\w*|\byoutube\b|\bchannel\b|\bkanaal\w*|\bsubscribers?\b|\babonnees?\b/i;
const isProductlijst = (naam: string) => PRODUCTLIJST.test(naam) && !VIDEOLIJST.test(naam);

// Eigenaar, vraag 22 (10 dec 2026): een match rate van minimaal 60% voor goede dynamische remarketing. De match rate wordt
// niet gesynct: daarom een vraag met de lat erin, geen oordeel.
export const REMARKETING_VRAAG_FEED = `Is de productfeed gekoppeld aan de remarketingcampagne (dynamische remarketing), en hoe hoog is de match rate van de product-id's? Voor goede dynamische remarketing is minimaal ${DREMPELS.matchRateMin}% nodig.`;
/** De feedvraag als de campagnestand zegt dat de productfeed gekoppeld is: alleen de match rate staat niet in de data. */
export const REMARKETING_VRAAG_MATCHRATE = `Hoe hoog is de match rate van de product-id's van de gekoppelde productfeed? Voor goede dynamische remarketing is minimaal ${DREMPELS.matchRateMin}% nodig.`;
/** De feedvraag als de campagnestand zegt dat er GEEN productfeed gekoppeld is (niet dynamisch). */
export const REMARKETING_VRAAG_GEEN_FEED = `Aan de remarketingcampagne is geen productfeed gekoppeld (niet dynamisch): is dat een bewuste keuze? Voor goede dynamische remarketing is daarna een match rate van minimaal ${DREMPELS.matchRateMin}% nodig.`;

/** De feedkoppeling van een campagne zoals de detector hem leest (FeedKoppeling uit bronnen-laden.ts). */
export interface FeedStand { campagne: string; merchantId: string | null }

/**
 * Wat de campagnestand (ads_campaign_metadata, shopping_merchant_id) zegt over de remarketingcampagnes: welke dynamisch zijn
 * (productfeed gekoppeld), welke niet, en welke de stand niet kent. Null zonder stand (niet gelezen, of migratie 135 niet
 * gedraaid): dan is het onbekend. Jury 12 december 2026: "of de campagne dynamisch is ... staat niet in de data" terwijl
 * het er stond.
 */
export function feedStandVoor(campagnes: readonly string[], feed: readonly FeedStand[] | null | undefined): { gekoppeld: string[]; zonder: string[]; onbekend: string[] } | null {
  if (!feed) return null;
  const per = new Map<string, FeedStand>();
  for (const f of feed) if (f.campagne && !per.has(f.campagne)) per.set(f.campagne, f);
  const gekoppeld: string[] = [], zonder: string[] = [], onbekend: string[] = [];
  for (const c of campagnes) {
    const f = per.get(c);
    if (!f) onbekend.push(c);
    else if (f.merchantId) gekoppeld.push(c);
    else zonder.push(c);
  }
  return { gekoppeld, zonder, onbekend };
}

/** Eigenaar, vraag 22: kopers uitsluiten. Uitsluitingen van doelgroepen worden niet gesynct, dus altijd ook de vraag. */
export const REMARKETING_VRAAG_KOPERS = "Zijn kopers (de lijst met conversies of klanten) uitgesloten in de remarketingcampagnes?";
/** Eigenaar, vraag 22: de langste lijst hoort op de aankoopcyclus; die is niet bekend. */
export const REMARKETING_VRAAG_CYCLUS = "Hoe lang duurt het gemiddeld van het eerste bezoek tot de aankoop (de aankoopcyclus)? Daarop hoort de langste remarketinglijst.";
export const REMARKETING_LIJSTEN_OBJECT = "Remarketinglijsten (account)";

/**
 * Eigenaar, vraag 22 (10 dec 2026): lijsten langer dan 30 dagen houden. De open remarketinglijsten die verkeer hadden in
 * een campagne (getarget, markeerGetargeteLijsten) en een lidmaatschap van hooguit DREMPELS.remarketingStandaardLooptijd
 * dagen (ads_user_lists.membership_life_span, migratie 135). Null als dat niet gemeten is (geen lijsten, geen looptijd of
 * geen lijst-id in de doelgroeprijen): dan zegt de code niets. Puur.
 */
export function korteLijsten(lijsten: readonly Record<string, unknown>[] | null | undefined): string[] | null {
  if (!lijsten || lijsten.length === 0 || !lijsten.some((r) => typeof r.getarget === "boolean")) return null;
  const s = (x: unknown) => String(x ?? "").trim();
  const open = lijsten.filter((r) => /^(REMARKETING|RULE_BASED|LOGICAL)$/.test(s(r.type).toUpperCase()) && s(r.membership_status).toUpperCase() !== "CLOSED");
  const metLooptijd = open.filter((r) => typeof r.membership_life_span === "number" && (r.membership_life_span as number) > 0);
  if (metLooptijd.length === 0) return null;
  const getarget = metLooptijd.filter((r) => r.getarget === true);
  // Draait er al een getargete lijst die langer is dan de standaard, dan is de staffel er: niets te doen.
  if (getarget.some((r) => (r.membership_life_span as number) > DREMPELS.remarketingStandaardLooptijd)) return [];
  return getarget.filter((r) => (r.membership_life_span as number) <= DREMPELS.remarketingStandaardLooptijd).map((r) => s(r.name)).filter(Boolean);
}

/** Vraag 22: naast de lijsten van 30 dagen langere lijsten, tot de aankoopcyclus. Kost niets en stuurt niet (2.4): nu. */
export function langereLijstenActie(namen: readonly string[]): KandidaatActie {
  return {
    object: REMARKETING_LIJSTEN_OBJECT,
    ingreep: `Naast de lijsten van ${DREMPELS.remarketingStandaardLooptijd} dagen langere remarketinglijsten aanmaken, tot de aankoopcyclus (Google Ads staat tot ${DREMPELS.remarketingMaxLooptijd} dagen toe)`,
    waarom: `De getargete lijsten (${namen.slice(0, 3).map(q).join(", ")}) houden een bezoeker hooguit ${DREMPELS.remarketingStandaardLooptijd} dagen vast; wie later koopt, valt eruit`,
    verwachtEffect: "Bezoekers blijven bereikbaar tot ze kopen; geen bedrag te noemen",
    risico: "Laag: een lijst aanmaken kost niets en stuurt het bieden niet",
    wanneer: "nu (kost niets en stuurt niet op conversies)",
    laag: "doelgroepen",
    waaromNuZo: "Onbekend: de aankoopcyclus van de klant; zie de vraag",
    conflicten: [],
    bijSucces: "Een staffel van lijsten (30 dagen en langer) waarmee de remarketing ook latere kopers bereikt",
    bijMislukking: "De langere lijsten blijven ongebruikt staan; geen schade",
    bewijs: [],
    wie: "Bureau",
  };
}

/** Vraag 22: kopers uitsluiten. Niet gesynct, dus een kandidaat met de vraag of het al zo is. Kost niets: nu. */
export function kopersUitsluitenActie(campagne: string, bewijs: string[]): KandidaatActie {
  return {
    object: campagne,
    ingreep: "Kopers uitsluiten in de remarketing (de lijst met conversies of klanten als uitsluiting), als dat nog niet zo is",
    waarom: "Wie net kocht, hoeft dezelfde advertentie niet meer te zien",
    verwachtEffect: "Minder kosten aan bezoekers die al kochten; geen bedrag te noemen",
    risico: "Laag: een uitsluiting van een doelgroep stuurt het bieden niet",
    wanneer: "nu (kost niets en stuurt niet op conversies)",
    laag: "doelgroepen",
    waaromNuZo: "Onbekend: uitsluitingen van doelgroepen worden niet gesynct; zie de vraag",
    conflicten: [],
    bijSucces: "Remarketing die alleen nog bezoekers bereikt die niet kochten",
    bijMislukking: "De uitsluiting weghalen; geen schade",
    bewijs,
    wie: "Bureau",
  };
}

/**
 * L-07 met de bewijslat (eigenaar, vraag 5, keuze B): remarketing afschalen alleen met bewijs dat het geld kost en niets
 * oplevert (bewijsPost, soort remarketing: minstens DREMPELS.bewijsRemarketingMinMaanden maanden met kosten), over de
 * laatste maanden t/m de focusmaand. Een afspraak gaat voor (pasAfsprakenToe haalt de kandidaat dan weg). Null zonder
 * bewijs: dan volgen, geen kandidaat. Puur.
 */
export function remarketingAfschalen(blad: FeitenBlad, campagne: string, opts: { tellingRood: boolean }): KandidaatActie | null {
  const maanden = Array.from({ length: DREMPELS.bewijsRemarketingMinMaanden }, (_, i) => maandPlus(blad.focusMaand, -i));
  const rij = (metriek: string, m: string) => blad.feiten.find((f) => f.niveau === "campagne" && f.naam === campagne && f.metriek === metriek && f.relatie === "waarde" && !f.basis && f.periode === m) ?? null;
  const kosten = maanden.map((m) => rij("kosten", m));
  const conv = maanden.map((m) => rij("conversies", m));
  const metKosten = kosten.filter((f) => !!f && f.waarde > 0).length;
  const ref = referentieCpa(blad);
  const toets = bewijsPost({
    soort: "remarketing", kosten: kosten.reduce((x, f) => x + (f?.waarde ?? 0), 0), conversies: conv.reduce((x, f) => x + (f?.waarde ?? 0), 0),
    referentieCpa: ref?.waarde ?? null, tellingRood: opts.tellingRood, maanden: metKosten,
  });
  if (toets.oordeel !== "bewijs") return null;
  return {
    object: campagne,
    ingreep: `Het budget van ${q(campagne)} afschalen`,
    waarom: `Over ${DREMPELS.bewijsRemarketingMinMaanden} maanden kost de campagne meer dan toeval verklaart tegen de referentie-CPA zonder dat er conversies tegenover staan`,
    verwachtEffect: "Minder kosten zonder opbrengst; geen bedrag te noemen",
    risico: "Middel: remarketing levert soms later of via een ander kanaal op; daarom alleen op bewijs over meerdere maanden",
    wanneer: "deze maand",
    laag: "bijsturing",
    waaromNuZo: `Bewijs (vraag 5): de kans op zo weinig conversies bij de referentie-CPA is kleiner dan ${Math.round(DREMPELS.bewijsMaxKans * 100)}%`,
    conflicten: ["Afschalen staat nooit alleen: de opbouw van de lijsten blijft (C3)"],
    bijSucces: "Het geld gaat naar waar het wel oplevert",
    bijMislukking: "Het budget terugzetten",
    bewijs: ids(...kosten, ...conv, ref?.feit),
  };
}
export const REMARKETING_VRAAG_RLSA = "Staan er remarketinglijsten op de Search-campagnes (RLSA), als observatie of met een bod?";

/**
 * C3 (R13, F11; L-07). Een remarketingcampagne (Demand Gen of Display, of "remarketing" in de naam) met
 * minstens DREMPELS.remarketingBreedMinAandeel van haar doelgroepkosten op één brede lijst ("All
 * visitors") is te smal opgezet; lijsten met productkijkers of winkelwagens onder
 * DREMPELS.remarketingProductlijstMaxAandeel hebben geen bereik. Wat niet gesynct wordt (de feedkoppeling,
 * de match rate, RLSA op Search), is een vraag. De kandidaat bouwt OP; L-07 (afbouwen) blijft, maar
 * pauzeren is nooit de enige remarketingactie (het format voegt de opbouw dan toe). Null zonder
 * remarketingcampagne met doelgroepcijfers.
 */
export function diagnoseRemarketing(blad: FeitenBlad, opts: { strategieen: readonly CampagneStrategie[] | null | undefined; metingRood: boolean; metingGroen: boolean; wanneer: string; lijsten?: readonly Record<string, unknown>[] | null; tellingRood?: boolean; feed?: readonly FeedStand[] | null }): Concept | null {
  // Pakket 1 (migratie 135, detectoren-sync-stand.ts): de doelgroeplijsten onder de minimale grootte van Google Ads,
  // GEMETEN (ads_user_lists), naast "zonder bereik" uit het kostenaandeel. Null: niet gemeten, de tekst zoals voorheen.
  const klein = kleineLijsten(blad, opts.lijsten);
  const focus = blad.focusMaand;
  const isRemarketing = (naam: string) => REMARKETING_NAAM.test(naam) || /^(?:DEMAND_GEN|DISPLAY)$/.test(typeVan(blad, opts.strategieen, naam));
  const aandelen = blad.feiten.filter((f) => f.basis === BASIS_DOELGROEP_AANDEEL && f.niveau === "doelgroep" && f.periode === focus && f.campagne && isRemarketing(f.campagne));
  const campagnes = [...new Set(aandelen.map((f) => f.campagne as string))];
  if (campagnes.length === 0) return null;
  if (blad.afgekapt.doelgroep) {
    return nietBeoordeeld("remarketing", "R13", "opbouw van remarketing niet te beoordelen", "De doelgroepen zijn niet volledig geladen: welk deel op een brede lijst staat, is niet te zeggen.");
  }
  const perCampagne = campagnes.map((c) => {
    const lijst = aandelen.filter((f) => f.campagne === c);
    const breed = lijst.filter((f) => BREDE_LIJST.test(f.naam) && f.waarde >= DREMPELS.remarketingBreedMinAandeel);
    // "Zonder bereik" is een opzet-probleem pas als ALLE productlijsten onder de grens zitten, of naast een
    // brede lijst die vrijwel alles krijgt. Eén kleine lijst naast lijsten met bereik is een gezonde opzet
    // (review C-b, punt 7: 40% alle bezoekers, 50% winkelwagen en één lijst op 3% is niet "te smal").
    const product = lijst.filter((f) => !BREDE_LIJST.test(f.naam) && isProductlijst(f.naam));
    const klein = product.filter((f) => f.waarde < DREMPELS.remarketingProductlijstMaxAandeel);
    const zonderBereik = breed.length > 0 || (product.length > 0 && klein.length === product.length) ? klein : [];
    return { campagne: c, breed, zonderBereik };
  });
  const smal = perCampagne.filter((p) => p.breed.length > 0 || p.zonderBereik.length > 0);
  // De gemiddelde productprijs (8b), of de omzet per conversie alleen bij een groene meting.
  const orderwaarde = bruikbareAov(blad, opts.metingGroen);
  const duur = !!orderwaarde && orderwaarde.waarde >= DREMPELS.remarketingDureOrderwaarde;
  const searchZonderDoelgroep = [...(blad.campagneTypes ?? new Map<string, string>()).entries()].some(([naam, type]) => type.toUpperCase() === "SEARCH"
    && !blad.feiten.some((f) => f.niveau === "doelgroep" && f.campagne === naam));
  const rlsa = searchZonderDoelgroep ? "; of er RLSA op de Search-campagnes draait, is niet te zien (geen doelgroepcijfers daar)" : "";
  // De feedkoppeling staat in de campagnestand (ads_campaign_metadata): dynamisch of niet is gemeten, de match rate niet.
  const feedStand = feedStandVoor(campagnes, opts.feed);
  const feedZin = feedStand
    ? [
      feedStand.gekoppeld.length > 0 ? `Dynamisch (productfeed gekoppeld, uit de campagnestand): ${feedStand.gekoppeld.map(q).join(", ")}.` : "",
      feedStand.zonder.length > 0 ? `Zonder productfeed (niet dynamisch, uit de campagnestand): ${feedStand.zonder.map(q).join(", ")}.` : "",
      feedStand.onbekend.length > 0 ? `Niet in de campagnestand, dus of die dynamisch is onbekend: ${feedStand.onbekend.map(q).join(", ")}.` : "",
      `De match rate van de product-id's staat niet in de data${rlsa}.`,
    ].filter(Boolean).join(" ")
    : `Of de campagne dynamisch is (de productfeed gekoppeld) en de match rate van de product-id's staan niet in de data${rlsa}.`;
  const nietTeZien = `${feedZin}${klein ? ` ${klein.tekst}` : ""}`;
  // Alleen de vraag die de data niet beantwoordt: met een bekende stand niet meer "is de feed gekoppeld?".
  const feedVragen = !feedStand || feedStand.onbekend.length > 0 ? [REMARKETING_VRAAG_FEED]
    : [...(feedStand.gekoppeld.length > 0 ? [REMARKETING_VRAAG_MATCHRATE] : []), ...(feedStand.zonder.length > 0 ? [REMARKETING_VRAAG_GEEN_FEED] : [])];
  // Eigenaar, vraag 22 (10 dec 2026): lijsten langer dan 30 dagen (gemeten looptijd), kopers uitsluiten (vraag, niet
  // gesynct), match rate >= 60% (in de feedvraag). En L-07 alleen met bewijs over twee maanden (vraag 5).
  const kort = korteLijsten(opts.lijsten);
  const langer = kort && kort.length > 0 ? langereLijstenActie(kort) : null;
  const afschalen = campagnes.map((c) => remarketingAfschalen(blad, c, { tellingRood: !!opts.tellingRood })).filter((k): k is KandidaatActie => !!k);
  const vragen = [...feedVragen, ...(searchZonderDoelgroep ? [REMARKETING_VRAAG_RLSA] : []), REMARKETING_VRAAG_KOPERS, ...(langer ? [REMARKETING_VRAAG_CYCLUS] : [])];
  const extra = (bewijs: string[]): KandidaatActie[] => [
    ...(langer ? [langer, kopersUitsluitenActie(campagnes[0], bewijs)] : []),
    ...afschalen,
  ];
  const kortTekst = langer ? ` Getargete remarketinglijsten met een looptijd van hooguit ${DREMPELS.remarketingStandaardLooptijd} dagen (gemeten): ${kort!.slice(0, 5).map(q).join(", ")}.` : "";
  if (smal.length === 0) {
    return {
      regel: "R13", detector: "remarketing", uitkomst: "groen", label: "remarketing gebruikt meer dan één lijst met bereik",
      toelichting: `${campagnes.map(q).join(", ")}: geen brede lijst boven de grens en geen productlijst zonder bereik. ${nietTeZien}${kortTekst}`,
      bewijs: [...ids(...aandelen).slice(0, 6), ...(klein?.bewijs ?? [])], zekerheid: "middel", campagnes,
      gevolgen: { ...geenGevolgen(), vragen, kandidaatActies: extra(ids(...aandelen).slice(0, 6)) },
    };
  }
  const eerste = smal[0];
  const bewijs = [...ids(...smal.flatMap((p) => [...p.breed, ...p.zonderBereik]), orderwaarde), ...(klein?.bewijs ?? [])];
  const toelichting = [
    ...smal.map((p) => `${q(p.campagne)}: ${[
      p.breed.length > 0 ? `${p.breed.map((f) => `${q(f.naam)} ${v(f)}`).join(", ")}` : "",
      p.zonderBereik.length > 0 ? `lijsten met productkijkers zonder bereik: ${p.zonderBereik.map((f) => `${q(f.naam)} ${v(f)}`).join(", ")}` : "",
    ].filter(Boolean).join("; ")}`),
  ].join(". ");
  const label = `remarketing te smal opgezet: ${[
    smal.some((p) => p.breed.length > 0) ? "vrijwel alles op één brede lijst" : "",
    smal.some((p) => p.zonderBereik.length > 0) ? "lijsten met productkijkers zonder bereik" : "",
  ].filter(Boolean).join(", ")}; opbouwen, niet alleen afbouwen`;
  // Eigenaar, vraag 6 (10 dec 2026), keuze B: wat niets kost en niet op conversies stuurt, mag NU (lijsten aanmaken,
  // RLSA-lijsten op observatie, de feed klaarzetten voor dynamisch); extra budget en een uitgebreide of dynamische
  // campagne wachten bij een rode meting op de meetfix (wachtOpMeetfix), wel voorbereid. Was: één actie "zodra de
  // meting groen is" voor alles.
  const uitbreiding = "Remarketing uitbreiden: dynamische advertenties aanzetten met de productfeed en budget erbij voor de nieuwe lijsten";
  const kandidaat: KandidaatActie = {
    object: eerste.campagne,
    ingreep: opts.metingRood
      ? "Remarketing opbouwen, nu wat niets kost: lijsten met productkijkers en winkelwagens aanmaken naast de brede lijst, RLSA-lijsten op de Search-campagnes op observatie, en de productfeed klaarzetten voor dynamisch"
      : "Remarketing opbouwen: lijsten met productkijkers en winkelwagens met bereik naast de brede lijst, dynamisch met de productfeed, en RLSA op de Search-campagnes overwegen",
    waarom: duur ? "Vrijwel alles gaat naar één brede lijst, terwijl dure producten niet na één klik worden gekocht" : "Vrijwel alles gaat naar één brede lijst; bezoekers die een product bekeken, krijgen niets eigens",
    verwachtEffect: "Meer terugkerende bezoekers die kopen, met advertenties van het product dat ze bekeken; geen bedrag te noemen",
    risico: "Een bredere of dynamische opzet optimaliseert op de kolom Conversies: met een onbetrouwbare meting op de verkeerde conversies",
    wanneer: opts.metingRood ? "nu (kost niets en stuurt niet op conversies)" : opts.wanneer,
    laag: "doelgroepen",
    waaromNuZo: "Onbekend: of de brede lijst een bewuste keuze is of de productlijsten te klein zijn om te leveren; zie de vraag over de productfeed",
    conflicten: [
      "Botst met afschalen of pauzeren van dezelfde campagne (L-07): kies één richting; bij dure producten eerst opbouwen",
      ...(opts.metingRood ? ["Botst met de meetfix: niet uitbreiden voordat de meting groen is"] : []),
    ],
    bijSucces: "Remarketing die bezoekers terugbrengt op het product dat ze bekeken, en Search-bezoekers die terugkomen een eigen bod",
    bijMislukking: "De nieuwe lijsten en de feedkoppeling weer uitzetten; de brede lijst blijft draaien, de schade is het testbudget",
    bewijs,
    wie: "Bureau, met de klant",
  };
  return {
    regel: "R13", detector: "remarketing", uitkomst: "oranje", label,
    toelichting: `${toelichting}.${duur ? ` Gemiddelde productprijs ${v(orderwaarde)}: dure producten koop je niet na één klik.` : ""} ${nietTeZien}${kortTekst}`,
    bewijs, zekerheid: duur ? "hoog" : "middel", campagnes: smal.map((p) => p.campagne),
    gevolgen: {
      ...geenGevolgen(), verplicht: ["remarketing_niet_alleen_afbouwen"], vragen,
      kandidaatActies: opts.metingRood ? [
        { ...kandidaat, risico: "Laag: lijsten en observatie kosten niets en sturen het bieden niet", conflicten: kandidaat.conflicten.filter((c) => !/meetfix/.test(c)) },
        {
          ...kandidaat,
          ingreep: uitbreiding,
          verwachtEffect: "Advertenties van het bekeken product voor terugkerende bezoekers; geen bedrag te noemen",
          wanneer: wachtOpMeetfix(uitbreiding, true) ?? "na de meetfix; nu voorbereiden",
          bijMislukking: "De dynamische advertenties uitzetten en het budget terug; de lijsten blijven staan",
        },
        ...(langer ? [langer] : []), kopersUitsluitenActie(eerste.campagne, bewijs), ...afschalen,
      ] : [kandidaat, ...(langer ? [langer] : []), kopersUitsluitenActie(eerste.campagne, bewijs), ...afschalen],
    },
  };
}

// ── C4: de uitsluitingen ─────────────────────────────────────────────────────

export const UITSLUITINGEN_OBJECT = "Uitsluitingen (account)";

/**
 * C4 (R15, B-05). De inventaris uit de telling (lib/analysis/uitsluitingen-telling.ts): los tegenover
 * lijsten, per matchtype, dubbel met een lijst en conflicten "na te kijken". Vanaf
 * DREMPELS.uitsluitingenLosOrdenenMin losse uitsluitingen een actie "ordenen in lijsten" in de laag
 * hygiëne, laag risico. Nooit rood: veel uitsluitingen is een bijzaak (R20), geen hoofddiagnose. Zonder
 * telling: niet beoordeeld, nooit "er zijn geen uitsluitingen".
 */
export function diagnoseUitsluitingen(blad: FeitenBlad, opts: { wanneer: string }): Concept {
  const los = accountFeit(blad, BASIS_UITSL_LOS);
  if (!los) {
    return nietBeoordeeld("uitsluitingen", "B-05", "uitsluitingen niet geteld",
      "De telling van de uitsluitingen in de actieve campagnes is niet gelukt of niet gedaan: of ze los of in lijsten staan, is onbekend.");
  }
  const perMatch = (["EXACT", "PHRASE", "BROAD"] as const).map((m) => [m, accountFeit(blad, basisUitslLosMatch(m))] as const);
  const koppelingen = accountFeit(blad, BASIS_UITSL_KOPPELINGEN);
  const aandeel = accountFeit(blad, BASIS_UITSL_LOS_AANDEEL);
  const uniekLijst = accountFeit(blad, BASIS_UITSL_UNIEK_LIJST);
  const lijsten = accountFeit(blad, BASIS_UITSL_LIJSTEN);
  const dubbel = accountFeit(blad, BASIS_UITSL_DUBBEL);
  const conflict = accountFeit(blad, BASIS_UITSL_CONFLICT);
  const MATCH_NAAM = { EXACT: "exact", PHRASE: "phrase", BROAD: "breed" } as const;
  const bewijs = ids(los, ...perMatch.map(([, f]) => f), koppelingen, aandeel, uniekLijst, lijsten, dubbel, conflict);
  // Nul gevonden is ONBEKEND, niet "er zijn geen" (T07, GO7). ads_negative_keywords wordt bij elke sync
  // helemaal vervangen: een sync die nooit liep of stil faalde, en elke terugtest (de stand is van vandaag,
  // de proxy filtert op synced_at vóór de peildatum), telt 0 (review C-b, punt 2).
  if (los.waarde === 0 && (koppelingen?.waarde ?? 0) === 0) {
    return nietBeoordeeld("uitsluitingen", "B-05", "uitsluitingen niet te beoordelen: geen gevonden",
      "Geen uitsluitingen gevonden in de actieve campagnes; of ze er niet zijn of niet gesynct, is onbekend. Plaatsingsuitsluitingen en uitsluitingen op accountniveau worden niet gesynct.");
  }
  const onbekend = !uniekLijst && !lijsten && !dubbel && !conflict;
  const toelichting = [
    `Los (campagne en advertentiegroep) ${v(los)}: ${perMatch.filter(([, f]) => f).map(([m, f]) => `${MATCH_NAAM[m]} ${v(f)}`).join(", ")}`,
    aandeel ? `dat is ${v(aandeel)}` : "",
    koppelingen ? `in gedeelde lijsten ${v(koppelingen)}${uniekLijst ? `, ${v(uniekLijst)}` : ""}${lijsten ? ` in ${v(lijsten)}` : ""}` : "",
    dubbel ? `dubbel met een lijst aan dezelfde campagne: ${v(dubbel)}` : "",
    // Een ondergrens: de functie telt alleen tegen zoekwoorden met vertoningen, en een zoekwoord dat een
    // uitsluiting volledig blokkeert, heeft er geen (datagat 5; review C-b, punt 10).
    conflict ? `na te kijken: ${v(conflict)} (ondergrens: volledig geblokkeerde zoekwoorden hebben geen vertoningen en zijn niet te zien)` : "",
    onbekend ? "uniek, het aantal lijsten, dubbelingen en conflicten met eigen zoekwoorden zijn niet geteld (alleen de tellingen per niveau en matchtype)" : "",
  ].filter(Boolean).join("; ");
  const veel = los.waarde >= DREMPELS.uitsluitingenLosOrdenenMin;
  const gevolgen = geenGevolgen();
  if (veel) {
    gevolgen.kandidaatActies.push({
      object: UITSLUITINGEN_OBJECT,
      ingreep: "Losse uitsluitingen ordenen in gedeelde lijsten per thema (merk, concurrent, irrelevant), dubbele uit de lijsten halen en de conflicten met eigen zoekwoorden nalopen; eerst lezen, niets blind opruimen",
      waarom: "Veel uitsluitingen staan los per campagne of advertentiegroep: nieuwe gaan er los bij en conflicten zijn niet te zien",
      verwachtEffect: "Overzicht: één plek voor nieuwe uitsluitingen, en conflicten met eigen zoekwoorden worden zichtbaar; geen bedrag",
      risico: "Laag, mits per lijst gecontroleerd: een uitsluiting op het verkeerde niveau kan een eigen zoekwoord blokkeren",
      wanneer: opts.wanneer,
      laag: "hygiene",
      waaromNuZo: "Onbekend: hoe de uitsluitingen zo gegroeid zijn (met de hand per zoekterm, een script, automatisch toegepaste aanbevelingen); de wijzigingsgeschiedenis gaat niet ver genoeg terug",
      conflicten: ["Raakt elke campagne: niet in dezelfde twee weken als een andere wijziging aan zoekwoorden of uitsluitingen"],
      bijSucces: "Uitsluitingen op één plek per thema, zonder dubbele en zonder conflicten met eigen zoekwoorden",
      bijMislukking: "De losse uitsluitingen blijven staan tot de lijst gekoppeld is: wat misgaat, is per lijst terug te zetten",
      bewijs,
    });
  }
  return {
    regel: "B-05", detector: "uitsluitingen", uitkomst: veel ? "oranje" : "groen",
    label: veel ? "veel losse uitsluitingen buiten gedeelde lijsten: ordenen in lijsten (opruimwerk met laag risico, geen hoofdzaak)" : "uitsluitingen overzichtelijk: weinig losse buiten lijsten",
    toelichting: `${toelichting}.`, bewijs, zekerheid: onbekend ? "middel" : "hoog", gevolgen,
  };
}

// ── C7: de gemiddelde productprijs (AOV) en de afgeleide CPA-bandbreedte ──

export const ORDERWAARDE_VRAAG_LEADS = "Hoeveel leads (telefoontjes, offertes, formulieren) worden gemiddeld één order?";

/**
 * De AOV die de diagnose mag gebruiken: de productprijs, of de omzet per conversie alleen bij een GROENE meting (8b).
 * Niet bij een rode, en ook niet bij een meting die niet te beoordelen is (review C-d, punt 3).
 */
export function bruikbareAov(blad: FeitenBlad, metingGroen: boolean): BladFeit | null {
  return accountFeit(blad, BASIS_AOV_PRODUCTPRIJS) ?? (metingGroen ? accountFeit(blad, BASIS_AOV_OMZET) : null);
}

/** De band die bij die AOV hoort: op de productprijs, of (de terugval) onder de eigen bases van de terugval. */
export function bandBij(blad: FeitenBlad, aov: BladFeit | null): { onder: BladFeit | null; boven: BladFeit | null } {
  if (!aov) return { onder: null, boven: null };
  const product = aov.basis === BASIS_AOV_PRODUCTPRIJS;
  return {
    onder: accountFeit(blad, product ? BASIS_CPA_BAND_ONDER : BASIS_CPA_BAND_ONDER_TERUGVAL),
    boven: accountFeit(blad, product ? BASIS_CPA_BAND_BOVEN : BASIS_CPA_BAND_BOVEN_TERUGVAL),
  };
}

/**
 * Jury maandrun 19 december 2026, verbeterpunt 7 (webshop met flessen): D10 legde de kosten per conversie uit de GEMENGDE kolom
 * (tussenstappen tellen mee) tegen een band op de productprijs. Bij een gemengde telling met een schone aankoopwaarde
 * rekent D10 op de aankopen: de kosten per aankoop tegen een band op de orderwaarde uit aankopen (dezelfde marge en dezelfde
 * delen als de band op de productprijs). De productprijs staat er alleen als context bij.
 */
export interface AankoopBasis { cpa: BladFeit; orderwaarde: BladFeit }

export interface OrderwaardeOpties {
  /** De aankoopbasis (zie AankoopBasis); weggelaten: de kolom Conversies zoals voorheen. */
  aankoop?: AankoopBasis | null;
  /** Voor de band op de orderwaarde uit aankopen (een periodefeit met de bedragen). */
  nieuwePeriode?: (tekst: string) => string;
  type: { leads: boolean; orders: boolean; shopping: boolean } | null;
  metingRood: boolean;
  /** De meting is groen: alleen dan telt de terugval (omzet per conversie) als orderwaarde (8b). */
  metingGroen: boolean;
  /** Licht W groen (vraag 1): alleen dan heet omzet onder de kosten "verlieslatend" (vraag 11). Weggelaten: niet groen. */
  waardeGroen?: boolean;
}

/**
 * C7 (R7, R8; aanvulling 8b van de specialist, bindend). De gemiddelde productprijs (AOV, diagnose-feiten.ts) en de
 * afgeleide CPA-bandbreedte erop (AOV maal de marge, met de marge uit de klantfeiten of de aanname
 * DREMPELS.margeAanname), naast de kosten per conversie:
 *   - zonder productprijzen alleen de terugval (omzet per conversie), en die alleen bij een GROENE meting; zegt dat;
 *   - een doel van de klant gaat altijd voor: dan geen oordeel op de band. Het staat als BASIS_DOEL-feit op het
 *     blad, uit client_targets of (als die er geen heeft) uit de klantfeiten (feitenblad.ts);
 *   - telt de kolom ook leads (A-03), dan geen oordeel per order en de vraag naar leads per order;
 *   - bij een rode meting geen oordeel tegen de band: de CPA komt uit de kapotte kolom Conversies (oranje, geen verbod);
 *   - een CPA binnen of onder de band is nooit "te hoog" (verbod geen_cpa_te_hoog_binnen_band, de diagnosepoort);
 *     onder de band heeft een eigen label;
 *   - boven de band: oranje, "of dat rendeert hangt af van de werkelijke marge", nooit "te hoog" als feit.
 * De band is afgeleid, nooit een doel van de klant (A-16). Null als het account geen orders en geen producten kent.
 */
export function diagnoseOrderwaarde(blad: FeitenBlad, opts: OrderwaardeOpties): Concept | null {
  const { type } = opts;
  const product = accountFeit(blad, BASIS_AOV_PRODUCTPRIJS);
  const omzet = accountFeit(blad, BASIS_AOV_OMZET);
  // Jury maandrun 19 december 2026, verbeterpunt 7: met een schone aankoopwaarde (opts.aankoop) is de orderwaarde uit aankopen
  // een orderwaarde, ook zonder productprijzen en zonder groene meting (de aankoopacties zijn gescheiden van de tussenstappen).
  const aankoopMogelijk = !!opts.aankoop && !type?.leads && !opts.metingRood && !!opts.nieuwePeriode;
  const aov = bruikbareAov(blad, opts.metingGroen) ?? (aankoopMogelijk ? opts.aankoop!.orderwaarde : null);
  if (!aov) {
    if (!(type?.orders || type?.shopping || product || omzet)) return null;
    return nietBeoordeeld("orderwaarde", "R7", "gemiddelde orderwaarde niet te bepalen",
      omzet
        ? `Geen productprijzen op het blad, en de omzet per conversie is ${opts.metingRood ? "bij een rode meting" : "zonder groene meting"} geen orderwaarde (8b): de CPA-bandbreedte is niet af te leiden. De vraag naar de orderwaarde en de marge staat bij de vragen.`
        : "Geen productprijzen en geen omzet per conversie: de CPA-bandbreedte is niet af te leiden. De vraag naar de orderwaarde en de marge staat bij de vragen.");
  }
  const producten = accountFeit(blad, BASIS_AOV_PRODUCTEN);
  const margeKlant = accountFeit(blad, BASIS_MARGE_KLANT);
  const marge = margeKlant ?? accountFeit(blad, BASIS_MARGE_AANNAME);
  let { onder, boven } = bandBij(blad, aov);
  let aankoopBand: string | null = null;
  if (opts.aankoop && !type?.leads && !opts.metingRood && opts.nieuwePeriode && marge) {
    // De band op de orderwaarde uit aankopen: zelfde marge en delen als op de productprijs (diagnose-feiten.ts, cpaBandFeiten).
    const opOrder = opts.aankoop.orderwaarde.waarde * (marge.waarde / 100);
    const o = opOrder * DREMPELS.cpaBandOnderDeel, b = opOrder * DREMPELS.cpaBandBovenDeel;
    const bedrag = (x: number) => formatBedrag(x, blad.valuta, { decimalen: 2 });
    aankoopBand = opts.nieuwePeriode(`afgeleide band op de orderwaarde uit aankopen: ${bedrag(o)} tot ${bedrag(b)}`);
    onder = { ...opts.aankoop.orderwaarde, waarde: o };
    boven = { ...opts.aankoop.orderwaarde, waarde: b };
  }
  const cpaVan = (periode: string) => blad.feiten.find((f) => f.niveau === "account" && f.metriek === "cpa" && f.relatie === "waarde" && f.periode === periode && (!f.basis || f.basis === "som van 12 maanden")) ?? null;
  const twaalf = `${maandPlus(blad.focusMaand, -11)}..${blad.focusMaand}`;
  const cpa = aankoopMogelijk ? opts.aankoop!.cpa : cpaVan(twaalf) ?? cpaVan(blad.focusMaand);
  const doel = blad.feiten.find((f) => f.niveau === "account" && f.basis === BASIS_DOEL && f.relatie === "waarde" && (f.metriek === "cpa" || f.metriek === "roas")) ?? null;
  const leads = !!type?.leads;
  // Bij een rode meting telt de kolom Conversies niet: de CPA daaruit gaat niet tegen de band (review C-d, punt 4).
  const kapot = opts.metingRood;
  const binnen = !kapot && !!cpa && !!boven && cpa.waarde <= boven.waarde;
  const eronder = binnen && !!onder && cpa!.waarde < onder.waarde;
  const bron = aov === product
    ? `Gemiddelde productprijs ${v(aov)}${producten ? ` (${v(producten)})` : ""}`
    : aov === opts.aankoop?.orderwaarde
    ? "Geen productprijzen: de orderwaarde komt uit de aankopen"
    : `Geen productprijzen: als terugval de omzet per conversie ${v(aov)}, alleen bruikbaar omdat de meting groen is`;
  const band = aankoopBand
    ? `orderwaarde uit aankopen ${v(opts.aankoop!.orderwaarde)}; {${aankoopBand}}, met ${margeKlant ? "de marge van de klant" : "een aangenomen marge"} ${v(marge)}: afgeleid, geen doel van de klant`
    : onder && boven ? `afgeleide CPA-bandbreedte ${v(onder)} tot ${v(boven)}, met ${margeKlant ? "de marge van de klant" : "een aangenomen marge"} ${v(marge)}: afgeleid, geen doel van de klant` : "";
  const heeftDoel = !!doel;
  const doelTekst = doel ? `het doel van de klant ${v(doel)}` : "";
  let uitkomst: Concept["uitkomst"];
  let label: string;
  let oordeel: string;
  if (heeftDoel) {
    uitkomst = "groen";
    label = "gemiddelde productprijs en afgeleide CPA-bandbreedte bekend; het doel van de klant gaat voor";
    oordeel = `Het oordeel volgt ${doelTekst}; de band staat er alleen ter vergelijking.`;
  } else if (leads) {
    uitkomst = "oranje";
    label = "kosten per conversie naast de gemiddelde productprijs: aannemelijk als de conversie een order is, maar de kolom Conversies telt ook leads";
    oordeel = "De kolom Conversies telt ook leads (A-03): per order liggen de kosten hoger, per lead lager. Eerst de leads per order; dan pas een oordeel tegen de band.";
  } else if (kapot) {
    uitkomst = "oranje";
    label = "gemiddelde productprijs en afgeleide CPA-bandbreedte bekend; de kosten per conversie volgen de kapotte meting: geen oordeel tegen de band";
    oordeel = "De meting is rood: de kolom Conversies telt niet wat hij moet tellen, dus de CPA daaruit gaat niet tegen de band. Eerst de meting; dan pas een oordeel.";
  } else if (!cpa || !boven) {
    uitkomst = "groen";
    label = "gemiddelde productprijs bekend, de kosten per conversie niet te berekenen";
    oordeel = "Zonder kosten per conversie geen oordeel tegen de band.";
  } else if (eronder) {
    uitkomst = "groen";
    label = "kosten per order onder de afgeleide CPA-bandbreedte: ruim binnen wat de orderwaarde toelaat";
    oordeel = "Onder de afgeleide band is de CPA nooit \"te hoog\"; de band is geen doel.";
  } else if (binnen) {
    uitkomst = "groen";
    label = "kosten per order binnen de afgeleide CPA-bandbreedte: niet te hoog";
    oordeel = "Binnen de afgeleide band is de CPA nooit \"te hoog\"; de band is geen doel.";
  } else {
    uitkomst = "oranje";
    label = "kosten per order boven de afgeleide CPA-bandbreedte: of dat rendeert, hangt af van de werkelijke marge en herhaalaankopen";
    oordeel = `Boven de band blijft er bij ${margeKlant ? "de opgegeven" : "de aangenomen"} marge weinig of geen winst op de eerste order over; dat is een vraag over de marge, geen vaststaand "te hoog".`;
  }
  // Eigenaar, vraag 11 (10 dec 2026), B: bij een goede waardemeting en omzet onder de kosten heet het verlieslatend, ook
  // als de CPA binnen de band valt (verlieslatend in budgetlat.ts: ROAS onder 1 over twaalf maanden).
  // Over twaalf maanden; zonder twaalf maanden op het blad over de drie t/m de focusmaand (de lens van vraag 1).
  const roas12 = blad.feiten.find((f) => f.niveau === "account" && f.metriek === "roas" && f.relatie === "waarde" && f.periode === twaalf && f.basis === "som van 12 maanden")
    ?? blad.feiten.find((f) => f.niveau === "account" && f.metriek === "roas" && f.relatie === "waarde" && !f.basis && f.periode === `${maandPlus(blad.focusMaand, -2)}..${blad.focusMaand}`) ?? null;
  const verlies = roas12 ? verlieslatend({ kosten: 1, omzet: roas12.waarde, waardeGroen: opts.waardeGroen ?? false }) : null;
  if (verlies && !leads) {
    uitkomst = "oranje";
    label = `verlieslatend: de omzet ligt onder de kosten${binnen ? ", ook al valt de CPA binnen de afgeleide band" : ""}`;
    oordeel = `${oordeel} De omzet ligt onder de kosten (ROAS ${v(roas12)}): bij elke marge onder 100% is dat verlies (vraag 11).`;
  }
  if (aankoopBand) label = label.replace(/kosten per order/, "kosten per aankoop");
  const toelichting = `${bron}${band ? `; ${band}` : ""}${cpa ? `; kosten per ${aankoopBand ? "aankoop" : "conversie"} ${v(cpa)}${kapot ? " (uit de kolom Conversies, bij een rode meting)" : ""}` : ""}${aankoopBand ? " (de kolom Conversies telt ook tussenstappen; daarom op de aankopen)" : ""}. ${oordeel}`;
  const verboden: Concept["gevolgen"]["verboden"] = !heeftDoel && !leads && binnen ? ["geen_cpa_te_hoog_binnen_band"] : [];
  return {
    regel: "R7", detector: "orderwaarde", uitkomst, label, toelichting,
    bewijs: [...ids(aov, producten, marge, onder, boven, cpa, doel, verlies ? roas12 : null), ...(aankoopBand ? [aankoopBand] : [])], zekerheid: leads || kapot ? "laag" : aov === product && margeKlant ? "hoog" : "middel",
    gevolgen: { ...geenGevolgen(), verboden, verplicht: ["cpa_naast_orderwaarde"], vragen: leads && !heeftDoel ? [ORDERWAARDE_VRAAG_LEADS] : [] },
  };
}

// ── Vraag 16: merkverkeer in Performance Max ────────────────────────────────

export const MERKNAAM_VRAAG = "Wat is de merknaam (en de varianten) van de klant? Dan kan Ctrl PPC het merkverkeer in Performance Max apart laten zien.";

/**
 * Eigenaar, vraag 16 (10 dec 2026), B, met het advies: Performance Max altijd met en zonder merk rapporteren, en de merknaam
 * uit PMax halen (hoort er niet in; vertekent het beeld). De merkwoorden komen uit de zoekwoorden van de merkcampagnes
 * (of opgegeven merktermen); het aandeel van de zoektermkosten en -conversies van PMax op merkwoorden staat als feit.
 *   - geen Performance Max met kosten in de focusmaand: null;
 *   - geen merkwoorden: niet beoordeeld, met de vraag naar de merknaam;
 *   - merkverkeer en een merkcampagne: kandidaat "merknaam uitsluiten in Performance Max met een merklijst" (laag hygiëne,
 *     een uitsluiting; https://support.google.com/google-ads/answer/14505308). Het raakt de conversiesturing: bij een rode
 *     meting pas na de meetfix (vraag 6), de lijst kan nu worden voorbereid;
 *   - merkverkeer zonder merkcampagne: eerst een merkcampagne met de exacte merkwoorden (laag structuur), dan uitsluiten.
 * Uitvoering (te bevestigen): een gewone actie, geen experiment, en geen ondergrens aan het merkaandeel.
 */
export function diagnoseMerkInPmax(blad: FeitenBlad, opts: { strategieen: readonly CampagneStrategie[] | null | undefined; metingRood: boolean; wanneer: string }): Concept | null {
  const pmax = [...new Set(blad.feiten.filter((f) => f.niveau === "campagne" && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && f.periode === blad.focusMaand && f.waarde > 0).map((f) => f.naam))]
    .filter((n) => typeVan(blad, opts.strategieen, n) === "PERFORMANCE_MAX");
  if (pmax.length === 0) return null;
  const kosten = accountFeit(blad, BASIS_PMAX_MERK_KOSTEN);
  const conv = accountFeit(blad, BASIS_PMAX_MERK_CONVERSIES);
  if (!kosten) {
    return { ...nietBeoordeeld("merk", "V16", "merkverkeer in Performance Max niet te beoordelen", "Geen merkwoorden (geen merkcampagne met zoekwoorden en geen opgegeven merknaam), of geen zoektermen van Performance Max: het merkverkeer is niet te scheiden."), gevolgen: { ...geenGevolgen(), vragen: [MERKNAAM_VRAAG] } };
  }
  const merkcampagne = [...new Set(blad.feiten.filter((f) => f.niveau === "campagne").map((f) => f.naam))].some((n) => isMerkCampagne(n));
  const toelichting = `Performance Max met en zonder merk: ${v(kosten)} van de zoektermkosten${conv ? ` en ${v(conv)} van de conversies` : ""} op termen met een merkwoord.`;
  if (!(kosten.waarde > 0)) {
    return { regel: "V16", detector: "merk", uitkomst: "groen", label: "geen merkverkeer in Performance Max", toelichting, bewijs: ids(kosten, conv), zekerheid: "middel", gevolgen: geenGevolgen() };
  }
  const uitsluiten = "Merknaam uitsluiten in Performance Max met een merklijst (merkuitsluitingen)";
  const ingreep = merkcampagne ? uitsluiten : "Eerst een merkcampagne met de exacte merkwoorden opzetten; daarna de merknaam uitsluiten in Performance Max met een merklijst";
  const naMeetfix = opts.metingRood ? "na de meetfix; de merklijst nu voorbereiden" : null;
  const kandidaat: KandidaatActie = {
    object: pmax[0], ingreep,
    waarom: "Merkverkeer hoort niet in Performance Max: het vertekent het beeld van wat Performance Max zelf binnenhaalt (vraag 16)",
    verwachtEffect: "Een eerlijk beeld van Performance Max zonder merk; het merkverkeer via de merkcampagne; geen bedrag",
    risico: "Middel: Performance Max verliest de goedkope merkconversies en ziet er slechter uit; de merkcampagne moet die opvangen",
    wanneer: naMeetfix ?? opts.wanneer,
    laag: merkcampagne ? "hygiene" : "structuur",
    waaromNuZo: "Onbekend: of het merkverkeer bewust in Performance Max zit; zie de toelichting met en zonder merk",
    conflicten: [
      ...(merkcampagne ? [] : ["Zonder merkcampagne valt het merkverkeer weg als het in Performance Max wordt uitgesloten: eerst de merkcampagne"]),
      ...(opts.metingRood ? ["Raakt de conversiesturing van Performance Max: niet vóór de meetfix"] : []),
    ],
    bijSucces: "Performance Max beoordeeld op niet-merkverkeer; het merk via de eigen campagne",
    bijMislukking: "De merklijst weer loskoppelen; Performance Max krijgt het merkverkeer terug",
    bewijs: ids(kosten, conv),
  };
  return {
    regel: "V16", detector: "merk", uitkomst: "oranje",
    label: merkcampagne ? "merkverkeer in Performance Max: de merknaam hoort eruit" : "merkverkeer in Performance Max zonder merkcampagne: eerst een merkcampagne",
    toelichting, bewijs: ids(kosten, conv), zekerheid: "middel", campagnes: pmax,
    gevolgen: { ...geenGevolgen(), kandidaatActies: [kandidaat] },
  };
}
