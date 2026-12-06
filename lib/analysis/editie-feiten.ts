// Beursedities als vast feitenblok voor de maandanalyse.
//
// De maandroute kreeg tot nu toe alleen de geo-clone-som van de laatste drie maanden (stap 13).
// Welke editie eraan komt, of het een eerste editie is en hoe de aanloop staat tegen dezelfde
// fase van de vorige editie, stond nergens in de prompt. Het model zag een beurscampagne met een
// hoge CPA en vergeleek met de kalendermaand vorig jaar, terwijl een beursaanloop alleen eerlijk te lezen
// is op gelijke afstand tot de beursdag. Die vergelijking bestaat al (analyzeGeoClone, dezelfde
// kern als de beurspagina en de wachtrij); dit bestand rekent hem voor elke editie uit en zet hem
// in een blok met vaste labels, zoals comparison-facts dat doet voor de sectorbenchmark. Het model
// hoeft dan niets te rekenen, alleen de status over te nemen.
//
// Geen beurs met een afkorting, of geen editie in de buurt: lege tekst. De prompt van een klant
// zonder beurzen blijft dan byte voor byte gelijk.
//
// Ook als eigen sectie in het rapport (formatEditieFeitenRapport), tussen merktekens. Zonder die
// merktekens maakte de sectie de evaluatieset blind: die leest 'full', en dan was de status
// "gevonden" door de code, wat het model er ook van maakte. De scorer knipt alles tussen de
// merktekens weg (zonderBerekendeSecties in lib/eval/demo-scenarios.ts) en meet zo alleen modeltekst.

import type { SupabaseClient } from "@supabase/supabase-js";
import { analyzeGeoClone, ACTION_BEHIND_PCT, buildEditions, pickCurrentEdition } from "@/lib/fair/geo-clone-analysis";
import { FAIR_GEO_CLONES, type GeoCloneVariant } from "@/lib/fair/geo-clone-catalog";
import { resolveEvent, type Cadence, type Edition } from "@/lib/fair/geo-clone-settings";
import type { CampaignMonthlyRow } from "@/lib/fair/geo-clone-aggregate";
import { matchGeoCloneByCampaignName } from "@/lib/fair/geo-clone-catalog";
import { daysToFair } from "@/lib/fair/event-time-axis";
import { addDays } from "@/lib/analysis/helpers";
import { alleRijen } from "@/lib/analysis/db-veilig";

/** Een beurs uit client_settings.rai_events, met de per-beurs-override al toegepast. */
export interface BeursInstelling {
  naam: string;
  afkorting: string;
  cadans: Cadence;
  edities: Edition[];
}

export type EditieStatus =
  | "vergeleken"
  | "te_weinig_volume"
  | "eerste_editie"
  | "vorige_niet_ingesteld"
  | "niet_vergelijkbaar"
  | "geen_data";

export interface KpiVergelijking {
  nu: number | null;
  vorige: number | null;
  /** (nu - vorige) / vorige; null als er geen vorige is of die nul is. */
  deltaPct: number | null;
}

export interface EditieFeit {
  naam: string;
  afkorting: string;
  editie: string;
  beursdag: string;
  /** Positief voor de beurs, negatief erna. */
  dagenTotBeurs: number | null;
  vorigeEditie: string | null;
  vorigeBeursdag: string | null;
  status: EditieStatus;
  /** Alleen bij niet_vergelijkbaar, vorige_niet_ingesteld en geen_data. */
  reden: string | null;
  conversies: KpiVergelijking;
  kosten: KpiVergelijking;
  cpa: KpiVergelijking;
  /** Gezet als de data pas midden in de vorige aanloop begint: beide kanten tellen pas vanaf hier. */
  vergelekenVanafDagen: number | null;
}

/**
 * Hoe lang na de beurs een editie nog in het blok staat. Daarna is het geen evaluatie van de
 * laatste beurs meer maar oude geschiedenis, en een klant die zijn volgende editie nog niet heeft
 * ingevuld zou anders maandenlang dezelfde, verouderde regel in elke maandprompt krijgen.
 */
export const VOORBIJ_NOG_TONEN_DAGEN = 120;

