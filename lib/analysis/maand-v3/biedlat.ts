// De LAT VOOR BIEDEN van de maandanalyse (beslisbomen pakket 1, 10 december 2026).
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// De biedendiagnose legde elke campagne tegen één lat (30 conversies per maand) en verbood daarna elke overstap naar
// slim bieden voor het HELE account. Specialist 8c (bindend): "Het ligt tussen de 15 en 30 ... 30 is veiliger": onder 15
// is slim bieden met een doel niet haalbaar, 15 tot 30 is een grijze zone (mogelijk, met risico; nooit "fout"), vanaf 30
// veilig. En de eigenaar (vraag 4, C, met verduidelijking 3): Max. conversies ZONDER doel mag ook onder 15, als het hele
// account op dezelfde acties minstens 30 per maand haalt. Een bestaande instelling wordt niet verboden.
//
// Wat hier staat, elk met zijn herkomst in drempels.ts (HERKOMST):
//   biedband               onder / grijs / veilig (8c)
//   keurBiedOverstap       de tabel van het bouwplan 2.2: door, door met risico, weg (met een vraag)
//   zelfdeActies           halen alle campagnes hun conversies uit de primaire acties van het account? (vraag 4)
//   nieuwAccount, startadvies   vraag 3 met verduidelijking 3: starten met handmatige CPC of Max. klikken
//   cpcSignaal             vraag 3: Max. conversies drijft de CPC te hard op (DREMPELS.cpcStijgingMin over drie maanden):
//                          met de CPA boven het doel een portfolio met max. CPA/CPC, zonder doel een vraag
//   waardebiedenBijKapotteMeting   vraag 8 (A met het signaal uit C)
//   portfolioKandidaten    vraag 13 (C): de som van een portfolio telt voor de lat; ook een eindoplossing
//   googleAanbeveling      vraag 19 (B): onder Google's aanbeveling is een bijzaak, nooit een fout; de 50 voor PMax is weg
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__biedlat_test.ts.

import { DREMPELS } from "./drempels";
import { isOnbenut } from "./budgetlat";
import { uitkomstUitLichten } from "./meting-lichten";
import { mengtMerkEnGeneriek, raaktLabelstrategie, rolVan, LABELSTRATEGIE } from "./rollen";
import type { Biedband, KandidaatActie, MeetLichten } from "./diagnose-types";

export type Band = Biedband["band"];

/** Specialist 8c: onder 15 conversies per campagne per maand, de grijze zone 15-30, veilig vanaf 30. */
export function biedband(perMaand: number): Band {
  if (perMaand < DREMPELS.latDoelOnder) return "onder";
  return perMaand < DREMPELS.slimBiedenMinConversiesPerMaand ? "grijs" : "veilig";
}

export const BAND_NAAM: Record<Band, string> = {
  onder: "onder vijftien per maand: slim bieden met een doel niet haalbaar",
  grijs: "tussen vijftien en dertig per maand: mogelijk, met risico (dertig is veilig)",
  veilig: "dertig of meer per maand: veilig",
};

// ── De handeling lezen ──────────────────────────────────────────────────────
// Uit format.ts hierheen (één huis): een OVERSTAP naar slim bieden, met een doel, op waarde, of een portfolio.

export const SLIM_STRATEGIE = /\b(?:max(?:\.|imale|imaliseer|imaliseren|imize|imise)?\s+conversie(?:s|waarde)?|maximi[sz]e\s+conversions?(?:\s+value)?|doel-?cpa|doel-?roas|cpa-?doel|roas-?doel|target\s+(?:cpa|roas)|t\s?cpa|t\s?roas|slim(?:me)?\s+bie(?:den|dstrategie)|smart\s+bidding|waardebieden|value-based bidding)\b/i;
export const OVERSTAP = /\b(?:zet\w*|stap\w*\s+(?:\w+\s+){0,3}over|overstap\w*|overschakel\w*|schakel\w*|omschakel\w*|omzet\w*|wissel\w*|migreer\w*|switch\w*|ga\s+(?:over\s+)?naar|probeer\w*|test\w*)\b/i;
/** Stelt deze handeling een overstap naar slim bieden voor (Max. conversies, Doel-CPA, Doel-ROAS, ...)? */
export const stapOverOpSlimBieden = (handeling: string): boolean => SLIM_STRATEGIE.test(handeling) && OVERSTAP.test(handeling);

