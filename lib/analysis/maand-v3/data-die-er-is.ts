// DATA DIE ER IS, OOK GEBRUIKEN (jury maandrun 19 december 2026, overkoepelend plan punt 8).
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// Op drie echte accounts stond in de maandanalyse "niet beschikbaar" voor data die in de database stond:
//   - stap 9 schreef "Niveau 1 (Audience): data niet beschikbaar" (de route schreef die zin letterlijk voor) bij tientallen
//     doelgroeplijsten in ads_user_lists, en een actie werd "zodra audience data beschikbaar is";
//   - stap 8 kreeg 0 tokens bij een account dat alleen Performance Max draait, met tientallen rijen assetgroepen en honderden assets;
//   - stap 7 noemde "Wasteful Spend 0" omdat de verspillingstabel alleen Search kent, terwijl de PMax-zoektermen er
//     stonden;
//   - de stille verkoopimports (een import van gesprekken met de categorie aankoop, een CRM-import van gekwalificeerde
//     leads) stonden aan zonder één conversie in 24 maanden, en het rapport noemde ze niet.
//
// ── WAT HIER STAAT (zuiver, geen IO) ─────────────────────────────────────────
//
//   1. Doelgroeplijsten: een promptblok voor stap 9 (het aanbod met leden) en de RLSA-detector (R13-RLSA).
//   2. Assetgroepen en assets: een promptblok voor stap 8 (cijfers per assetgroep, assetdekking per groep).
//   3. PMax-zoektermen: een promptblok voor A3 (stap 7), met de dekking en de lange staart.
//   4. Stille verkoopacties: welke acties stil zijn, en de zin en de vraag voor de meetdiagnose.
//   5. AC-22: "niet beschikbaar" terwijl een andere bron rijen heeft.
//
// ── WAT DE DATA NIET ZEGT (en dus nergens beweerd wordt) ─────────────────────
//
//   - Doelgroepcijfers komen uit ad_group_audience_view (lib/api/google-ads.ts, getAudiencePerformanceByMonth), met
//     vertoningen. Een lijst op CAMPAGNEniveau en de doelgroepsignalen van Performance Max worden niet gesynct. Geen
//     doelgroepcijfers op een Search-campagne bewijst dus NIET dat er geen RLSA draait: de detector vraagt het en stelt
//     "als dat nog niet zo is" voor.
//   - De prestatielabels van PMax-assets (BEST/GOOD/LOW) geeft Google in de praktijk niet meer (op de drie accounts was elk
//     label UNSPECIFIED). Kosten per asset zijn niet op te tellen: elke vertoning telt bij meerdere assets.
//   - Een PMax-zoekterm zonder conversie is nog geen verspilling: op het webshopaccount van de jury lagen de kosten zonder
//     conversie verspreid over honderden termen van hoogstens een paar euro, en geen enkele term had 10 klikken zonder
//     conversie. Een generieke productterm (wat de winkel verkoopt) uitsluiten is een fout van hetzelfde gewicht als de
//     uitsluiting van de eigen couponzoekwoorden in een vorige ronde.
//
// ── SCHAAL (AGENTS.md: 2000 accounts, 500 gebruikers) ───────────────────────
//
// Alles hier is lineair in de rijen van één account en begrensd: de route leest ads_user_lists met limit 5000, de
// assetgroepen over vier maanden (één rij per groep per maand), de PMax-assets en -zoektermen via de bestaande lezer van
// de syncstand (MAX_RIJEN_STAND), en voor de stille acties één extra SELECT op hoogstens STIL_MAX_KANDIDATEN actie-ids.
// Per maandrun dus hoogstens twee extra queries; bij 2000 accounts per nacht 4000 indexgebonden SELECTs, ver onder de
// Supabase-grens. Geen werk per account in een lus buiten de eigen run.

import { opsomming } from "@/lib/util/tekst";
import { analyseerAssetdekking, type AssetRegel } from "@/lib/pmax/assetdekking";
import { maandPlus } from "@/lib/eval/cijfercontrole";
import { geldigMomentOfNull } from "@/lib/sync/lege-datum";
import { BASIS_LIJST_ZOEKEN } from "./diagnose-feiten";
import { REMARKETING_VRAAG_RLSA } from "./detectoren-blok-c";
import { bruikbaarOpZoeken, doelgroeplijstenUit, isBruikbaar, legeKlantenlijst } from "./doelgroeplijsten";
import type { Diagnose, KandidaatActie } from "./diagnose-types";
import { DREMPELS } from "./drempels";
import { maandTekst, type BladFeit, type FeitenBlad } from "./feitenblad";

type Rij = Record<string, unknown>;
type Concept = Omit<Diagnose, "id">;

const s = (x: unknown): string => String(x ?? "").trim();
const n = (x: unknown): number => { const g = Number(x); return Number.isFinite(g) ? g : 0; };
const opt = (x: unknown): number | null => (x === null || x === undefined || x === "" || !Number.isFinite(Number(x)) ? null : Number(x));
const q = (naam: string) => `"${naam}"`;
const maandVan = (x: unknown): string => s(x).slice(0, 7);
const getal = (x: number): string => Math.round(x).toLocaleString("nl-NL");
const bedrag = (x: number): string => x.toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const roasTekst = (w: number, k: number): string => (k > 0 ? (w / k).toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "-");

// ═════════════════════════════════════════════════════════════════════════════
// 1. Doelgroeplijsten (ads_user_lists)
// ═════════════════════════════════════════════════════════════════════════════

/** Zoveel lijsten staan hoogstens in de tabel van het promptblok (de rest als telling). */
export const LIJSTEN_IN_PROMPT_MAX = 15;

/**
 * Het promptblok voor stap 9: het aanbod aan doelgroeplijsten. Null zonder gemeten lijsten of zonder één lijst na de
 * filter (dan blijft de oude tekst van de route staan). `doelgroepRijen`: het aantal rijen in ads_audience_performance_monthly
 * van het venster van stap 9; bij nul zegt het blok dat er geen cijfers PER DOELGROEP zijn en dat "niet beschikbaar" niet
 * klopt. Puur.
 */