/**
 * Onder dit aantal conversies in de vorige aanloop op hetzelfde punt geen richtingslabel. Het
 * verschil is een percentage van die basis: 1 tegen 3 is -67% en leest als een ineenstorting,
 * terwijl het twee conversies zijn, verdeeld over dagen naar rato van maandtotalen. Bij twintig
 * is een verschil van 15% (de actiegrens) drie conversies: nog grof, maar geen ruis meer. Alleen
 * de vorige kant telt: een huidige aanloop van 2 tegen een basis van 40 is wel een echte
 * achterstand.
 */
export const MIN_CONVERSIES_VOOR_OORDEEL = 20;

const REDEN_TEKST: Record<string, string> = {
  geen_vorige_data: "de vorige editie heeft geen campagnedata met deze afkorting",
  materieel_ander_venster: "het aanloopvenster van de vorige editie is meer dan 20% langer of korter, dus de fases vallen niet samen",
  onvolledige_historie: "de data begint pas na het vergelijkbare punt van de vorige editie",
};

const vergelijk = (nu: number | null, vorige: number | null): KpiVergelijking => ({
  nu,
  vorige,
  deltaPct: nu != null && vorige != null && vorige > 0 ? Math.round(((nu - vorige) / vorige) * 1000) / 1000 : null,
});

/**
 * Rekent per beurs de editie uit waar de geanalyseerde maand bij hoort: de eerstvolgende, of de
 * laatste als die hooguit VOORBIJ_NOG_TONEN_DAGEN geleden was. Puur: rijen en instellingen erin.
 */
export function bouwEditieFeiten(input: {
  beurzen: BeursInstelling[];
  rijen: CampaignMonthlyRow[];
  peildatum: string;
}): EditieFeit[] {
  const beurzen = input.beurzen.filter((b) => b.afkorting.trim() !== "" && b.edities.some((e) => e.date));
  if (beurzen.length === 0 || input.rijen.length === 0) return [];
  // De afkortingen van de klant zelf, niet de vaste catalogus: een beurs die daar niet in staat,
  // vond anders nooit zijn campagnes, en een catalogusafkorting die de klant niet gebruikt kan
  // een campagne niet wegtrekken.
  const catalogus: GeoCloneVariant[] = beurzen.map((b) => ({
    brand: b.naam, location: "", abbreviation: b.afkorting.trim().toUpperCase(), confirmed: true, cadence: b.cadans,
  }));

  const feiten: EditieFeit[] = [];
  for (const b of beurzen) {
    const afkorting = b.afkorting.trim().toUpperCase();
    const huidige = pickCurrentEdition(buildEditions(afkorting, b.cadans, b.edities), input.peildatum);
    if (!huidige) continue;
    const dagen = daysToFair(huidige.fairStartDate, input.peildatum);
    if (dagen == null || dagen < -VOORBIJ_NOG_TONEN_DAGEN) continue;

    const r = analyzeGeoClone({
      geoClone: afkorting, fairLabel: b.naam, rows: input.rijen, cadence: b.cadans, editions: b.edities,
      conversionsTarget: null, asOfDate: input.peildatum, catalog: catalogus,
    });
    const basis = { naam: b.naam, afkorting, editie: huidige.editionId, beursdag: huidige.fairStartDate, dagenTotBeurs: dagen };

    if (!r.conversions || !r.cost) {
      feiten.push({
        ...basis, vorigeEditie: null, vorigeBeursdag: null, status: "geen_data",
        reden: "geen Google Ads-campagne met deze afkorting in de naam",
        conversies: vergelijk(null, null), kosten: vergelijk(null, null), cpa: vergelijk(null, null), vergelekenVanafDagen: null,
      });
      continue;
    }
    const c = r.conversions;
    const k = r.cost;
    const vorige = r.previousEditionId ? buildEditions(afkorting, b.cadans, b.edities).find((e) => e.editionId === r.previousEditionId) ?? null : null;
    // "Eerste editie" alleen als er ook vóór het venster van deze editie geen campagne met de
    // afkorting liep. Wie alleen de komende beursdatum invult, heeft in de instellingen geen
    // vorige editie, maar wel een vorige aanloop in de data; "er is geen vorige editie" is dan
    // verzonnen.
    const eerderActief = c.reason === "eerste_editie" && heeftEerdereCampagnes(input.rijen, catalogus, afkorting, huidige.campaignStartDate);
    const status: EditieStatus = c.reason === "eerste_editie"
      ? (eerderActief ? "vorige_niet_ingesteld" : "eerste_editie")
      : !c.comparable
        ? "niet_vergelijkbaar"
        : (c.previousCumulativeAtSameDaysOut ?? 0) < MIN_CONVERSIES_VOOR_OORDEEL ? "te_weinig_volume" : "vergeleken";
    const metVorige = status === "vergeleken" || status === "te_weinig_volume";
    const cpaNu = c.currentCumulative > 0 ? k.currentCumulative / c.currentCumulative : null;
    const cpaVorige = metVorige && c.previousCumulativeAtSameDaysOut && k.previousCumulativeAtSameDaysOut != null
      ? k.previousCumulativeAtSameDaysOut / c.previousCumulativeAtSameDaysOut
      : null;
    feiten.push({
      ...basis,
      vorigeEditie: r.previousEditionId,
      vorigeBeursdag: vorige?.fairStartDate ?? null,
      status,
      reden: status === "niet_vergelijkbaar"
        ? REDEN_TEKST[c.reason ?? ""] ?? c.reason ?? "onbekend"
        : status === "vorige_niet_ingesteld"
          ? `er liepen al campagnes met deze afkorting vóór ${huidige.campaignStartDate}, maar de vorige beursdatum staat niet in de instellingen`
          : null,
      conversies: vergelijk(c.currentCumulative, metVorige ? c.previousCumulativeAtSameDaysOut : null),
      kosten: vergelijk(k.currentCumulative, metVorige ? k.previousCumulativeAtSameDaysOut : null),
      cpa: vergelijk(cpaNu, cpaVorige),
      vergelekenVanafDagen: c.comparedFromDaysOut ?? null,
    });
  }
  return feiten;
}

