// Het merk op het klantrapport (PDF): het Ctrl PPC-merklogo, of met afgenomen white label het logo van
// het bureau. Gelezen op de server, zonder sessie, met de service-rol van de PDF-route.
//
// ── BESLUIT ─────────────────────────────────────────────────────────────────
//
// Eigenaar, 7 december 2026, letterlijk: "Bureau logo is white label, dit moet gekocht worden."
// White label is de betaalde module "Whitelabel Portal" (lib/marketing/modules.ts), per bureau
// agencies.whitelabel_actief (migratie 068), alleen te zetten door een platformbeheerder
// (app/api/admin/whitelabel/route.ts).
//
// ── DE REGEL ────────────────────────────────────────────────────────────────
//
// Het bureaulogo vervangt het merklogo als en alleen als:
//   1. de klant precies één bureau heeft (hieronder, HET BUREAU);
//   2. dat bureau whitelabel_actief === true heeft (null, ontbrekend of false = nee);
//   3. agency-logos/<bureau>/logo.png binnen RAPPORT_MERK_MS te downloaden is;
//   4. het bestand een geldig logo is: PNG of baseline/progressieve JPEG van 8 bits met 1 of 3 componenten,
//      kop EN lichaam heel (lib/branding/logo-kop.ts), hooguit MAX_BUREAULOGO_BYTES, de korte zijde
//      minstens MIN_BUREAULOGO_PX en de lange hooguit MAX_BUREAULOGO_PX.
// Anders precies het rapport van vóór deze wijziging (merklogo als het bestand er is, klantlogo zoals
// altijd); __rapport_pdf_golden_test.ts bewijst dat het dan gelijk is aan de golden.
//
// Met bureaulogo staat het op ALLE plekken van het merklogo (omslag, elke voet, elke scheiding: één
// prop, brandLogoUrl) en laat de omslag de standaardfoto weg (zie MERKTEKENS). De licentie
// (agencies.licentie) telt NIET: de code zet white label los van het pakket (de admin-route, /api/me,
// /api/agency/branding en migratie 068 kijken geen van allen naar de licentie). Ook
// client_settings.full_branding_enabled (migratie 101, de huisstijlkleur per klant die
// /api/branding/scope meeweegt) telt NIET: dat is geen white label. Deze module hergebruikt
// /api/branding/scope daarom bewust niet.
//
// ── HET BUREAU ──────────────────────────────────────────────────────────────
//
// Het schema geeft elke klant precies één bureau: accounts.client_id is unique en accounts.agency_id
// is not null (scripts/migrations/035_bureaus_en_accounts.sql). De gedeelde opzoeking daarvan is
// bureauVanKlant (lib/analysis/o2-targets-cost.ts, maybeSingle). Die gebruiken we hier NIET, om twee
// redenen: hij slikt een leesfout in als null (dan zou een storing niet als storing in het verslag
// staan), en hij cachet per proces. In plaats daarvan leest deze module alle accounts van de klant via
// bureausVanKlanten (lib/indeling/keuze-opslag.ts, ook gedeeld) en eist precies één bureau en geen
// account zonder bureau. Dat is de verdediging van dezelfde schemaregel, geen tweede begrip: de gevallen
// "meerdere bureaus" en "account zonder bureau" kunnen in de database niet voorkomen (live, 7 december
// 2026: 74 klanten, elk precies één bureau), en vallen hier terug op het merk, nooit op het logo van
// een ander bureau. NIET kiesBureau (kleinste id, "willekeurig maar vast"): dat is voor de indeling.
// Verschil met bureauVanKlant/branding/scope: twee accountrijen onder HETZELFDE bureau tellen hier als
// één eigenaar, daar als geen (maybeSingle geeft dan een fout). Ook dat sluit het schema uit.
//
// ── ALS HET LEZEN MISLUKT: OPEN, NIET DICHT ─────────────────────────────────
//
// Anders dan de indeling (rapport-indeling.ts valt dicht met een 503): een logo verbergt niets. Elke
// fout of time-out geeft het merk en een verslag met de reden; nooit een 503 of 500 om een logo.
//
// ── MERKTEKENS IN DE PDF (wat er gevonden is, 7 december 2026) ──────────────
//
//   - Het merklogo: alleen via brandLogoUrl (omslag 130x130, voet 70x70, scheiding 50x50). Het bestand
//     public/images/ctrl-ppc-logo.png staat niet in de repo (public/images bevat alleen cover-photo.jpg;
//     lib/branding/__brand_test.ts noemt dat een bekend gat), dus vandaag heeft het rapport GEEN
//     merklogo. Met white label vervangt het bureaulogo het op elke plek.
//   - Merktekst: geen. pdf-renderer.ts zet geen BRAND_NAME, geen "gemaakt met", geen merk in de voet;
//     de PDF-metadata zijn die van react-pdf (Producer/Creator), geen merknaam. De golden-test legt dat
//     vast op een echte render met bureaulogo.
//   - De standaard omslagfoto (public/images/cover-photo.jpg, als er geen coverImageUrl is): op het
//     scherm in die foto staat rechtsonder het logo en de naam van een bestaand bureau (zie docs/whitelabel-klantrapport.md).
//     Met white label zou dat bij de klant van een ander bureau komen. Daarom laat de omslag met
//     bureaulogo de standaardfoto weg en toont hij het blauwe vlak dat CoverPage al kende voor "geen
//     foto" (zonderStandaardOmslagfoto). Zonder white label blijft de foto: de golden verandert niet.
//   - Wel nog: het kleurenpalet (oranje accent, navy) van het merk. Geen logo of naam; open vraag.
//   - Het klantlogo (client-files/<klant>/logo.png) uploadt het bureau zelf, zonder white-label-toets.
//     Een bureau zonder white label kan daar zijn eigen logo neerzetten; de inhoud van een klantlogo is
//     niet te toetsen. Bekend, niet afgedwongen; besluit bij de eigenaar.
//
// ── VERSLAG ─────────────────────────────────────────────────────────────────
//
// leesRapportMerk geeft een MerkVerslag zonder bytes en zonder data-URI; de route zet het in
// generation_jobs.metadata.merk en logt (merkMeldingNodig) als een betalend bureau zijn logo niet krijgt;
// dan zet hij ook een zin in de gereed-melding van de voortgangskaart (merkMeldingVoorGebruiker), zodat
// wie op de PDF-knop drukt het ziet, ook bij een time-out (te_traag).
//
// Grenzen: MAX_BUREAULOGO_BYTES houdt de data-URI klein (hij gaat in elk PDF-proces mee); hij spaart
// GEEN download, want supabase-js geeft de Blob pas als hij helemaal binnen is. De downloadtijd begrenst
// RAPPORT_MERK_MS. MAX_BUREAULOGO_PX (en de uitpakgrens in logo-kop.ts) begrenst het geheugen: react-pdf
// pakt een PNG volledig uit.

