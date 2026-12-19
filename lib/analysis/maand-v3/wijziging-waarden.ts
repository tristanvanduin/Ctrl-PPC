// WIJZIGINGEN MET HUN WAARDE (jury maandrun 17 december 2026, fout h en verbeterpunt 6; verplicht punt C3).
//
// De diagnose van de eigen wijzigingen (A-08, D10) zei "16 december 2026: campagne-instelling gewijzigd (status,
// strategie, doel of targeting)", terwijl de wijzigingsgeschiedenis zei: status van ENABLED naar PAUSED, op een campagne
// met de vastgelegde afspraak "niet pauzeren". Budgetten stonden er zonder bedrag ("budget verlaagd (meer dan 20%)"),
// en wijzigingen onder de 20% helemaal niet. En na een verlaging van 85% stelde D10 "de volgende budgetstap (hooguit
// 20%)" voor: die regel hoort bij een stap omhoog (vraag 12), niet na een verlaging.
//
// Hier, zuiver en zonder IO:
//   - wijzigingWaarde: wat er van welke waarde naar welke waarde ging, in gewone taal, voor een rij uit
//     ads_change_history (CAMPAIGN_BUDGET UPDATE: elk bedrag van/naar met het percentage; CAMPAIGN UPDATE: status,
//     biedstrategie en doel, tekstautomatisering en AI Max, locatieoptie, netwerken, Shopping-prioriteit, naam).
//   - pauzeTegenAfspraak: een wijziging naar PAUSED (of verwijderd) op een campagne met een vastgelegde afspraak die
//     pauzeren (of verwijderen) verbiedt. Dat meldt de analyse altijd, als rood punt met een vraag aan de klant.
//
// Getest in lib/analysis/maand-v3/__wijziging_waarden_test.ts (verzonnen namen en bedragen).

import { formatBedrag } from "@/lib/format/bedrag";
import type { Afspraak } from "@/lib/memory/klantfeiten";

type Rij = Record<string, unknown>;

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
/** Het object onder de bovenste sleutel ({"campaign": {...}} wordt {...}); leeg bij iets onleesbaars. */
function obj(v: unknown): Record<string, unknown> {
  let x: unknown = v;
  if (typeof x === "string") { try { x = JSON.parse(x); } catch { return {}; } }
  if (!x || typeof x !== "object") return {};
  const o = x as Record<string, unknown>;
  const binnen = o.campaign ?? o.campaignBudget;
  return binnen && typeof binnen === "object" ? (binnen as Record<string, unknown>) : o;
}
const pad = (o: Record<string, unknown>, p: string): unknown => p.split(".").reduce<unknown>((x, k) => (x && typeof x === "object" ? (x as Record<string, unknown>)[k] : undefined), o);
const microsNaar = (v: unknown): number | null => {
  const n = Number(v);
  return v === undefined || v === null || v === "" || !Number.isFinite(n) ? null : n / 1_000_000;
};

const STATUS: Record<string, string> = { ENABLED: "aan", PAUSED: "gepauzeerd", REMOVED: "verwijderd" };
const statusTekst = (x: unknown) => STATUS[s(x).toUpperCase()] ?? (s(x) ? s(x).toLowerCase() : "onbekend");

/** De biedstrategie in een campagne-object, met haar doel als dat er staat. */
function strategie(o: Record<string, unknown>, valuta: string | null): string | null {
  const bedrag = (v: unknown) => { const b = microsNaar(v); return b === null ? null : formatBedrag(b, valuta, { decimalen: b % 1 === 0 ? 0 : 2 }); };
  const roas = (v: unknown) => { const n = Number(v); return v === undefined || !Number.isFinite(n) ? null : `${Math.round(n * 100)}%`; };
  if (o.targetCpa) { const d = bedrag(pad(o, "targetCpa.targetCpaMicros")); return `Doel-CPA${d ? ` ${d}` : ""}`; }
  if (o.targetRoas) { const d = roas(pad(o, "targetRoas.targetRoas")); return `Doel-ROAS${d ? ` ${d}` : ""}`; }
  if (o.maximizeConversions) { const d = bedrag(pad(o, "maximizeConversions.targetCpaMicros")); return d ? `Max. conversies met Doel-CPA ${d}` : "Max. conversies"; }
  if (o.maximizeConversionValue) { const d = roas(pad(o, "maximizeConversionValue.targetRoas")); return d ? `Max. conversiewaarde met Doel-ROAS ${d}` : "Max. conversiewaarde"; }
  if (o.manualCpc) return "handmatige CPC";
  if (o.targetSpend) { const d = bedrag(pad(o, "targetSpend.cpcBidCeilingMicros")); return d ? `Max. klikken (bodlimiet ${d})` : "Max. klikken"; }
  if (o.targetImpressionShare) return "Doel-vertoningsaandeel";
  return null;
}

