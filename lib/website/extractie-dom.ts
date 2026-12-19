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
  BREADCRUMB_BRON, CHAT_BRON, CMP_PATRONEN, FILTER_BRON, KEURMERK_BRON, KEURMERK_TEKST_BRON, MENU_BRON, MENUKNOP_BOVEN_FRACTIE, MENUKNOP_BOVEN_PX, PRIJS_BRON,
  RATING_TEKST_BRON, REVIEW_HOSTS, REVIEW_KLASSE_BRON, SORTEER_BRON, USP_CATEGORIEEN, ZOEK_BRON,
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
  /** De grens "bovenaan" voor de menuknop (signalen.ts, menuknopBovenaan): dezelfde als in de controle. */
  menuknopPx: number;
  menuknopFractie: number;
  /** Een beoordeling in tekst ("4.8 from 212 Google reviews"), buiten een reviewwidget (signalen.ts, RATING_TEKST_BRON). */
  rating: string;
  /** Een keurmerk in tekst ("BBB A+ accredited", "Certified Australian Made"). */
  keurmerkTekst: string;
  /** De beloften van de USP-categorieën, voor korte regels in een trust- of voordelenblok. */
  belofte: string;
}

export function extractieConfig(viewport: Viewport, url: string): ExtractieConfig {
  return {
    viewport, url,
    review: REVIEW_KLASSE_BRON, keurmerk: KEURMERK_BRON, cmp: [...CMP_PATRONEN], breadcrumb: BREADCRUMB_BRON,
    filter: FILTER_BRON, sorteer: SORTEER_BRON, zoek: ZOEK_BRON, menu: MENU_BRON, chat: CHAT_BRON, prijs: PRIJS_BRON,
    reviewHosts: [...REVIEW_HOSTS], menuknopPx: MENUKNOP_BOVEN_PX, menuknopFractie: MENUKNOP_BOVEN_FRACTIE,
    rating: RATING_TEKST_BRON, keurmerkTekst: KEURMERK_TEKST_BRON, belofte: USP_CATEGORIEEN.map((c) => c.patroon.source).join("|"),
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
  // Waar een element staat (types.ts, ElementFeit.context). "mandje": een voorouder die een minicart, cart-drawer of
  // quick-checkout is, maar niet het productformulier zelf (een knop "add-to-cart" heeft cart in zijn eigen klasse).
  var MANDJE_KLASSE = /^(mini-?cart|cart|cart-?drawer|cart-?popup|cart-?notification|cart-?summary|cart-?dropdown|side-?cart|ajax-?cart|slide-?cart|quick-?checkout|checkout|header__cart|basket|mini-?basket|winkelwagen|winkelmand)([_-].*)?$/;
  function contextVan(el) {
    var c = [];
    try {
      if (el.closest('header, [role="banner"], sticky-header, #shopify-section-header, [id*="header-group" i], [class*="header-wrapper" i]')) c.push("header");
      if (el.closest("nav")) c.push("nav");
      if (el.closest('footer, [role="contentinfo"], [id*="footer" i]')) c.push("footer");
      if (el.closest('main, [role="main"], #MainContent, #main-content')) c.push("main");
      var form = el.closest('form[action*="/cart/add" i], form[action*="winkelwagen" i], [data-product-form], product-form, [class*="product-form" i], [id*="product-form" i]');
      if (form) c.push("productformulier");
      var n = el.parentElement;
      while (n && n !== document.body && n.nodeType === 1) {
        if (form && n === form) break;
        var tokens = klassen(n).split(/\s+/);
        if (/^(CART-DRAWER|CART-NOTIFICATION|MINI-CART|CART-ITEMS)$/.test(n.tagName)) { c.push("mandje"); break; }
        if (tokens.some(function (t) { return t && MANDJE_KLASSE.test(t) && !/add|product|item-?count/.test(t); })) { c.push("mandje"); break; }
        n = n.parentElement;
      }
      var r = el;
      while (r && r !== document.body && r.nodeType === 1) {
        if (RE.review.test(klassen(r))) { c.push("review"); break; }
        r = r.parentElement;
      }
    } catch (e) { /* closest niet beschikbaar: geen context */ }
    return c;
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
      bovenVouw: y < H && zichtbaar(el), zichtbaar: zichtbaar(el), soorten: [soort], context: contextVan(el) };
    if (el.tagName === "A") e.href = el.href || null;
    if (extra) Object.assign(e, extra);
    elementen.push(e);
    return id;
  }
  function absY(el) { return Math.round(el.getBoundingClientRect().top + window.scrollY); }

  // JSON-LD
  var ld = { typen: [], productPrijs: null, productValuta: null, beschikbaarheid: null, aggregateRating: null, productOffers: [], productSku: null, productAfbeeldingen: 0, productBeschrijving: 0, productTekst: null, adressen: [], breadcrumb: false, itemList: false, organisatie: false };
  // Een bedrag uit "4899.00", "$1,299.00", "€ 1.234,56" of "49,-" (de laatste punt of komma met 1-2 cijfers is de decimaal).
  function getal(p) {
    if (p == null) return null;
    if (typeof p === "number") return isNaN(p) ? null : p;
    var t = String(p).replace(/[^0-9.,]/g, "").replace(/,-?$/, "");
    if (!t) return null;
    var d = t.match(/[.,](\d{1,2})$/);
    var x = Number((d ? t.slice(0, -d[0].length) : t).replace(/[.,]/g, "") + (d ? "." + d[1] : ""));
    return isNaN(x) ? null : x;
  }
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
      var alle = Array.isArray(o.offers) ? o.offers : o.offers ? [o.offers] : [];
      alle.forEach(function (of) {
        if (!of || typeof of !== "object" || ld.productOffers.length >= 50) return;
        var lijst = Array.isArray(of.offers) ? of.offers : [of];
        lijst.forEach(function (x) {
          if (!x || typeof x !== "object" || ld.productOffers.length >= 50) return;
          ld.productOffers.push({ prijs: getal(x.price != null ? x.price : x.lowPrice), valuta: x.priceCurrency ? String(x.priceCurrency) : null,
            sku: x.sku ? String(x.sku) : null, url: x.url ? String(x.url) : null,
            beschikbaarheid: x.availability ? String(x.availability).replace(/^https?:\/\/schema.org\//, "") : null });
        });
      });
      if (o.sku && !ld.productSku) ld.productSku = String(o.sku);
      var img = o.image;
      var nImg = Array.isArray(img) ? img.length : img ? 1 : 0;
      if (nImg > ld.productAfbeeldingen) ld.productAfbeeldingen = nImg;
      var beschr = typeof o.description === "string" ? o.description.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length : 0;
      if (beschr > ld.productBeschrijving) ld.productBeschrijving = beschr;
      // Naam, categorie en het begin van de description: om een USP uit een ander domein te herkennen (jury 19 december 2026).
      if (!ld.productTekst) {
        var pt = [o.name, o.category, typeof o.description === "string" ? o.description.replace(/<[^>]+>/g, " ") : ""].filter(function (x) { return typeof x === "string" && x; }).join(" . ");
        pt = pt.replace(/\s+/g, " ").trim();
        if (pt) ld.productTekst = pt.slice(0, 1500);
      }
      var offers = Array.isArray(o.offers) ? o.offers[0] : o.offers;
      if (offers) {
        var p = offers.price != null ? offers.price : offers.lowPrice;
        if (p != null && !isNaN(Number(String(p).replace(",", ".")))) ld.productPrijs = Number(String(p).replace(",", "."));
        if (offers.priceCurrency) ld.productValuta = String(offers.priceCurrency);
        if (offers.availability) ld.beschikbaarheid = String(offers.availability).replace(/^https?:\/\/schema.org\//, "");
      }
    }
    if (typen.indexOf("PostalAddress") >= 0 && ld.adressen.length < 5) {
      var adr = [o.addressLocality, o.addressRegion, typeof o.addressCountry === "string" ? o.addressCountry : o.addressCountry && o.addressCountry.name].filter(function (x) { return typeof x === "string" && x.trim(); }).join(", ");
      if (adr && ld.adressen.indexOf(adr) < 0) ld.adressen.push(adr.slice(0, 120));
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
  var menuItems = [];
  if (hoofdnav) {
    // Het hoofdmenu is de lijst met de meeste items, submenu's en categorielinks, niet de eerste lijst in de header (jury 18
    // december 2026: de servicebalk erboven, met "Live Chat" en een telefoonnummer, gold als menu). Een tel:-, mailto-,
    // account- of loginlink in een item van de lijst zelf (niet in een submenu) kost punten: zo'n lijst is eerder een
    // service- of accountbalk, maar een hoofdmenu met "My account" erin valt niet weg (review 19 december 2026: elke lijst
    // met zo'n link ergens erin scoorde 0, en zonder lijst boven 0 bleef het menu leeg). Elke lijst met items scoort boven
    // 0; bij gelijke score wint de eerste. Een lijst binnen een menu-item is een submenu.
    var lijstItems = function (ul) { return Array.prototype.filter.call(ul.children, function (li) { return li.tagName === "LI" && li.querySelector("a,button,summary"); }); };
    var SERVICE_HREF = /^(tel|mailto):|\/(account|login|inloggen)(\/|$|\?)/i;
    var lijstScore = function (ul) {
      var lis = lijstItems(ul);
      if (lis.length === 0) return -1;
      var hrefs = Array.prototype.map.call(ul.querySelectorAll("a[href]"), function (a) { return a.getAttribute("href") || ""; });
      var service = lis.filter(function (li) { var a = li.querySelector("a[href]"); return !!a && SERVICE_HREF.test(a.getAttribute("href") || ""); }).length;
      var categorie = hrefs.filter(function (h) { return /collect|categor|shop|product/i.test(h); }).length;
      var sub = lis.filter(function (li) { return li.querySelector("ul, details, [class*='submenu' i], [class*='mega' i], [class*='dropdown' i]"); }).length;
      return Math.max(0.1, lis.length + 2 * sub + Math.min(categorie, 40) - 5 * service);
    };
    var lijst = Array.prototype.filter.call(hoofdnav.querySelectorAll("ul"), function (ul) {
      var li = ul.parentElement ? ul.parentElement.closest("li") : null;
      return !(li && hoofdnav.contains(li));
    }).map(function (ul) { return { ul: ul, score: lijstScore(ul) }; }).sort(function (a, b) { return b.score - a.score; })[0];
    if (lijst && lijst.score > 0) {
      var items = lijstItems(lijst.ul);
      topItems = items.length;
      menuItems = items.map(function (li) { var a = li.querySelector("a,button,summary"); return kort(a ? (a.innerText || a.getAttribute("aria-label") || "") : "", 40); })
        .filter(function (t) { return !!t; }).slice(0, 15);
    }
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
  // summary: het menu van een Shopify-thema als Dawn zit in <details><summary class="header__icon--menu"> (jury 17 december
  // 2026, derde ronde: elke Dawn-winkel kreeg "geen menuknop").
  document.querySelectorAll('button, a, summary, [role="button"], [aria-controls], [aria-expanded], [class*="hamburger" i], [class*="icon--menu" i]').forEach(function (b) {
    if (menuknop) return;
    var sig = klassen(b) + " " + (b.getAttribute("aria-label") || "") + " " + (b.innerText || "");
    if (RE.menu.test(sig) && zichtbaar(b) && b.getBoundingClientRect().top < Math.max(cfg.menuknopPx, cfg.menuknopFractie * H)) {
      menuknop = { zichtbaar: true, y: Math.round(b.getBoundingClientRect().top), elementId: registreer(b, "menuknop") };
    }
  });
  var menuLade = !!document.querySelector('details[id*="menu" i], details[class*="menu" i], [class*="menu-drawer" i], [id*="menu-drawer" i], [class*="mobile-menu" i], [id*="mobile-menu" i], [class*="nav-drawer" i], [class*="offcanvas" i], header-drawer');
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
  else if (ld.breadcrumb) bk = { elementId: null, tekst: "BreadcrumbList (JSON-LD)", alleenJsonLd: true };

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

  // Reviewwidgets op klasse of id. Geregistreerd wordt alleen het DIEPSTE zichtbare element met een beoordeling in de
  // tekst ("4,6 uit 5", "120 reviews"), van hoogstens 200 tekens en 40% van de schermhoogte, nooit body, header, nav of
  // een style of svg (jury 17 december 2026, derde ronde: de sitebrede wrapper van een widget, met de hele saleregel als
  // tekst, gold als review boven de vouw). Zonder zo'n element staat de widget alleen in reviewMarkup.
  var reviewMarkup = [];
  var RATING = /(\b[1-9][.,]\d|\b[1-9]\d* ?\/ ?(5|10)|\b[1-9][\d.,]* (reviews|beoordelingen|ervaringen|ratings)|out of 5|uit 5|sterren|stars)/i;
  var reviewKandidaten = [];
  Array.prototype.forEach.call(document.querySelectorAll("[class], [id]"), function (n) {
    var k = klassen(n);
    var m = k.match(RE.review);
    if (!m) return;
    if (reviewMarkup.length < 20 && reviewMarkup.indexOf(m[0]) < 0) reviewMarkup.push(m[0]);
    var tag = n.tagName;
    if (/^(BODY|HTML|HEADER|NAV|STYLE|SCRIPT|SVG|PATH|LINEARGRADIENT|CIRCLE|TEXT|G|USE|STOP)$/i.test(tag)) return;
    if (!zichtbaar(n)) return;
    var t = kort(n.innerText, 400);
    if (!t || t.length > 200 || !RATING.test(t)) return;
    if (n.getBoundingClientRect().height > 0.4 * H) return;
    reviewKandidaten.push(n);
  });
  reviewKandidaten.filter(function (n) { return !reviewKandidaten.some(function (x) { return x !== n && n.contains(x); }); })
    .sort(function (a, b) { return absY(a) - absY(b); }).slice(0, 4).forEach(function (n) { registreer(n, "review"); });

  // Een beoordeling of keurmerk in gewone TEKST, buiten een reviewwidget (jury 18 december 2026: "4.8 from 212 Google
  // reviews" en "BBB A+ accredited" in de hero werden niet gezien). Alleen korte, zichtbare elementen, het diepste; eerst
  // textContent (goedkoop), dan pas innerText.
  var RATING_T = re(cfg.rating), KEUR_T = re(cfg.keurmerkTekst);
  var tekstReview = [], tekstKeur = [];
  Array.prototype.forEach.call(document.querySelectorAll("p, span, div, li, a, strong, small, b, em, h2, h3, h4, h5, h6"), function (n) {
    if (tekstReview.length >= 40 && tekstKeur.length >= 40) return;
    if (n.children.length > 6) return;
    var tc = n.textContent || "";
    if (tc.length < 3 || tc.length > 300) return;
    var t = kort(n.innerText, 200);
    if (!t || t.length > 120) return;
    var isR = RATING_T.test(t), isK = !isR && KEUR_T.test(t);
    if (!isR && !isK) return;
    if (!zichtbaar(n) || n.getBoundingClientRect().height > 0.4 * H) return;
    (isR ? tekstReview : tekstKeur).push(n);
  });
  var diepste = function (lijst) { return lijst.filter(function (n) { return !lijst.some(function (x) { return x !== n && n.contains(x); }); }); };
  diepste(tekstReview).sort(function (a, b) { return absY(a) - absY(b); }).slice(0, 4).forEach(function (n) { registreer(n, "review"); });
  diepste(tekstKeur).sort(function (a, b) { return absY(a) - absY(b); }).slice(0, 4).forEach(function (n) { registreer(n, "keurmerk"); });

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
  // Het citaat is wat een bezoeker ziet (tekst of aria-label), nooit een klassenaam (jury 17 december 2026, derde ronde:
  // "mobile-sort-wrapper ... js-filter" stond als bewijs). Een element zonder tekst telt niet; het volgende wel.
  function vind(reg, sel) {
    var tekstVanEl = null;
    Array.prototype.some.call(document.querySelectorAll(sel), function (n) {
      if (!reg.test(klassen(n) + " " + (n.getAttribute("name") || "") + " " + (n.getAttribute("aria-label") || "") + " " + kort(n.innerText, 40))) return false;
      var t = kort(n.innerText || n.getAttribute("aria-label") || "", 60);
      if (!t && n.tagName === "SELECT") t = kort(Array.prototype.map.call(n.options || [], function (o) { return o.text; }).join(", "), 60);
      if (!t) return false;
      tekstVanEl = t;
      return true;
    });
    return tekstVanEl;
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
  // Nooit een bedrag van 0 en nooit een prijs uit het mandje of de kop (jury 17 december 2026, derde ronde: het totaal
  // "$0.00" van het minimandje werd de productprijs).
  prijzen = prijzen.filter(function (n) {
    var w = getal((n.innerText || "").match(RE.prijs) ? (n.innerText || "").match(RE.prijs)[0] : "");
    if (w === null || w <= 0) return false;
    var c = contextVan(n);
    return c.indexOf("mandje") < 0 && c.indexOf("header") < 0;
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
  // Aankondigingsbalken (announcement bar, sale-banner, promo-bar), ongeacht de positie: het diepste element met de
  // tekst van één belofte (jury 17 december 2026, derde ronde: een belofte over gratis verzending boven een bedrag stond in zo'n balk en
  // werd gemist).
  var balkTeksten = [];
  var balkElementen = [];
  Array.prototype.forEach.call(document.querySelectorAll('[class*="announcement" i], [id*="announcement" i], [class*="sale-banner" i], [class*="promo-bar" i], [class*="promobar" i], [class*="topbar" i], [class*="top-bar" i], [class*="ticker" i], [class*="marquee" i], [class*="usp-bar" i], [class*="usps" i]'), function (balk) {
    if (balkTeksten.length >= 12) return;
    Array.prototype.forEach.call(balk.querySelectorAll("*"), function (n) {
      if (balkTeksten.length >= 12 || !zichtbaar(n)) return;
      var t = kort(n.innerText, 200);
      if (!t || t.length < 6 || t.length > 120) return;
      // Alleen het element van één belofte: niet de balk zelf (blokken naast elkaar) en niet een omhulsel van één kind met
      // dezelfde tekst. Een kop met een regel eronder (onder elkaar) is één belofte en telt als geheel.
      if (balkElementen.some(function (x) { return x.contains(n); })) return;
      var metTekst = Array.prototype.filter.call(n.children, function (k) { return kort(k.innerText, 200).length > 0; });
      if (metTekst.some(function (k) { return kort(k.innerText, 200) === t; })) return;
      if (metTekst.length >= 2) {
        var onderElkaar = metTekst.every(function (k, i) { return i === 0 || k.getBoundingClientRect().top >= metTekst[i - 1].getBoundingClientRect().bottom - 2; });
        if (!onderElkaar) return;
      }
      if (balkTeksten.indexOf(t) >= 0) return;
      balkTeksten.push(t);
      balkElementen.push(n);
      registreer(n, "usp");
    });
  });
  Array.prototype.forEach.call(document.querySelectorAll("li"), function (li) {
    var t = (li.innerText || "").trim();
    if (!t || t.length > 120 || li.closest("nav")) return;
    // Een producttegel (afbeelding, productlink of prijs) of een reviewregel is geen vinklijst.
    if (li.querySelector('img, picture, a[href*="/product" i]') || RE.prijs.test(t) || contextVan(li).indexOf("review") >= 0) return;
    var vink = /^[✓✔☑✅]/.test(t) || /check|vink|tick|usp/i.test(klassen(li)) || !!li.querySelector("[class*='check' i], [class*='vink' i], [class*='tick' i], svg");
    if (vink && zichtbaar(li)) registreer(li, "vinklijst");
  });
  Array.prototype.forEach.call(document.querySelectorAll("[class*='usp' i]"), function (n) {
    var t = (n.innerText || "").trim();
    if (t && t.length <= 80 && n.children.length <= 3 && zichtbaar(n)) registreer(n, "usp");
  });

  // Beloften in een trust-, voordelen- of garantieblok (geen balk bovenaan, geen vinklijst): korte regels met een
  // USP-categorie, alleen binnen zo'n blok, of met een vertrouwensclaim ("Trusted by over 50,000"). Jury 18 december 2026:
  // vertrouwen, garantie, chat en experts op de productpagina werden gemist. Niet in menu, footer of mandje.
  var BELOFTE = re(cfg.belofte);
  var BLOK = /trust|benefit|feature|guarantee|warranty|promise|value-?prop|reason|why-|icon-?(text|list|row)|badge|perk|usp|highlight|assurance/i;
  var VERTROUWEN = /trusted by|happy customers|satisfied customers|tevreden klanten/i;
  var beloften = [];
  // Wat al als USP (balk, vinklijst, usp-klasse) geregistreerd is, telt niet nog een keer in stukken.
  var alUsp = [];
  gezien.forEach(function (id, el) { var e = elementen.find(function (x) { return x.id === id; }); if (e && (e.soorten.indexOf("usp") >= 0 || e.soorten.indexOf("vinklijst") >= 0)) alUsp.push(el); });
  Array.prototype.forEach.call(document.querySelectorAll("main li, main p, main span, main div, main a, main h3, main h4, header p, header span, header div"), function (n) {
    if (beloften.length >= 30 || n.children.length > 4 || n.closest("nav, footer")) return;
    var tc = n.textContent || "";
    if (tc.length < 6 || tc.length > 200) return;
    var t = kort(n.innerText, 200);
    if (!t || t.length < 6 || t.length > 100 || !BELOFTE.test(t)) return;
    // Een prijsregel ("Regular price ... Sale price ...") is geen belofte; de doorgestreepte prijs telt apart.
    if (RE.prijs.test(t) && /price|prijs/i.test(t)) return;
    var inBlok = false, a = n;
    for (var i = 0; i < 4 && a && a !== document.body; i++) { if (BLOK.test(klassen(a))) { inBlok = true; break; } a = a.parentElement; }
    if (!inBlok && !VERTROUWEN.test(t)) return;
    if (!zichtbaar(n) || contextVan(n).indexOf("mandje") >= 0) return;
    if (alUsp.some(function (x) { return x.contains(n) || n.contains(x); })) return;
    beloften.push(n);
  });
  diepste(beloften).slice(0, 20).forEach(function (n) { registreer(n, "usp"); });

  // Een doorgestreepte vergelijkingsprijs (s, del, strike, compare-at): een korting die de bezoeker ziet.
  Array.prototype.forEach.call(document.querySelectorAll('s, del, strike, [class*="compare-at" i], [class*="compare_at" i], [class*="was-price" i], [class*="old-price" i], [class*="price--old" i], [class*="price-old" i], [class*="price--compare" i]'), function (n) {
    if (n.children.length > 3) return;
    var t = (n.innerText || "").trim();
    if (!t || t.length > 30 || !RE.prijs.test(t) || !zichtbaar(n)) return;
    var c = contextVan(n);
    if (c.indexOf("mandje") >= 0 || c.indexOf("header") >= 0) return;
    if (elementen.filter(function (e) { return e.soorten.indexOf("doorgestreept") >= 0; }).length >= 5) return;
    registreer(n, "doorgestreept");
  });

  // Keuzes vóór de koopknop (variant, maat, kleur) en upsellblokken ("Complete your set"): #3 noemt wat er tussen prijs en
  // knop staat (jury 18 december 2026).
  var kiezers = 0;
  Array.prototype.forEach.call(document.querySelectorAll('form[action*="/cart/add" i] fieldset, form[action*="/cart/add" i] select, variant-selects, variant-radios, [class*="variant-picker" i], [class*="product-form__input" i], [class*="product-option" i], [class*="swatch-wrapper" i]'), function (n) {
    if (kiezers >= 6 || !zichtbaar(n)) return;
    if (elementen.some(function (e) { return e.soorten.indexOf("kiezer") >= 0 && gezien.get(n) === e.id; })) return;
    var ouder = n.parentElement && n.parentElement.closest('fieldset, variant-selects, variant-radios, [class*="variant-picker" i], [class*="product-form__input" i]');
    if (ouder && gezien.has(ouder)) return;
    // Een houder met meer keuzes (Shopify: variant-radios met een fieldset per optie): elke keuze apart (review 19 december
    // 2026: "Choose size" en "Choose fuel type" in één houder werd "1 keuze").
    var velden = n.tagName === "FIELDSET" ? [] : Array.prototype.filter.call(n.querySelectorAll("fieldset"), zichtbaar);
    if (velden.length >= 2) {
      velden.forEach(function (v) {
        if (kiezers >= 6 || elementen.some(function (e) { return e.soorten.indexOf("kiezer") >= 0 && gezien.get(v) === e.id; })) return;
        var vl = v.querySelector("legend, label");
        var vt = kort((vl && vl.innerText) || v.getAttribute("aria-label") || (v.innerText || "").split("\n")[0], 40);
        if (!vt) return;
        kiezers += 1;
        registreer(v, "kiezer", { tekst: vt });
      });
      return;
    }
    var leg = n.querySelector && n.querySelector("legend, label");
    var t = kort((leg && leg.innerText) || n.getAttribute("aria-label") || n.getAttribute("name") || (n.innerText || "").split("\n")[0], 40);
    if (!t) return;
    kiezers += 1;
    registreer(n, "kiezer", { tekst: t });
  });
  var UPSELL_KLASSE = /upsell|cross-?sell|complete-?(the|your)-?(look|set)|bundle|frequently|accessor|add-?ons?\b|complementary|product-?addon/i;
  var UPSELL_KOP = /complete (your|the) (set|look)|frequently bought|bought together|you('ll| will)? (may )?also need|add (an )?accessor|pair it with|maak (je|het) (set|compleet)|vaak samen gekocht|accessoires/i;
  var upsells = 0;
  Array.prototype.forEach.call(document.querySelectorAll("main section, main div, main aside, main h2, main h3, main h4, main h5, main p, main legend, main span, main strong, main label"), function (n) {
    if (upsells >= 4 || n.closest("footer, nav")) return;
    // Een kop: een kopelement, of een kort tekstelement (hoogstens twee kinderen) met de tekst van een upsellblok.
    var kop = /^H[2-5]$|^P$|^LEGEND$|^SPAN$|^STRONG$|^LABEL$/.test(n.tagName) || (n.tagName === "DIV" && n.children.length <= 2 && (n.textContent || "").length <= 60 && UPSELL_KOP.test(n.textContent || ""));
    var t = kop ? kort(n.innerText, 60) : "";
    var opKlasse = !kop && UPSELL_KLASSE.test(klassen(n));
    if (!(kop ? UPSELL_KOP.test(t) : opKlasse)) return;
    if (!zichtbaar(n)) return;
    var blok = kop ? (n.parentElement || n) : n;
    var titel = t || kort(((n.querySelector("h2, h3, h4, legend, p") || n).innerText || "").split("\n")[0], 60);
    if (!titel) return;
    if (elementen.some(function (e) { return e.soorten.indexOf("upsell") >= 0 && (gezien.get(blok) === e.id || e.tekst === titel); })) return;
    upsells += 1;
    registreer(blok, "upsell", { tekst: titel });
  });

  // De productgalerij: verschillende beelden, ook lui geladen (data-src, srcset) en verborgen dia's.
  var galerij = null;
  Array.prototype.forEach.call(document.querySelectorAll('[class*="gallery" i], [class*="product__media" i], [class*="product-media" i], [class*="product-images" i], [class*="product-photos" i], [class*="product-gallery" i], [class*="media-gallery" i], [class*="product-slider" i], [class*="product__thumbnails" i], [data-product-media], media-gallery'), function (g) {
    if (g.closest("footer, nav, header") || /recommend|related|upsell|cross|collection/i.test(klassen(g))) return;
    var bronnen = new Set();
    g.querySelectorAll("img, source").forEach(function (img) {
      var src = img.getAttribute("data-src") || img.getAttribute("src") || ((img.getAttribute("srcset") || img.getAttribute("data-srcset") || "").split(",")[0] || "").trim().split(" ")[0];
      if (!src || /^data:/.test(src)) return;
      var w = Number(img.getAttribute("width") || 0);
      if (w && w < 60) return;
      var naam = src.split("?")[0].split("/").pop().replace(/_(\d+x\d*|\d*x\d+|small|thumb|medium|large|grande|compact|master)(?=\.)/i, "");
      if (naam) bronnen.add(naam);
    });
    if (bronnen.size > 0 && (galerij === null || bronnen.size > galerij)) galerij = Math.min(bronnen.size, 60);
  });

  // Het hoofdgedeelte zonder header, menu en footer, en de getoonde variant.
  var mainEl = Array.prototype.find.call(document.querySelectorAll('main, [role="main"], #MainContent'), zichtbaar) || null;
  var hoofdTekst = mainEl ? (mainEl.innerText || "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, 30000) : null;
  var variantEl = document.querySelector('form[action*="/cart/add" i] [name="id"]');
  var geselecteerdeVariant = variantEl && variantEl.value ? String(variantEl.value) : null;
  if (!geselecteerdeVariant) { try { geselecteerdeVariant = new URL(location.href).searchParams.get("variant"); } catch (e) { /* geen adres */ } }

  // Contact
  // Alle tel-links, de zichtbare eerst (jury 18 december 2026: de eerste stond in een verborgen menu, en het nummer in de
  // hero werd niet gezien).
  var telAlle = Array.prototype.slice.call(document.querySelectorAll('a[href^="tel:"]'));
  var telZichtbaar = telAlle.filter(zichtbaar);
  // telLink is de eerste ZICHTBARE tel-link, of null: een verborgen link is geen contactbewijs (review 19 december 2026).
  var telA = telZichtbaar[0] || null;
  var telLinks = telZichtbaar.concat(telAlle.filter(function (a) { return telZichtbaar.indexOf(a) < 0; }))
    .map(function (a) { return a.getAttribute("href"); }).filter(function (h, i, l) { return h && l.indexOf(h) === i; }).slice(0, 10);
  var contactA = Array.prototype.find.call(document.querySelectorAll("a[href]"), function (a) { return /contact|klantenservice|customer-?service/i.test(a.getAttribute("href") + " " + a.innerText); });
  if (telZichtbaar[0]) registreer(telZichtbaar[0], "contact");

  // De valuta waarin de winkel de pagina toont (Shopify Markets: het land volgt vaak het IP-adres van de meting).
  var weergaveValuta = null;
  try { var sc = window.Shopify && window.Shopify.currency; if (sc && typeof sc.active === "string" && /^[A-Z]{3}$/.test(sc.active)) weergaveValuta = sc.active; } catch (e) { /* geen Shopify */ }

  // LCP, alleen ter informatie
  var lcp = null;
  try { var lst = performance.getEntriesByType("largest-contentful-paint"); if (lst && lst.length) lcp = Math.round(lst[lst.length - 1].startTime); } catch (e) { /* niet beschikbaar */ }

  return {
    url: cfg.url, eindUrl: location.href, viewport: cfg.viewport, breedte: W, hoogte: H,
    titel: kort(document.title, 200), h1: h1el ? kort(h1el.innerText, 200) : null,
    tekst: tekst.slice(0, 30000), tekstLengte: tekst.length,
    jsonLd: ld, ogType: og ? og.getAttribute("content") : null,
    elementen: elementen,
    nav: { aanwezig: !!hoofdnav && navLinks.length > 0, zichtbaar: navZichtbaar, topItems: topItems, links: navLinks, menuItems: menuItems },
    menuknop: menuknop, zoekveld: zoekveld, logoNaarHome: logoNaarHome, broodkruimels: bk,
    formulieren: formulieren, overlays: overlays, cmp: cmp, hosts: hosts,
    afbeeldingen: { groot: groot, altSrc: altSrc, galerij: galerij },
    horizontaleScroll: document.documentElement.scrollWidth > W + 2,
    tegels: tegels, filters: filters, sorteren: sorteren, productTelling: tel ? tel[0] : null, paginering: paginering,
    telLink: telA ? telA.getAttribute("href") : null, telLinks: telLinks, contactLink: contactA ? contactA.href : null,
    reviewMarkup: reviewMarkup, lcpMs: lcp,
    hoofdTekst: hoofdTekst, geselecteerdeVariant: geselecteerdeVariant, menuLade: menuLade,
    weergaveValuta: weergaveValuta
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
