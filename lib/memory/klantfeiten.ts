// KLANTFEITEN: wat een specialist, de klant of de intake over het bedrijf van een klant heeft vastgelegd, en wat de
// maandanalyse daarom niet meer hoeft te raden of te vragen (migratie 129, tabel klantfeiten; blok C-d).
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// De gouden standaard van 8 december (een meubelwebshop) liet zien dat de analyse vragen stelt die het bureau al
// lang weet ("verkoopt u ook in een showroom?"), een oorzaak als vraag brengt die al bevestigd is (twee primaire
// aankoopacties op "verkeerd ingesteld": dat geeft de API niet door), en acties voorstelt die met de klant zijn
// uitgesloten (een remarketingcampagne pauzeren die moet blijven staan tot de nieuwe opzet er is; Performance Max
// nu starten terwijl de afspraak "pas na de meetfix" is). De specialist gaf op 9 december akkoord om die feiten in
// het klantgeheugen te zetten (overzicht, hoofdstuk 8, punt 6).
//
// ── WAT ER IN EEN FEIT STAAT ────────────────────────────────────────────────
//
// soort (vaste set, KLANTFEIT_SOORTEN), sleutel (binnen de soort: het kanaal, de conversieactie, de campagne),
// waarde (jsonb, per soort een vaste vorm: zie waardeUit; een vrije toelichting mag erin), bron (specialist, klant,
// intake), zekerheid, de geldigheid (geldig_vanaf, geldig_tot: de eerste dag dat het niet meer geldt) en wie het
// invoerde. Een feit dat niet in zijn vorm past, telt niet: het
// valt weg met een logregel, nooit stil een halve waarde.
//
// Geen AOV en geen CPA als feit: die rekent de code zelf (8b: de gemiddelde productprijs en de afgeleide band,
// lib/analysis/maand-v3/diagnose-feiten.ts). Een marge of een doel van de klant gaat wel voor op die afleiding.
//
// ── WAT DE ANALYSE ERMEE DOET ───────────────────────────────────────────────
//
// Elk geldig feit staat op het feitenblad als {KF1}, {KF2}, ... (niveau klantfeit, feitenblad.ts) en gaat mee in
// de prompt van elke stap. De diagnoselaag (diagnose.ts) leest ze via klantfeitenVoorDiagnose:
//   verkoopkanaal         bekend: geen vraag naar de verkoopkanalen; alleen online: geen showroom en geen vraag
//                         naar verkopen buiten de website;
//   conversieactie_status "verkeerd ingesteld": de meting is rood met een BEVESTIGDE oorzaak, en de vraag of een
//                         actie op "verkeerd ingesteld" staat wordt niet meer gesteld;
//   meetinstelling        Enhanced Conversions aan of uit: dat deel van de meetvraag vervalt;
//   marge                 de marge van de CPA-band (in plaats van de aanname);
//   doel                  een CPA- of ROAS-doel van de klant: gaat voor de afgeleide band;
//   verboden_actie        de actiepoort weigert die ingreep op die campagne (bv. pauzeren of afschalen);
//   uitgestelde_actie     de ingreep komt alleen terug als "zodra <voorwaarde>", nooit als iets voor nu;
//   opmerking             alleen op het blad.
//
// Zonder migratie 129: een lege lijst, een logregel, en de analyse zoals vóór de klantfeiten (alles onbekend,
// de vragen blijven). Nooit een crash.

import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";
import { ontbreektTabel } from "@/lib/util/ontbrekende-tabel";

export const KLANTFEITEN_TABEL = "klantfeiten";
/** De schrijffunctie van migratie 129: afsluiten, vervangen en invoegen in één transactie (service-rol). */
export const KLANTFEITEN_ZET_FUNCTIE = "klantfeiten_zet";
/**
 * Hoogstens zoveel GELDIGE feiten per klant per lezing. Er is per soort en sleutel één open feit (unieke index), en
 * de soorten zijn een vaste set: honderden geldige feiten voor één klant is een fout in het invoeren, geen klant.
 */
