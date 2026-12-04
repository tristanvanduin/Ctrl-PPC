// ============================================================================
// DE PROEFBANK VOOR HET BESLISNIVEAU: zoektermclassificatie en de geverifieerde cascade
// ============================================================================
//
// Twee proeven, naast de stappenproef van lib/eval/proefbank.ts en met dezelfde regels:
// geen aanroep zonder --bevestig-kosten en een --max-euro waar de BOVENGRENS onder blijft, en een
// lopende rem (maakKostenteller) die stopt vóór een aanroep die het plafond kan passeren.
//
// 1. ZOEKTERMEN. Legt het huidige pad (het lichte niveau, per batch, ZOEKTERMEN_BESLISSER=model)
//    en het beslismodelpad (per term, ZOEKTERMEN_BESLISSER=beslismodel, met terugval op het
//    modelpad) op dezelfde zoektermen, en scoort tegen de gelabelde referentielijst
//    (zoekterm-referentie.ts): precisie en recall per label, VALSE NEGATIVES (een term die geen
//    negative hoort te zijn, als irrelevant_negatief: duur), ook NA de vangrails, gemiste
//    negatives, kosten en duur. Beide paden gebruiken de productiecode: het bericht en de
//    koppeling uit zoekterm-modelpad.ts, de classificatie uit zoekterm-beslisser.ts, de vangrails
//    uit search-term-guardrails.ts.
//
//    Vastleggen: een set is een JSON-bestand (ZoektermFixture). `zoektermFixtureUitDemo` maakt hem
//    uit de referentielijst met de gereconstrueerde demo-context; een set uit een echte run kan
//    dezelfde vorm hebben. Bij een set zonder referentie wordt alleen kosten en duur gemeten.
//
// 2. CASCADE. Speelt vastgelegde stappen (eval_fixtures, zoals de stappenproef) af zonder cascade
//    (het niveau van de stap, zoals vandaag) en met (licht, controle door het beslismodel, bij
//    afwijzing het niveau van de stap), en legt de productiecontrole (controleer) en de kosten
//    naast elkaar. Stappen die al op licht draaien, slaan we over: daar is niets goedkopers.
//
// Wat hij niet meet: de rest van de zoektermroute (productcontext, opslaan, voorstellen) en of de
// demo-context lijkt op de live context van een echte klant; bij de cascade het ketengedrag.

import type { NiveauVerzoek } from "@/lib/analysis/llm-router";
import { verbruikVanFout, type OpenRouterResponse, type BeslisRespons } from "@/lib/analysis/openrouter-client";
import { niveauInstelling, redeneerruimte, beslisInstelling, schattingsprijzenUsd, type Databeleid, type Niveau } from "@/lib/analysis/model-registratie";
import { USD_PER_EUR, usageUitRespons, usageUitBeslissing, type buildUsageRow } from "@/lib/analysis/o2-targets-cost";
import { buildSearchTermAnalysisPrompt } from "@/lib/prompts/search-term-prompts";
import { applySearchTermGuardrails } from "@/lib/analysis/search-term-guardrails";
import { fixMojibake } from "@/lib/analysis/sanitize";
import {
  geldigeRuweItems,
  koppelModelOordelen,
  zoektermBatchBericht,
  ZOEKTERM_BATCHGROOTTE,
  ZOEKTERM_MAX_TOKENS,
  type VerdictWithData,
  type ZoektermRij,
} from "@/lib/analysis/zoekterm-modelpad";
import {
  classificeerMetBeslismodel,
  labelVanOordeel,
  labelVraag,
  zoektermState,
  ZOEKTERM_LABELS,
  type BeslisFn,
  type ZoektermLabel,
} from "@/lib/analysis/zoekterm-beslisser";
import { CASCADE_CRITERIA, draaiMetCascade, type CascadeUitkomst } from "@/lib/analysis/geverifieerde-cascade";
import { ZOEKTERM_REFERENTIE, DEMO_CONTEXTBLOK, rijSleutel, type ReferentieItem } from "./zoekterm-referentie";
import {
  TEKENS_PER_TOKEN,
  PlafondBereikt,
  bronFeitenVanSet,
  controleer,
  proefVerzoek,
  kostenrem,
  maakKostenteller,
  prijsVoor,
  prijzenUitModellijst,
  prijzenUitZdrLijst,
  schatKosten,
  type Kostenteller,
  type GeplandeAanroep,
  type ProefFixture,
} from "./proefbank";

const tokensVan = (tekst: string) => Math.ceil(tekst.length / TEKENS_PER_TOKEN);
type RegistreerFn = (rij: Parameters<typeof buildUsageRow>[0]) => Promise<void>;

// ── De zoektermset ──────────────────────────────────────────────────────────

export const ZOEKTERM_FIXTURE_VERSIE = 1 as const;

