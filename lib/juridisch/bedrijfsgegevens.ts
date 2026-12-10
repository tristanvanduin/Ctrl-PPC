// =====================================================================
// De gegevens van het privacybeleid (/privacy en /privacy/en) en de algemene voorwaarden. HET ENIGE
// BESTAND DAT DE EIGENAAR INVULT.
//
// De tekst zelf staat in docs/juridisch/privacy-statement.md (Nederlands, gaat voor),
// docs/juridisch/privacy-statement.en.md (Engels), docs/juridisch/algemene-voorwaarden.md (Nederlands, gaat
// voor) en docs/juridisch/algemene-voorwaarden.en.md (Engels) (de enige bronnen; wijzigen gebeurt daar,
// nooit in de code). Wat daar tussen blokhaken staat, komt uit dit
// bestand. Uitleg: docs/juridische-paginas.md.
//
// HOE HET WERKT
// - Een leeg of ongeldig veld vervangt zijn plaatshouder niet. Een pagina waarin nog een plaatshouder
//   staat, is een 404, staat niet in de footer en niet in de sitemap. Er komt dus nooit "[KVK-NUMMER]"
//   live te staan. /privacy en /privacy/en gaan samen live of geen van beide (ze linken naar elkaar), net als
//   /voorwaarden en /terms.
// - De stand zien, met per document de velden die publicatie nog tegenhouden:
//     tsx --tsconfig ./tsconfig.json scripts/juridisch-status.ts
// - DE VOORWAARDEN WACHTEN OOK OP DE PRIVACY: artikel 10 linkt naar het privacybeleid.
//
// MINIMAAL VOOR /privacy EN /privacy/en (Google Auth Platform, Branding, "Privacy policy link"):
//   BEDRIJF: handelsnaam, rechtsvorm, (bij "natuurlijk persoon": natuurlijkPersoon), vestigingsadres,
//            contactEmail; kvkNummer alleen bij een onderneming (eenmanszaak, B.V., V.O.F.)
//   PRIVACY: versie, datum, vercelRegio
// btwNummer en vestigingsplaats zijn alleen voor de voorwaarden (btwNummer alleen bij een onderneming). De privacy heeft geen slotnotitie en
// geen cookievelden meer: de cookietekst is vaste tekst die lib/juridisch/__juridisch_test.ts tegen de
// code legt (groep G).
//
// rechtsvorm "natuurlijk persoon": een initiatief van een persoon zonder eenmanszaak of bv en zonder
// KvK-inschrijving. Op de pagina: "<handelsnaam>, een initiatief van <natuurlijkPersoon>" (Engels: "an
// initiative of"). Een KvK-nummer is dan ONGELDIG (wijst op een vergeten rechtsvormwissel). Leeg ("")
// betekent "niet ingevuld" en houdt publicatie tegen; het betekent nooit "natuurlijk persoon".
// De voorwaarden: besluit eigenaar 10 december 2026, "Zet de terms dan live met wat al wel kan": bij een
// natuurlijk persoon staat er in de aanhef "<handelsnaam>, een initiatief van <natuurlijkPersoon>, gevestigd
// te <vestigingsplaats>", zonder KvK- of btw-regel; een ingevuld KvK- of btw-nummer is dan ongeldig. Bij een
// onderneming (eenmanszaak, B.V., V.O.F.) zijn beide verplicht en staan ze in de aanhef.
//
// vercelRegio: de tekst voor de tabelcel van Vercel in paragraaf 6, in beide talen dezelfde (houd hem
// taalneutraal, bv. "EU: Dublin (dub1)"). Staat in Vercel, Settings, Functions, Region; vercel.json zet
// geen regio.
//
// openPuntenBevestigd (voorwaarden): true haalt de slotnotitie van de voorwaarden weg (in beide talen).
// opzegtermijnEn en aansprakelijkheidMaanden.woordEn: dezelfde afspraak in de Engelse tekst (/terms).
//
// maximumbedragEuro is VERPLICHT zolang de zin "met een absoluut maximum van € [MAXIMUMBEDRAG,
// optioneel] per kalenderjaar" in de voorwaarden staat. Wil de eigenaar geen maximum, dan haalt de
// jurist die bijzin in docs/juridisch/algemene-voorwaarden.md weg; dan faalt de test (de sleutel komt
// niet meer voor) en gaat de sleutel uit VOORWAARDEN_SLEUTELS. De code haalt de zin niet zelf weg.
//
// Geen logica en geen imports in dit bestand.
// =====================================================================

export type Rechtsvorm = "" | "natuurlijk persoon" | "eenmanszaak" | "B.V." | "V.O.F.";

export interface Bedrijfsgegevens {
  /** bv. "Ctrl PPC"; de rechtsvorm komt er vanzelf achter. */
  handelsnaam: string;
  rechtsvorm: Rechtsvorm;
  /** De persoon achter het initiatief. Verplicht bij rechtsvorm "natuurlijk persoon", anders genegeerd. */
  natuurlijkPersoon: string;
  /** 8 cijfers. Leeg bij een natuurlijk persoon (dan verplicht leeg); de voorwaarden eisen er een. */
  kvkNummer: string;
  /** NL + 9 cijfers + B + 2 cijfers. Alleen de voorwaarden. */
  btwNummer: string;
  /** Alleen de voorwaarden. */
  vestigingsplaats: string;
  /** Eén regel: "Straat 1, 1234 AB Plaats". */
  vestigingsadres: string;
  contactEmail: string;
}

