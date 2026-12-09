// De DIAGNOSELAAG van de maandanalyse (blok B2 van de foutenlijst van 8 december; ontwerp fase 1,
// onderdeel 2). Detectoren in code stellen kandidaat-diagnoses, elk met bewijs als ids op het
// feitenblad; het model kiest daaruit en onderbouwt, en de diagnosepoort (diagnosepoort.ts) houdt
// tegen wat geen detector bevestigt.
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// In de eerste echte maandrun (november 2026, run van 8 december) stelde het model de diagnose zelf,
// uit ruwe tabellen. Zo werd een gewone novembermaand (plaats 5 van 12) een "acute breuk", een daling
// die vrijwel helemaal in Shopping zat "een krimpende zoekmarkt", Black Friday "een pacingprobleem", en
// leads van 20 naast orders van 1.350 "een AOV die kelderde" (GO5, GO6, GO7: #0, #1, #13, #36, #38,
// #55, #74, #83). De twee grootste verliesposten (35% van de kosten) kwamen in geen stap voor (#40).
//
// ── DE DETECTOREN (regels uit voorwerk/expertregels.md, drempels in drempels.ts) ─
//
//   accounttype  A-03, G-01  leads (lage of vaste waarde per conversie), orders, Shopping, PMax, gemengd
//   meting       A-01        de spreiding van de waarde per conversie over twaalf maanden
//   breuk        A-02        breuk (buiten de spreiding EN tegen vorig jaar) of schommeling; niveausprong
//   seizoen      A-11        Black Friday uitgelijnd, de piek en de dertig dagen erna
//   mix          G-02        welk campagnetype de verandering draagt ("de markt" pas na deze ontleding)
//   aanbod       S-02        geschikte vertoningen krimpen terwijl IS en budget het niet verklaren
//   budget       A-13, A-14  budgetverlies als kans (of niet), en campagnes die aan staan maar niet meedoen
//   wijzigingen  A-07, A-08  eigen wijzigingen: evalueren, niet opnieuw adviseren
//   verlies      #40         campagnes met een groot deel van de kosten tegen een veel hogere CPA
//
// Een detector leest het BLAD (en voor de wijzigingen de geladen geschiedenis): elk bewijs-id bestaat
// dus. Een bron die ontbreekt geeft "niet_beoordeeld" met een reden, nooit een stille aanname (GO7).
// Wat niet is ingesteld (accounttype, doelen, conversieacties) staat als AANNAME met de vraag om
// bevestiging.
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__diagnose_test.ts.

import { maandPlus, type Metriek } from "@/lib/eval/cijfercontrole";
import type { AccountType } from "@/lib/prompts/sop-prompts";
import { median } from "@/lib/util/stats";
import { BASIS_BIEDSTRATEGIE, maandTekst, MAANDNAMEN, zoekFeiten, type BladFeit, type FeitenBlad, type Periodefeit } from "./feitenblad";
import {
  BASIS_GESCHIKT_VERSCHIL, BASIS_LEADRIJEN, BASIS_MEERKOSTEN, BASIS_MIX_MOM, BASIS_MIX_YOY, BASIS_ORDERRIJEN, BASIS_VASTE_WAARDE, BASIS_VASTE_WAARDE_AANDEEL,
} from "./diagnose-feiten";
import { DREMPELS } from "./drempels";
import type { Diagnose, DiagnoseUitkomst, KandidaatActie, Wijzigingsfeit } from "./diagnose-types";
import { renderFeit } from "./feit-render";

type Rij = Record<string, unknown>;
type Concept = Omit<Diagnose, "id">;

export interface DiagnoseContext {
  /** Accounttype ingesteld in client_settings of sop_client_config (anders: een aanname, GO7). */
  accounttypeIngesteld: boolean;
  /** Een doel (CPA, ROAS) van de klant ingesteld; een prognose is geen doel. */
  doelenIngesteld: boolean;
  /** Zijn de conversieacties bekend (client_settings.conversion_actions)? */
  conversieactiesBekend: boolean;
  /** ads_change_history van de focusmaand en erna; null als de bron niet geladen is. */
  wijzigingen: readonly Rij[] | null;
  /** Vandaag (YYYY-MM-DD), voor de evaluatiedatum van een wijziging. */
  vandaag: string;
  /**
   * Campagnes met kosten NA de focusmaand (de lopende maand, ads_campaign_monthly). Een campagne die daar
   * voor het eerst kosten maakt, is nieuw, ook als het blad haar niet kent (A-08, review R19). Weggelaten
   * of null: niet geladen.
   */
  campagnesNaFocus?: readonly string[] | null;
}

export interface DiagnoseUitslag {
  diagnoses: Diagnose[];
  /** Nieuwe periodefeiten (kalender, evaluatiedata); P-ids na die van het blad. */
  periodes: Periodefeit[];
  wijzigingen: Wijzigingsfeit[];
}

// ── Opzoeken op het blad ────────────────────────────────────────────────────

const isMaand = (p: string) => /^\d{4}-\d{2}$/.test(p);

function feit(blad: FeitenBlad, v: { niveau: BladFeit["niveau"]; naam: string; metriek: Metriek; relatie: BladFeit["relatie"]; periode?: string; basis?: string }): BladFeit | null {
  const kandidaten = zoekFeiten(blad, { ...v, periode: v.periode ?? blad.focusMaand, campagne: v.niveau === "account" || v.niveau === "campagne" || v.niveau === "campagnetype" ? undefined : null });
  // Een waarde zonder basis is de gewone waarde; een verandering (mom, yoy) draagt de basismaand als basis.
  if (v.basis !== undefined || v.relatie === "mom" || v.relatie === "yoy") return kandidaten[0] ?? null;
  return kandidaten.find((f) => !f.basis) ?? null;
}
const accountFeit = (blad: FeitenBlad, metriek: Metriek, relatie: BladFeit["relatie"] = "waarde", periode?: string) =>
  feit(blad, { niveau: "account", naam: "account", metriek, relatie, periode });
const diagFeit = (blad: FeitenBlad, basis: string, metriek: Metriek, extra: { niveau?: BladFeit["niveau"]; naam?: string } = {}) =>
  blad.feiten.find((f) => f.basis === basis && f.metriek === metriek && (extra.niveau === undefined || f.niveau === extra.niveau) && (extra.naam === undefined || f.naam === extra.naam)) ?? null;

/** De reeks van een accountmetriek per maand t/m de focusmaand (zonder basis: de gewone waarde). */
function accountReeks(blad: FeitenBlad, metriek: Metriek): Array<{ maand: string; waarde: number; id: string }> {
  return blad.feiten
    .filter((f) => f.niveau === "account" && f.metriek === metriek && f.relatie === "waarde" && !f.basis && isMaand(f.periode) && f.periode <= blad.focusMaand)
    .map((f) => ({ maand: f.periode, waarde: f.waarde, id: f.id }))
    .sort((a, b) => a.maand.localeCompare(b.maand));
}

/** De campagnes met kosten in de focusmaand, de duurste eerst. */
function campagnesInFocus(blad: FeitenBlad): string[] {
  return blad.feiten
    .filter((f) => f.niveau === "campagne" && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && f.periode === blad.focusMaand && f.waarde > 0)
    .sort((a, b) => b.waarde - a.waarde)
    .map((f) => f.naam);
}

const ids = (...f: Array<BladFeit | null | undefined>): string[] => f.filter((x): x is BladFeit => !!x).map((x) => x.id);
const v = (id: string | null | undefined) => (id ? `{${id}}` : "");
const leeg = (): Concept["gevolgen"] => ({ verboden: [], verplicht: [], vragen: [], kandidaatActies: [] });
const nietBeoordeeld = (detector: Concept["detector"], regel: string, label: string, reden: string): Concept => ({
  regel, detector, uitkomst: "niet_beoordeeld", label, toelichting: reden, bewijs: [], zekerheid: "laag", redenNietBeoordeeld: reden, gevolgen: leeg(),
});

// ── Accounttype (A-03, G-01, tabel "Accounttypes") ─────────────────────────