const WAARDE = /\b(?:doel-?roas|roas-?doel|target\s+roas|t\s?roas|max(?:\.|imale)?\s+conversiewaarde|maximi[sz]e\s+conversion\s+value|waardebieden|value-based bidding)\b/i;
const DOEL = /\b(?:doel-?cpa|cpa-?doel|target\s+cpa|t\s?cpa|doel-?roas|roas-?doel|target\s+roas|t\s?roas)\b|\bmet\s+(?:een\s+)?(?:doel|doel-?cpa|cpa)\b/i;
const MAX_CONVERSIES = /\bmax(?:\.|imale|imaliseer|imaliseren|imize|imise)?\s+conversies\b|\bmaximi[sz]e\s+conversions\b(?!\s+value)/i;
const PORTFOLIO = /\bportfolio\w*|\bgedeelde\s+biedstrategie\w*|\bshared\s+(?:bid\s+)?strateg\w*/i;

/** Op waarde bieden (Doel-ROAS, Max. conversiewaarde)? */
export const noemtWaarde = (handeling: string): boolean => WAARDE.test(handeling);
/** Een doel (Doel-CPA, Doel-ROAS, "met een doel")? */
export const noemtDoel = (handeling: string): boolean => DOEL.test(handeling);
/** Max. conversies zonder doel: Max. conversies genoemd, geen doel en geen waarde. */
export const isMaxZonderDoel = (handeling: string): boolean => MAX_CONVERSIES.test(handeling) && !noemtDoel(handeling) && !noemtWaarde(handeling);
/** Een portfolio of gedeelde biedstrategie (vraag 13)? */
export const isPortfolio = (handeling: string): boolean => PORTFOLIO.test(handeling);

// ── De overstap keuren (bouwplan 2.2) ───────────────────────────────────────

export interface OverstapKeuring {
  uitkomst: "door" | "door_met_risico" | "weg";
  reden: string;
  /** Bij door_met_risico: de zin voor de kolom risico. */
  risico?: string;
  /** Bij weg: de vraag die het antwoord zou geven. */
  vraag?: string;
  /** In de piek: de overstap wacht (A-11, geen strategiewissel in de piek). */
  wanneer?: string;
}

/**
 * De tabel van het bouwplan (2.2), elk met zijn herkomst:
 *   - T rood: elke overstap weg (beslisboom meting B1-B4: het algoritme leert op een kapotte telling).
 *   - op waarde bij W niet groen: weg (vraag 1 en 2), OOK in een portfolio (review correctheid, punt 3: de portfolio-
 *     regel stond eerst en liet een portfolio met Doel-ROAS bij een rode waarde door).
 *   - portfolio: alleen door als de genoemde campagnes samen een portfolio-kandidaat zijn (vraag 13, C: zelfde type en
 *     acties, CPA binnen factor 2, samen minstens vijftien per maand, geen merk met generiek (vraag 16), geen
 *     labelstrategie (vraag 17)); anders weg met een vraag. Bij een rode meting: na de meetfix (vraag 6 en 13).
 *   - met een doel: onder weg; grijs door met risico; veilig door (8c).
 *   - Max. conversies zonder doel: veilig door; onder of grijs door met risico als het hele account >= 30 per maand haalt
 *     op dezelfde acties en T groen is (vraag 4, verduidelijking 3); anders weg met een vraag. Een nieuw account valt
 *     hier ook onder (vraag 3): pas naar Max. conversies bij >= 30 per maand op het hele account.
 *   - band onbekend (de campagne staat niet in het venster): met een doel weg als een groot deel van de campagnes onder
 *     de lat zit (`grootDeelOnder`, het bestaande accountverbod), anders door.
 * In de piek wacht een overstap die door mag tot na de piek (A-11), in plaats van weg te vallen.
 */