export const KLANTFEITEN_LEESLIMIET = 500;

export const KLANTFEIT_SOORTEN = [
  "verkoopkanaal", "conversieactie_status", "meetinstelling", "marge", "doel", "verboden_actie", "uitgestelde_actie", "opmerking",
] as const;
export type KlantfeitSoort = (typeof KLANTFEIT_SOORTEN)[number];
export const KLANTFEIT_BRONNEN = ["specialist", "klant", "intake"] as const;
export type KlantfeitBron = (typeof KLANTFEIT_BRONNEN)[number];
export const KLANTFEIT_ZEKERHEDEN = ["hoog", "middel", "laag"] as const;
export type KlantfeitZekerheid = (typeof KLANTFEIT_ZEKERHEDEN)[number];

export const VERKOOPKANALEN = ["online", "telefoon", "offerte", "showroom"] as const;
export type Verkoopkanaal = (typeof VERKOOPKANALEN)[number];
export const ACTIESTATUSSEN = ["verkeerd_ingesteld", "in_orde", "inactief"] as const;
export type Actiestatus = (typeof ACTIESTATUSSEN)[number];
/** De ingrepen die een afspraak kan verbieden of uitstellen; de actiepoort herkent ze in een handeling. */
export const AFSPRAAK_INGREPEN = ["pauzeren", "afschalen", "verwijderen", "samenvoegen", "starten", "opschalen", "wijzigen"] as const;
export type AfspraakIngreep = (typeof AFSPRAAK_INGREPEN)[number];

/** De vorm van de waarde per soort. */
export type KlantfeitWaarde =
  | { soort: "verkoopkanaal"; kanalen: Verkoopkanaal[]; volledig: boolean }
  | { soort: "conversieactie_status"; actie: string; status: Actiestatus | null; primair: boolean | null }
  | { soort: "meetinstelling"; instelling: "enhanced_conversions"; aan: boolean }
  | { soort: "marge"; fractie: number }
  | { soort: "doel"; metriek: "cpa" | "roas"; waarde: number }
  | { soort: "verboden_actie"; campagne: string; ingrepen: AfspraakIngreep[]; tot: string | null }
  | { soort: "uitgestelde_actie"; onderwerp: string; ingreep: AfspraakIngreep; voorwaarde: string; campagne: string | null }
  | { soort: "opmerking"; tekst: string };

export interface Klantfeit {
  id: string;
  clientId: string;
  sleutel: string;
  waarde: KlantfeitWaarde;
  bron: KlantfeitBron;
  zekerheid: KlantfeitZekerheid;
  geldigVanaf: string;
  geldigTot: string | null;
  toelichting: string | null;
}

type Rij = Record<string, unknown>;
const tekst = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const lijst = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const datum = (v: unknown): string | null => { const t = tekst(v).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null; };
const isIn = <T extends string>(set: readonly T[], v: unknown): v is T => typeof v === "string" && (set as readonly string[]).includes(v);
/**
 * Een vrij tekstveld dat op het blad en in elke prompt komt (tot, voorwaarde, onderwerp, opmerking): GEEN cijfers. De
 * cijferpoort toetst elk getal in de modeltekst tegen het blad, en een getal uit een tekstfeit ("tot 1 maart 2027",
 * "AOV 5k") zou daar buiten vallen (review C-d, punt 11). Een marge of doel is een eigen soort, met zijn getal als feit.
 * Namen (de campagne, de conversieactie) zijn uitgezonderd: die staan zo in Google Ads.
 */
const zonderCijfers = (veld: string, t: string): string | null => (/\d/.test(t) ? `${veld} zonder cijfers (een getal hoort in een eigen soort, zoals marge of doel)` : null);

