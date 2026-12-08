// =====================================================================
// De juridische documenten lezen en beslissen of ze publiceerbaar zijn. De ENIGE plek die
// docs/juridisch/*.md leest (de pagina's /privacy en /voorwaarden, de footer en de sitemap vragen het
// hier). Uitleg en besluiten: docs/juridische-paginas.md.
//
// Publiceerbaar = de bron is leesbaar, na het invullen staat er geen enkele plaatshouder meer in, geen
// enkele ingevulde waarde is ongeldig en er is geen link naar een .md die de site niet kent. De
// voorwaarden daarnaast alleen als het privacystatement publiceerbaar is (artikel 10 linkt ernaar).
// Niet publiceerbaar = 404 op de pagina, geen footerlink, niet in de sitemap.
//
// Geen geheugen: de bron verandert niet binnen een deploy, en zonder memo werkt `next dev` na een
// wijziging aan de .md meteen. Elke leesfout is "niet publiceerbaar", nooit een gecrashte pagina of
// layout. Dit bestand importeert node:fs: alleen op de server te gebruiken.
// =====================================================================

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MetadataRoute } from "next";
import {
  BEDRIJF, PRIVACY, SUPABASE_REGIO, VOORWAARDEN,
  type Bedrijfsgegevens, type PrivacyGegevens, type VoorwaardenGegevens,
} from "./bedrijfsgegevens";
import { SLOT_PRIVACY, SLOT_VOORWAARDEN, vindInterneMdLinks, vulPrivacyIn, vulVoorwaardenIn, type Invulling } from "./plaatshouders";

export const PRIVACY_BRON = "docs/juridisch/privacy-statement.md";
export const VOORWAARDEN_BRON = "docs/juridisch/algemene-voorwaarden.md";

export interface JuridischDocument {
  publiceerbaar: boolean;
  /** De ingevulde markdown ("" als de bron onleesbaar is). */
  markdown: string;
  overgebleven: string[];
  ongeldig: string[];
  /** Velden die publicatie tegenhouden (leeg, ongeldig of niet bevestigd). */
  ontbrekend: string[];
  /**
   * Open punten in de TEKST die publicatie tegenhouden (OPEN_VRAGEN met `blokkeert`), los van de reden
   * en ook als er nog plaatshouders zijn: het invullen van lib/juridisch/bedrijfsgegevens.ts lost ze
   * niet op, alleen een wijziging in de .md. Het statusscript noemt ze daarom altijd.
   */
  tekstwijzigingNodig: string[];
  reden: string | null;
}

export type Lezer = (pad: string) => string;

export interface Opties {
  lees?: Lezer;
  bedrijf?: Bedrijfsgegevens;
  privacy?: PrivacyGegevens;
  voorwaarden?: VoorwaardenGegevens;
}

const standaardLezer: Lezer = (pad) => readFileSync(join(process.cwd(), pad), "utf8");

function onleesbaar(e: unknown): JuridischDocument {
  const melding = e instanceof Error ? e.message : String(e);
  return { publiceerbaar: false, markdown: "", overgebleven: [], ongeldig: [], ontbrekend: [], tekstwijzigingNodig: [], reden: `bron onleesbaar: ${melding}` };
}

function beoordeel(inv: Invulling, extra: string[] = [], tekstwijzigingNodig: string[] = []): JuridischDocument {
  const links = vindInterneMdLinks(inv.tekst);
  let reden: string | null = null;
  if (inv.overgebleven.length > 0) reden = `${inv.overgebleven.length} plaatshouders over: ${inv.overgebleven.map((p) => (p.length > 60 ? `${p.slice(0, 57)}...` : p)).join(", ")}`;
  else if (inv.ongeldig.length > 0) reden = `ongeldig: ${inv.ongeldig.join("; ")}`;
  else if (links.length > 0) reden = `interne link: ${links.join(", ")}`;
  else if (extra.length > 0) reden = extra[0];
  else if (tekstwijzigingNodig.length > 0) reden = tekstwijzigingNodig[0];
  return {
    publiceerbaar: reden === null,
    markdown: inv.tekst,
    overgebleven: inv.overgebleven,
    ongeldig: inv.ongeldig,
    ontbrekend: inv.ontbrekend,
    tekstwijzigingNodig,
    reden,
  };
}

/**
 * Staat het open punt in de tekst? Met `patroon` wordt op de WOORDEN gezocht, niet op de opmaak: een
 * uitgelijnde tabelcel ("te bevestigen   |") of een rij zonder slotpipe (mag in GFM) telt ook. De
 * slotnotities worden eerst weggehaald: die zijn een plaatshouder en houden publicatie al tegen, en ze
 * staan altijd in de bron (de code haalt ze weg, niet de jurist), dus zouden het punt anders nooit
 * laten vervallen.
 */
