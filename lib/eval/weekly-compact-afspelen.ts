// ============================================================================
// WEEKLY_COMPACT AFSPELEN: stap 3 op VASTE invoer, met de oude en de compacte prompt naast elkaar.
// ============================================================================
//
// Waarom afspelen en geen verse runs: een verse weekly leest de uitvoer van eerdere runs van
// dezelfde dag. De route haalt de open punten van het sop_type op zonder datumgrens
// (buildOpenPointsBlock, "Nog open van je vorige runs") en zet ze in de prompt van stap 3, met
// getallen; de maandoverdracht verschuift als er tussendoor een maandrun draait; en stap 1 en 2
// draaien elke keer opnieuw. Op de vastgelegde Meta-set van 01:33 op 6 december stonden acht
// open punten van de run van 00:09, waaronder de stap bij Blog Traffic. Een reeks "eerst uit,
// dan aan" gaf de aan-runs dus de bevindingen van de uit-runs mee: dan meet je doorwerking, niet de
// schakelaar. Hier krijgen beide varianten dezelfde stap 1, stap 2 en sharedContext, byte voor byte
// uit één vastgelegde run; het enige verschil is het campagnedeel en de opdrachtzin.
//
// Wat hetzelfde is als de proefbank (lib/eval/proefbank.ts, niet gewijzigd): speelStap met de body
// van productie (proefVerzoek), het huidige hoofdmodel van het vastgelegde niveau en beleid, de
// kostenschatting (planAanroepen, schatKosten, kostenrem) en de lopende rem (maakKostenteller), de
// registratie in llm_usage met sop_type eval. Stap 3 is vrije tekst zonder productiecontrole; de
// proefbank telt daar de getallen die de brondata-toets niet herleidt, en dat doen we hier ook.
//
// Twee tellingen van niet-herleidbare getallen, omdat ze iets anders zeggen:
//   - productiegrond: de bronFeiten die de route in die variant meegeeft. Aan heeft daar de
//     weektabellen bij, uit niet; een correcte weeksom telt bij uit dus als niet herleidbaar.
//   - gelijke grond: voor beide varianten de volledige dagrijen plus de weektabellen. Dat is de
//     eerlijke vergelijking van wat het model verzint; de slaagregel kijkt hiernaar.
//
// Wat het niet meet: ketengedrag (stap 1 en 2 krijgen in productie geen andere invoer van de
// schakelaar, dus dat is hier geen gat) en de extractie daarna (stap 4 en 5 lezen de tekst van
// stap 3; hun bevindingen en cijfers zijn niet afgespeeld).

import { buildWeeklyStep3Prompt } from "@/lib/prompts/sop-prompts";
import { bouwBronFeiten, toetsTekst } from "@/lib/analysis/brondata-toets";
import type { Databeleid, Niveau } from "@/lib/analysis/model-registratie";
import type { Stap3Kanaal } from "@/lib/analysis/weekly-compact";
import { scoorTegenScenarios, kanalenVanSopType, cadansVanSopType, type EvaluatieUitslag } from "./demo-scenarios";
import {
  speelStap,
  planAanroepen,
  stelDeelnemersSamen,
  PlafondBereikt,
  type Deelnemer,
  type Kostenteller,
  type Plan,
  type ProefFixture,
  type RegistreerFn,
  type RoepFn,
  type StapResultaat,
} from "./proefbank";
import type { VastgelegdeAanroep } from "./vastlegging";
import {
  ontleedStap3,
  herbouwStap3,
  vindAccountType,
  eersteVerschil,
  controleerVolledigheid,
  kanaalVanSopType,
  muntje,
  actiesUitStap3,
} from "./weekly-compact-meting";

export type Variant = "uit" | "aan";

export interface AfspeelPaar {
  fixtureSet: string;
  kanaal: Stap3Kanaal;
  sopType: string;
  uit: ProefFixture;
  aan: ProefFixture;
  /** De brondata die de route in die variant aan de toets geeft. */
  bronUit: unknown[];
  bronAan: unknown[];
  /** Open punten in de sharedContext met de datum van de set zelf: uitvoer van een run van dezelfde dag. */
  openPuntenVanDag: number;
}

/** De datum in de naam van een proefbank-set ("...-2026-12-06T00:09:44"), of null. */
function datumVanSet(fixtureSet: string): string | null {
  return /(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}$/.exec(fixtureSet)?.[1] ?? null;
}

