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
//   structuur      C1, R3, B-06  campagnes met minder dan dertig conversies over vijf volle maanden (niet
//                                per maand: die grens vlagde bij de specialist elke campagne), en de
//                                bundels met hetzelfde type en dezelfde strategie. Samenvoegen heeft risico
//                                hoog en komt pas na de meting, de feed en de doelgroepen (R1, R2).
//   overlap        C13, R18,     zoektermen in meer dan één Search-campagne, en de naam als claim: TOF en
//                  B-05          BOF die dezelfde termen krijgen. Een observatie met een vraag; routeren
//                                pas boven vijftien procent van de zoektermkosten; nooit een bedrag aan
//                                "kannibalisatie".
//   remarketing    C3, R13, L-07 vrijwel alles op één brede lijst, lijsten met productkijkers zonder
//                                bereik; dynamisch en RLSA zijn niet te zien (een vraag, geen "er is geen").
//                                Opbouwen staat naast afbouwen; pauzeren is nooit de enige remarketingactie.
//   uitsluitingen  C4, R15, B-05 de inventaris: los tegenover lijsten, per matchtype, dubbel met een lijst
//                                en conflicten met eigen zoekwoorden als "na te kijken". Ordenen in lijsten
//                                is opruimwerk met laag risico: een bijzaak, nooit hoofddiagnose (R20).
//   orderwaarde    C7, R7, R8    de geschatte orderwaarde uit de orderrijen en de CPA ertegen; een oordeel
//                                alleen per order (A-03), nooit een doel (A-16).
//
// Wat niet gesynct wordt, is ONBEKEND, niet goed en niet fout (GO7, V-01): de feedkoppeling van een
// remarketingcampagne, de match rate, RLSA op Search, uniek en conflicten zonder migratie 133.
//
// Zuiver en zonder IO; leest het blad (en de biedstrategieën voor de bundels). Getest in
// lib/analysis/maand-v3/__blok_c_detectoren_test.ts.

import type { CampagneStrategie, Strategiesoort } from "@/lib/analysis/actiepoort";
import { themaWoorden } from "@/lib/second-opinion/zoektermen";
import { opsomming } from "@/lib/util/tekst";
import { maandPlus } from "@/lib/eval/cijfercontrole";
import {
  BASIS_CPA_ORDERWAARDE, BASIS_DOELGROEP_AANDEEL, BASIS_ORDERWAARDE, BASIS_ORDERWAARDE_ONDERGRENS, BASIS_OVERLAP, BASIS_OVERLAP_TERMEN, BASIS_STRUCTUUR,
  BASIS_UITSL_CONFLICT, BASIS_UITSL_DUBBEL, BASIS_UITSL_KOPPELINGEN, BASIS_UITSL_LIJSTEN, BASIS_UITSL_LOS, BASIS_UITSL_LOS_AANDEEL,
  BASIS_UITSL_UNIEK_LIJST, basisUitslLosMatch, structuurVenster,
} from "./diagnose-feiten";
import type { Diagnose, KandidaatActie } from "./diagnose-types";
import { DREMPELS } from "./drempels";
import { maandTekst, type BladFeit, type FeitenBlad } from "./feitenblad";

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
}

interface StructuurLid { naam: string; conv: BladFeit; aandeel: BladFeit | null; type: string; strategie: Strategiesoort }

/**
 * C1 (R3, B-06 aangepast). Een campagne met minder dan DREMPELS.structuurMinConversies conversies over
 * het venster van DREMPELS.structuurVensterMaanden volle maanden heeft te weinig data. Ze telt mee als ze
 * het grootste deel van het venster draaide (DREMPELS.structuurMinMaandenMetKosten maanden met kosten, en
 * kosten in de focusmaand; diagnose-feiten.ts) en minstens DREMPELS.structuurMinAandeelKosten van de
 * kosten van het account OVER HET VENSTER droeg: een teruggeschroefde campagne telt dan nog mee, een
 * catch-campagne van centen nooit.
 *
 * Een BUNDEL (review C-b, punt 3) bestaat uit campagnes met te weinig data met hetzelfde type en dezelfde
 * biedstrategie, plus hooguit één PARTNER met genoeg data van hetzelfde merk of thema (de woorden van de
 * naam, themaWoorden). Bij Search en Demand Gen telt alleen een gedeeld merk- of themawoord: een sterke
 * campagne van een ander merk gaat er nooit in (C-b zette "Mu TOF", de sterkste Search-campagne, bij de
 * campagnes van een ander merk). Bij Shopping is de productfeed het thema: de specialist bundelde Shopping
 * van twee merken op dezelfde strategie (T03). Bundels met slim bieden gaan vóór handmatige: bij handmatige
 * CPC levert bundelen alleen overzicht op, en "onder één portfoliostrategie" bestaat daar niet. Performance
 * Max telt niet mee (geen portfoliostrategie, B-06). Handmatige CPC wel (de specialist nam ze mee).
 *
 * Rood als er een bundel is en de campagnes met te weinig data samen minstens
 * DREMPELS.structuurRoodMinAandeelKosten van de kosten van de FOCUSMAAND dragen (een teruggeschroefde
 * campagne weegt dan weinig): dan is het de tweede hoofddiagnose naast een rode meting (C14). Anders oranje
 * (wel campagnes met te weinig data) of groen.
 */
