// De woordenlijsten en herkenningspatronen van de website-analyse, Nederlands en Engels.
//
// De extractie in de browser (extractie-dom.ts) krijgt de patronen die ze nodig heeft als bron-tekst mee, zodat
// er één lijst is; de controles (controles.ts) gebruiken dezelfde. Een nieuw signaal: eerst hier, dan een fixture
// in lib/website/__website_controles_test.ts.

/** Hosts en klassen van reviewwidgets. */
export const REVIEW_HOSTS = [
  "widget.trustpilot.com", "trustpilot.com", "kiyoh.com", "feedbackcompany.com", "webwinkelkeur.nl", "thuiswinkel.org",
  "trustedshops.com", "trustedshops.de", "ekomi.com", "ekomi.de", "yotpo.com", "judge.me", "reviews.io", "trustindex.io",
  "elfsight.com", "apps.elfsight.com", "feefo.com", "klantenvertellen.nl",
] as const;

export const REVIEW_KLASSE_BRON = "trustpilot|kiyoh|feedback-?company|webwinkelkeur|thuiswinkel|trusted-?shops|ekomi|yotpo|jdgm|judge-?me|reviews-?io|trustindex|elfsight|feefo|klantenvertellen|ti-widget";

/** Keurmerken op een afbeelding (alt of bestandsnaam). */
export const KEURMERK_BRON = "thuiswinkel|webwinkelkeur|trusted-?shops|keurmerk|waarborg|ideal|kiyoh|trustpilot|sgs|tuv|iso-?9001|guarantee|certified|gecertificeerd|garantie";

/** Cookiebanners (CMP): naam en patroon op host, id of klasse. */
export const CMP_PATRONEN: ReadonlyArray<{ naam: string; bron: string }> = [
  { naam: "Cookiebot", bron: "cookiebot|CybotCookiebot" },
  { naam: "OneTrust", bron: "onetrust|optanon|cookielaw\\.org" },
  { naam: "CookieFirst", bron: "cookiefirst" },
  { naam: "Complianz", bron: "complianz|cmplz" },
  { naam: "Didomi", bron: "didomi" },
  { naam: "Usercentrics", bron: "usercentrics|uc-banner" },
];

/**
 * Bekende analytische en advertentie-eindpunten die de renderer tegenhoudt: de meting zet zo bij de bekende diensten
 * geen bezoek of event in de statistieken van de klant. Dit is een lijst, geen garantie: analytics op het eigen domein
 * die niet aan een bekend pad te herkennen is, server-side tagging op een eigen subdomein en de serverlogs van de site
 * zelf houdt hij niet tegen (privacybeleid 2.2 zegt daarom "bekende").
 *
 * De LADER van Google Tag Manager (googletagmanager.com: gtm.js en gtag/js) staat er bewust NIET in (review 17 december
 * 2026): via GTM komen ook reviewwidgets, de cookiebanner, chat en USP-balken binnen, en zonder GTM zag de meting die
 * niet en gaf hij bij #2 "geen reviewsignaal: Onvoldoende" door zijn eigen blokkade. Wat GTM daarna afvuurt naar Google
 * Analytics, Google Ads, Meta, LinkedIn en de rest gaat naar de eindpunten hieronder en wordt daar tegengehouden.
 */
export const GEBLOKKEERDE_TRACKERS = [
  "google-analytics.com", "analytics.google.com", "doubleclick.net", "googleadservices.com", "googlesyndication.com",
  "google.com/ccm", "google.com/pagead", "google.com/g/collect", "google.nl/pagead",
  "connect.facebook.net", "facebook.com/tr", "bat.bing.com", "snap.licdn.com", "px.ads.linkedin.com", "analytics.tiktok.com",
  "hotjar.com", "clarity.ms", "static.ads-twitter.com", "ct.pinterest.com", "plausible.io", "matomo.cloud",
  "a.klaviyo.com", "hs-analytics.net", "omtrdc.net", "demdex.net", "segment.io", "segment.com", "mixpanel.com",
  "heap.io", "heapanalytics.com", "fullstory.com", "mouseflow.com", "luckyorange.com", "criteo.com", "criteo.net", "adnxs.com",
] as const;

