// ============================================================================
// WELK DASHBOARDSJABLOON BIJ EEN KLANT PAST: HET VOORSTEL
// ============================================================================
//
// Zuiver: geen database, geen browser. Dezelfde regels draaien in drie plekken die het met elkaar
// eens moeten zijn: de voorstelbalk op het Overzicht, de bulklijst "Indelingen" in het beheer en
// de proefmeting (scripts/meet-sjabloonvoorstel.ts). Stonden de regels in elk van die drie, dan
// liep de balk vroeg of laat uit de pas met de lijst waar het bureau ze net had nagelopen.
//
// ── WAAROM HIER, NAAST segment.ts ───────────────────────────────────────────
//
// Het voorstel is een afgeleide van dezelfde segmentatie (bedrijfsmodel, niche, de oude sector)
// die de benchmarks voedt. Hoe beter die gevuld is, hoe minder klanten in Standaard vallen; de
// proefmeting laat dat per regel zien. Wie de niches uitbreidt, hoort dit bestand ernaast te zien.
//
// ── DE VOLGORDE IS DE REGEL ─────────────────────────────────────────────────
//
// De eerste regel die raakt, wint (ontwerp sectie 4, met de twee bijstellingen van de eigenaar
// van 6 december 2026):
//   1. de opgeslagen keuze van de klant;  2. de bureaustandaard;  3. Beurs;
//   4a. E-commerce op een HARD webshopsignaal (Merchant Center-account, sector ecommerce_*);
//   4b. E-commerce op omzet of een orderwaarde-segment, maar NIET bij een lokale niche;
//   5. Leadgen B2B;  6. Lokaal, alleen bij een lokale niche of sector;  7. Standaard.
// Beurs gaat vóór B2B omdat een beursorganisator bijna altijd ook B2B is, en dan is de aanloop
// naar de editie wat het scherm moet tonen. E-commerce gaat vóór B2B omdat een B2B-webshop op
// omzet stuurt, niet op leads.
//
// WAAROM LOKAAL VÓÓR DE OMZETREGEL. Een fysiotherapeut of een garage met een paar online
// boekingen met waarde heeft "omzet", maar stuurt op aanvragen uit de buurt; als E-commerce zag hij
// ROAS en orderwaarde. Omzet is daar een bijvangst van de meting, geen webshop. Alleen een signaal
// dat er echt een winkel is (een productfeed in Merchant Center, of de sector die het bureau zelf als
// e-commerce vastlegde) gaat dan nog voor.
//
// WAAROM LOKAAL ALLEEN BIJ EEN LOKALE NICHE. Eerst werd elke B2C-klant zonder omzet met een niche
// Lokaal, ook "mode" of "opleidingen": dat zijn landelijke aanbieders, en het sjabloon met Wat nu,
// pacing en aanvragen uit de buurt past daar niet. Die worden Standaard, met de reden erbij.
//
// Management komt nooit uit de regels: dat is een bewuste keuze voor het klantrapport en de
// directeur, niet iets wat uit de data volgt.

import { uitOudeSector, vindNiche, type Bedrijfsmodel } from "./segment";
import { resolveChannelConversionConfig, type ChannelConversionChannel } from "@/lib/analysis/channel-conversion-config";

export const SJABLOON_IDS = ["standaard", "ecommerce", "leadgen_b2b", "lokaal", "beurs", "management"] as const;
export type SjabloonId = (typeof SJABLOON_IDS)[number];

export const SJABLOON_LABEL: Record<SjabloonId, string> = {
  standaard: "Standaard",
  ecommerce: "E-commerce",
  leadgen_b2b: "Leadgen B2B",
  lokaal: "Lokaal",
  beurs: "Beurs",
  management: "Management",
};

export function isSjabloonId(v: unknown): v is SjabloonId {
  return typeof v === "string" && (SJABLOON_IDS as readonly string[]).includes(v);
}

/**
 * De niches die als "lokaal" tellen. Een lijst en geen groep uit NICHES: "Retail" bevat ook mode
 * en elektronica, en een webshop in mode is geen lokale winkel. Vergeleken via vindNiche, dus ook
 * in de opgeslagen schrijfwijze met een streepje ("diensten-lokaal").
 */