export function diagnoseStructuur(blad: FeitenBlad, opts: StructuurOpties): Concept {
  const periode = structuurVenster(blad.focusMaand);
  const [van] = periode.split("..");
  const venster = `${maandTekst(van)} t/m ${maandTekst(blad.focusMaand)}`;
  const conv = blad.feiten.filter((f) => f.basis === BASIS_STRUCTUUR && f.niveau === "campagne" && f.periode === periode);
  if (conv.length === 0) {
    return nietBeoordeeld("structuur", "B-06", "versnippering niet te beoordelen",
      "Geen vijf volle maanden campagnecijfers, of geen campagne die het hele venster draaide: te weinig data per campagne is dan niet te tellen.");
  }
  const strategie = new Map((opts.strategieen ?? []).map((s) => [s.naam, s.strategie] as const));
  // Het deel van de kosten over het hele venster, niet alleen de focusmaand: een campagne die in november
  // was teruggeschroefd (het account van de gouden standaard: Shopping van ~1.300 naar ~200 per maand)
  // telde over het venster wel mee; een catch-campagne van een paar cent nooit.
  const kostenVenster = (niveau: "account" | "campagne", naam: string) => blad.feiten
    .filter((f) => f.niveau === niveau && f.naam === naam && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && !f.campagne && /^\d{4}-\d{2}$/.test(f.periode) && f.periode >= van && f.periode <= blad.focusMaand)
    .reduce((a, f) => a + f.waarde, 0);
  const accountKosten = kostenVenster("account", "account");
  const leden: StructuurLid[] = conv
    .map((f) => ({ naam: f.naam, conv: f, aandeel: kostenAandeel(blad, f.naam), type: typeVan(blad, opts.strategieen, f.naam), strategie: strategie.get(f.naam) ?? "onbekend" }))
    .filter((l) => accountKosten > 0 && (kostenVenster("campagne", l.naam) / accountKosten) * 100 >= DREMPELS.structuurMinAandeelKosten && l.type !== "PERFORMANCE_MAX");
  const weinig = leden.filter((l) => l.conv.waarde < DREMPELS.structuurMinConversies).sort((a, b) => (b.aandeel?.waarde ?? 0) - (a.aandeel?.waarde ?? 0));
  if (weinig.length === 0) {
    return {
      regel: "B-06", detector: "structuur", uitkomst: "groen", label: "geen versnippering: elke campagne met kosten had genoeg conversies over vijf maanden",
      toelichting: `Over ${venster}; de minste: ${[...leden].sort((a, b) => a.conv.waarde - b.conv.waarde).slice(0, 3).map((l) => `${q(l.naam)} ${v(l.conv)}`).join(", ")}.`,
      bewijs: ids(...leden.map((l) => l.conv)).slice(0, 6), zekerheid: "middel", gevolgen: geenGevolgen(),
    };
  }
  // Bundels: per type en strategie de campagnes met te weinig data, gegroepeerd op een gedeeld merk- of
  // themawoord (Shopping: de feed is het thema), plus hooguit één partner met genoeg data van dat thema.
  const groepen = new Map<string, StructuurLid[]>();
  for (const l of leden) {
    if (!l.type || l.strategie === "onbekend" || l.strategie === "overig") continue;
    const k = `${l.type}|${l.strategie}`;
    groepen.set(k, [...(groepen.get(k) ?? []), l]);
  }
  const isWeinig = (l: StructuurLid) => l.conv.waarde < DREMPELS.structuurMinConversies;
  const themaIsType = (type: string) => THEMA_IS_TYPE.has(type);
  const gedeeld = (a: string, b: string) => [...themaWoorden(a)].filter((w) => themaWoorden(b).has(w)).length;
  const bundels: StructuurLid[][] = [];
  for (const g of groepen.values()) {
    const zwak = g.filter(isWeinig);
    const sterk = g.filter((l) => !isWeinig(l));
    // Clusters van zwakke campagnes die een woord delen (bij Shopping: allemaal samen).
    const clusters: StructuurLid[][] = [];
    for (const l of zwak) {
      const bij = themaIsType(l.type) ? clusters[0] : clusters.find((c) => c.some((x) => gedeeld(x.naam, l.naam) > 0));
      if (bij) bij.push(l); else clusters.push([l]);
    }
    for (const c of clusters) {
      // De partner: het meeste gedeelde woorden, dan de kleinste (een samenvoeging stoort hem het minst).
      const partner = sterk
        .map((l) => ({ l, w: themaIsType(l.type) ? 1 : Math.max(...c.map((x) => gedeeld(x.naam, l.naam))) }))
        .filter((x) => x.w > 0)
        .sort((x, y) => y.w - x.w || x.l.conv.waarde - y.l.conv.waarde)[0]?.l;
      const bundel = [...c].sort((a, b) => (b.aandeel?.waarde ?? 0) - (a.aandeel?.waarde ?? 0));
      if (partner) bundel.push(partner);
      if (bundel.length >= 2) bundels.push(bundel);
    }
  }
  const aandeelZwak = (g: StructuurLid[]) => g.filter(isWeinig).reduce((s, l) => s + (l.aandeel?.waarde ?? 0), 0);
  bundels.sort((a, b) => Number(a[0].strategie === "handmatig") - Number(b[0].strategie === "handmatig") || aandeelZwak(b) - aandeelZwak(a));
  const inBundel = new Set(bundels.flat().map((l) => l.naam));
  const zonderPartner = weinig.filter((l) => !inBundel.has(l.naam));
  const aandeelWeinig = weinig.reduce((s, l) => s + (l.aandeel?.waarde ?? 0), 0);
  const rood = bundels.length > 0 && aandeelWeinig >= DREMPELS.structuurRoodMinAandeelKosten;
  const handmatig = bundels.some((g) => g[0].strategie === "handmatig");
  const bundelTekst = (g: StructuurLid[]) => `${opsomming(g.map((l) => q(l.naam)))} (${TYPE_NAAM[g[0].type] ?? g[0].type}, ${STRATEGIE_NAAM[g[0].strategie] ?? g[0].strategie})`;
  const toelichting = [
    `Minder dan dertig conversies over ${venster}: ${weinig.map((l) => `${q(l.naam)} ${v(l.conv)}${l.aandeel ? ` (${v(l.aandeel)})` : ""}`).join(", ")}`,
    bundels.length > 0 ? `bundelkandidaten met hetzelfde type, dezelfde biedstrategie en hetzelfde merk of thema: ${bundels.map(bundelTekst).join("; ")}` : "",
    zonderPartner.length > 0 ? `zonder bundelpartner met hetzelfde type, dezelfde strategie en hetzelfde merk of thema: ${zonderPartner.map((l) => q(l.naam)).join(", ")}` : "",
    opts.strategieen ? "" : "de biedstrategieën zijn niet geladen: bundels zijn niet te bepalen",
    handmatig ? "bij handmatige CPC is de winst van bundelen overzicht en data per zoekwoord, niet het algoritme" : "",
  ].filter(Boolean).join("; ");
  const label = rood
    ? "versnipperd: te weinig conversies per campagne over vijf maanden, met campagnes die samen kunnen (zelfde type en strategie)"
    : bundels.length > 0 ? "enkele campagnes met te weinig conversies over vijf maanden; bundelen kan, maar het is geen hoofdzaak"
      : "campagnes met te weinig conversies over vijf maanden, zonder bundelpartner met dezelfde strategie";
  const wanneer = opts.metingRood ? "pas na de meetfix, de feed en remarketing; niet in een piek"
    : opts.piek ? "pas na de piek, en na de feed en remarketing" : "pas na de evaluatie van de andere acties; niet in een piek";
  const kandidaatActies = bundels.slice(0, 2).map((g): KandidaatActie => ({
    object: g.map((l) => l.naam).join(" + "),
    // Bij handmatige CPC bestaat "onder één portfoliostrategie" niet: dan alleen samenvoegen.
    ingreep: `Pas na de meting, de feed en de doelgroepen: ${opsomming(g.map((l) => q(l.naam)))} ${g[0].strategie === "handmatig" ? "samenvoegen (zelfde type, handmatige CPC)" : "samenvoegen of onder één portfoliostrategie brengen (zelfde type en biedstrategie)"}, als de splitsing geen zakelijke reden heeft`,
    waarom: "Te weinig conversies per campagne over vijf maanden: samen is er meer data om op te sturen",
    verwachtEffect: "Meer conversies per campagne om op te sturen en minder versnipperd budget; geen bedrag te noemen",
    risico: "Hoog: een samenvoeging zet de historie en de leerfase op nul en is lastig terug te draaien; nooit vóór de meetfix, nooit in een piek",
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
    bewijs: ids(...weinig.flatMap((l) => [l.conv, l.aandeel])), zekerheid: opts.strategieen ? "hoog" : "middel", campagnes: weinig.map((l) => l.naam),
    gevolgen: { ...geenGevolgen(), verboden: ["geen_samenvoegen_zonder_voorwaarde"], kandidaatActies },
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

export const REMARKETING_VRAAG_FEED = "Is de productfeed gekoppeld aan de remarketingcampagne (dynamische remarketing), en hoe hoog is de match rate van de product-id's?";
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
export function diagnoseRemarketing(blad: FeitenBlad, opts: { strategieen: readonly CampagneStrategie[] | null | undefined; metingRood: boolean; wanneer: string }): Concept | null {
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
  // Een ondergrens boven de grens is ook duur.
  const orderwaarde = accountFeit(blad, BASIS_ORDERWAARDE) ?? accountFeit(blad, BASIS_ORDERWAARDE_ONDERGRENS);
  const duur = !!orderwaarde && orderwaarde.waarde >= DREMPELS.remarketingDureOrderwaarde;
  const searchZonderDoelgroep = [...(blad.campagneTypes ?? new Map<string, string>()).entries()].some(([naam, type]) => type.toUpperCase() === "SEARCH"
    && !blad.feiten.some((f) => f.niveau === "doelgroep" && f.campagne === naam));
  const nietTeZien = `Of de campagne dynamisch is (de productfeed gekoppeld) en de match rate van de product-id's staan niet in de data${searchZonderDoelgroep ? "; of er RLSA op de Search-campagnes draait, is niet te zien (geen doelgroepcijfers daar)" : ""}.`;
  const vragen = [REMARKETING_VRAAG_FEED, ...(searchZonderDoelgroep ? [REMARKETING_VRAAG_RLSA] : [])];
  if (smal.length === 0) {
    return {
      regel: "R13", detector: "remarketing", uitkomst: "groen", label: "remarketing gebruikt meer dan één lijst met bereik",
      toelichting: `${campagnes.map(q).join(", ")}: geen brede lijst boven de grens en geen productlijst zonder bereik. ${nietTeZien}`,
      bewijs: ids(...aandelen).slice(0, 6), zekerheid: "middel", campagnes, gevolgen: { ...geenGevolgen(), vragen },
    };
  }
  const eerste = smal[0];
  const bewijs = ids(...smal.flatMap((p) => [...p.breed, ...p.zonderBereik]), orderwaarde);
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
  const kandidaat: KandidaatActie = {
    object: eerste.campagne,
    ingreep: "Remarketing opbouwen: lijsten met productkijkers en winkelwagens met bereik naast de brede lijst, dynamisch met de productfeed, en RLSA op de Search-campagnes overwegen",
    waarom: duur ? "Vrijwel alles gaat naar één brede lijst, terwijl dure producten niet na één klik worden gekocht" : "Vrijwel alles gaat naar één brede lijst; bezoekers die een product bekeken, krijgen niets eigens",
    verwachtEffect: "Meer terugkerende bezoekers die kopen, met advertenties van het product dat ze bekeken; geen bedrag te noemen",
    risico: "Een bredere of dynamische opzet optimaliseert op de kolom Conversies: met een onbetrouwbare meting op de verkeerde conversies",
    wanneer: opts.metingRood ? "zodra de meting groen is; de lijsten zelf kunnen nu al worden opgebouwd" : opts.wanneer,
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
    toelichting: `${toelichting}.${duur ? ` Geschatte orderwaarde ${v(orderwaarde)}: dure producten koop je niet na één klik.` : ""} ${nietTeZien}`,
    bewijs, zekerheid: duur ? "hoog" : "middel", campagnes: smal.map((p) => p.campagne),
    gevolgen: { ...geenGevolgen(), verplicht: ["remarketing_niet_alleen_afbouwen"], vragen, kandidaatActies: [kandidaat] },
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

// ── C7: orderwaarde en de CPA ertegen ────────────────────────────────────────

export const ORDERWAARDE_VRAAG_LEADS = "Hoeveel leads (telefoontjes, offertes, formulieren) worden gemiddeld één order?";

/**
 * C7 (R7, R8). De geschatte orderwaarde (de mediaan van de orderrijen) en de kosten per conversie als deel
 * daarvan. Een oordeel ("aannemelijk") alleen als de kolom Conversies orders telt; telt hij ook leads
 * (A-03), dan de vaste zin "aannemelijk als de conversie een order is" en de vraag naar leads per order.
 * Nooit "te hoog" zonder de marge, en nooit een doel (A-16). Null als het account geen orders kent.
 */
export function diagnoseOrderwaarde(blad: FeitenBlad, type: { leads: boolean; orders: boolean; shopping: boolean } | null): Concept | null {
  const ondergrens = !accountFeit(blad, BASIS_ORDERWAARDE) && !!accountFeit(blad, BASIS_ORDERWAARDE_ONDERGRENS);
  const aov = accountFeit(blad, BASIS_ORDERWAARDE) ?? accountFeit(blad, BASIS_ORDERWAARDE_ONDERGRENS);
  if (!aov) {
    return type?.orders || type?.shopping
      ? nietBeoordeeld("orderwaarde", "R7", "orderwaarde niet te schatten", "Te weinig zoekwoordrijen met een orderwaarde; de vraag naar de orderwaarde en de marge staat bij de vragen.")
      : null;
  }
  // Bij een ondergrens (leads in de kolom) staat er geen CPA-als-deel op het blad: de kosten per conversie
  // zijn dan per lead, en een deel van een ondergrens is geen oordeel.
  const deel = accountFeit(blad, BASIS_CPA_ORDERWAARDE);
  const cpaVan = (periode: string) => blad.feiten.find((f) => f.niveau === "account" && f.metriek === "cpa" && f.relatie === "waarde" && f.periode === periode && (!f.basis || f.basis === "som van 12 maanden")) ?? null;
  const twaalf = `${maandPlus(blad.focusMaand, -11)}..${blad.focusMaand}`;
  const cpa = deel ? cpaVan(deel.periode) : cpaVan(twaalf) ?? cpaVan(blad.focusMaand);
  const leads = !!type?.leads || ondergrens;
  const aannemelijk = !!deel && deel.waarde <= DREMPELS.cpaAannemelijkMaxAandeelOrderwaarde;
  const label = leads
    ? "kosten per conversie naast de geschatte orderwaarde: aannemelijk als de conversie een order is, maar de kolom Conversies telt ook leads"
    : aannemelijk ? "kosten per order aannemelijk naast de geschatte orderwaarde (zonder marge geen oordeel 'te hoog')"
      : deel ? "kosten per order een groot deel van de geschatte orderwaarde: of dat rendeert, hangt af van de marge"
        : "geschatte orderwaarde bekend, de kosten per conversie niet te berekenen";
  const toelichting = `Geschatte orderwaarde ${v(aov)}${ondergrens ? " (een ondergrens: rijen met leads drukken de schatting)" : ""}${cpa ? `; kosten per conversie ${v(cpa)}` : ""}${deel ? ` (${v(deel)})` : ""}.${leads ? " De kolom Conversies telt ook leads (A-03): per order liggen de kosten hoger, per lead lager. Eerst de leads per order; dan pas een oordeel." : " Zonder de marge is \"te hoog\" niet te zeggen; dit is geen doel."}`;
  return {
    regel: "R7", detector: "orderwaarde", uitkomst: leads || !aannemelijk ? "oranje" : "groen", label, toelichting,
    bewijs: ids(aov, cpa, deel), zekerheid: leads ? "laag" : "middel",
    gevolgen: { ...geenGevolgen(), verplicht: ["cpa_naast_orderwaarde"], vragen: leads ? [ORDERWAARDE_VRAAG_LEADS] : [] },
  };
}