/**
 * Paden die op elk domein (ook het eigen domein van de klant) een bekend meetprotocol zijn: GA4 en server-side GTM
 * (`/g/collect`, `/collect` met een meet-id), Matomo of Piwik (`matomo.php`, `piwik.php`, `matomo.js`), Plausible en
 * Umami (`/api/event`, `/api/send`), Shopify-analytics (`/api/collect`, `/.well-known/shopify/monorail`).
 */
export const GEBLOKKEERDE_PADEN: readonly RegExp[] = [
  /\/g\/collect$/i, /\/(?:matomo|piwik)\.(?:php|js)$/i, /\/api\/(?:event|send)$/i, /\/api\/collect$/i, /\/\.well-known\/shopify\/monorail/i,
];

/** Houdt de renderer dit verzoek tegen? (GEBLOKKEERDE_TRACKERS op host of host+pad, GEBLOKKEERDE_PADEN op elk domein.) */
export function isTracker(url: string): boolean {
  let host = "";
  let pad = "";
  let pathname = "";
  let zoek = "";
  try {
    const u = new URL(url);
    host = u.hostname.toLowerCase();
    pathname = u.pathname;
    zoek = u.search;
    pad = `${host}${u.pathname}`;
  } catch {
    return false;
  }
  if (GEBLOKKEERDE_PADEN.some((re) => re.test(pathname))) return true;
  // Het oude GA-protocol (`/collect?tid=UA-...` of `?tid=G-...`), ook via een eigen subdomein.
  if (/\/collect$/i.test(pathname) && /[?&]tid=/i.test(zoek)) return true;
  return GEBLOKKEERDE_TRACKERS.some((t) => (t.includes("/") ? pad.startsWith(t) || pad.includes(`.${t}`) : host === t || host.endsWith(`.${t}`)));
}

export const BREADCRUMB_BRON = "breadcrumb|kruimel|crumbs";
export const FILTER_BRON = "filter|facet|refine|verfijn";
export const SORTEER_BRON = "sort|sorteer|order-?by";
export const ZOEK_BRON = "search|zoek";
/**
 * Een menuknop staat "bovenaan" als zijn bovenkant hoger ligt dan het grootste van 160 px en 35% van de schermhoogte (een
 * aankondigingsbalk kan de kop omlaag duwen). EEN grens voor de extractie (die zoekt) en de controle (die keurt): met 35%
 * in de ene en 30% in de andere werd een gevonden knop daarna afgewezen (review 17 december 2026).
 */
export const MENUKNOP_BOVEN_PX = 160;
export const MENUKNOP_BOVEN_FRACTIE = 0.35;

export function menuknopBovenaan(y: number, schermHoogte: number): boolean {
  return y < Math.max(MENUKNOP_BOVEN_PX, MENUKNOP_BOVEN_FRACTIE * schermHoogte);
}

export const MENU_BRON = "menu|hamburger|nav-?toggle|navbar-?toggler|burger|offcanvas";
export const CHAT_BRON = "intercom|zendesk|livechat|tawk|crisp|drift|hubspot-messages|trengo|chatwoot|whatsapp";

/** Een prijs in tekst: €, EUR, $, £ met een bedrag (Nederlandse en Engelse notatie). */
export const PRIJS_BRON = "(?:€|eur|\\$|£)\\s?\\d{1,3}(?:[.,\\s]\\d{3})*(?:[.,]\\d{1,2}|,-)?|\\d{1,3}(?:[.,]\\d{3})*[.,]\\d{2}\\s?(?:€|eur)";

/**
 * Intentie van een CTA uit zijn tekst. Een configurator-knop ("Customize", "Stel je bank samen") is bij maatwerk de
 * koopweg en telt als transactie (jury 17 december 2026, derde ronde).
 */
