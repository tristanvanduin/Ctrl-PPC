// DE ACTIES TEGEN DE STAND VAN HET ACCOUNT (jury maandrun 18 december 2026, drie echte accounts, verbeterpunt 1).
//
// Op alle drie de accounts stonden acties die niet klopten met wat er in het account staat:
//   - "Verhoog de tROAS ... naar X" terwijl het doel van die campagne al X is (het lagere getal kwam uit de campagnenaam);
//   - een actie en twee kansen op campagnes die gepauzeerd zijn, of in de focusmaand geen kosten hadden;
//   - "Zet conversieactie X op secundair" terwijl X in de instellingen al secundair staat (hij telt via een campagnedoel
//     toch mee: dan is de ingreep het campagnedoel, niet de instelling);
//   - het eigen merk uitsluiten (een verschreven merknaam als "niet-gevoerde naam" terwijl dat merk een eigen campagne heeft).
//
// Deze poort legt een gekozen actie (een aanbeveling uit de stappen) tegen de stand die de sync heeft opgeslagen. Hij
// weigert alleen met bewijs: zonder metadata, zonder maandcijfers of zonder conversieacties gaat een actie door (een
// onbekende stand is geen reden om advies weg te gooien). De les van de vorige ronde (drie reparaties schoten door): elke
// regel heeft een uitzondering voor het legitieme geval dat erop lijkt, met het tegenvoorbeeld in de test:
//   doel al gelijk      alleen een WIJZIGING van het doel "naar X" (een doel instellen op een campagne zonder doel gaat door);
//   niet actief         een actie die de campagne weer AANZET, gaat door;
//   al secundair        telt de actie in de focusmaand nog mee, dan wordt de ingreep "het campagnedoel aanpassen";
//   merk uitsluiten     een uitsluiting om het merk naar zijn eigen campagne te ROUTEREN, gaat door.
//
// Schaal (AGENTS.md): alles is per account en lineair in de rijen die de route al geladen heeft (metadata, maandrijen,
// conversieacties, de catalogus tot zijn plafond); de merkvergelijking is hoogstens (termen x merken) korte strings, met
// een plafond op beide (MAX_MERKEN, MAX_TERMEN). Geen IO.
//
// Review r11 (doorschieters van dezelfde soort, met tegenvoorbeelden van alle drie de accounts in de test):
//   niet actief         kosten 0 weigert alleen als de campagne niet aan staat, of in de periode als laatste uit stond (een
//                       campagne die aan staat en niets uitgeeft, is een leveringsprobleem; een nieuwe of net heractiveerde
//                       campagne uit de wijzigingen heeft nog geen kosten: zonderKostenNietLopend);
//   doel al gelijk      alleen het getal na de doelterm, in hetzelfde zinsdeel, zonder "budget" ertussen;
//   merk uitsluiten     alleen als de HELE term het merk is (binnen de bewerkingsafstand); merk plus aanvulling ("merk
//                       onderdelen") gaat door met een notitie; een campagnenaam tussen aanhalingstekens is geen term.
//
// Zuiver. Getest in lib/analysis/maand-v3/__jury_1218_maand_acties_test.ts en __r11_review_maand_acties_test.ts.

import { NIET_INGESCHAKELD } from "@/lib/sync/campagne-metadata-stand";

export interface StandCampagne {
  naam: string;
  /** campaign_type (SEARCH, PERFORMANCE_MAX, SHOPPING, ...); leeg = onbekend. */
  type: string;
  /** true: staat aan in de laatste sync; false: niet meer ingeschakeld of niet in de metadata; null: onbekend. */
  actief: boolean | null;
  /** Het doel (ROAS als factor, CPA in valuta); null = geen of niet gelezen. */
  doel: number | null;
  /** Kosten in de focusmaand; null = geen maandcijfers voor de focusmaand geladen, of de lezing kan afgekapt zijn. */
  kostenFocus: number | null;
  /** De nieuwste maandrij in de periode zegt PAUSED of REMOVED (de campagne stond in de periode uit). */
  uitInPeriode?: boolean;
}