/** De waarde van een feit in zijn vaste vorm, of een reden waarom niet. Zuiver. */
export function waardeUit(soort: KlantfeitSoort, sleutel: string, w: Rij): KlantfeitWaarde | { fout: string } {
  switch (soort) {
    case "verkoopkanaal": {
      const kanalen = lijst(w.kanalen).filter((k): k is Verkoopkanaal => isIn(VERKOOPKANALEN, k));
      if (kanalen.length === 0 || kanalen.length !== lijst(w.kanalen).length) return { fout: `kanalen moet een lijst uit ${VERKOOPKANALEN.join(", ")} zijn` };
      return { soort, kanalen, volledig: w.volledig === true };
    }
    case "conversieactie_status": {
      const status = w.status === undefined || w.status === null ? null : isIn(ACTIESTATUSSEN, w.status) ? w.status : undefined;
      if (status === undefined) return { fout: `status moet een van ${ACTIESTATUSSEN.join(", ")} zijn` };
      const primair = typeof w.primair === "boolean" ? w.primair : null;
      if (status === null && primair === null) return { fout: "status of primair is nodig" };
      return { soort, actie: tekst(w.actie) || sleutel, status, primair };
    }
    case "meetinstelling": {
      if (sleutel !== "enhanced_conversions" || typeof w.aan !== "boolean") return { fout: "alleen enhanced_conversions met aan: true of false" };
      return { soort, instelling: "enhanced_conversions", aan: w.aan };
    }
    case "marge": {
      const f = Number(w.fractie);
      if (!Number.isFinite(f) || f <= 0 || f >= 1) return { fout: "fractie tussen 0 en 1 (0,35 is 35%)" };
      return { soort, fractie: f };
    }
    case "doel": {
      const metriek = sleutel === "cpa" || sleutel === "roas" ? sleutel : null;
      const x = Number(w.waarde);
      if (!metriek || !Number.isFinite(x) || x <= 0) return { fout: "sleutel cpa of roas met een positieve waarde" };
      return { soort, metriek, waarde: x };
    }
    case "verboden_actie": {
      const ingrepen = lijst(w.ingrepen).filter((k): k is AfspraakIngreep => isIn(AFSPRAAK_INGREPEN, k));
      const campagne = tekst(w.campagne) || sleutel;
      if (!campagne || ingrepen.length === 0 || ingrepen.length !== lijst(w.ingrepen).length) return { fout: `campagne en ingrepen uit ${AFSPRAAK_INGREPEN.join(", ")}` };
      const cijfer = zonderCijfers("tot", tekst(w.tot));
      if (cijfer) return { fout: cijfer };
      return { soort, campagne, ingrepen, tot: tekst(w.tot) || null };
    }
    case "uitgestelde_actie": {
      const onderwerp = tekst(w.onderwerp) || sleutel;
      const voorwaarde = tekst(w.voorwaarde);
      if (!onderwerp || !voorwaarde || !isIn(AFSPRAAK_INGREPEN, w.ingreep)) return { fout: `onderwerp, ingreep uit ${AFSPRAAK_INGREPEN.join(", ")} en voorwaarde` };
      const cijfer = zonderCijfers("voorwaarde", voorwaarde) ?? zonderCijfers("onderwerp", tekst(w.onderwerp));
      if (cijfer) return { fout: cijfer };
      return { soort, onderwerp, ingreep: w.ingreep, voorwaarde, campagne: tekst(w.campagne) || null };
    }
    case "opmerking": {
      const t = tekst(w.tekst);
      if (!t) return { fout: "tekst is leeg" };
      return zonderCijfers("tekst", t) ? { fout: zonderCijfers("tekst", t) as string } : { soort, tekst: t };
    }
  }
}