/** Een campagne met de afkorting die vóór het venster van de editie al iets uitgaf of opleverde. */
function heeftEerdereCampagnes(rijen: CampaignMonthlyRow[], catalogus: GeoCloneVariant[], afkorting: string, vensterStart: string): boolean {
  // Op maand: een maandrij die in de maand van de vensterstart valt, kan binnen het venster horen.
  const grens = vensterStart.slice(0, 7);
  return rijen.some((r) =>
    String(r.month).slice(0, 7) < grens
    && ((Number(r.cost) || 0) > 0 || (Number(r.conversions) || 0) > 0)
    && matchGeoCloneByCampaignName(r.campaign_name, catalogus)?.abbreviation === afkorting);
}

const getal = (n: number): string => Math.round(n).toLocaleString("nl-NL");
const euro = (n: number): string => `€${n.toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (v: number): string => {
  const r = Math.round(v * 1000) / 10;
  // Zonder deze regel werd een afgerond verschil van -0,04% "+-0%".
  if (r === 0) return "0%";
  return `${r > 0 ? "+" : ""}${r.toLocaleString("nl-NL")}%`;
};

/**
 * Tot hoeveel lagere kosten de duiding "effectiviteitsvraag" nog geldt. Bij een aanloop die 30%
 * minder uitgaf is minder conversies gewoon minder investering; pas bij vrijwel gelijke kosten zegt
 * de achterstand iets over hoe goed het geld werkt.
 */
const KOSTEN_VRIJWEL_GELIJK = -0.05;

/**
 * De richting met een vast label, zodat het model hem overneemt in plaats van zelf te wegen. Na de
 * beurs in de verleden tijd: "loopt achter" over een aanloop die al voorbij is, leest als een
 * stand die nog kan bijdraaien.
 */
function aanloopLabel(deltaPct: number | null, voorbij: boolean): string {
  if (deltaPct == null) return "GEEN OORDEEL (de vorige editie had op dit punt nog geen conversies)";
  if (deltaPct <= ACTION_BEHIND_PCT) return voorbij ? "BLEEF ACHTER BIJ DE VORIGE EDITIE" : "LOOPT ACHTER OP DE VORIGE EDITIE";
  if (deltaPct >= -ACTION_BEHIND_PCT) return voorbij ? "KWAM BOVEN DE VORIGE EDITIE UIT" : "LOOPT VOOR OP DE VORIGE EDITIE";
  return `OP NIVEAU VAN DE VORIGE EDITIE (binnen ${Math.round(-ACTION_BEHIND_PCT * 100)}%)`;
}

function regelsVoor(f: EditieFeit): string[] {
  const voorbij = f.dagenTotBeurs != null && f.dagenTotBeurs < 0;
  const fase = voorbij
    ? `beurs voorbij (${-f.dagenTotBeurs!} dagen geleden): dit is een evaluatie van de editie`
    : `aanloop, ${f.dagenTotBeurs} dagen tot de beurs`;
  // Met een ingekorte vergelijking is het niet de hele aanloop, maar het stuk dat beide hebben.
  const tot = f.vergelekenVanafDagen != null
    ? `vanaf ${f.vergelekenVanafDagen} dagen voor de beurs${voorbij ? " tot de beurs" : " tot nu"}`
    : voorbij ? "in de hele aanloop" : "opgebouwd tot nu";
  const uit: string[] = [`### ${f.naam} (${f.afkorting}): editie ${f.editie}, beursdag ${f.beursdag}`, `- Fase: ${fase}.`];

  if (f.status === "geen_data") {
    uit.push(`- Status: GEEN DATA: ${f.reden}. Zeg niets over de aanloop van deze editie.`);
    return uit;
  }
  if (f.status === "eerste_editie") {
    uit.push(
      "- Status: EERSTE EDITIE: er is geen vorige editie om tegen af te zetten, dus geen jaar-op-jaar- of editie-over-editieoordeel.",
      `- Conversies ${tot}: ${getal(f.conversies.nu ?? 0)}; kosten ${tot}: ${euro(f.kosten.nu ?? 0)}${f.cpa.nu != null ? `; CPA ${euro(f.cpa.nu)}` : ""}.`,
    );
    return uit;
  }
  if (f.status === "vorige_niet_ingesteld") {
    uit.push(
      `- Status: VORIGE EDITIE NIET INGESTELD: ${f.reden}. Geen vergelijking met de vorige editie mogelijk; het is geen eerste editie. Geef geen jaar-op-jaaroordeel en noem dit niet een eerste editie.`,
      `- Conversies ${tot}: ${getal(f.conversies.nu ?? 0)}; kosten ${tot}: ${euro(f.kosten.nu ?? 0)}.`,
    );
    return uit;
  }
  uit.push(`- Vorige editie: ${f.vorigeEditie}${f.vorigeBeursdag ? ` (beursdag ${f.vorigeBeursdag})` : ""}.`);
  if (f.status === "niet_vergelijkbaar") {
    uit.push(
      `- Status: NIET VERGELIJKBAAR: ${f.reden}. Geef geen oordeel ten opzichte van de vorige editie.`,
      `- Conversies ${tot}: ${getal(f.conversies.nu ?? 0)}; kosten ${tot}: ${euro(f.kosten.nu ?? 0)}.`,
    );
    return uit;
  }
  const punt = !voorbij
    ? "hetzelfde aantal dagen voor de vorige editie"
    : f.vergelekenVanafDagen != null ? "hetzelfde stuk van de vorige editie" : "de hele aanloop van de vorige editie";
  if (f.status === "te_weinig_volume") {
    uit.push(`- Status: TE WEINIG VOLUME VOOR EEN OORDEEL: de vorige editie had op dit punt ${getal(f.conversies.vorige ?? 0)} conversies, minder dan ${MIN_CONVERSIES_VOOR_OORDEEL}; een verschil in procenten is dan ruis. Noem de cijfers zonder achter of voor.`);
    uit.push(`- Conversies ${tot}: ${getal(f.conversies.nu ?? 0)} vs ${getal(f.conversies.vorige ?? 0)} op ${punt}.`);
    return uit;
  }
  uit.push(`- Status: ${aanloopLabel(f.conversies.deltaPct, voorbij)}.`);
  if (f.vergelekenVanafDagen != null) {
    uit.push(`- Beide edities geteld vanaf ${f.vergelekenVanafDagen} dagen voor de beurs: daarvoor heeft de vorige editie geen data.`);
  }
  uit.push(`- Conversies ${tot}: ${getal(f.conversies.nu!)} vs ${getal(f.conversies.vorige!)} op ${punt}${f.conversies.deltaPct != null ? `: ${pct(f.conversies.deltaPct)}` : ""}.`);
  uit.push(`- Kosten ${tot}: ${euro(f.kosten.nu!)} vs ${euro(f.kosten.vorige!)}${f.kosten.deltaPct != null ? `: ${pct(f.kosten.deltaPct)}` : ""}.`);
  if (f.cpa.nu != null && f.cpa.vorige != null) {
    uit.push(`- CPA over dezelfde fase: ${euro(f.cpa.nu)} vs ${euro(f.cpa.vorige)}${f.cpa.deltaPct != null ? `: ${pct(f.cpa.deltaPct)}` : ""}.`);
  }
  const dc = f.conversies.deltaPct;
  const dk = f.kosten.deltaPct;
  if (dc != null && dk != null && dc <= ACTION_BEHIND_PCT && dk >= KOSTEN_VRIJWEL_GELIJK) {
    uit.push("- Duiding: minder conversies bij vrijwel gelijke of hogere kosten: geen budgetkwestie maar een effectiviteitsvraag.");
  }
  return uit;
}