export const CTA_TRANSACTIE = /(in (de |mijn )?winkel(wagen|mandje)|winkelmand|add to (cart|bag|basket)|bestel|koop|buy|checkout|afrekenen|reserveer|book now|boek|customi[sz]e|configur|build (your|yours|my|it)|design (your|yours)|(stel|bouw) (je|uw|jouw) .{0,30}samen|samenstellen|personali[sz]e|personaliseer|choose (your |a )?(layout|options?|configuration)|select options|^\+ ?select$|kies (je |uw )?(opstelling|uitvoering|opties))/i;

/**
 * Een kiezer van maat, stijl, kleur of variant: een stap vóór de koopknop, nooit de CTA zelf (review 17 december 2026: een
 * maatkiezer bovenin het productformulier won anders van "Add to cart" eronder).
 */
export const CTA_KIEZER = /^(choose|select|pick|kies|selecteer)( (your|a|je|uw|een))? (size|maat|style|stijl|colou?r|kleur|variant|finish|material|materiaal)s?\b/i;

/** Een rechtstreekse koopknop (in het mandje, kopen, bestellen): gaat binnen het productformulier voor op een configurator. */
export const CTA_KOOP = /(in (de |mijn )?winkel(wagen|mandje)|winkelmand|add to (cart|bag|basket)|\bbestel|\bkoop\b|\bkopen\b|\bbuy\b|reserveer|book now)/i;
export const CTA_LEAD = /(offerte|afspraak|aanvra|vraag .* aan|contact|demo|bel (ons|me|mij|direct)|call|plan (een|je)|gratis (advies|proef|scan|consult)|quote|request|get started|start (nu|gratis)|probeer|trial|sign ?up|aanmelden|inschrijven|download)/i;
export const CTA_VAAG = /^(meer (info|informatie)|lees meer|bekijk|ontdek|klik hier|learn more|read more|more|discover|view|see more|verder|>|→)\b/i;

export type CtaIntentie = "transactie" | "lead" | "vaag" | "anders";

export function ctaIntentie(tekst: string): CtaIntentie {
  const t = tekst.trim();
  if (CTA_KIEZER.test(t)) return "anders";
  if (CTA_TRANSACTIE.test(t)) return "transactie";
  if (CTA_LEAD.test(t)) return "lead";
  if (CTA_VAAG.test(t)) return "vaag";
  return "anders";
}

/** Woorden die geen CTA zijn, ook al hebben ze een knopvorm (cookiebanner, taal, sluiten, menu). */
export const GEEN_CTA = /^(accept|accepteer|akkoord|alle cookies|cookie|weiger|reject|instellingen|settings|sluit|close|menu|zoek|search|nl|en|de|fr|×|x|ok|inloggen|login|log in|account|mijn account|my account|my cart|wishlist|verlanglijst|skip to|ga naar (de )?inhoud|open (navigation|menu)|previous|next|vorige|volgende|usd|eur|aud|gbp|currency|valuta)\b/i;

/**
 * Knoppen die nooit de primaire CTA zijn, waar het woord ook staat: reviews en sterren (een reviewbalk is een
 * vertrouwenssignaal, geen actie), galerij- en fotoknoppen, zoom en volledig scherm (jury 17 december 2026, derde ronde:
 * "4.5 120 Reviews" en "Load image 1 in gallery view" werden de primaire CTA).
 */