export interface ZoektermFixture {
  versie: typeof ZOEKTERM_FIXTURE_VERSIE;
  soort: "zoektermen";
  set: string;
  /** Waar de set vandaan komt (demo-reconstructie of een echte run). */
  bron: string;
  vastgelegdOp: string;
  systemPrompt: string;
  contextBlok: string;
  rijen: ZoektermRij[];
  /** Per rijsleutel het referentielabel; leeg = alleen kosten en duur. */
  referentie: Record<string, ZoektermLabel>;
}

/** Vastleggen uit de demo: de referentielijst, de gereconstrueerde context, de prompt van productie. */
export function zoektermFixtureUitDemo(nu: Date, referentie: readonly ReferentieItem[] = ZOEKTERM_REFERENTIE): ZoektermFixture {
  return {
    versie: ZOEKTERM_FIXTURE_VERSIE,
    soort: "zoektermen",
    set: "demo-greentech:zoektermen",
    bron: "lib/eval/zoekterm-referentie.ts (demo-seed; context gereconstrueerd)",
    vastgelegdOp: nu.toISOString(),
    systemPrompt: buildSearchTermAnalysisPrompt(),
    contextBlok: DEMO_CONTEXTBLOK,
    rijen: referentie.map((r) => ({ ...r.rij })),
    referentie: Object.fromEntries(referentie.map((r) => [rijSleutel(r.rij), r.label])),
  };
}

/** Leest een vastgelegde set; weigert hardop wat niet klopt. */
export function leesZoektermFixture(ruw: unknown): ZoektermFixture {
  const f = ruw as Partial<ZoektermFixture> | null;
  if (!f || f.soort !== "zoektermen" || f.versie !== ZOEKTERM_FIXTURE_VERSIE) throw new Error(`Geen zoektermset van versie ${ZOEKTERM_FIXTURE_VERSIE}.`);
  if (typeof f.systemPrompt !== "string" || typeof f.contextBlok !== "string" || !Array.isArray(f.rijen) || f.rijen.length === 0) {
    throw new Error("Zoektermset mist systemPrompt, contextBlok of rijen.");
  }
  for (const [k, l] of Object.entries(f.referentie ?? {})) {
    if (!(ZOEKTERM_LABELS as readonly string[]).includes(l)) throw new Error(`Referentie ${k}: onbekend label ${l}.`);
  }
  return { ...f, referentie: f.referentie ?? {} } as ZoektermFixture;
}

// ── Scoren ──────────────────────────────────────────────────────────────────

export interface ZoektermVoorspelling {
  label: ZoektermLabel;
  /** Na de vangrails: zou de term een uitsluiting worden (negative_exact of negative_phrase)? */
  negatiefNaVangrails: boolean;
  via: "model" | "beslismodel" | "terugval";
}

export interface LabelScore { tp: number; fp: number; fn: number; precisie: number | null; recall: number | null }

export interface ZoektermScore {
  totaal: number;
  juist: number;
  perLabel: Record<ZoektermLabel, LabelScore>;
  /** Geen voorspelling voor een term uit de referentie. */
  gemist: string[];
  /** Referentie NIET irrelevant_negatief, voorspeld als irrelevant_negatief. */
  valseNegatives: string[];
  /** Referentie NIET irrelevant_negatief, en na de vangrails een uitsluiting. */
  valseNegativesNaVangrails: string[];
  /** Referentie irrelevant_negatief, niet als zodanig voorspeld. */
  gemisteNegatives: string[];
}

export function scoorZoektermen(referentie: Record<string, ZoektermLabel>, voorspeld: ReadonlyMap<string, ZoektermVoorspelling>): ZoektermScore {
  const perLabel = Object.fromEntries(ZOEKTERM_LABELS.map((l) => [l, { tp: 0, fp: 0, fn: 0, precisie: null, recall: null }])) as Record<ZoektermLabel, LabelScore>;
  const s: ZoektermScore = { totaal: 0, juist: 0, perLabel, gemist: [], valseNegatives: [], valseNegativesNaVangrails: [], gemisteNegatives: [] };
  for (const [sleutel, echt] of Object.entries(referentie)) {
    s.totaal += 1;
    const v = voorspeld.get(sleutel);
    const leesbaar = sleutel.replace(/␟/g, " | ");
    if (!v) {
      s.gemist.push(leesbaar);
      perLabel[echt].fn += 1;
      if (echt === "irrelevant_negatief") s.gemisteNegatives.push(leesbaar);
      continue;
    }
    if (v.label === echt) { s.juist += 1; perLabel[echt].tp += 1; }
    else { perLabel[echt].fn += 1; perLabel[v.label].fp += 1; }
    if (echt !== "irrelevant_negatief" && v.label === "irrelevant_negatief") s.valseNegatives.push(leesbaar);
    if (echt !== "irrelevant_negatief" && v.negatiefNaVangrails) s.valseNegativesNaVangrails.push(leesbaar);
    if (echt === "irrelevant_negatief" && v.label !== "irrelevant_negatief") s.gemisteNegatives.push(leesbaar);
  }
  for (const l of ZOEKTERM_LABELS) {
    const x = perLabel[l];
    x.precisie = x.tp + x.fp > 0 ? x.tp / (x.tp + x.fp) : null;
    x.recall = x.tp + x.fn > 0 ? x.tp / (x.tp + x.fn) : null;
  }
  return s;
}