export function doelgroeplijstenSectie(rijen: readonly Rij[] | null | undefined, opts: { doelgroepRijen: number; venster: string }): string | null {
  const lijsten = doelgroeplijstenUit(rijen);
  if (!lijsten || lijsten.length === 0) return null;
  const bruikbaar = lijsten.filter(isBruikbaar);
  const zoeken = lijsten.filter(bruikbaarOpZoeken);
  const leeg = lijsten.filter(legeKlantenlijst);
  const klant = lijsten.filter((l) => l.type === "CRM_BASED" && !legeKlantenlijst(l));
  const tabel = bruikbaar.slice(0, LIJSTEN_IN_PROMPT_MAX).map((l) =>
    `| ${l.naam} | ${l.soort} | ${l.zoeken === null ? "?" : getal(l.zoeken)} | ${l.display === null ? "?" : getal(l.display)} | ${l.looptijd === null ? "?" : l.looptijd} |`);
  const regels = [
    "## Doelgroeplijsten in het account (ads_user_lists, stand van de laatste sync)",
    `${lijsten.length} lijsten (zonder "Similar to" en gesloten lijsten); ${bruikbaar.length} met genoeg leden om te leveren (minstens ${DREMPELS.lijstMinGrootte} op Zoeken of Display), waarvan ${zoeken.length} op Zoeken. De aantallen leden rondt Google af.`,
    ...(tabel.length > 0 ? ["", "| Lijst | Soort | Leden Zoeken | Leden Display | Lidmaatschap (dagen) |", "|---|---|---|---|---|", ...tabel] : []),
    ...(bruikbaar.length > LIJSTEN_IN_PROMPT_MAX ? [`(en nog ${bruikbaar.length - LIJSTEN_IN_PROMPT_MAX} bruikbare lijsten)`] : []),
    ...(klant.length > 0 ? ["", `Klantenlijsten (Customer Match) met leden: ${klant.slice(0, 5).map((l) => `${q(l.naam)} (Zoeken ${l.zoeken === null ? "?" : getal(l.zoeken)})`).join(", ")}.`] : []),
    ...(leeg.length > 0 ? [`Klantenlijsten met 0 leden (gemeten): ${leeg.slice(0, 5).map((l) => q(l.naam)).join(", ")}; een verlopen of nooit gevulde upload.`] : []),
    "",
    "Niet in de data: aan welke campagne een lijst op CAMPAGNEniveau hangt, uitsluitingen van doelgroepen en de doelgroepsignalen van Performance Max. Cijfers per doelgroep bestaan alleen voor lijsten met vertoningen op advertentiegroepniveau.",
  ];
  if (opts.doelgroepRijen === 0) {
    regels.push(
      `In ${opts.venster} zijn er geen cijfers per doelgroep (geen lijst met vertoningen op advertentiegroepniveau). Schrijf daarom NIET dat doelgroepdata "ontbreekt" of "niet beschikbaar" is: het aanbod hierboven staat er. Zeg dat er geen cijfers per doelgroep zijn, beoordeel het aanbod, en stel bij doelgroepen hoogstens voor om bruikbare lijsten als observatie toe te voegen "als dat op campagneniveau nog niet zo is"; nooit "zodra doelgroepdata beschikbaar is".`,
    );
  }
  return regels.join("\n");
}

// ── De RLSA-detector (R13-RLSA) ──────────────────────────────────────────────

export const RLSA_OBJECT = "Doelgroeplijsten op de Search-campagnes (RLSA)";
/** Dezelfde vraag als de remarketingdetector (detectoren-blok-c.ts): dubbel valt weg in kiesVragen. */
export const RLSA_VRAAG = REMARKETING_VRAAG_RLSA;

/**
 * Search-campagnes met kosten in de focusmaand zonder doelgroepcijfers (geen doelgroepfeit op het blad in de focusmaand),
 * terwijl het account lijsten heeft die op Zoeken kunnen leveren. Oranje met een vraag en een kandidaat "als dat nog niet
 * zo is: als observatie toevoegen" (kost niets en stuurt het bieden niet). NOOIT "er draait geen RLSA": lijsten op
 * campagneniveau worden niet gesynct (zie de kop). Null: geen lijsten gemeten, geen bruikbare lijst op Zoeken, geen
 * Search met kosten, elke Search-campagne heeft al doelgroepcijfers, of de doelgroepbron is afgekapt. Puur.
 */