export const NIET_CTA = /(\breviews?\b|beoordeling|\brating|sterren|\bstars?\b|out of 5|uit 5|write a review|schrijf een review|gallery|galerij|load image|show image|\bphotos?\b|\bfoto'?s?\b|\bimage \d|afbeelding \d|\bzoom|full ?screen|volledig scherm|\blarger\b|vergroot|thumbnail|\bslide \d|carousel|q&a|vraag en antwoord|compare|vergelijk|wishlist|verlanglijst)/i;

/** Een link naar mandje, afrekenen, account of inloggen: een kop- of mandjelink, nooit de CTA van de pagina. */
export const MANDJE_HREF = /\/(cart|checkout|checkouts|winkelwagen|winkelmand|basket|afrekenen|kassa|account|login|inloggen)(\/|$|\?|#)/i;

/**
 * Een afteller ("3 DAYS 4 HRS 12 MIN", "2 dagen 3 uur", "02:14:51"): minstens twee getallen met elk een ANDERE eenheid
 * (dagen, uren, minuten, seconden), alleen gescheiden door spaties, dubbele punten of een punt. Twee keer dezelfde eenheid
 * met een komma ertussen is een opsomming van beloften ("Ships in 5 days, 30 day returns"), geen afteller (review 17
 * december 2026: die belofte verdween anders uit #8).
 */
const AFTELLER_DEEL = /(\d+)\s*(days?|dagen|dag|d|hrs?|hours?|uur|u|h|mins?|minutes?|minuten|m|secs?|seconds?|seconden|s)\b/gi;
const AFTELLER_REEKS = /\d+\s*(?:days?|dagen|dag|d|hrs?|hours?|uur|u|h|mins?|minutes?|minuten|m|secs?|seconds?|seconden|s)\b(?:[\s:·]*\d+\s*(?:days?|dagen|dag|d|hrs?|hours?|uur|u|h|mins?|minutes?|minuten|m|secs?|seconds?|seconden|s)\b)+|\b\d{1,2}:\d{2}:\d{2}\b/gi;

function eenheidVan(e: string): string {
  const x = e.toLowerCase();
  if (/^(days?|dagen|dag|d)$/.test(x)) return "d";
  if (/^(hrs?|hours?|uur|u|h)$/.test(x)) return "h";
  if (/^(mins?|minutes?|minuten|m)$/.test(x)) return "m";
  return "s";
}

/** De stukken afteller in een tekst (leeg als er geen is). */
export function aftellerStukken(tekst: string): string[] {
  const uit: string[] = [];
  for (const m of tekst.matchAll(AFTELLER_REEKS)) {
    if (/:\d{2}:/.test(m[0]) && !/[a-z]/i.test(m[0])) { uit.push(m[0]); continue; }
    const eenheden = [...m[0].matchAll(AFTELLER_DEEL)].map((d) => eenheidVan(d[2]));
    if (new Set(eenheden).size === eenheden.length && eenheden.length >= 2) uit.push(m[0]);
  }
  return uit;
}

/** Bevat de tekst een afteller? */
export function isAfteller(tekst: string): boolean {
  return aftellerStukken(tekst).length > 0;
}

/** De tekst zonder afteller. */
export function zonderAfteller(tekst: string): string {
  let t = tekst;
  for (const s of aftellerStukken(tekst)) t = t.replace(s, " ");
  return t.replace(/\s+/g, " ").trim();
}

/** USP-categorieën voor #7 en #8. Elk met een patroon en, waar zinvol, een uitlezing van de waarde. */
export interface UspCategorie {
  sleutel: string;
  label: string;
  patroon: RegExp;
  /** Haalt een getal uit de tekst (dagen retour, levertijd in dagen, jaren ervaring); hoger of lager beter. */
  waarde?: { patroon: RegExp; beter: "hoger" | "lager" };
}

export const USP_CATEGORIEEN: readonly UspCategorie[] = [
  { sleutel: "verzending", label: "verzending", patroon: /(gratis (verzending|verzonden|bezorg)|free (curbside |white[- ]glove |standard |express )?(shipping|delivery)|ships? free|shipped free|white[- ]glove|verzendkosten|vanaf € ?\d+ gratis)/i },
  { sleutel: "levertijd", label: "levertijd", patroon: /(vandaag besteld|morgen (in huis|geleverd|bezorgd)|same[- ]day|next[- ]day|binnen \d+ (werk)?dagen (geleverd|in huis)|\d+ ?uur geleverd|snelle levering|fast delivery)/i, waarde: { patroon: /binnen (\d+) (?:werk)?dag|(\d+) ?uur/i, beter: "lager" } },
  { sleutel: "retour", label: "retour", patroon: /(\d+ dagen (retour|bedenktijd|omruilen|niet goed)|gratis retour|free returns|easy returns|\d+[- ]day returns?|returns? within \d+|niet goed,? geld terug|money[- ]back)/i, waarde: { patroon: /(\d+)[- ]?(?:dagen|day)/i, beter: "hoger" } },
  { sleutel: "prijs", label: "prijs", patroon: /(laagste prijs|beste prijs|prijsgarantie|price match|scherpe prijs|voordelig|goedkoopst|lowest price|best price|beat (any|it|their|the) ?(price)?|we'?ll beat)/i },
  { sleutel: "korting", label: "korting", patroon: /(\d+ ?% ?(korting|off|discount|voordeel)|(save|bespaar) (up to |tot )?(\$|€|£)?\d+|korting|uitverkoop|\bsale\b|discount|code:? ?[a-z0-9]{4,})/i },
  { sleutel: "financiering", label: "financiering", patroon: /(no interest|0 ?% (rente|interest|apr)|financ|gespreid betalen|in termijnen|achteraf betalen|pay (later|over time|in \d)|afterpay|klarna|affirm|\/mo\b|per maand)/i },
  { sleutel: "assortiment", label: "assortiment", patroon: /(\d[\d.]* (producten|artikelen|merken)|grootste assortiment|ruim assortiment|largest selection|op voorraad)/i, waarde: { patroon: /(\d[\d.]*) (?:producten|artikelen|merken)/i, beter: "hoger" } },
  { sleutel: "service", label: "service", patroon: /(persoonlijk advies|klantenservice|7 dagen per week|24\/7|deskundig advies|expert advice|live chat|bereikbaar)/i },
  { sleutel: "ervaring", label: "ervaring", patroon: /(\d+ jaar (ervaring|actief)|sinds (19|20)\d{2}|\d+ years? (of )?experience|opgericht in)/i, waarde: { patroon: /(\d+) (?:jaar|years?)/i, beter: "hoger" } },
  { sleutel: "keurmerk", label: "keurmerk", patroon: /(thuiswinkel waarborg|webwinkelkeur|trusted shops|keurmerk|gecertificeerd|certified|iso ?9001)/i },
  { sleutel: "garantie", label: "garantie", patroon: /(\d+ jaar garantie|garantie|warranty|guarantee)/i, waarde: { patroon: /(\d+) (?:jaar|years?) (?:garantie|warranty)/i, beter: "hoger" } },
  { sleutel: "duurzaamheid", label: "duurzaamheid", patroon: /(duurzaam|co2[- ]neutraal|klimaatneutraal|gerecycled|recycled|sustainab|eco)/i },
  { sleutel: "lokaal", label: "lokaal", patroon: /(nederlands (bedrijf|product)|made in (nl|holland|the netherlands)|uit nederland|lokaal|eigen (werkplaats|showroom|magazijn))/i },
  { sleutel: "beoordeling", label: "klantwaardering", patroon: /(\d[.,]\d ?(\/ ?(5|10)|sterren|stars)|\d[\d.]* (reviews|beoordelingen)|klanten geven|rated)/i },
];

/**
 * De categorieën waarin een USP een belofte met inhoud kan zijn: verzending, levertijd, retour, garantie, financiering,
 * korting. Een categorie als "service" of "duurzaamheid" is een kenmerk, geen toezegging.
 */
export const INHOUD_CATEGORIEEN: ReadonlySet<string> = new Set(["verzending", "levertijd", "retour", "garantie", "financiering", "korting"]);

/**
 * Een concrete USP: een belofte met inhoud (een categorie uit INHOUD_CATEGORIEEN) met een getal of een vaste toezegging
 * ("gratis verzending boven 50 euro", "30 dagen retour", "6 months no interest", "SAVE UP TO 20%", "free shipping").
 * Een getal alleen is niet genoeg (jury 17 december 2026, derde ronde: een productnaam met een getal ("3-delige set") en een afteller telden als
 * concreet, en een kortingspercentage en een rentevrije termijn heetten "geen concrete USP").
 */
export function isConcreet(tekst: string): boolean {
  if (isAfteller(tekst)) return false;
  const cats = uspCategorieenIn(tekst).filter((c) => INHOUD_CATEGORIEEN.has(c.sleutel));
  if (cats.length === 0) return false;
  return /\d/.test(tekst) || /(gratis|free|lifetime|levenslang)/i.test(tekst);
}

/** De categorieën die in een tekst voorkomen. */
export function uspCategorieenIn(tekst: string): UspCategorie[] {
  return USP_CATEGORIEEN.filter((c) => c.patroon.test(tekst));
}

/** Een tekst die alleen generiek klinkt ("beste service", "kwaliteit"), zonder categorie of getal. */
export const GENERIEKE_USP = /(beste (service|kwaliteit)|hoge kwaliteit|top ?kwaliteit|klantvriendelijk|betrouwbaar|best service|high quality)/i;

/**
 * Een zin die zegt dat de informatie (nog) NIET gegeven wordt: "Shipping calculated at checkout." (de standaardtekst van
 * elk Shopify-thema), "De levertijd bevestigen we bij je bestelling.", "levertijd op aanvraag". Zo'n zin is geen
 * bewijs voor verzending of levertijd (review 17 december 2026).
 */
export const GEEN_INFO = /(calculated (at|during) checkout|berekend (bij|tijdens|in) (het |de )?(afrekenen|checkout|kassa)|(confirm|bevestig)\w*\b.{0,50}\b(when|once|after|bij|na)\b.{0,25}\b(order|ordering|bestel\w*|aankoop)|to be confirmed|\btbc\b|wordt (later |nog )?bevestigd|op aanvraag|on request|upon request|contact us for|neem contact op voor)/i;

/** Signalen voor #5 (PDP) en #2 (vertrouwen) in de zichtbare tekst. */
export const TEKST = {
  voorraad: /(op voorraad|in stock|direct leverbaar|nog \d+ (op voorraad|beschikbaar)|uitverkocht|out of stock|niet op voorraad|levertijd)/i,
  // Nederlands en Engels (jury 17 december 2026, derde ronde: "Estimated Shipping Date", "Shipping Info", "white glove"
  // en "delivery window" werden niet herkend).
  levertijd: /(vandaag besteld|morgen (in huis|geleverd|bezorgd)|\d+[-–]\d+ werkdagen|\d+ werkdagen|werkdag(en)?|levertijd|leverdatum|bezorgdatum|verwachte (levering|leverdatum|bezorging)|delivered (tomorrow|within|by|on|in)|ships (in|within|by|on)|ready to ship|in stock,? ships|estimated (shipping|delivery|arrival) (date|time)|arrives? (by|on|in|within)|delivery (window|date|time|timing|estimate)|lead time|\d+ (to|-|–) ?\d+ (business )?(days|weeks))/i,
  verzending: /(gratis (verzending|verzonden|bezorging)|verzendkosten|bezorgkosten|verzendinformatie|free (curbside |white[- ]glove |standard |express )?(shipping|delivery)|shipping (costs?|fee|info|information|details|rates?|policy)|white[- ]glove|curbside (delivery|shipping)|freight (delivery|shipping)|ships? free|shipped free)/i,
  retour: /(retour|bedenktijd|terugsturen|ruilen|return(s)? (policy|within|accepted)|free returns|easy returns|\d+[- ]day returns?|money[- ]back)/i,
  ratingTekst: /(\d[.,]\d ?\/ ?(5|10)|\d[.,]\d (sterren|stars|uit 5|out of 5)|\d[\d.]* (reviews|beoordelingen|ervaringen))/i,
  kvk: /\b(kvk|kamer van koophandel|chamber of commerce)\b[^0-9]{0,20}\d{8}/i,
  postcode: /\b\d{4} ?[a-z]{2}\b/i,
  telefoonNl: /(\+31|0031|\b0)[\s-]?[1-9](?:[\s-]?\d){8}\b/,
  voordelen: /(voordelen|waarom (kiezen|.* ons)|why choose|benefits)/i,
};