// ── Eén zoektermrun ─────────────────────────────────────────────────────────

export type ZoektermDeelnemer = "model" | "beslismodel";

export interface ZoektermDeps {
  /** Het lichte niveau, ZONDER terugval (callProefModel met het hoofdmodel van licht). */
  roepLicht: (opts: NiveauVerzoek) => Promise<OpenRouterResponse>;
  /** Het beslisniveau (callBeslissen). */
  beslis: BeslisFn;
  apiKey: string;
  beleid: Databeleid;
  teller?: Kostenteller;
  registreer?: RegistreerFn;
  runKey: string;
  nu?: () => number;
}

export interface ZoektermRun {
  deelnemer: ZoektermDeelnemer;
  herhaling: number;
  voorspellingen: Map<string, ZoektermVoorspelling>;
  /** Wat de beslissing zelf koos, vóór de drempel (alleen het beslismodelpad). */
  ruweLabels: Record<string, string>;
  modelAanroepen: number;
  beslisAanroepen: number;
  terugval: number;
  kostenUsd: number | null;
  duurMs: number;
  fouten: string[];
}

/** Per oordeel uit het modelpad het label, met de intentie uit de ruwe uitvoer (de koppeling stript die). */
function modelLabels(rawOutput: string, results: VerdictWithData[]): Map<VerdictWithData, ZoektermLabel> {
  const ruw = geldigeRuweItems(rawOutput);
  const uit = new Map<VerdictWithData, ZoektermLabel>();
  for (const r of results) {
    const item = ruw.find((i) => i.searchTerm === r.searchTerm && i.campaignName === r.campaignName && i.adGroupName === r.adGroupName)
      ?? ruw.find((i) => i.searchTerm === r.searchTerm);
    const intentType = typeof item?.intentType === "string" ? (item.intentType as VerdictWithData["intentType"]) : undefined;
    uit.set(r, labelVanOordeel({ ...r, intentType }));
  }
  return uit;
}

export async function speelZoektermen(fx: ZoektermFixture, deelnemer: ZoektermDeelnemer, herhaling: number, deps: ZoektermDeps): Promise<ZoektermRun> {
  const nu = deps.nu ?? Date.now;
  const run: ZoektermRun = { deelnemer, herhaling, voorspellingen: new Map(), ruweLabels: {}, modelAanroepen: 0, beslisAanroepen: 0, terugval: 0, kostenUsd: null, duurMs: 0, fouten: [] };
  const telKosten = (k: number | null) => { if (k != null && Number.isFinite(k)) run.kostenUsd = (run.kostenUsd ?? 0) + k; };
  const licht = niveauInstelling("licht", deps.beleid);
  const beslisModel = beslisInstelling(deps.beleid).hoofd.model;
  const start = nu();
  const verzameld: Array<{ v: VerdictWithData; label: ZoektermLabel; via: ZoektermVoorspelling["via"] }> = [];

  // Het modelpad zoals de route: per batch, één herhaling bij een onleesbaar antwoord of een fout.
  const modelpad = async (rijen: readonly ZoektermRij[], via: ZoektermVoorspelling["via"]) => {
    for (let i = 0; i < rijen.length; i += ZOEKTERM_BATCHGROOTTE) {
      const batch = rijen.slice(i, i + ZOEKTERM_BATCHGROOTTE);
      const batchNum = Math.floor(i / ZOEKTERM_BATCHGROOTTE) + 1;
      const bericht = zoektermBatchBericht(fx.contextBlok, batch, batchNum);
      for (let poging = 0; poging < 2; poging++) {
        deps.teller?.voorAanroep(licht.hoofd.model, tokensVan(fx.systemPrompt + bericht), ZOEKTERM_MAX_TOKENS + redeneerruimte(licht.hoofd));
        run.modelAanroepen += 1;
        try {
          const r = await deps.roepLicht({ apiKey: deps.apiKey, systemPrompt: fx.systemPrompt, userMessage: bericht, maxTokens: ZOEKTERM_MAX_TOKENS, label: `proefbank-search-terms-batch-${batchNum}` });
          telKosten(r.kostenUsd);
          deps.teller?.na(licht.hoofd.model, r);
          if (deps.registreer) await deps.registreer({ runKey: deps.runKey, sopType: "eval", stepLabel: "Zoektermen (proefbank)", callLabel: `proefbank-zoektermen-${via}`, ...usageUitRespons(r) });
          // Zoals de route: eerst fixMojibake, dan koppelen.
          const ruw = fixMojibake(r.output);
          const k = koppelModelOordelen(ruw, batch);
          if (!k.success && poging === 0) continue;
          const labels = modelLabels(ruw, k.results);
          for (const v of k.results) verzameld.push({ v, label: labels.get(v)!, via });
          break;
        } catch (e) {
          if (e instanceof PlafondBereikt) throw e;
          const v = verbruikVanFout(e);
          telKosten(v.kostenUsd);
          deps.teller?.na(licht.hoofd.model, v);
          if (poging === 1) run.fouten.push(e instanceof Error ? e.message.slice(0, 200) : String(e));
        }
      }
    }
  };

  if (deelnemer === "model") {
    await modelpad(fx.rijen, "model");
  } else {
    const vraagTekst = JSON.stringify(labelVraag());
    // classificeerMetBeslismodel vangt elke fout per term (die term valt terug); een plafondstop moet
    // de proef stoppen, dus die onthouden we hier en gooien hem daarna opnieuw.
    let plafond: PlafondBereikt | null = null;
    const b = await classificeerMetBeslismodel({
      rijen: fx.rijen, contextBlok: fx.contextBlok, apiKey: deps.apiKey, label: "proefbank-zoektermen-beslis", gelijktijdig: 1,
      beslis: async (o) => {
        if (plafond) throw plafond;
        try { deps.teller?.voorAanroep(beslisModel, tokensVan(JSON.stringify(o.state) + vraagTekst), 0); }
        catch (e) { if (e instanceof PlafondBereikt) plafond = e; throw e; }
        run.beslisAanroepen += 1;
        const r: BeslisRespons = await deps.beslis(o);
        telKosten(r.kostenUsd);
        deps.teller?.na(beslisModel, r);
        if (deps.registreer) await deps.registreer({ runKey: deps.runKey, sopType: "eval", stepLabel: "Zoektermen (proefbank)", callLabel: "beslissen", ...usageUitBeslissing(r) });
        return r;
      },
    });
    if (plafond) throw plafond;
    for (const o of b.oordelen) {
      run.ruweLabels[rijSleutel(o)] = o.beslisLabel;
      const { beslisLabel: _l, beslisZekerheid: _z, ...v } = o;
      verzameld.push({ v, label: labelVanOordeel(v), via: "beslismodel" });
    }
    run.terugval = b.terugval.length;
    if (b.terugval.length > 0) await modelpad(b.terugval.map((t) => t.rij), "terugval");
  }

  // De vangrails op een kopie: wat er na de vangrails een uitsluiting zou worden.
  const kopie = verzameld.map(({ v }) => ({ ...v }));
  applySearchTermGuardrails(kopie);
  verzameld.forEach(({ v, label, via }, i) => {
    const na = kopie[i];
    run.voorspellingen.set(rijSleutel(v), { label, via, negatiefNaVangrails: na.recommendedAction === "negative_exact" || na.recommendedAction === "negative_phrase" });
  });
  run.duurMs = nu() - start;
  return run;
}