export function keurBiedOverstap(v: {
  handeling: string;
  band: Band | null;
  accountPerMaand: number | null;
  lichten: MeetLichten;
  zelfdeActies: boolean | null;
  grootDeelOnder?: boolean;
  naPiek?: string | null;
  /** De campagnes die de handeling noemt (genoemdeCampagnes); voor een portfolio. */
  genoemd?: readonly string[];
  /** De portfolio-kandidaten van de biedendiagnose (portfolioGroepen); null of weggelaten: geen. */
  portfolioGroepen?: readonly (readonly string[])[] | null;
}): OverstapKeuring {
  const piek = v.naPiek ? { wanneer: `na de piek, vanaf ${v.naPiek} (geen strategiewissel in de piek, A-11)` } : {};
  if (v.lichten.telling === "rood") return { uitkomst: "weg", reden: "de telling van de conversies is niet betrouwbaar: slim bieden leert dan op de verkeerde conversies (meetfix eerst)" };
  if (noemtWaarde(v.handeling) && v.lichten.waarde !== "groen") return { uitkomst: "weg", reden: "bieden op waarde terwijl de waardemeting niet groen is (vraag 1 en 2)" };
  if (isPortfolio(v.handeling)) {
    const genoemd = [...new Set(v.genoemd ?? [])];
    const vraag = "Welke campagnes horen samen in een portfolio? Alleen campagnes van hetzelfde type, met dezelfde conversieacties, een CPA binnen een factor twee en samen minstens vijftien conversies per maand; merk niet met generiek, en geen bakken van een labelstrategie.";
    if (genoemd.length >= 2 && mengtMerkEnGeneriek(genoemd)) return { uitkomst: "weg", reden: "een portfolio met merk en generiek: één doel middelt twee heel verschillende CPA's (vraag 16)", vraag };
    if (raaktLabelstrategie(genoemd)) return { uitkomst: "weg", reden: "een portfolio over de bakken van een labelstrategie: die halen bewust niet evenveel conversies (vraag 17)", vraag };
    const past = genoemd.length >= 2 && (v.portfolioGroepen ?? []).some((g) => genoemd.every((n) => g.includes(n)));
    if (!past) return { uitkomst: "weg", reden: "een portfolio dat niet voldoet aan vraag 13 (zelfde type en acties, CPA binnen factor twee, samen minstens vijftien per maand), of waarvan niet te zien is welke campagnes het zijn", vraag };
    const meetfix = uitkomstUitLichten(v.lichten) === "rood" ? { wanneer: "na de meetfix; nu voorbereiden" } : {};
    return { uitkomst: "door", reden: "een portfolio telt de conversies van de campagnes samen (vraag 13)", ...meetfix, ...piek };
  }
  if (isMaxZonderDoel(v.handeling)) {
    if (v.band === "veilig") return { uitkomst: "door", reden: "dertig of meer conversies per maand (8c)", ...piek };
    const genoeg = v.accountPerMaand !== null && v.accountPerMaand >= DREMPELS.accountMaxZonderDoelMin;
    if (genoeg && v.zelfdeActies === true && v.lichten.telling === "groen") {
      return {
        uitkomst: "door_met_risico", reden: "Max. conversies zonder doel: het hele account haalt dertig per maand op dezelfde acties (vraag 4)",
        risico: "Mogelijk, met risico: de campagne zelf haalt de lat niet; het algoritme leunt op de data van het account, en de kosten per conversie kunnen oplopen",
        ...piek,
      };
    }
    const vraag = !genoeg ? "Haalt het hele account dertig conversies per maand? Pas dan is Max. conversies zonder doel verstandig; tot dan handmatige CPC of Max. klikken."
      : v.zelfdeActies !== true ? "Gebruiken alle campagnes de conversiedoelen van het account (dezelfde acties)? Alleen dan telt de data van het hele account mee voor Max. conversies."
        : "Eerst de meting: is de telling van de conversies betrouwbaar?";
    return { uitkomst: "weg", reden: !genoeg ? "Max. conversies zonder doel terwijl het hele account geen dertig conversies per maand haalt (vraag 4)" : v.zelfdeActies !== true ? "onbekend of alle campagnes dezelfde conversieacties gebruiken (vraag 4)" : "de telling is nog niet groen (vraag 4)", vraag };
  }
  if (v.band === null) {
    return v.grootDeelOnder
      ? { uitkomst: "weg", reden: "een overstap naar slim bieden terwijl het grootste deel van de campagnes onder de lat zit (A-06)" }
      : { uitkomst: "door", reden: "geen lat per campagne bekend; geen accountverbod", ...piek };
  }
  if (v.band === "onder") return { uitkomst: "weg", reden: "slim bieden met een doel onder vijftien conversies per maand is niet haalbaar (8c)" };
  if (v.band === "grijs") return { uitkomst: "door_met_risico", reden: "tussen vijftien en dertig conversies per maand (8c)", risico: "Mogelijk, met risico: tussen vijftien en dertig conversies per maand; dertig is veilig (8c)", ...piek };
  return { uitkomst: "door", reden: "dertig of meer conversies per maand (8c)", ...piek };
}

