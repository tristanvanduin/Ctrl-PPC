// De laatste laag van de Google-maandanalyse: samenvatting bovenaan, nabewerking en keuring.
//
// WAAROM
//
// De eerste echte maandanalyse (Meubelvoorbeeld.com, november 2026) kreeg van de jury 3,5 uit 10.
// De kwaliteitspoort keurde hem goed, en de zelfscore zei "Why-score 8,7, Actionability 9,2, Red
// flags: Geen". Wat de poort niet zag, en wat hier wordt gekeurd op de tekst zoals de lezer hem
// krijgt:
//
//  K1  "Account: Account" als object (32 keer in het document).
//  K2  Twee aanbevelingen met dezelfde beslisregel.
//  K3  Dezelfde handeling in meer dan twee secties (vijf keer: Recommendations, Tasks,
//      Route-to-task, Hypotheses, Execution detail).
//  K4  Tegenstrijdige statussen: stap 1 "OP SCHEMA", stap 13 "KRITIEK".
//  K5  Een bronstap zonder data ("Source steps: 1, 6, 7" terwijl stap 6 geen data had).
//  K6  De zelfscore van het model in de tekst.
//  K7  Interne veldnamen: "Materiële step-signalen", "previous_value", "Interne structured data
//      verborgen".
//  K8  "target" terwijl er geen doelen zijn ingesteld (client_targets leeg; 62 en 831 kwamen uit
//      de prognose): dat is een verwachting.
//  K9  "acute breuklijn" terwijl de maand binnen de spreiding van twaalf maanden valt.
//  K10 "In week 2026-11-16 is een breuklijn te identificeren" zonder weekdata per campagne.
//  K11 Geen samenvatting van hooguit tien regels bovenaan.
//  K12 "krimpende zoekmarkt" terwijl de Search-impressies jaar op jaar stegen (+69%).
//
// De nabewerking repareert wat de code zelf kan repareren (target -> verwachting zonder ingestelde
// doelen, weekclaims zonder weekdata); de keuring blokkeert wat dan nog overblijft.
//
// Bedragen in de valuta van het account via metValutateken (lib/format/bedrag.ts): "US$28.758" bij
// Meubelvoorbeeld.com, "€28.758" bij een euroklant, en zonder teken als de valuta onbekend is.

import type { MaandreeksAnalyse, TypeYoy } from "@/lib/analysis/maandreeks";
import { breukClaims, breuktaalToegestaan, vindOnterechteBreuktaal } from "@/lib/analysis/maandreeks";
import { bevatWeekclaim, zonderWeekclaim } from "@/lib/analysis/maand-segmenten";
import { metValutateken, normaliseerValuta } from "@/lib/format/bedrag";
import { corrigeerMomClaims, type CampagneMom } from "@/lib/analysis/maand-logtoets";

export const SAMENVATTING_KOP = "## Samenvatting";
/**
 * De merktekens om wat de code bovenaan zet (dekkingsregel en samenvatting): scoorTegenScenarios knipt
 * ze weg (zonderBerekendeSecties), zodat de evaluatieset alleen modeltekst scoort. Zonder merktekens
 * telde "ROAS valt BUITEN de spreiding" en de herhaling van de acties als modeltekst.
 */
export const BEREKEND_BOVENAAN_BEGIN = "<!-- berekend:samenvatting -->";
export const BEREKEND_BOVENAAN_EINDE = "<!-- /berekend:samenvatting -->";

/** Dekkingsregel en samenvatting tussen de merktekens; leeg blijft leeg. */
export function berekendBovenaan(delen: ReadonlyArray<string | null | undefined>): string {
  const tekst = delen.filter(Boolean).join("\n\n");
  return tekst ? `${BEREKEND_BOVENAAN_BEGIN}\n${tekst}\n${BEREKEND_BOVENAAN_EINDE}` : "";
}
export const MAX_SAMENVATTING_REGELS = 10;