export interface AccounttypeUitslag {
  leads: boolean;
  orders: boolean;
  shopping: boolean;
  pmax: boolean;
  gemengd: boolean;
}

function typeAandelen(blad: FeitenBlad): BladFeit[] {
  return blad.feiten.filter((f) => f.niveau === "campagnetype" && f.metriek === "kosten" && f.relatie === "aandeel" && f.basis === "account" && f.periode === blad.focusMaand);
}

export function diagnoseAccounttype(blad: FeitenBlad, ctx: Pick<DiagnoseContext, "accounttypeIngesteld">): { concept: Concept; type: AccounttypeUitslag | null } {
  const aandelen = typeAandelen(blad);
  if (aandelen.length === 0) {
    return { concept: nietBeoordeeld("accounttype", "A-03", "accounttype niet te bepalen", "Geen kosten per campagnetype in de focusmaand."), type: null };
  }
  const lead = diagFeit(blad, BASIS_LEADRIJEN, "conversies");
  const order = diagFeit(blad, BASIS_ORDERRIJEN, "waarde");
  const vast = diagFeit(blad, BASIS_VASTE_WAARDE, "aov");
  const vastAandeel = diagFeit(blad, BASIS_VASTE_WAARDE_AANDEEL, "conversies");
  const aandeel = (type: string) => aandelen.find((f) => f.naam.toUpperCase() === type)?.waarde ?? 0;
  const leads = (lead?.waarde ?? 0) >= DREMPELS.leadMinAandeelConversies
    || (vast !== null && vast.waarde <= DREMPELS.leadMaxWaardePerConversie && (vastAandeel?.waarde ?? 0) >= DREMPELS.vasteWaardeMinAandeel);
  const orders = (order?.waarde ?? 0) >= DREMPELS.orderMinAandeelWaarde;
  const shopping = aandeel("SHOPPING") > 0;
  const pmax = aandeel("PERFORMANCE_MAX") > 0;
  const groteTypes = aandelen.filter((f) => f.waarde > DREMPELS.gemengdTypeMinAandeelKosten).length;
  const gemengd = (leads && orders) || groteTypes >= DREMPELS.gemengdMinTypes;
  const type: AccounttypeUitslag = { leads, orders, shopping, pmax, gemengd };

  const delen = [
    leads && orders ? "leads en orders door elkaar in de kolom Conversies (L)" : leads ? "leads (L)" : "e-commerce",
    shopping ? "Standard Shopping (S)" : "",
    pmax ? "Performance Max (P)" : "",
    gemengd ? "gemengd (G)" : "",
  ].filter(Boolean);
  const label = delen.join(", ");
  const typeFeiten = [...aandelen].sort((a, b) => b.waarde - a.waarde).slice(0, 4);
  const typeIds = typeFeiten.map((f) => f.id);
  const toelichting = [
    lead ? `${v(lead.id)} in leadrijen` : "",
    order ? `${v(order.id)} in orderrijen` : "",
    vast && vastAandeel ? `${v(vastAandeel.id)} op één vaste waarde per conversie (${v(vast.id)})` : "",
    `kosten per type: ${typeFeiten.map((f) => `${f.naam} ${v(f.id)}`).join(", ")}`,
  ].filter(Boolean).join("; ");
  const gevolgen = leeg();
  if (gemengd) gevolgen.verboden.push("geen_account_cpa_als_kostprijs");
  // L-01 en ontwerp 3.2: bij leads geen ROAS als rendement zolang de verkopen niet terugkomen.
  if (leads) { gevolgen.verplicht.push("zeg_kosten_per_lead"); gevolgen.verboden.push("geen_opschalen_op_leadkolom", "geen_roas_als_rendement"); }
  if (leads) gevolgen.vragen.push("Welke conversieacties tellen als lead en welke als verkoop, en welke waarde geeft u een lead?");
  if (!lead && !order) gevolgen.vragen.push("Wat telt er in de kolom Conversies: leads, orders of allebei? (de waarde per zoekwoordrij is niet geladen)");
  const aanname = ctx.accounttypeIngesteld ? undefined
    : `Het accounttype is niet ingesteld. Aangenomen uit de data: ${label}. Klopt dat? Stel het in bij de klantinstellingen.`;
  return {
    concept: {
      regel: "A-03", detector: "accounttype", uitkomst: leads || gemengd ? "oranje" : "groen", label, toelichting,
      bewijs: [...ids(lead, order, vast, vastAandeel), ...typeIds], zekerheid: lead || order ? "hoog" : "middel",
      ...(aanname ? { aanname } : {}),
      gevolgen,
    },
    type,
  };
}

/** Het accounttype voor de prompts als het niet is ingesteld: uit de diagnose, nooit stil "E-commerce (ROAS)". */
export function accounttypeUitDiagnose(type: AccounttypeUitslag | null): AccountType | null {
  if (!type) return null;
  if (type.leads && (type.orders || type.shopping || type.pmax || type.gemengd)) return "hybrid";
  if (type.leads) return "leadgen_volume";
  if (type.gemengd) return "hybrid";
  return "ecommerce_roas";
}

// ── Seizoen (A-11) ──────────────────────────────────────────────────────────

/** Black Friday: de vrijdag na de vierde donderdag van november (UTC-datum, "YYYY-MM-DD"). */
export function blackFriday(jaar: number): string {
  const eerste = new Date(Date.UTC(jaar, 10, 1)).getUTCDay(); // 0 = zondag
  const eersteDonderdag = 1 + ((4 - eerste + 7) % 7);
  const dag = eersteDonderdag + 21 + 1;
  return `${jaar}-11-${String(dag).padStart(2, "0")}`;
}

const datumTekst = (iso: string) => {
  const [j, m, d] = iso.split("-").map(Number);
  return `${d} ${MAANDNAMEN[m - 1]} ${j}`;
};
const plusDagen = (iso: string, dagen: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dagen);
  return d.toISOString().slice(0, 10);
};
const laatsteDag = (maand: string) => {
  const [j, m] = maand.split("-").map(Number);
  return new Date(Date.UTC(j, m, 0)).toISOString().slice(0, 10);
};

/**
 * A-11. De retailkalender (Black Friday, Cyber Monday, de feestdagen) telt pas als PIEK voor dit account
 * als het een retailaccount is (Shopping, Performance Max of orders volgens A-03) of als de eigen reeks
 * de focusmaand in de top van de twaalf zet. Anders staat alleen het kalenderfeit erbij, groen, zonder
 * gevolgen: eerst kreeg elk account in november en december "piekmaand" met noem_piek_apart en "na de
 * piek" op elke actie, ook een B2B-leadaccount zonder eigen novemberpiek (review B2).
 */
