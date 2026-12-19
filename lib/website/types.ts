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
  | "geweigerd"
  | "netwerk"
  | "navigatie_onderbroken"
  | "bot_blokkade"
  | "time_out"
  | "geen_inhoud";

export const NIET_LEESBAAR_TEKST: Readonly<Record<NietLeesbaarReden, string>> = {
  renderer_onbeschikbaar: "de browser van het platform kon niet starten of liep vast",
  robots: "robots.txt van de site staat het ophalen niet toe",
  onveilig_adres: "het adres is geen openbaar webadres",
  buiten_domein: "de pagina stuurde door naar een ander domein",
  eigen_domein: "de opgegeven concurrent staat op het domein van de klant zelf",
  http_fout: "de server gaf een foutcode",
  geweigerd: "de server weigerde de pagina; de oorzaak is niet vastgesteld (geen botbescherming of captcha herkend)",
  netwerk: "de verbinding kwam niet tot stand (netwerkfout, geen antwoord van de server); dat zegt niets over de site zelf",
  navigatie_onderbroken: "de pagina navigeerde tijdens het laden zelf verder (een doorverwijzing of script van de site) en de meting kon die stap niet volgen",
  bot_blokkade: "de site hield de meting tegen (botbescherming of captcha)",
  time_out: "de pagina laadde niet op tijd",
  geen_inhoud: "de pagina toonde (bijna) geen tekst",
};

/**
 * De tekst van een reden, met de HTTP-status of het detail erbij waar dat iets toevoegt (jury 17 december 2026: een kale
 * 403 heette "botblokkade" en een netwerkfout "de server gaf een foutcode"; nu staat erbij wat er echt gebeurde).
 */
export function nietLeesbaarTekst(reden: NietLeesbaarReden, httpStatus?: number | null, detail?: string | null): string {
  if (reden === "geweigerd" && httpStatus) return `de server weigerde de pagina (status ${httpStatus}); de oorzaak is niet vastgesteld (geen botbescherming of captcha herkend)`;
  if (reden === "http_fout") {
    if (httpStatus) return `de server gaf een foutcode (status ${httpStatus})`;
    if (detail) return `de server gaf geen bruikbaar antwoord (${detail.slice(0, 80)})`;
  }
  return NIET_LEESBAAR_TEKST[reden];
}

/**
 * Een reden die bij een volgende poging met DEZELFDE invoer anders kan uitvallen (een storing, een time-out, een
 * weigering die tijdelijk kan zijn).
 */
export const TIJDELIJKE_REDENEN: ReadonlySet<NietLeesbaarReden> = new Set(["renderer_onbeschikbaar", "time_out", "netwerk", "http_fout", "geweigerd"]);

/**
 * Een reden die vastligt in de invoer of in een regel van de site: robots.txt, een doorverwijzing naar een ander domein,
 * een adres dat geen openbaar webadres is, een concurrent op het eigen domein. Alleen dan geeft dezelfde invoer zeker
 * dezelfde uitkomst. Een botblokkade, een pagina zonder tekst of een onderbroken navigatie hoort hier NIET bij (review
 * 17 december 2026): een blokkade hangt vaak aan het meetadres (een datacenter-IP), de herkenning kan zich vergissen, en
 * de Second Opinion meet de volgende dag gewoon opnieuw; daar past geen belofte, de ene noch de andere kant op.
 */
export const VASTE_REDENEN: ReadonlySet<NietLeesbaarReden> = new Set(["robots", "onveilig_adres", "buiten_domein", "eigen_domein"]);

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
  /**
   * Wat het element is volgens de extractie: cta, nav, menuknop, zoek, logo, usp, vinklijst, review, keurmerk, prijs, formulier,
   * overlay, tegel, filter, sorteren; sinds 18 december 2026 ook kiezer (een variant- of maatkeuze), upsell (een blok met
   * aanvullende producten, "Complete your set") en doorgestreept (een doorgestreepte vergelijkingsprijs).
   */
  soorten: string[];
  /** Alleen bij een CTA-kandidaat: heeft hij een eigen achtergrond (knopachtig)? */
  knopachtig?: boolean;
  /** Contrast tussen tekst en achtergrond (WCAG-verhouding, 1-21), alleen bij een CTA-kandidaat. */
  contrast?: number;
  href?: string | null;
  /**
   * Waar het element staat (jury 17 december 2026, derde ronde: de "Checkout" uit het minimandje telde als winkelwagenknop
   * en de prijs $0.00 uit dat mandje als productprijs): header, mandje (minicart, cart-drawer, quick-checkout), nav, footer,
   * main, productformulier (form naar /cart/add of een productformulier), review (binnen een reviewwidget). Ontbreekt bij
   * metingen van vóór die dag.
   */
  context?: string[];
}

/** Eén offer uit de Product-JSON-LD. */
export interface JsonLdOffer {
  prijs: number | null;
  valuta: string | null;
  sku: string | null;
  url: string | null;
  beschikbaarheid: string | null;
}