/** Tekstautomatisering en AI Max: "tekstautomatisering uit" en dergelijke, alleen wat veranderde. */
function automatisering(oud: Record<string, unknown>, nieuw: Record<string, unknown>): string[] {
  const uit: string[] = [];
  const lijst = (o: Record<string, unknown>) => new Map(((o.assetAutomationSettings as Array<Record<string, unknown>> | undefined) ?? [])
    .map((a) => [s(a.assetAutomationType), s(a.assetAutomationStatus)] as const));
  const [a, b] = [lijst(oud), lijst(nieuw)];
  const naam: Record<string, string> = { TEXT_ASSET_AUTOMATION: "tekstautomatisering", FINAL_URL_EXPANSION_TEXT_ASSET_AUTOMATION: "URL-uitbreiding van teksten" };
  for (const [type, st] of b) {
    if (a.get(type) === st) continue;
    uit.push(`${naam[type] ?? type.toLowerCase().replace(/_/g, " ")} ${st === "OPTED_OUT" ? "uit" : st === "OPTED_IN" ? "aan" : st.toLowerCase()}${a.get(type) ? ` (was ${a.get(type) === "OPTED_IN" ? "aan" : "uit"})` : ""}`);
  }
  const ai = pad(nieuw, "aiMaxSetting.enableAiMax");
  if (ai !== undefined && ai !== pad(oud, "aiMaxSetting.enableAiMax")) uit.push(`AI Max ${ai ? "aan" : "uit"}`);
  return uit;
}

const GEO: Record<string, string> = { PRESENCE: "alleen aanwezigheid", PRESENCE_OR_INTEREST: "aanwezigheid of interesse", SEARCH_INTEREST: "interesse" };

export interface WijzigingWaarde {
  /** De wijziging in gewone taal, met oud en nieuw ("budget van US$ 175 naar US$ 425 per dag (+143%)"). */
  soort: string;
  /** Een statuswijziging: de nieuwe status (ENABLED, PAUSED, REMOVED); anders null. */
  statusNaar: string | null;
  /** Een budgetwijziging: omhoog (true), omlaag (false); anders null. */
  budgetOmhoog: boolean | null;
}

/**
 * Wat een rij uit ads_change_history veranderde, met de oude en de nieuwe waarde. Alleen CAMPAIGN_BUDGET CREATE/UPDATE en
 * CAMPAIGN UPDATE/REMOVE; null voor alles anders (de aanroeper houdt dan zijn eigen omschrijving).
 */
