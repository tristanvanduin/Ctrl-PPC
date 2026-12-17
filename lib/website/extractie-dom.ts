// De extractie in de browser: één zelfstandige functie die in de pagina draait (page.evaluate) en PaginaFeiten
// teruggeeft (types.ts).
//
// Bewust als BRONTEKST en niet als TypeScript-functie: een functie die door een bundler of tsx gaat, kan
// hulpjes krijgen (`__name(...)`) die in de pagina niet bestaan, en dan faalt de extractie alleen in de browser.
// Een string gaat ongewijzigd mee. De patronen komen uit signalen.ts (één lijst) en gaan als configuratie mee.
//
// Geen klik, geen invoer, geen scroll: de extractie leest alleen wat er na het laden staat. LCP is alleen ter
// informatie (een datacenter is geen echte gebruiker) en wordt niet gescoord.
//
// Gedrag getoetst in een echte browser door scripts/check-website-extractie.ts (niet in de poorten).

import {
  BREADCRUMB_BRON, CHAT_BRON, CMP_PATRONEN, FILTER_BRON, KEURMERK_BRON, MENU_BRON, PRIJS_BRON, REVIEW_HOSTS,
  REVIEW_KLASSE_BRON, SORTEER_BRON, ZOEK_BRON,
} from "./signalen";
import type { PaginaFeiten, Viewport } from "./types";

export interface ExtractieConfig {
  viewport: Viewport;
  url: string;
  review: string;
  keurmerk: string;
  cmp: Array<{ naam: string; bron: string }>;
  breadcrumb: string;
  filter: string;
  sorteer: string;
  zoek: string;
  menu: string;
  chat: string;
  prijs: string;
  reviewHosts: string[];
}

export function extractieConfig(viewport: Viewport, url: string): ExtractieConfig {
  return {
    viewport, url,
    review: REVIEW_KLASSE_BRON, keurmerk: KEURMERK_BRON, cmp: [...CMP_PATRONEN], breadcrumb: BREADCRUMB_BRON,
    filter: FILTER_BRON, sorteer: SORTEER_BRON, zoek: ZOEK_BRON, menu: MENU_BRON, chat: CHAT_BRON, prijs: PRIJS_BRON,
    reviewHosts: [...REVIEW_HOSTS],
  };
}