import type { SupabaseClient } from "@supabase/supabase-js";
import { bureausVanKlanten } from "@/lib/indeling/keuze-opslag";
import { AGENCY_LOGO_BUCKET, agencyLogoPath } from "@/lib/branding/agency-logo";
import { controleerLogoLichaam, leesLogoKop } from "@/lib/branding/logo-kop";

export const MAX_BUREAULOGO_BYTES = 1024 * 1024;
export const MIN_BUREAULOGO_PX = 32;
export const MAX_BUREAULOGO_PX = 5000;
/** Het hele merk (accounts, agencies, download). Daarna het merklogo. */
export const RAPPORT_MERK_MS = 5000;

export type MerkReden =
  | "bureaulogo"                 // het bureaulogo staat erin
  | "geen_whitelabel"            // het bureau heeft white label niet (whitelabel_actief niet true)
  | "geen_bureau" | "meerdere_bureaus" | "account_zonder_bureau"
  | "bureaus_niet_te_lezen" | "whitelabel_niet_te_lezen"
  | "logo_ontbreekt" | "logo_niet_te_lezen" | "logo_te_groot" | "logo_geen_png_of_jpeg"
  | "logo_kop_ongeldig" | "logo_lichaam_kapot" | "logo_soort_niet_ondersteund"
  | "logo_te_klein" | "logo_te_groot_afmeting"
  | "te_traag";

export interface MerkVerslag {
  logo: "bureau" | "merk";
  reden: MerkReden;
  /** Het bureau van de klant, of null (geen eenduidig bureau, of niet gelezen). */
  bureau: string | null;
  /** null = niet gelezen (geen bureau, leesfout of te traag). */
  whitelabel: boolean | null;
  soort?: "png" | "jpeg"; breedte?: number; hoogte?: number; bytes?: number;
  /** Het bericht bij een lees- of downloadfout, of wat er aan het lichaam kapot is. */
  fout?: string;
}

export interface RapportMerk { bureauLogoUrl?: string; verslag: MerkVerslag }

type LogoOordeel =
  | { ok: true; soort: "png" | "jpeg"; breedte: number; hoogte: number; bytes: number }
  | { ok: false; reden: MerkReden; soort?: "png" | "jpeg"; breedte?: number; hoogte?: number; bytes: number; fout?: string };

