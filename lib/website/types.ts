// De typen van de website-analyse (Second Opinion #1-8). Zie docs/website-analyse.md.

export type Viewport = "desktop" | "mobiel";

/** De twee schermen waarop elke pagina gemeten wordt. Mobiel: een telefoon van 390 px breed. */
export const VIEWPORTS: Readonly<Record<Viewport, { width: number; height: number; isMobile: boolean; hasTouch: boolean }>> = {
  desktop: { width: 1366, height: 768, isMobile: false, hasTouch: false },
  mobiel: { width: 390, height: 844, isMobile: true, hasTouch: true },
};

export type PaginaType = "home" | "lp" | "plp" | "pdp" | "concurrent";

export type NietLeesbaarReden =
  | "renderer_onbeschikbaar"
  | "robots"
  | "onveilig_adres"
  | "buiten_domein"
  | "eigen_domein"
  | "http_fout"
  | "bot_blokkade"
  | "time_out"
  | "geen_inhoud";

export const NIET_LEESBAAR_TEKST: Readonly<Record<NietLeesbaarReden, string>> = {
  renderer_onbeschikbaar: "de browser van het platform kon niet starten",
  robots: "robots.txt van de site staat het ophalen niet toe",
  onveilig_adres: "het adres is geen openbaar webadres",
  buiten_domein: "de pagina stuurde door naar een ander domein",
  eigen_domein: "de opgegeven concurrent staat op het domein van de klant zelf",
  http_fout: "de server gaf een foutcode",
  bot_blokkade: "de site hield de meting tegen (botbescherming of captcha)",
  time_out: "de pagina laadde niet op tijd",
  geen_inhoud: "de pagina toonde (bijna) geen tekst",
};

/** Eén element op de pagina met een id (E1..En), waarnaar een bewijs kan verwijzen. */
export interface ElementFeit {
  id: string;
  tag: string;
  rol: string | null;
  /** Zichtbare tekst (of aria-label, alt, value), hoogstens 80 tekens. */
  tekst: string;
  x: number;
  y: number;
  breedte: number;
  hoogte: number;
  bovenVouw: boolean;
  zichtbaar: boolean;
  /** Wat het element is volgens de extractie: cta, nav, menuknop, zoek, logo, usp, vinklijst, review, keurmerk, prijs, formulier, overlay, tegel, filter, sorteren. */
  soorten: string[];
  /** Alleen bij een CTA-kandidaat: heeft hij een eigen achtergrond (knopachtig)? */
  knopachtig?: boolean;
  /** Contrast tussen tekst en achtergrond (WCAG-verhouding, 1-21), alleen bij een CTA-kandidaat. */
  contrast?: number;
  href?: string | null;
}

export interface JsonLdFeiten {
  typen: string[];
  productPrijs: number | null;
  productValuta: string | null;
  beschikbaarheid: string | null;
  aggregateRating: { waarde: number | null; aantal: number | null } | null;
  breadcrumb: boolean;
  itemList: boolean;
  organisatie: boolean;
}

/** Wat de extractie op één pagina in één viewport vond. Alleen in het geheugen; bewaard worden de oordelen. */
export interface PaginaFeiten {
  url: string;
  eindUrl: string;
  viewport: Viewport;
  breedte: number;
  hoogte: number;
  titel: string;
  h1: string | null;
  /** De zichtbare tekst, hoogstens 30.000 tekens. */
  tekst: string;
  tekstLengte: number;
  jsonLd: JsonLdFeiten;
  ogType: string | null;
  elementen: ElementFeit[];
  nav: { aanwezig: boolean; zichtbaar: boolean; topItems: number; links: Array<{ tekst: string; href: string; zichtbaar: boolean }> };
  menuknop: { zichtbaar: boolean; y: number; elementId: string } | null;
  zoekveld: { zichtbaar: boolean; elementId: string } | null;
  logoNaarHome: boolean;
  broodkruimels: { elementId: string | null; tekst: string } | null;
  formulieren: Array<{ velden: number; verplicht: number; y: number; elementId: string }>;
  overlays: Array<{ aandeel: number; cmp: boolean; tekst: string; elementId: string }>;
  /** De herkende cookiebanner (CMP), of null. */
  cmp: string | null;
  /** Hosts van scripts, iframes en afbeeldingen. */
  hosts: string[];
  afbeeldingen: { groot: number; altSrc: string[] };
  horizontaleScroll: boolean;
  tegels: { aantal: number; metPrijs: number; metAfbeelding: number; eersteY: number | null; elementId: string | null; links: Array<{ tekst: string; href: string }> } | null;
  filters: string | null;
  sorteren: string | null;
  productTelling: string | null;
  paginering: boolean;
  telLink: string | null;
  contactLink: string | null;
  /** Gevonden klassen of id's die op een reviewwidget wijzen (Trustpilot, Kiyoh, ...). */
  reviewMarkup: string[];
  lcpMs: number | null;
}