export function diagnoseRlsa(blad: FeitenBlad, opts: { lijsten: readonly Rij[] | null | undefined }): Concept | null {
  // Review ronde 12: op een afgekapte doelgroepbron is "zonder één doelgroeprij" niet vast te stellen.
  if (blad.afgekapt?.doelgroep) return null;
  const lijsten = doelgroeplijstenUit(opts.lijsten);
  if (!lijsten) return null;
  // Op leden op ZOEKEN, niet op de grootste van Zoeken en Display (naspel 19 december: een lijst met ~800 op Zoeken en
  // tienduizenden op Display stond anders vooraan in een RLSA-voorstel).
  const opZoeken = lijsten.filter(bruikbaarOpZoeken).sort((a, b) => (b.zoeken ?? 0) - (a.zoeken ?? 0) || a.naam.localeCompare(b.naam));
  if (opZoeken.length === 0) return null;
  const focus = blad.focusMaand;
  const kostenFeit = (naam: string): BladFeit | null => blad.feiten.find((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === "kosten"
    && f.relatie === "waarde" && !f.basis && f.periode === focus) ?? null;
  const search = [...(blad.campagneTypes ?? new Map<string, string>()).entries()]
    .filter(([, type]) => type.toUpperCase() === "SEARCH").map(([naam]) => naam)
    .map((naam) => ({ naam, kosten: kostenFeit(naam) }))
    .filter((c): c is { naam: string; kosten: BladFeit } => !!c.kosten && c.kosten.waarde > 0);
  if (search.length === 0) return null;
  const metDoelgroep = new Set(blad.feiten.filter((f) => f.niveau === "doelgroep" && f.periode === focus && f.campagne).map((f) => f.campagne as string));
  const zonder = search.filter((c) => !metDoelgroep.has(c.naam)).sort((a, b) => b.kosten.waarde - a.kosten.waarde);
  if (zonder.length === 0) return null;
  const feit = blad.feiten.find((f) => f.niveau === "account" && f.basis === BASIS_LIJST_ZOEKEN) ?? null;
  const v = (f: BladFeit | null) => (f ? `{${f.id}}` : "");
  const namen = opZoeken.slice(0, 3).map((l) => q(l.naam));
  const campagnes = zonder.slice(0, 3).map((c) => q(c.naam));
  const bewijs = [...(feit ? [feit.id] : []), ...zonder.slice(0, 4).map((c) => c.kosten.id)];
  const kandidaat: KandidaatActie = {
    object: RLSA_OBJECT,
    ingreep: `Als dat op campagneniveau nog niet zo is: de lijsten met leden op Zoeken (${opsomming(namen)}) als observatie toevoegen aan de Search-campagnes (${opsomming(campagnes)}${zonder.length > 3 ? " en meer" : ""})`,
    waarom: "Met de lijsten als observatie ziet u per lijst wat terugkerende bezoekers in Search doen; pas daarna is een bod per lijst te onderbouwen",
    verwachtEffect: "Cijfers per lijst in de Search-campagnes; geen bedrag te noemen",
    risico: "Laag: observatie verandert het bieden en het bereik niet",
    wanneer: "nu (kost niets en stuurt niet op conversies)",
    laag: "doelgroepen",
    waaromNuZo: "Onbekend: lijsten op campagneniveau worden niet gesynct; zie de vraag",
    conflicten: [],
    bijSucces: "Een maand later per lijst de kosten en conversies in Search, als basis voor een bod",
    bijMislukking: "De observatie weghalen; geen schade",
    bewijs,
    wie: "Bureau",
  };
  return {
    regel: "R13-RLSA", detector: "doelgroepen", uitkomst: "oranje",
    label: "Search-campagnes zonder zichtbare doelgroeplijsten (RLSA), terwijl er lijsten met leden op Zoeken zijn",
    // Het feit vooraan ("10 (doelgroeplijsten met genoeg leden op Zoeken, stand), waaronder ..."): achter een eigen woord
    // gerenderd las het als "Lijsten ... op Zoeken 14 (doelgroeplijsten ... op Zoeken ...)" (naspel 19 december).
    toelichting: `${feit ? `${v(feit)}, waaronder` : "Lijsten met genoeg leden op Zoeken:"} ${opsomming(opZoeken.slice(0, 5).map((l) => `${q(l.naam)} (~${getal(l.zoeken ?? 0)})`))}. `
      + `In ${maandTekst(focus)} hadden ${opsomming(zonder.slice(0, 4).map((c) => `${q(c.naam)} ${v(c.kosten)}`))}${zonder.length > 4 ? " en meer" : ""} kosten zonder één doelgroeprij op advertentiegroepniveau. `
      + "Lijsten op campagneniveau synct Ctrl PPC niet: of ze er als observatie op staan, is een vraag, geen vaststelling.",
    bewijs, zekerheid: "middel", campagnes: zonder.map((c) => c.naam),
    gevolgen: { verboden: [], verplicht: [], vragen: [RLSA_VRAAG], kandidaatActies: [kandidaat] },
  };
}


// ═════════════════════════════════════════════════════════════════════════════
// 2. Assetgroepen en assets (stap 8)
// ═════════════════════════════════════════════════════════════════════════════

/** Zoveel assetgroepen staan hoogstens in de tabel (de duurste in de focusmaand). */
export const ASSETGROEPEN_IN_PROMPT_MAX = 20;

/**
 * Het promptblok voor stap 8 bij Performance Max: per assetgroep de kosten, conversies, waarde en ROAS in de focusmaand en
 * de maand ervoor (ads_asset_group_performance_monthly), en per groep de assetdekking tegen de eisen van Google
 * (lib/pmax/assetdekking.ts; het logo staat bij merkrichtlijnen op campagneniveau en telt niet als tekort), alleen voor
 * groepen met kosten in die twee maanden. Null zonder zo'n groep (een PMax die niet draait, krijgt geen assetadvies). Kosten per asset staan er NIET in: die zijn niet op te tellen (zie de kop). Puur.
 */
export function assetgroepenSectie(groepen: readonly Rij[] | null | undefined, assets: readonly Rij[] | null | undefined, opts: { focusMaand: string }): string | null {
  const focus = opts.focusMaand;
  const vorige = maandPlus(focus, -1);
  const per = new Map<string, { campagne: string; groep: string; status: string; nu: [number, number, number]; toen: [number, number, number] }>();
  for (const r of groepen ?? []) {
    const m = maandVan(r.month);
    if (m !== focus && m !== vorige) continue;
    const sleutel = s(r.asset_group_id) || `${s(r.campaign_name)}|${s(r.asset_group_name)}`;
    const t = per.get(sleutel) ?? { campagne: s(r.campaign_name), groep: s(r.asset_group_name), status: s(r.asset_group_status), nu: [0, 0, 0], toen: [0, 0, 0] };
    const doel = m === focus ? t.nu : t.toen;
    doel[0] += n(r.cost); doel[1] += n(r.conversions); doel[2] += n(r.conversions_value);
    if (m === focus && s(r.asset_group_status)) t.status = s(r.asset_group_status);
    per.set(sleutel, t);
  }
  const rijen = [...per.values()].filter((g) => g.nu[0] > 0 || g.toen[0] > 0).sort((a, b) => b.nu[0] - a.nu[0] || b.toen[0] - a.toen[0]);
  // Alleen de assets van groepen met kosten in de focusmaand of de maand ervoor (naspel op het eerste account: een PMax-
  // campagne die sinds februari niets uitgaf, kreeg anders "onder het minimum van Google: long headline" in stap 8, een
  // advies voor een campagne die niet draait).
  const actief = new Set([...per.entries()].filter(([, g]) => g.nu[0] > 0 || g.toen[0] > 0).map(([sleutel]) => sleutel));
  const assetRijen = (assets ?? []).filter((r) => !/^(REMOVED|PAUSED)$/i.test(s(r.asset_group_status))
    && actief.has(s(r.asset_group_id) || `${s(r.campaign_name)}|${s(r.asset_group_name)}`));
  if (rijen.length === 0) return null;
  const regels: string[] = [`## Performance Max: assetgroepen (${maandTekst(focus)}, met ${maandTekst(vorige)} ernaast)`];
  {
    regels.push(
      "| Campagne | Assetgroep | Status | Kosten | Conversies | Waarde | ROAS | Kosten vorige maand | ROAS vorige maand |",
      "|---|---|---|---|---|---|---|---|---|",
      ...rijen.slice(0, ASSETGROEPEN_IN_PROMPT_MAX).map((g) => `| ${g.campagne} | ${g.groep} | ${g.status || "?"} | ${bedrag(g.nu[0])} | ${g.nu[1].toLocaleString("nl-NL", { maximumFractionDigits: 1 })} | ${bedrag(g.nu[2])} | ${roasTekst(g.nu[2], g.nu[0])} | ${bedrag(g.toen[0])} | ${roasTekst(g.toen[2], g.toen[0])} |`),
      ...(rijen.length > ASSETGROEPEN_IN_PROMPT_MAX ? [`(en nog ${rijen.length - ASSETGROEPEN_IN_PROMPT_MAX} assetgroepen met minder kosten)`] : []),
      "De ROAS per assetgroep rekent op de kolom Conversies; vergelijk groepen binnen dezelfde campagne.",
    );
  }
  if (assetRijen.length > 0) {
    const dekking = analyseerAssetdekking(assetRijen as unknown as AssetRegel[], undefined, { nietGelezenAlsAfwezig: ["LOGO"] });
    const labels = assetRijen.map((r) => s(r.performance_label).toUpperCase());
    const beoordeeld = labels.filter((l) => /^(BEST|GOOD|LOW)$/.test(l)).length;
    regels.push("", `Assets (stand van de laatste sync): ${getal(assetRijen.length)} rijen in ${dekking.groepen.length} actieve assetgroepen.`);
    for (const g of dekking.groepen.slice(0, ASSETGROEPEN_IN_PROMPT_MAX)) {
      const telling = g.perType.filter((t) => t.aantal > 0).map((t) => `${t.type.toLowerCase().replace(/_/g, " ")} ${t.aantal}`).join(", ");
      const gat = [
        g.tekorten.length > 0 ? `onder het minimum van Google: ${g.tekorten.map((t) => t.toLowerCase().replace(/_/g, " ")).join(", ")}` : "",
        g.zonderVideo ? "geen eigen video (Google maakt er dan zelf een)" : "",
      ].filter(Boolean).join("; ");
      regels.push(`- ${g.groep}: ${telling || "geen assets"}${gat ? `. ${gat}` : ""}.`);
    }
    // Naspel 19 december: op een account met alleen feed-campagnes hadden de groepen met de kosten geen enkele asset, en
    // beschreef de dekking alleen kleine groepen ernaast. Noem de groepen met kosten in de focusmaand zonder asset.
    const metAssets = new Set(assetRijen.map((r) => s(r.asset_group_id) || `${s(r.campaign_name)}|${s(r.asset_group_name)}`));
    const zonderAssets = [...per.entries()].filter(([sleutel, g]) => g.nu[0] > 0 && !metAssets.has(sleutel)).sort((a, b) => b[1].nu[0] - a[1].nu[0]).map(([, g]) => `${g.groep} (${g.campagne})`);
    if (zonderAssets.length > 0) {
      regels.push(`Assetgroepen met kosten in ${maandTekst(focus)} zonder één asset in de sync: ${zonderAssets.slice(0, 6).join("; ")}${zonderAssets.length > 6 ? " en meer" : ""}. Dat is een groep met alleen de feed, of assets die de sync niet zag; geen oordeel over hun assets.`);
    }
    regels.push(beoordeeld === 0
      ? "Google geeft voor deze assets geen prestatielabel (BEST, GOOD of LOW): geen oordeel per asset, en kosten per asset zijn niet op te tellen (een vertoning telt bij meerdere assets)."
      : `Prestatielabels: ${beoordeeld} van ${labels.length} assets beoordeeld; LOW: ${labels.filter((l) => l === "LOW").length}. Kosten per asset zijn niet op te tellen (een vertoning telt bij meerdere assets).`);
  }
  regels.push("Schrijf bij deze data niet dat creatieve data ontbreekt of niet beschikbaar is.");
  return regels.join("\n");
}

// ═════════════════════════════════════════════════════════════════════════════
// 3. PMax-zoektermen voor A3 (stap 7)
// ═════════════════════════════════════════════════════════════════════════════

/** Een PMax-term zonder conversie telt pas als na te lopen met minstens zoveel klikken. Herkomst: eigen afleiding: bij een
 *  conversieratio van een paar procent zijn tien klikken zonder conversie nog toeval, daaronder zeker. */
export const PMAX_TERM_MIN_KLIKKEN = 10;
/** Zoveel termen zonder conversie staan hoogstens in het blok. */
export const PMAX_TERMEN_IN_PROMPT_MAX = 15;

export interface PmaxTermStand {
  maand: string;
  termen: number;
  kosten: number;
  /** Kosten op termen zonder één conversie (de kolom Conversies). */
  zonderConversie: number;
  termenZonderConversie: number;
  /** De duurste term zonder conversie. */
  hoogsteZonder: number;
  /** Termen zonder conversie met minstens PMAX_TERM_MIN_KLIKKEN klikken, duurste eerst. */
  naTeLopen: Array<{ term: string; campagne: string; kosten: number; klikken: number }>;
  /** De termkosten als deel van de kosten van de PMax-campagnes in dezelfde maand (0..1); null: onbekend. */
  dekking: number | null;
}

/**
 * De stand van de PMax-zoektermen in de focusmaand (ads_pmax_search_terms_monthly). `campagneKosten`: de kosten van de
 * PMax-campagnes in die maand (voor de dekking). Null zonder rijen in de focusmaand. Puur.
 */
export function pmaxTermStand(rijen: readonly Rij[] | null | undefined, focusMaand: string, campagneKosten?: number | null): PmaxTermStand | null {
  const focus = (rijen ?? []).filter((r) => maandVan(r.month) === focusMaand);
  if (focus.length === 0) return null;
  let kosten = 0, zonder = 0, termenZonder = 0, hoogste = 0;
  const naTeLopen: PmaxTermStand["naTeLopen"] = [];
  for (const r of focus) {
    const k = n(r.cost);
    kosten += k;
    if (n(r.conversions) > 0) continue;
    zonder += k;
    if (k > 0) termenZonder += 1;
    if (k > hoogste) hoogste = k;
    if (n(r.clicks) >= PMAX_TERM_MIN_KLIKKEN) naTeLopen.push({ term: s(r.search_term), campagne: s(r.campaign_name), kosten: k, klikken: n(r.clicks) });
  }
  naTeLopen.sort((a, b) => b.kosten - a.kosten || a.term.localeCompare(b.term));
  return {
    maand: focusMaand, termen: focus.length, kosten, zonderConversie: zonder, termenZonderConversie: termenZonder, hoogsteZonder: hoogste, naTeLopen,
    dekking: campagneKosten && campagneKosten > 0 ? Math.min(1, kosten / campagneKosten) : null,
  };
}

/**
 * Het promptblok voor A3 uit de PMax-zoektermen: wat de termen dekken, hoeveel zonder conversie, en alleen de termen met
 * genoeg klikken als na te lopen. `searchVerspilling`: zijn er verspillende Search-termen (de oude tabel)? Zonder
 * Search-termen zegt het blok dat "geen verspilling" of "Wasteful Spend 0" dan niets zegt. Null zonder PMax-termen in de
 * focusmaand. Puur.
 */
export function pmaxZoektermenSectie(stand: PmaxTermStand | null, opts: { searchVerspilling: boolean; valuta?: string }): string | null {
  if (!stand) return null;
  const munt = opts.valuta ? `${opts.valuta} ` : "";
  const aandeel = stand.kosten > 0 ? Math.round((stand.zonderConversie / stand.kosten) * 1000) / 10 : 0;
  const regels = [
    `## NIVEAU A3 DATA — Zoektermen van Performance Max (${maandTekst(stand.maand)}, campaign_search_term_view)`,
    `${getal(stand.termen)} termen met samen ${munt}${bedrag(stand.kosten)} kosten${stand.dekking !== null ? ` (${(Math.round(stand.dekking * 1000) / 10).toLocaleString("nl-NL")}% van de kosten van de PMax-campagnes; de rest geeft Google niet per term)` : ""}. Op termen zonder één conversie: ${munt}${bedrag(stand.zonderConversie)} (${aandeel.toLocaleString("nl-NL")}%), verdeeld over ${getal(stand.termenZonderConversie)} termen; de duurste daarvan kostte ${munt}${bedrag(stand.hoogsteZonder)}.`,
  ];
  if (stand.naTeLopen.length > 0) {
    regels.push(
      "",
      `Termen zonder conversie met minstens ${PMAX_TERM_MIN_KLIKKEN} klikken (na te lopen, duurste eerst):`,
      "| Zoekterm | Campagne | Kosten | Klikken |",
      "|---|---|---|---|",
      ...stand.naTeLopen.slice(0, PMAX_TERMEN_IN_PROMPT_MAX).map((t) => `| ${t.term} | ${t.campagne} | ${bedrag(t.kosten)} | ${getal(t.klikken)} |`),
    );
  } else {
    regels.push(`Geen enkele term zonder conversie had ${PMAX_TERM_MIN_KLIKKEN} of meer klikken: de kosten zonder conversie zijn een lange staart van kleine termen, geen aanwijsbare verspilling.`);
  }
  regels.push(
    "",
    "Lees dit zo: een term zonder conversie is nog geen verspilling. Een generieke term voor wat de winkel verkoopt, het eigen merk of een productnaam sluit je niet uit: dat is een vraag naar bod, feed of landingspagina. Uitsluiten alleen bij een term die buiten het aanbod valt, en in PMax via een uitsluitingslijst op accountniveau.",
    ...(opts.searchVerspilling ? [] : ["Er zijn geen Search-zoektermen in de verspillingstabel: schrijf dus NIET \"Wasteful Spend 0\" of \"geen verspilling\" voor het account; de PMax-termen hierboven zijn de zoektermdata van deze maand."]),
  );
  return regels.join("\n");
}

// ═════════════════════════════════════════════════════════════════════════════
// 4. Stille verkoopacties (de meetdiagnose)
// ═════════════════════════════════════════════════════════════════════════════

/** De categorieën die een verkoop of een gekwalificeerde lead zijn (jury 19 december 2026: PURCHASE, CONVERTED_LEAD, QUALIFIED_LEAD). */
export const STIL_CATEGORIEEN: ReadonlySet<string> = new Set(["PURCHASE", "CONVERTED_LEAD", "QUALIFIED_LEAD", "STORE_SALE"]);
/** Een IMPORT met een leadcategorie telt ook (de import van gekwalificeerde gesprekken uit een belplatform heet SUBMIT_LEAD_FORM). */
export const STIL_IMPORT_LEADCATEGORIEEN: ReadonlySet<string> = new Set(["SUBMIT_LEAD_FORM", "IMPORTED_LEAD", "PHONE_CALL_LEAD"]);
/** Zoals CONVERSIEACTIE_NIEUW_MARGE_DAGEN (detectoren-blok-c-data.ts): de eerste sync kan over twee runs lopen. */
export const STIL_NIEUW_MARGE_DAGEN = 2;
/** Hoogstens zoveel kandidaten gaan in de ene extra SELECT (schaal: de query blijft begrensd). */
export const STIL_MAX_KANDIDATEN = 50;

export type StilSoort = "import" | "universal_analytics" | "tag" | "anders";

export interface StilleActie {
  id: string;
  naam: string;
  soort: StilSoort;
  categorie: string;
  /** Het laatste signaal van de tag (last_request_at, "YYYY-MM-DD"); null: onbekend of nooit. */
  laatsteSignaal: string | null;
}

const isImport = (type: string): boolean => /^UPLOAD|SALESFORCE|STORE_SALES|^FLOODLIGHT/.test(type);
const stilSoort = (type: string): StilSoort => (/^UNIVERSAL_ANALYTICS/.test(type) ? "universal_analytics" : isImport(type) ? "import" : /^WEBPAGE/.test(type) ? "tag" : "anders");

/**
 * Een actie die stil kan zijn: aan (ENABLED), niet meetellend in de kolom Conversies (secundair, of de kolom uit), met een
 * verkoop- of leadcategorie, en zonder één rij in `maandRijen` (de geladen maanden van ads_conversion_action_monthly; de
 * tabel bevat alleen rijen met conversies). Een primaire actie zonder conversies valt hier niet onder: die is al een
 * opruimpunt (opruimActies). Een actie die de sync pas na de eerste sync zag (first_seen_at later dan de eerste sync plus
 * STIL_NIEUW_MARGE_DAGEN), is nieuw en nog niet stil: een import die net is aangemaakt, krijgt geen "0 conversies sinds".
 * Hoogstens STIL_MAX_KANDIDATEN. Puur.
 */
export function stilleKandidaten(acties: readonly Rij[] | null | undefined, maandRijen: readonly Rij[] | null | undefined): Rij[] {
  if (!acties || !maandRijen) return [];
  const gezienOp = acties.map((a) => Date.parse(s(a.first_seen_at))).filter((x) => Number.isFinite(x));
  const basis = gezienOp.length > 0 ? Math.min(...gezienOp) : null;
  const nieuw = (a: Rij) => { const x = Date.parse(s(a.first_seen_at)); return basis !== null && Number.isFinite(x) && x > basis + STIL_NIEUW_MARGE_DAGEN * 86_400_000; };
  const gezien = new Set<string>();
  for (const r of maandRijen) {
    if (n(r.conversions) <= 0 && n(r.all_conversions) <= 0) continue;
    const id = s(r.conversion_action_id);
    if (id) gezien.add(id);
    const naam = s(r.conversion_action_name).toLowerCase();
    if (naam) gezien.add(`naam:${naam}`);
  }
  return acties.filter((a) => {
    if (s(a.status).toUpperCase() !== "ENABLED") return false;
    const meetellend = (a.primary_for_goal === true || s(a.primary_for_goal).toLowerCase() === "true") && a.include_in_conversions_metric !== false && s(a.include_in_conversions_metric).toLowerCase() !== "false";
    if (meetellend) return false;
    const cat = s(a.category).toUpperCase();
    const type = s(a.type).toUpperCase();
    if (!STIL_CATEGORIEEN.has(cat) && !(isImport(type) && STIL_IMPORT_LEADCATEGORIEEN.has(cat))) return false;
    if (nieuw(a)) return false;
    return !gezien.has(s(a.conversion_action_id)) && !gezien.has(`naam:${s(a.name).toLowerCase()}`);
  }).slice(0, STIL_MAX_KANDIDATEN);
}

/**
 * De stille acties: de kandidaten zonder één rij in het hele venster (`metRijen`: de actie-ids met een rij in de 24
 * maanden, uit de extra SELECT; null: niet gelezen, dan geen enkele stille actie, nooit een gok). Puur.
 */
export function stilleVerkoopacties(kandidaten: readonly Rij[], metRijen: ReadonlySet<string> | null): StilleActie[] {
  if (!metRijen) return [];
  return kandidaten.filter((a) => !metRijen.has(s(a.conversion_action_id))).map((a) => ({
    id: s(a.conversion_action_id), naam: s(a.name), soort: stilSoort(s(a.type).toUpperCase()), categorie: s(a.category).toUpperCase(),
    laatsteSignaal: geldigMomentOfNull(a.last_request_at)?.slice(0, 10) ?? null,
  }));
}

const CATEGORIE_TEKST: Record<string, string> = {
  PURCHASE: "verkoop", CONVERTED_LEAD: "geconverteerde lead", QUALIFIED_LEAD: "gekwalificeerde lead", STORE_SALE: "winkelverkoop",
  SUBMIT_LEAD_FORM: "lead", IMPORTED_LEAD: "lead", PHONE_CALL_LEAD: "telefoonlead",
};

/**
 * De zin voor de meetdiagnose, met "0 conversies sinds <maand>" (het begin van de maandreeks van het account). Een
 * Universal Analytics-import bestaat niet meer: opruimen, nooit "herstellen". Een tag waarvan het laatste signaal van
 * vóór het venster is: de tag stuurt niets meer. Leeg zonder stille acties. Puur.
 */
export function stilleActiesZin(stil: readonly StilleActie[], sinds: string): string {
  if (stil.length === 0) return "";
  const sindsTekst = maandTekst(sinds);
  const levend = stil.filter((a) => a.soort !== "universal_analytics");
  const ua = stil.filter((a) => a.soort === "universal_analytics");
  const beschrijf = (a: StilleActie) => {
    const wat = CATEGORIE_TEKST[a.categorie] ?? a.categorie.toLowerCase();
    const soort = a.soort === "import" ? "import" : a.soort === "tag" ? "Google-tag" : "actie";
    const signaal = a.soort === "tag" && a.laatsteSignaal ? `, laatste signaal van de tag in ${maandTekst(a.laatsteSignaal.slice(0, 7))}` : "";
    return `${q(a.naam)} (${soort}, ${wat}${signaal})`;
  };
  const een = levend.length === 1;
  return [
    levend.length > 0 ? `${opsomming(levend.slice(0, 6).map(beschrijf))}${levend.length > 6 ? " en meer" : ""} ${een ? "staat" : "staan"} aan, maar ${een ? "telt" : "tellen"} niet mee in de kolom Conversies en ${een ? "had" : "hadden"} in de hele reeks geen enkele conversie (0 conversies sinds ${sindsTekst})` : "",
    ua.length > 0 ? `${opsomming(ua.slice(0, 3).map((a) => q(a.naam)))} ${ua.length === 1 ? "is een import" : "zijn imports"} uit Universal Analytics (bestaat niet meer sinds juli 2024; 0 conversies sinds ${sindsTekst}): opruimen, niet herstellen` : "",
  ].filter(Boolean).join("; ");
}

/** De vraag bij stille imports en tags (geen vraag over Universal Analytics: die is een opruimpunt). Null zonder. Puur. */
export function stilleActiesVraag(stil: readonly StilleActie[], sinds: string): string | null {
  const imports = stil.filter((a) => a.soort === "import");
  const tags = stil.filter((a) => a.soort === "tag" || a.soort === "anders");
  if (imports.length === 0 && tags.length === 0) return null;
  const sindsTekst = maandTekst(sinds);
  // Een tag waarvan het laatste signaal van vóór de reeks is, stuurt niets meer (naspel 19 december: een oude
  // aankooptag naast een werkende primaire tag): de vraag is of hij weg mag, niet of hij "de weg naar verkopen" is.
  const dood = tags.filter((a) => a.laatsteSignaal && a.laatsteSignaal.slice(0, 7) < sinds);
  const levend = tags.filter((a) => !dood.includes(a));
  const delen = [
    imports.length > 0 ? `Worden de imports ${opsomming(imports.slice(0, 4).map((a) => q(a.naam)))} nog gevoed? Ze staan aan, maar kregen sinds ${sindsTekst} geen enkele conversie.` : "",
    levend.length > 0 ? `Moet ${opsomming(levend.slice(0, 3).map((a) => q(a.naam)))} nog iets meten? ${levend.length === 1 ? "Die actie staat" : "Die acties staan"} aan zonder één conversie sinds ${sindsTekst}.` : "",
    dood.length > 0 ? `Mag ${opsomming(dood.slice(0, 3).map((a) => q(a.naam)))} weg? De tag stuurde het laatst in ${maandTekst(dood[0].laatsteSignaal!.slice(0, 7))} een signaal.` : "",
    // Alleen bij imports: een import van verkopen of gekwalificeerde leads is de weg naar een kolom die verkopen telt.
    imports.length > 0 ? "Als ze de verkopen of gekwalificeerde leads moeten brengen, is dat de weg naar een kolom die verkopen telt." : "",
  ];
  return delen.filter(Boolean).join(" ");
}

/** De eerste maand van een maandreeks ("2024-12"), of null. Puur. */
export function eersteMaand(rijen: readonly Rij[] | null | undefined): string | null {
  let eerste: string | null = null;
  for (const r of rijen ?? []) { const m = maandVan(r.month); if (/^\d{4}-\d{2}$/.test(m) && (eerste === null || m < eerste)) eerste = m; }
  return eerste;
}

// ═════════════════════════════════════════════════════════════════════════════
// 5. AC-22: "niet beschikbaar" terwijl een andere bron rijen heeft
// ═════════════════════════════════════════════════════════════════════════════

export interface AndereBronnen {
  /** Doelgroeplijsten na de filter (doelgroeplijstenUit). */
  doelgroeplijsten: number;
  /** Assetgroeprijen en PMax-assetrijen in het venster van stap 8. */
  assetgroepen: number;
  /** PMax-zoektermen in de focusmaand. */
  pmaxZoektermen: number;
  /**
   * Kosten op PMax-termen zonder één conversie in de focusmaand (pmaxTermStand.zonderConversie). Gegeven: "Wasteful Spend 0"
   * telt alleen als dit boven nul is (review ronde 12: rijen zonder verspilling maken een 0 waar). Weggelaten: alleen de rijen.
   */
  pmaxZonderConversie?: number;
}

const PATRONEN: Array<{ bron: Exclude<keyof AndereBronnen, "pmaxZonderConversie">; naam: string; tabel: string; re: RegExp }> = [
  // "Niveau 1 (Audience): data niet beschikbaar", "Audience-data ontbreekt", "doelgroepdata ontbreekt". Alleen met "data" of
  // "gegevens" erbij: "de uitsluiting van kopers als doelgroep ontbreekt" is geen claim over de data. NIET: "geen cijfers per
  // doelgroep", "geen doelgroepcijfers" (de code schrijft die zelf).
  // Review ronde 12: "audience" zonder "data" alleen met "niet beschikbaar"; "een Customer Match-audience ontbreekt" en "de
  // remarketing-audience ... ontbreekt nog" zijn bevindingen over het account, geen claim over de data.
  { bron: "doelgroeplijsten", naam: "doelgroepen", tabel: "ads_user_lists", re: /\b(?:audience\b[\s():-]*(?:data\b[\s():-]*)?(?:is\s+|zijn\s+)?(?:volledig\s+)?niet beschikbaar|(?:audience\b[\s():-]*data\b|doelgroep(?:data|gegevens|segmentatiegegevens|segmentatiedata)\b|doelgroep\w*[\s():-]+data\b)[\s():-]*(?:is\s+|zijn\s+)?(?:volledig\s+)?(?:niet beschikbaar|ontbre\w+))/i },
  // Het Engelse woord staat alleen in modeltekst ("Audience segmentatiedata ... ontbreekt"). Alleen met data of gegevens
  // ertussen (review ronde 12: "in assetgroep X ontbreekt een audience signal" is een terecht advies, geen claim over de data).
  { bron: "doelgroeplijsten", naam: "doelgroepen", tabel: "ads_user_lists", re: /\baudience\b(?! network)[^.!?\n|]{0,60}?\b(?:data|gegevens|\w*segmentatie\w*)\b[^.!?\n|]{0,30}\b(?:ontbre\w+|niet beschikbaar)/i },
  // "zodra audience data beschikbaar is".
  { bron: "doelgroeplijsten", naam: "doelgroepen", tabel: "ads_user_lists", re: /\bzodra\b[^.!?\n|]{0,40}\b(?:audience|doelgroep\w*)\b[^.!?\n|]{0,30}\bbeschikbaar/i },
  // "ontbreken demografische en doelgroepsegmentatiegegevens", "geen doelgroepdata".
  { bron: "doelgroeplijsten", naam: "doelgroepen", tabel: "ads_user_lists", re: /\b(?:ontbre\w+|geen)\b[^.!?\n|]{0,60}\b(?:audience[- ]?data|doelgroep(?:data|gegevens|segmentatiegegevens|segmentatiedata))\b/i },
  // Stap 8: de vaste zin van de terugval, en elke "creative ... niet beschikbaar".
  // "Ontbreekt" alleen met data of gegevens erbij (review ronde 12: "creative-variatie ontbreekt in de RSA's" is een bevinding).
  { bron: "assetgroepen", naam: "advertenties en assets", tabel: "ads_asset_group_performance_monthly/ads_pmax_asset_performance", re: /\b(?:geen creative performance data|creative[\w -]{0,30}\b(?:niet beschikbaar|niet uitvoerbaar)|creative[\w -]{0,30}\b(?:data|gegevens)\b[\w -]{0,20}\bontbre\w+)/i },
  // Stap 7: "Wasteful Spend 0", "geen wasteful search terms".
  { bron: "pmaxZoektermen", naam: "zoektermen", tabel: "ads_pmax_search_terms_monthly", re: /\bwasteful spend\b\W{0,5}(?:[A-Z]{2,3}\$?\s?|€\s?)?0(?:[.,]0+)?(?![\d.,])|\bgeen wasteful search terms\b/i },
];

/** De zin rond een treffer (tot de grenzen . ! ? | of een nieuwe regel), hoogstens 160 tekens. */
function zinRond(tekst: string, begin: number, eind: number): string {
  let a = begin;
  while (a > 0 && !/[.!?|\n]/.test(tekst[a - 1])) a -= 1;
  let b = eind;
  while (b < tekst.length && !/[.!?|\n]/.test(tekst[b])) b += 1;
  const zin = tekst.slice(a, b).trim();
  return zin.length > 160 ? tekst.slice(begin, eind).trim().slice(0, 160) : zin;
}

/**
 * AC-22 (jury 19 december 2026): de uitvoer zegt dat data "niet beschikbaar" is of "ontbreekt", terwijl een andere bron er
 * rijen voor heeft. `teksten`: het klantdocument en de stapteksten; `bevindingen`: metric en current_value (een bevinding
 * "Wasteful Spend" met waarde 0 telt als die zin). Per vondst een regel met de bron en het fragment; leeg: geen vondst.
 * Puur.
 */
export function nietBeschikbaarMaarWelRijen(
  teksten: readonly string[],
  bevindingen: ReadonlyArray<{ metric?: string | null; canonical_metric?: string | null; current_value?: number | null }>,
  bronnen: AndereBronnen,
): string[] {
  const uit: string[] = [];
  const gezien = new Set<string>();
  const meld = (naam: string, tabel: string, aantal: number, fragment: string) => {
    const sleutel = `${naam}|${fragment.toLowerCase()}`;
    if (gezien.has(sleutel)) return;
    gezien.add(sleutel);
    uit.push(`${naam}: "${fragment}" terwijl ${tabel} ${aantal} rijen heeft`);
  };
  // "Wasteful Spend 0" is alleen onwaar als er PMax-kosten zonder conversie zijn (rijen alleen bewijzen dat niet).
  const wastefulTelt = bronnen.pmaxZonderConversie === undefined || bronnen.pmaxZonderConversie > 0;
  for (const tekst of teksten) {
    for (const p of PATRONEN) {
      const aantal = bronnen[p.bron];
      if (!(aantal > 0)) continue;
      if (p.bron === "pmaxZoektermen" && !wastefulTelt) continue;
      const m = new RegExp(p.re.source, `${p.re.flags.replace("g", "")}g`);
      for (const treffer of tekst.matchAll(m)) {
        const i = treffer.index ?? 0;
        meld(p.naam, p.tabel, aantal, zinRond(tekst, i, i + treffer[0].length));
      }
    }
  }
  if (bronnen.pmaxZoektermen > 0 && wastefulTelt) {
    for (const b of bevindingen) {
      const metric = s(b.metric ?? b.canonical_metric);
      if (/wasteful/i.test(metric) && b.current_value !== null && b.current_value !== undefined && Number(b.current_value) === 0) {
        meld("zoektermen", "ads_pmax_search_terms_monthly", bronnen.pmaxZoektermen, `bevinding ${metric} = 0`);
      }
    }
  }
  return uit;
}

/**
 * De teksten waarop AC-22 kijkt: het klantdocument en de uitvoer van elke stap die MET data draaide (naspel 19 december 2026:
 * op twee van de drie accounts stond "Niveau 1 (Audience): data niet beschikbaar" en "Wasteful Spend" 0 alleen in de
 * stapuitvoer, niet in het klantdocument, en daar keek AC-22 dus niet). Een stap zonder data (`geenDataModel`, de vaste
 * terugvaltekst van de route) zegt terecht "niet beschikbaar" voor zijn eigen bron en telt niet mee. Puur.
 */
export function ac22Teksten(klantdocument: string, stappen: ReadonlyArray<{ model: string; output: string }>, geenDataModel: string): string[] {
  return [klantdocument, ...stappen.filter((st) => st.model !== geenDataModel).map((st) => st.output)].filter((t) => typeof t === "string" && t.length > 0);
}

/** Hoeveel doelgroeplijsten er na de filter zijn (voor AC-22). Puur. */
export const telDoelgroeplijsten = (rijen: readonly Rij[] | null | undefined): number => doelgroeplijstenUit(rijen)?.length ?? 0;
