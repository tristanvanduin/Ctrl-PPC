// =====================================================================
// De gegevens van het privacystatement en de algemene voorwaarden. HET ENIGE BESTAND DAT DE
// EIGENAAR INVULT.
//
// De tekst zelf staat in docs/juridisch/privacy-statement.md en docs/juridisch/algemene-voorwaarden.md
// (de enige bron; wijzigen gebeurt daar, door de eigenaar of de jurist, nooit in de code). Wat daar
// tussen blokhaken staat, komt uit dit bestand. Uitleg: docs/juridische-paginas.md.
//
// HOE HET WERKT
// - Een leeg of ongeldig veld vervangt zijn plaatshouder niet. Een pagina waarin nog een plaatshouder
//   staat, is een 404 (/privacy, /voorwaarden), staat niet in de footer en niet in de sitemap. Er komt
//   dus nooit "[KVK-NUMMER]" live te staan.
// - De stand zien, met per document de velden die publicatie nog tegenhouden:
//     tsx --tsconfig ./tsconfig.json scripts/juridisch-status.ts
// - DE VOORWAARDEN WACHTEN OOK OP DE PRIVACY: artikel 10 linkt naar het privacystatement, dus
//   /voorwaarden gaat pas live als /privacy publiceerbaar is.
//
// MINIMAAL VOOR /privacy (de URL voor Google Auth Platform, Branding, "Privacy policy link"):
//   BEDRIJF: handelsnaam, rechtsvorm, kvkNummer, vestigingsplaats, vestigingsadres, contactEmail
//   PRIVACY: datum, vercelRegio, en openPuntenBevestigd: true (zie hieronder wat dat betekent)
// (versie, cookiesoorten en cookieIntrekken zijn al ingevuld; btwNummer is alleen voor de voorwaarden.)
//
// vercelRegio: de tekst voor de tabelcel van Vercel in sectie 5. Staat in Vercel, Settings, Functions,
// Region. vercel.json zet geen regio, dus tenzij daar iets anders gekozen is, is het de standaard (VS).
// Voorbeelden, NIET ingevuld (de eigenaar kiest na controle):
//   "VS: Washington D.C. (iad1); doorgifte op basis van Standard Contractual Clauses"
//   "EU: Dublin (dub1)"
//
// openPuntenBevestigd (privacy): true haalt de slotnotitie "[PLACEHOLDER — nog te bevestigen ...]" weg.
// Zet hem pas op true als ALLES wat die notitie vraagt gedaan is, niet alleen de drie genoemde punten
// (regio's, trainingsuitsluiting per actieve modelaanbieder, cookiegebruik): de notitie vraagt ook dat
// het statement na een materiële architectuurwijziging opnieuw tegen de code wordt gelegd (laatste
// controle: 20 augustus 2026). Sindsdien zijn er passages verouderd; ze staan in OPEN_VRAGEN in
// lib/juridisch/documenten.ts en het statusscript noemt ze zolang ze er letterlijk staan. Die tekst
// wordt in docs/juridisch/privacy-statement.md aangepast (eigenaar of jurist), niet hier.
//
// openPuntenBevestigd (voorwaarden): idem voor de slotnotitie van de voorwaarden.
//
// maximumbedragEuro is VERPLICHT zolang de zin "met een absoluut maximum van € [MAXIMUMBEDRAG,
// optioneel] per kalenderjaar" in de voorwaarden staat. Wil de eigenaar geen maximum, dan haalt de
// jurist die bijzin in docs/juridisch/algemene-voorwaarden.md weg; dan faalt de test (de sleutel komt
// niet meer voor) en gaat de sleutel uit VOORWAARDEN_SLEUTELS. De code haalt de zin niet zelf weg.
//
// rechtsvorm "eenmanszaak": de voorwaarden zeggen "statutair gevestigd te"; een eenmanszaak heeft geen
// statutaire zetel. Zolang die woorden in de voorwaarden staan, zijn de voorwaarden met rechtsvorm
// eenmanszaak niet publiceerbaar (de jurist haalt "statutair" weg). Het privacystatement zegt alleen
// "gevestigd te" en heeft daar geen last van.
//
// Geen logica en geen imports in dit bestand.
// =====================================================================

