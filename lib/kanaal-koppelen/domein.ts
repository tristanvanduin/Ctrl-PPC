// Domeinen uit eindadressen: het sterkste signaal van de koppelmatcher (besluit eigenaar 10 december 2026,
// "domein van de final URL ... = zeer sterk"). Puur, zonder netwerk.
//
// HET GEREGISTREERDE DOMEIN (eTLD+1). "https://www.shop.acme.co.uk/nl/p?x=1" en "acme.co.uk" zijn hetzelfde
// bedrijf; "acme.nl" en "acme.de" niet per se (dat zijn twee landen, en precies die mogen nooit automatisch: zie
// matcher.ts). We houden het geregistreerde domein vast, niet de host, zodat een subdomein (shop., m., www.) en
// een pad geen verschil maken.
//
// GEEN VOLLEDIGE PUBLIC SUFFIX LIST. Die is 10.000 regels en verandert; hier staat een korte lijst van de
// tweedelige suffixen die bij Europese en grote Engelstalige markten voorkomen. Een suffix die niet in de lijst
// staat (bijvoorbeeld een stadsdomein onder .jp) geeft een te kort domein ("co.xx" in plaats van "acme.co.xx"):
// dat maakt twee klanten op zo'n suffix ten onrechte gelijk. Daarom telt een gedeeld domein nooit als automatisch
// (matcher.ts), en staat dit als open punt in docs/kanalen-koppelen.md.
//
// PLATFORMDOMEINEN TELLEN NIET. Een advertentie die naar facebook.com, een lnkd.in-verkorter of een app-store
// wijst, zegt niets over wiens website het is; zulke domeinen vallen weg (NEGEER_DOMEINEN).

/** Tweedelige suffixen: het geregistreerde domein is dan het label ervoor plus deze twee. */
export const TWEEDELIGE_SUFFIXEN: ReadonlySet<string> = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "ltd.uk", "plc.uk", "net.uk",
  "com.au", "net.au", "org.au", "co.nz", "org.nz", "co.za", "com.br", "com.tr", "co.jp", "com.mx", "com.ar",
  "co.in", "com.sg", "com.hk", "co.il", "com.cn", "co.kr", "com.pl", "com.es", "com.pt", "co.at", "or.at",
  "com.cy", "com.mt", "com.gr", "co.hu", "com.ua", "com.my", "co.id", "co.th", "com.ph", "com.vn", "com.co",
  "com.pe", "com.ec", "com.uy", "com.ng", "co.ke", "co.nl", "com.de", "co.de", "com.be", "co.no", "com.fr", "co.it",
  // Hosting met een subdomein per klant (het privédeel van de Public Suffix List): acme.myshopify.com en
  // zenith.myshopify.com zijn twee winkels, niet één domein "myshopify.com". Zonder deze regels zouden alle
  // Shopify-winkels van een bureau op hetzelfde domein lijken (zelfreview, 10 december 2026).
  "myshopify.com", "wixsite.com", "webflow.io", "hs-sites.com", "hubspotpagebuilder.com", "herokuapp.com", "vercel.app",
  "netlify.app", "github.io", "blogspot.com", "wordpress.com", "squarespace.com", "carrd.co", "framer.website",
  "framer.app", "web.app", "firebaseapp.com", "azurewebsites.net", "cloudfront.net", "pages.dev", "lightspeedhq.com",
  "mystrikingly.com", "jimdosite.com", "strato-hosting.eu",
  // Aangevuld na de review van 10 december 2026: bouwers en winkelplatforms met een subdomein per klant.
  "jouwweb.nl", "jouwweb.site", "weebly.com", "business.site", "webshopapp.com", "square.site", "unbouncepages.com",
  "godaddysites.com", "mijnwebwinkel.nl", "webnode.nl", "webnode.com", "webnode.page", "site123.me", "wixstudio.io",
  "editorx.io", "ueniweb.com", "myportfolio.com", "odoo.com", "shopifypreview.com", "ccvshop.nl", "mysimplestore.com",
]);