export interface PrivacyGegevens {
  /** "1.0" */
  versie: string;
  /** ISO JJJJ-MM-DD, laatst gewijzigd; op de pagina "8 december 2026" / "8 December 2026". */
  datum: string;
  /** Tekst voor de tabelcel van Vercel in paragraaf 6, taalneutraal. Zie de kop. */
  vercelRegio: string;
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
  /** Dezelfde opzegtermijn in de Engelse tekst, zoals "one calendar month". */
  opzegtermijnEn: string;
  /** "[AANTAL] (…)" in artikel 13 lid 1: woord en getal, zoals "twaalf (12)"; woordEn voor /terms ("twelve"). */
  aansprakelijkheidMaanden: { woord: string; woordEn: string; getal: number | null };
  /** Verplicht zolang de zin in de voorwaarden staat; zie de kop. Weergave "25.000" (Engels "25,000"). */
  maximumbedragEuro: number | null;
  /**
   * [MINIMUMBEDRAG], artikel 13 lid 1: de aansprakelijkheid is beperkt tot het HOOGSTE van wat in de periode is
   * betaald en dit bedrag, zodat de beperking bij kosteloos gebruik niet op nul uitkomt (een beperking tot nul
   * houdt bij een mkb-opdrachtgever waarschijnlijk niet stand, en dan geldt er geen grens). Niet hoger dan het maximum.
   */
  minimumbedragEuro: number | null;
  /** [ARRONDISSEMENT/VESTIGINGSPLAATS], artikel 16 lid 2: de naam van de rechtbank (het arrondissement), taalneutraal. */
  bevoegdeRechterPlaats: string;
  openPuntenBevestigd: boolean;
}

/** Vastgesteld op het serveradres van het Supabase-project (8 december 2026). Geen eigenaarsveld:
 *  een feit, geen keuze. Verandert het project van regio, dan hier (beide talen) en in docs/subverwerkers.md. */
export const SUPABASE_REGIO = "EU: AWS-regio eu-west-1 (Ierland)";
export const SUPABASE_REGIO_EN = "EU: AWS region eu-west-1 (Ireland)";

// Opgegeven door de eigenaar op 8 december 2026, met akkoord op publicatie van adres en e-mail.
export const BEDRIJF: Bedrijfsgegevens = {
  handelsnaam: "Ctrl PPC",
  rechtsvorm: "natuurlijk persoon",
  natuurlijkPersoon: "Tristan van Duin",
  kvkNummer: "", // een natuurlijk persoon zonder onderneming heeft er geen; de voorwaarden eisen er wel een
  btwNummer: "",
  vestigingsplaats: "Haarlem",
  vestigingsadres: "Waddenstraat 711, Haarlem", // zo opgegeven; geen postcode verzonnen
  contactEmail: "info@ctrlppc.com",
};

export const PRIVACY: PrivacyGegevens = {
  versie: "1.1", // 1.1 (10 december 2026): zelf een account aanmaken (paragraaf 2.1) en de verwerkersvoorwaarden (paragraaf 1)
  datum: "2026-12-10",
  vercelRegio: "EU: Dublin (dub1)", // Vercel, Settings, Functions, Region; sinds 8 december 2026 (eigenaar)
};

// Besluit eigenaar 10 december 2026: publiceren als initiatief van een natuurlijk persoon, zonder KvK en btw.
// De termijnen en bedragen hieronder zijn een VOORSTEL van 10 december 2026: gangbare, voorzichtige waarden,
// niet door een jurist gecontroleerd (open vraag in lib/juridisch/documenten.ts). De eigenaar heeft ze NOG NIET
// goedgekeurd ("Zet de terms dan live met wat al wel kan" is geen akkoord op deze bedragen; review 10 december
// 2026, punt 2). Daarom staat openPuntenBevestigd op false: /voorwaarden en /terms geven een 404, de footer en
// de sitemap noemen ze niet, en "Account aanmaken" staat uit (er is niets te aanvaarden). Akkoord van de
// eigenaar op deze tabel = openPuntenBevestigd op true, en deze alinea en de opmerkingen "voorstel" weg.
// Een gewijzigde waarde na publicatie is een nieuwe versie (VOORWAARDEN.versie en datum omhoog).
export const VOORWAARDEN: VoorwaardenGegevens = {
  versie: "1.0",
  datum: "2026-12-10",
  betalingstermijnDagen: 14, // voorstel 10 dec (artikel 11 lid 3)
  tariefAankondigingDagen: 30, // voorstel 10 dec (artikel 11 lid 5 en 6)
  overmachtDagen: 60, // voorstel 10 dec (artikel 14 lid 2)
  wijzigingAankondigingDagen: 30, // voorstel 10 dec (artikel 15)
  opzegtermijn: "één kalendermaand", // voorstel 10 dec (artikel 12 lid 2)
  opzegtermijnEn: "one calendar month",
  aansprakelijkheidMaanden: { woord: "twaalf", woordEn: "twelve", getal: 12 }, // voorstel 10 dec (artikel 13 lid 1)
  maximumbedragEuro: 10000, // voorstel 10 dec: absoluut maximum per kalenderjaar (artikel 13 lid 1)
  minimumbedragEuro: 1000, // voorstel 10 dec: ondergrens van de beperking, ook bij kosteloos gebruik (artikel 13 lid 1)
  // Haarlem valt onder de rechtbank Noord-Holland (een feit); de keuze voor de rechter van de eigen vestiging is het voorstel.
  bevoegdeRechterPlaats: "Noord-Holland",
  // NIET BEVESTIGD: zie de alinea hierboven. Alleen de eigenaar zet dit op true.
  openPuntenBevestigd: false,
};