/** Mag dit bestand als bureaulogo in de PDF? Zuiver. */
export function beoordeelBureauLogo(bytes: Uint8Array): LogoOordeel {
  const n = bytes.length;
  if (n === 0) return { ok: false, reden: "logo_kop_ongeldig", bytes: n };
  if (n > MAX_BUREAULOGO_BYTES) return { ok: false, reden: "logo_te_groot", bytes: n };
  const kop = leesLogoKop(bytes);
  if (!kop.ok) {
    const reden: MerkReden = kop.fout === "geen_png_of_jpeg" ? "logo_geen_png_of_jpeg" : kop.fout === "jpeg_soort_niet_ondersteund" ? "logo_soort_niet_ondersteund" : "logo_kop_ongeldig";
    return { ok: false, reden, bytes: n };
  }
  const maat = { soort: kop.soort, breedte: kop.breedte, hoogte: kop.hoogte, bytes: n };
  if (Math.min(kop.breedte, kop.hoogte) < MIN_BUREAULOGO_PX) return { ok: false, reden: "logo_te_klein", ...maat };
  if (Math.max(kop.breedte, kop.hoogte) > MAX_BUREAULOGO_PX) return { ok: false, reden: "logo_te_groot_afmeting", ...maat };
  const lichaam = controleerLogoLichaam(bytes, kop.soort);
  if (!lichaam.ok) return { ok: false, reden: "logo_lichaam_kapot", ...maat, fout: lichaam.detail };
  return { ok: true, ...maat };
}

/** Het bureau uit de lijst van bureausVanKlanten (zie de kop, HET BUREAU). Niet geexporteerd: het begrip "bureau van een klant" heeft zijn huis in bureauVanKlant. */
function eenduidigBureau(lijst: readonly (string | null)[] | undefined):
  { bureau: string } | { bureau: null; reden: "geen_bureau" | "meerdere_bureaus" | "account_zonder_bureau" } {
  const l = lijst ?? [];
  const echt = [...new Set(l.filter((b): b is string => typeof b === "string" && b.length > 0))];
  if (echt.length === 0) return { bureau: null, reden: "geen_bureau" };
  if (l.some((b) => !b)) return { bureau: null, reden: "account_zonder_bureau" };
  if (echt.length > 1) return { bureau: null, reden: "meerdere_bureaus" };
  return { bureau: echt[0] };
}

/** Het oordeel zonder `ok` (en zonder `reden`): wat er in het verslag mag. */
function zonderOk(o: LogoOordeel): Partial<MerkVerslag> & { bytes: number } {
  const kopie: Record<string, unknown> = { ...o };
  delete kopie.ok;
  delete kopie.reden;
  return kopie as Partial<MerkVerslag> & { bytes: number };
}

const ONTBREEKT = /not found|404|does not exist/i;
const bericht = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Wat de stappen al wisten, zodat een time-out het verslag niet leeg laat. */
interface Stand { bureau: string | null; whitelabel: boolean | null }

async function bouwMerk(db: SupabaseClient, clientId: string, stand: Stand): Promise<RapportMerk> {
  const merk = (reden: MerkReden, extra: Partial<MerkVerslag> = {}): RapportMerk =>
    ({ verslag: { logo: "merk", reden, bureau: stand.bureau, whitelabel: stand.whitelabel, ...extra } });

  let bureaus: Awaited<ReturnType<typeof bureausVanKlanten>>;
  try {
    bureaus = await bureausVanKlanten(db, [clientId]);
  } catch (e) {
    return merk("bureaus_niet_te_lezen", { fout: bericht(e) });
  }
  if (bureaus.error) return merk("bureaus_niet_te_lezen", { fout: bureaus.error });
  const eigenaar = eenduidigBureau(bureaus.bureaus.get(clientId));
  if (eigenaar.bureau === null) return merk(eigenaar.reden);
  stand.bureau = eigenaar.bureau;

  try {
    const { data, error } = await db.from("agencies").select("whitelabel_actief").eq("id", eigenaar.bureau).maybeSingle();
    if (error) return merk("whitelabel_niet_te_lezen", { fout: error.message });
    stand.whitelabel = (data as { whitelabel_actief?: unknown } | null)?.whitelabel_actief === true;
  } catch (e) {
    return merk("whitelabel_niet_te_lezen", { fout: bericht(e) });
  }
  // Geen white label: geen download. Een oud logo in de bucket (white label later uitgezet) telt niet.
  if (!stand.whitelabel) return merk("geen_whitelabel");

  let bytes: Uint8Array;
  try {
    const { data, error } = await db.storage.from(AGENCY_LOGO_BUCKET).download(agencyLogoPath(eigenaar.bureau));
    if (error) return merk(ONTBREEKT.test(error.message ?? "") ? "logo_ontbreekt" : "logo_niet_te_lezen", { fout: error.message });
    if (!data) return merk("logo_ontbreekt");
    bytes = new Uint8Array(await data.arrayBuffer());
  } catch (e) {
    return merk("logo_niet_te_lezen", { fout: bericht(e) });
  }

  const oordeel = beoordeelBureauLogo(bytes);
  if (!oordeel.ok) return merk(oordeel.reden, zonderOk(oordeel));
  const maat = zonderOk(oordeel);
  return {
    bureauLogoUrl: `data:image/${oordeel.soort};base64,${Buffer.from(bytes).toString("base64")}`,
    verslag: { logo: "bureau", reden: "bureaulogo", bureau: stand.bureau, whitelabel: true, ...maat },
  };
}

