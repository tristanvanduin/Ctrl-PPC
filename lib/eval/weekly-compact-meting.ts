// ============================================================================
// METEN VAN WEEKLY_COMPACT: een vastgelegde stap 3 terug ontleden en opnieuw opbouwen, met en
// zonder de compacte invoer. IO-vrij; scripts/meet-weekly-compact.ts haalt de data op.
// ============================================================================
//
// Waarom ontleden en niet opnieuw ophalen: de dagrijen in de database veranderen (de sync schrijft
// bij, de demo-seed wordt opnieuw gezaaid), en dan meet een herbouw iets anders dan wat het model
// kreeg. Een vastgelegde run heeft alles al: de prompt van stap 3 zelf en, in de controle van de
// extractiestap, de volledige brondata. Dat de herbouw ZONDER schakelaar de vastgelegde prompt
// byte voor byte teruggeeft, is daarmee meteen het bewijs dat de ontleding klopt; pas dan zegt de
// compacte variant op dezelfde invoer iets.
//
// Eén val: eval_fixtures.payload is jsonb, en jsonb sorteert de sleutels van een object (op lengte,
// dan alfabetisch). De rijen uit de brondata hebben dus een andere kolomvolgorde dan in de prompt.
// De volgorde komt terug uit de kopregel van de tabel in de prompt.

import { addDays } from "@/lib/reporting-date";
import { buildWeeklyStep3Prompt, type AccountType } from "@/lib/prompts/sop-prompts";
import { TECHNISCHE_KOLOMMEN } from "@/lib/analysis/prompt-table";
import { stap3Campagnedeel, weeklyStap3Bericht, isVerhoudingKolom, DAGGEM, EERDER_GEMETEN_PREFIX, type Stap3Kanaal } from "@/lib/analysis/weekly-compact";

type Rij = Record<string, unknown>;

const PLATFORM: Record<Stap3Kanaal, string> = { meta_ads: "Meta Ads", linkedin_ads: "LinkedIn Ads", microsoft_ads: "Microsoft Ads" };
const STAP2: Record<Stap3Kanaal, string> = {
  meta_ads: "Ad Set en Ad Bleeders",
  linkedin_ads: "Campagne en Creative Bleeders",
  microsoft_ads: "Keyword en Zoekterm Bleeders",
};

/**
 * Waar de tabellen van stap 3 in `bronFeiten` van de extractie staan: de volgorde van de lijst in
 * app/api/analysis/weekly/route.ts. Verschuift die lijst, dan faalt de herbouw op de bytevergelijking
 * en niet stil.
 */
const BRON_INDEX: Record<Stap3Kanaal, { campagnes: number; instellingen: number; impressie?: number }> = {
  meta_ads: { campagnes: 12, instellingen: 13 },
  linkedin_ads: { campagnes: 12, instellingen: 13 },
  microsoft_ads: { campagnes: 13, instellingen: 14, impressie: 15 },
};

const ACCOUNT_TYPES: AccountType[] = ["ecommerce_roas", "ecommerce_cpa", "leadgen_cpa", "leadgen_volume", "hybrid"];

export const OUDE_CAMPAGNEKOP = "## Campaign Performance (laatste 60 dagen, voor spend-anomalie WoW-check)\n```\n";

export function kanaalVanSopType(sopType: string): Stap3Kanaal | null {
  return sopType === "meta_weekly" ? "meta_ads" : sopType === "linkedin_weekly" ? "linkedin_ads" : sopType === "microsoft_weekly" ? "microsoft_ads" : null;
}

export interface Stap3Invoer {
  kanaal: Stap3Kanaal;
  clientId: string;
  periodStart: string;
  periodEnd: string;
  sharedContext: string;
  stap1: string;
  stap2: string;
  campagneRijen: Rij[];
  instellingen: Rij[];
  impressieaandeel?: Rij[];
  /** Het doelenblok van de systemprompt (bronFeiten[0] in de route). */
  goalsSection: string;
}

function tussen(tekst: string, begin: string, eind: string, vanaf = 0): { waarde: string; na: number } | null {
  const b = tekst.indexOf(begin, vanaf);
  if (b < 0) return null;
  const e = tekst.indexOf(eind, b + begin.length);
  if (e < 0) return null;
  return { waarde: tekst.slice(b + begin.length, e), na: e };
}