/** De bron van de extractiefunctie: `(function (cfg) { ... return feiten; })`. */
export const EXTRACTIE_BRON = String.raw`(function (cfg) {
  var W = window.innerWidth, H = window.innerHeight;
  var re = function (b) { return new RegExp(b, "i"); };
  var RE = { review: re(cfg.review), keurmerk: re(cfg.keurmerk), breadcrumb: re(cfg.breadcrumb), filter: re(cfg.filter),
    sorteer: re(cfg.sorteer), zoek: re(cfg.zoek), menu: re(cfg.menu), chat: re(cfg.chat), prijs: re(cfg.prijs) };
  var kort = function (s, n) { s = (s || "").replace(/\s+/g, " ").trim(); return s.length > (n || 80) ? s.slice(0, n || 80) : s; };
  var elementen = [];
  var teller = 0;
  var gezien = new Map();
  function zichtbaar(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    var s = getComputedStyle(el);
    if (s.visibility === "hidden" || s.display === "none" || Number(s.opacity) === 0) return false;
    if (r.bottom < 0 || r.right < 0 || r.left > W + 2) return false;
    return true;
  }
  function klassen(el) {
    var c = el.getAttribute && el.getAttribute("class");
    return ((typeof c === "string" ? c : "") + " " + (el.id || "")).toLowerCase();
  }
  function tekstVan(el) {
    var t = el.innerText || el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("value") || el.getAttribute("title") || "";
    return kort(t, 80);
  }
  function kleurNaarRgb(c) {
    var m = (c || "").match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    var d = m[1].split(",").map(function (x) { return Number(x.trim()); });
    if (d.length > 3 && d[3] === 0) return null;
    return d.slice(0, 3);
  }
  function luminantie(rgb) {
    var a = rgb.map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
  }
  function achtergrondVan(el) {
    var n = el;
    while (n && n.nodeType === 1) {
      var rgb = kleurNaarRgb(getComputedStyle(n).backgroundColor);
      if (rgb) return { rgb: rgb, eigen: n === el };
      n = n.parentElement;
    }
    return { rgb: [255, 255, 255], eigen: false };
  }
  function registreer(el, soort, extra) {
    var id = gezien.get(el);
    if (id) {
      var bestaand = elementen.find(function (e) { return e.id === id; });
      if (bestaand && bestaand.soorten.indexOf(soort) < 0) bestaand.soorten.push(soort);
      if (bestaand && extra) Object.assign(bestaand, extra);
      return id;
    }
    teller += 1;
    id = "E" + teller;
    gezien.set(el, id);
    var r = el.getBoundingClientRect();
    var y = r.top + window.scrollY;
    var e = { id: id, tag: el.tagName.toLowerCase(), rol: el.getAttribute("role"), tekst: tekstVan(el),
      x: Math.round(r.left), y: Math.round(y), breedte: Math.round(r.width), hoogte: Math.round(r.height),
      bovenVouw: y < H && zichtbaar(el), zichtbaar: zichtbaar(el), soorten: [soort] };
    if (el.tagName === "A") e.href = el.href || null;
    if (extra) Object.assign(e, extra);
    elementen.push(e);
    return id;
  }
  function absY(el) { return Math.round(el.getBoundingClientRect().top + window.scrollY); }

  // JSON-LD
  var ld = { typen: [], productPrijs: null, productValuta: null, beschikbaarheid: null, aggregateRating: null, breadcrumb: false, itemList: false, organisatie: false };
  function loopLd(o, diepte) {
    if (!o || diepte > 8) return;
    if (Array.isArray(o)) { o.forEach(function (x) { loopLd(x, diepte + 1); }); return; }
    if (typeof o !== "object") return;
    var t = o["@type"];
    var typen = Array.isArray(t) ? t : t ? [t] : [];
    typen.forEach(function (x) { if (ld.typen.indexOf(String(x)) < 0) ld.typen.push(String(x)); });
    if (typen.indexOf("BreadcrumbList") >= 0) ld.breadcrumb = true;
    if (typen.indexOf("ItemList") >= 0 || typen.indexOf("CollectionPage") >= 0) ld.itemList = true;
    if (typen.indexOf("Organization") >= 0 || typen.indexOf("LocalBusiness") >= 0 || typen.indexOf("Store") >= 0) ld.organisatie = true;
    if (typen.indexOf("Product") >= 0) {
      var offers = Array.isArray(o.offers) ? o.offers[0] : o.offers;
      if (offers) {
        var p = offers.price != null ? offers.price : offers.lowPrice;
        if (p != null && !isNaN(Number(String(p).replace(",", ".")))) ld.productPrijs = Number(String(p).replace(",", "."));
        if (offers.priceCurrency) ld.productValuta = String(offers.priceCurrency);
        if (offers.availability) ld.beschikbaarheid = String(offers.availability).replace(/^https?:\/\/schema.org\//, "");
      }
    }
    if (o.aggregateRating) {
      var ar = o.aggregateRating;
      ld.aggregateRating = { waarde: ar.ratingValue != null ? Number(ar.ratingValue) : null, aantal: ar.reviewCount != null ? Number(ar.reviewCount) : ar.ratingCount != null ? Number(ar.ratingCount) : null };
    }
    if (o["@graph"]) loopLd(o["@graph"], diepte + 1);
    Object.keys(o).forEach(function (k) { if (k !== "@graph" && typeof o[k] === "object") loopLd(o[k], diepte + 1); });
  }
  document.querySelectorAll('script[type="application/ld+json"]').forEach(function (s) {
    try { loopLd(JSON.parse(s.textContent || ""), 0); } catch (e) { /* onleesbaar: overslaan */ }
  });
  var og = document.querySelector('meta[property="og:type"]');

  // Tekst
  var tekst = (document.body && document.body.innerText || "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  var h1el = Array.prototype.find.call(document.querySelectorAll("h1"), zichtbaar) || document.querySelector("h1");

  // Navigatie
  var navEls = Array.prototype.slice.call(document.querySelectorAll('nav, [role="navigation"], header'));
  var hoofdnav = navEls.filter(function (n) { return !RE.breadcrumb.test(klassen(n) + " " + (n.getAttribute("aria-label") || "")); })
    .sort(function (a, b) { return b.querySelectorAll("a").length - a.querySelectorAll("a").length; })[0] || null;
  var navLinks = [];
  var topItems = 0;
  if (hoofdnav) {
    var lijst = hoofdnav.querySelector("ul");
    if (lijst) topItems = Array.prototype.filter.call(lijst.children, function (li) { return li.tagName === "LI" && li.querySelector("a,button"); }).length;
    hoofdnav.querySelectorAll("a[href]").forEach(function (a) {
      if (navLinks.length >= 150) return;
      var z = zichtbaar(a);
      navLinks.push({ tekst: kort(a.innerText || a.getAttribute("aria-label") || "", 60), href: a.href, zichtbaar: z });
      if (z) registreer(a, "nav");
    });
    if (!topItems) topItems = navLinks.filter(function (l) { return l.zichtbaar && l.tekst; }).length;
  }
  var navZichtbaar = navLinks.some(function (l) { return l.zichtbaar && l.tekst; });

  // Menuknop (mobiel), zoekveld, logo
  var menuknop = null;
  document.querySelectorAll('button, a, [role="button"], [aria-controls], [aria-expanded]').forEach(function (b) {
    if (menuknop) return;
    var sig = klassen(b) + " " + (b.getAttribute("aria-label") || "") + " " + (b.innerText || "");
    if (RE.menu.test(sig) && zichtbaar(b) && b.getBoundingClientRect().top < 160) {
      menuknop = { zichtbaar: true, y: Math.round(b.getBoundingClientRect().top), elementId: registreer(b, "menuknop") };
    }
  });
  var zoekveld = null;
  var zoekEl = document.querySelector('input[type="search"], form[role="search"] input, input[name*="search" i], input[name="q"], input[name*="zoek" i], input[placeholder*="zoek" i], input[placeholder*="search" i]');
  if (!zoekEl) zoekEl = Array.prototype.find.call(document.querySelectorAll("button, a"), function (b) { return RE.zoek.test((b.getAttribute("aria-label") || "") + " " + klassen(b)) && zichtbaar(b); });
  if (zoekEl) zoekveld = { zichtbaar: zichtbaar(zoekEl), elementId: registreer(zoekEl, "zoek") };
  var origin = location.origin;
  var logoNaarHome = Array.prototype.some.call(document.querySelectorAll('header a[href], a[class*="logo" i], a[id*="logo" i]'), function (a) {
    try { var u = new URL(a.href); return u.origin === origin && (u.pathname === "/" || /^\/[a-z]{2}(-[a-z]{2})?\/?$/i.test(u.pathname)) && (a.querySelector("img,svg") || /logo/i.test(klassen(a))); } catch (e) { return false; }
  });

  // Broodkruimels
  var bk = null;
  var bkEl = Array.prototype.find.call(document.querySelectorAll('nav, ol, ul, div'), function (n) {
    return RE.breadcrumb.test(klassen(n) + " " + (n.getAttribute("aria-label") || "")) && n.querySelectorAll("a").length >= 1 && (n.innerText || "").length < 400;
  });
  if (bkEl) bk = { elementId: registreer(bkEl, "broodkruimels"), tekst: kort(bkEl.innerText, 120) };
  else if (ld.breadcrumb) bk = { elementId: null, tekst: "BreadcrumbList (JSON-LD)" };

  // CTA-kandidaten: knoppen en knopachtige links
  document.querySelectorAll('button, input[type="submit"], input[type="button"], a[role="button"], a[href]').forEach(function (el) {
    if (elementen.length > 600) return;
    if (!zichtbaar(el)) return;
    if (el.closest("nav") && el.tagName === "A") return;
    var t = tekstVan(el);
    if (!t || t.length > 60) return;
    var s = getComputedStyle(el);
    var bg = achtergrondVan(el);
    var pad = parseFloat(s.paddingLeft) + parseFloat(s.paddingRight);
    var rand = parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== "none";
    var knop = el.tagName !== "A" || el.getAttribute("role") === "button" || (bg.eigen && pad >= 12) || (rand && pad >= 16);
    if (!knop) return;
    var fg = kleurNaarRgb(s.color) || [0, 0, 0];
    var l1 = luminantie(fg), l2 = luminantie(bg.rgb);
    var contrast = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    registreer(el, "cta", { knopachtig: bg.eigen || rand, contrast: Math.round(contrast * 10) / 10 });
  });

  // Formulieren
  var formulieren = [];
  document.querySelectorAll("form").forEach(function (f) {
    if (RE.zoek.test(klassen(f) + " " + (f.getAttribute("role") || "") + " " + (f.getAttribute("action") || ""))) return;
    var velden = Array.prototype.filter.call(f.querySelectorAll("input, select, textarea"), function (i) {
      var tp = (i.getAttribute("type") || "").toLowerCase();
      return ["hidden", "submit", "button", "image", "reset"].indexOf(tp) < 0 && zichtbaar(i);
    });
    if (velden.length === 0) return;
    var verplicht = velden.filter(function (i) { return i.required || i.getAttribute("aria-required") === "true"; }).length;
    formulieren.push({ velden: velden.length, verplicht: verplicht, y: absY(f), elementId: registreer(f, "formulier") });
  });

  // Overlays (vast of sticky) en de cookiebanner
  var hostsSet = new Set();
  document.querySelectorAll("script[src], iframe[src], img[src]").forEach(function (n) {
    try { hostsSet.add(new URL(n.src || n.getAttribute("src"), location.href).hostname.toLowerCase()); } catch (e) { /* geen adres */ }
  });
  var hosts = Array.from(hostsSet).slice(0, 200);
  var cmp = null;
  var paginaSig = hosts.join(" ") + " " + Array.prototype.map.call(document.querySelectorAll("[id],[class]"), function (n) { return klassen(n); }).slice(0, 4000).join(" ");
  cfg.cmp.forEach(function (c) { if (!cmp && re(c.bron).test(paginaSig)) cmp = c.naam; });
  var overlays = [];
  Array.prototype.forEach.call(document.querySelectorAll("body *"), function (n) {
    if (overlays.length >= 10) return;
    var s = getComputedStyle(n);
    if (s.position !== "fixed" && s.position !== "sticky") return;
    if (!zichtbaar(n)) return;
    var r = n.getBoundingClientRect();
    var b = Math.max(0, Math.min(r.right, W) - Math.max(r.left, 0));
    var h = Math.max(0, Math.min(r.bottom, H) - Math.max(r.top, 0));
    var aandeel = (b * h) / (W * H);
    if (aandeel < 0.05) return;
    if (n.tagName === "HEADER" || n.querySelector("nav") && aandeel < 0.2) return;
    var sig = klassen(n) + " " + (n.innerText || "").slice(0, 200);
    var isCmp = /cookie|consent|gdpr|privacy|toestemming/i.test(sig) || cfg.cmp.some(function (c) { return re(c.bron).test(sig); });
    overlays.push({ aandeel: Math.round(aandeel * 100) / 100, cmp: isCmp, tekst: kort(n.innerText, 80), elementId: registreer(n, "overlay") });
  });

  // Afbeeldingen en keurmerken
  var groot = 0;
  var altSrc = [];
  document.querySelectorAll("img").forEach(function (img) {
    var r = img.getBoundingClientRect();
    if (zichtbaar(img) && Math.max(r.width, img.naturalWidth || 0) >= 300 && r.width >= 100) groot += 1;
    var sig = ((img.getAttribute("alt") || "") + " " + (img.getAttribute("src") || "").split("/").pop()).toLowerCase();
    if (altSrc.length < 120) altSrc.push(kort(sig, 100));
    if (RE.keurmerk.test(sig) && zichtbaar(img)) registreer(img, "keurmerk");
  });

  // Reviewwidgets op klasse of id
  var reviewMarkup = [];
  Array.prototype.forEach.call(document.querySelectorAll("[class], [id]"), function (n) {
    if (reviewMarkup.length >= 20) return;
    var k = klassen(n);
    var m = k.match(RE.review);
    if (m) {
      if (reviewMarkup.indexOf(m[0]) < 0) reviewMarkup.push(m[0]);
      if (reviewMarkup.length <= 5) registreer(n, "review");
    }
  });

  // Tegels: >= 8 broers met dezelfde klassen en een link
  var tegels = null;
  Array.prototype.forEach.call(document.querySelectorAll("ul, ol, div, section"), function (ouder) {
    var kinderen = Array.prototype.filter.call(ouder.children, function (k) { return k.querySelector && k.querySelector("a[href]"); });
    if (kinderen.length < 8) return;
    var telling = new Map();
    kinderen.forEach(function (k) { var c = k.tagName + "." + (k.getAttribute("class") || ""); telling.set(c, (telling.get(c) || 0) + 1); });
    var best = Array.from(telling.entries()).sort(function (a, b) { return b[1] - a[1]; })[0];
    if (!best || best[1] < 8) return;
    var groep = kinderen.filter(function (k) { return k.tagName + "." + (k.getAttribute("class") || "") === best[0]; });
    var metPrijs = groep.filter(function (k) { return RE.prijs.test(k.innerText || ""); }).length;
    var metAfb = groep.filter(function (k) { return k.querySelector("img, picture"); }).length;
    if (metAfb < groep.length / 2) return;
    if (tegels && tegels.aantal >= groep.length && tegels.metPrijs >= metPrijs) return;
    var zichtbareGroep = groep.filter(zichtbaar);
    var eerste = zichtbareGroep[0] || null;
    tegels = { aantal: groep.length, metPrijs: metPrijs, metAfbeelding: metAfb, eersteY: eerste ? absY(eerste) : null,
      elementId: eerste ? registreer(eerste, "tegel") : null,
      links: groep.slice(0, 40).map(function (k) { var a = k.querySelector("a[href]"); return { tekst: kort(k.innerText, 100), href: a ? a.href : "" }; }) };
  });

  // Filters, sorteren, productaantal, paginering
  function vind(reg, sel) {
    var el = Array.prototype.find.call(document.querySelectorAll(sel), function (n) {
      return reg.test(klassen(n) + " " + (n.getAttribute("name") || "") + " " + (n.getAttribute("aria-label") || "") + " " + kort(n.innerText, 40));
    });
    return el ? kort(el.innerText || el.getAttribute("aria-label") || el.getAttribute("name") || klassen(el), 60) : null;
  }
  var filters = vind(RE.filter, "aside, form, section, div[class], button, details");
  var sorteren = vind(RE.sorteer, "select, button, div[class]");
  var tel = tekst.match(/\b\d[\d.]*\s+(producten|artikelen|resultaten|items|products|results)\b/i);
  var paginering = !!document.querySelector('[class*="pagination" i], [class*="pager" i], a[rel="next"], link[rel="next"]') || /meer laden|toon meer|load more|show more/i.test(tekst);

  // Prijzen: een kort blad-element met een bedrag (bij voorkeur met price/prijs in klasse of itemprop)
  var prijzen = Array.prototype.filter.call(document.querySelectorAll("[class*='price' i], [class*='prijs' i], [itemprop='price'], span, strong, b, ins, p, div"), function (n) {
    if (n.children.length > 3) return false;
    var t = (n.innerText || "").trim();
    return t.length > 0 && t.length <= 30 && RE.prijs.test(t) && zichtbaar(n);
  });
  prijzen.sort(function (a, b) {
    var pa = /price|prijs/i.test(klassen(a) + (a.getAttribute("itemprop") || "")) ? 0 : 1;
    var pb = /price|prijs/i.test(klassen(b) + (b.getAttribute("itemprop") || "")) ? 0 : 1;
    return pa - pb || absY(a) - absY(b);
  }).slice(0, 5).forEach(function (n) { registreer(n, "prijs"); });

  // USP's: een balk bovenaan (2-5 korte items naast elkaar), vinklijsten en elementen met usp in de klasse
  Array.prototype.forEach.call(document.querySelectorAll("ul, ol, div, section"), function (c) {
    var r = c.getBoundingClientRect();
    if (r.top + window.scrollY > 220 || r.height > 120) return;
    var kids = Array.prototype.filter.call(c.children, function (k) { var t = (k.innerText || "").trim(); return t && t.length <= 60 && zichtbaar(k); });
    if (kids.length < 2 || kids.length > 5 || kids.length !== Array.prototype.filter.call(c.children, zichtbaar).length) return;
    var top0 = kids[0].getBoundingClientRect().top;
    if (!kids.every(function (k) { return Math.abs(k.getBoundingClientRect().top - top0) < 12; })) return;
    if (c.closest("nav") || kids.some(function (k) { return k.querySelectorAll("a").length > 1; })) return;
    kids.forEach(function (k) { registreer(k, "usp"); });
  });
  Array.prototype.forEach.call(document.querySelectorAll("li"), function (li) {
    var t = (li.innerText || "").trim();
    if (!t || t.length > 120 || li.closest("nav")) return;
    var vink = /^[✓✔☑✅]/.test(t) || /check|vink|tick|usp/i.test(klassen(li)) || !!li.querySelector("[class*='check' i], [class*='vink' i], [class*='tick' i], svg");
    if (vink && zichtbaar(li)) registreer(li, "vinklijst");
  });
  Array.prototype.forEach.call(document.querySelectorAll("[class*='usp' i]"), function (n) {
    var t = (n.innerText || "").trim();
    if (t && t.length <= 80 && n.children.length <= 3 && zichtbaar(n)) registreer(n, "usp");
  });

  // Contact
  var telA = document.querySelector('a[href^="tel:"]');
  var contactA = Array.prototype.find.call(document.querySelectorAll("a[href]"), function (a) { return /contact|klantenservice|customer-?service/i.test(a.getAttribute("href") + " " + a.innerText); });
  if (telA && zichtbaar(telA)) registreer(telA, "contact");

  // LCP, alleen ter informatie
  var lcp = null;
  try { var lst = performance.getEntriesByType("largest-contentful-paint"); if (lst && lst.length) lcp = Math.round(lst[lst.length - 1].startTime); } catch (e) { /* niet beschikbaar */ }

  return {
    url: cfg.url, eindUrl: location.href, viewport: cfg.viewport, breedte: W, hoogte: H,
    titel: kort(document.title, 200), h1: h1el ? kort(h1el.innerText, 200) : null,
    tekst: tekst.slice(0, 30000), tekstLengte: tekst.length,
    jsonLd: ld, ogType: og ? og.getAttribute("content") : null,
    elementen: elementen,
    nav: { aanwezig: !!hoofdnav && navLinks.length > 0, zichtbaar: navZichtbaar, topItems: topItems, links: navLinks },
    menuknop: menuknop, zoekveld: zoekveld, logoNaarHome: logoNaarHome, broodkruimels: bk,
    formulieren: formulieren, overlays: overlays, cmp: cmp, hosts: hosts,
    afbeeldingen: { groot: groot, altSrc: altSrc },
    horizontaleScroll: document.documentElement.scrollWidth > W + 2,
    tegels: tegels, filters: filters, sorteren: sorteren, productTelling: tel ? tel[0] : null, paginering: paginering,
    telLink: telA ? telA.getAttribute("href") : null, contactLink: contactA ? contactA.href : null,
    reviewMarkup: reviewMarkup, lcpMs: lcp
  };
})`;

/** De expressie voor page.evaluate: de functie met zijn configuratie als JSON. */
export function extractieExpressie(cfg: ExtractieConfig): string {
  return `${EXTRACTIE_BRON}(${JSON.stringify(cfg)})`;
}

/** Wat page.evaluate teruggeeft, met de controle dat het de vorm van PaginaFeiten heeft. */
export function alsPaginaFeiten(ruw: unknown): PaginaFeiten | null {
  if (!ruw || typeof ruw !== "object") return null;
  const r = ruw as Partial<PaginaFeiten>;
  if (typeof r.eindUrl !== "string" || !Array.isArray(r.elementen) || typeof r.tekst !== "string" || !r.jsonLd || !r.nav) return null;
  return ruw as PaginaFeiten;
}