/** Een rij uit de tabel (of het JSON-bestand van scripts/klantfeiten/zet-feiten.ts) als feit, of de reden waarom niet. */
export function klantfeitUitRij(r: Rij): Klantfeit | { fout: string } {
  const soort = r.soort;
  if (!isIn(KLANTFEIT_SOORTEN, soort)) return { fout: `soort "${String(soort)}" bestaat niet (${KLANTFEIT_SOORTEN.join(", ")})` };
  if (!isIn(KLANTFEIT_BRONNEN, r.bron)) return { fout: `bron "${String(r.bron)}" bestaat niet (${KLANTFEIT_BRONNEN.join(", ")})` };
  const zekerheid = r.zekerheid === undefined || r.zekerheid === null ? "hoog" : r.zekerheid;
  if (!isIn(KLANTFEIT_ZEKERHEDEN, zekerheid)) return { fout: `zekerheid "${String(zekerheid)}" bestaat niet` };
  const sleutel = tekst(r.sleutel);
  const clientId = tekst(r.client_id);
  if (!sleutel || !clientId) return { fout: "client_id en sleutel zijn nodig" };
  const geldigVanaf = datum(r.geldig_vanaf);
  if (!geldigVanaf) return { fout: "geldig_vanaf moet een datum (JJJJ-MM-DD) zijn" };
  const geldigTot = r.geldig_tot === undefined || r.geldig_tot === null ? null : datum(r.geldig_tot);
  if (r.geldig_tot !== undefined && r.geldig_tot !== null && !geldigTot) return { fout: "geldig_tot moet een datum zijn of leeg" };
  const ruw = r.waarde && typeof r.waarde === "object" && !Array.isArray(r.waarde) ? r.waarde as Rij : {};
  const waarde = waardeUit(soort, sleutel, ruw);
  if ("fout" in waarde) return { fout: `${soort}/${sleutel}: ${waarde.fout}` };
  // Een toelichting staat in de waarde (geen eigen kolom): wie het feit vastlegde, mag zeggen waarom.
  return { id: tekst(r.id), clientId, sleutel, waarde, bron: r.bron, zekerheid, geldigVanaf, geldigTot, toelichting: tekst(ruw.toelichting) || null };
}

/** Geldt dit feit op `dag` (JJJJ-MM-DD)? geldig_tot is de eerste dag dat het NIET meer geldt. */
export const geldtOp = (f: Pick<Klantfeit, "geldigVanaf" | "geldigTot">, dag: string): boolean => f.geldigVanaf <= dag && (!f.geldigTot || f.geldigTot > dag);

export interface KlantfeitenLezing {
  feiten: Klantfeit[];
  /** "ok", "tabel_ontbreekt" (migratie 129 niet gedraaid) of "fout" (een leesfout: dan ook een lege lijst). */
  status: "ok" | "tabel_ontbreekt" | "fout";
  /** Rijen die niet in hun vorm pasten (gelogd, niet gebruikt). */
  ongeldig: number;
}

/**
 * De geldige klantfeiten van een klant op `dag` (in een terugtest de peildatum). Zonder tabel: lege lijst en een
 * logregel; een leesfout ook (met een waarschuwing). Een ongeldige rij valt weg met een logregel.
 */