/** De geplande aanroepen van een zoektermproef, voor de bovengrens (schatKosten). */
export function planZoektermen(fx: ZoektermFixture, deelnemers: readonly ZoektermDeelnemer[], herhalingen: number, beleid: Databeleid): GeplandeAanroep[] {
  const licht = niveauInstelling("licht", beleid).hoofd;
  const beslisModel = beslisInstelling(beleid).hoofd.model;
  const vraagTekst = JSON.stringify(labelVraag());
  const modelpad = (wie: string): GeplandeAanroep[] => {
    const uit: GeplandeAanroep[] = [];
    for (let i = 0; i < fx.rijen.length; i += ZOEKTERM_BATCHGROOTTE) {
      const bericht = zoektermBatchBericht(fx.contextBlok, fx.rijen.slice(i, i + ZOEKTERM_BATCHGROOTTE), Math.floor(i / ZOEKTERM_BATCHGROOTTE) + 1);
      // Twee: de route probeert een onleesbare batch één keer opnieuw.
      for (let p = 0; p < 2; p++) uit.push({ deelnemer: wie, model: licht.model, wat: "stap", inTokens: tokensVan(fx.systemPrompt + bericht), uitTokensMax: ZOEKTERM_MAX_TOKENS + redeneerruimte(licht) });
    }
    return uit;
  };
  const uit: GeplandeAanroep[] = [];
  for (let h = 0; h < herhalingen; h++) {
    for (const d of deelnemers) {
      if (d === "model") { uit.push(...modelpad("zoektermen:model")); continue; }
      for (const r of fx.rijen) uit.push({ deelnemer: "zoektermen:beslismodel", model: beslisModel, wat: "stap", inTokens: tokensVan(JSON.stringify(zoektermState(fx.contextBlok, r)) + vraagTekst), uitTokensMax: 0 });
      // In het slechtste geval valt elke term terug op het modelpad.
      uit.push(...modelpad("zoektermen:beslismodel"));
    }
  }
  return uit;
}

export interface ZoektermSamenvatting {
  deelnemer: ZoektermDeelnemer;
  runs: number;
  score: ZoektermScore | null;
  /** Gemiddeld per run. */
  kostenEur: number | null;
  duurMs: number;
  terugval: number;
  fouten: number;
}