// ── Dezelfde acties (vraag 4) ───────────────────────────────────────────────

/**
 * Halen alle campagnes hun conversies uit de primaire acties van het account? Bron: ads_conversion_action_monthly (per
 * actie per campagne). True: elke campagne met conversies in het venster heeft ze alleen uit primaire acties. False: een
 * campagne telt (ook) een actie die voor het account niet primair is (een campagnedoel). Null: geen rijen per campagne,
 * of de primaire acties zijn niet bekend. Campagnedoelen worden niet gesynct: zekerheid "middel".
 */
export function zelfdeActies(rijen: ReadonlyArray<Record<string, unknown>> | null | undefined, primair: readonly string[] | null, van: string, tot: string): boolean | null {
  if (!rijen || !primair || primair.length === 0) return null;
  const set = new Set(primair.map((p) => p.trim().toLowerCase()));
  const metCampagne = rijen.filter((r) => String(r.campaign_name ?? r.campaign_id ?? "").trim() && Number(r.conversions) > 0
    && String(r.month ?? "").slice(0, 7) >= van && String(r.month ?? "").slice(0, 7) <= tot);
  if (metCampagne.length === 0) return null;
  return metCampagne.every((r) => set.has(String(r.conversion_action_name ?? "").trim().toLowerCase()));
}

/** De acties per campagne in het venster (voor Biedband.acties); leeg object zonder rijen. */
export function actiesPerCampagne(rijen: ReadonlyArray<Record<string, unknown>> | null | undefined, van: string, tot: string): Map<string, string[]> {
  const uit = new Map<string, Set<string>>();
  for (const r of rijen ?? []) {
    const c = String(r.campaign_name ?? "").trim();
    const m = String(r.month ?? "").slice(0, 7);
    if (!c || m < van || m > tot || !(Number(r.conversions) > 0)) continue;
    uit.set(c, (uit.get(c) ?? new Set()).add(String(r.conversion_action_name ?? "").trim()));
  }
  return new Map([...uit.entries()].map(([c, s]) => [c, [...s].sort()]));
}

// ── Nieuw account (vraag 3, verduidelijking 3) ──────────────────────────────

/**
 * Een nieuw account: minder volle maanden met kosten dan DREMPELS.structuurVensterMaanden. Eigen afleiding: dan is de lat
 * per maand over het venster niet te meten.
 */
export const nieuwAccount = (maandenMetKosten: number): boolean => maandenMetKosten > 0 && maandenMetKosten < DREMPELS.structuurVensterMaanden;

export const STARTADVIES_OBJECT = "Biedstrategie (account)";

/**
 * Eigenaar, vraag 3 en verduidelijking 3 (10 dec 2026): een nieuw account start met handmatige CPC (of Max. klikken), niet
 * met Max. conversies, ook niet als Google dat aanraadt; pas naar Max. conversies als het hele account dertig per maand
 * haalt op dezelfde acties.
 */