export async function leesKlantfeiten(supabase: SupabaseClient, clientId: string, dag: string): Promise<KlantfeitenLezing> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dag)) throw new Error(`leesKlantfeiten: dag moet JJJJ-MM-DD zijn, niet "${dag}"`);
  // Alleen wat op die dag geldt, al in de query: met de hele historie onder één limiet kon een lange reeks afgesloten
  // feiten de open feiten eruit drukken (review C-d, punt 14). geldtOp hieronder toetst het nog eens.
  const { data, error } = await supabase.from("klantfeiten")
    .select("id,client_id,soort,sleutel,waarde,bron,zekerheid,geldig_vanaf,geldig_tot")
    .eq("client_id", clientId).lte("geldig_vanaf", dag).or(`geldig_tot.is.null,geldig_tot.gt.${dag}`)
    .order("soort").order("sleutel").limit(KLANTFEITEN_LEESLIMIET);
  if (error) {
    if (ontbreektTabel(error)) {
      logger.info("[klantfeiten] tabel klantfeiten bestaat niet (migratie 129 niet gedraaid): geen klantfeiten", { clientId });
      return { feiten: [], status: "tabel_ontbreekt", ongeldig: 0 };
    }
    logger.warn("[klantfeiten] niet te lezen; de analyse gaat door zonder klantfeiten", { clientId, fout: error.message });
    return { feiten: [], status: "fout", ongeldig: 0 };
  }
  const feiten: Klantfeit[] = [];
  let ongeldig = 0;
  for (const r of (data ?? []) as Rij[]) {
    // De website en de concurrenten (migratie 144) leest alleen de website-analyse (lib/website/invoer.ts,
    // WEBSITE_KLANTFEIT_SOORTEN); ze horen niet op het feitenblad of in een prompt, en zijn hier dus geen ongeldig feit.
    if (r.soort === "website" || r.soort === "concurrent") continue;
    const f = klantfeitUitRij(r);
    if ("fout" in f) { ongeldig += 1; logger.warn("[klantfeiten] ongeldig feit overgeslagen", { clientId, fout: f.fout }); continue; }
    if (geldtOp(f, dag)) feiten.push(f);
  }
  return { feiten: sorteerKlantfeiten(feiten), status: "ok", ongeldig };
}

// ── Schrijven (scripts/klantfeiten/zet-feiten.ts) ───────────────────────────

/** Een rij voor de tabel klantfeiten (migratie 129), zoals het script hem invoegt. */
export interface KlantfeitRij {
  client_id: string;
  soort: KlantfeitSoort;
  sleutel: string;
  waarde: Record<string, unknown>;
  bron: KlantfeitBron;
  zekerheid: KlantfeitZekerheid;
  geldig_vanaf: string;
  geldig_tot: string | null;
  ingevoerd_door: string | null;
}

export interface KlantfeitenPlan {
  /** Nieuwe rijen: een nieuw feit, de nieuwe waarde van een bestaand, of een correctie op dezelfde dag. */
  toevoegen: KlantfeitRij[];
  /**
   * Open feiten die een nieuwe waarde krijgen: afgesloten op de geldig_vanaf van de nieuwe (`tot`), zodat de twee
   * elkaar niet overlappen, ook niet in een terugtest (review C-d, punt 9).
   */
  afsluiten: Array<{ id: string; soort: KlantfeitSoort; sleutel: string; tot: string }>;
  /** Een correctie op dezelfde dag als het open feit: dat feit wordt vervangen (geldig_tot > geldig_vanaf kan niet). */
  vervangen: Array<{ id: string; soort: KlantfeitSoort; sleutel: string }>;
  /** Feiten die al precies zo open staan: niets te doen. */
  ongewijzigd: Array<{ soort: KlantfeitSoort; sleutel: string }>;
  /** Een nieuw feit dat vóór het open feit begint: dan gebeurt er niets (het script stopt). */
  fouten: string[];
}

const vergelijkbaar = (f: Pick<Klantfeit, "waarde" | "bron" | "zekerheid" | "toelichting">) => JSON.stringify([f.waarde, f.bron, f.zekerheid, f.toelichting ?? null]);

/**
 * Wat het script moet doen: nieuwe feiten invoegen, een gewijzigd feit afsluiten op de dag dat het nieuwe begint en
 * het nieuwe invoegen, een correctie op dezelfde dag als vervanging, en een gelijk feit laten staan. Een nieuw feit dat
 * vóór het open feit begint, is een fout. Dezelfde regels als klantfeiten_zet (migratie 129), die het in één
 * transactie uitvoert; dit plan is wat het script vooraf toont en weigert. Zuiver.
 */