/** De kolomvolgorde uit het tabelblok dat direct na `kop` begint (met of zonder null-uitleg). */
function kolomvolgorde(tekst: string, kop: string): string[] | null {
  const i = tekst.indexOf(kop);
  if (i < 0) return null;
  const regels = tekst.slice(i + kop.length).split("\n");
  const kopregel = regels[0].startsWith("Tab-gescheiden.") ? regels[1] : regels[0];
  return kopregel.split("\t");
}

function herorden(rijen: unknown, volgorde: string[] | null): Rij[] {
  const lijst = (Array.isArray(rijen) ? rijen : []) as Rij[];
  if (!volgorde) return lijst;
  return lijst.map((r) => {
    const uit: Rij = {};
    for (const k of volgorde) if (k in r) uit[k] = r[k];
    // Een sleutel die niet in de kop stond, valt anders stil weg; zet hem achteraan, dan faalt de
    // bytevergelijking zichtbaar.
    for (const k of Object.keys(r)) if (!(k in uit)) uit[k] = r[k];
    return uit;
  });
}

/** Ontleedt een vastgelegde stap 3 (Meta, LinkedIn, Microsoft) met de brondata van zijn extractiestap. */
export function ontleedStap3(kanaal: Stap3Kanaal, userMessage: string, bronFeiten: unknown[]): Stap3Invoer | { fout: string } {
  const kop = new RegExp(`^Voer stap 3 \\(Budget & Spend Anomalies\\) en het afsluitende Weekoverzicht uit voor client "([^"]+)" \\(${PLATFORM[kanaal]}\\)\\.\\nPeriode: (\\d{4}-\\d{2}-\\d{2}) t/m (\\d{4}-\\d{2}-\\d{2})\\.`).exec(userMessage);
  if (!kop) return { fout: "kopregel van stap 3 niet gevonden" };
  const stap1Kop = "\n\n## Conclusie stap 1 (Account Health Check)\n";
  const stap2Kop = `\n\n## Conclusie stap 2 (${STAP2[kanaal]})\n`;
  const ctxEind = userMessage.indexOf(stap1Kop);
  if (ctxEind < 0) return { fout: "conclusie stap 1 niet gevonden" };
  const stap1 = tussen(userMessage, stap1Kop, stap2Kop, ctxEind);
  if (!stap1) return { fout: "conclusie stap 2 niet gevonden" };
  // Stap 2 eindigt bij de LAATSTE campagnekop: de modeltekst van stap 2 kan zelf koppen bevatten.
  const campKop = `\n\n${OUDE_CAMPAGNEKOP}`;
  const campBegin = userMessage.lastIndexOf(campKop);
  if (campBegin < stap1.na) return { fout: "campagnetabel niet gevonden" };
  const stap2 = userMessage.slice(stap1.na + stap2Kop.length, campBegin);

  const idx = BRON_INDEX[kanaal];
  const instellingenKop = kanaal === "meta_ads" ? "## Ad set-instellingen" : "## Campagne-instellingen";
  const instellingenBlok = (() => {
    const i = userMessage.indexOf(`\n\n${instellingenKop}`, campBegin);
    return i < 0 ? null : userMessage.slice(i + 2, userMessage.indexOf("```\n", i) + 4);
  })();
  const impressieKop = "## Impressieaandeel (budget_lost_is = aandeel gemist DOOR budget, rank_lost_is = gemist door positie)\n```\n";
  return {
    kanaal,
    clientId: kop[1],
    periodStart: kop[2],
    periodEnd: kop[3],
    sharedContext: userMessage.slice(kop[0].length, ctxEind),
    stap1: stap1.waarde,
    stap2,
    campagneRijen: herorden(bronFeiten[idx.campagnes], kolomvolgorde(userMessage.slice(campBegin), OUDE_CAMPAGNEKOP)),
    instellingen: herorden(bronFeiten[idx.instellingen], instellingenBlok ? kolomvolgorde(userMessage, instellingenBlok) : null),
    impressieaandeel: idx.impressie !== undefined ? herorden(bronFeiten[idx.impressie], kolomvolgorde(userMessage, impressieKop)) : undefined,
    goalsSection: typeof bronFeiten[0] === "string" ? bronFeiten[0] : "",
  };
}

/** Het venster dat de route ophaalde: daysAgo(60), en periodStart is daysAgo(14) van dezelfde dag. */
export function vensterStartVan(periodStart: string): string {
  return addDays(periodStart, -46);
}

export interface Herbouw {
  userMessage: string;
  bronFeitenExtra: unknown[];
}