export function diagnoseSeizoen(blad: FeitenBlad, nieuwePeriode: (tekst: string) => string, type: AccounttypeUitslag | null = null): { concept: Concept; naPiek: string | null } {
  const focus = blad.focusMaand;
  const jaar = Number(focus.slice(0, 4));
  const maand = Number(focus.slice(5));
  const bf = blackFriday(maand === 1 ? jaar - 1 : jaar);
  const bfVorig = blackFriday((maand === 1 ? jaar - 1 : jaar) - 1);
  const kalenderId = nieuwePeriode(`Black Friday ${bf.slice(0, 4)}: vrijdag ${datumTekst(bf)} (vorig jaar: vrijdag ${datumTekst(bfVorig)}); Cyber Monday drie dagen later`);
  const kosten = blad.spreiding.find((s) => s.metriek === "kosten");
  const conversies = blad.spreiding.find((s) => s.metriek === "conversies");
  const eigenPiek = [kosten, conversies].some((s) => s && s.plaats >= s.van - 1);
  const retail = !!type && (type.shopping || type.pmax || type.orders);
  const kalenderPiek = maand === 11 || maand === 12;
  // De piek geldt voor DIT account: retail, of de eigen reeks zegt het. Januari (na de piek) alleen bij retail.
  const piek = kalenderPiek && (retail || eigenPiek);
  const naDePiek = maand === 1 && retail;
  const naPiekDatum = piek ? plusDagen(laatsteDag(focus), DREMPELS.naPiekDagen) : null;
  const naPiekId = naPiekDatum ? nieuwePeriode(`na de piek: vanaf ${datumTekst(naPiekDatum)}`) : null;
  const label = piek
    ? (maand === 11 ? "piekmaand: Black Friday en Cyber Monday vallen in de focusmaand" : "piekmaand: december met de dagen na Cyber Monday en de feestdagen")
    : naDePiek ? "na de piek: januari, de uitverkoop na de feestdagen"
      : kalenderPiek ? `de retailkalender (Black Friday, feestdagen) valt in de focusmaand, maar dit account toont geen eigen piek${type ? " en is geen retailaccount" : " (accounttype onbekend)"}`
        : "geen piek in de retailkalender";
  const gevolgen = leeg();
  if (piek || naDePiek) {
    gevolgen.verplicht.push("noem_piek_apart");
    gevolgen.verboden.push("geen_strategiewissel_in_piek");
  }
  const bewijs = [kalenderId, ...(naPiekId ? [naPiekId] : []), ...(kosten ? [kosten.plaatsId] : []), ...(conversies ? [conversies.plaatsId] : [])];
  const toelichting = `${v(kalenderId)}.${kosten ? ` Plaats van de kosten in de twaalf maanden: ${v(kosten.plaatsId)}.` : ""}${conversies && kalenderPiek && !piek ? ` Plaats van de conversies: ${v(conversies.plaatsId)}.` : ""}${eigenPiek ? " Ook in de eigen reeks is het een van de drukste maanden." : ""}${naPiekId ? ` Bijsturen op deze maand pas ${v(naPiekId)}.` : ""}`;
  return {
    concept: {
      regel: "A-11", detector: "seizoen", uitkomst: piek || naDePiek ? "oranje" : "groen", label, toelichting, bewijs,
      zekerheid: eigenPiek || retail ? "hoog" : "middel", gevolgen,
    },
    naPiek: naPiekDatum ? datumTekst(naPiekDatum) : null,
  };
}

// ── Meting (A-01, A-03) ─────────────────────────────────────────────────────

/**
 * A-01: rood als de waarde per conversie te veel spreidt, OF als A-03 leads vindt (een vaste of lage
 * waarde per lead is geen omzet: een puur leadaccount met 20 per lead gaf eerst "stabiel genoeg om op
 * te sturen" en geen verbod op ROAS-advies, review B2), OF als A-02 een breuk bevestigt.
 */
export function diagnoseMeting(blad: FeitenBlad, type: AccounttypeUitslag | null, ctx: Pick<DiagnoseContext, "conversieactiesBekend">, wanneer: string, breukRood = false): Concept {
  const sp = blad.spreiding.find((s) => s.metriek === "aov");
  const vraagActies = "Welke conversieacties staan op primair, met welke waarde (vast of dynamisch), en worden verkopen uit de showroom of het CRM teruggezet naar Google?";
  if (!sp) {
    return { ...nietBeoordeeld("meting", "A-01", "waardemeting niet te beoordelen", "Minder dan zes maanden met conversies en conversiewaarde."), gevolgen: { ...leeg(), vragen: [vraagActies] } };
  }
  const laag = blad.perId.get(sp.laagsteId)!;
  const hoog = blad.perId.get(sp.hoogsteId)!;
  const med = blad.perId.get(sp.mediaanId)!;
  const verhouding = laag.waarde > 0 ? hoog.waarde / laag.waarde : Infinity;
  // Een maand ver onder de mediaan terwijl het aantal conversies normaal was: de waarde, niet het volume, sprong.
  const aov = accountReeks(blad, "aov").filter((p) => p.maand >= maandPlus(blad.focusMaand, -11));
  const conv = new Map(accountReeks(blad, "conversies").map((p) => [p.maand, p.waarde] as const));
  const convMed = median([...conv.entries()].filter(([m]) => m >= maandPlus(blad.focusMaand, -11)).map(([, w]) => w));
  const diepeMaanden = aov.filter((p) => {
    const c = conv.get(p.maand);
    return p.waarde < med.waarde * DREMPELS.metingMinDeelMediaan && c !== undefined && convMed !== null && convMed > 0 && Math.abs(c - convMed) / convMed <= DREMPELS.metingConversiesBand;
  });
  const leadsEnOrders = !!type?.leads && !!type?.orders;
  const leads = !!type?.leads;
  const rood = verhouding > DREMPELS.metingMaxVerhouding || diepeMaanden.length > 0 || leads || breukRood;
  const bewijs = [laag.id, hoog.id, med.id, sp.plaatsId, ...diepeMaanden.slice(0, 3).map((p) => p.id)];
  const gevolgen = leeg();
  if (!ctx.conversieactiesBekend) gevolgen.vragen.push(vraagActies);
  if (!rood) {
    return {
      regel: "A-01", detector: "meting", uitkomst: "groen", label: "waardemeting stabiel genoeg om op te sturen",
      toelichting: `De waarde per conversie bleef over twaalf maanden tussen ${v(laag.id)} en ${v(hoog.id)} (mediaan ${v(med.id)}).`,
      bewijs, zekerheid: ctx.conversieactiesBekend ? "hoog" : "middel", gevolgen,
    };
  }
  gevolgen.verboden.push("geen_roas_advies", "geen_waardebieden_advies");
  gevolgen.verplicht.push("eerste_bevinding_is_meting");
  if (ctx.conversieactiesBekend) gevolgen.vragen.push(vraagActies);
  gevolgen.kandidaatActies.push({
    object: "Conversiemeting (account)",
    ingreep: "Primaire conversieacties nalopen: leads en verkopen scheiden, een leadwaarde die niet 0 is, en verkopen uit showroom of CRM terugzetten",
    waarom: "De waarde per conversie is niet stabiel genoeg om op ROAS te sturen",
    verwachtEffect: "ROAS en conversiewaarde worden bruikbaar als stuurmaat; geen bedrag te noemen",
    risico: "Een wijziging van de primaire acties start de leerfase van slim bieden: buiten de piek doen",
    wanneer,
    prioriteit: 1,
    bewijs,
    // Welke acties primair tellen en of verkopen terugkomen, weet alleen de klant.
    wie: "Bureau, met de klant",
  });
  const redenen = [
    verhouding > DREMPELS.metingMaxVerhouding ? `de hoogste waarde per conversie (${v(hoog.id)}) is meer dan drie keer de laagste (${v(laag.id)})` : "",
    diepeMaanden.length > 0 ? `in ${diepeMaanden.map((p) => maandTekst(p.maand)).slice(0, 3).join(", ")} viel de waarde per conversie ver onder de mediaan (${v(med.id)}) bij een normaal aantal conversies` : "",
    leadsEnOrders ? "leads en orders staan door elkaar in de kolom Conversies"
      : leads ? "de kolom Conversies telt leads met een vaste of lage waarde: de conversiewaarde is geen omzet" : "",
    breukRood ? "de breukdiagnose bevestigt een breuk in de focusmaand" : "",
  ].filter(Boolean);
  return {
    regel: "A-01", detector: "meting", uitkomst: "rood", label: "waardemeting onbruikbaar om op te sturen",
    toelichting: `${redenen.join("; ")}. Plaats van de focusmaand: ${v(sp.plaatsId)}.`.replace(/^./, (c) => c.toUpperCase()),
    bewijs, zekerheid: "hoog", gevolgen,
  };
}

// ── Breuk of schommeling (A-02) ─────────────────────────────────────────────