export function startadvies(v: { accountPerMaand: number | null; bewijs: string[]; wanneer: string }): KandidaatActie {
  return {
    object: STARTADVIES_OBJECT,
    ingreep: "Bieden met handmatige CPC (of Max. klikken) tot het hele account dertig conversies per maand haalt; dan pas Max. conversies, ook als Google het eerder aanraadt",
    waarom: "Een nieuw account heeft te weinig conversies om het algoritme op te laten sturen",
    verwachtEffect: "Grip op de klikprijs terwijl de conversiedata groeit; geen bedrag te noemen",
    risico: "Laag: handmatig bieden vraagt meer bijsturing, maar het algoritme leert niet op te weinig data",
    wanneer: v.wanneer,
    laag: "bijsturing",
    waaromNuZo: `Het account draait nog geen vijf volle maanden${v.accountPerMaand !== null && v.accountPerMaand < DREMPELS.accountMaxZonderDoelMin ? " en haalt geen dertig conversies per maand" : ""}`,
    conflicten: ["Botst met een aanbeveling van Google om nu naar Max. conversies over te stappen: die volgen we niet onder de lat"],
    bijSucces: "Genoeg conversies op het hele account om daarna Max. conversies te laten sturen",
    bijMislukking: "Kost niets extra: de overstap komt later",
    bewijs: v.bewijs,
  };
}

/**
 * Vraag 3 (verduidelijking 3): "stijgt de CPC daarna te hard: advies portfolio-biedstrategie met max. CPA en max. CPC".
 * Een campagne op Max. conversies waarvan de CPC over de laatste drie maanden minstens DREMPELS.cpcStijgingMin procent
 * hoger ligt dan over de drie maanden ervoor (`cpcVoor`, `cpcNa`). Daarna:
 *   - ligt de CPA op of onder het doel, dan geen signaal: de duurdere klik wordt terugverdiend (eigen afleiding);
 *   - ligt de CPA boven het doel: "kandidaat", een portfolio met max. CPA en max. CPC; bodlimieten bestaan alleen in een
 *     portfolio (https://support.google.com/google-ads/answer/6268632);
 *   - zonder doel: "vraag" (of de hogere CPC nog loont, is zonder doel niet te zeggen).
 * Null: niets te melden of niet te meten.
 */
export function cpcSignaal(v: { cpcVoor: number | null; cpcNa: number | null; cpa: number | null; doelCpa: number | null }): "kandidaat" | "vraag" | null {
  if (v.cpcVoor === null || v.cpcNa === null || !(v.cpcVoor > 0)) return null;
  // Een kleine marge tegen afrondingsruis: +20% precies telt (1,2 / 1,0 is in drijvende komma net onder de 20).
  if ((v.cpcNa / v.cpcVoor - 1) * 100 < DREMPELS.cpcStijgingMin - 1e-9) return null;
  if (v.doelCpa === null || !(v.doelCpa > 0)) return "vraag";
  if (v.cpa === null) return null;
  return v.cpa > v.doelCpa ? "kandidaat" : null;
}

/** De portfolio-kandidaat bij een CPC die te hard stijgt (vraag 3, cpcSignaal "kandidaat"). */
export function cpcPortfolioActie(v: { campagne: string; bewijs: string[]; wanneer: string }): KandidaatActie {
  return {
    object: v.campagne,
    ingreep: `"${v.campagne}" in een portfolio-biedstrategie zetten (Max. conversies met een doel-CPA als max. CPA) met een max. CPC (bodlimiet), zodat de klikprijs begrensd is terwijl het algoritme blijft sturen`,
    waarom: "Max. conversies drijft de klikprijs op terwijl de kosten per conversie boven het doel liggen (vraag 3)",
    verwachtEffect: "Een begrensde klikprijs; mogelijk minder volume, geen bedrag te noemen",
    risico: "Middel: een nieuwe biedstrategie kan de leerfase starten, en een te lage max. CPC kost volume",
    wanneer: v.wanneer,
    laag: "bijsturing",
    waaromNuZo: "De CPC steeg over drie maanden duidelijk tegenover de drie maanden ervoor, en de kosten per conversie liggen boven het doel",
    conflicten: ["Niet tegelijk met een budgetstap op dezelfde campagne: dan is niet te lezen wat de klikprijs deed"],
    bijSucces: "Grip op de klikprijs met het algoritme aan; ook een eindoplossing om te schalen (vraag 13)",
    bijMislukking: "Terug naar Max. conversies zonder portfolio; de historie van de campagne blijft",
    bewijs: v.bewijs,
  };
}