export function herbouwStap3(invoer: Stap3Invoer, compact: boolean): Herbouw {
  const deel = stap3Campagnedeel(invoer.campagneRijen, { compact, vensterStart: vensterStartVan(invoer.periodStart) });
  return {
    userMessage: weeklyStap3Bericht({
      kanaal: invoer.kanaal, clientId: invoer.clientId, periodStart: invoer.periodStart, periodEnd: invoer.periodEnd,
      sharedContext: invoer.sharedContext, stap1: invoer.stap1, stap2: invoer.stap2,
      campagnedeel: deel.tekst, instellingen: invoer.instellingen, impressieaandeel: invoer.impressieaandeel,
    }),
    bronFeitenExtra: deel.bronFeiten,
  };
}

/** Het accounttype waarmee de vastgelegde systemprompt is gebouwd, of null als geen enkel past. */
export function vindAccountType(kanaal: Stap3Kanaal, goalsSection: string, systemPrompt: string): AccountType | null {
  return ACCOUNT_TYPES.find((t) => buildWeeklyStep3Prompt(goalsSection, t, kanaal) === systemPrompt) ?? null;
}

/** De eerste plek waar twee teksten verschillen, met wat context: genoeg om de oorzaak te zien. */
export function eersteVerschil(a: string, b: string): string | null {
  if (a === b) return null;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return `teken ${i} (lengtes ${a.length} en ${b.length}): ${JSON.stringify(a.slice(Math.max(0, i - 40), i + 60))} tegen ${JSON.stringify(b.slice(Math.max(0, i - 40), i + 60))}`;
}

// ── Volledigheid: staat alles wat het model nodig heeft in de compacte tekst? ──

/** Een tabelblok na `kop` terug als rijen (alle cellen als tekst). */
export function leesTabel(tekst: string, kop: string): { kolommen: string[]; rijen: Record<string, string>[]; nietGemeten: string[]; eerderGemeten: string[] } | null {
  const i = tekst.indexOf(kop);
  if (i < 0) return null;
  const begin = tekst.indexOf("```\n", i) + 4;
  const eind = tekst.indexOf("\n```", begin);
  const regels = tekst.slice(begin, eind).split("\n");
  if (regels[0].startsWith("Tab-gescheiden.")) regels.shift();
  const kolommen = regels.shift()!.split("\t");
  const nietGemeten: string[] = [];
  const eerderGemeten: string[] = [];
  const rijen: Record<string, string>[] = [];
  for (const r of regels) {
    if (r.startsWith("niet gemeten in deze periode: ")) { nietGemeten.push(...r.slice(30).split(", ")); continue; }
    if (r.startsWith(EERDER_GEMETEN_PREFIX)) { eerderGemeten.push(...r.slice(EERDER_GEMETEN_PREFIX.length).split(", ")); continue; }
    if (r.startsWith("(")) continue;
    const cellen = r.split("\t");
    rijen.push(Object.fromEntries(kolommen.map((k, j) => [k, cellen[j] ?? ""])));
  }
  return { kolommen, rijen, nietGemeten, eerderGemeten };
}

function num(v: unknown): number | null {
  if (typeof v === "number") return v;
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v);
  return null;
}

/**
 * Toetst de compacte tekst tegen de oorspronkelijke dagrijen, onafhankelijk van de rekencode: de
 * tabellen worden uit de TEKST teruggelezen. Geeft een lijst problemen; leeg is goed.
 *
 *   1. Elke kolom van het origineel is ergens: in de dagtabel; als "niet gemeten" (en dan echt in
 *      elke rij van het HELE venster leeg, niet alleen in de laatste 14 dagen); als "eerder gemeten"
 *      (leeg in de laatste 14 dagen, eerder niet, en dan in de weektotalen); of technisch.
 *   2. De dagtabel van de laatste 14 dagen heeft elke cel van het origineel voor die dagen.
 *   3. Per campagne telt de som over de weektotalen op tot de som van ALLE dagrijen in het venster:
 *      er is geen dag weggevallen buiten de laatste 14.
 *   4. Elke gemeten verhoudingskolom staat per week als daggemiddelde, en dat klopt per campagne en
 *      week met een eigen gemiddelde. Zonder deze toets meldde de controle "niets kwijt" terwijl de
 *      stap in de frequentie van 28 dagen terug uit de invoer was verdwenen: hij keek alleen naar de
 *      cellen van de laatste 14 dagen.
 *   5. De weekvergelijking klopt met een eigen som van de dagrijen.
 */