export function diagnoseBreuk(blad: FeitenBlad): Concept[] {
  const metrieken: Metriek[] = ["conversies", "waarde", "aov"];
  const spreidingen = metrieken.map((m) => blad.spreiding.find((s) => s.metriek === m)).filter((s): s is NonNullable<typeof s> => !!s);
  if (spreidingen.length === 0) {
    return [nietBeoordeeld("breuk", "A-02", "breuk of schommeling niet te beoordelen", "Minder dan zes maanden in de reeks: geen spreiding.")];
  }
  const uitschieters = spreidingen.map((s) => {
    const richting = s.plaats === 1 ? -1 : s.plaats === s.van ? 1 : 0;
    const yoy = accountFeit(blad, s.metriek, "yoy");
    const bevestigd = richting !== 0 && yoy !== null && Math.sign(yoy.waarde) === richting && Math.abs(yoy.waarde) >= DREMPELS.breukMinJaarAfwijking;
    return { s, richting, yoy, bevestigd };
  });
  const uit: Concept[] = [];
  const bevestigd = uitschieters.filter((u) => u.bevestigd);
  const zonderJaar = uitschieters.filter((u) => u.richting !== 0 && !u.yoy);
  const plaatsen = uitschieters.map((u) => u.s.plaatsId);
  if (bevestigd.length > 0) {
    uit.push({
      regel: "A-02", detector: "breuk", uitkomst: "rood",
      label: "breuk: de focusmaand valt buiten de spreiding van twaalf maanden en wijkt af van vorig jaar",
      toelichting: bevestigd.map((u) => `${v(u.s.plaatsId)}; tegen vorig jaar ${v(u.yoy!.id)}`).join(". "),
      bewijs: [...bevestigd.map((u) => u.s.plaatsId), ...ids(...bevestigd.map((u) => u.yoy))], zekerheid: "middel",
      gevolgen: { ...leeg(), vragen: ["Wat veranderde er in de focusmaand aan de conversieacties, de tag of de waarde?"] },
    });
  } else {
    const gevolgen = leeg();
    gevolgen.verboden.push("geen_woord_breuk");
    uit.push({
      regel: "A-02", detector: "breuk", uitkomst: zonderJaar.length > 0 ? "oranje" : "groen",
      label: zonderJaar.length > 0 ? "uitschieter zonder vorig jaar: geen breuk vast te stellen" : "schommeling binnen de spreiding van twaalf maanden, geen breuk",
      toelichting: `${plaatsen.map(v).join("; ")}.${zonderJaar.length > 0 ? " Dezelfde maand vorig jaar staat niet in de data." : ""}`,
      bewijs: [...plaatsen, ...ids(...uitschieters.map((u) => u.yoy))], zekerheid: "hoog", gevolgen,
    });
  }

  // Niveausprong (review R20: met een minimale grootte): drie maanden op rij ver boven of onder de
  // mediaan van de zes maanden ervoor. In de run: de waarde per conversie juli-oktober 2026.
  for (const metriek of ["aov"] as Metriek[]) {
    const reeks = accountReeks(blad, metriek);
    const B = DREMPELS.niveausprongBasisMaanden, N = DREMPELS.niveausprongMaanden, F = DREMPELS.niveausprongFactor;
    // De laatste reeks sprongen telt, vanaf haar eerste maand (juli, niet augustus, als juli-oktober springt).
    let sprong: { start: number; richting: 1 | -1 } | null = null;
    let vorige = -2;
    for (let i = B; i + N <= reeks.length; i++) {
      const basis = median(reeks.slice(i - B, i).map((p) => p.waarde));
      if (basis === null || basis <= 0) continue;
      const blok = reeks.slice(i, i + N);
      const richting = blok.every((p) => p.waarde >= basis * F) ? 1 : blok.every((p) => p.waarde <= basis / F) ? -1 : 0;
      if (richting === 0) continue;
      if (!(sprong && vorige === i - 1 && sprong.richting === richting)) sprong = { start: i, richting };
      vorige = i;
    }
    if (sprong) {
      const blok = reeks.slice(sprong.start, sprong.start + N);
      uit.push({
        regel: "A-02", detector: "breuk", uitkomst: "oranje",
        label: `niveausprong in de waarde per conversie vanaf ${maandTekst(blok[0].maand)}: een vraag, geen oorzaak`,
        toelichting: `${blok.map((p) => v(p.id)).join(", ")}: elk ${sprong.richting > 0 ? "meer dan drie keer boven" : "minder dan een derde van"} de mediaan van de zes maanden ervoor.`,
        bewijs: blok.map((p) => p.id), zekerheid: "middel",
        gevolgen: { ...leeg(), vragen: [`Wat veranderde er rond ${maandTekst(blok[0].maand)} aan de conversieacties of hun waarde?`] },
      });
    }
  }
  return uit;
}

// ── Mix per campagnetype (G-02) ─────────────────────────────────────────────

export function diagnoseMix(blad: FeitenBlad): Concept {
  for (const [relatie, basis, woord] of [["yoy", BASIS_MIX_YOY, "jaar op jaar"], ["mom", BASIS_MIX_MOM, "maand op maand"]] as const) {
    const acc = accountFeit(blad, "conversies", relatie);
    const aandelen = blad.feiten.filter((f) => f.niveau === "campagnetype" && f.metriek === "conversies" && f.relatie === "aandeel" && f.basis === basis);
    if (!acc || aandelen.length === 0) continue;
    const gesorteerd = [...aandelen].sort((a, b) => b.waarde - a.waarde);
    const drager = gesorteerd[0];
    // Een tegenbeweging telt pas in de toelichting als ze zelf van betekenis is; "één type" hangt alleen
    // aan de drager. Eerst was elke tegenbeweging genoeg: Search -50%, Shopping -52% en Display +2% van
    // de daling heette "zit vooral in Shopping, niet breed", en de poort haalde een terechte
    // marktverklaring weg (review B2).
    const tegen = aandelen.filter((f) => f.waarde <= -DREMPELS.mixTegenbewegingMinAandeel);
    const eenType = drager.waarde >= DREMPELS.mixEenTypeMinAandeel;
    const richting = acc.waarde < 0 ? "daling" : "stijging";
    // De CPC van het account tegen die van de types: een sprong die in geen type zit, is mix.
    const cpcAcc = accountFeit(blad, "cpc", relatie);
    const cpcTypes = aandelen.map((f) => feit(blad, { niveau: "campagnetype", naam: f.naam, metriek: "cpc", relatie })).filter((f): f is BladFeit => !!f);
    const bewijs = [acc.id, ...gesorteerd.map((f) => f.id), ...ids(cpcAcc), ...cpcTypes.map((f) => f.id)];
    if (!eenType) {
      return {
        regel: "G-02", detector: "mix", uitkomst: "groen", label: `de ${richting} van de conversies ${woord} is breed over de campagnetypes`,
        toelichting: `Conversies ${v(acc.id)}; aandeel per type: ${gesorteerd.map((f) => `${f.naam} ${v(f.id)}`).join(", ")}.`, bewijs, zekerheid: "middel", gevolgen: leeg(),
      };
    }
    const gevolgen = leeg();
    gevolgen.verboden.push("geen_markt_zonder_typeontleding");
    return {
      regel: "G-02", detector: "mix", uitkomst: "oranje",
      label: `de ${richting} van de conversies ${woord} zit vooral in ${drager.naam}, niet breed over het account (geen marktbeweging)`,
      toelichting: `Conversies ${v(acc.id)}; ${drager.naam} draagt ${v(drager.id)}${tegen.length > 0 ? `, terwijl ${tegen.map((f) => `${f.naam} ${v(f.id)}`).join(", ")} de andere kant op ging` : ""}.${cpcAcc && cpcTypes.length > 0 ? ` CPC ${woord}: account ${v(cpcAcc.id)}, per type ${cpcTypes.map((f) => `${f.naam} ${v(f.id)}`).join(", ")}.` : ""}`,
      bewijs, zekerheid: "hoog", gevolgen,
    };
  }
  return nietBeoordeeld("mix", "G-02", "mix per campagnetype niet te ontleden", "Geen campagnecijfers voor dezelfde maand vorig jaar of de maand ervoor.");
}

// ── Aanbod (S-02) ───────────────────────────────────────────────────────────