export interface JsonLdFeiten {
  typen: string[];
  productPrijs: number | null;
  productValuta: string | null;
  beschikbaarheid: string | null;
  aggregateRating: { waarde: number | null; aantal: number | null } | null;
  /** Alle offers van het Product (hoogstens 50), om de offer van de getoonde variant of het feeditem te kiezen. */
  productOffers?: JsonLdOffer[];
  productSku?: string | null;
  /** Aantal afbeeldingen in de Product-JSON-LD (image als lijst of enkel adres). */
  productAfbeeldingen?: number;
  /** Lengte van de description in de Product-JSON-LD (tekens). */
  productBeschrijving?: number;
  /**
   * De naam, categorie en het begin van de description van het Product (samen hoogstens 1.500 tekens, zonder HTML). Sinds 19
   * december 2026 (jury): een USP-blok uit een sjabloon van een ander product ("100% katoen" bij een stalen beker) werd als
   * sterke belofte geprezen; de controle legt materiaalclaims tegen deze tekst. Ontbreekt bij oudere metingen.
   */
  productTekst?: string | null;
  /**
   * De adressen van de organisatie in de JSON-LD (PostalAddress: plaats, regio, land; hoogstens 5). Een herkomstclaim met een
   * plaats die hier niet in staat, krijgt een waarschuwing (jury 19 december 2026). Ontbreekt bij oudere metingen.
   */
  adressen?: string[];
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
  /**
   * De navigatie. `menuItems`: de teksten van de bovenste items van het gekozen hoofdmenu (de lijst met de meeste
   * categorielinks of submenu's, niet de servicebalk erboven); ontbreekt bij metingen van vóór 18 december 2026.
   */
  nav: { aanwezig: boolean; zichtbaar: boolean; topItems: number; links: Array<{ tekst: string; href: string; zichtbaar: boolean }>; menuItems?: string[] };
  menuknop: { zichtbaar: boolean; y: number; elementId: string } | null;
  zoekveld: { zichtbaar: boolean; elementId: string } | null;
  logoNaarHome: boolean;
  /**
   * De broodkruimels. `alleenJsonLd`: alleen een BreadcrumbList in de JSON-LD, niets zichtbaars (sinds 19 december 2026; bij
   * oudere metingen staat dan de tekst "BreadcrumbList (JSON-LD)").
   */
  broodkruimels: { elementId: string | null; tekst: string; alleenJsonLd?: boolean } | null;
  formulieren: Array<{ velden: number; verplicht: number; y: number; elementId: string }>;
  overlays: Array<{ aandeel: number; cmp: boolean; tekst: string; elementId: string }>;
  /** De herkende cookiebanner (CMP), of null. */
  cmp: string | null;
  /** Hosts van scripts, iframes en afbeeldingen. */
  hosts: string[];
  /**
   * `groot`: zichtbare afbeeldingen van minstens 300 px. `galerij`: het aantal verschillende beelden in de productgalerij,
   * ook lui geladen (data-src, srcset) en verborgen dia's; null of afwezig als er geen galerij herkend is.
   */
  afbeeldingen: { groot: number; altSrc: string[]; galerij?: number | null };
  horizontaleScroll: boolean;
  tegels: { aantal: number; metPrijs: number; metAfbeelding: number; eersteY: number | null; elementId: string | null; links: Array<{ tekst: string; href: string }> } | null;
  filters: string | null;
  sorteren: string | null;
  productTelling: string | null;
  paginering: boolean;
  telLink: string | null;
  /** Alle tel-links van de pagina (hoogstens 10), zichtbare eerst; telLink is de eerste zichtbare. */
  telLinks?: string[];
  contactLink: string | null;
  /** Gevonden klassen of id's die op een reviewwidget wijzen (Trustpilot, Kiyoh, ...). */
  reviewMarkup: string[];
  /**
   * De zichtbare tekst van het hoofdgedeelte (main, [role=main]), zonder header, menu en footer; null als de pagina geen
   * main heeft. Een linkje "Shipping & Returns" in de footer is geen belofte op de productpagina.
   */
  hoofdTekst?: string | null;
  /**
   * De valuta waarin de winkel de pagina toonde (Shopify: Shopify.currency.active), of null. Met landinstellingen kiest de
   * winkel die vaak op het IP-adres van de bezoeker; wijkt hij af van de valuta van het account, dan is de zichtbare prijs
   * niet die van de markt van het account.
   */
  weergaveValuta?: string | null;
  /** De variant die het productformulier nu toont (Shopify: input name="id", of ?variant= in het adres). */
  geselecteerdeVariant?: string | null;
  /** Er staat een menulade (details/drawer met menulinks) in de pagina: zonder gevonden knop is #1 dan niet te beoordelen. */
  menuLade?: boolean;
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
  /** De HTTP-status van het antwoord, als er een was (een netwerkfout heeft er geen). */
  httpStatus?: number | null;
  /** Wat de renderer erbij zei (kort, technisch): voor wie de meting naloopt. */
  detail?: string;
}