export function staatOpenPuntInTekst(v: OpenVraag, tekst: string): boolean {
  if (!v.fragment) return false;
  const zonderSlot = tekst.split(SLOT_PRIVACY).join("").split(SLOT_VOORWAARDEN).join("");
  return v.patroon ? v.patroon.test(zonderSlot) : zonderSlot.includes(v.fragment);
}

/**
 * Open punten met `blokkeert` die nog in de ingevulde tekst staan: tekst die zichtbaar onaf is maar geen
 * plaatshouder volgens de definitie (kleine letters). Zolang hij er staat, gaat het document niet live,
 * ook niet met openPuntenBevestigd.
 */
function blokkerendeOpenPunten(pad: string, tekst: string): string[] {
  return OPEN_VRAGEN
    .filter((v) => v.blokkeert && v.bron === pad && staatOpenPuntInTekst(v, tekst))
    .map((v) => `tekstwijziging nodig in ${pad} ("${v.fragment}"; bedrijfsgegevens invullen lost dit niet op): ${v.vraag}`);
}

export function leesPrivacyStatement(opties: Opties = {}): JuridischDocument {
  let bron: string;
  try { bron = (opties.lees ?? standaardLezer)(PRIVACY_BRON); } catch (e) { return onleesbaar(e); }
  const inv = vulPrivacyIn(bron, opties.bedrijf ?? BEDRIJF, opties.privacy ?? PRIVACY, SUPABASE_REGIO);
  return beoordeel(inv, [], blokkerendeOpenPunten(PRIVACY_BRON, inv.tekst));
}

function beoordeelVoorwaarden(opties: Opties, privacyPubliceerbaar: boolean): JuridischDocument {
  let bron: string;
  try { bron = (opties.lees ?? standaardLezer)(VOORWAARDEN_BRON); } catch (e) { return onleesbaar(e); }
  const b = opties.bedrijf ?? BEDRIJF;
  const extra: string[] = [];
  // Een eenmanszaak heeft geen statutaire zetel; de jurist haalt "statutair" in de bron weg.
  if (b.rechtsvorm === "eenmanszaak" && bron.includes("statutair gevestigd")) {
    extra.push("rechtsvorm eenmanszaak met \"statutair gevestigd\" in de bron; een eenmanszaak heeft geen statutaire zetel");
  }
  if (!privacyPubliceerbaar) extra.push("privacy statement niet publiceerbaar; artikel 10 linkt ernaar");
  const inv = vulVoorwaardenIn(bron, b, opties.voorwaarden ?? VOORWAARDEN);
  return beoordeel(inv, extra, blokkerendeOpenPunten(VOORWAARDEN_BRON, inv.tekst));
}

export function leesAlgemeneVoorwaarden(opties: Opties = {}): JuridischDocument {
  return beoordeelVoorwaarden(opties, leesPrivacyStatement(opties).publiceerbaar);
}

/** Welke juridische pagina's live mogen: footer en sitemap vragen het hier. Gooit nooit. */
export function juridischePublicatie(opties: Opties = {}): { privacy: boolean; voorwaarden: boolean } {
  try {
    const privacy = leesPrivacyStatement(opties).publiceerbaar;
    return { privacy, voorwaarden: beoordeelVoorwaarden(opties, privacy).publiceerbaar };
  } catch {
    return { privacy: false, voorwaarden: false };
  }
}

/** De sitemapregels voor de juridische pagina's, alleen voor wat publiceerbaar is. */
export function juridischeSitemapRegels(publicatie: { privacy: boolean; voorwaarden: boolean }, basis: string): MetadataRoute.Sitemap {
  const regels: MetadataRoute.Sitemap = [];
  if (publicatie.privacy) regels.push({ url: `${basis}/privacy`, changeFrequency: "yearly", priority: 0.3 });
  if (publicatie.voorwaarden) regels.push({ url: `${basis}/voorwaarden`, changeFrequency: "yearly", priority: 0.3 });
  return regels;
}