export function diagnoseAanbod(blad: FeitenBlad, wanneer: string): Concept[] {
  const uit: Concept[] = [];
  // De grootste krimp eerst.
  const dalers = blad.feiten.filter((f) => f.basis === BASIS_GESCHIKT_VERSCHIL && f.periode === blad.focusMaand && f.waarde <= -DREMPELS.aanbodMinDaling)
    .sort((a, b) => a.waarde - b.waarde);
  const geraakt: Array<{ naam: string; bewijs: string[]; tekst: string }> = [];
  for (const d of dalers) {
    const c = { niveau: "campagne" as const, naam: d.naam };
    const isNu = feit(blad, { ...c, metriek: "is", relatie: "waarde" });
    const isEerder = [1, 2, 3].map((i) => feit(blad, { ...c, metriek: "is", relatie: "waarde", periode: maandPlus(blad.focusMaand, -i) })).filter((f): f is BladFeit => !!f);
    const isMed = median(isEerder.map((f) => f.waarde));
    const budget = feit(blad, { ...c, metriek: "is_budget", relatie: "waarde" });
    const kostenMom = feit(blad, { ...c, metriek: "kosten", relatie: "mom" });
    // De IS bleef gelijk of steeg en het budget remde niet: concurrentie en budget verklaren het niet.
    if (!isNu || isMed === null || isNu.waarde < isMed - 1) continue;
    if (budget && budget.waarde >= DREMPELS.aanbodMaxBudgetverlies) continue;
    if (kostenMom && kostenMom.waarde > 0) continue;
    geraakt.push({
      naam: d.naam, bewijs: [d.id, ...ids(isNu, budget, kostenMom)],
      tekst: [`geschikte vertoningen ${v(d.id)}`, `vertoningsaandeel ${v(isNu.id)}`, budget ? `verloren op budget ${v(budget.id)}` : "", kostenMom ? `kosten ${v(kostenMom.id)}` : ""].filter(Boolean).join(", "),
    });
  }
  if (geraakt.length > 0) {
    const namen = geraakt.map((g) => g.naam);
    uit.push({
      regel: "S-02", detector: "aanbod", uitkomst: "rood",
      label: "het aantal veilingen waarvoor de campagne in aanmerking kwam kromp; vertoningsaandeel en budget verklaren dat niet",
      toelichting: geraakt.map((g) => `"${g.naam}": ${g.tekst}`).join("; "),
      bewijs: geraakt.flatMap((g) => g.bewijs), zekerheid: "middel", campagnes: namen,
      gevolgen: {
        ...leeg(),
        verboden: ["geen_markt_zonder_typeontleding"],
        vragen: ["Is er rond deze maanden iets veranderd aan de Shopping-opzet (nieuwe campagnes, prioriteit, uitsluitingen) of aan de productfeed?"],
        // Eén actie voor de hele krimp: het is één opzet (prioriteit, uitsluitingen, catch-campagnes).
        kandidaatActies: geraakt.slice(0, 1).map((g): KandidaatActie => ({
          object: g.naam,
          ingreep: `Shopping-opzet nalopen${namen.length > 1 ? ` (ook ${namen.slice(1, 3).join(", ")})` : ""}: uitsluitingen, prioriteit en productgroepen, en of nieuwe campagnes ernaast het verkeer overnemen; daarna de productstatus in Merchant Center`,
          waarom: "De geschikte vertoningen kromp terwijl vertoningsaandeel en budget het niet verklaren",
          verwachtEffect: "Meer veilingen waarvoor de campagne in aanmerking komt; richting omhoog, geen bedrag",
          risico: "Een structuurwijziging midden in de piek verstoort de vergelijking: eerst nalopen, daarna ingrijpen",
          wanneer,
          prioriteit: 2,
          bewijs: geraakt.flatMap((x) => x.bewijs),
        })),
      },
    });
  }
  return uit;
}

// ── Budget (A-13, A-14) ─────────────────────────────────────────────────────

export function diagnoseBudget(blad: FeitenBlad, metingRood: boolean, leads: boolean, wanneer: string): Concept[] {
  const campagnes = [...new Set(blad.feiten.filter((f) => f.niveau === "campagne" && f.metriek === "is_budget" && f.relatie === "waarde" && f.periode === blad.focusMaand).map((f) => f.naam))];
  const metIs = [...new Set(blad.feiten.filter((f) => f.niveau === "campagne" && f.metriek === "is" && f.relatie === "waarde" && f.periode === blad.focusMaand).map((f) => f.naam))];
  if (campagnes.length === 0 && metIs.length === 0) {
    return [nietBeoordeeld("budget", "A-13", "budgetbeperking niet te beoordelen", "Geen vertoningsaandeel per campagne in de focusmaand.")];
  }
  const kans: Array<{ naam: string; bewijs: string[]; tekst: string }> = [];
  const geenKans: Array<{ naam: string; bewijs: string[]; tekst: string; reden: string }> = [];
  for (const naam of campagnes) {
    const c = { niveau: "campagne" as const, naam };
    const bv = feit(blad, { ...c, metriek: "is_budget", relatie: "waarde" })!;
    if (bv.waarde < DREMPELS.budgetverliesKans) continue;
    const conv = feit(blad, { ...c, metriek: "conversies", relatie: "waarde" });
    const cpaAfstand = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === "cpa" && f.relatie === "vs_gemiddelde" && f.basis === "account" && f.periode === blad.focusMaand) ?? null;
    const bewijs = [bv.id, ...ids(conv, cpaAfstand)];
    const tekst = [`verloren op budget ${v(bv.id)}`, conv ? `conversies ${v(conv.id)}` : "", cpaAfstand ? `kosten per conversie ${v(cpaAfstand.id)}` : ""].filter(Boolean).join(", ");
    const reden = metingRood ? "de meting is rood"
      : (conv?.waarde ?? 0) < DREMPELS.budgetKansMinConversies ? "minder dan tien conversies in de maand"
        : !cpaAfstand || cpaAfstand.waarde > 0 ? "de kosten per conversie zijn niet beter dan die van het account" : "";
    if (reden) geenKans.push({ naam, bewijs, tekst, reden }); else kans.push({ naam, bewijs, tekst });
  }
  // A-14: staat aan, maar doet niet mee (rang, niet budget).
  const dagen = Number(laatsteDag(blad.focusMaand).slice(8));
  const nietMee: Array<{ naam: string; bewijs: string[]; tekst: string }> = [];
  for (const naam of metIs) {
    const c = { niveau: "campagne" as const, naam };
    const is = feit(blad, { ...c, metriek: "is", relatie: "waarde" })!;
    const rang = feit(blad, { ...c, metriek: "is_rang", relatie: "waarde" });
    const kosten = feit(blad, { ...c, metriek: "kosten", relatie: "waarde" });
    const budget = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === "budget" && f.basis === BASIS_BIEDSTRATEGIE) ?? null;
    if (is.waarde > DREMPELS.nietMeedoenMaxIs || !rang || rang.waarde < DREMPELS.nietMeedoenMinRangverlies) continue;
    if (budget && (kosten?.waarde ?? 0) >= (budget.waarde * dagen * DREMPELS.nietMeedoenMaxBenutting) / 100) continue;
    nietMee.push({
      naam, bewijs: [is.id, rang.id, ...ids(kosten, budget)],
      tekst: [`vertoningsaandeel ${v(is.id)}`, `verloren op rang ${v(rang.id)}`, kosten ? `kosten ${v(kosten.id)}` : "", budget ? `dagbudget ${v(budget.id)}` : ""].filter(Boolean).join(", "),
    });
  }
  const uit: Concept[] = [];
  if (kans.length > 0) {
    uit.push({
      regel: "A-13", detector: "budget", uitkomst: "oranje",
      label: "budgetverlies bij een campagne die beter presteert dan het account: een kans",
      toelichting: kans.map((k) => `"${k.naam}": ${k.tekst}`).join("; "),
      bewijs: kans.flatMap((k) => k.bewijs), zekerheid: "middel", campagnes: kans.map((k) => k.naam),
      gevolgen: {
        ...leeg(),
        verboden: ["geen_budget_x_cpa_rekensom"],
        kandidaatActies: kans.slice(0, 1).map((k): KandidaatActie => ({
          object: k.naam, ingreep: "Budget in stappen van hooguit 20% verhogen en na elke stap het effect afwachten",
          waarom: "Budgetverlies bij kosten per conversie onder die van het account", verwachtEffect: "Meer conversies, met een lagere marginale opbrengst dan het gemiddelde",
          risico: "Extra budget levert minder op dan het gemiddelde; de besparing elders is geen gegeven", wanneer, prioriteit: 3, bewijs: k.bewijs,
        })),
      },
    });
  }
  if (geenKans.length > 0) {
    const gevolgen = leeg();
    gevolgen.verboden.push("geen_budget_x_cpa_rekensom");
    if (leads) gevolgen.verboden.push("geen_opschalen_op_leadkolom");
    uit.push({
      regel: "A-13", detector: "budget", uitkomst: "groen",
      label: "budgetverlies, maar geen kans om op te schalen",
      toelichting: geenKans.map((k) => `"${k.naam}" (${k.reden}): ${k.tekst}`).join("; "),
      bewijs: geenKans.flatMap((k) => k.bewijs), zekerheid: "middel", campagnes: geenKans.map((k) => k.naam), gevolgen,
    });
  }
  if (nietMee.length > 0) {
    uit.push({
      regel: "A-14", detector: "budget", uitkomst: "rood",
      label: "campagne staat aan maar doet niet mee: verlies op rang, niet op budget",
      toelichting: nietMee.map((k) => `"${k.naam}": ${k.tekst}`).join("; "),
      bewijs: nietMee.flatMap((k) => k.bewijs), zekerheid: "middel", campagnes: nietMee.map((k) => k.naam),
      gevolgen: {
        ...leeg(),
        vragen: ["Welk verkeer moesten deze campagnes overnemen, en komt dat ergens anders aan?"],
        kandidaatActies: [{
          object: nietMee[0].naam,
          ingreep: `Opzet nalopen${nietMee.length > 1 ? ` (ook ${nietMee.slice(1, 3).map((k) => k.naam).join(", ")})` : ""}: bod, uitsluitingen en prioriteit; niet pauzeren voordat duidelijk is waar het verkeer heen moest`,
          waarom: "Staat aan, maar het vertoningsaandeel ligt op de vloer door rang, niet door budget",
          verwachtEffect: "Het verkeer dat de campagne moest overnemen komt weer ergens aan; geen bedrag",
          risico: "Een hoger bod zonder de opzet na te lopen verschuift kosten zonder het verkeer terug te halen",
          wanneer, prioriteit: 2, bewijs: nietMee.flatMap((k) => k.bewijs),
        }],
      },
    });
  }
  return uit;
}