/** Het promptblok; lege tekst zonder feiten, zodat de prompt dan ongewijzigd blijft. */
export function formatEditieFeiten(feiten: EditieFeit[], peildatum: string): string {
  if (feiten.length === 0) return "";
  return [
    "## BEURSEDITIES (voorberekend: gebruik deze status en cijfers, niet zelf herberekenen)",
    `Peildatum ${peildatum}, het einde van de geanalyseerde maand. Alleen Google Ads-campagnes met de afkorting van de beurs in de naam. Elke editie is vergeleken met de vorige editie op GELIJKE AFSTAND TOT DE BEURSDAG, niet per kalendermaand: voor een beurs is dat de eerlijke jaar-op-jaarvergelijking.`,
    "",
    ...feiten.flatMap((f) => [...regelsVoor(f), ""]),
    "INSTRUCTIE:",
    "- Benoem per editie hierboven de status zoals die er staat, met de naam of afkorting van de beurs erbij.",
    "- Bij EERSTE EDITIE zeg je dat er geen vorige editie is en geef je geen jaar-op-jaaroordeel.",
    "- Bij VORIGE EDITIE NIET INGESTELD, TE WEINIG VOLUME, NIET VERGELIJKBAAR of GEEN DATA noem je de reden en geef je geen oordeel ten opzichte van de vorige editie.",
    "- Zet de campagnes van een beurs niet af tegen dezelfde kalendermaand vorig jaar: de vergelijking hierboven vervangt die.",
  ].join("\n");
}