export { genoemdeCampagnes } from "./rollen";

/** De strengste band van een set (onder gaat voor grijs, grijs voor veilig); null bij een lege set. */
export function strengsteBand(banden: readonly Band[]): Band | null {
  if (banden.length === 0) return null;
  return banden.includes("onder") ? "onder" : banden.includes("grijs") ? "grijs" : "veilig";
}

// ── Bieden op waarde bij een kapotte meting (vraag 8) ───────────────────────

/**
 * Eigenaar, vraag 8 (10 dec 2026), A met het signaal uit C: een campagne op Doel-ROAS of Max. conversiewaarde bij een kapotte
 * waarde blijft staan tot de meetfix, met het risico benoemd. Zakken de uitgaven duidelijk onder het budget terwijl de
 * telling stabiel is (onbenut budget, vraag 15: < 50% besteed, geen budgetwijziging in de geladen geschiedenis), dan de
 * vraag of overstappen verstandig is. Geen kandidaat "overstappen".
 */
export function waardebiedenBijKapotteMeting(v: { campagne: string; lichten: MeetLichten; kosten: number | null; dagbudget: number | null; dagen: number; budgetGewijzigd: boolean | null }): { risico: string; vraag: string | null } | null {
  if (v.lichten.waarde === "groen") return null;
  const risico = `"${v.campagne}" biedt op waarde terwijl de waardemeting niet betrouwbaar is: het algoritme stuurt op een waarde die niet klopt; laten staan tot de meetfix`;
  // Eén definitie van onbenut budget voor vraag 8 en 15 (budgetlat.ts).
  const onbenut = isOnbenut(v);
  return { risico, vraag: v.lichten.telling === "groen" && onbenut ? `"${v.campagne}" besteedt minder dan de helft van het budget terwijl de telling stabiel is: is overstappen naar Max. conversies (op de telling) tot de meetfix verstandig?` : null };
}

// ── Portfolio (vraag 13) ────────────────────────────────────────────────────

/**
 * Eigenaar, vraag 13 (10 dec 2026), keuze C: twee of meer campagnes van hetzelfde type, met dezelfde conversieacties en een
 * CPA binnen factor 2 (DREMPELS.portfolioMaxCpaFactor), elk onder de lat, samen op minstens vijftien per maand: een
 * portfolio-biedstrategie met één doel. Laag bijsturing, eerder dan samenvoegen. Een portfolio is ook een eindoplossing
 * (schalen, CPC beheersen): de tekst noemt het nooit een tussenoplossing.
 */
/**
 * De groepen die samen een portfolio kunnen zijn (vraag 13, C), elk als lijst van campagnenamen. De sleutel is type,
 * acties EN rol: merk nooit met generiek (vraag 16, B; review beslisbomen, punt 6). Campagnes van een labelstrategie doen
 * niet mee (vraag 17).
 */
export function portfolioGroepen(banden: readonly Biedband[], cpa: ReadonlyMap<string, number>): Biedband[][] {
  const groepen = new Map<string, Biedband[]>();
  for (const b of banden) {
    if (b.band === "veilig" || !b.acties || b.acties.length === 0 || !cpa.has(b.campagne) || b.type.toUpperCase() === "PERFORMANCE_MAX" || LABELSTRATEGIE.test(b.campagne)) continue;
    const k = `${b.type}|${b.acties.join(",")}|${rolVan(b.campagne)}`;
    groepen.set(k, [...(groepen.get(k) ?? []), b]);
  }
  return [...groepen.values()].filter((g) => {
    if (g.length < 2) return false;
    const cpas = g.map((b) => cpa.get(b.campagne)!);
    if (Math.max(...cpas) > Math.min(...cpas) * DREMPELS.portfolioMaxCpaFactor) return false;
    return g.reduce((s, b) => s + b.perMaand, 0) >= DREMPELS.latDoelOnder;
  });
}