export type Rechtsvorm = "" | "eenmanszaak" | "B.V." | "V.O.F.";

export interface Bedrijfsgegevens {
  /** bv. "Ctrl PPC"; de rechtsvorm komt er vanzelf achter. */
  handelsnaam: string;
  rechtsvorm: Rechtsvorm;
  /** 8 cijfers. */
  kvkNummer: string;
  /** NL + 9 cijfers + B + 2 cijfers. Alleen de voorwaarden. */
  btwNummer: string;
  vestigingsplaats: string;
  /** Eén regel: "Straat 1, 1234 AB Plaats". */
  vestigingsadres: string;
  contactEmail: string;
}

export interface PrivacyGegevens {
  /** "1.0" */
  versie: string;
  /** ISO JJJJ-MM-DD, laatst gewijzigd; op de pagina "8 december 2026". */
  datum: string;
  /** Tekst voor de tabelcel van Vercel in sectie 5. Zie de kop. */
  vercelRegio: string;
  /** Vervangt de cookieplaatshouder in sectie 9 ("Onze website maakt gebruik van ... cookies"). */
  cookiesoorten: string;
  /** Vervangt [COOKIEBANNER/INSTELLINGEN]. */
  cookieIntrekken: string;
  /** true = de slotnotitie mag weg. Zie de kop: de volledige hercontrole, niet alleen drie punten. */
  openPuntenBevestigd: boolean;
}

export interface VoorwaardenGegevens {
  versie: string;
  datum: string;
  /** [BETALINGSTERMIJN, bijv. 14], artikel 11 lid 3. */
  betalingstermijnDagen: number | null;
  /** Eerste [TERMIJN, bijv. 30]: artikel 11 lid 5, aankondiging van een tariefwijziging. */
  tariefAankondigingDagen: number | null;
  /** [TERMIJN, bijv. 60]: artikel 14 lid 2, overmacht. */
  overmachtDagen: number | null;
  /** Tweede [TERMIJN, bijv. 30]: artikel 15 lid 1, aankondiging van gewijzigde voorwaarden. */
  wijzigingAankondigingDagen: number | null;
  /** [OPZEGTERMIJN, bijv. één kalendermaand], artikel 12 lid 2. */
  opzegtermijn: string;
  /** "[AANTAL] (…)" in artikel 13 lid 1: woord en getal, zoals "twaalf (12)". */
  aansprakelijkheidMaanden: { woord: string; getal: number | null };
  /** Verplicht zolang de zin in de voorwaarden staat; zie de kop. Weergave "25.000". */
  maximumbedragEuro: number | null;
  /** [ARRONDISSEMENT/VESTIGINGSPLAATS], artikel 16 lid 2. */
  bevoegdeRechterPlaats: string;
  openPuntenBevestigd: boolean;
}

/** Vastgesteld op het serveradres van het Supabase-project (8 december 2026). Geen eigenaarsveld:
 *  een feit, geen keuze. Verandert het project van regio, dan hier en in docs/subverwerkers.md. */
export const SUPABASE_REGIO = "EU: AWS-regio eu-west-1 (Ierland)";

export const BEDRIJF: Bedrijfsgegevens = {
  handelsnaam: "",
  rechtsvorm: "",
  kvkNummer: "",
  btwNummer: "",
  vestigingsplaats: "",
  vestigingsadres: "",
  contactEmail: "",
};

export const PRIVACY: PrivacyGegevens = {
  versie: "1.0",
  datum: "",
  vercelRegio: "", // Vercel, Settings, Functions, Region. Zie de kop voor de twee voorbeeldzinnen.
  cookiesoorten: "functionele", // geen analytics- of marketingscript in de code (8 december 2026)
  cookieIntrekken: "de instellingen van uw browser", // er is geen cookiebanner
  openPuntenBevestigd: false,
};

export const VOORWAARDEN: VoorwaardenGegevens = {
  versie: "1.0",
  datum: "",
  betalingstermijnDagen: null,
  tariefAankondigingDagen: null,
  overmachtDagen: null,
  wijzigingAankondigingDagen: null,
  opzegtermijn: "",
  aansprakelijkheidMaanden: { woord: "", getal: null },
  maximumbedragEuro: null,
  bevoegdeRechterPlaats: "",
  openPuntenBevestigd: false,
};