/**
 * Merktekens om de rapportsectie. Een HTML-commentaar omdat het in markdown geen tekst is: de
 * markdownviewer staat op skipHtml en de PDF haalt commentaar weg (cleanMarkdown). De scorer
 * herkent elk `berekend:<naam>`-paar, niet alleen dit; de test legt beide kanten tegen elkaar.
 */
export const BEURSEDITIES_BEGIN = "<!-- berekend:beursedities -->";
export const BEURSEDITIES_EINDE = "<!-- /berekend:beursedities -->";

/** Fase in klanttaal; dag 0 apart, want "0 dagen tot de beurs" leest als een rekenfout. */
function faseTekst(f: EditieFeit): string {
  if (f.dagenTotBeurs == null) return "Fase onbekend.";
  if (f.dagenTotBeurs === 0) return "De beurs begint op de peildatum.";
  if (f.dagenTotBeurs > 0) return `Aanloop: nog ${f.dagenTotBeurs} dagen tot de beurs.`;
  return `De beurs was ${-f.dagenTotBeurs} dagen geleden; dit is de evaluatie van de editie.`;
}

/**
 * Waar de vorige editie stond, in de tijd van de fase: "op dit punt" over een aanloop die al voorbij
 * is, leest als een stand die nog kan bijdraaien.
 */
