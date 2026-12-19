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
// Zuiver. Getest in lib/analysis/maand-v3/__accountstand_test.ts.

import { NIET_INGESCHAKELD } from "@/lib/sync/campagne-metadata-stand";

export interface StandCampagne {
  naam: string;
  /** campaign_type (SEARCH, PERFORMANCE_MAX, SHOPPING, ...); leeg = onbekend. */
  type: string;
  /** true: staat aan in de laatste sync; false: niet meer ingeschakeld of niet in de metadata; null: onbekend. */
  actief: boolean | null;
  /** Het doel (ROAS als factor, CPA in valuta); null = geen of niet gelezen. */
  doel: number | null;
  /** Kosten in de focusmaand; null = geen maandcijfers voor de focusmaand geladen. */
  kostenFocus: number | null;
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
      kostenFocus: maandrijen.length === 0 ? null : kosten.get(sleutel) ?? 0,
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
  | { soort: "door" }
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
  "exact", "phrase", "broad", "match", "top", "locations", "combined", "high", "conv", "tables", "table", "fire", "pits", "pit",
  "usa", "international", "sales", "offer", "products", "product", "all", "new", "the", "and", "for", "with", "hidden", "tank",
]);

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

/** De merken waar een uitsluitingsterm op lijkt: uit de catalogus en uit de woorden van de campagnenamen. */
export function merkVanTerm(term: string, stand: Pick<AccountStand, "merken" | "campagnes">): string | null {
  const t = klein(term).replace(/[^a-z0-9à-ÿ ]+/g, " ").replace(/\s+/g, " ").trim();
  if (t.length < 3) return null;
  for (const m of stand.merken) if (lijktOp(t, m)) return m;
  const woorden = t.split(" ").filter((w) => w.length >= 4 && !GEEN_MERK.has(w));
  for (const c of stand.campagnes) {
    for (const w of woorden) if (merkenUitNaam(c.naam).some((x) => lijktOp(w, x))) return c.naam;
  }
  return null;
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

/** De termen tussen aanhalingstekens in een ingreep (de uitsluitingen). */
const termen = (t: string) => [...t.matchAll(/['"‘’“”]([^'"‘’“”]{2,60})['"‘’“”]/g)].map((m) => m[1].trim()).slice(0, MAX_TERMEN);

const vindCampagne = (naam: string, stand: AccountStand) => stand.campagnes.find((c) => klein(c.naam) === klein(naam)) ?? null;
const nl = (v: number) => new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 2 }).format(v);

/**
 * Toetst één actie (object + ingreep) tegen de stand. "door" als niets bewezen botst; "weg" met de regel en de reden; of
 * "herschreven" met een nieuwe ingreep (al secundair maar telt mee: het campagnedoel). Zuiver.
 */
export function toetsActieOpStand(rij: { campagne: string; ingreep: string }, stand: AccountStand | null | undefined): StandUitkomst {
  if (!stand) return { soort: "door" };
  const tekst = rij.ingreep;
  const c = vindCampagne(rij.campagne, stand);

  // 1. De campagne staat niet aan, of had in de focusmaand geen kosten: geen bijsturing op iets dat niet loopt.
  if (c && !AANZETTEN.test(tekst)) {
    if (c.actief === false) return { soort: "weg", regel: "campagne_niet_actief", reden: `"${c.naam}" staat niet (meer) aan in de laatste sync: een ingreep op een campagne die niet loopt, verandert niets` };
    if (c.kostenFocus !== null && c.kostenFocus <= 0) return { soort: "weg", regel: "geen_kosten_focusmaand", reden: `"${c.naam}" had in ${stand.focusMaand} geen kosten: er is niets om bij te sturen` };
  }

  // 2. Een doel wijzigen naar wat het al is. Getoetst zonder de campagnenaam: "tROAS 4.2" in de naam is geen doel.
  const zonderNaam = c ? tekst.split(c.naam).join(" ") : tekst;
  if (c && c.doel !== null && DOEL.test(zonderNaam) && WIJZIG_DOEL.test(zonderNaam)) {
    for (const m of zonderNaam.matchAll(NAAR_GETAL)) {
      const ruw = Number(m[1].replace(",", "."));
      if (!Number.isFinite(ruw) || ruw <= 0) continue;
      // Een ROAS-doel als percentage ("naar 600%") is factor 6.
      const kandidaten = m[2] === "%" ? [ruw / 100, ruw] : [ruw];
      if (kandidaten.some((x) => Math.abs(x - c.doel!) <= DOEL_MARGE * c.doel!)) {
        return { soort: "weg", regel: "doel_al_gelijk", reden: `het doel van "${c.naam}" staat al op ${nl(c.doel)} (de instelling van de campagne, niet de naam): "naar ${m[0].replace(/^naar\s+/i, "").trim()}" verandert niets` };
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
        return { soort: "weg", regel: "al_secundair", reden: `${al.map((a) => `"${a.naam}"`).join(", ")} staat al op secundair en telde in ${stand.focusMaand} niet mee: er is niets te doen` };
      }
      const wie = (tellend.length > 0 ? tellend : al).map((a) => `"${a.naam}"`).join(", ");
      const aantal = tellend.map((a) => `${nl(a.conversiesFocus ?? 0)}`).join(" en ");
      return {
        soort: "herschreven", regel: "al_secundair",
        ingreep: `${wie} staat in de instellingen al op secundair${tellend.length > 0 ? `, maar telde in ${stand.focusMaand} toch ${aantal} conversies mee` : ""}: het campagnedoel (de doelen per campagne) nalopen en zo aanpassen dat alleen de aankopen meetellen`,
        reden: `${wie} staat al op secundair; de ingreep is het campagnedoel, niet de instelling van de actie`,
      };
    }
  }

  // 4. Het eigen merk uitsluiten (geen routering).
  if (UITSLUITING.test(tekst) && !ROUTERING.test(tekst)) {
    const alle = termen(tekst);
    const raak = alle.map((t) => ({ t, merk: merkVanTerm(t, stand) })).filter((x) => x.merk !== null);
    if (raak.length > 0) {
      const reden = `${raak.map((x) => `'${x.t}'`).join(", ")} lijkt op ${raak.map((x) => `"${x.merk}"`).join(", ")}, een merk of campagne van het account zelf: uitsluiten blokkeert kopers van dat merk`;
      // Alleen die termen eruit; de andere uitsluitingen in dezelfde actie blijven (een hele actie weggooien voor één term
      // schoot door). Zonder andere termen gaat de actie weg.
      const rest = raak.reduce((t, x) => zonderTerm(t, x.t), tekst);
      if (alle.length > raak.length && rest !== tekst && termen(rest).length > 0) return { soort: "herschreven", regel: "merk_uitsluiten", ingreep: rest, reden: `${reden}; die term(en) zijn eruit gehaald, de rest blijft` };
      return { soort: "weg", regel: "merk_uitsluiten", reden };
    }
  }
  return { soort: "door" };
}
