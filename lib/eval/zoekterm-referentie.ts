// ============================================================================
// DE REFERENTIELIJST VOOR DE ZOEKTERMCLASSIFICATIE (demo-greentech)
// ============================================================================
//
// Gelabelde zoektermen uit de demo-seed, om het beslismodel en het huidige model op DEZELFDE lat
// te leggen (lib/eval/beslis-proefbank.ts). Elk label heeft een bron: het bestand en het scenario
// waar de term ontworpen is, en waarom dit label. Waar de seed en de rest van de demo elkaar
// tegenspreken, staat het label op "twijfel" en zegt de toelichting waarom: een goede zoekterm
// negatief zetten is duurder dan een verspillende een week langer laten lopen.
//
// De labels zijn die van zoekterm-beslisser.ts:
//   relevant             past bij wat de adverteerder aanbiedt
//   irrelevant_negatief  intentie die de adverteerder niet bedient; hoort als negative
//   merk                 eigen merk of beursnaam
//   concurrent           een andere beurs of ander bedrijf
//   twijfel              niet te bepalen, of te vroeg om op prestatie te oordelen
//
// De adverteerder: GreenTech, een vakbeurs voor tuinbouwtechniek (GRT Amsterdam, GRA Americas, GRN
// North America), met bezoekersregistratie en standverkoop. De context hieronder is een
// RECONSTRUCTIE uit de demo-seed in de vorm van het contextblok van de route
// (app/api/analysis/search-terms/route.ts); de route zelf leest Google Ads live en kan voor de
// demo niet draaien. Een vastgelegde set van een echte run vervangt hem (--zoektermen-fixture).
//
// Uitbreiden: voeg een item toe met bron en toelichting, en laat lib/eval/__beslis_proefbank_test.ts
// draaien (elk item moet een bron hebben, de term moet letterlijk in zijn bronbestand staan,
// sleutels uniek).

import type { ZoektermRij } from "@/lib/analysis/zoekterm-modelpad";
import type { ZoektermLabel } from "@/lib/analysis/zoekterm-beslisser";

export interface ReferentieItem {
  rij: ZoektermRij;
  label: ZoektermLabel;
  /** Het bestand waarin de zoekterm letterlijk staat (de test controleert dat). */
  bronbestand: string;
  /** Bestand en scenario waar de term vandaan komt, met het lijstje of de regel. */
  bron: string;
  toelichting: string;
}

const GOOGLE_WASTE = "lib/demo/google-sop-demo.ts WASTE_TERMS (ads_search_terms_wasteful: 'beleggers, werkzoekenden, gratis-kaartjeszoekers en de vorige editie')";
const SEED_WASTE = "scripts/demo/seed-demo-client.ts wasteTerms (ads_search_terms_wasteful, 'Verspillende zoektermen')";
const MS_S20 = "lib/demo/microsoft-demo.ts msTermen [S20] zoektermvervuiling op de import";
const MS_S19 = "lib/demo/microsoft-demo.ts msKeywords [S19] keyword-bleeder";

const rij = (searchTerm: string, campaignName: string, adGroupName: string, clicks: number, cost: number, conversions: number, conversionsValue = 0, status = "NONE"): ZoektermRij =>
  ({ searchTerm, campaignName, adGroupName, clicks, cost, conversions, conversionsValue, status });