/**
 * Hoeveel regels in de context vóór stap 1 een datumlabel van de dag zelf dragen ("- [2026-12-06]
 * ..."): open punten uit een eerdere run van die dag. Zo'n set is nog steeds gepaard (beide
 * varianten zien hetzelfde), maar een bevinding die al in de context staat, kan het model
 * overnemen in plaats van uit de tabellen halen; dan meet hij niet of de compacte tabel haar draagt.
 */
export function telOpenPuntenVanDag(sharedContext: string, datum: string | null): number {
  if (!datum) return 0;
  return sharedContext.split("\n").filter((r) => r.includes(`[${datum}]`)).length;
}

/**
 * Bouwt uit een vastgelegde stap 3 en de bronFeiten van zijn extractiestap de twee varianten. Weigert
 * als de herbouw zonder schakelaar niet byte voor byte de vastgelegde prompt is (dan zou "uit" niet
 * zijn wat het model kreeg) of als de volledigheidstoets van de compacte tekst iets mist.
 */
export function bereidPaarVoor(fixtureSet: string, s3: VastgelegdeAanroep, bronFeiten: unknown[]): AfspeelPaar | { fout: string } {
  const kanaal = kanaalVanSopType(s3.sopType);
  if (!kanaal) return { fout: `${s3.sopType} is geen weekly van Meta, LinkedIn of Microsoft` };
  const invoer = ontleedStap3(kanaal, s3.userMessage, bronFeiten);
  if ("fout" in invoer) return { fout: invoer.fout };
  const uit = herbouwStap3(invoer, false);
  const verschil = eersteVerschil(uit.userMessage, s3.userMessage);
  if (verschil) return { fout: `herbouw zonder schakelaar wijkt af van de vastgelegde prompt, ${verschil}` };
  const type = vindAccountType(kanaal, invoer.goalsSection, s3.systemPrompt);
  if (!type) return { fout: "systemprompt zonder schakelaar wijkt af (geen accounttype past)" };
  const aan = herbouwStap3(invoer, true);
  const problemen = controleerVolledigheid(invoer.campagneRijen, aan.userMessage);
  if (problemen.length > 0) return { fout: `compacte tekst mist iets: ${problemen.slice(0, 3).join("; ")}` };

  const aanPayload: VastgelegdeAanroep = {
    ...s3,
    systemPrompt: buildWeeklyStep3Prompt(invoer.goalsSection, type, kanaal, { compact: true }),
    userMessage: aan.userMessage,
  };
  return {
    fixtureSet,
    kanaal,
    sopType: s3.sopType,
    // Uit is de vastgelegde aanroep zelf, niet de herbouw: die zijn gelijk (hierboven getoetst), en
    // zo staat er geen code tussen wat productie stuurde en wat hier gestuurd wordt.
    uit: { fixtureSet, step: 3, payload: s3 },
    aan: { fixtureSet, step: 3, payload: aanPayload },
    bronUit: bronFeiten,
    bronAan: [...bronFeiten, ...aan.bronFeitenExtra],
    openPuntenVanDag: telOpenPuntenVanDag(invoer.sharedContext, datumVanSet(fixtureSet)),
  };
}

/**
 * Het huidige hoofdmodel van het niveau onder het beleid: wat productie vandaag draait. Een set die
 * met een ander hoofdmodel is vastgelegd, speelt dus op het huidige; het script meldt dat.
 */
export function huidigeDeelnemer(niveau: Niveau, beleid: Databeleid): Deelnemer {
  const d = stelDeelnemersSamen({ niveaus: [niveau], beleid, alleenExtra: true }).find((x) => x.rol === "huidig");
  if (!d) throw new Error(`Geen hoofdmodel voor ${niveau} onder ${beleid}.`);
  return d;
}

export function planVoorAfspelen(paren: AfspeelPaar[], deelnemer: Deelnemer, herhalingen: number): Plan {
  return planAanroepen({ fixtures: paren.flatMap((p) => [p.uit, p.aan]), deelnemers: [deelnemer], herhalingen, beoordelaar: null });
}

/**
 * De volgorde van de aanroepen: per herhaling elk paar, uit en aan direct na elkaar, met per paar
 * en herhaling een vast geschudde volgorde. Zo vallen een trage periode bij de aanbieder of een
 * plafond halverwege niet allemaal op één variant.
 */