export const LOKALE_NICHES: ReadonlySet<string> = new Set([
  "diensten_lokaal", "retail_lokaal", "fysiotherapie", "tandheelkunde", "zorg_overig",
  "horeca", "bouw_installatie", "automotive",
]);

/** Oude sectorwaarden die op zichzelf al lokaal zijn (de rest loopt via uitOudeSector naar een niche). */
const LOKALE_SECTOREN: ReadonlySet<string> = new Set(["leadgen_generiek", "retail_local"]);

/** Vanaf welk aandeel van de kosten omzet "echte" omzet is. Daaronder is het een bijvangst
 *  (een paar webshopverkopen naast leads), en dan stuurt niemand op ROAS. */
export const OMZET_DREMPEL_VAN_KOSTEN = 0.2;

export interface VoorstelInvoer {
  /** Regel 1: wat het bureau voor deze klant koos. */
  gekozen?: SjabloonId | null;
  /** Regel 2: de bureaustandaard. Bestaat nog niet (fase 5); de plek staat klaar. */
  bureaustandaard?: SjabloonId | null;
  /** Regel 3: de eerstvolgende editie, of null als er geen aankomt. */
  aankomendeBeurs?: { naam: string; datum: string } | null;
  /** Over de laatste twaalf maanden, alle kanalen. Null: onbekend (dan raakt de omzetregel niet). */
  omzet12m: number | null;
  kosten12m: number | null;
  merchantAccountId?: string | null;
  sector?: string | null;
  aovSegment?: string | null;
  bedrijfsmodel?: string | null;
  niche?: string | null;
  /** LinkedIn levert data EN de conversieselectie van LinkedIn telt de lead-formulieren mee. */
  linkedinLeadsTellen?: boolean;
}

/** Welke regel raakte. "keuze" en "bureau" zijn geen afleiding maar een besluit. */
export type VoorstelBron = "keuze" | "bureau" | "regel";

export interface Voorstel {
  sjabloon: SjabloonId;
  /** Eén regel, zonder hoofdletter aan het begin: hij staat achter "omdat". */
  reden: string;
  bron: VoorstelBron;
}

const leeg = (s: string | null | undefined): boolean => !s || !s.trim();

/** Het bedrijfsmodel: ingevuld, anders wat bij de niche hoort. Null als geen van beide het zegt. */
export function effectiefModel(inv: Pick<VoorstelInvoer, "bedrijfsmodel" | "niche">): { model: Bedrijfsmodel | null; viaNiche: boolean } {
  if (inv.bedrijfsmodel === "b2b" || inv.bedrijfsmodel === "b2c") return { model: inv.bedrijfsmodel, viaNiche: false };
  const n = vindNiche(inv.niche);
  return { model: n?.model ?? null, viaNiche: !!n?.model };
}

const nicheNaam = (waarde: string): string => vindNiche(waarde)?.label.toLowerCase() ?? waarde;

/**
 * De lokale niche van deze klant, in de vorm van de vaste lijst, of null. De ingevulde niche, en
 * anders wat de oude sector zegt ("fysiotherapie" als sector is net zo lokaal als als niche).
 */
export function lokaleNiche(inv: Pick<VoorstelInvoer, "niche" | "sector">): string | null {
  const niche = vindNiche(inv.niche)?.waarde ?? vindNiche(uitOudeSector(inv.sector ?? "").niche)?.waarde ?? null;
  return niche && LOKALE_NICHES.has(niche) ? niche : null;
}

const veelvoud = (v: number): string =>
  new Intl.NumberFormat("nl-NL", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v);

/**
 * Of deze klant in leads denkt. Los van het sjabloon, omdat de kanaaltaal van Beurs en Management
 * ervan afhangt: een beursorganisator die op LinkedIn-leads stuurt, wil "Leads" lezen, een
 * consumentenbeurs "Conversies".
 */
export function heeftLeadSignaal(inv: VoorstelInvoer): boolean {
  return effectiefModel(inv).model === "b2b" || !!inv.linkedinLeadsTellen || /^b2b_/.test(inv.sector ?? "");
}