export interface StandConversieactie {
  naam: string;
  /** primary_for_goal; null = onbekend. */
  primair: boolean | null;
  /** Conversies in de focusmaand (uit de maandtellingen); null = onbekend. */
  conversiesFocus: number | null;
}

export interface AccountStand {
  focusMaand: string;
  campagnes: StandCampagne[];
  conversieacties: StandConversieactie[];
  /** Merknamen uit de catalogus (brand), klein. */
  merken: string[];
}

type Rij = Record<string, unknown>;
const s = (v: unknown) => String(v ?? "").trim();
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const klein = (t: string) => t.trim().toLowerCase();
export const MAX_MERKEN = 500;
export const MAX_TERMEN = 20;
const ACTIEF = /^(?:SERVING|ELIGIBLE|ENABLED)$/i;

/**
 * De stand uit de rijen die de maandroute al heeft: ads_campaign_metadata (na markeerVerouderdeMeta), ads_campaign_monthly,
 * ads_conversion_actions met hun maandtellingen, en de catalogus (ads_shopping_products). Zonder metadata is `actief`
 * onbekend (null) voor elke campagne: dan weigert de poort niets op status.
 */
export function accountStandUit(opts: {
  focusMaand: string;
  meta?: readonly Rij[] | null;
  campagneMaanden?: readonly Rij[] | null;
  acties?: readonly Rij[] | null;
  actieMaanden?: readonly Rij[] | null;
  catalogus?: readonly Rij[] | null;
  /**
   * De lezing van de maandcijfers kan afgekapt zijn (review r11, punt 4: een plafond in de lezing laat de nieuwste maand het
   * eerst vallen). Dan is "geen kosten in de focusmaand" geen bewijs: kostenFocus null.
   */
  campagneMaandenAfgekapt?: boolean;
}): AccountStand {
  const meta = opts.meta ?? [];
  const metaPer = new Map(meta.map((m) => [klein(s(m.campaign_name)), m] as const));
  const metaBekend = meta.length > 0;
  const maandrijen = (opts.campagneMaanden ?? []).filter((r) => s(r.month ?? r.date).slice(0, 7) === opts.focusMaand);
  const kosten = new Map<string, number>();
  for (const r of maandrijen) kosten.set(klein(s(r.campaign_name)), (kosten.get(klein(s(r.campaign_name))) ?? 0) + (num(r.cost) ?? 0));
  const namen = new Map<string, string>();
  for (const m of meta) if (s(m.campaign_name)) namen.set(klein(s(m.campaign_name)), s(m.campaign_name));
  for (const r of opts.campagneMaanden ?? []) if (s(r.campaign_name) && !namen.has(klein(s(r.campaign_name)))) namen.set(klein(s(r.campaign_name)), s(r.campaign_name));
  const typeUitMaand = new Map<string, string>();
  for (const r of opts.campagneMaanden ?? []) if (s(r.campaign_type)) typeUitMaand.set(klein(s(r.campaign_name)), s(r.campaign_type).toUpperCase());
  // De status in de maandrijen (campaign_status, de stand bij de sync) van de nieuwste maand: alleen gebruikt zonder metadata.
  const statusUitMaand = new Map<string, { maand: string; status: string }>();
  for (const r of opts.campagneMaanden ?? []) {
    const k = klein(s(r.campaign_name)), m = s(r.month ?? r.date).slice(0, 7), st = s(r.campaign_status).toUpperCase();
    if (!st) continue;
    const e = statusUitMaand.get(k);
    if (!e || m > e.maand) statusUitMaand.set(k, { maand: m, status: st });
  }
  const campagnes: StandCampagne[] = [...namen.entries()].map(([sleutel, naam]) => {
    const m = metaPer.get(sleutel);
    const status = s(m?.serving_status);
    const doel = num(m?.bidding_strategy_target);
    return {
      naam,
      type: (s(m?.campaign_type) || typeUitMaand.get(sleutel) || "").toUpperCase(),
      // ads_campaign_metadata bevat alleen campagnes met status ENABLED (getCampaignMetadata): staat er metadata, dan is een
      // campagne zonder rij, of met een rij die de sync als niet meer ingeschakeld markeerde, niet actief.
      // Zonder metadata: PAUSED of REMOVED in de nieuwste maandrij is ook bewijs; anders onbekend.
      actief: !metaBekend ? (/^(?:PAUSED|REMOVED)$/.test(statusUitMaand.get(sleutel)?.status ?? "") ? false : null)
        : !m || status === NIET_INGESCHAKELD ? false : ACTIEF.test(status) ? true : null,
      doel: doel != null && doel > 0 ? doel : null,
      kostenFocus: maandrijen.length === 0 || opts.campagneMaandenAfgekapt ? null : kosten.get(sleutel) ?? 0,
      uitInPeriode: /^(?:PAUSED|REMOVED)$/.test(statusUitMaand.get(sleutel)?.status ?? ""),
    };
  });
  const tel = new Map<string, number>();
  const metTelling = (opts.actieMaanden ?? []).some((r) => s(r.month).slice(0, 7) === opts.focusMaand);
  for (const r of opts.actieMaanden ?? []) {
    if (s(r.month).slice(0, 7) !== opts.focusMaand) continue;
    const k = klein(s(r.conversion_action_name ?? r.name));
    tel.set(k, (tel.get(k) ?? 0) + (num(r.conversions) ?? num(r.all_conversions) ?? 0));
  }
  const conversieacties: StandConversieactie[] = (opts.acties ?? []).filter((a) => s(a.name)).map((a) => ({
    naam: s(a.name),
    primair: typeof a.primary_for_goal === "boolean" ? a.primary_for_goal : null,
    conversiesFocus: metTelling ? tel.get(klein(s(a.name))) ?? 0 : null,
  }));
  const merken = [...new Set((opts.catalogus ?? []).map((p) => klein(s(p.brand))).filter((b) => b.length >= 3))].slice(0, MAX_MERKEN);
  return { focusMaand: opts.focusMaand, campagnes, conversieacties, merken };
}