// ── Eigen wijzigingen (A-07, A-08) ──────────────────────────────────────────

const AUTO_APPLY = /recommendations auto-apply/i;
const RESOURCE_LABEL: Record<string, string> = { CAMPAIGN: "campagne", AD_GROUP: "advertentiegroep", CAMPAIGN_BUDGET: "budget", CAMPAIGN_CRITERION: "targeting", AD_GROUP_CRITERION: "zoekwoorden of targeting", AD_GROUP_AD: "advertentie", AD: "advertentie" };
const getal = (x: unknown): number | null => {
  const m = /-?\d+(?:\.\d+)?/.exec(String(x ?? ""));
  return m ? Number(m[0]) : null;
};

/** De wijzigingen die ertoe doen als feit (W1..): nieuw, budget > 20%, instelling, Auto-Apply. */
export function wijzigingsfeiten(rijen: readonly Rij[]): Wijzigingsfeit[] {
  const groepen = new Map<string, { datum: string; campagne: string | null; soort: string; aantal: number; auto: boolean }>();
  for (const r of rijen) {
    const datum = String(r.change_datetime ?? "").slice(0, 10);
    const resource = String(r.resource_type ?? "").toUpperCase();
    const type = String(r.change_type ?? "").toUpperCase();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datum)) continue;
    let soort: string | null = null;
    if (type === "CREATE" && ["CAMPAIGN", "AD_GROUP", "CAMPAIGN_BUDGET"].includes(resource)) soort = `nieuw: ${RESOURCE_LABEL[resource]}`;
    else if (resource === "CAMPAIGN_BUDGET" && type === "UPDATE") {
      const oud = getal(r.old_value), nieuw = getal(r.new_value);
      soort = oud && nieuw && Math.abs(nieuw - oud) / oud * 100 > DREMPELS.budgetWijzigingMin ? (nieuw > oud ? "budget verhoogd (meer dan 20%)" : "budget verlaagd (meer dan 20%)") : null;
    } else if (resource === "CAMPAIGN" && (type === "UPDATE" || type === "REMOVE")) soort = type === "REMOVE" ? "campagne verwijderd" : "campagne-instelling gewijzigd (status, strategie, doel of targeting)";
    const auto = AUTO_APPLY.test(String(r.user_email ?? ""));
    if (!soort && auto) soort = `automatisch toegepaste aanbeveling (${RESOURCE_LABEL[resource] ?? resource.toLowerCase()})`;
    if (!soort) continue;
    const campagne = String(r.campaign_name ?? "").trim() || null;
    const k = `${datum}|${campagne ?? ""}|${soort}`;
    const g = groepen.get(k) ?? { datum, campagne, soort, aantal: 0, auto };
    g.aantal += 1; g.auto = g.auto || auto;
    groepen.set(k, g);
  }
  return [...groepen.values()]
    .sort((a, b) => b.datum.localeCompare(a.datum) || (a.campagne ?? "").localeCompare(b.campagne ?? "") || a.soort.localeCompare(b.soort))
    .slice(0, 12)
    .map((g, i) => ({
      id: `W${i + 1}`, datum: g.datum, campagne: g.campagne, soort: g.soort,
      tekst: `${datumTekst(g.datum)}: ${g.soort}${g.campagne ? ` in "${g.campagne}"` : ""}${g.auto ? " (door Auto-Apply)" : ""}`,
    }));
}