export type WebsiteScore = "goed" | "voldoende" | "onvoldoende" | "niet_beoordeeld" | "niet_van_toepassing";

export interface Bewijs {
  /** Welk signaal dit bewijst (navigatie, menuknop_mobiel, prijs, ...). "Goed" eist een bewijs per vereist signaal. */
  signaal: string;
  url: string;
  viewport: Viewport;
  elementId?: string;
  citaat: string;
}

export type WebsitePunt = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export const WEBSITE_PUNTEN: readonly WebsitePunt[] = [1, 2, 3, 4, 5, 6, 7, 8];

export interface WebsiteOordeel {
  punt: WebsitePunt;
  score: WebsiteScore;
  toelichting: string;
  bewijs: Bewijs[];
  /** De signalen die voor "Goed" bewezen moesten zijn; bij "Goed" staat voor elk een bewijs (controles.ts borgt het). */
  vereist?: string[];
  /** Een kanttekening die het oordeel niet verandert (prijs wijkt af van de feed, USP-balk verborgen op mobiel). */
  opmerkingen?: string[];
  /** Alleen als het beeldoordeel aan stond en iets toevoegde: "Visueel: ...". */
  visueel?: string;
}

export interface GemetenPagina {
  url: string;
  type: PaginaType;
  viewport: Viewport;
  status: "gerenderd" | "niet_leesbaar";
  eindUrl?: string;
  reden?: NietLeesbaarReden;
}

export interface KlantKenmerken {
  /** Verkoopt de klant online (Shopping-producten, of de conversiemix zegt aankopen)? */
  webshop: boolean;
  /** Het conversietype van de klant, voor het werkwoord van de primaire CTA. */
  conversie: "transactie" | "lead" | "onbekend";
  /** De prijs uit de feed van het product met de meeste advertentiekosten, voor de prijscontrole in #5. */
  feedPrijs?: number | null;
  /** De titel van dat product in de feed: de prijs wordt alleen vergeleken op een PDP van DIT product (review 17 december 2026). */
  feedTitel?: string | null;
  /** De koppen van de advertenties voor de LP (message match in #5), als bekend. */
  advertentieKoppen?: string[];
}

export const WEBSITE_AUDIT_VERSIE = 1;

export interface WebsiteAuditResultaat {
  versie: number;
  /** "YYYY-MM-DD" van de meting. */
  datum: string;
  hoofddomein: string | null;
  paginas: GemetenPagina[];
  concurrenten: GemetenPagina[];
  oordelen: Record<WebsitePunt, WebsiteOordeel>;
  /** Of het beeldoordeel aan stond en wat het deed. */
  beeldoordeel: "uit" | "geen_model" | "toegepast" | "mislukt";
  /** Waarom er minder gemeten is dan bedoeld (tijdbudget, crawl-delay), of null. */
  beperking: string | null;
  /**
   * De website en concurrenten zoals ze bij deze meting opgegeven waren (klantfeiten). Zo ziet de Second Opinion dat het
   * bureau ze daarna wijzigde, en meet hij opnieuw (invoerGewijzigd in opslag.ts). Ontbreekt bij metingen van vóór 17
   * december 2026.
   */
  opgegeven?: { website: string | null; concurrenten: string[] };
}

/** De redenen van #7 zonder (genoeg) concurrenten; de app verwijst dan naar het invoerveld (vraagtOmConcurrenten). */
export const GEEN_CONCURRENTEN = "geen concurrenten opgegeven";
export const EEN_CONCURRENT = "maar één concurrent opgegeven";