export type StandUitkomst =
  | { soort: "door"; notitie?: string }
  | { soort: "weg"; regel: StandRegel; reden: string }
  | { soort: "herschreven"; regel: StandRegel; ingreep: string; reden: string };

export type StandRegel = "doel_al_gelijk" | "campagne_niet_actief" | "geen_kosten_focusmaand" | "al_secundair" | "merk_uitsluiten";

/** Binnen 2% van het huidige doel is "verhoog naar X" geen wijziging (jury 18 december 2026, verbeterpunt 1). */
export const DOEL_MARGE = 0.02;

const DOEL = /\b(?:t-?roas|doel-?roas|roas-?doel|target[- ]roas|t-?cpa|doel-?cpa|cpa-?doel|target[- ]cpa)\b/i;
const WIJZIG_DOEL = /\b(?:verhoog\w*|verlaag\w*|verander\w*|wijzig\w*|zet|breng|pas\b[^.;]*\baan|stel\b[^.;]*\bbij)\b/i;
const NAAR_GETAL = /\bnaar\s+(?:een\s+)?(?:[A-Z]{0,3}\$|€|EUR\s*|USD\s*)?\s*(\d+(?:[.,]\d+)?)\s*(%|x|×)?/gi;
/** Een actie die een campagne (weer) aanzet: die mag op een gepauzeerde campagne. */
const AANZETTEN = /\b(?:heractiveer\w*|activeer\w*|hervat\w*|herstart\w*|start\b[^.;]*\bopnieuw|zet\b[^.;]*\b(?:weer\s+)?aan\b|weer\s+aan(?:zetten)?\b|aanzetten\b|inschakel\w*|schakel\b[^.;]*\bin\b)/i;
const SECUNDAIR = /\b(?:op\s+)?secundair\b|\bniet[- ]primair\b|\buit\s+(?:de\s+)?(?:kolom\s+)?conversies\b/i;
const UITSLUITING = /\bsluit\w*\b[^.]*\buit\b|\buitsluit\w*|\bnegatie\w*|\bnegative\w*|\bexclu\w*/i;
/** Uitsluiten om het verkeer naar de eigen campagne van dat merk te sturen: zoektermrouting, legitiem. */
const ROUTERING = /\brouter\w*|\bnaar\s+(?:de\s+)?(?:eigen\s+)?(?:merk|brand)\w*\s*campagne\b|\bzodat\b[^.;]*\b(?:terechtkom\w*|naar\b[^.;]*\bcampagne)|\bkannibali\w*/i;
/** Woorden in campagnenamen die geen merk zijn. */
const GEEN_MERK = new Set([
  "search", "shopping", "pmax", "performance", "display", "video", "youtube", "remarketing", "retargeting", "brand", "merk", "generic",
  "generiek", "feed", "only", "troas", "tcpa", "campaign", "campagne", "smart", "local", "discovery", "demand", "gen", "catch", "non",
  "exact", "phrase", "broad", "match", "top", "locations", "combined", "high", "conv",
  "usa", "international", "sales", "offer", "products", "product", "all", "new", "the", "and", "for", "with",
]);
// Review r11, punt 2: hier stonden ook woorden uit de campagnenamen van één account (fire, pits, tables, hidden, tank). Die
// zijn weg: een term telt alleen als merk als de HELE term op het merk lijkt, dus "fire pits" als deel van een naam met meer
// woorden is nooit een merk (merkenUitNaam neemt alleen delen van één woord).