export function portfolioKandidaten(banden: readonly Biedband[], cpa: ReadonlyMap<string, number>, opts: { wanneer: string; bewijs: (namen: string[]) => string[] }): KandidaatActie[] {
  const uit: KandidaatActie[] = [];
  for (const g of portfolioGroepen(banden, cpa)) {
    const som = g.reduce((s, b) => s + b.perMaand, 0);
    const namen = g.map((b) => b.campagne);
    uit.push({
      object: namen[0],
      ingreep: `${namen.map((n) => `"${n}"`).join(" en ")} in een portfolio-biedstrategie met één doel zetten (de conversies tellen samen; de campagnes blijven bestaan)`,
      waarom: "Elke campagne apart haalt de lat voor slim bieden niet; samen in een portfolio wel, met dezelfde acties en een vergelijkbare CPA",
      verwachtEffect: "Slim bieden op de gezamenlijke data, zonder de campagnes samen te voegen; geen bedrag te noemen",
      risico: biedband(som) === "veilig" ? "Middel: een nieuwe biedstrategie kan de leerfase starten" : "Middel: samen tussen vijftien en dertig per maand, mogelijk met risico (8c); een nieuwe biedstrategie kan de leerfase starten",
      wanneer: opts.wanneer,
      laag: "bijsturing",
      waaromNuZo: "Zelfde type, dezelfde conversieacties en een CPA binnen een factor twee: de campagnes kunnen één doel delen",
      conflicten: ["Een portfolio gaat vóór samenvoegen: eerst dit proberen"],
      bijSucces: "Slim bieden met genoeg data, met bodlimieten (max. CPC) die alleen in een portfolio bestaan; schalen en de CPC beheersen",
      bijMislukking: "De campagnes terug op hun eigen strategie; de historie per campagne blijft bestaan",
      bewijs: opts.bewijs(namen),
    });
  }
  return uit;
}

// ── Google's aanbevelingen voor PMax en Demand Gen (vraag 19, B) ────────────

/**
 * Eigenaar, vraag 19 (10 dec 2026), keuze B: de lat beslist; onder Google's aanbeveling is het "onder de aanbeveling van
 * Google" of "nog niet te beoordelen", een oranje bijzaak, nooit een fout. PMax: dagbudget minstens 3x de CPA
 * (https://support.google.com/google-ads/answer/15865234). Demand Gen: minstens 50 conversies in 35 dagen en een dagbudget
 * van minstens 10x het doel (https://support.google.com/google-ads/answer/16797388). De 35 dagen schatten we uit de
 * focusmaand (eigen afleiding: conversies x 35 / dagen in de maand). Null: niets te melden of niet te zeggen.
 */
export function googleAanbeveling(v: { campagne: string; type: string; dagbudget: number | null; cpa: number | null; conversiesMaand: number | null; dagenInMaand: number; doel: number | null }): string | null {
  const t = v.type.toUpperCase();
  if (t === "PERFORMANCE_MAX") {
    if (v.dagbudget === null || v.cpa === null || !(v.cpa > 0)) return null;
    return v.dagbudget < v.cpa * DREMPELS.pmaxDagbudgetMinCpaFactor ? `"${v.campagne}": dagbudget onder de aanbeveling van Google (minstens drie keer de CPA); geen fout, wel minder ruimte om te leren` : null;
  }
  if (t === "DEMAND_GEN") {
    const in35 = v.conversiesMaand !== null && v.dagenInMaand > 0 ? (v.conversiesMaand * DREMPELS.demandGenVensterDagen) / v.dagenInMaand : null;
    if (in35 !== null && in35 < DREMPELS.demandGenMinConversies) return `"${v.campagne}": nog niet te beoordelen, onder de aanbeveling van Google (vijftig conversies in vijfendertig dagen)`;
    if (v.dagbudget !== null && v.doel !== null && v.doel > 0 && v.dagbudget < v.doel * DREMPELS.demandGenDagbudgetDoelFactor) return `"${v.campagne}": dagbudget onder de aanbeveling van Google (tien keer het doel); geen fout`;
  }
  return null;
}