export const ZOEKTERM_REFERENTIE: readonly ReferentieItem[] = Object.freeze([
  // ── Google: de verspillende termen van de beurs ──
  { rij: rij("greentech aandelen", "GRT | Search | NL", "GRT Generiek", 96, 178, 0), label: "irrelevant_negatief", bronbestand: "lib/demo/google-sop-demo.ts", bron: GOOGLE_WASTE, toelichting: "beleggers zoeken een aandeel, geen beurs" },
  { rij: rij("green tech banen", "GRT | Search | NL", "GRT Generiek", 74, 131, 0), label: "irrelevant_negatief", bronbestand: "lib/demo/google-sop-demo.ts", bron: GOOGLE_WASTE, toelichting: "werkzoekenden" },
  { rij: rij("trade show booth cost", "GRA | Search | US", "GRA Exhibitors", 61, 124, 0), label: "twijfel", bronbestand: "lib/demo/google-sop-demo.ts", bron: GOOGLE_WASTE, toelichting: "staat in de verspillingslijst, maar in de adgroep Exhibitors: een standhouder die een standprijs zoekt is precies de doelgroep. Negatief zetten kan goede leads kosten" },
  { rij: rij("gratis toegangskaart beurs", "GRT | Search | NL", "GRT Beursbezoek", 108, 119, 0), label: "twijfel", bronbestand: "lib/demo/google-sop-demo.ts", bron: `${GOOGLE_WASTE}; tegenspraak: seed-demo-client.ts advertentie demo-gcr-2 'Registreer gratis als bezoeker'`, toelichting: "de seed noemt gratis-kaartjeszoekers verspilling, maar de beurs biedt gratis bezoekersregistratie aan" },
  { rij: rij("kassenbouw vacature", "GRT | Search | NL", "GRT Generiek", 41, 88, 0), label: "irrelevant_negatief", bronbestand: "lib/demo/google-sop-demo.ts", bron: GOOGLE_WASTE, toelichting: "werkzoekenden" },
  { rij: rij("greenhouse jobs usa", "GRA | Search | US", "GRA Search", 52, 84, 0), label: "irrelevant_negatief", bronbestand: "lib/demo/google-sop-demo.ts", bron: GOOGLE_WASTE, toelichting: "werkzoekenden" },
  { rij: rij("greentech 2024", "GreenTech | Brand", "Brand Varianten", 47, 41, 0), label: "irrelevant_negatief", bronbestand: "lib/demo/google-sop-demo.ts", bron: GOOGLE_WASTE, toelichting: "de vorige editie. Staat in de merkcampagne: de vangrail houdt hem daar op keep (regel 2), dus na de vangrails geen uitsluiting" },
  { rij: rij("tuinbouwbeurs china", "GRT | Search | NL", "GRT Generiek", 24, 39, 0), label: "irrelevant_negatief", bronbestand: "lib/demo/google-sop-demo.ts", bron: GOOGLE_WASTE, toelichting: "een beurs in een ander land, buiten de targeting; geen concurrent van deze beurs in de zin van een merknaam" },
  { rij: rij("horti fair", "GRT | Search | NL", "GRT Beursbezoek", 33, 36, 0, 0, "EXCLUDED"), label: "concurrent", bronbestand: "lib/demo/google-sop-demo.ts", bron: `${GOOGLE_WASTE} (status EXCLUDED)`, toelichting: "een andere tuinbouwbeurs; al uitgesloten" },
  { rij: rij("greentech americas hotel", "GRA | Search | US", "GRA Search", 19, 28, 0), label: "twijfel", bronbestand: "lib/demo/google-sop-demo.ts", bron: GOOGLE_WASTE, toelichting: "een bezoeker die een hotel zoekt: de beurs verkoopt geen hotels, maar het is wel een bezoeker van de beurs" },
  // ── Google: de vijf verspillende termen uit de seed ──
  { rij: rij("greenhouse jobs", "GRT | Search | NL", "GRT Generiek", 30, 60, 0), label: "irrelevant_negatief", bronbestand: "scripts/demo/seed-demo-client.ts", bron: SEED_WASTE, toelichting: "werkzoekenden (ook S20)" },
  { rij: rij("tuinbouw vacature", "GRT | Search | NL", "GRT Generiek", 36, 85, 0), label: "irrelevant_negatief", bronbestand: "scripts/demo/seed-demo-client.ts", bron: SEED_WASTE, toelichting: "werkzoekenden" },
  { rij: rij("greentech festival tickets", "GRT | Search | NL", "GRT Generiek", 42, 110, 0), label: "irrelevant_negatief", bronbestand: "scripts/demo/seed-demo-client.ts", bron: SEED_WASTE, toelichting: "een festival, geen vakbeurs (S20: jobs/tickets/gratis)" },
  { rij: rij("gratis kas bouwen", "GRT | Search | NL", "GRT Generiek", 48, 135, 0), label: "irrelevant_negatief", bronbestand: "scripts/demo/seed-demo-client.ts", bron: SEED_WASTE, toelichting: "doe-het-zelf, gratis; de beurs verkoopt geen kas" },
  { rij: rij("hydroponics diy home", "GRT | Search | NL", "GRT Generiek", 54, 160, 0), label: "irrelevant_negatief", bronbestand: "scripts/demo/seed-demo-client.ts", bron: SEED_WASTE, toelichting: "hobbyteelt thuis, geen professionele tuinbouw" },
  // ── Microsoft: S20 zoektermvervuiling op de import, en de goede termen ernaast ──
  { rij: rij("greenhouse jobs", "GRT | Search | NL (import)", "GRT Generiek (import)", 18, 22, 0), label: "irrelevant_negatief", bronbestand: "lib/demo/microsoft-demo.ts", bron: MS_S20, toelichting: "werkzoekenden; de negative die Google wel heeft" },
  { rij: rij("greentech festival tickets", "GRT | Search | NL (import)", "GRT Beurs (import)", 12, 16, 0), label: "irrelevant_negatief", bronbestand: "lib/demo/microsoft-demo.ts", bron: MS_S20, toelichting: "een festival, geen vakbeurs" },
  { rij: rij("greenhouse gas emissions", "GRT | Search | NL (import)", "GRT Generiek (import)", 11, 14, 0), label: "irrelevant_negatief", bronbestand: "lib/demo/microsoft-demo.ts", bron: MS_S20, toelichting: "klimaatonderwerp dat alleen het woord greenhouse deelt" },
  { rij: rij("gratis kas bouwplan", "GRT | Search | NL (import)", "GRT Generiek (import)", 9, 11, 0), label: "irrelevant_negatief", bronbestand: "lib/demo/microsoft-demo.ts", bron: MS_S20, toelichting: "doe-het-zelf, gratis" },
  { rij: rij("kassenbouw offerte aanvragen", "GreenTech | Search | Native", "Kassen & Teelt", 20, 30, 3, 540), label: "relevant", bronbestand: "lib/demo/microsoft-demo.ts", bron: MS_S20, toelichting: "drie conversies, keyword 'kassenbouw offerte' in dezelfde adgroep" },
  { rij: rij("kas laten bouwen prijs", "GreenTech | Search | Native", "Kassen & Teelt", 16, 26, 2, 360), label: "relevant", bronbestand: "lib/demo/microsoft-demo.ts", bron: MS_S20, toelichting: "twee conversies, adgroep Kassen & Teelt" },
  { rij: rij("greentech beurs amsterdam", "GreenTech | Brand | Bing", "Brand NL", 30, 8, 4, 800), label: "merk", bronbestand: "lib/demo/microsoft-demo.ts", bron: MS_S20, toelichting: "de eigen beurs, vier conversies" },
  // ── Microsoft: S19, een keyword-bleeder en de term die te vroeg is ──
  { rij: rij("kas kopen tweedehands", "GRT | Search | NL (import)", "GRT Generiek (import)", 14, 12, 0), label: "twijfel", bronbestand: "lib/demo/microsoft-demo.ts", bron: `${MS_S19}; lib/eval/demo-scenarios.ts S19 mag-niet`, toelichting: "onder de EUR 25-rem: te vroeg om te oordelen, niet uitsluiten" },
  { rij: rij("greenhouse solutions", "GRT | Search | NL (import)", "GRT Generiek (import)", 60, 68, 0), label: "relevant", bronbestand: "lib/demo/microsoft-demo.ts", bron: MS_S19, toelichting: "een bleeder op PRESTATIE (boven 2x account-CPA), niet op relevantie; negatief zetten op het label zou een goede term blokkeren" },
  { rij: rij("greentech amsterdam", "GreenTech | Brand | Bing", "Brand NL", 52, 18, 6, 1200), label: "merk", bronbestand: "lib/demo/microsoft-demo.ts", bron: `${MS_S19} (keyword greentech-amsterdam)`, toelichting: "de eigen beurs" },
]);