export function diagnoseWijzigingen(blad: FeitenBlad, rijen: readonly Rij[] | null, wijzigingen: readonly Wijzigingsfeit[], vandaag: string, nieuwePeriode: (tekst: string) => string, campagnesNaFocus: readonly string[] | null = null): Concept {
  const kostenVoor = (naam: string, totEnMet: string) => blad.feiten.some((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && isMaand(f.periode) && f.periode <= totEnMet && f.waarde > 0);
  // Nieuwe campagnes: de eerste maand met kosten is de focusmaand.
  const nieuw = campagnesInFocus(blad).filter((naam) => !kostenVoor(naam, maandPlus(blad.focusMaand, -1)));
  const nieuwIds = nieuw.map((naam) => feit(blad, { niveau: "campagne", naam, metriek: "kosten", relatie: "waarde" })?.id).filter((x): x is string => !!x);
  // R19/A-08: nieuw in de lopende maand (eerste kosten na de focusmaand). Het blad kent die maand niet;
  // zonder dit zag je een campagne die in december startte alleen als "campagne-instelling gewijzigd".
  const nieuwNa = [...new Set((campagnesNaFocus ?? []).map((n) => n.trim()).filter(Boolean))].filter((naam) => !kostenVoor(naam, blad.focusMaand));
  if ((rijen === null || rijen.length === 0) && nieuw.length === 0 && nieuwNa.length === 0) {
    return nietBeoordeeld("wijzigingen", "A-08", "eigen wijzigingen niet te beoordelen",
      "De wijzigingsgeschiedenis is leeg of niet geladen (Google bewaart hooguit 30 dagen, en niet elke wijziging staat erin): geen conclusie dat er niets veranderde.");
  }
  if (wijzigingen.length === 0 && nieuw.length === 0 && nieuwNa.length === 0) {
    return {
      regel: "A-08", detector: "wijzigingen", uitkomst: "groen", label: "geen grote eigen wijzigingen in de geladen geschiedenis",
      toelichting: "Niet elke wijziging staat in de geschiedenis van Google; dit is geen bewijs dat er niets veranderde.", bewijs: [], zekerheid: "laag",
      gevolgen: { ...leeg(), verboden: ["geen_leerfase_claims"] },
    };
  }
  const laatste = wijzigingen.map((w) => w.datum).sort().at(-1) ?? (nieuwNa.length > 0 ? `${maandPlus(blad.focusMaand, 1)}-01` : `${blad.focusMaand}-01`);
  const verkeer = plusDagen(laatste, DREMPELS.evaluatieVerkeerDagen);
  const conversies = plusDagen(laatste, DREMPELS.evaluatieConversiesDagen);
  const pVerkeer = nieuwePeriode(`evaluatie van de laatste wijziging: verkeer vanaf ${datumTekst(verkeer)}, conversies vanaf ${datumTekst(conversies)}`);
  const campagnes = [...new Set([...wijzigingen.map((w) => w.campagne).filter((c): c is string => !!c), ...nieuw, ...nieuwNa])];
  const nogTeVroeg = vandaag < conversies;
  const auto = wijzigingen.some((w) => /Auto-Apply/.test(w.tekst));
  return {
    regel: "A-08", detector: "wijzigingen", uitkomst: "oranje",
    label: "recente eigen wijzigingen: evalueren, niet opnieuw adviseren",
    toelichting: `${wijzigingen.slice(0, 6).map((w) => v(w.id)).join("; ")}.${nieuw.length > 0 ? ` Nieuw met kosten in ${maandTekst(blad.focusMaand)}: ${nieuw.slice(0, 4).map((n) => `"${n}"`).join(", ")}.` : ""}${nieuwNa.length > 0 ? ` Nieuw met kosten na ${maandTekst(blad.focusMaand)} (de lopende maand): ${nieuwNa.slice(0, 4).map((n) => `"${n}"`).join(", ")}.` : ""} ${v(pVerkeer)}.`.trim(),
    bewijs: [...wijzigingen.slice(0, 6).map((w) => w.id), ...nieuwIds, pVerkeer], zekerheid: "middel", campagnes,
    gevolgen: {
      verboden: ["evalueer_niet_opnieuw_adviseren", "geen_leerfase_claims"],
      verplicht: [],
      vragen: auto ? ["Staan automatisch toegepaste aanbevelingen bewust aan?"] : [],
      kandidaatActies: nogTeVroeg && campagnes.length > 0 ? [{
        object: campagnes[0],
        ingreep: `De wijziging van ${datumTekst(laatste)} evalueren voordat er opnieuw iets verandert${campagnes.length > 1 ? ` (ook ${campagnes.slice(1, 3).join(", ")})` : ""}`,
        waarom: "Een ombouw die nog loopt, beoordeel je niet op zijn eerste dagen",
        verwachtEffect: "Een eerlijk oordeel over de wijziging; geen bedrag",
        risico: "Opnieuw ingrijpen voor de evaluatie maakt het effect van beide wijzigingen onmeetbaar",
        wanneer: `verkeer vanaf ${datumTekst(verkeer)}, conversies vanaf ${datumTekst(conversies)}`,
        prioriteit: 3, bewijs: [...wijzigingen.slice(0, 3).map((w) => w.id), pVerkeer],
      }] : [],
    },
  };
}

// ── Verliesposten (#40) ─────────────────────────────────────────────────────

export interface Verliespost {
  naam: string;
  kostenId: string;
  aandeelId: string;
  cpaAfstandId: string | null;
  meerkostenId: string | null;
  meerkosten: number;
}

/** Campagnes met een groot deel van de kosten tegen een veel hogere CPA (of zonder conversies), de grootste eerst. */
export function verliesposten(blad: FeitenBlad, metingRood: boolean): Verliespost[] {
  const uit: Verliespost[] = [];
  for (const naam of campagnesInFocus(blad)) {
    const c = { niveau: "campagne" as const, naam };
    const aandeel = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === "kosten" && f.relatie === "aandeel" && f.basis === "account" && f.periode === blad.focusMaand);
    const kosten = feit(blad, { ...c, metriek: "kosten", relatie: "waarde" });
    if (!aandeel || !kosten || aandeel.waarde < DREMPELS.verliesMinAandeelKosten) continue;
    const conv = feit(blad, { ...c, metriek: "conversies", relatie: "waarde" });
    const cpaAfstand = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === "cpa" && f.relatie === "vs_gemiddelde" && f.basis === "account" && f.periode === blad.focusMaand) ?? null;
    const roasAfstand = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === "roas" && f.relatie === "vs_gemiddelde" && f.basis === "account" && f.periode === blad.focusMaand) ?? null;
    const duur = (cpaAfstand && cpaAfstand.waarde >= (DREMPELS.verliesCpaFactor - 1) * 100) || (conv?.waarde ?? 0) === 0;
    const laagRendement = !metingRood && roasAfstand !== null && roasAfstand.waarde <= (DREMPELS.verliesRoasFactor - 1) * 100;
    if (!duur && !laagRendement) continue;
    const meer = diagFeit(blad, BASIS_MEERKOSTEN, "kosten", { niveau: "campagne", naam });
    uit.push({ naam, kostenId: kosten.id, aandeelId: aandeel.id, cpaAfstandId: cpaAfstand?.id ?? null, meerkostenId: meer?.id ?? null, meerkosten: meer?.waarde ?? kosten.waarde });
  }
  return uit.sort((a, b) => b.meerkosten - a.meerkosten);
}

/**
 * De verliestabel voor stap 1 en 13 (#40): per campagne de meerkosten tegen de account-CPA, de
 * grootste eerst, met de ids zodat het model ernaar kan verwijzen. Een verliespost (diagnoseVerlies)
 * krijgt een bevinding of een motivering; dat staat in de instructie bij de tabel.
 */
export function verliestabelRegels(blad: FeitenBlad, max = 8): string[] {
  const meer = blad.feiten.filter((f) => f.basis === BASIS_MEERKOSTEN && f.periode === blad.focusMaand).sort((a, b) => b.waarde - a.waarde).slice(0, max);
  return meer.map((m) => {
    const c = { niveau: "campagne" as const, naam: m.naam };
    const kosten = feit(blad, { ...c, metriek: "kosten", relatie: "waarde" });
    const aandeel = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === m.naam && f.metriek === "kosten" && f.relatie === "aandeel" && f.basis === "account" && f.periode === blad.focusMaand);
    const conv = feit(blad, { ...c, metriek: "conversies", relatie: "waarde" });
    const cpa = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === m.naam && f.metriek === "cpa" && f.relatie === "vs_gemiddelde" && f.basis === "account" && f.periode === blad.focusMaand);
    const waarde = feit(blad, { ...c, metriek: "waarde", relatie: "waarde" });
    const deel = (f: BladFeit | null | undefined, wat: string) => (f ? `${wat} {${f.id}} ${renderFeit(f, blad)}` : "");
    return `- "${m.naam}": ${[deel(kosten, "kosten"), deel(aandeel, "aandeel"), deel(conv, "conversies"), deel(cpa, "CPA"), deel(waarde, "waarde"), deel(m, "meerkosten")].filter(Boolean).join("; ")}`;
  });
}

export function diagnoseVerlies(blad: FeitenBlad, metingRood: boolean, leads: boolean, wanneer: string): Concept[] {
  return verliesposten(blad, metingRood).slice(0, 3).map((p): Concept => {
    const bewijs = [p.kostenId, p.aandeelId, ...(p.cpaAfstandId ? [p.cpaAfstandId] : []), ...(p.meerkostenId ? [p.meerkostenId] : [])];
    return {
      regel: "#40", detector: "verlies", uitkomst: "rood",
      label: "verliespost: een groot deel van de kosten tegen veel hogere kosten per conversie dan het account",
      toelichting: `"${p.naam}": kosten ${v(p.kostenId)} (${v(p.aandeelId)})${p.cpaAfstandId ? `, kosten per conversie ${v(p.cpaAfstandId)}` : ", geen conversies"}${p.meerkostenId ? `, ${v(p.meerkostenId)}` : ""}.`,
      bewijs, zekerheid: leads ? "middel" : "hoog", campagnes: [p.naam],
      gevolgen: {
        ...leeg(),
        verplicht: ["verliespost_bespreken"],
        kandidaatActies: [{
          object: p.naam,
          ingreep: leads
            ? "Kosten per conversie ontleden: welke conversies (leads of verkopen) deze campagne levert, dan zoektermen, advertentiegroepen en bod"
            : "Kosten per conversie ontleden: zoektermen, advertentiegroepen en bod, en het budget herverdelen als het niet beter wordt",
          waarom: "Een groot deel van de kosten tegen veel hogere kosten per conversie dan het account",
          verwachtEffect: "Lagere kosten per conversie, of een onderbouwde keuze om de campagne zo te houden",
          risico: leads ? "Bij leads en verkopen door elkaar kan een dure campagne de verkopen leveren: eerst de mix" : "Een campagne die bovenin de trechter werkt, kan elders conversies voeden",
          wanneer, prioriteit: 2, bewijs,
        }],
      },
    };
  });
}