export function wijzigingWaarde(r: Rij, valuta: string | null = null): WijzigingWaarde | null {
  const resource = s(r.resource_type).toUpperCase();
  const type = s(r.change_type).toUpperCase();
  const oud = obj(r.old_value), nieuw = obj(r.new_value);
  if (resource === "CAMPAIGN_BUDGET" && type === "UPDATE") {
    // Een kaal getal (oudere rijen en nepdata) is al een bedrag; anders amountMicros.
    const kaal = (v: unknown) => { const n = Number(s(v).trim()); return s(v).trim() !== "" && Number.isFinite(n) ? n : null; };
    const van = kaal(r.old_value) ?? microsNaar(oud.amountMicros), naar = kaal(r.new_value) ?? microsNaar(nieuw.amountMicros);
    if (naar === null) return null;
    if (van !== null && van === naar) return null;
    const b = (x: number) => formatBedrag(x, valuta, { decimalen: x % 1 === 0 ? 0 : 2 });
    const pct = van ? Math.round(((naar - van) / van) * 100) : null;
    return {
      soort: van === null ? `budget naar ${b(naar)} per dag` : `budget van ${b(van)} naar ${b(naar)} per dag (${pct !== null && pct > 0 ? "+" : ""}${pct}%)`,
      statusNaar: null, budgetOmhoog: van === null ? null : naar > van,
    };
  }
  // Review 17 december 2026, punt 1: een nieuw budget met zijn bedrag ("nieuw: budget van US$ 80 per dag"), niet kaal.
  if (resource === "CAMPAIGN_BUDGET" && type === "CREATE") {
    const naar = microsNaar(nieuw.amountMicros);
    return { soort: naar === null ? "nieuw: budget" : `nieuw: budget van ${formatBedrag(naar, valuta, { decimalen: naar % 1 === 0 ? 0 : 2 })} per dag`, statusNaar: null, budgetOmhoog: null };
  }
  if (resource === "CAMPAIGN" && type === "REMOVE") return { soort: "campagne verwijderd", statusNaar: "REMOVED", budgetOmhoog: null };
  if (resource !== "CAMPAIGN" || type !== "UPDATE") return null;
  const velden = s(r.changed_fields).split(",").map((v) => v.trim()).filter(Boolean);
  const delen: string[] = [];
  let statusNaar: string | null = null;
  if (velden.includes("status") || nieuw.status !== undefined) {
    if (nieuw.status !== undefined && nieuw.status !== oud.status) {
      statusNaar = s(nieuw.status).toUpperCase();
      delen.push(`status van ${statusTekst(oud.status)} naar ${statusTekst(nieuw.status)}`);
    }
  }
  const strategieVeld = velden.some((v) => /^(?:targetCpa|targetRoas|maximizeConversions|maximizeConversionValue|manualCpc|targetSpend|targetImpressionShare|biddingStrategy)/.test(v));
  if (strategieVeld) {
    const [a, b] = [strategie(oud, valuta), strategie(nieuw, valuta)];
    if (b && a !== b) delen.push(a ? `biedstrategie van ${a} naar ${b}` : `biedstrategie naar ${b}`);
    else if (!b && a) delen.push(`biedstrategie: ${a} gewijzigd`);
  }
  if (velden.some((v) => /^(?:assetAutomationSettings|aiMaxSetting)/.test(v))) delen.push(...automatisering(oud, nieuw));
  if (velden.some((v) => v.startsWith("geoTargetTypeSetting"))) {
    const [a, b] = [pad(oud, "geoTargetTypeSetting.positiveGeoTargetType"), pad(nieuw, "geoTargetTypeSetting.positiveGeoTargetType")];
    if (b !== undefined) delen.push(`locatieoptie van ${GEO[s(a)] ?? (s(a).toLowerCase() || "onbekend")} naar ${GEO[s(b)] ?? s(b).toLowerCase()}`);
  }
  if (velden.some((v) => v.startsWith("networkSettings"))) {
    const net: Record<string, string> = { targetSearchNetwork: "zoekpartners", targetContentNetwork: "Display-netwerk", targetGoogleSearch: "Google Zoeken", targetYoutube: "YouTube" };
    const ns = (pad(nieuw, "networkSettings") ?? {}) as Record<string, unknown>;
    const d = Object.entries(ns).filter(([k]) => net[k]).map(([k, v]) => `${net[k]} ${v ? "aan" : "uit"}`);
    if (d.length > 0) delen.push(`netwerken: ${d.join(", ")}`);
  }
  if (velden.includes("shoppingSetting.campaignPriority")) {
    const [a, b] = [pad(oud, "shoppingSetting.campaignPriority"), pad(nieuw, "shoppingSetting.campaignPriority")];
    delen.push(a !== undefined ? `Shopping-prioriteit van ${a} naar ${b}` : `Shopping-prioriteit naar ${b}`);
  }
  if (velden.includes("name")) delen.push("naam gewijzigd");
  if (delen.length === 0) {
    const rest = velden.filter((v) => v !== "status");
    if (rest.length === 0) return null;
    delen.push(`instelling gewijzigd (${[...new Set(rest.map((v) => v.split(".")[0]))].slice(0, 3).join(", ")})`);
  }
  return { soort: delen.join("; "), statusNaar, budgetOmhoog: null };
}

/** Een campagnenaam zonder hoofdletters en dubbele spaties. */
const naamSleutel = (n: string) => n.trim().toLowerCase().replace(/\s+/g, " ");

export interface PauzeTegenAfspraak {
  campagne: string;
  datum: string;
  /** "gepauzeerd" of "verwijderd". */
  wat: string;
  afspraak: Afspraak;
  /**
   * Andere campagnes die vanaf AANZET_VENSTER_DAGEN vóór de pauze aangingen (aangezet of nieuw). Met een voorwaarde in de
   * afspraak ("tot de nieuwe opzet staat") kan die dan vervuld zijn: geen rood maar een vraag (review 17 december 2026,
   * punt 4a: de opvolger ging 49 seconden eerder aan).
   */
  aanElders: Array<{ campagne: string; datum: string }>;
}