export function controleerVolledigheid(origineel: Rij[], compactTekst: string): string[] {
  const problemen: string[] = [];
  const dag = leesTabel(compactTekst, "## Campaign Performance (dagelijks, laatste 14 dagen");
  const week = leesTabel(compactTekst, "## Weektotalen per campagne");
  const vgl = leesTabel(compactTekst, "## Weekvergelijking per campagne");
  if (!dag || !week || !vgl) return ["een van de drie compacte tabellen ontbreekt"];

  const sleutel = origineel.some((r) => r.entity_id != null) ? "entity_id" : "entity_urn";
  const kolommen = [...new Set(origineel.flatMap((r) => Object.keys(r)))];
  const anker = origineel.map((r) => String(r.date)).reduce((a, b) => (b > a ? b : a));
  const van14 = addDays(anker, -13), van7 = addDays(anker, -6);
  const orig14 = origineel.filter((r) => String(r.date) >= van14);

  for (const k of kolommen) {
    if (TECHNISCHE_KOLOMMEN.includes(k)) continue;
    if (dag.kolommen.includes(k)) continue;
    if (dag.nietGemeten.includes(k)) {
      if (origineel.some((r) => r[k] != null)) problemen.push(`${k}: als niet gemeten gemeld, maar heeft een waarde in het venster`);
      continue;
    }
    if (dag.eerderGemeten.includes(k)) {
      if (orig14.some((r) => r[k] != null)) problemen.push(`${k}: als leeg in de laatste 14 dagen gemeld, maar heeft daar een waarde`);
      if (!origineel.some((r) => r[k] != null)) problemen.push(`${k}: als eerder gemeten gemeld, maar nergens in het venster gemeten`);
      if (!week.kolommen.includes(k) && !week.kolommen.includes(`${k}${DAGGEM}`)) problemen.push(`${k}: eerder gemeten, maar staat niet in de weektotalen`);
      continue;
    }
    problemen.push(`${k}: staat nergens in de compacte tekst`);
  }

  if (dag.rijen.length !== orig14.length) problemen.push(`dagtabel: ${dag.rijen.length} rijen, origineel ${orig14.length} in de laatste 14 dagen`);
  orig14.forEach((r, i) => {
    for (const k of dag.kolommen) {
      const verwacht = r[k] === null ? "null" : r[k] === undefined ? "" : String(r[k]).replace(/[\t\n\r]+/g, " ");
      if (dag.rijen[i]?.[k] !== verwacht) problemen.push(`dagtabel rij ${i} ${k}: ${dag.rijen[i]?.[k]} tegen ${verwacht}`);
    }
  });

  // Weektotalen: alleen optelbare, gemeten kolommen. Som per campagne over alle weken = som over
  // het hele venster.
  const campagnes = [...new Set(origineel.map((r) => String(r[sleutel])))];
  const optelbaar = week.kolommen.filter((k) => !["campagne", sleutel, "week_vanaf", "week_tm", "dagen_met_data"].includes(k) && !k.endsWith(DAGGEM));
  const verhoudingen = kolommen.filter((k) => isVerhoudingKolom(k) && origineel.some((r) => num(r[k]) !== null));
  for (const k of verhoudingen) {
    if (!week.kolommen.includes(`${k}${DAGGEM}`)) problemen.push(`weektotalen: verhoudingskolom ${k} heeft geen weekwaarde (${k}${DAGGEM}); zijn verloop buiten de laatste 14 dagen is weg`);
  }
  for (const c of campagnes) {
    const rijenC = origineel.filter((r) => String(r[sleutel]) === c);
    const weken = week.rijen.filter((w) => w[sleutel] === c);
    const dagen = weken.reduce((s, w) => s + Number(w.dagen_met_data), 0);
    const echteDagen = new Set(rijenC.map((r) => String(r.date))).size;
    if (dagen !== echteDagen) problemen.push(`weektotalen ${c}: ${dagen} dagen met data, origineel ${echteDagen}`);
    for (const k of optelbaar) {
      if (isVerhoudingKolom(k)) problemen.push(`weektotalen: verhoudingskolom ${k} is opgeteld`);
      const somWeken = weken.reduce((s, w) => s + (w[k] === "null" ? 0 : Number(w[k])), 0);
      const somDagen = rijenC.reduce((s, r) => s + (num(r[k]) ?? 0), 0);
      // Elke weeksom is op twee decimalen afgerond; over negen weken mag dat samen 0,05 schelen.
      if (Math.abs(somWeken - somDagen) > 0.05) problemen.push(`weektotalen ${c} ${k}: ${somWeken} tegen ${somDagen}`);
    }
    for (const k of verhoudingen) {
      const kol = `${k}${DAGGEM}`;
      if (!week.kolommen.includes(kol)) continue;
      for (const w of weken) {
        const waarden = rijenC.filter((r) => String(r.date) >= w.week_vanaf && String(r.date) <= w.week_tm).map((r) => num(r[k])).filter((n): n is number => n !== null);
        const verwacht = waarden.length === 0 ? null : waarden.reduce((a, b) => a + b, 0) / waarden.length;
        const staat = w[kol] === "null" ? null : Number(w[kol]);
        if (verwacht === null ? staat !== null : staat === null || Math.abs(staat - verwacht) > 0.00006) {
          problemen.push(`weektotalen ${c} ${w.week_vanaf} ${kol}: ${w[kol]} tegen ${verwacht}`);
        }
      }
    }
  }

  for (const c of campagnes) {
    const v = vgl.rijen.find((r) => r[sleutel] === c);
    if (!v) { problemen.push(`weekvergelijking: ${c} ontbreekt`); continue; }
    const s = (van: string, tm: string) => origineel.filter((r) => String(r[sleutel]) === c && String(r.date) >= van && String(r.date) <= tm)
      .reduce((t, r) => t + (num(r.spend) ?? 0), 0);
    const laatste = s(van7, anker), vorige = s(van14, addDays(anker, -7));
    if (Math.abs(Number(v.spend_laatste7) - laatste) > 0.005) problemen.push(`weekvergelijking ${c} spend_laatste7: ${v.spend_laatste7} tegen ${laatste}`);
    if (Math.abs(Number(v.spend_vorige7) - vorige) > 0.005) problemen.push(`weekvergelijking ${c} spend_vorige7: ${v.spend_vorige7} tegen ${vorige}`);
  }
  return problemen;
}