/**
 * Bekende open punten in de TEKST (niet in de gegevens), voor de eigenaar en de jurist. De code
 * herschrijft de juridische tekst niet; deze passages worden in docs/juridisch/*.md aangepast voordat
 * openPuntenBevestigd op true gaat. `fragment` is letterlijke tekst uit de bron: zolang die er staat,
 * noemt scripts/juridisch-status.ts het punt. Zonder fragment is het een vraag die altijd blijft
 * staan tot hij hier weg gaat. Vastgesteld op 8 december 2026 tegen de code.
 *
 * `blokkeert`: zolang het fragment in de (ingevulde) tekst staat, is het document NIET publiceerbaar,
 * ook met openPuntenBevestigd. Voor tekst die de lezer als onaf ziet ("te bevestigen" in een tabelcel)
 * maar die geen plaatshouder is. De andere punten zijn inhoudelijk verouderd, niet zichtbaar onaf: die
 * bewaakt de eigenaar met openPuntenBevestigd en scripts/juridisch-status.ts.
 * OPEN BESLUIT VAN DE EIGENAAR (docs/juridische-paginas.md): `blokkeert` is strenger dan de bouwspec
 * (die kende alleen plaatshouders, ongeldige waarden en interne links). Gevolg: /privacy gaat pas live
 * na een tekstwijziging in de .md, niet alleen na het invullen van de gegevens. Weghalen van `blokkeert`
 * hieronder draait dat terug.
 *
 * `patroon`: zoek op dit patroon in plaats van letterlijk op `fragment` (dat dan alleen de weergave is).
 */
export interface OpenVraag { bron: string; fragment?: string; patroon?: RegExp; vraag: string; blokkeert?: true }

export const OPEN_VRAGEN: OpenVraag[] = [
  {
    bron: PRIVACY_BRON,
    fragment: "wordt gefaseerd geactiveerd",
    vraag: "Sectie 7, Verplichte authenticatie: de toegangscontrole staat sinds december 2026 altijd aan (lib/auth/afdwingen.ts); \"gefaseerd geactiveerd\" klopt niet meer.",
  },
  {
    bron: PRIVACY_BRON,
    fragment: "Google Ads, Meta (Facebook/Instagram) Ads en LinkedIn Ads",
    vraag: "Secties 2.2, 3 en 5 noemen alleen Google, Meta en LinkedIn als bron; Microsoft Advertising wordt ook gesynchroniseerd (lib/microsoft/sync.ts, docs/subverwerkers.md).",
  },
  {
    bron: PRIVACY_BRON,
    fragment: "afhankelijk van de taak, onder meer aanbieders van",
    vraag: "Secties 2.3 en 5 noemen modelaanbieders die niet meer overeenkomen met lib/analysis/model-registratie.ts (de terugval en het beslismodel ontbreken, een genoemde aanbieder draait niet meer). Leg de opsomming opnieuw tegen de registratie en docs/subverwerkers.md.",
  },
  {
    bron: PRIVACY_BRON,
    fragment: "te bevestigen",
    patroon: /\bte\s+bevestigen\b/i,
    vraag: "Sectie 5, rijen OpenRouter en modelaanbieders: \"te bevestigen\" staat als gewone tekst in de tabel. Geen plaatshouder, maar zichtbaar onaf: /privacy blijft een 404 tot de jurist beide cellen in de .md heeft afgemaakt.",
    blokkeert: true,
  },
  {
    bron: PRIVACY_BRON,
    fragment: "steeds via het Platform en de website raadpleegbaar",
    vraag: "Sectie 10: de link staat in de footer van de website, niet in het ingelogde product (app/(app)). Een link in de app toevoegen, of de zin aanpassen.",
  },
  {
    bron: VOORWAARDEN_BRON,
    fragment: "statutair gevestigd",
    vraag: "Aanhef: \"statutair gevestigd\" past alleen bij een B.V.; bij een eenmanszaak of V.O.F. haalt de jurist \"statutair\" weg (bij eenmanszaak blokkeert de code publicatie).",
  },
  {
    bron: VOORWAARDEN_BRON,
    fragment: "met een absoluut maximum van €",
    vraag: "Artikel 13 lid 1: het maximumbedrag is verplicht zolang deze bijzin er staat. Geen maximum: de jurist haalt de bijzin weg (zie de kop van lib/juridisch/bedrijfsgegevens.ts).",
  },
];

/** De open vragen die nog gelden: zonder fragment altijd, met fragment zolang het in de bron staat. */
export function geldendeOpenVragen(lees: Lezer = standaardLezer): { bron: string; vraag: string }[] {
  const cache = new Map<string, string>();
  const bron = (pad: string) => {
    if (!cache.has(pad)) { try { cache.set(pad, lees(pad)); } catch { cache.set(pad, ""); } }
    return cache.get(pad) ?? "";
  };
  return OPEN_VRAGEN.filter((v) => !v.fragment || staatOpenPuntInTekst(v, bron(v.bron))).map(({ bron: b, vraag }) => ({ bron: b, vraag }));
}