export function vatZoektermenSamen(fx: ZoektermFixture, runs: ZoektermRun[]): ZoektermSamenvatting[] {
  const deelnemers = [...new Set(runs.map((r) => r.deelnemer))];
  const heeftReferentie = Object.keys(fx.referentie).length > 0;
  return deelnemers.map((d) => {
    const eigen = runs.filter((r) => r.deelnemer === d);
    // De score over alle herhalingen samen: elke run telt als een eigen lezing van de lijst.
    let score: ZoektermScore | null = null;
    if (heeftReferentie) {
      const losse = eigen.map((r) => scoorZoektermen(fx.referentie, r.voorspellingen));
      score = losse.reduce<ZoektermScore | null>((acc, s) => {
        if (!acc) return JSON.parse(JSON.stringify(s)) as ZoektermScore;
        acc.totaal += s.totaal; acc.juist += s.juist;
        for (const l of ZOEKTERM_LABELS) { acc.perLabel[l].tp += s.perLabel[l].tp; acc.perLabel[l].fp += s.perLabel[l].fp; acc.perLabel[l].fn += s.perLabel[l].fn; }
        acc.gemist.push(...s.gemist); acc.valseNegatives.push(...s.valseNegatives); acc.valseNegativesNaVangrails.push(...s.valseNegativesNaVangrails); acc.gemisteNegatives.push(...s.gemisteNegatives);
        return acc;
      }, null);
      if (score) for (const l of ZOEKTERM_LABELS) {
        const x = score.perLabel[l];
        x.precisie = x.tp + x.fp > 0 ? x.tp / (x.tp + x.fp) : null;
        x.recall = x.tp + x.fn > 0 ? x.tp / (x.tp + x.fn) : null;
      }
    }
    const kosten = eigen.map((r) => r.kostenUsd);
    return {
      deelnemer: d,
      runs: eigen.length,
      score,
      kostenEur: kosten.some((k) => k == null) ? null : Math.round(((kosten as number[]).reduce((a, b) => a + b, 0) / eigen.length / USD_PER_EUR) * 1e6) / 1e6,
      duurMs: Math.round(eigen.reduce((a, r) => a + r.duurMs, 0) / Math.max(1, eigen.length)),
      terugval: eigen.reduce((a, r) => a + r.terugval, 0),
      fouten: eigen.reduce((a, r) => a + r.fouten.length, 0),
    };
  });
}

const pct = (x: number | null) => (x == null ? "n.v.t." : `${Math.round(x * 100)}%`);

export function zoektermRapportMarkdown(fx: ZoektermFixture, samen: ZoektermSamenvatting[], gestopt: string | null): string {
  const r: string[] = [`# Proefbank: zoektermclassificatie`, ``, `Set ${fx.set} (${fx.rijen.length} termen; ${fx.bron}).`, ``];
  if (gestopt) r.push(`**GESTOPT OP HET PLAFOND**: ${gestopt}`, ``);
  if (Object.keys(fx.referentie).length === 0) r.push(`Geen referentie bij deze set: alleen kosten en duur.`, ``);
  r.push(`| deelnemer | runs | juist | valse negatives | idem na vangrails | gemiste negatives | gemist | terugval | kosten per run | duur per run |`, `|---|---|---|---|---|---|---|---|---|---|`);
  for (const s of samen) {
    const sc = s.score;
    r.push(`| ${s.deelnemer} | ${s.runs} | ${sc ? `${sc.juist}/${sc.totaal}` : "-"} | ${sc ? sc.valseNegatives.length : "-"} | ${sc ? sc.valseNegativesNaVangrails.length : "-"} | ${sc ? sc.gemisteNegatives.length : "-"} | ${sc ? sc.gemist.length : "-"} | ${s.terugval} | ${s.kostenEur == null ? "onbekend" : `€ ${s.kostenEur.toFixed(4)}`} | ${s.duurMs} ms |`);
  }
  for (const s of samen) {
    if (!s.score) continue;
    r.push(``, `## ${s.deelnemer}`, ``, `| label | precisie | recall | tp | fp | fn |`, `|---|---|---|---|---|---|`);
    for (const l of ZOEKTERM_LABELS) { const x = s.score.perLabel[l]; r.push(`| ${l} | ${pct(x.precisie)} | ${pct(x.recall)} | ${x.tp} | ${x.fp} | ${x.fn} |`); }
    if (s.score.valseNegatives.length) r.push(``, `Valse negatives (een goede term als negative): ${[...new Set(s.score.valseNegatives)].join("; ")}`);
    if (s.score.valseNegativesNaVangrails.length) r.push(``, `Na de vangrails nog een uitsluiting: ${[...new Set(s.score.valseNegativesNaVangrails)].join("; ")}`);
  }
  return r.join("\n") + "\n";
}

// ── De cascade ──────────────────────────────────────────────────────────────