function vorigPunt(voorbij: boolean, ingekort: boolean): string {
  if (!voorbij) return "op dit punt";
  return ingekort ? "in hetzelfde stuk van de aanloop" : "in de hele aanloop";
}

/**
 * Dezelfde drempels als aanloopLabel, maar zonder hoofdletters: die zijn een signaal aan het model.
 * Klein na "Status:", zoals de statussen zonder vergelijking, zodat twee beurzen onder elkaar niet
 * elk een eigen schrijfwijze hebben.
 */
function richtingTekst(deltaPct: number | null, voorbij: boolean, ingekort: boolean): string {
  if (deltaPct == null) return `geen oordeel: de vorige editie had ${vorigPunt(voorbij, ingekort)} ${voorbij ? "" : "nog "}geen conversies.`;
  if (deltaPct <= ACTION_BEHIND_PCT) return voorbij ? "bleef achter bij de vorige editie." : "loopt achter op de vorige editie.";
  if (deltaPct >= -ACTION_BEHIND_PCT) return voorbij ? "kwam boven de vorige editie uit." : "loopt voor op de vorige editie.";
  return `op niveau van de vorige editie (verschil binnen ${Math.round(-ACTION_BEHIND_PCT * 100)}%).`;
}

/**
 * Conversies in het rapport met een decimaal als ze niet heel zijn (fact_core telt fracties): met
 * afgeronde hele getallen klopte het percentage ernaast niet met de getoonde cijfers (30 tegen 45
 * naast -32,7%). Het promptblok houdt getal(); het percentage blijft op de onafgeronde waarden,
 * want daar rekenen de drempels mee.
 */
const aantal = (n: number): string => (Math.round(n * 10) / 10).toLocaleString("nl-NL", { maximumFractionDigits: 1 });