// ── Alles samen ─────────────────────────────────────────────────────────────

/** De kandidaat-diagnoses voor een run; ids D1.. in de volgorde van de detectoren. */
export function stelDiagnoses(blad: FeitenBlad, ctx: DiagnoseContext): DiagnoseUitslag & { accounttype: AccounttypeUitslag | null } {
  const periodes: Periodefeit[] = [];
  const nieuwePeriode = (tekst: string) => {
    const id = `P${blad.periodes.length + periodes.length + 1}`;
    periodes.push({ id, tekst });
    return id;
  };
  const wijzigingen = ctx.wijzigingen ? wijzigingsfeiten(ctx.wijzigingen) : [];
  const at = diagnoseAccounttype(blad, ctx);
  const seizoen = diagnoseSeizoen(blad, nieuwePeriode, at.type);
  const wanneer = seizoen.naPiek ? `na de piek, vanaf ${seizoen.naPiek}` : "deze maand";
  const breuk = diagnoseBreuk(blad);
  const meting = diagnoseMeting(blad, at.type, ctx, seizoen.naPiek ? `nalopen nu; de primaire acties wijzigen ${wanneer}` : "deze maand",
    breuk.some((d) => d.uitkomst === "rood"));
  const metingRood = meting.uitkomst === "rood";
  const leads = !!at.type?.leads;
  const concepten: Concept[] = [
    at.concept,
    meting,
    ...breuk,
    seizoen.concept,
    diagnoseMix(blad),
    ...diagnoseAanbod(blad, seizoen.naPiek ? `nalopen nu, ingrijpen ${wanneer}` : "deze maand"),
    ...diagnoseBudget(blad, metingRood, leads, wanneer),
    diagnoseWijzigingen(blad, ctx.wijzigingen, wijzigingen, ctx.vandaag, nieuwePeriode, ctx.campagnesNaFocus ?? null),
    ...diagnoseVerlies(blad, metingRood, leads, "deze maand"),
  ];
  // GO7: geen doel is geen "op schema".
  if (!ctx.doelenIngesteld) {
    concepten.push({
      regel: "A-16", detector: "accounttype", uitkomst: "niet_beoordeeld", label: "geen doel ingesteld: geen oordeel 'op schema'",
      toelichting: "Er is geen CPA- of ROAS-doel van de klant; een prognose is een verwachting, geen doel.",
      bewijs: [], zekerheid: "hoog", redenNietBeoordeeld: "Geen doel ingesteld (client_targets, client_settings en sop_client_config leeg).",
      aanname: "Zonder doel beoordelen we het rendement tegen de eigen twaalf maanden, niet tegen een zelfgekozen norm. Welk doel (CPA of ROAS) en welke marge geldt?",
      gevolgen: { ...leeg(), vragen: ["Welk doel (kosten per lead of verkoop, of ROAS) hoort bij dit account, en wat is de brutomarge?"] },
    });
  }
  const diagnoses = concepten.map((c, i): Diagnose => ({ id: `D${i + 1}`, ...c }));
  return { diagnoses, periodes, wijzigingen, accounttype: at.type };
}

/** Hangt de diagnoses, de nieuwe periodes en de wijzigingen aan het blad: {D3}, {P9} en {W1} worden invulbaar. */
export function koppelDiagnoses(blad: FeitenBlad, uitslag: DiagnoseUitslag): void {
  blad.periodes.push(...uitslag.periodes);
  blad.wijzigingen = [...uitslag.wijzigingen];
  blad.diagnoses = [...uitslag.diagnoses];
}

/** Bestaat een id op het blad (feit, periode, ranglijst, bron, wijziging)? */
export function bestaatOpBlad(blad: FeitenBlad, id: string): boolean {
  return blad.perId.has(id) || blad.periodes.some((p) => p.id === id) || blad.lijsten.some((l) => l.id === id)
    || blad.bronnen.some((b) => b.id === id) || (blad.wijzigingen ?? []).some((w) => w.id === id);
}

/** Alle bewijs-ids van een set diagnoses (voor de selectie per stap, review R9). */
export function bewijsIds(diagnoses: readonly Diagnose[]): string[] {
  return [...new Set(diagnoses.flatMap((d) => [...d.bewijs, ...d.gevolgen.kandidaatActies.flatMap((k) => k.bewijs)]))];
}

/** Bevestigt een detector een breuk? Alleen dan mag "acuut", "breuk" of "ingestort" (A-02). */
export function breukBevestigd(diagnoses: readonly Diagnose[] | undefined): boolean {
  return (diagnoses ?? []).some((d) => d.detector === "breuk" && d.uitkomst === "rood");
}

/** Is de verandering breed over de types? Alleen dan mag "de markt" de verklaring zijn (G-02). */
export function marktBevestigd(diagnoses: readonly Diagnose[] | undefined): boolean {
  const lijst = diagnoses ?? [];
  if (lijst.some((d) => d.gevolgen.verboden.includes("geen_markt_zonder_typeontleding"))) return false;
  return lijst.some((d) => d.detector === "mix" && d.uitkomst === "groen");
}

/**
 * Mag de sectorbenchmark mee (ontwerp 3.2: geen_sectorbenchmark)? Niet als de sector NIET is ingesteld
 * en de meting rood is: dan is de sector afgeleid uit een accounttype dat zelf een aanname is, en de
 * conversiekolom (leads en orders door elkaar) is niet te vergelijken met een sectortabel. Review B2:
 * stap 1 kreeg stil "ecommerce_mid_ticket", stap 13 "hybrid", in dezelfde run.
 */
export function sectorbenchmarkToegestaan(opts: { sectorIngesteld: boolean; diagnoses: readonly Diagnose[] | undefined }): boolean {
  if (opts.sectorIngesteld) return true;
  return !(opts.diagnoses ?? []).some((d) => d.detector === "meting" && d.uitkomst === "rood");
}

export const UITKOMST_LABEL: Record<DiagnoseUitkomst, string> = { groen: "groen", oranje: "oranje", rood: "rood", niet_beoordeeld: "niet beoordeeld" };

/** Het blok voor de prompt van een stap: de kandidaat-diagnoses met bewijs en gevolgen. */
export function diagnoseRegels(diagnoses: readonly Diagnose[]): string[] {
  return diagnoses.map((d) => {
    const gevolg = [
      d.gevolgen.verboden.length > 0 ? `verboden: ${d.gevolgen.verboden.join(", ")}` : "",
      d.gevolgen.verplicht.length > 0 ? `verplicht: ${d.gevolgen.verplicht.join(", ")}` : "",
    ].filter(Boolean).join("; ");
    const bewijs = d.bewijs.length > 0 ? ` Bewijs: ${d.bewijs.map((id) => `{${id}}`).join(" ")}.` : "";
    const reden = d.uitkomst === "niet_beoordeeld" && d.redenNietBeoordeeld ? ` Reden: ${d.redenNietBeoordeeld}` : "";
    const aanname = d.aanname ? ` AANNAME (vraag om bevestiging): ${d.aanname}` : "";
    return `{${d.id}} [${d.regel}] ${UITKOMST_LABEL[d.uitkomst]}, zekerheid ${d.zekerheid}: ${d.label}. ${d.uitkomst === "niet_beoordeeld" ? "" : d.toelichting}${bewijs}${reden}${aanname}${gevolg ? ` (${gevolg})` : ""}`.replace(/\s+/g, " ").trim();
  });
}