/** De regels 3 tot en met 7, zonder de opgeslagen keuze en de bureaustandaard. */
function uitRegels(inv: VoorstelInvoer): Voorstel {
  const regel = (sjabloon: SjabloonId, reden: string): Voorstel => ({ sjabloon, reden, bron: "regel" });

  if (inv.aankomendeBeurs) {
    return regel("beurs", `er staat een beurs gepland (${inv.aankomendeBeurs.naam}, ${inv.aankomendeBeurs.datum})`);
  }

  const omzet = inv.omzet12m ?? 0;
  const kosten = inv.kosten12m ?? 0;
  const sector = inv.sector ?? "";
  // 4a. De harde webshopsignalen: die gaan ook voor een lokale niche (een lokale winkel met een
  // productfeed verkoopt online).
  if (!leeg(inv.merchantAccountId)) return regel("ecommerce", "er is een Merchant Center-account gekoppeld");
  if (/^ecommerce_/.test(sector)) return regel("ecommerce", "de sector is e-commerce");

  const lokaal = lokaleNiche(inv);
  // 4b. Omzet en een orderwaarde-segment zijn zachte signalen: bij een lokale niche wint Lokaal.
  if (!lokaal && omzet > 0 && omzet >= OMZET_DREMPEL_VAN_KOSTEN * kosten) {
    return regel("ecommerce", kosten > 0 ? `omzet ${veelvoud(omzet / kosten)}× de kosten (12 mnd)` : "er is omzet gemeten (12 mnd)");
  }
  if (!lokaal && !leeg(inv.aovSegment)) return regel("ecommerce", "er is een orderwaarde-segment ingevuld");

  const { model, viaNiche } = effectiefModel(inv);
  if (model === "b2b") return regel("leadgen_b2b", viaNiche ? `de niche ${nicheNaam(inv.niche!)} is B2B` : "het bedrijfsmodel is B2B");
  if (inv.linkedinLeadsTellen) return regel("leadgen_b2b", "LinkedIn-leads tellen mee");
  if (/^b2b_/.test(sector)) return regel("leadgen_b2b", "de sector is B2B");

  if (lokaal) return regel("lokaal", `lokale niche (${nicheNaam(lokaal)})`);
  if (LOKALE_SECTOREN.has(sector)) return regel("lokaal", "de sector is lokaal");

  return regel("standaard", standaardReden(inv, model, omzet));
}

/** Waarom Standaard: wat er ontbreekt, zodat de bulklijst zegt wat je moet invullen. */
function standaardReden(inv: VoorstelInvoer, model: Bedrijfsmodel | null, omzet: number): string {
  if (inv.omzet12m === null) return "nog geen cijfers over 12 maanden";
  const delen: string[] = [];
  if (model === null) delen.push("geen bedrijfsmodel");
  else if (model === "b2c") delen.push("B2C");
  if (leeg(inv.niche) && leeg(inv.sector)) delen.push("geen niche");
  // Een niche die er staat maar niet lokaal is: zeg dat, anders leest "B2C, geen omzet" alsof de
  // niche niet was ingevuld. Bewust geen Lokaal (zie de kop).
  else if (!leeg(inv.niche)) delen.push(`niche ${nicheNaam(inv.niche!)} is niet lokaal`);
  delen.push(omzet > 0 ? "omzet onder 20% van de kosten" : "geen omzet");
  return delen.join(", ");
}

/** Het voorstel: de eerste regel die raakt. */
export function stelSjabloonVoor(inv: VoorstelInvoer): Voorstel {
  if (inv.gekozen) return { sjabloon: inv.gekozen, reden: "eerder gekozen", bron: "keuze" };
  if (inv.bureaustandaard) return { sjabloon: inv.bureaustandaard, reden: "bureaustandaard", bron: "bureau" };
  return uitRegels(inv);
}

/** Het voorstel uit de regels alleen, alsof er nog niets gekozen is. Voor de bulklijst: daar
 *  staan de keuze en het voorstel naast elkaar, juist om te zien waar ze verschillen. */
export function voorstelUitRegels(inv: VoorstelInvoer): Voorstel {
  return uitRegels(inv);
}

/** De telling per sjabloon, in de vaste volgorde, met nullen erbij: de samenvatting van de
 *  bulklijst telt altijd op tot het werkelijke aantal klanten. */
export function telPerSjabloon(sjablonen: readonly SjabloonId[]): Array<{ sjabloon: SjabloonId; aantal: number }> {
  return SJABLOON_IDS.map((s) => ({ sjabloon: s, aantal: sjablonen.filter((x) => x === s).length }));
}