export function afspeelVolgorde(paren: AfspeelPaar[], herhalingen: number, zaad: string): Array<{ paar: AfspeelPaar; variant: Variant; herhaling: number }> {
  const uit: Array<{ paar: AfspeelPaar; variant: Variant; herhaling: number }> = [];
  for (let h = 1; h <= herhalingen; h++) {
    for (const p of paren) {
      const eerst: Variant = muntje(`${zaad}:${p.fixtureSet}:${h}`) ? "aan" : "uit";
      const daarna: Variant = eerst === "aan" ? "uit" : "aan";
      uit.push({ paar: p, variant: eerst, herhaling: h }, { paar: p, variant: daarna, herhaling: h });
    }
  }
  return uit;
}

export interface AfspeelRun {
  fixtureSet: string;
  kanaal: Stap3Kanaal;
  sopType: string;
  variant: Variant;
  herhaling: number;
  resultaat: StapResultaat;
  /** Niet herleidbare getallen tegen de volledige dagrijen plus de weektabellen (beide varianten gelijk). */
  nietHerleidbaarGelijkeGrond: number | null;
  scenarios: EvaluatieUitslag;
  acties: { KRITIEK: number; HOOG: number; MEDIUM: number };
}

export interface AfspeelDeps {
  roep: RoepFn;
  registreer?: RegistreerFn;
  apiKey: string;
  teller?: Kostenteller;
  nu?: () => number;
}

export async function speelAf(
  input: { paren: AfspeelPaar[]; deelnemer: Deelnemer; herhalingen: number; zaad: string; runKey: string },
  deps: AfspeelDeps
): Promise<{ runs: AfspeelRun[]; gestopt: string | null }> {
  const runs: AfspeelRun[] = [];
  for (const { paar, variant, herhaling } of afspeelVolgorde(input.paren, input.herhalingen, input.zaad)) {
    let resultaat: StapResultaat;
    try {
      resultaat = await speelStap(paar[variant], input.deelnemer, herhaling, deps, {
        bronFeitenVanSet: variant === "aan" ? paar.bronAan : paar.bronUit,
        runKey: `${input.runKey}:${paar.kanaal}:${variant}:${herhaling}`,
      });
    } catch (e) {
      if (e instanceof PlafondBereikt) return { runs, gestopt: e.message };
      throw e;
    }
    const tekst = resultaat.output;
    const acties = actiesUitStap3(tekst);
    const tel = (p: string) => acties.filter((a) => a.prioriteit === p).length;
    runs.push({
      fixtureSet: paar.fixtureSet,
      kanaal: paar.kanaal,
      sopType: paar.sopType,
      variant,
      herhaling,
      resultaat,
      nietHerleidbaarGelijkeGrond: tekst.trim() ? toetsTekst(tekst, bouwBronFeiten(paar.bronAan)).filter((c) => !c.herleidbaar).length : null,
      scenarios: scoorTegenScenarios(tekst, { kanalen: kanalenVanSopType(paar.sopType), cadans: cadansVanSopType(paar.sopType) }),
      acties: { KRITIEK: tel("KRITIEK"), HOOG: tel("HOOG"), MEDIUM: tel("MEDIUM") },
    });
  }
  return { runs, gestopt: null };
}

// ── De beslissing ───────────────────────────────────────────────────────────

/**
 * Het oordeel van de blinde lezer per paarbestand, zonder te weten welke letter welke variant is:
 * welke tekst beter is, en per tekst hoeveel acties KRITIEK/HOOG/MEDIUM van de ANDERE tekst erin
 * ontbreken (zelfde campagne, zelfde richting, zelfde bewijs).
 */
export interface BlindOordeel {
  beter: "A" | "B" | "gelijk";
  ontbrekendInA: number;
  ontbrekendInB: number;
}

export type Stand = "ja" | "nee" | "niet gemeten";

export interface KanaalBeslissing {
  kanaal: string;
  regels: Array<{ regel: string; stand: Stand; detail: string }>;
  uitslag: "GESLAAGD" | "NIET GESLAAGD" | "NIET VOLLEDIG GEMETEN";
}

/** De minimale besparing in prompt_tokens van stap 3 per paar (uit het voorstel). */
export const MIN_TOKENBESPARING = 14_000;

const gem = (xs: number[]) => (xs.length === 0 ? NaN : xs.reduce((a, b) => a + b, 0) / xs.length);
const r1 = (x: number) => Math.round(x * 10) / 10;