export interface CascadeDeps {
  /** Een niveau ZONDER terugval (callProefModel met het hoofdmodel van dat niveau). */
  roepNiveau: (niveau: Niveau, opts: NiveauVerzoek) => Promise<OpenRouterResponse>;
  beslis: BeslisFn;
  apiKey: string;
  beleid: Databeleid;
  teller?: Kostenteller;
  registreer?: RegistreerFn;
  runKey: string;
}

export interface CascadeResultaat {
  fixtureSet: string;
  step: number;
  stepName: string;
  niveau: Niveau;
  variant: "zonder" | "met";
  route: CascadeUitkomst["route"] | "fout";
  geldig: boolean;
  poort: boolean | null;
  gemarkeerd: number | null;
  kostenUsd: number | null;
  /** Wat de controles van het beslismodel kostten (zit ook in kostenUsd). */
  beslisKostenUsd: number | null;
  fout: string | null;
}

/** Het criterium per stap: met een productiecontrole (cijfers) op getallen, anders op "beantwoordt de vraag". */
export function criteriumVoor(f: ProefFixture) {
  return f.payload.controle ? CASCADE_CRITERIA.alleenInvoergetallen : CASCADE_CRITERIA.beantwoordtVraag;
}

export function cascadeFixtures(fixtures: readonly ProefFixture[]): ProefFixture[] {
  return fixtures.filter((f) => f.payload.niveau !== "licht");
}

export async function speelCascade(fixtures: readonly ProefFixture[], deps: CascadeDeps): Promise<CascadeResultaat[]> {
  const uit: CascadeResultaat[] = [];
  for (const f of cascadeFixtures(fixtures)) {
    const p = f.payload;
    const bron = bronFeitenVanSet([...fixtures], f.fixtureSet);
    for (const variant of ["zonder", "met"] as const) {
      let kostenUsd: number | null = null, beslisKostenUsd: number | null = null;
      // draaiMetCascade vangt een fout op het goedkope niveau en in de controle (dan opschalen); een
      // plafondstop moet de proef stoppen, dus die onthouden we en gooien hem daarna opnieuw.
      let plafond: PlafondBereikt | null = null;
      const rem = (model: string, inT: number, uitT: number) => {
        if (plafond) throw plafond;
        try { deps.teller?.voorAanroep(model, inT, uitT); } catch (e) { if (e instanceof PlafondBereikt) plafond = e; throw e; }
      };
      const tel = (k: number | null, beslis = false) => {
        if (k == null || !Number.isFinite(k)) return;
        kostenUsd = (kostenUsd ?? 0) + k;
        if (beslis) beslisKostenUsd = (beslisKostenUsd ?? 0) + k;
      };
      const draai = async (n: Niveau) => {
        const keuze = niveauInstelling(n, deps.beleid).hoofd;
        rem(keuze.model, tokensVan(p.systemPrompt + p.userMessage), (p.maxTokens ?? niveauInstelling(n, deps.beleid).maxTokens) + redeneerruimte(keuze));
        try {
          const r = await deps.roepNiveau(n, proefVerzoek(p, deps.apiKey));
          tel(r.kostenUsd); deps.teller?.na(keuze.model, r);
          if (deps.registreer) await deps.registreer({ runKey: deps.runKey, sopType: "eval", stepLabel: p.stepName, callLabel: `proefbank-cascade-${variant}`, ...usageUitRespons(r) });
          return r;
        } catch (e) {
          if (e instanceof PlafondBereikt) throw e;
          const v = verbruikVanFout(e); tel(v.kostenUsd); deps.teller?.na(keuze.model, v);
          throw e;
        }
      };
      const beslisModel = beslisInstelling(deps.beleid).hoofd.model;
      const beslis: BeslisFn = async (o) => {
        rem(beslisModel, tokensVan(JSON.stringify(o.state) + JSON.stringify(o.questions)), 0);
        const r = await deps.beslis(o);
        tel(r.kostenUsd, true); deps.teller?.na(beslisModel, r);
        if (deps.registreer) await deps.registreer({ runKey: deps.runKey, sopType: "eval", stepLabel: p.stepName, callLabel: "beslissen", ...usageUitBeslissing(r) });
        return r;
      };
      try {
        const c = await draaiMetCascade(
          { goedkoop: "licht", hoger: p.niveau, draai, invoer: p.userMessage, criterium: criteriumVoor(f) },
          { beslis, apiKey: deps.apiKey, label: `proefbank-cascade-${f.step}`, aan: variant === "met" },
        );
        if (plafond) throw plafond;
        const u = controleer(p, c.respons.output, { bronFeitenVanSet: bron, model: c.respons.model });
        uit.push({ fixtureSet: f.fixtureSet, step: f.step, stepName: p.stepName, niveau: c.niveau, variant, route: c.route, geldig: u.geldig, poort: u.poort, gemarkeerd: u.gemarkeerd, kostenUsd, beslisKostenUsd, fout: null });
      } catch (e) {
        if (e instanceof PlafondBereikt) throw e;
        uit.push({ fixtureSet: f.fixtureSet, step: f.step, stepName: p.stepName, niveau: p.niveau, variant, route: "fout", geldig: false, poort: p.controle ? false : null, gemarkeerd: null, kostenUsd, beslisKostenUsd, fout: e instanceof Error ? e.message.slice(0, 200) : String(e) });
      }
    }
  }
  return uit;
}
/** De bovengrens van een cascadeproef: zonder één aanroep op het niveau; met licht, hoger en twee controles. */
export function planCascade(fixtures: readonly ProefFixture[], beleid: Databeleid): GeplandeAanroep[] {
  const uit: GeplandeAanroep[] = [];
  const beslisModel = beslisInstelling(beleid).hoofd.model;
  for (const f of cascadeFixtures(fixtures)) {
    const p = f.payload;
    const inT = tokensVan(p.systemPrompt + p.userMessage);
    const op = (n: Niveau, wie: string) => {
      const k = niveauInstelling(n, beleid).hoofd;
      uit.push({ deelnemer: wie, model: k.model, wat: "stap", inTokens: inT, uitTokensMax: (p.maxTokens ?? niveauInstelling(n, beleid).maxTokens) + redeneerruimte(k) });
    };
    op(p.niveau, "cascade:zonder");
    op("licht", "cascade:met");
    op(p.niveau, "cascade:met");
    const uitMax = (p.maxTokens ?? niveauInstelling(p.niveau, beleid).maxTokens) + redeneerruimte(niveauInstelling(p.niveau, beleid).hoofd);
    for (let i = 0; i < 2; i++) uit.push({ deelnemer: "cascade:met", model: beslisModel, wat: "beoordelaar", inTokens: inT + uitMax + 300, uitTokensMax: 0 });
  }
  return uit;
}