/** Hoeveel dagen vóór de pauze een andere campagne die aanging, als mogelijke opvolger telt. */
export const AANZET_VENSTER_DAGEN = 14;

/**
 * De status na een rij uit ads_change_history: een statuswijziging (wijzigingWaarde), of bij een nieuwe campagne haar
 * beginstatus (zonder status in de rij: aan). Null voor alles anders.
 */
export function statusNa(r: Rij): string | null {
  if (s(r.resource_type).toUpperCase() === "CAMPAIGN" && s(r.change_type).toUpperCase() === "CREATE") {
    const st = s(obj(r.new_value).status).toUpperCase();
    return st || "ENABLED";
  }
  return wijzigingWaarde(r)?.statusNaar ?? null;
}

const minDagen = (dag: string, n: number) => new Date(Date.parse(`${dag}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/**
 * Een campagne waarvan de LAATSTE statuswijziging een pauze of verwijdering is, terwijl een vastgelegde afspraak dat
 * verbiedt (pauzeren, verwijderen, afschalen of wijzigen). Weer aangezet daarna: niets (review punt 4b). Een pauze van
 * vóór de geldigheid van de afspraak: niets (punt 4c). Zuiver.
 */
export function pauzeTegenAfspraak(
  wijzigingen: ReadonlyArray<{ datum: string; tijd?: string; campagne: string | null; statusNaar?: string | null }>,
  afspraken: readonly Afspraak[],
): PauzeTegenAfspraak[] {
  const moment = (w: { datum: string; tijd?: string }) => (w.tijd && w.tijd.slice(0, 10) === w.datum ? w.tijd : w.datum);
  const status = wijzigingen.filter((w) => w.campagne && w.statusNaar && /^\d{4}-\d{2}-\d{2}$/.test(w.datum));
  const laatste = new Map<string, (typeof status)[number]>();
  for (const w of status) {
    const k = naamSleutel(w.campagne as string);
    const eerder = laatste.get(k);
    if (!eerder || moment(w) >= moment(eerder)) laatste.set(k, w);
  }
  const uit: PauzeTegenAfspraak[] = [];
  for (const [k, w] of laatste) {
    if (w.statusNaar !== "PAUSED" && w.statusNaar !== "REMOVED") continue;
    const wat = w.statusNaar === "PAUSED" ? "gepauzeerd" : "verwijderd";
    const a = afspraken.find((x) => x.soort === "verboden" && x.campagne && naamSleutel(x.campagne) === k
      && (!x.geldigVanaf || x.geldigVanaf <= w.datum)
      && (x.ingrepen.includes(w.statusNaar === "PAUSED" ? "pauzeren" : "verwijderen") || x.ingrepen.includes("afschalen") || x.ingrepen.includes("wijzigen")));
    if (!a) continue;
    const vanaf = minDagen(w.datum, AANZET_VENSTER_DAGEN);
    const aan = new Map<string, { campagne: string; datum: string }>();
    for (const x of status) if (x.statusNaar === "ENABLED" && naamSleutel(x.campagne as string) !== k && x.datum >= vanaf) aan.set(naamSleutel(x.campagne as string), { campagne: x.campagne as string, datum: x.datum });
    uit.push({ campagne: w.campagne as string, datum: w.datum, wat, afspraak: a, aanElders: [...aan.values()].sort((p, q) => q.datum.localeCompare(p.datum)) });
  }
  return uit.sort((a, b) => b.datum.localeCompare(a.datum));
}

// ── De budgetketen per campagne (jury maandrun 19 december 2026, verbeterpunt 6) ─────────────────────────────────────
//
// Op een echt account stond in de geschiedenis "A: 140 -> 360" (dag 1) en daarna "A: 140 -> 180" (dag 8): tussen die
// twee is het budget van 360 naar 140 gegaan zonder dat de geschiedenis het toont (Google bewaart niet elke
// wijziging, of een gedeeld budget veranderde via een andere campagne). Dat gat hoort gemeld, niet stil overgeslagen:
// een evaluatie "sinds dag 1" rekent anders met een budget dat er niet meer was.

/** Een budgetrij (CAMPAIGN_BUDGET CREATE of UPDATE) met haar bedragen; null voor alles anders. Zuiver. */
export function budgetBedragen(r: Rij): { van: number | null; naar: number } | null {
  const resource = s(r.resource_type).toUpperCase(), type = s(r.change_type).toUpperCase();
  if (resource !== "CAMPAIGN_BUDGET" || (type !== "UPDATE" && type !== "CREATE")) return null;
  const kaal = (v: unknown) => { const n = Number(s(v).trim()); return s(v).trim() !== "" && Number.isFinite(n) ? n : null; };
  const naar = kaal(r.new_value) ?? microsNaar(obj(r.new_value).amountMicros);
  if (naar === null) return null;
  const van = type === "CREATE" ? null : kaal(r.old_value) ?? microsNaar(obj(r.old_value).amountMicros);
  return { van, naar };
}

export interface KetenGat {
  campagne: string;
  /** De vorige rij in de geschiedenis: het bedrag waar het budget op uitkwam, en wanneer. */
  eerderNaar: number;
  eerderDatum: string;
  /** De volgende rij: het bedrag waar het budget vandaan kwam (volgens Google), en wanneer. */
  laterVan: number;
  laterDatum: string;
}

/**
 * De gaten in de budgetketen: per campagne de budgetrijen op tijd, en waar de oude waarde van een rij niet gelijk is aan de
 * nieuwe waarde van de rij ervoor, is het budget daartussen buiten de geschiedenis gewijzigd. Hooguit `max` gaten, de
 * nieuwste eerst (de rijen zijn de geladen geschiedenis van hooguit 30 dagen; per account begrensd). Zuiver.
 */
export function budgetKetenGaten(rijen: readonly Rij[], max = 6): KetenGat[] {
  const perCampagne = new Map<string, Array<{ tijd: string; van: number | null; naar: number }>>();
  for (const r of rijen) {
    const b = budgetBedragen(r);
    const campagne = s(r.campaign_name).trim();
    const tijd = s(r.change_datetime);
    if (!b || !campagne || !/^\d{4}-\d{2}-\d{2}/.test(tijd)) continue;
    const lijst = perCampagne.get(campagne) ?? [];
    lijst.push({ tijd, ...b });
    perCampagne.set(campagne, lijst);
  }
  const gaten: KetenGat[] = [];
  for (const [campagne, lijst] of perCampagne) {
    lijst.sort((a, b) => a.tijd.localeCompare(b.tijd));
    for (let i = 1; i < lijst.length; i++) {
      const vorige = lijst[i - 1], deze = lijst[i];
      if (deze.van === null || Math.abs(deze.van - vorige.naar) < 0.005) continue;
      gaten.push({ campagne, eerderNaar: vorige.naar, eerderDatum: vorige.tijd.slice(0, 10), laterVan: deze.van, laterDatum: deze.tijd.slice(0, 10) });
    }
  }
  return gaten.sort((a, b) => b.laterDatum.localeCompare(a.laterDatum) || a.campagne.localeCompare(b.campagne)).slice(0, max);
}

export interface Opschaling { campagne: string; datum: string; van: number; naar: number }

/**
 * De budgetverhogingen van een maand (YYYY-MM) uit de geladen geschiedenis, per campagne de laatste verhoging van die
 * maand, de grootste stap eerst. Voor de marginale ROAS (MR-01): welke opschaling de extra kosten bracht. Zuiver.
 */
export function budgetVerhogingenIn(rijen: readonly Rij[], maand: string, max = 6): Opschaling[] {
  const per = new Map<string, Opschaling>();
  for (const r of rijen) {
    const b = budgetBedragen(r);
    const datum = s(r.change_datetime).slice(0, 10);
    const campagne = s(r.campaign_name).trim();
    if (!b || b.van === null || b.naar <= b.van || !campagne || datum.slice(0, 7) !== maand) continue;
    const eerder = per.get(campagne);
    if (!eerder || datum > eerder.datum || (datum === eerder.datum && b.naar > eerder.naar)) per.set(campagne, { campagne, datum, van: eerder && eerder.datum === datum ? Math.min(eerder.van, b.van) : b.van, naar: b.naar });
  }
  return [...per.values()].sort((a, b) => (b.naar - b.van) - (a.naar - a.van) || a.campagne.localeCompare(b.campagne)).slice(0, max);
}