export function planKlantfeiten(nieuw: ReadonlyArray<{ feit: Klantfeit; rij: KlantfeitRij }>, bestaandOpen: readonly Klantfeit[]): KlantfeitenPlan {
  const plan: KlantfeitenPlan = { toevoegen: [], afsluiten: [], vervangen: [], ongewijzigd: [], fouten: [] };
  for (const { feit, rij } of nieuw) {
    const oud = bestaandOpen.find((b) => b.clientId === feit.clientId && b.waarde.soort === feit.waarde.soort && b.sleutel === feit.sleutel && !b.geldigTot);
    if (oud && vergelijkbaar(oud) === vergelijkbaar(feit)) { plan.ongewijzigd.push({ soort: rij.soort, sleutel: rij.sleutel }); continue; }
    if (oud && feit.geldigVanaf < oud.geldigVanaf) {
      plan.fouten.push(`${rij.soort}/${rij.sleutel}: begint op ${feit.geldigVanaf}, vóór het open feit van ${oud.geldigVanaf}`);
      continue;
    }
    if (oud && feit.geldigVanaf === oud.geldigVanaf) plan.vervangen.push({ id: oud.id, soort: rij.soort, sleutel: rij.sleutel });
    else if (oud) plan.afsluiten.push({ id: oud.id, soort: rij.soort, sleutel: rij.sleutel, tot: feit.geldigVanaf });
    plan.toevoegen.push(rij);
  }
  return plan;
}

/**
 * Een invoerbestand ({ client_id, feiten: [...] }) naar gecontroleerde rijen, of de fouten per feit. Een feit zonder
 * geldig_vanaf geldt vanaf `vandaag`. Niets half: één fout feit en het hele bestand wordt geweigerd.
 */
export function rijenUitInvoer(invoer: unknown, opts: { vandaag: string; door: string | null }): { rijen: Array<{ feit: Klantfeit; rij: KlantfeitRij }> } | { fouten: string[] } {
  const i = (invoer && typeof invoer === "object" ? invoer : {}) as Rij;
  const clientId = tekst(i.client_id);
  if (!clientId) return { fouten: ["client_id ontbreekt bovenaan het bestand"] };
  if (!Array.isArray(i.feiten) || i.feiten.length === 0) return { fouten: ["feiten moet een niet-lege lijst zijn"] };
  const fouten: string[] = [];
  const rijen: Array<{ feit: Klantfeit; rij: KlantfeitRij }> = [];
  const gezien = new Set<string>();
  i.feiten.forEach((ruw, n) => {
    const r: Rij = { ...(ruw as Rij), client_id: clientId, geldig_vanaf: (ruw as Rij)?.geldig_vanaf ?? opts.vandaag };
    const f = klantfeitUitRij(r);
    if ("fout" in f) { fouten.push(`feit ${n + 1}: ${f.fout}`); return; }
    const sleutel = `${f.waarde.soort}|${f.sleutel}`;
    if (gezien.has(sleutel)) { fouten.push(`feit ${n + 1}: ${sleutel} staat er twee keer in`); return; }
    gezien.add(sleutel);
    rijen.push({ feit: f, rij: { client_id: clientId, soort: f.waarde.soort, sleutel: f.sleutel, waarde: r.waarde as Rij, bron: f.bron, zekerheid: f.zekerheid, geldig_vanaf: f.geldigVanaf, geldig_tot: f.geldigTot, ingevoerd_door: opts.door } });
  });
  return fouten.length > 0 ? { fouten } : { rijen };
}

/** Vaste volgorde (soort zoals KLANTFEIT_SOORTEN, dan sleutel, dan geldig_vanaf): dezelfde feiten, dezelfde ids. */
export function sorteerKlantfeiten(feiten: readonly Klantfeit[]): Klantfeit[] {
  const rang = (f: Klantfeit) => KLANTFEIT_SOORTEN.indexOf(f.waarde.soort);
  return [...feiten].sort((a, b) => rang(a) - rang(b) || a.sleutel.localeCompare(b.sleutel) || a.geldigVanaf.localeCompare(b.geldigVanaf));
}