/** De bewerkingsafstand (Levenshtein) van twee korte strings; boven `max` stopt hij vroeg. Zuiver. */
export function bewerkingsafstand(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let vorige = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const rij = [i];
    let minRij = i;
    for (let j = 1; j <= b.length; j++) {
      rij[j] = Math.min(vorige[j] + 1, rij[j - 1] + 1, vorige[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (rij[j] < minRij) minRij = rij[j];
    }
    if (minRij > max) return max + 1;
    vorige = rij;
  }
  return vorige[b.length];
}

/** Hoe ver een term van een merk mag liggen om erop te lijken: korte woorden alleen exact. */
const toegestaneAfstand = (lengte: number) => (lengte >= 6 ? 2 : lengte >= 4 ? 1 : 0);
const lijktOp = (term: string, merk: string) => {
  if (term === merk) return true;
  const n = Math.min(term.length, merk.length);
  return n >= 4 && bewerkingsafstand(term, merk, 2) <= toegestaneAfstand(n);
};

const normaal = (t: string) => klein(t).replace(/[^a-z0-9à-ÿ ]+/g, " ").replace(/\s+/g, " ").trim();

/**
 * Het merk waar een uitsluitingsterm op lijkt: de HELE term tegen een merk uit de catalogus of een merk uit een campagnenaam
 * (review r11, punt 2: "merk italia" of "merk vervangende onderdelen" is het merk plus een aanvulling, geen merk; beide
 * bronnen behandelen de term nu hetzelfde). Zuiver.
 */
export function merkVanTerm(term: string, stand: Pick<AccountStand, "merken" | "campagnes">): string | null {
  const t = normaal(term);
  if (t.length < 3) return null;
  for (const m of stand.merken) if (lijktOp(t, m)) return m;
  for (const c of stand.campagnes) if (merkenUitNaam(c.naam).some((x) => lijktOp(t, x))) return c.naam;
  return null;
}

/** Een merk dat als los woord IN de term staat (merk plus aanvulling), voor de notitie. Zuiver. */
export function merkInTerm(term: string, stand: Pick<AccountStand, "merken" | "campagnes">): string | null {
  const t = ` ${normaal(term)} `;
  for (const m of stand.merken) if (m.length >= 4 && t.includes(` ${m} `)) return m;
  for (const c of stand.campagnes) for (const x of merkenUitNaam(c.naam)) if (t.includes(` ${x} `)) return x;
  return null;
}

/**
 * Een term tussen aanhalingstekens die (bijna) een campagnenaam van het account is: dat is geen uitsluitingsterm maar de
 * campagne waar de actie over gaat (review r11, punt 2: "... uitsluitingszoekwoord in 'Shopping | Merk - USA | Oct 2021'"
 * werd geknipt tot "... uitsluitingszoekwoord in"). Zuiver.
 */
export function isCampagnenaam(term: string, stand: Pick<AccountStand, "campagnes">): boolean {
  const t = normaal(term);
  if (t.length < 6) return false;
  return stand.campagnes.some((c) => {
    const n = normaal(c.naam);
    if (n === t) return true;
    const [kort, lang] = t.length <= n.length ? [t, n] : [n, t];
    return (lang.includes(kort) && kort.length >= 0.8 * lang.length) || (kort.length >= 12 && bewerkingsafstand(kort, lang, 3) <= 3);
  });
}

/**
 * De merken in een campagnenaam: de delen tussen " - " of "|" die uit één woord bestaan ("Merk - PMax - Feed Only",
 * "Merk (Productlijn)"). Een deel met meer woorden ("Beton & Verborgen-Tank Vuurschalen") is een productgroep of
 * thema, geen merk: een uitsluiting daarop is meestal routering, en die mag niet geweigerd worden.
 */
export function merkenUitNaam(naam: string): string[] {
  return klein(naam).replace(/\[[^\]]*\]|\([^)]*\)/g, " ").split(/\s+-\s+|\|/)
    .map((d) => d.replace(/[^a-z0-9à-ÿ ]+/g, " ").replace(/\s+/g, " ").trim())
    .filter((d) => d.length >= 4 && !d.includes(" ") && !GEEN_MERK.has(d) && !/\d/.test(d));
}