function rapportRegelsVoor(f: EditieFeit): string[] {
  const voorbij = f.dagenTotBeurs != null && f.dagenTotBeurs < 0;
  const tot = f.vergelekenVanafDagen != null
    ? `vanaf ${f.vergelekenVanafDagen} dagen voor de beurs${voorbij ? " tot de beurs" : " tot nu"}`
    : voorbij ? "in de hele aanloop" : "tot nu";
  const uit = [`### ${f.naam} (${f.afkorting}), editie ${f.editie}, beursdag ${f.beursdag}`, "", `- ${faseTekst(f)}`];
  const alleenNu = (): string =>
    `- Conversies ${tot}: ${aantal(f.conversies.nu ?? 0)}; kosten: ${euro(f.kosten.nu ?? 0)}${f.cpa.nu != null ? `; CPA: ${euro(f.cpa.nu)}` : ""}.`;

  if (f.status === "geen_data") {
    uit.push(`- Status: geen data (${f.reden}).`);
    return uit;
  }
  if (f.status === "eerste_editie") {
    uit.push("- Status: eerste editie, geen vergelijking. Er is geen vorige editie om tegen af te zetten.", alleenNu());
    return uit;
  }
  if (f.status === "vorige_niet_ingesteld") {
    uit.push(`- Status: geen vergelijking. ${hoofdletter(f.reden ?? "")}.`, alleenNu());
    return uit;
  }
  uit.push(`- Vorige editie: ${f.vorigeEditie}${f.vorigeBeursdag ? ` (beursdag ${f.vorigeBeursdag})` : ""}.`);
  if (f.status === "niet_vergelijkbaar") {
    uit.push(`- Status: niet vergelijkbaar met de vorige editie: ${f.reden}.`, alleenNu());
    return uit;
  }
  const punt = !voorbij
    ? "op hetzelfde aantal dagen voor de vorige editie"
    : f.vergelekenVanafDagen != null ? "over hetzelfde stuk van de vorige editie" : "over de hele aanloop van de vorige editie";
  const ingekort = f.vergelekenVanafDagen != null;
  if (f.status === "te_weinig_volume") {
    // Kosten en CPA wel, maar zonder procent: het oordeel ontbreekt om het volume, de cijfers niet.
    uit.push(
      `- Status: te weinig volume voor een oordeel. De vorige editie had ${vorigPunt(voorbij, ingekort)} ${aantal(f.conversies.vorige ?? 0)} conversies, minder dan ${MIN_CONVERSIES_VOOR_OORDEEL}; een verschil in procenten is dan ruis.`,
      `- Conversies ${tot}: ${aantal(f.conversies.nu ?? 0)}, tegen ${aantal(f.conversies.vorige ?? 0)} ${punt}.`,
    );
    if (f.kosten.nu != null && f.kosten.vorige != null) {
      uit.push(`- Kosten ${tot}: ${euro(f.kosten.nu)}, tegen ${euro(f.kosten.vorige)}.`);
    }
    if (f.cpa.nu != null && f.cpa.vorige != null) {
      uit.push(`- CPA over dezelfde fase: ${euro(f.cpa.nu)}, tegen ${euro(f.cpa.vorige)}.`);
    }
    return uit;
  }
  uit.push(`- Status: ${richtingTekst(f.conversies.deltaPct, voorbij, ingekort)}`);
  if (f.vergelekenVanafDagen != null) {
    uit.push(`- Beide edities geteld vanaf ${f.vergelekenVanafDagen} dagen voor de beurs: daarvoor heeft de vorige editie geen data.`);
  }
  const verschil = (d: number | null): string => (d != null ? ` (${pct(d)})` : "");
  uit.push(`- Conversies ${tot}: ${aantal(f.conversies.nu!)}, tegen ${aantal(f.conversies.vorige!)} ${punt}${verschil(f.conversies.deltaPct)}.`);
  uit.push(`- Kosten ${tot}: ${euro(f.kosten.nu!)}, tegen ${euro(f.kosten.vorige!)}${verschil(f.kosten.deltaPct)}.`);
  if (f.cpa.nu != null && f.cpa.vorige != null) {
    uit.push(`- CPA over dezelfde fase: ${euro(f.cpa.nu)}, tegen ${euro(f.cpa.vorige)}${verschil(f.cpa.deltaPct)}.`);
  }
  const dc = f.conversies.deltaPct;
  const dk = f.kosten.deltaPct;
  if (dc != null && dk != null && dc <= ACTION_BEHIND_PCT && dk >= KOSTEN_VRIJWEL_GELIJK) {
    uit.push("- Minder conversies bij vrijwel gelijke of hogere kosten: het verschil zit in hoe het geld werkt, niet in hoeveel er is uitgegeven.");
  }
  return uit;
}

const hoofdletter = (t: string): string => (t ? t[0].toUpperCase() + t.slice(1) : t);

/**
 * Dezelfde feiten als formatEditieFeiten, als sectie voor het rapport: klanttaal, geen instructies
 * aan het model, tussen de merktekens. Lege tekst zonder feiten, zodat het rapport van een klant
 * zonder beurs byte voor byte gelijk blijft.
 */
export function formatEditieFeitenRapport(feiten: EditieFeit[], peildatum: string): string {
  if (feiten.length === 0) return "";
  return [
    BEURSEDITIES_BEGIN,
    "## Beursedities",
    "",
    `Per beurs de editie waar deze maand bij hoort, vergeleken met de vorige editie op gelijke afstand tot de beursdag (niet per kalendermaand). Alleen Google Ads-campagnes met de afkorting van de beurs in de naam. Peildatum ${peildatum}.`,
    "",
    ...feiten.flatMap((f) => [...rapportRegelsVoor(f), ""]),
    "Berekend uit de campagnedata, niet door het model geschreven.",
    BEURSEDITIES_EINDE,
  ].join("\n");
}

/**
 * Hangt het blok aan een promptdeel. Een lege blok geeft het deel ongewijzigd terug, zodat een
 * klant zonder beurs precies de prompt houdt die hij had; één plek, zodat stap 1 en stap 13 dat
 * niet elk op hun eigen manier doen.
 */