// ── De invoer uit de bronnen ────────────────────────────────────────────────

/** De velden uit client_settings die het voorstel leest. Zelf getypt: de browser- en de serverlezer
 *  hebben elk een eigen rijtype, en dit bestand hoort geen Supabase-client mee te slepen. */
export interface VoorstelInstellingen {
  bedrijfsmodel?: string | null;
  niche?: string | null;
  sector?: string | null;
  aov_segment?: string | null;
  merchant_account_id?: string | null;
  rai_events?: unknown;
  channel_conversion_config?: unknown;
}

/** Of de lead-formulieren van LinkedIn meetellen. Via dezelfde normalisatie als elke andere lezer
 *  van de selectie (resolveChannelConversionConfig): een eigen lezing filterde niet op toegestane
 *  velden, en dan telde een selectie met alleen ongeldige velden als "geen leads" terwijl de rest van
 *  de app dan op de standaard terugvalt, mét de lead-formulieren. */
export function linkedinTeltLeads(config: unknown): boolean {
  const opgeslagen = config && typeof config === "object" ? (config as Partial<Record<ChannelConversionChannel, unknown>>) : null;
  return resolveChannelConversionConfig(opgeslagen).linkedin_ads.includes("one_click_leads");
}

/** De eerste dag van de maand, elf maanden voor die van vandaag: twaalf maanden inclusief de lopende.
 *  Hier en niet in voorstel-bronnen.ts: het Overzicht in de browser rekent het LinkedIn-signaal met
 *  hetzelfde venster als de bulklijst, en dit bestand trekt geen databasecode mee. */
export function beginTwaalfMaanden(vandaag: string): string {
  const [j, m] = vandaag.split("-").map(Number);
  const index = j * 12 + (m - 1) - 11;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`;
}

/**
 * Het LinkedIn-signaal op het Overzicht, met dezelfde definitie als de bulklijst (bouwVoorstelRijen):
 * kosten groter dan 0 op LinkedIn in de twaalf maanden vanaf beginTwaalfMaanden. "Het kanaal heeft
 * rijen" was ruimer (ook rijen van jaren terug), en dan stond een klant op het Overzicht als Leadgen
 * B2B en in de bulklijst als Standaard.
 *
 * @param reeksen perKanaal van de blended route (maand als "YYYY-MM"); null = niet geladen of een fout,
 *                dan geen signaal, net als een klant zonder LinkedIn-rij in de bulklijst.
 */
export function linkedinUitgavenTwaalfMaanden(
  reeksen: ReadonlyArray<{ kanaal: string; maanden: ReadonlyArray<{ month: string; adSpend: number }> }> | null,
  vandaag: string,
): boolean {
  const vanaf = beginTwaalfMaanden(vandaag).slice(0, 7);
  return (reeksen ?? []).some((r) => r.kanaal === "linkedin" && r.maanden.some((m) => m.month.slice(0, 7) >= vanaf && (m.adSpend || 0) > 0));
}

export interface BeursEditie { naam: string; datum: string }

/**
 * De bronnen naar de invoer. `aankomendeBeurs` geeft de aanroeper zelf (met selectUpcomingEdition
 * uit lib/fair/fair-weeks.ts): de cadansregels staan daar, en dit bestand blijft zonder datumlogica.
 */
export function voorstelInvoerUitBronnen(b: {
  instellingen: VoorstelInstellingen | null;
  omzet12m: number | null;
  kosten12m: number | null;
  heeftLinkedIn: boolean;
  aankomendeBeurs: BeursEditie | null;
  gekozen?: SjabloonId | null;
  bureaustandaard?: SjabloonId | null;
}): VoorstelInvoer {
  const s = b.instellingen ?? {};
  return {
    gekozen: b.gekozen ?? null,
    bureaustandaard: b.bureaustandaard ?? null,
    aankomendeBeurs: b.aankomendeBeurs,
    omzet12m: b.omzet12m,
    kosten12m: b.kosten12m,
    merchantAccountId: s.merchant_account_id ?? null,
    sector: s.sector ?? null,
    aovSegment: s.aov_segment ?? null,
    bedrijfsmodel: s.bedrijfsmodel ?? null,
    niche: s.niche ?? null,
    linkedinLeadsTellen: b.heeftLinkedIn && linkedinTeltLeads(s.channel_conversion_config),
  };
}