/**
 * De slaagregels per kanaal. GESLAAGD alleen als elke regel ja is; een regel die niet gemeten is
 * (geen blinde oordelen, een run die ontbreekt) maakt het NIET VOLLEDIG GEMETEN, nooit groen.
 *
 * Scenario's: stap 3 alleen, dus scenario's die vooral uit stap 1 en 2 komen blijven in beide
 * varianten gemist; dat is gelijk en telt niet. Een scenario "stabiel gevonden" is gevonden in
 * minstens twee derde van de uit-runs: alleen daar is een verschil geen ruis van drie herhalingen.
 */
export function beslisAfspelen(
  runs: AfspeelRun[],
  sleutel: Record<string, { A: string; B: string }> | null,
  oordelen: Record<string, BlindOordeel> | null,
  verwachtePerVariant: number
): KanaalBeslissing[] {
  const uit: KanaalBeslissing[] = [];
  for (const kanaal of [...new Set(runs.map((r) => r.kanaal))]) {
    const u = runs.filter((r) => r.kanaal === kanaal && r.variant === "uit");
    const a = runs.filter((r) => r.kanaal === kanaal && r.variant === "aan");
    const regels: KanaalBeslissing["regels"] = [];
    const compleet = u.length === verwachtePerVariant && a.length === verwachtePerVariant;
    const nm = (regel: string, detail: string) => regels.push({ regel, stand: "niet gemeten", detail });
    const jn = (regel: string, ok: boolean, detail: string) => regels.push({ regel, stand: ok ? "ja" : "nee", detail });

    if (!compleet) nm("alle runs gedraaid", `${u.length} uit en ${a.length} aan, verwacht ${verwachtePerVariant} per variant`);
    const fout = [...u, ...a].filter((r) => r.resultaat.fout || !r.resultaat.geldig);
    jn("0 fouten, 100% geldig", fout.length === 0, fout.length === 0 ? "alle runs gaven tekst" : `${fout.length} zonder tekst: ${fout.map((r) => `${r.variant}-${r.herhaling}`).join(", ")}`);

    if (u.length === 0 || a.length === 0) {
      nm("scenario's", "een variant heeft geen runs");
    } else {
      const gu = gem(u.map((r) => r.scenarios.gemist)), ga = gem(a.map((r) => r.scenarios.gemist));
      jn("gemist (gemiddeld) aan niet hoger dan uit", ga <= gu, `uit ${r1(gu)}, aan ${r1(ga)}`);
      const ids = [...new Set(u.flatMap((r) => r.scenarios.scenarios.filter((s) => s.status !== "buiten bereik").map((s) => s.id)))];
      const telStatus = (rs: AfspeelRun[], id: string, st: string) => rs.filter((r) => r.scenarios.scenarios.find((s) => s.id === id)?.status === st).length;
      const nieuwVals = ids.filter((id) => telStatus(a, id, "vals") > telStatus(u, id, "vals"));
      jn("geen scenario vaker vals bij aan", nieuwVals.length === 0, nieuwVals.length === 0 ? "geen" : nieuwVals.map((id) => `${id}: uit ${telStatus(u, id, "vals")}x, aan ${telStatus(a, id, "vals")}x`).join("; "));
      const drempelU = Math.ceil((u.length * 2) / 3), drempelA = Math.ceil((a.length * 2) / 3);
      const stabiel = ids.filter((id) => telStatus(u, id, "gevonden") >= drempelU);
      const verloren = stabiel.filter((id) => telStatus(a, id, "gevonden") < drempelA);
      jn("elk stabiel gevonden scenario blijft gevonden", verloren.length === 0,
        `${stabiel.length === 0 ? "geen scenario stabiel gevonden bij uit" : `stabiel bij uit: ${stabiel.join(", ")}`}${verloren.length ? `; bij aan niet meer: ${verloren.map((id) => `${id} (${telStatus(a, id, "gevonden")}/${a.length})`).join(", ")}` : ""}`);

      const hu = u.map((r) => r.nietHerleidbaarGelijkeGrond), ha = a.map((r) => r.nietHerleidbaarGelijkeGrond);
      if (hu.some((x) => x === null) || ha.some((x) => x === null)) nm("niet herleidbaar (gelijke grond)", "een run zonder tekst");
      else {
        const mu = gem(hu as number[]), ma = gem(ha as number[]);
        jn("niet herleidbaar (gelijke grond, gemiddeld) aan niet hoger dan uit", ma <= mu, `uit ${r1(mu)}, aan ${r1(ma)}`);
      }

      const pu = gem(u.map((r) => r.resultaat.promptTokens)), pa = gem(a.map((r) => r.resultaat.promptTokens));
      jn(`prompt_tokens stap 3 minstens ${MIN_TOKENBESPARING} lager`, pu - pa >= MIN_TOKENBESPARING, `uit ${Math.round(pu)}, aan ${Math.round(pa)}, verschil ${Math.round(pu - pa)}`);
    }

    const paren = sleutel ? Object.entries(sleutel).filter(([bestand]) => bestand.startsWith(`${kanaal}-paar-`)) : [];
    const beoordeeld = paren.filter(([bestand]) => oordelen?.[bestand]);
    if (paren.length === 0 || beoordeeld.length < paren.length) {
      nm("blinde lezing: aan gelijk of beter in minstens 80% van de paren", `${beoordeeld.length} van ${paren.length} paren beoordeeld`);
      nm("acties: aan mist er niet meer dan uit (+1)", `${beoordeeld.length} van ${paren.length} paren beoordeeld`);
    } else {
      let gelijkOfBeter = 0, missendAan = 0, missendUit = 0;
      for (const [bestand, s] of beoordeeld) {
        const o = oordelen![bestand];
        const aanIs: "A" | "B" = s.A.startsWith("aan") ? "A" : "B";
        if (o.beter === "gelijk" || o.beter === aanIs) gelijkOfBeter++;
        missendAan += aanIs === "A" ? o.ontbrekendInA : o.ontbrekendInB;
        missendUit += aanIs === "A" ? o.ontbrekendInB : o.ontbrekendInA;
      }
      const pct = Math.round((gelijkOfBeter / beoordeeld.length) * 100);
      jn("blinde lezing: aan gelijk of beter in minstens 80% van de paren", pct >= 80, `${gelijkOfBeter} van ${beoordeeld.length} (${pct}%)`);
      jn("acties: aan mist er niet meer dan uit (+1)", missendAan <= missendUit + 1, `ontbrekend bij aan ${missendAan}, bij uit ${missendUit}`);
    }

    const uitslag = regels.some((r) => r.stand === "nee") ? "NIET GESLAAGD"
      : regels.some((r) => r.stand === "niet gemeten") ? "NIET VOLLEDIG GEMETEN"
        : "GESLAAGD";
    uit.push({ kanaal, regels, uitslag });
  }
  return uit;
}