/**
 * Het merk op het rapport van deze klant: het bureaulogo als data-URI, of niets (dan het merklogo). Gooit
 * nooit (zie de kop: open, niet dicht).
 *
 * @param opties.wachtMs alleen voor de test.
 */
export async function leesRapportMerk(db: SupabaseClient, clientId: string, opties: { wachtMs?: number } = {}): Promise<RapportMerk> {
  const wachtMs = opties.wachtMs ?? RAPPORT_MERK_MS;
  const stand: Stand = { bureau: null, whitelabel: null };
  const werk = bouwMerk(db, clientId, stand)
    .catch((e): RapportMerk => ({ verslag: { logo: "merk", reden: "logo_niet_te_lezen", bureau: stand.bureau, whitelabel: stand.whitelabel, fout: bericht(e) } }));
  let klok: ReturnType<typeof setTimeout> | undefined;
  const teLaat = new Promise<RapportMerk>((los) => {
    klok = setTimeout(() => los({
      verslag: { logo: "merk", reden: "te_traag", bureau: stand.bureau, whitelabel: stand.whitelabel, fout: `meer dan ${wachtMs} ms` },
    }), wachtMs);
  });
  try {
    return await Promise.race([werk, teLaat]);
  } finally {
    clearTimeout(klok);
  }
}

/**
 * Moet de route dit melden? Ja als een bureau MET white label zijn logo niet krijgt (dat moet opvallen),
 * en bij elk geval dat volgens het schema niet kan of een storing is. Nee bij de normale gevallen: het
 * bureaulogo, geen white label, geen bureau.
 */
export function merkMeldingNodig(v: MerkVerslag): boolean {
  if (v.logo === "bureau") return false;
  if (v.whitelabel === true) return true;
  return ["meerdere_bureaus", "account_zonder_bureau", "bureaus_niet_te_lezen", "whitelabel_niet_te_lezen", "te_traag"].includes(v.reden);
}

/** Wat de gebruiker over elke reden hoort te weten: wat er mis is, en wat hij kan doen. */
const REDEN_VOOR_GEBRUIKER: Partial<Record<MerkReden, string>> = {
  logo_ontbreekt: "er staat geen bureaulogo. Upload er een onder Huisstijl",
  logo_niet_te_lezen: "het bureaulogo kon niet worden opgehaald. Maak het rapport opnieuw",
  te_traag: "het bureaulogo kwam niet op tijd binnen. Maak het rapport opnieuw",
  logo_te_groot: `het bureaulogo is groter dan ${MAX_BUREAULOGO_BYTES / (1024 * 1024)} MB. Upload een kleiner bestand`,
  logo_geen_png_of_jpeg: "het bureaulogo is geen PNG of JPEG. Upload een PNG of JPEG",
  logo_kop_ongeldig: "het bureaulogo is geen leesbaar beeld. Upload het opnieuw als PNG of JPEG",
  logo_lichaam_kapot: "het bureaulogo is beschadigd. Upload het opnieuw",
  logo_soort_niet_ondersteund: "deze soort JPEG kan niet in een PDF (bijvoorbeeld CMYK of 12 bits). Upload een PNG of een gewone JPEG",
  logo_te_klein: `het bureaulogo is kleiner dan ${MIN_BUREAULOGO_PX} x ${MIN_BUREAULOGO_PX} pixels. Upload een groter logo`,
  logo_te_groot_afmeting: `het bureaulogo is groter dan ${MAX_BUREAULOGO_PX} pixels. Upload een kleiner logo`,
};

/**
 * De zin voor de voortgangsmelding van de PDF (de kaart onder de PDF-knop), of null. Alleen als het bureau
 * white label heeft (whitelabel === true) en het rapport toch het merk kreeg: anders gaat een rapport zonder
 * bureaulogo naar de klant van een betalend bureau, en staat dat alleen in de serverlog. Zonder
 * white label, of als niet vaststaat of het bureau white label heeft (whitelabel null), geen zin: dan is
 * het merk de bedoeling, of weten we niet dat het fout is.
 */
export function merkMeldingVoorGebruiker(v: MerkVerslag): string | null {
  if (v.logo === "bureau" || v.whitelabel !== true) return null;
  const wat = REDEN_VOOR_GEBRUIKER[v.reden] ?? "het bureaulogo kon niet worden gebruikt. Maak het rapport opnieuw";
  return `Let op: uw bureaulogo staat niet in deze PDF: ${wat}.`;
}