const nl = (v: number | null | undefined, dec = 0): string =>
  v == null ? "n.v.t." : new Intl.NumberFormat("nl-NL", { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(v);
const metTeken = (v: number | null | undefined): string => (v == null ? "n.v.t." : `${v > 0 ? "+" : ""}${nl(v, 1)}%`);

export interface SamenvattingInvoer {
  maandreeks: MaandreeksAnalyse | null;
  types?: readonly TypeYoy[];
  aanbevelingen: ReadonlyArray<{ handeling: string; object: string }>;
  stappenZonderData: ReadonlyArray<{ nummer: number; naam: string }>;
  /**
   * De valuta van het account (leesKlantValuta). Onbekend of niet meegegeven: bedragen zonder teken,
   * met de zin dat ze in de valuta van het account staan. Nooit een geraden euroteken.
   */
  valuta?: string | null;
}

/** Hooguit tien regels, alleen uit berekende cijfers en de eindaanbevelingen. */
export function bouwSamenvatting(invoer: SamenvattingInvoer): string {
  const regels: string[] = [];
  const a = invoer.maandreeks;
  if (a?.focus) {
    const valuta = normaliseerValuta(invoer.valuta);
    const geld = (v: number | null | undefined) => (v == null ? "n.v.t." : metValutateken(nl(v), valuta));
    const valutaZin = valuta ? "" : " (bedragen in de valuta van het account)";
    regels.push(`- ${a.focusMaand}: kosten ${geld(a.focus.kosten)}, ${nl(a.focus.conversies, 1)} conversies, conversiewaarde ${geld(a.focus.waarde)}, ROAS ${nl(a.focus.roas, 2)}${valutaZin}.`);
    const s = a.spreiding.roas;
    if (s) {
      regels.push(`- ROAS ${a.buiten.roas ? "valt BUITEN" : "valt binnen"} de spreiding van de ${s.maanden} maanden ervoor (${nl(s.laagste, 2)} tot ${nl(s.hoogste, 2)}, mediaan ${nl(s.mediaan, 2)}).`);
    }
    if (a.yoy && a.vorigJaar) {
      const grootsteDaler = [...(invoer.types ?? [])].sort((x, y) => x.impressiesVerschil - y.impressiesVerschil)[0];
      // Impressies alleen wijzen het verkeerde type aan: Display verloor 1,31 mln vertoningen bij 6,8
      // conversies, Shopping ging van 88,4 naar 15,9 conversies. Beide staan er nu.
      const convVerschil = (t: TypeYoy) => (t.nu?.conversies ?? 0) - (t.vorigJaar?.conversies ?? 0);
      const grootsteConvDaler = [...(invoer.types ?? [])].sort((x, y) => convVerschil(x) - convVerschil(y))[0];
      const typeDeel = [
        grootsteDaler && grootsteDaler.impressiesVerschil < 0 ? `de grootste daling in impressies zit in ${grootsteDaler.type}` : "",
        grootsteConvDaler && convVerschil(grootsteConvDaler) < 0 ? `in conversies in ${grootsteConvDaler.type} (${nl(grootsteConvDaler.vorigJaar?.conversies ?? 0, 1)} naar ${nl(grootsteConvDaler.nu?.conversies ?? 0, 1)})` : "",
      ].filter(Boolean).join(", ");
      const typeZin = typeDeel ? `; ${typeDeel}` : "";
      regels.push(`- Tegen ${a.vorigJaar.maand}: conversies ${metTeken(a.yoy.conversies)}, kosten ${metTeken(a.yoy.kosten)}, impressies ${metTeken(a.yoy.impressies)}${typeZin}.`.replace(/\.\.$/, "."));
    }
  }
  if (invoer.stappenZonderData.length > 0) {
    regels.push(`- Niet bekeken, want geen data: ${invoer.stappenZonderData.map((s) => s.naam).join(", ")}.`);
  }
  const ruimte = MAX_SAMENVATTING_REGELS - regels.length - 1;
  const acties = invoer.aanbevelingen.slice(0, Math.max(0, ruimte));
  if (acties.length > 0) {
    regels.push("- Acties:");
    acties.forEach((r, i) => regels.push(`  ${i + 1}. ${r.handeling.replace(/[.\s]+$/, "")} (${r.object}).`));
  }
  return [SAMENVATTING_KOP, "", ...regels.slice(0, MAX_SAMENVATTING_REGELS)].join("\n");
}

// ── Nabewerking ─────────────────────────────────────────────────────────────

// "target" als woord, niet in "targeting", "TARGET_SPEND" of een biedstrategie ("Target CPA"). Ook
// niet als biedtarget: "CPA-target van 120", "tROAS-target", "biedtarget" en "verlaag het target naar
// 120" zijn een bod, geen verwachting (de opgeslagen taken zeggen daar ook "target").
const TARGET = /(?<!(?:cpa|roas|tcpa|troas|bied|bod)[-\s]?)(?<!(?:verlaag|verhoog|zet|wijzig|pas)\s+(?:het\s+|de\s+)?)\b(maand)?(T|t)arget(s)?\b(?!\s*(?:cpa|roas|impression|spend|_))/gi;

/** "target" wordt "verwachting" als er geen doelen zijn ingesteld; de getallen komen dan uit de prognose. */
export function targetWordtVerwachting(tekst: string): string {
  return tekst.replace(TARGET, (_m, maand: string | undefined, _t: string, meervoud: string | undefined) =>
    `${maand ? "maand" : ""}verwachting${meervoud ? "en" : ""}`);
}

export interface NabewerkingOpties {
  targetsIngesteld: boolean;
  weekdataPerEntiteit: boolean;
  /** De hele weken van het account in de focusmaand (week_start): een claim over zo'n week heeft een bron (ronde 3). */
  accountWeken?: ReadonlySet<string>;
  /**
   * De maandtotalen per campagne (momPerCampagne). Met deze kaart wordt elke "KPI X% stijgt/daalt
   * ten opzichte van voorgaande maand" nagerekend en waar nodig vervangen door het berekende getal.
   */
  momPerCampagne?: ReadonlyMap<string, CampagneMom>;
}

export function nabewerkMaandrapport(markdown: string, opties: NabewerkingOpties): string {
  let uit = markdown;
  if (!opties.targetsIngesteld) uit = targetWordtVerwachting(uit);
  if (!opties.weekdataPerEntiteit) uit = uit.split("\n").map((r) => (bevatWeekclaim(r, opties.accountWeken) ? zonderWeekclaim(r) : r)).join("\n");
  const mom = opties.momPerCampagne;
  if (mom && mom.size > 0) uit = uit.split("\n").map((r) => corrigeerMomClaims(r, mom)).join("\n");
  return uit;
}

// ── Keuring ─────────────────────────────────────────────────────────────────

export interface KeuringContext {
  stappenZonderData: ReadonlyArray<{ nummer: number; naam: string }>;
  stapStatussen?: ReadonlyArray<{ stap: number; status: string }>;
  maandreeks?: MaandreeksAnalyse | null;
  /** De breukdetector van de diagnoselaag bevestigt een breuk (K9 houdt dan niets tegen). */
  breukBevestigd?: boolean;
  weekdataPerEntiteit?: boolean;
  /** Zie NabewerkingOpties.accountWeken. */
  accountWeken?: ReadonlySet<string>;
  targetsIngesteld?: boolean;
  eisSamenvatting?: boolean;
  /** Search-impressies jaar op jaar als fractie (zoekImpressiesYoyFractie); > 0 = Search groeide. */
  zoekImpressiesYoy?: number | null;
}

function secties(markdown: string): Array<{ kop: string; regels: string[] }> {
  const uit: Array<{ kop: string; regels: string[] }> = [{ kop: "(begin)", regels: [] }];
  for (const regel of markdown.split("\n")) {
    const m = regel.match(/^##\s+(.+)$/);
    if (m) uit.push({ kop: m[1].trim(), regels: [] });
    else uit[uit.length - 1].regels.push(regel);
  }
  return uit;
}

const normaal = (t: string): string => t.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

const ACTIEREGEL = /^(?:Handeling:|-\s*Route summary:|-\s*Task summary:|-\s*Validation or exploitation step:|Alternative route:\s*[a-z ]+:)\s*(.+)$/i;

/**
 * Een zin die beide statussen noemt ("Stap 1 staat OP SCHEMA op volume tegen de verwachting; het
 * account is KRITIEK op rendement"): dat is de uitleg die de prompt van stap 13 vraagt als de
 * statussen verschillen. Een opsomming van statussen ("stap 1 OP SCHEMA, stap 13 KRITIEK") is geen
 * uitleg: er moet een woord bij staan dat zegt waaróp elk oordeel slaat.
 */
export function heeftStatusUitleg(markdown: string): boolean {
  const zinnen = markdown.split(/(?<=[.!?])\s+|\n+/);
  return zinnen.some((z) =>
    /\bop schema\b/i.test(z) && /\bkritiek\b/i.test(z) &&
    /\b(?:volume|verwachting|prognose|rendement|roas|cpa|conversiewaarde|omdat|want|terwijl)\b/i.test(z));
}

const KRIMPENDE_MARKT = /\bkrimpende\s+(?:\w+\s+)?(?:zoek)?markt\b|\b(?:zoek)?markt\s+(?:\w+\s+){0,2}krimpt\b|\bkrimpt\s+(?:de\s+)?(?:\w+\s+){0,2}(?:zoek)?markt\b/i;

/**
 * Zinnen die de daling aan een krimpende (zoek)markt toeschrijven. Stap 9 en de synthese van de
 * maandrun schreven "krimpende zoekmarkt (-61,2% YoY impressies)" en "de Amerikaanse markt krimpt
 * structureel", terwijl Search jaar op jaar van 15.932 naar 26.890 vertoningen ging (+69%): de
 * daling kwam uit Display en Shopping. Een ontkenning ("geen krimpende markt") telt niet.
 */
export function vindKrimpendeMarkt(tekst: string): string[] {
  return tekst.split(/(?<=[.!?])\s+|\n+/).map((z) => z.trim()).filter((z) => {
    const m = z.match(KRIMPENDE_MARKT);
    if (!m) return false;
    return !/\b(?:geen|niet|zonder)\b(?:\s+[^\s,;:]+){0,2}\s*$/i.test(z.slice(0, m.index ?? 0));
  });
}

export function keurMaandrapport(markdown: string, ctx: KeuringContext): string[] {
  const fouten: string[] = [];
  const delen = secties(markdown);

  // K1
  const accountAccount = (markdown.match(/\bAccount:\s*Account\b/g) ?? []).length;
  const accountObject = (markdown.match(/^Object:\s*Account\s*$/gm) ?? []).length;
  if (accountAccount + accountObject > 0) {
    fouten.push(`K1 sjabloonobject: "Account" als object (${accountAccount}x "Account: Account", ${accountObject}x "Object: Account").`);
  }

  // K2
  const aanbevelingen = delen.find((d) => d.kop === "Recommendations")?.regels ?? [];
  const regels = aanbevelingen.filter((r) => r.startsWith("Beslisregel:")).map((r) => normaal(r));
  const dubbel = regels.filter((r, i) => regels.indexOf(r) !== i);
  if (dubbel.length > 0) fouten.push(`K2 identieke beslisregels: ${dubbel.length} aanbeveling(en) met een beslisregel die er al stond.`);

  // K3
  const sectiesPerActie = new Map<string, Set<string>>();
  for (const deel of delen) {
    for (const regel of deel.regels) {
      const m = regel.trim().match(ACTIEREGEL);
      if (!m) continue;
      const sleutel = normaal(m[1]).slice(0, 80);
      if (sleutel.length < 15) continue;
      const set = sectiesPerActie.get(sleutel) ?? new Set<string>();
      set.add(deel.kop);
      sectiesPerActie.set(sleutel, set);
    }
  }
  const herhaald = [...sectiesPerActie.entries()].filter(([, set]) => set.size > 2);
  if (herhaald.length > 0) {
    fouten.push(`K3 herhaling: ${herhaald.length} handeling(en) staan in meer dan twee secties, bv. "${herhaald[0][0].slice(0, 60)}" in ${herhaald[0][1].size} secties.`);
  }

  // K4: alleen zonder uitleg. De prompt van stap 13 staat een verschil toe als het gezegd wordt
  // waarom (stap 1 meet volume tegen de verwachting, stap 13 het rendement); de poort volgt die regel.
  const statussen = ctx.stapStatussen ?? [];
  const opSchema = statussen.filter((s) => s.status === "OP SCHEMA").map((s) => s.stap);
  const kritiek = statussen.filter((s) => s.status === "KRITIEK").map((s) => s.stap);
  const kernstappen = [1, 13];
  if (opSchema.some((s) => kernstappen.includes(s)) && kritiek.some((s) => kernstappen.includes(s)) && !heeftStatusUitleg(markdown)) {
    fouten.push(`K4 tegenstrijdige statussen: stap ${opSchema.filter((s) => kernstappen.includes(s)).join(", ")} OP SCHEMA naast stap ${kritiek.filter((s) => kernstappen.includes(s)).join(", ")} KRITIEK.`);
  }

  // K5
  const leeg = new Set(ctx.stappenZonderData.map((s) => s.nummer));
  if (leeg.size > 0) {
    const bronregels = markdown.split("\n").filter((r) => /Source steps:/i.test(r));
    const metLeeg = bronregels.filter((r) => (r.split(":")[1] ?? "").split(/[,\s]+/).map(Number).some((n) => leeg.has(n)));
    if (metLeeg.length > 0) fouten.push(`K5 bronstap zonder data: ${metLeeg.length} regel(s) noemen stap ${[...leeg].join(", ")} als bron.`);
  }

  // K6
  if (/Why-score|Actionability-score|Red flags remaining:\s*Geen/i.test(markdown)) {
    fouten.push("K6 zelfscore van het model in de tekst (Why-score / Actionability-score / Red flags: Geen).");
  }

  // K7
  const intern = markdown.match(/Materiële step-signalen|previous_value|current_value|change_pct|top_3_findings|step_conclusion|Interne structured data verborgen/g) ?? [];
  if (intern.length > 0) fouten.push(`K7 interne veldnamen in de tekst: ${[...new Set(intern)].join(", ")}.`);

  // K8
  if (ctx.targetsIngesteld === false) {
    const targets = markdown.match(new RegExp(TARGET.source, "gi")) ?? [];
    if (targets.length > 0) fouten.push(`K8 "target" zonder ingestelde doelen (${targets.length}x): dit is een verwachting uit de prognose.`);
  }

  // K9
  // Bevestigt de breukdetector (lib/analysis/maand-v3/diagnose.ts, A-02) een breuk, dan mag het woord. Alleen
  // modeltekst: wat de code tussen de merktekens berekent, telt niet (zie onterechteBreukzinnen).
  const breuk = onterechteBreukzinnen(markdown, ctx);
  if (breuk.length > 0) fouten.push(`K9 breuktaal binnen de spreiding (${breuk.length} zin(nen)), bv. "${zinRondWoord(breuk[0].zin, breuk[0].woord)}" (woord: "${breuk[0].woord}").`);

  // K10
  if (ctx.weekdataPerEntiteit === false) {
    const week = markdown.split("\n").filter((r) => bevatWeekclaim(r, ctx.accountWeken));
    if (week.length > 0) fouten.push(`K10 weekclaim zonder weekdata (${week.length} regel(s)), bv. "${week[0].trim().slice(0, 90)}".`);
  }

  // K12
  if (ctx.zoekImpressiesYoy != null && ctx.zoekImpressiesYoy > 0) {
    const krimp = vindKrimpendeMarkt(markdown);
    if (krimp.length > 0) fouten.push(`K12 'krimpende markt' terwijl de Search-impressies jaar op jaar stegen (+${Math.round(ctx.zoekImpressiesYoy * 1000) / 10}%), bv. "${krimp[0].slice(0, 90)}".`);
  }

  // K11
  if (ctx.eisSamenvatting) {
    const s = delen.find((d) => `## ${d.kop}` === SAMENVATTING_KOP);
    const eersteKop = delen.find((d) => d.kop !== "(begin)");
    const aantal = s ? s.regels.filter((r) => r.trim() !== "" && !r.trim().startsWith("<!--")).length : 0;
    if (!s || eersteKop?.kop !== s.kop) fouten.push("K11 geen samenvatting bovenaan.");
    else if (aantal > MAX_SAMENVATTING_REGELS) fouten.push(`K11 samenvatting te lang: ${aantal} regels (hooguit ${MAX_SAMENVATTING_REGELS}).`);
  }

  return fouten;
}

// ── K9: breuktaal alleen in modeltekst, en weghalen in plaats van blokkeren ─────────────────────
//
// De hertest van 17 december 2026 leverde niets op: K9 blokkeerde op drie zinnen die de CODE schreef. Bij een
// conversieactie die uit de kolom Conversies is gehaald, zet renderKlantFormat achter de jaarregel "(kanttekening: de
// vergelijking loopt over een meetbreuk ...)", en de breuk- en mixdiagnose noemen in de bijlage dezelfde meetbreuk.
// "meetbreuk" staat in BREUKTAAL; het woord stond voorbij teken 90, dus de melding toonde alleen het begin van de
// jaarregel. Nu: (a) wat tussen de merktekens <!-- berekend:... --> staat, telt niet; (b) de melding toont de zin
// rond het woord en noemt het woord; (c) de route haalt een onterechte breukzin uit de modeltekst (haalBreuktaalWeg)
// en levert het rapport, en blokkeert alleen als er daarna geen modeltekst meer over is.
// Toets: lib/analysis/__k9_maandkeuring_test.ts.

const BEREKEND_BLOK = /<!-- berekend:([a-z0-9_-]+) -->[\s\S]*?<!-- \/berekend:\1 -->/g;

/** De markdown in stukken: berekend (tussen de merktekens, door de code geschreven) of modeltekst. */
function stukken(markdown: string): Array<{ tekst: string; berekend: boolean }> {
  const uit: Array<{ tekst: string; berekend: boolean }> = [];
  let vanaf = 0;
  for (const m of markdown.matchAll(BEREKEND_BLOK)) {
    const i = m.index ?? 0;
    if (i > vanaf) uit.push({ tekst: markdown.slice(vanaf, i), berekend: false });
    uit.push({ tekst: m[0], berekend: true });
    vanaf = i + m[0].length;
  }
  if (vanaf < markdown.length) uit.push({ tekst: markdown.slice(vanaf), berekend: false });
  return uit;
}

export interface BreukZin { zin: string; woord: string }

type BreukContext = Pick<KeuringContext, "maandreeks" | "breukBevestigd">;

function breukToegestaan(ctx: BreukContext): boolean {
  return ctx.breukBevestigd === true || breuktaalToegestaan(ctx.maandreeks ?? null);
}

/** De zinnen in de MODELTEKST die een breuk claimen terwijl dat hier niet mag, met het eerste breukwoord. */
export function onterechteBreukzinnen(markdown: string, ctx: BreukContext): BreukZin[] {
  if (breukToegestaan(ctx)) return [];
  const model = stukken(markdown).filter((s) => !s.berekend).map((s) => s.tekst).join("\n");
  return vindOnterechteBreuktaal(model, ctx.maandreeks ?? null).map((zin) => ({ zin, woord: breukClaims(zin)[0] ?? "" }));
}

/** Hooguit `max` tekens van de zin, rond het woord (de oude melding knipte op 90 en liet het woord weg). */
export function zinRondWoord(zin: string, woord: string, max = 90): string {
  if (zin.length <= max) return zin;
  const i = Math.max(0, zin.toLowerCase().indexOf(woord.toLowerCase()));
  const start = Math.max(0, Math.min(i - Math.floor((max - woord.length) / 2), zin.length - max));
  const eind = Math.min(zin.length, start + max);
  return `${start > 0 ? "…" : ""}${zin.slice(start, eind).trim()}${eind < zin.length ? "…" : ""}`;
}

const ZINGRENS = /(?<=[.!?])\s+/;
// Een opsommingsteken en een vetgedrukte kop ("**Stap 1, Account.**") horen bij de regel, niet bij de zin.
const REGELKOP = /^(\s*(?:[-*]|\d+\.)\s+)?(\*\*[^*]+\*\*\s*)?/;
const isInhoud = (regel: string): boolean => {
  const t = regel.trim();
  return t !== "" && !t.startsWith("#") && !t.startsWith("<!--") && t.replace(REGELKOP, "").trim() !== "";
};

/**
 * Haalt de onterechte breukzinnen uit de modeltekst; het berekende deel blijft ongewijzigd. Een regel waarvan niets
 * overblijft, gaat weg. Een zin in een tabelrij (met "|") blijft staan: die rij is niet zonder schade te knippen, en
 * K9 houdt hem dan tegen. `kernWeg`: er was modeltekst en er is er na het weghalen geen meer over; dan blokkeert de
 * route (K9), anders wordt het rapport geleverd met de weggehaalde zinnen in de keuring.
 */
export function haalBreuktaalWeg(markdown: string, ctx: BreukContext): { tekst: string; weg: BreukZin[]; kernWeg: boolean } {
  if (breukToegestaan(ctx)) return { tekst: markdown, weg: [], kernWeg: false };
  const weg: BreukZin[] = [];
  let inhoudVoor = 0, inhoudNa = 0;
  const delen = stukken(markdown).map((s) => {
    if (s.berekend) return s.tekst;
    const regels: string[] = [];
    for (const regel of s.tekst.split("\n")) {
      if (isInhoud(regel)) inhoudVoor++;
      const kop = regel.match(REGELKOP)?.[0] ?? "";
      const zinnen = regel.slice(kop.length).split(ZINGRENS);
      const blijft = zinnen.filter((zin) => {
        const woord = zin.includes("|") ? undefined : breukClaims(zin)[0];
        if (woord) weg.push({ zin: zin.trim(), woord });
        return !woord;
      });
      if (blijft.length === zinnen.length) regels.push(regel);
      else if (blijft.some((z) => z.trim() !== "")) regels.push(`${kop}${blijft.join(" ")}`);
      // Anders: niets over van de regel, ook de kop niet.
    }
    const tekst = regels.join("\n").replace(/\n{3,}/g, "\n\n");
    inhoudNa += tekst.split("\n").filter(isInhoud).length;
    return tekst;
  });
  return { tekst: delen.join(""), weg, kernWeg: weg.length > 0 && inhoudVoor > 0 && inhoudNa === 0 };
}

/** De melding voor de keuring: wat er uit de modeltekst is gehaald (of, met kernWeg, waarom er niet geleverd wordt). */
export function breuktaalWegMelding(weg: readonly BreukZin[], kernWeg: boolean): string {
  const voorbeeld = weg[0] ? ` bv. "${zinRondWoord(weg[0].zin, weg[0].woord)}" (woord: "${weg[0].woord}")` : "";
  return kernWeg
    ? `K9 breuktaal binnen de spreiding: na het weghalen van ${weg.length} zin(nen) blijft er geen modeltekst over,${voorbeeld}.`
    : `K9 breuktaal binnen de spreiding: ${weg.length} zin(nen) uit de modeltekst gehaald,${voorbeeld}.`;
}

// ── Geblokkeerde tekst bewaren ──────────────────────────────────────────────

/** Hoeveel tekens van een geblokkeerde eindtekst in generation_jobs.metadata gaan. */
export const MAX_GEBLOKKEERDE_TEKENS = 200_000;

/**
 * De eindtekst van een geblokkeerde maandrun met de redenen, voor generation_jobs.metadata (jsonb, geen migratie). Op
 * 17 december was de geblokkeerde tekst nergens bewaard en was niet te zien welke zin K9 tegenhield.
 */
export function geblokkeerdeTekst(markdown: string, redenen: readonly string[]): { deliverable_markdown: string; redenen: string[]; afgekapt: boolean; tekens: number } {
  return {
    deliverable_markdown: markdown.slice(0, MAX_GEBLOKKEERDE_TEKENS),
    redenen: [...redenen],
    afgekapt: markdown.length > MAX_GEBLOKKEERDE_TEKENS,
    tekens: markdown.length,
  };
}

// ── Totalen van een run ─────────────────────────────────────────────────────

interface StapTelling { stepNumber: number; tokensUsed: number; latencyMs: number }

/**
 * Tokens en duur van een maandrun. Stap 7 staat in `steps` als de samenvoeging van 7A en 7B (plus
 * een eventuele herstelpoging), en 7A (71), 7B (72) en die herstelpoging (7) staan óók in
 * `machineSteps`. De oude som telde ze dus twee keer: de maandrun van 8 december meldde 890.631
 * tokens, llm_usage telde er 557.572; het verschil was precies 7A+7B (333.059).
 * De duur van de samenvoeging telt alleen 7A en 7B, dus daar telt de herstelpoging wel apart.
 */
export function runTotalen(steps: readonly StapTelling[], machineSteps: readonly StapTelling[]): { tokens: number; latencyMs: number } {
  const tokens = [...steps, ...machineSteps.filter((s) => s.stepNumber !== 71 && s.stepNumber !== 72 && s.stepNumber !== 7)]
    .reduce((som, s) => som + (s.tokensUsed || 0), 0);
  const latencyMs = [...steps, ...machineSteps.filter((s) => s.stepNumber !== 71 && s.stepNumber !== 72)]
    .reduce((som, s) => som + (s.latencyMs || 0), 0);
  return { tokens, latencyMs };
}