/**
 * Domeinen die van een platform, verkorter, app-store of CDN zijn. Een eindadres daarnaartoe is geen bewijs van
 * wie de adverteerder is. Vergeleken op het geregistreerde domein.
 */
export const NEGEER_DOMEINEN: ReadonlySet<string> = new Set([
  "facebook.com", "fb.com", "fb.me", "fb.watch", "fbcdn.net", "instagram.com", "messenger.com", "m.me", "whatsapp.com", "wa.me",
  "linkedin.com", "lnkd.in", "licdn.com",
  "bing.com", "microsoft.com", "msn.com", "live.com",
  "google.com", "goo.gl", "g.page", "youtube.com", "youtu.be", "googleusercontent.com", "doubleclick.net", "googleadservices.com",
  "apple.com", "tiktok.com", "x.com", "twitter.com", "t.co", "pinterest.com",
  "fbsbx.com", "facebook.net", "cdninstagram.com", "akamaihd.net", "gstatic.com", "bing.net", "virtualearth.net",
  "bit.ly", "tinyurl.com", "ow.ly", "buff.ly", "linktr.ee", "rebrand.ly", "cutt.ly",
  // Marktplaatsen en formulier- of agendadiensten: veel adverteerders verwijzen ernaar, dus het domein zegt niet wie
  // de adverteerder is (zelfreview, 10 december 2026).
  "bol.com", "amazon.com", "amazon.nl", "amazon.de", "amazon.co.uk", "amazon.fr", "ebay.com", "etsy.com", "marktplaats.nl",
  "zalando.nl", "booking.com", "airbnb.com", "calendly.com", "typeform.com", "eventbrite.com", "eventbrite.nl",
  "forms.gle", "jotform.com", "tally.so",
  // Aangevuld na de review van 10 december 2026: formulier- en chatdiensten.
  "hsforms.com", "hsforms.net", "wa.link", "t.me", "linkin.bio", "beacons.ai", "msha.ke", "later.com", "google.nl",
  "office.com", "typeform.io", "paperform.co", "cognitoforms.com", "formstack.com", "zohopublic.eu",
  "example.com", "localhost",
]);

const IP = /^\d{1,3}(\.\d{1,3}){3}$/;

/**
 * Het geregistreerde domein (eTLD+1) van een URL of hostnaam, in kleine letters, of null als het geen bruikbaar
 * domein is (leeg, IP-adres, één label, of een platformdomein uit NEGEER_DOMEINEN).
 */
export function geregistreerdDomein(invoer: string | null | undefined): string | null {
  if (typeof invoer !== "string") return null;
  let s = invoer.trim();
  if (!s) return null;
  // {lpurl}, {unescapedlpurl} en dergelijke ValueTrack-sjablonen zijn geen adres.
  if (/^\{.*\}$/.test(s)) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
  let host: string;
  try {
    host = new URL(s).hostname.toLowerCase();
  } catch {
    return null;
  }
  host = host.replace(/\.$/, "");
  if (!host || IP.test(host) || host.startsWith("[")) return null;
  const labels = host.split(".").filter(Boolean);
  if (labels.length < 2) return null;
  const laatsteTwee = labels.slice(-2).join(".");
  const domein = TWEEDELIGE_SUFFIXEN.has(laatsteTwee)
    ? (labels.length >= 3 ? labels.slice(-3).join(".") : null)
    : laatsteTwee;
  if (!domein || NEGEER_DOMEINEN.has(domein)) return null;
  return domein;
}

/** Het label van het domein zonder suffix ("acme-shop" uit "acme-shop.co.uk"); voor de merkvergelijking. */
export function domeinLabel(domein: string): string {
  const labels = domein.split(".");
  const laatsteTwee = labels.slice(-2).join(".");
  return TWEEDELIGE_SUFFIXEN.has(laatsteTwee) ? labels.slice(0, -2).join(".") : labels.slice(0, -1).join(".");
}