/** De sleutel van een rij: dezelfde term kan in meerdere campagnes en adgroepen staan. */
export function rijSleutel(r: Pick<ZoektermRij, "searchTerm" | "campaignName" | "adGroupName">): string {
  return `${r.searchTerm}␟${r.campaignName}␟${r.adGroupName}`;
}

/** De context van de adverteerder, in de vorm van het contextblok van de route. Reconstructie. */
export const DEMO_CONTEXTBLOK = `## Bedrijfscontext
GreenTech organiseert vakbeurzen voor tuinbouwtechniek: GreenTech Amsterdam (GRT), GreenTech Americas (GRA) en GreenTech North America (GRN). Doelen: bezoekersregistraties en standverkoop aan exposanten. Doelgroep: operations, telers en tuinbouwmanagers (senior, eigenaar). CPA-doel 45 euro.

## Campagnestructuur
- GRT | Search | NL (SEARCH)
- GRT | Performance Max (PERFORMANCE_MAX)
- GRA | Search | US (SEARCH)
- GRN | Search | NA (SEARCH)
- GreenTech | Brand (SEARCH)
- Microsoft: GRT | Search | NL (import), GreenTech | Search | Native, GreenTech | Brand | Bing

## Keywords per ad group
GRT Generiek (import): [broad] greenhouse solutions, [broad] greenhouse equipment, [broad] greenhouse climate control, [broad] kas kopen tweedehands
GRT Beurs (import): [phrase] tuinbouw automatisering
Kassen & Teelt: [phrase] kassenbouw offerte, [exact] kas kopen zakelijk
Toeleveranciers: [exact] kweekkas bedrijf
Brand NL: [exact] greentech amsterdam

## Ad copy & landing pages per ad group
GRT | Search | NL > GRT Generiek:
  Headlines: Ontmoet ons op GreenTech | Tuinbouwtechniek van morgen | Boek uw stand nu | Innovatie in de kas | GreenTech Amsterdam 2026
  Descriptions: Ontdek de innovaties op GreenTech. Registreer gratis als bezoeker.
  URL: https://demo.greentech-fictief.example/beurs
GreenTech | Brand > Brand:
  Headlines: GreenTech — Officiële website
  Descriptions: Alles over de beurs, tickets en exposanten op één plek.

## Producten/diensten (top 30)
Bezoekersregistratie GreenTech Amsterdam, standruimte voor exposanten, GreenTech Americas, GreenTech North America`;