// ── De blinde lezing van de gepaarde meting ──────────────────────────────────

/** Een vast, herhaalbaar muntje per paar: dezelfde zaad geeft dezelfde letters. */
export function muntje(zaad: string): boolean {
  let h = 2166136261;
  for (let i = 0; i < zaad.length; i++) { h ^= zaad.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 2 === 0;
}

export interface BlindPaar {
  bestand: string;
  tekst: string;
  sleutel: { A: string; B: string };
}

/**
 * Per kanaal de i-de run zonder schakelaar naast de i-de run met, onder letters A en B die per
 * paar geschud zijn. In de tekst staat geen variant; de sleutel apart.
 */
export function maakBlindeParen(runs: Array<{ kanaal: string; variant: "uit" | "aan"; label: string; stap3: string }>, zaad: string): BlindPaar[] {
  const uit: BlindPaar[] = [];
  for (const kanaal of [...new Set(runs.map((r) => r.kanaal))]) {
    const u = runs.filter((r) => r.kanaal === kanaal && r.variant === "uit");
    const a = runs.filter((r) => r.kanaal === kanaal && r.variant === "aan");
    for (let i = 0; i < Math.min(u.length, a.length); i++) {
      const omgedraaid = muntje(`${zaad}:${kanaal}:${i}`);
      const [A, B] = omgedraaid ? [a[i], u[i]] : [u[i], a[i]];
      uit.push({
        bestand: `${kanaal}-paar-${i + 1}.md`,
        tekst: `# ${kanaal}, paar ${i + 1}: weekly stap 3\n\nZelfde klant, zelfde dag, zelfde model. Oordeel per actie (KRITIEK, HOOG, MEDIUM): staat hij in beide, met hetzelfde bewijs? Welke tekst is als geheel gelijk, beter of slechter?\n\n## A\n\n${A.stap3}\n\n## B\n\n${B.stap3}\n`,
        sleutel: { A: `${A.variant} (${A.label})`, B: `${B.variant} (${B.label})` },
      });
    }
  }
  return uit;
}

/** De acties uit het weekoverzicht, per prioriteit; voor de regel "elke actie komt terug". */
export function actiesUitStap3(tekst: string): Array<{ prioriteit: string; regel: string }> {
  const uit: Array<{ prioriteit: string; regel: string }> = [];
  for (const regel of tekst.split("\n")) {
    const m = /\[(KRITIEK|HOOG|MEDIUM)\]/.exec(regel);
    if (m) uit.push({ prioriteit: m[1], regel: regel.trim() });
  }
  return uit;
}