/** Het rapport in markdown: per run de cijfers, per kanaal de regels. */
export function afspeelRapport(runs: AfspeelRun[], beslissingen: KanaalBeslissing[], kop: string[]): string {
  const regels = [
    "# WEEKLY_COMPACT: stap 3 afgespeeld op vaste invoer",
    "",
    ...kop,
    "",
    "| run | geldig | prompt_tokens | completion | kosten $ | gevonden | gemist | vals | per scenario | niet herleidbaar (productiegrond) | niet herleidbaar (gelijke grond) | acties K/H/M |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|",
  ];
  for (const r of runs) {
    const per = r.scenarios.scenarios.filter((s) => s.status !== "buiten bereik").map((s) => `${s.id}:${s.status}`).join(" ");
    const x = r.resultaat;
    regels.push(`| ${r.kanaal}-${r.variant}-${r.herhaling} | ${x.geldig ? "ja" : `nee (${x.fout ?? "leeg"})`} | ${x.promptTokens} | ${x.completionTokens} | ${x.kostenUsd == null ? "?" : x.kostenUsd.toFixed(4)} | ${r.scenarios.gevonden} | ${r.scenarios.gemist} | ${r.scenarios.vals} | ${per} | ${x.gemarkeerd ?? "?"} | ${r.nietHerleidbaarGelijkeGrond ?? "?"} | ${r.acties.KRITIEK}/${r.acties.HOOG}/${r.acties.MEDIUM} |`);
  }
  for (const b of beslissingen) {
    regels.push("", `## ${b.kanaal}: ${b.uitslag}`, "", "| regel | stand | detail |", "|---|---|---|");
    for (const r of b.regels) regels.push(`| ${r.regel} | ${r.stand} | ${r.detail} |`);
  }
  return `${regels.join("\n")}\n`;
}