export function cascadeRapportMarkdown(resultaten: CascadeResultaat[], gestopt: string | null): string {
  const r: string[] = [`# Proefbank: geverifieerde cascade`, ``];
  if (gestopt) r.push(`**GESTOPT OP HET PLAFOND**: ${gestopt}`, ``);
  for (const variant of ["zonder", "met"] as const) {
    const eigen = resultaten.filter((x) => x.variant === variant);
    const k = eigen.map((x) => x.kostenUsd);
    const kosten = k.some((x) => x == null) ? null : (k as number[]).reduce((a, b) => a + b, 0) / USD_PER_EUR;
    r.push(`- ${variant}: ${eigen.length} stappen, geldig ${eigen.filter((x) => x.geldig).length}, door de poort ${eigen.filter((x) => x.poort !== false).length}, gemarkeerde getallen ${eigen.reduce((a, x) => a + (x.gemarkeerd ?? 0), 0)}, opgeschaald ${eigen.filter((x) => x.route === "opgeschaald").length}, goedkoop geaccepteerd ${eigen.filter((x) => x.route === "goedkoop_geaccepteerd").length}, fouten ${eigen.filter((x) => x.fout).length}, kosten ${kosten == null ? "onbekend" : `€ ${kosten.toFixed(4)}`}`);
  }
  r.push(``, `| set | stap | variant | niveau | route | geldig | poort | gemarkeerd | kosten (USD) | waarvan controle |`, `|---|---|---|---|---|---|---|---|---|---|`);
  for (const x of resultaten) r.push(`| ${x.fixtureSet} | ${x.step} ${x.stepName} | ${x.variant} | ${x.niveau} | ${x.route} | ${x.geldig ? "ja" : "nee"} | ${x.poort == null ? "-" : x.poort ? "ja" : "nee"} | ${x.gemarkeerd ?? "-"} | ${x.kostenUsd ?? "?"} | ${x.beslisKostenUsd ?? "-"} |`);
  return r.join("\n") + "\n";
}

// ── Uitvoeren: schatting, kostenrem, run, rapport ───────────────────────────

export interface BeslisProefOpties {
  beleid: Databeleid;
  herhalingen: number;
  maxEuro: number | null;
  bevestigd: boolean;
  uitMap: string;
}

export interface BeslisProefDeps {
  roepNiveau: (niveau: Niveau, opts: NiveauVerzoek) => Promise<OpenRouterResponse>;
  beslis: BeslisFn;
  apiKey: string;
  registreer?: RegistreerFn;
  modellijst: () => Promise<unknown>;
  zdrLijst: () => Promise<unknown>;
  schrijf: (pad: string, inhoud: string) => void;
  log: (regel: string) => void;
  datum: () => Date;
}