export interface KlantKenmerken {
  /** Verkoopt de klant online (Shopping-producten, of de conversiemix zegt aankopen)? */
  webshop: boolean;
  /** Het conversietype van de klant, voor het werkwoord van de primaire CTA. */
  conversie: "transactie" | "lead" | "onbekend";
  /** De prijs uit de feed van het product met de meeste advertentiekosten, voor de prijscontrole in #5. */
  feedPrijs?: number | null;
  /** De valuta van die feedprijs (currency_code): een prijs in een andere valuta wordt niet vergeleken. */
  feedValuta?: string | null;
  /** De titel van dat product in de feed: de prijs wordt alleen vergeleken op een PDP van DIT product (review 17 december 2026). */
  feedTitel?: string | null;
  /** Het item-id van dat product in de feed (vaak de SKU of het variant-id): om de juiste offer op de pagina te kiezen. */
  feedId?: string | null;
  /** Merchant Center meldt voor dat item een prijsprobleem (price_mismatch en dergelijke). */
  feedPrijsProbleem?: boolean;
  /** De koppen van de advertenties voor de LP (message match in #5), als bekend. */
  advertentieKoppen?: string[];
  /**
   * Het aandeel van mobiel in de advertentiekosten (0-1, de laatste drie afgesloten maanden), of null als onbekend. Het
   * scherm met het grootste aandeel weegt in #3 en #4 (jury 18 december 2026: "Goed" op desktop terwijl het grootste deel van de
   * kosten mobiel was).
   */
  mobielAandeel?: number | null;
  /**
   * Het aandeel van desktop ALLEEN (DESKTOP, zonder tablet en tv) in dezelfde kosten, of null als onbekend. Het scherm met
   * het grootste aandeel van mobiel en desktop weegt (review 19 december 2026: desktop als 1 - mobiel gaf "desktop draagt
   * 52%" bij 49% desktop en 4% tablet).
   */
  desktopAandeel?: number | null;
  /** Over welke maanden die aandelen gaan ("sep t/m nov 2026"), voor de tekst van #3 en #4 (jury 19 december 2026). */
  aandeelVenster?: string | null;
  /** De markt van het account (land, valuta, locale) waarin de renderer de site opent (signalen.ts, marktVan). */
  markt?: { land: string | null; valuta: string | null; locale: string } | null;
  /**
   * De producten met de meeste advertentiekosten (hoogstens drie, de duurste eerst), met hun feedgegevens: de gemeten PDP
   * hoort bij een van deze, en de prijscontrole in #5 gebruikt het product dat bij de gemeten pagina past.
   */
  topProducten?: Array<{ titel: string; id: string | null; prijs: number | null; valuta: string | null; prijsProbleem: boolean }>;
  /**
   * De prijzen uit de feed van de producten die geadverteerd worden (vertoningen in de laatste 30 dagen; zonder genoeg zulke
   * producten de hele feed), oplopend, hoogstens FEEDPRIJZEN_MAX. Voor de drempel van gratis verzending in #8: de mediaan
   * van de gemeten pagina's was de prijs van één duur product (jury 19 december 2026: "elke bestelling haalt hem" bij een
   * drempel waar meer dan honderd producten onder lagen).
   */
  feedPrijzen?: { prijzen: number[]; bron: "geadverteerd" | "feed"; valuta: string | null } | null;
  /**
   * Het aandeel van de conversiewaarde (in de conversiekolom, drie afgesloten maanden) dat via de telefoon komt: belacties,
   * geïmporteerde telefonische verkopen. Boven TELEFOON_PRIMAIR_AANDEEL is de telefoon het hoofdpad en gaat het advies in #3
   * en #4 over een belbalk, niet over een koopknop (jury 19 december 2026). null of ontbrekend: onbekend.
   */
  telefoonAandeel?: number | null;
}

/**
 * Hoogstens zoveel feedrijen gelezen en feedprijzen in de klantkenmerken (alleen in het geheugen, één meting tegelijk); meer is
 * "niet gemeten", nooit een deel (review ronde 12). 100.000 is het plafond van de feedlezing van de Second Opinion.
 */
export const FEEDPRIJZEN_MAX = 100_000;
/** Vanaf dit aandeel van de conversiewaarde via de telefoon is de telefoon het hoofdpad (#3, #4). */
export const TELEFOON_PRIMAIR_AANDEEL = 0.5;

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
  /**
   * Zonder hoofddomein: de domeinen uit de advertenties met hun aandeel in de kosten (of het aantal), zodat het rapport
   * kan zeggen waarom er niets gemeten is en welke website het bureau kan opgeven.
   */
  kandidaatDomeinen?: Array<{ domein: string; aandeel: number }>;
  /**
   * Bij een hoofddomein uit de advertenties: welk deel van de campagnekosten de keuze draagt (zie lageDomeinDekking in
   * paginakeuze.ts; onder de helft staat het ook in `beperking`). Ontbreekt bij een opgegeven website.
   */
  domeinDekking?: { bron: "kosten_creaties" | "kosten_campagnes" | "aantal_advertenties"; dekking: number };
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