const BRON_TEKST: Record<KlantfeitBron, string> = { specialist: "volgens de specialist", klant: "volgens de klant", intake: "uit de intake" };
const KANAAL_TEKST: Record<Verkoopkanaal, string> = { online: "online", telefoon: "telefonisch", offerte: "op offerte", showroom: "in een showroom of winkel" };
const INGREEP_TEKST: Record<AfspraakIngreep, string> = {
  pauzeren: "pauzeren", afschalen: "afschalen", verwijderen: "verwijderen", samenvoegen: "samenvoegen", starten: "starten", opschalen: "opschalen", wijzigen: "wijzigen",
};
const of = (xs: readonly string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} of ${xs[xs.length - 1]}`);

/**
 * Het feit in één zin, ZONDER getallen (de marge en het doel staan als getal op het blad, met hun eigen id): de
 * cijferpoort toetst elk getal in de tekst, en een getal uit een tekstfeit heeft daar geen plek. De vrije velden zijn
 * daarom zonder cijfers (zonderCijfers in waardeUit); alleen de namen van een campagne of conversieactie kunnen een
 * cijfer hebben, zoals ze in Google Ads staan.
 */
export function klantfeitTekst(f: Klantfeit): string {
  const w = f.waarde;
  const bron = BRON_TEKST[f.bron];
  switch (w.soort) {
    case "verkoopkanaal":
      return w.volledig && w.kanalen.length === 1
        ? `verkoopt alleen ${KANAAL_TEKST[w.kanalen[0]]} (${bron}), niet ${of(VERKOOPKANALEN.filter((k) => !w.kanalen.includes(k)).map((k) => KANAAL_TEKST[k]))}`
        : `verkoopt ${w.kanalen.map((k) => KANAAL_TEKST[k]).join(", ")}${w.volledig ? " en niet via andere kanalen" : ""} (${bron})`;
    case "conversieactie_status": {
      const delen = [
        w.status === "verkeerd_ingesteld" ? `staat in Google Ads op "verkeerd ingesteld"` : w.status === "in_orde" ? "is in orde" : w.status === "inactief" ? "is inactief" : "",
        w.primair === true ? "telt primair mee" : w.primair === false ? "telt niet primair mee" : "",
      ].filter(Boolean);
      return `conversieactie "${w.actie}" ${delen.join(" en ")} (${bron})`;
    }
    case "meetinstelling":
      return `Enhanced Conversions staan ${w.aan ? "aan" : "niet aan"} (${bron})`;
    case "marge":
      return `de brutomarge is opgegeven (${bron}); de CPA-bandbreedte rekent met die marge`;
    case "doel":
      return `de klant heeft een ${w.metriek === "cpa" ? "CPA" : "ROAS"}-doel (${bron}); dat gaat voor de afgeleide CPA-bandbreedte`;
    case "verboden_actie":
      return `afspraak: "${w.campagne}" niet ${of(w.ingrepen.map((i) => INGREEP_TEKST[i]))}${w.tot ? ` tot ${w.tot}` : ""} (${bron})`;
    case "uitgestelde_actie":
      return `afspraak: ${w.onderwerp} ${INGREEP_TEKST[w.ingreep]} pas zodra ${w.voorwaarde}, niet eerder (${bron})`;
    case "opmerking":
      return `${w.tekst} (${bron})`;
  }
}

// ── Wat de diagnoselaag eruit haalt ─────────────────────────────────────────

/** Een afspraak over een ingreep: verboden (nooit, of tot iets) of uitgesteld (alleen "zodra ..."). */
export interface Afspraak {
  soort: "verboden" | "uitgesteld";
  /** De campagne (verboden, of een uitgestelde ingreep op één campagne); null: het onderwerp in het hele account. */
  campagne: string | null;
  /** Bij een uitgestelde actie: waar het over gaat ("Performance Max"). */
  onderwerp: string | null;
  ingrepen: AfspraakIngreep[];
  /** De voorwaarde ("de meetfix") of de termijn ("de nieuwe opzet staat"). */
  voorwaarde: string | null;
  /** Het id op het feitenblad ({KF4}). */
  klantfeitId: string;
  /** Vanaf wanneer de afspraak geldt (geldig_vanaf van het klantfeit); afwezig: onbekend. */
  geldigVanaf?: string;
}

/** Wat de diagnoselaag uit de klantfeiten haalt (diagnose.ts). Elk veld weggelaten of leeg is onbekend. */
export interface KlantfeitenVoorDiagnose {
  verkoopkanalen: { kanalen: Verkoopkanaal[]; volledig: boolean; id: string } | null;
  /** Conversieacties met de status "verkeerd ingesteld" die meetellen (niet primair: false; zekerheid niet laag), bij naam, met hun ids. */
  verkeerdIngesteld: Array<{ actie: string; id: string }>;
  /** Conversieacties die volgens een klantfeit primair tellen. */
  primair: Array<{ actie: string; id: string }>;
  enhancedConversions: { aan: boolean; id: string } | null;
  marge: { fractie: number; id: string } | null;
  doelen: Partial<Record<"cpa" | "roas", { waarde: number; id: string }>>;
  afspraken: Afspraak[];
}

/** Een klantfeit met zijn id op het blad (KF1, KF2, ...): feitenblad.ts kent de ids toe. */
export type KlantfeitMetId = Klantfeit & { bladId: string };

export function klantfeitenVoorDiagnose(feiten: readonly KlantfeitMetId[] | null | undefined): KlantfeitenVoorDiagnose {
  const uit: KlantfeitenVoorDiagnose = { verkoopkanalen: null, verkeerdIngesteld: [], primair: [], enhancedConversions: null, marge: null, doelen: {}, afspraken: [] };
  for (const f of feiten ?? []) {
    const w = f.waarde;
    if (w.soort === "verkoopkanaal") uit.verkoopkanalen = { kanalen: [...new Set([...(uit.verkoopkanalen?.kanalen ?? []), ...w.kanalen])], volledig: (uit.verkoopkanalen?.volledig ?? false) || w.volledig, id: uit.verkoopkanalen?.id ?? f.bladId };
    // "Verkeerd ingesteld" maakt de meting alleen rood als de actie meetelt (niet primair: false) en het feit zeker
    // genoeg is (niet laag): een secundaire actie die verkeerd staat, raakt de kolom Conversies niet (review C-d, punt 10).
    if (w.soort === "conversieactie_status" && w.status === "verkeerd_ingesteld" && w.primair !== false && f.zekerheid !== "laag") uit.verkeerdIngesteld.push({ actie: w.actie, id: f.bladId });
    if (w.soort === "conversieactie_status" && w.primair === true) uit.primair.push({ actie: w.actie, id: f.bladId });
    if (w.soort === "meetinstelling") uit.enhancedConversions = { aan: w.aan, id: f.bladId };
    if (w.soort === "marge") uit.marge = { fractie: w.fractie, id: f.bladId };
    if (w.soort === "doel") uit.doelen[w.metriek] = { waarde: w.waarde, id: f.bladId };
    if (w.soort === "verboden_actie") uit.afspraken.push({ soort: "verboden", campagne: w.campagne, onderwerp: null, ingrepen: w.ingrepen, voorwaarde: w.tot, klantfeitId: f.bladId, geldigVanaf: f.geldigVanaf });
    if (w.soort === "uitgestelde_actie") uit.afspraken.push({ soort: "uitgesteld", campagne: w.campagne, onderwerp: w.onderwerp, ingrepen: [w.ingreep], voorwaarde: w.voorwaarde, klantfeitId: f.bladId, geldigVanaf: f.geldigVanaf });
  }
  return uit;
}