async function schattingEnRem(aanroepen: GeplandeAanroep[], o: BeslisProefOpties, deps: BeslisProefDeps) {
  const lijst = prijzenUitModellijst(await deps.modellijst());
  const zdr = prijzenUitZdrLijst(await deps.zdrLijst(), o.beleid);
  const schatting = schatKosten({ aanroepen, herhalingen: o.herhalingen }, lijst, schattingsprijzenUsd(), zdr);
  deps.log(`Kostenschatting (BOVENGRENS: elke aanroep met al zijn pogingen vol, duurste endpoint onder ${o.beleid}): ${schatting.bovengrensEur == null ? "niet te maken" : `€ ${schatting.bovengrensEur.toFixed(2)}`} voor ${schatting.aanroepen} aanroepen (${schatting.pogingen} pogingen).`);
  for (const [wie, eur] of Object.entries(schatting.perDeelnemerEur)) deps.log(`  ${wie}: € ${eur.toFixed(2)}`);
  const rem = kostenrem({ schatting, bevestigd: o.bevestigd, maxEuro: o.maxEuro });
  deps.log(rem.reden);
  const teller = rem.mag ? maakKostenteller(o.maxEuro!, (model) => prijsVoor(model, lijst, schattingsprijzenUsd(), zdr)) : null;
  return { schatting, mag: rem.mag, teller };
}

/** 0: gedraaid. 1: gestopt op het plafond. 2: niets gedraaid (weigering of alleen de schatting). */
export async function voerZoektermProefUit(fx: ZoektermFixture, deelnemers: readonly ZoektermDeelnemer[], o: BeslisProefOpties, deps: BeslisProefDeps): Promise<{ code: 0 | 1 | 2; samenvatting: ZoektermSamenvatting[] | null }> {
  deps.log(`Zoektermset ${fx.set}: ${fx.rijen.length} termen, ${Object.keys(fx.referentie).length} met referentielabel; deelnemers ${deelnemers.join(", ")}; ${o.herhalingen} herhalingen.`);
  const { mag, teller } = await schattingEnRem(planZoektermen(fx, deelnemers, o.herhalingen, o.beleid), o, deps);
  if (!mag || !teller) return { code: 2, samenvatting: null };
  const runKey = `proefbank-zoektermen:${deps.datum().toISOString()}`;
  const runs: ZoektermRun[] = [];
  let gestopt: string | null = null;
  try {
    for (let h = 0; h < o.herhalingen; h++) {
      for (const d of deelnemers) {
        runs.push(await speelZoektermen(fx, d, h, {
          roepLicht: (opts) => deps.roepNiveau("licht", opts), beslis: deps.beslis, apiKey: deps.apiKey, beleid: o.beleid, teller, registreer: deps.registreer, runKey,
        }));
      }
    }
  } catch (e) {
    if (!(e instanceof PlafondBereikt)) throw e;
    gestopt = e.message;
  }
  const samenvatting = vatZoektermenSamen(fx, runs);
  deps.schrijf(`${o.uitMap}/zoektermen.md`, zoektermRapportMarkdown(fx, samenvatting, gestopt));
  deps.schrijf(`${o.uitMap}/zoektermen.json`, JSON.stringify({ set: fx.set, beleid: o.beleid, gestopt, samenvatting, runs: runs.map((r) => ({ ...r, voorspellingen: Object.fromEntries(r.voorspellingen) })) }, null, 2));
  deps.log(`Rapport: ${o.uitMap}/zoektermen.md (en .json).${gestopt ? ` ${gestopt}` : ""}`);
  return { code: gestopt ? 1 : 0, samenvatting };
}

export async function voerCascadeProefUit(fixtures: readonly ProefFixture[], o: BeslisProefOpties, deps: BeslisProefDeps): Promise<{ code: 0 | 1 | 2; resultaten: CascadeResultaat[] | null }> {
  const speelbaar = cascadeFixtures(fixtures);
  deps.log(`Cascade: ${speelbaar.length} van ${fixtures.length} stappen speelbaar (stappen op licht hebben niets goedkopers); ${o.herhalingen} herhalingen.`);
  if (speelbaar.length === 0) return { code: 2, resultaten: null };
  const plan = Array.from({ length: o.herhalingen }, () => planCascade(fixtures, o.beleid)).flat();
  const { mag, teller } = await schattingEnRem(plan, o, deps);
  if (!mag || !teller) return { code: 2, resultaten: null };
  const runKey = `proefbank-cascade:${deps.datum().toISOString()}`;
  const resultaten: CascadeResultaat[] = [];
  let gestopt: string | null = null;
  try {
    for (let h = 0; h < o.herhalingen; h++) {
      resultaten.push(...await speelCascade(fixtures, { roepNiveau: deps.roepNiveau, beslis: deps.beslis, apiKey: deps.apiKey, beleid: o.beleid, teller, registreer: deps.registreer, runKey }));
    }
  } catch (e) {
    if (!(e instanceof PlafondBereikt)) throw e;
    gestopt = e.message;
  }
  deps.schrijf(`${o.uitMap}/cascade.md`, cascadeRapportMarkdown(resultaten, gestopt));
  deps.schrijf(`${o.uitMap}/cascade.json`, JSON.stringify({ beleid: o.beleid, gestopt, resultaten }, null, 2));
  deps.log(`Rapport: ${o.uitMap}/cascade.md (en .json).${gestopt ? ` ${gestopt}` : ""}`);
  return { code: gestopt ? 1 : 0, resultaten };
}