export interface DomeinTelling {
  domein: string;
  aantal: number;
}

/**
 * De geregistreerde domeinen van een reeks eindadressen, met hoe vaak ze voorkomen, de meest voorkomende eerst
 * (bij gelijk aantal alfabetisch). Een domein dat minder dan `minAandeel` van de bruikbare adressen uitmaakt valt
 * weg: één verdwaalde link naar een partnerwebsite maakt die partner niet tot de adverteerder.
 */
export function domeinenUitUrls(urls: readonly (string | null | undefined)[], minAandeel = 0.1): DomeinTelling[] {
  const tel = new Map<string, number>();
  let totaal = 0;
  for (const u of urls) {
    const d = geregistreerdDomein(u);
    if (!d) continue;
    totaal += 1;
    tel.set(d, (tel.get(d) ?? 0) + 1);
  }
  return [...tel.entries()]
    .filter(([, n]) => totaal > 0 && n / totaal >= minAandeel)
    .map(([domein, aantal]) => ({ domein, aantal }))
    .sort((a, b) => b.aantal - a.aantal || a.domein.localeCompare(b.domein));
}

/** Minstens dit aandeel van de bruikbare eindadressen maakt een domein tot het HOOFDDOMEIN. */
export const HOOFDDOMEIN_AANDEEL = 0.5;

export interface DomeinProfiel {
  /** De domeinen boven `minAandeel`, de meest gebruikte eerst. */
  domeinen: string[];
  /**
   * Het domein waar minstens HOOFDDOMEIN_AANDEEL van de eindadressen heen gaat, of null. Automatisch koppelen eist dat
   * het gedeelde domein aan BEIDE kanten het hoofddomein is: een reisbureau dat voor een deel naar de site van een
   * touroperator linkt, is niet die touroperator (review 10 december 2026).
   */
  hoofddomein: string | null;
}

export function domeinProfiel(urls: readonly (string | null | undefined)[], minAandeel = 0.1): DomeinProfiel {
  let totaal = 0;
  for (const u of urls) if (geregistreerdDomein(u)) totaal += 1;
  const tellingen = domeinenUitUrls(urls, minAandeel);
  const eerste = tellingen[0];
  return {
    domeinen: tellingen.map((d) => d.domein),
    hoofddomein: eerste && totaal > 0 && eerste.aantal / totaal >= HOOFDDOMEIN_AANDEEL ? eerste.domein : null,
  };
}

/**
 * Alle http(s)-adressen die ergens in een JSON-antwoord staan (een advertentie, een creatie). De platforms zetten
 * het eindadres op steeds andere plekken (link_data.link, call_to_action.value.link, landingPage, FinalUrls);
 * zoeken op de waarde is robuuster dan elk pad kennen. Begrensd in diepte en aantal.
 */
export function urlsUitJson(waarde: unknown, max = 200): string[] {
  const uit: string[] = [];
  const loop = (v: unknown, diepte: number) => {
    if (uit.length >= max || diepte > 12) return;
    if (typeof v === "string") {
      const s = v.trim();
      if (/^https?:\/\//i.test(s) && s.length <= 2048) uit.push(s);
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v) loop(x, diepte + 1);
      return;
    }
    if (v && typeof v === "object") {
      for (const x of Object.values(v as Record<string, unknown>)) loop(x, diepte + 1);
    }
  };
  loop(waarde, 0);
  return uit;
}

/** Een telefoonnummer als vergelijkbare sleutel: de laatste negen cijfers (zonder landcode of voorloopnul). */
export function telefoonSleutel(invoer: string | null | undefined): string | null {
  if (typeof invoer !== "string") return null;
  const cijfers = invoer.replace(/\D/g, "");
  if (cijfers.length < 8) return null;
  return cijfers.slice(-9);
}