export function metEditieFeiten(deel: string, blok: string): string {
  return blok ? `${deel}\n\n${blok}` : deel;
}

// rai_events zoals de Instellingen hem opslaan.
interface RaiEvent { name?: string; abbrev?: string; cadence?: Cadence | null; editions?: Edition[] | null }

/**
 * Leest de beurzen en de campagnemaanden en geeft het blok terug. Elke leesfout, ontbrekende
 * instelling of afgekapte lezing degradeert naar "" (zoals de andere contextblokken van de
 * maandroute): het blok is verrijking, geen voorwaarde om de analyse te draaien. Afgekapt telt als
 * fout en niet als "minder data": een aanloop met te weinig maanden geeft een valse achterstand.
 */
export async function editieFeitenContext(
  supabase: SupabaseClient,
  clientId: string,
  peildatum: string,
): Promise<{ feiten: EditieFeit[]; promptContext: string }> {
  const leeg = { feiten: [], promptContext: "" };
  try {
    const { data: instellingen } = await supabase.from("client_settings").select("rai_events").eq("client_id", clientId).maybeSingle();
    const events = ((instellingen?.rai_events as { events?: RaiEvent[] } | null)?.events ?? [])
      .filter((e) => (e.abbrev ?? "").trim() !== "");
    if (events.length === 0) return leeg;

    const { data: overrides } = await supabase.from("geo_clone_settings").select("geo_clone, event").eq("client_id", clientId);
    const beurzen: BeursInstelling[] = events.map((e) => {
      const afkorting = (e.abbrev ?? "").trim().toUpperCase();
      const override = (overrides ?? []).find((o) => String(o.geo_clone ?? "").toUpperCase() === afkorting)?.event as { cadence?: Cadence | null; editions?: Edition[] | null } | undefined;
      const effectief = resolveEvent({ cadence: e.cadence ?? null, editions: e.editions ?? [] }, override ?? null).effective;
      const catalogusCadans = FAIR_GEO_CLONES.find((v) => v.abbreviation === afkorting)?.cadence;
      return {
        naam: (e.name ?? "").trim() || afkorting,
        afkorting,
        cadans: (effectief.cadence ?? catalogusCadans ?? "annual") as Cadence,
        edities: effectief.editions ?? [],
      };
    });

    const van = ondergrens(beurzen);
    if (!van) return leeg;
    const { rijen, afgekapt } = await alleRijen<CampaignMonthlyRow>(
      (vanaf, tot) => supabase
        .from("ads_campaign_monthly")
        .select("campaign_name, month, impressions, clicks, cost, conversions, conversions_value")
        .eq("client_id", clientId)
        .gte("month", van)
        // Tot en met de geanalyseerde maand: de lopende deelmaand hoort niet bij een peildatum aan
        // het einde van de vorige maand.
        .lte("month", peildatum)
        .order("month", { ascending: true })
        .order("campaign_name", { ascending: true })
        .range(vanaf, tot),
      "beursedities: ads_campaign_monthly",
    );
    if (afgekapt) return leeg;

    const feiten = bouwEditieFeiten({ beurzen, rijen, peildatum });
    return { feiten, promptContext: formatEditieFeiten(feiten, peildatum) };
  } catch {
    return leeg;
  }
}

/**
 * De vroegste maand die het blok nodig heeft: het venster van de eerste ingestelde editie, plus
 * een cadans ervoor, zodat ook een eerdere aanloop zonder ingestelde datum gezien wordt (anders
 * heette zo'n beurs ten onrechte een eerste editie). Zonder enige editiedatum: null.
 */
export function ondergrens(beurzen: BeursInstelling[]): string | null {
  const starts = beurzen.flatMap((b) => {
    const eerste = buildEditions(b.afkorting, b.cadans, b.edities)[0];
    return eerste ? [addDays(eerste.campaignStartDate, -(b.cadans === "biennial" ? 730 : 365))] : [];
  });
  if (starts.length === 0) return null;
  return `${starts.sort()[0].slice(0, 7)}-01`;
}