const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Een term tussen aanhalingstekens uit een opsomming halen, met de komma of "en" ervoor of erna. Zuiver. */
export function zonderTerm(tekst: string, term: string): string {
  const q = `['"‘’“”]${escape(term)}['"‘’“”](?:\\s*\\([^)]*\\))?`;
  for (const re of [new RegExp(`,\\s*${q}`), new RegExp(`${q}\\s*,\\s*`), new RegExp(`\\s+en\\s+${q}`), new RegExp(`${q}\\s+en\\s+`), new RegExp(`\\s*${q}`)]) {
    if (re.test(tekst)) return tekst.replace(re, "").replace(/\s{2,}/g, " ").trim();
  }
  return tekst;
}

/** De termen tussen aanhalingstekens in een ingreep (de uitsluitingen), zonder campagnenamen. */
const termen = (t: string, stand: Pick<AccountStand, "campagnes">) => [...t.matchAll(/['"‘’“”]([^'"‘’“”]{2,120})['"‘’“”]/g)]
  .map((m) => m[1].trim()).filter((x) => x.length <= 60 && !isCampagnenaam(x, stand)).slice(0, MAX_TERMEN);

/**
 * De getallen die na een doelterm staan, in hetzelfde zinsdeel en zonder "budget" ertussen (review r11, punt 8: "Verlaag
 * het dagbudget naar 5% minder en houd de tROAS op 5" pakte de 5 van het budget). Zuiver.
 */
function doelGetallen(tekst: string): Array<{ waarde: number; eenheid: string | undefined; ruw: string }> {
  const uit: Array<{ waarde: number; eenheid: string | undefined; ruw: string }> = [];
  for (const d of tekst.matchAll(new RegExp(DOEL.source, "gi"))) {
    const na = tekst.slice((d.index ?? 0) + d[0].length);
    const grens = /;|\.(?!\d)|\s+en\s+|\s+maar\s+|\s+terwijl\s+/i.exec(na);
    const deel = grens ? na.slice(0, grens.index) : na;
    for (const m of deel.matchAll(NAAR_GETAL)) {
      if (/\bbudget/i.test(deel.slice(0, m.index ?? 0))) break;
      const ruw = Number(m[1].replace(",", "."));
      if (Number.isFinite(ruw) && ruw > 0) uit.push({ waarde: ruw, eenheid: m[2], ruw: m[0] });
    }
  }
  return uit;
}

const vindCampagne = (naam: string, stand: AccountStand) => stand.campagnes.find((c) => klein(c.naam) === klein(naam)) ?? null;
const nl = (v: number) => new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 2 }).format(v);
const MAANDEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
/** "2026-11" -> "november 2026" (review r11, klein punt: "in 2026-11" in een klanttekst). */
const maandNaam = (m: string) => (/^\d{4}-\d{2}$/.test(m) ? `${MAANDEN[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : m);

/**
 * Geen kosten in de focusmaand en niet lopend (review r11, punt 3). Kosten 0 is alleen bewijs als de campagne in de laatste
 * sync NIET aan staat, of aan staat maar in de periode zelf als laatste stand uit stond (PAUSED of REMOVED in de nieuwste
 * maandrij: hij liep in de focusmaand niet). Wat de wijzigingsdiagnose net nieuw of weer aan zag gaan (`recentAan`), gaat
 * altijd door: een nieuwe of herstarte campagne heeft nog geen kosten. Een campagne die aan staat en in de periode niet uit
 * stond, maar niets uitgaf, is een leveringsprobleem om op te lossen: door. Zuiver.
 */
export function zonderKostenNietLopend(c: StandCampagne, recentAan: readonly string[] = []): boolean {
  if (c.kostenFocus === null || c.kostenFocus > 0) return false;
  if (recentAan.some((n) => klein(n) === klein(c.naam))) return false;
  return c.actief !== true || c.uitInPeriode === true;
}

/**
 * Toetst één actie (object + ingreep) tegen de stand. "door" als niets bewezen botst; "weg" met de regel en de reden; of
 * "herschreven" met een nieuwe ingreep (al secundair maar telt mee: het campagnedoel). Zuiver.
 */
export function toetsActieOpStand(rij: { campagne: string; ingreep: string }, stand: AccountStand | null | undefined, ctx: { recentAan?: readonly string[] } = {}): StandUitkomst {
  if (!stand) return { soort: "door" };
  const tekst = rij.ingreep;
  const c = vindCampagne(rij.campagne, stand);

  // 1. De campagne staat niet aan, of had in de focusmaand geen kosten: geen bijsturing op iets dat niet loopt.
  // Review r11, punt 3: kosten 0 alleen als de campagne NIET aan staat; een campagne die aan staat (of net nieuw of weer aan
  // is gezet: ctx.recentAan) en niets uitgeeft, is juist een leveringsprobleem om op te lossen.
  if (c && !AANZETTEN.test(tekst)) {
    if (c.actief === false) return { soort: "weg", regel: "campagne_niet_actief", reden: `"${c.naam}" staat niet (meer) aan in de laatste sync: een ingreep op een campagne die niet loopt, verandert niets` };
    if (zonderKostenNietLopend(c, ctx.recentAan)) return { soort: "weg", regel: "geen_kosten_focusmaand", reden: `"${c.naam}" had in ${maandNaam(stand.focusMaand)} geen kosten en ${c.actief === true ? "stond in de periode uit (geen herstart in de wijzigingen)" : "staat in de laatste sync niet aan"}: er is niets om bij te sturen` };
  }

  // 2. Een doel wijzigen naar wat het al is. Getoetst zonder de campagnenaam: "tROAS 4.2" in de naam is geen doel.
  const zonderNaam = c ? tekst.split(c.naam).join(" ") : tekst;
  if (c && c.doel !== null && DOEL.test(zonderNaam) && WIJZIG_DOEL.test(zonderNaam)) {
    for (const m of doelGetallen(zonderNaam)) {
      // Een ROAS-doel als percentage ("naar 600%") is factor 6.
      const kandidaten = m.eenheid === "%" ? [m.waarde / 100, m.waarde] : [m.waarde];
      if (kandidaten.some((x) => Math.abs(x - c.doel!) <= DOEL_MARGE * c.doel!)) {
        return { soort: "weg", regel: "doel_al_gelijk", reden: `het doel van "${c.naam}" staat al op ${nl(c.doel)} (de instelling van de campagne, niet de naam): "naar ${m.ruw.replace(/^naar\s+/i, "").trim()}" verandert niets` };
      }
    }
  }

  // 3. Een conversieactie op secundair zetten die al secundair staat.
  if (SECUNDAIR.test(tekst)) {
    const genoemd = stand.conversieacties.filter((a) => a.naam.length >= 3 && klein(tekst).includes(klein(a.naam)));
    const al = genoemd.filter((a) => a.primair === false);
    if (al.length > 0 && al.length === genoemd.length) {
      const tellend = al.filter((a) => (a.conversiesFocus ?? 0) > 0);
      if (tellend.length === 0 && al.every((a) => a.conversiesFocus !== null)) {
        return { soort: "weg", regel: "al_secundair", reden: `${al.map((a) => `"${a.naam}"`).join(", ")} staat al op secundair en telde in ${maandNaam(stand.focusMaand)} niet mee: er is niets te doen` };
      }
      const wie = (tellend.length > 0 ? tellend : al).map((a) => `"${a.naam}"`).join(", ");
      // Review r11, klein punt: de maand voluit, het aantal afgerond, en geen "alleen de aankopen" (ook een leadaccount).
      const aantal = tellend.map((a) => `${nl(Math.round(a.conversiesFocus ?? 0))}`).join(" en ");
      return {
        soort: "herschreven", regel: "al_secundair",
        ingreep: `${wie} staat in de instellingen al op secundair${tellend.length > 0 ? `, maar telde in ${maandNaam(stand.focusMaand)} toch ${aantal} conversies mee` : ""}: het campagnedoel (de doelen per campagne) nalopen en zo aanpassen dat ${(tellend.length > 0 ? tellend : al).length > 1 ? "ze niet meer meetellen" : "hij niet meer meetelt"} in de kolom Conversies`,
        reden: `${wie} staat al op secundair; de ingreep is het campagnedoel, niet de instelling van de actie`,
      };
    }
  }

  // 4. Het eigen merk uitsluiten (geen routering).
  if (UITSLUITING.test(tekst) && !ROUTERING.test(tekst)) {
    const alle = termen(tekst, stand);
    const raak = alle.map((t) => ({ t, merk: merkVanTerm(t, stand) })).filter((x) => x.merk !== null);
    if (raak.length > 0) {
      const reden = `${raak.map((x) => `'${x.t}'`).join(", ")} lijkt op ${raak.map((x) => `"${x.merk}"`).join(", ")}, een merk of campagne van het account zelf: uitsluiten blokkeert kopers van dat merk`;
      // Alleen die termen eruit; de andere uitsluitingen in dezelfde actie blijven (een hele actie weggooien voor één term
      // schoot door). Zonder andere termen gaat de actie weg.
      const rest = raak.reduce((t, x) => zonderTerm(t, x.t), tekst);
      if (alle.length > raak.length && rest !== tekst && termen(rest, stand).length > 0) return { soort: "herschreven", regel: "merk_uitsluiten", ingreep: rest, reden: `${reden}; die term(en) zijn eruit gehaald, de rest blijft` };
      return { soort: "weg", regel: "merk_uitsluiten", reden };
    }
    // Merk plus aanvulling ("merk onderdelen", "merk vacatures"): een legitieme uitsluiting; alleen een notitie.
    const metMerk = alle.map((t) => ({ t, merk: merkInTerm(t, stand) })).filter((x) => x.merk !== null);
    if (metMerk.length > 0) return { soort: "door", notitie: `${metMerk.map((x) => `'${x.t}'`).join(", ")} bevat het eigen merk ${[...new Set(metMerk.map((x) => `"${x.merk}"`))].join(", ")} met een aanvulling: blijft staan, maar controleer of de match (phrase of exact) geen kopers van het merk blokkeert` };
  }
  return { soort: "door" };
}
