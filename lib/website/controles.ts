// De vaste controles van de website-analyse: Second Opinion #1-6 en #8 (en #7 via usp-vergelijk.ts).
//
// Puur: (meting, klantkenmerken) -> WebsiteOordeel. Elk oordeel draagt zijn bewijs (url, viewport, element, citaat)
// en noemt de signalen die voor "Goed" bewezen moesten zijn (`vereist`). `uitkomst` hieronder borgt dat: een
// "Goed" zonder bewijs voor elk vereist signaal wordt "Voldoende". Een punt waarvan de benodigde pagina in geen
// enkele viewport gerenderd is, is "Niet beoordeeld" met de reden; nooit een oordeel op alleen de tekst.
//
// De drempels komen uit het ontwerp (docs/website-analyse.md). Wijzig ze eerst daar, dan hier, en meet tegen de lat
// (scripts/score-website-lat.mjs).

import { headlineH1Overlap } from "@/lib/analysis/landing-message-match";
import { median } from "@/lib/util/stats";
import { formatBedrag } from "@/lib/format/bedrag";
import { normaliseerUrl } from "./paginakeuze";
import {
  CTA_KIEZER, CTA_KOOP, GEEN_CTA, GEEN_INFO, menuknopBovenaan, zonderAfteller, MANDJE_HREF, NIET_CTA, PRIJS_BRON, REVIEW_HOSTS, TEKST, ctaIntentie, isConcreet, isPromotie,
  telefoonIn, uspCategorieenIn,
  type CtaIntentie,
} from "./signalen";
import {
  nietLeesbaarTekst, TELEFOON_PRIMAIR_AANDEEL, type Bewijs, type ElementFeit, type JsonLdOffer, type KlantKenmerken, type NietLeesbaarReden, type PaginaFeiten,
  type PaginaType, type Viewport, type WebsiteOordeel, type WebsitePunt, type WebsiteScore,
} from "./types";

/** Eén gemeten pagina: de feiten per viewport die gerenderd zijn, en de reden per viewport die het niet werd. */
export interface PaginaMeting {
  url: string;
  type: PaginaType;
  feiten: Partial<Record<Viewport, PaginaFeiten>>;
  redenen: Partial<Record<Viewport, NietLeesbaarReden>>;
  /** Per viewport die niet laadde: de HTTP-status (als er een antwoord was) en wat de renderer erbij zei. */
  details?: Partial<Record<Viewport, { httpStatus: number | null; detail: string }>>;
}

export interface WebsiteMeting {
  paginas: PaginaMeting[];
}

// ── Hulpjes ─────────────────────────────────────────────────────────────────

function vanType(m: WebsiteMeting, ...typen: PaginaType[]): PaginaMeting[] {
  return typen.flatMap((t) => m.paginas.filter((p) => p.type === t));
}

function gerenderd(p: PaginaMeting): boolean {
  return !!(p.feiten.desktop || p.feiten.mobiel);
}

/** De tekst van de reden van één viewport, met de HTTP-status erbij als die er was. */
function redenTekst(p: PaginaMeting, vp: Viewport): string | null {
  const r = p.redenen[vp];
  if (!r) return null;
  const d = p.details?.[vp];
  return nietLeesbaarTekst(r, d?.httpStatus ?? null, d?.detail ?? null);
}

/** Een productadres (Shopify /products/, WooCommerce /product/): dat is nooit de categoriepagina. */
function isProductAdres(url: string): boolean {
  try {
    return /\/products?\//i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/** De redenen van deze pagina's, elke tekst één keer. */
function redenenVan(paginas: readonly PaginaMeting[]): string[] {
  return [...new Set(paginas.flatMap((x) => (["desktop", "mobiel"] as Viewport[]).map((vp) => redenTekst(x, vp))).filter((t): t is string => !!t))];
}

/** "de website kon niet worden geladen (robots.txt ...)" voor de pagina's van deze typen; null als er geen was. */
function nietGeladenReden(m: WebsiteMeting, typen: PaginaType[], wat: string): string {
  const p = vanType(m, ...typen);
  if (p.length === 0) return `Niet beoordeeld: geen ${wat} gevonden om te meten.`;
  const redenen = redenenVan(p);
  return `Niet beoordeeld: de website kon niet worden geladen (${redenen.length > 0 ? redenen.join("; ") : "onbekende reden"}).`;
}

const TAGNAMEN = new Set(["div", "span", "section", "p", "a", "li", "ul", "ol", "button", "img", "svg", "main", "header", "nav", "footer",
  "article", "aside", "form", "input", "body", "html", "b", "strong", "i", "em", "small", "label", "summary", "details", "picture", "figure"]);

/**
 * Een citaat dat iets bewijst: niet leeg, geen leeg aanhalingsteken ("o.a. \"\""), geen kale tagnaam ("div") en geen
 * rij CSS-klassen ("mobile-sort-wrapper js-filter"). Jury 17 december 2026, derde ronde: alle drie stonden als bewijs in
 * het rapport.
 */
export function geldigCitaat(citaat: string | null | undefined): boolean {
  const t = (citaat ?? "").replace(/\s+/g, " ").trim();
  // Een leeg aanhalingsteken, niet een inch-teken na een getal ("12'' thick").
  if (!t || /(^|[^0-9])(""|'')/.test(t)) return false;
  if (TAGNAMEN.has(t.replace(/[<>/]/g, "").toLowerCase())) return false;
  return !isKlassenRij(t.split(" "));
}

/** Een klassenaam: begint met een letter, kleine letters en cijfers, met minstens één - of _ ("js-filter", "grid__item"). */
const KLASSE_TOKEN = /^[a-z][a-z0-9]*(?:[_-]+[a-z0-9]+)+$/;
/** Typische voor- en achtervoegsels van een klassenaam (BEM, utility-klassen, thema's). */
const KLASSE_VOORVOEGSEL = /^(js|is|has|no|u|c|o|l|t|col|row|btn|nav|icon|grid|flex|wrapper|container|mobile|desktop|product|collection|card|header|footer|section|block)-/;
const KLASSE_ACHTERVOEGSEL = /-(wrapper|container|inner|outer|item|items|list|btn|button|icon|toggle|block|section|grid|row|col|content|link|title|label|trigger|drawer|modal)$/;

/**
 * Een rij CSS-klassen ("mobile-sort-wrapper js-filter"). Eén woord is alleen een klassenaam als
 * het er ook zo uitziet (__, --, _, twee of meer streepjes, of een vast voor- of achtervoegsel): "30-day returns",
 * "in-stock", "x-large" en "e-bike" zijn gewone tekst (review 17 december 2026).
 */
function isKlassenRij(tokens: string[]): boolean {
  if (tokens.length === 0) return false;
  const sterk = (w: string) => KLASSE_TOKEN.test(w) && (/_|--/.test(w) || (w.match(/-/g)?.length ?? 0) >= 2 || KLASSE_VOORVOEGSEL.test(w) || KLASSE_ACHTERVOEGSEL.test(w));
  // Een rij: elk woord in kleine letters en zonder leestekens ("popover collection-sort-popover"), met minstens één
  // woord dat duidelijk een klassenaam is, of elk woord met een streepje.
  if (tokens.length > 1) return tokens.every((w) => /^[a-z][a-z0-9]*(?:[_-]+[a-z0-9]+)*$/.test(w)) && (tokens.some(sterk) || tokens.every((w) => KLASSE_TOKEN.test(w)));
  return sterk(tokens[0]);
}

function bewijsEl(f: PaginaFeiten, signaal: string, el: ElementFeit | null | undefined, citaat?: string): Bewijs | null {
  if (!el) return null;
  const c = (citaat ?? el.tekst).replace(/\s+/g, " ").trim();
  if (!geldigCitaat(c)) return null;
  return { signaal, url: f.eindUrl || f.url, viewport: f.viewport, elementId: el.id, citaat: c.slice(0, 120) };
}

function bewijsTekst(f: PaginaFeiten, signaal: string, citaat: string | null | undefined): Bewijs | null {
  if (!citaat || !geldigCitaat(citaat)) return null;
  return { signaal, url: f.eindUrl || f.url, viewport: f.viewport, citaat: citaat.replace(/\s+/g, " ").trim().slice(0, 120) };
}

/** De gemeten pagina zelf als bewijs bij een oordeel over iets dat ONTBREEKT (titel of kop van de pagina). */
function paginaBewijs(f: PaginaFeiten, signaal: string): Bewijs | null {
  return bewijsTekst(f, signaal, `gemeten pagina: ${f.h1 ?? f.titel ?? f.eindUrl}`) ?? bewijsTekst(f, signaal, `gemeten pagina: ${f.eindUrl || f.url}`);
}

function element(f: PaginaFeiten, id: string | null | undefined): ElementFeit | null {
  return id ? f.elementen.find((e) => e.id === id) ?? null : null;
}

function metSoort(f: PaginaFeiten, soort: string): ElementFeit[] {
  return f.elementen.filter((e) => e.soorten.includes(soort));
}

function tekstMatch(f: PaginaFeiten, re: RegExp): string | null {
  const m = f.tekst.match(re);
  return m ? m[0] : null;
}

/**
 * Het oordeel met zijn bewijs. "Goed" alleen als elk vereist signaal een bewijs heeft; anders "Voldoende", met de
 * ontbrekende signalen in de toelichting.
 */
function uitkomst(punt: WebsitePunt, score: WebsiteScore, toelichting: string, bewijzen: Array<Bewijs | null>, vereist: string[] = [], opmerkingen: string[] = []): WebsiteOordeel {
  const bewijs = bewijzen.filter((b): b is Bewijs => !!b && geldigCitaat(b.citaat));
  let s = score;
  let t = toelichting;
  // Geen Onvoldoende zonder bewijs (jury 17 december 2026, derde ronde: #3 was Onvoldoende zonder één element of citaat).
  if (s === "onvoldoende" && bewijs.length === 0) {
    return { punt, score: "niet_beoordeeld", toelichting: `Niet beoordeeld: de meting wijst op een tekortkoming (${t.replace(/\.$/, "")}), maar er is geen element of citaat als bewijs vastgelegd.`, bewijs: [], ...(opmerkingen.length > 0 ? { opmerkingen } : {}) };
  }
  if (s === "goed") {
    const zonder = vereist.filter((v) => !bewijs.some((b) => b.signaal === v));
    if (vereist.length === 0 || zonder.length > 0) {
      s = "voldoende";
      t = `${t} (Geen bewijs voor: ${zonder.length > 0 ? zonder.join(", ") : "vereiste signalen"}; daarom niet Goed.)`;
    }
  }
  return { punt, score: s, toelichting: t, bewijs, ...(vereist.length > 0 ? { vereist } : {}), ...(opmerkingen.length > 0 ? { opmerkingen } : {}) };
}

/**
 * "mobiel niet gemeten (de pagina laadde niet op tijd)": een viewport die niet laadde is GEEN gebrek van de site (review
 * 17 december 2026). Hij staat als opmerking bij het oordeel en houdt via `vereist` alleen "Goed" tegen; hij telt nooit
 * als afwijking.
 */
function nietGemetenOpmerking(p: PaginaMeting, vp: Viewport): string {
  const r = redenTekst(p, vp);
  return `${vp === "mobiel" ? "Mobiel" : "Desktop"} niet gemeten${r ? ` (${r})` : ""}; het oordeel rust alleen op ${vp === "mobiel" ? "desktop" : "mobiel"} en kan daarom niet Goed zijn.`;
}

function nietBeoordeeld(punt: WebsitePunt, toelichting: string): WebsiteOordeel {
  return { punt, score: "niet_beoordeeld", toelichting, bewijs: [] };
}

// ── De primaire CTA (gedeeld door #3, #4 en #5) ─────────────────────────────

export interface CtaKeuze {
  dominant: ElementFeit;
  intentie: CtaIntentie;
  /** Prominentie van de dominante tegenover de volgende met een andere intentie (Infinity als er geen is). */
  verhouding: number;
  /** De volgende knop met een andere actie (de concurrent in `verhouding`), als die er is. */
  concurrent?: ElementFeit;
}

/**
 * Een contrast onder 1,2 bij een zichtbare knop met tekst is een meetfout (de achtergrond kwam van een verloop, afbeelding
 * of pseudo-element), geen onleesbare knop: dan geldt het WCAG-minimum 4,5 als onbekend contrast.
 */
function contrastVan(e: ElementFeit): number {
  const c = e.contrast ?? 1;
  return c < 1.2 && e.knopachtig ? 4.5 : Math.max(1, c);
}

function prominentie(e: ElementFeit): number {
  return e.breedte * e.hoogte * contrastVan(e) * (e.knopachtig ? 1.5 : 1);
}

/**
 * Kan dit element de CTA van de pagina zijn? Nooit: een kop-, menu- of mandjelink (header, nav, minicart, /cart,
 * /checkout, /account), een knop in de footer of in een reviewwidget, een review- of ratingbalk, een galerij- of
 * fotoknop, zoom, cookie, taal of valuta. Jury 17 december 2026, derde ronde: "Checkout" uit het minimandje, de
 * reviewbalk "4.5 120 Reviews" en "Load image 1 in gallery view" werden de CTA.
 */
export function isCtaKandidaat(e: ElementFeit): boolean {
  if (!e.soorten.includes("cta") || !e.zichtbaar || !e.tekst || e.y < 0) return false;
  if (e.soorten.includes("review") || e.soorten.includes("menuknop") || e.soorten.includes("zoek") || e.soorten.includes("keurmerk")) return false;
  const ctx = e.context ?? [];
  if (ctx.includes("mandje") || ctx.includes("review") || ctx.includes("footer") || ctx.includes("nav")) return false;
  if (ctx.includes("header") && !ctx.includes("productformulier")) return false;
  if (GEEN_CTA.test(e.tekst) || NIET_CTA.test(e.tekst)) return false;
  if (e.href && MANDJE_HREF.test(e.href)) return false;
  return true;
}

/** De intentie die bij de klant past: een webshop koopt, een leadklant vraagt aan. */
function gewensteIntentie(k: KlantKenmerken | null | undefined): CtaIntentie | null {
  if (!k) return null;
  if (k.conversie === "transactie") return "transactie";
  if (k.conversie === "lead") return "lead";
  return k.webshop ? "transactie" : null;
}

function plaatsRang(e: ElementFeit): number {
  const ctx = e.context ?? [];
  return ctx.includes("productformulier") ? 0 : ctx.includes("main") ? 1 : 2;
}

/**
 * De primaire CTA van een pagina, voor #3, #4 en #5 dezelfde keuze (jury 17 december 2026, derde ronde: #3 zei "CTA onder
 * de vouw" terwijl #4 ADD TO CART boven de vouw vond). Eerst de CTA met de intentie van de klant (bij een webshop de
 * transactie, ook een configurator), in het productformulier, dan in main, dan elders; daarbinnen de meest prominente.
 * Zonder zo'n CTA de meest prominente kandidaat. Met `alleenBoven` alleen kandidaten boven de vouw.
 */
export function primaireCta(f: PaginaFeiten, k?: KlantKenmerken | null, opties: { alleenBoven?: boolean } = {}): CtaKeuze | null {
  const kandidaten = f.elementen.filter((e) => isCtaKandidaat(e) && (!opties.alleenBoven || e.bovenVouw));
  if (kandidaten.length === 0) return null;
  const gewenst = gewensteIntentie(k);
  // Zonder CTA met de gewenste intentie: eerst een andere actie (transactie of lead), pas dan de rest (een kleurstaal of
  // maatkeuze is geen CTA, ook al is hij groot).
  const passend = gewenst ? kandidaten.filter((e) => ctaIntentie(e.tekst) === gewenst) : [];
  const actie = kandidaten.filter((e) => { const i = ctaIntentie(e.tekst); return i === "transactie" || i === "lead"; });
  const pool = passend.length > 0 ? passend : actie.length > 0 ? actie : kandidaten;
  // Binnen de beste plaats (productformulier, main, elders) de bovenste van de knoppen die minstens half zo prominent zijn
  // als de grootste: twee gelijkwaardige koopknoppen ("Kies je opstelling" en verderop "+ Kies") geven de eerste.
  const rang = Math.min(...pool.map(plaatsRang));
  const opPlaats = pool.filter((e) => plaatsRang(e) === rang);
  // Een rechtstreekse koopknop gaat binnen dezelfde plaats voor op een configurator- of optieknop ("Choose options" boven
  // "Add to cart").
  const koop = opPlaats.filter((e) => CTA_KOOP.test(e.tekst));
  const inRang = koop.length > 0 ? koop : opPlaats;
  const max = Math.max(...inRang.map(prominentie));
  const dominant = inRang.filter((e) => prominentie(e) >= 0.5 * max).sort((a, b) => a.y - b.y || prominentie(b) - prominentie(a))[0];
  const intentie = ctaIntentie(dominant.tekst);
  // De concurrentie: een andere ACTIE (kopen, aanvragen, of een vage "lees meer") in hetzelfde zicht (boven de vouw als de
  // CTA daar staat). Een accordeon- of tabknop ("Product specifications") is geen concurrerende actie (naspel jury 18
  // december 2026: op mobiel, waar de koopknop onder de vouw staat, won zo'n accordeon de vergelijking). Een tel- of
  // mailto-link is een PARALLEL pad, geen concurrent (review 19 december 2026: "Call us" heette een concurrent van de
  // configurator bij een winkel waar de telefoon de meeste verkopen brengt).
  const parallel = (x: ElementFeit) => !!x.href && /^(tel|mailto):/i.test(x.href);
  const volgende = kandidaten
    .filter((x) => x !== dominant && !parallel(x) && ctaIntentie(x.tekst) !== intentie && ctaIntentie(x.tekst) !== "anders" && (!dominant.bovenVouw || x.bovenVouw))
    .sort((a, b) => prominentie(b) - prominentie(a))[0];
  return { dominant, intentie, verhouding: volgende ? prominentie(dominant) / Math.max(1, prominentie(volgende)) : Infinity, ...(volgende ? { concurrent: volgende } : {}) };
}

/** "op 1027 px (scherm 768 px hoog)" */
function positie(e: ElementFeit, f: PaginaFeiten): string {
  return `op ${Math.round(e.y)} px (scherm ${f.hoogte} px hoog)`;
}

function intentiePast(intentie: CtaIntentie, k: KlantKenmerken): boolean {
  if (k.conversie === "transactie") return intentie === "transactie";
  if (k.conversie === "lead") return intentie === "lead";
  return intentie === "transactie" || intentie === "lead";
}

/** De eerste gerenderde LP, anders de eerste gerenderde PDP (de pagina waarop #3 en #4 rusten). */
export function conversiePagina(m: WebsiteMeting): PaginaMeting | null {
  return vanType(m, "lp").find(gerenderd) ?? vanType(m, "pdp").find(gerenderd) ?? null;
}

// ── #1 Navigatie ────────────────────────────────────────────────────────────

/** Een adres om menulinks mee te vergelijken: zonder tracking, zonder www, zonder slash aan het eind. */
export function menuSleutel(url: string | null | undefined): string | null {
  const n = normaliseerUrl(url);
  if (!n) return null;
  const u = new URL(n);
  u.hostname = u.hostname.replace(/^www\./, "");
  u.pathname = u.pathname.replace(/\/+$/, "") || "/";
  return u.toString();
}

/**
 * Staan de broodkruimels zichtbaar op de pagina? Nee bij alleen een BreadcrumbList in de JSON-LD (`alleenJsonLd`, of bij een
 * oudere meting de tekst "BreadcrumbList (JSON-LD)"). Jury 19 december 2026.
 */
export function zichtbareBroodkruimels(bk: PaginaFeiten["broodkruimels"]): boolean {
  if (!bk) return false;
  return !bk.alleenJsonLd && !/\(JSON-LD\)\s*$/i.test(bk.tekst);
}

export function controleerNavigatie(m: WebsiteMeting, k: KlantKenmerken): WebsiteOordeel {
  const home = vanType(m, "home")[0];
  const d = home?.feiten.desktop;
  const mob = home?.feiten.mobiel;
  if (!home || !d) return nietBeoordeeld(1, home && mob ? "Niet beoordeeld: de homepage is op desktop niet geladen; de navigatie is daar niet te zien." : nietGeladenReden(m, ["home"], "homepage"));
  // Alleen een navigatielink MET tekst als bewijs (jury 17 december 2026, derde ronde: 9 items, o.a. "").
  const navEl = metSoort(d, "nav").find((e) => e.zichtbaar && e.tekst.trim()) ?? metSoort(d, "nav").find((e) => e.zichtbaar);
  if (!d.nav.zichtbaar || !navEl) {
    return uitkomst(1, "onvoldoende", "Op desktop staat op de homepage geen zichtbare navigatie.", [paginaBewijs(d, "geen_navigatie")]);
  }
  // Het citaat is een item van het hoofdmenu (jury 18 december 2026: "o.a. Live Chat" kwam uit de servicebalk erboven).
  const voorbeeld = (d.nav.menuItems ?? []).find((t) => /[a-z]{3}/i.test(t))
    ?? d.nav.links.find((l) => l.zichtbaar && /[a-z]{3}/i.test(l.tekst) && !/^(tel|mailto):/i.test(l.href))?.tekst
    ?? d.nav.links.find((l) => l.zichtbaar && l.tekst.trim())?.tekst ?? navEl.tekst;
  const bewijs: Array<Bewijs | null> = [voorbeeld.trim() ? bewijsEl(d, "navigatie", navEl, `${d.nav.topItems} items, o.a. "${voorbeeld.trim()}"`) : bewijsEl(d, "navigatie", navEl, `${d.nav.topItems} items in de hoofdnavigatie`)];
  const afwijkingen: string[] = [];
  const opmerkingen: string[] = [];
  const vereist = ["navigatie", "menuknop_mobiel"];
  if (mob) {
    // Bovenaan: dezelfde grens als waarmee de extractie de knop zocht (signalen.ts, menuknopBovenaan).
    const knop = mob.menuknop && mob.menuknop.zichtbaar && menuknopBovenaan(mob.menuknop.y, mob.hoogte) ? element(mob, mob.menuknop.elementId) : null;
    if (knop) bewijs.push(bewijsEl(mob, "menuknop_mobiel", knop, knop.tekst || "menuknop"));
    else if (mob.nav.zichtbaar) bewijs.push(bewijsEl(mob, "menuknop_mobiel", metSoort(mob, "nav").find((e) => e.zichtbaar), "navigatie zichtbaar op mobiel"));
    // De pagina heeft wel een menulade, maar de meting vond de knop niet: dat is een gat in de meting, geen gebrek van de
    // site (jury 17 december 2026, derde ronde: een Dawn-menuknop in <summary> werd niet gezien en werd "Onvoldoende, Hoog").
    else if (mob.menuLade) return nietBeoordeeld(1, "Niet beoordeeld: op mobiel is de navigatie ingeklapt en de pagina heeft een menulade, maar de meting vond de knop die hem opent niet; controleer de menuknop met de hand.");
    else return uitkomst(1, "onvoldoende", "Op mobiel is de navigatie verborgen en staat er geen zichtbare menuknop bovenaan.", [...bewijs, paginaBewijs(mob, "geen_menuknop_mobiel")]);
  } else {
    opmerkingen.push(nietGemetenOpmerking(home, "mobiel"));
  }
  if (d.nav.topItems > 12) afwijkingen.push(`${d.nav.topItems} items in de hoofdnavigatie (meer dan 12)`);
  if (d.nav.topItems > 0 && d.nav.topItems < 3) afwijkingen.push(`maar ${d.nav.topItems} items in de hoofdnavigatie`);
  if (k.webshop) {
    vereist.push("zoekveld");
    const z = d.zoekveld ? element(d, d.zoekveld.elementId) : mob?.zoekveld ? element(mob, mob.zoekveld.elementId) : null;
    if (z) bewijs.push(bewijsEl(d.zoekveld ? d : mob!, "zoekveld", z, z.tekst || "zoekveld"));
    else afwijkingen.push("geen zoekveld bij een webshop");
  }
  const diep = vanType(m, "pdp", "plp").filter(gerenderd);
  if (diep.length > 0) {
    vereist.push("broodkruimels");
    // Alleen ZICHTBARE broodkruimels tellen (jury 19 december 2026: een BreadcrumbList in de JSON-LD gaf "Goed", terwijl er op de
    // pagina niets stond). Die van alleen de JSON-LD staan erbij als afwijking.
    const diepeFeiten = diep.map((p) => p.feiten.desktop ?? p.feiten.mobiel!);
    const metBk = diepeFeiten.find((f) => f.broodkruimels && zichtbareBroodkruimels(f.broodkruimels));
    if (metBk) bewijs.push(element(metBk, metBk.broodkruimels!.elementId) ? bewijsEl(metBk, "broodkruimels", element(metBk, metBk.broodkruimels!.elementId), metBk.broodkruimels!.tekst) : bewijsTekst(metBk, "broodkruimels", metBk.broodkruimels!.tekst));
    else if (diepeFeiten.some((f) => f.broodkruimels)) afwijkingen.push("broodkruimels alleen in de productgegevens (JSON-LD), niet zichtbaar op de product- of categoriepagina");
    else afwijkingen.push("geen broodkruimels op de product- of categoriepagina");
  }
  const plp = vanType(m, "plp").find(gerenderd);
  if (plp) {
    const alle = new Set(d.nav.links.map((l) => menuSleutel(l.href)));
    // Alleen een kanttekening: de gemeten categoriepagina kan via een landingspagina gekozen zijn, en de klikdiepte meet
    // de analyse niet (review 17 december 2026: het ontwerp zegt diepte hoogstens 2 is goed, dat is hier niet te bewijzen).
    // Apex en www en een slash aan het eind zijn hetzelfde adres, en het eindadres na de doorverwijzing telt (jury 18
    // december 2026: "staat niet in het menu" terwijl er zeven links naar de pagina stonden, op www).
    const plpAdressen = [plp.url, plp.feiten.desktop?.eindUrl, plp.feiten.mobiel?.eindUrl].map(menuSleutel).filter((u): u is string => !!u);
    if (!plpAdressen.some((u) => alle.has(u))) opmerkingen.push("De gemeten categoriepagina staat niet in het menu van de homepage (ook niet in een submenu); de klikdiepte is niet gemeten.");
  }
  if (afwijkingen.length === 0) return uitkomst(1, "goed", `Navigatie met ${d.nav.topItems} items, bereikbaar op mobiel${k.webshop ? ", met zoekveld" : ""}${diep.length > 0 ? " en broodkruimels" : ""}.`, bewijs, vereist, opmerkingen);
  if (afwijkingen.length <= 2) return uitkomst(1, "voldoende", `Navigatie aanwezig, maar: ${afwijkingen.join("; ")}.`, bewijs, vereist, opmerkingen);
  return uitkomst(1, "onvoldoende", `Navigatie met meerdere tekortkomingen: ${afwijkingen.join("; ")}.`, bewijs, vereist, opmerkingen);
}

// ── #2 Vertrouwen ───────────────────────────────────────────────────────────

function reviewHosts(f: PaginaFeiten): string[] {
  return f.hosts.filter((h) => REVIEW_HOSTS.some((r) => h === r || h.endsWith(`.${r}`)));
}

/** Een zichtbare beoordeling: "4,6 uit 5", "120 reviews", "4.7/5". */
// Een score en een aantal van minstens 1: "0 reviews" of "0.0" van een lege widget is geen beoordeling (review 19 december 2026).
const ZICHTBARE_BEOORDELING = /(\b[1-9][.,]\d\b|\b[1-9] ?\/ ?(5|10)\b|\b[1-9][\d.,]* (reviews|beoordelingen|ervaringen|ratings)|sterren|stars|★)/i;

const REVIEW_AANBIEDER: ReadonlyArray<[RegExp, string]> = [
  [/jdgm|judge/i, "Judge.me"], [/yotpo/i, "Yotpo"], [/trustpilot/i, "Trustpilot"], [/kiyoh|klantenvertellen/i, "Kiyoh"],
  [/feedback/i, "Feedback Company"], [/webwinkelkeur/i, "WebwinkelKeur"], [/trusted/i, "Trusted Shops"], [/ekomi/i, "eKomi"],
  [/reviews-?io/i, "REVIEWS.io"], [/trustindex|ti-widget/i, "Trustindex"], [/elfsight/i, "Elfsight"], [/feefo/i, "Feefo"],
  [/thuiswinkel/i, "Thuiswinkel Waarborg"],
];

function aanbiederVan(markup: readonly string[]): string | null {
  for (const m of markup) for (const [re, naam] of REVIEW_AANBIEDER) if (re.test(m)) return naam;
  return null;
}

/**
 * Een review- of keurmerkelement dat als bewijs kan dienen: een keurmerk (afbeelding), of een element met een zichtbare
 * beoordeling, kort (hoogstens 200 tekens) en niet hoger dan 40% van het scherm (jury 17 december 2026, derde ronde: de
 * sitebrede wrapper van een widget gold als "review boven de vouw", met de saleregel als citaat).
 */
function bruikbaarReview(e: ElementFeit, f: PaginaFeiten): boolean {
  if (!e.zichtbaar) return false;
  if (e.soorten.includes("keurmerk")) return true;
  if (!e.soorten.includes("review")) return false;
  if (["body", "html", "header", "nav", "main"].includes(e.tag)) return false;
  return e.tekst.length > 0 && e.tekst.length <= 200 && e.hoogte <= 0.4 * f.hoogte && ZICHTBARE_BEOORDELING.test(e.tekst);
}

export function controleerVertrouwen(m: WebsiteMeting): WebsiteOordeel {
  const paginas = vanType(m, "home", "pdp", "lp").filter(gerenderd);
  if (paginas.length === 0) return nietBeoordeeld(2, nietGeladenReden(m, ["home", "pdp", "lp"], "homepage, product- of landingspagina"));
  const feiten = paginas.flatMap((p) => [p.feiten.desktop, p.feiten.mobiel].filter((f): f is PaginaFeiten => !!f));
  let boven: Bewijs | null = null;
  let ergens: Bewijs | null = null;
  let alleenCode: Bewijs | null = null;
  let contact: Bewijs | null = null;
  let https: Bewijs | null = null;
  for (const f of feiten) {
    const elBoven = f.elementen.find((e) => bruikbaarReview(e, f) && e.bovenVouw);
    if (!boven && elBoven) boven = bewijsEl(f, "review_boven_vouw", elBoven);
    if (!ergens) {
      const el = f.elementen.find((e) => bruikbaarReview(e, f));
      const host = reviewHosts(f)[0];
      ergens = (el ? bewijsEl(f, "review", el) : null)
        ?? (host ? bewijsTekst(f, "review", `script van ${host}`) : null)
        ?? (f.jsonLd.aggregateRating ? bewijsTekst(f, "review", `AggregateRating ${f.jsonLd.aggregateRating.waarde ?? ""} (JSON-LD)`) : null)
        ?? bewijsTekst(f, "review", tekstMatch(f, TEKST.ratingTekst));
    }
    if (!alleenCode && f.reviewMarkup.length > 0) {
      const naam = aanbiederVan(f.reviewMarkup);
      alleenCode = bewijsTekst(f, "review_code", `reviewwidget${naam ? ` van ${naam}` : ""} in de code van de pagina, zonder zichtbare beoordeling`);
    }
    if (!contact) {
      // Het eerste ZICHTBARE telefoonnummer, in elk land (jury 18 december 2026: alleen de eerste tel-link werd gelezen, die
      // stond in een verborgen menu, en alleen Nederlandse nummers in de tekst; een Amerikaans nummer in de hero werd
      // "contactpagina").
      // Een verborgen tel-link is geen bewijs (review 19 december 2026): alleen een zichtbaar contactelement, een nummer in de
      // zichtbare tekst, of de eerste ZICHTBARE tel-link (telLink; telLinks bevat ook verborgen links).
      const telEl = metSoort(f, "contact").find((e) => e.zichtbaar);
      contact = (telEl ? bewijsEl(f, "contact", telEl, telEl.href ?? telEl.tekst) : null)
        ?? bewijsTekst(f, "contact", telefoonIn(f.tekst) ?? f.telLink ?? (f.contactLink ? `contactpagina ${f.contactLink}` : null));
    }
    if (!https && /^https:/i.test(f.eindUrl)) https = bewijsTekst(f, "https", f.eindUrl);
  }
  const cmp = feiten.find((f) => f.cmp)?.cmp ?? null;
  if (!boven && !ergens) {
    if (alleenCode) {
      return uitkomst(2, "voldoende", "Er staat een reviewwidget in de code, maar de meting zag geen zichtbare beoordeling (score of aantal reviews); hoogstens Voldoende tot die zichtbaar is.", [alleenCode, contact, https], ["review_boven_vouw", "contact", "https"]);
    }
    if (cmp) return nietBeoordeeld(2, `Niet beoordeeld: geen review- of keurmerksignaal gevonden, maar de cookiebanner (${cmp}) kan een reviewwidget tegenhouden tot er toestemming is; de meting klikt die niet weg.`);
    return uitkomst(2, "onvoldoende", "Op geen enkele gemeten pagina een review- of keurmerksignaal (widget, beoordeling, keurmerklogo).", [contact, https]);
  }
  const vereist = ["review_boven_vouw", "contact", "https"];
  if (boven && contact && https) return uitkomst(2, "goed", "Review- of keurmerksignaal boven de vouw, met contactgegevens en https.", [boven, contact, https], vereist);
  const mist = [!boven ? "reviews of keurmerk alleen onder de vouw of in de footer" : null, !contact ? "geen telefoonnummer of contactpagina gevonden" : null, !https ? "niet via https" : null].filter(Boolean);
  return uitkomst(2, "voldoende", `Vertrouwenssignalen aanwezig, maar: ${mist.join("; ")}.`, [boven ?? ergens, contact, https], vereist);
}

// ── #3 Frictieloos pad ──────────────────────────────────────────────────────

/** Een knop telt als boven de vouw als minstens de helft van zijn hoogte binnen het scherm staat. */
export const ZICHTBAAR_DEEL_MIN = 0.5;

/**
 * Staat dit element ECHT boven de vouw? De extractie zet `bovenVouw` zodra de bovenkant binnen het scherm ligt; een knop
 * waarvan minder dan de helft zichtbaar is, telt niet (jury 18 december 2026: "Goed" bij een knop waarvan maar een paar pixels in beeld stonden).
 */
export function echtBovenVouw(e: ElementFeit, f: PaginaFeiten): boolean {
  if (!e.bovenVouw) return false;
  if (e.hoogte <= 0) return true;
  return f.hoogte - e.y >= ZICHTBAAR_DEEL_MIN * e.hoogte;
}

/** Het aandeel van desktop alleen, of null als alleen het mobiele aandeel bekend is (oudere invoer). */
function desktopAlleen(k: KlantKenmerken | null | undefined): number | null {
  const d = k?.desktopAandeel;
  return d === null || d === undefined || !Number.isFinite(d) ? null : d;
}

/**
 * Het scherm met het grootste deel van de advertentiekosten: het grootste van mobiel en desktop (tablet en tv tellen bij
 * geen van beide), of null als dat onbekend is. Jury 18 december 2026: #4 keurde desktop, terwijl ruim twee derde van de
 * kosten op mobiel viel. Review 19 december 2026: desktop werd als 1 - mobiel gerekend (tablet erbij), en zo stond er
 * "desktop draagt 52%" bij 49%. Zonder desktopaandeel (oudere invoer) weegt mobiel boven 50%, zoals voorheen.
 */
export function wegendScherm(k: KlantKenmerken | null | undefined): Viewport | null {
  const a = k?.mobielAandeel;
  if (a === null || a === undefined || !Number.isFinite(a)) return null;
  const d = desktopAlleen(k);
  return a > (d ?? 1 - a) ? "mobiel" : "desktop";
}

/** "mobiel draagt 68%", "desktop draagt 49%", of zonder desktopaandeel "desktop en tablet dragen 52%". */
/** " in sep t/m nov 2026": over welke maanden het kostenaandeel gaat (jury 19 december 2026), of leeg als onbekend. */
function vensterZin(k: KlantKenmerken): string {
  return k.aandeelVenster ? ` in ${k.aandeelVenster}` : "";
}

function aandeelZin(k: KlantKenmerken, vp: Viewport): string {
  const a = k.mobielAandeel ?? 0;
  if (vp === "mobiel") return `mobiel draagt ${Math.round(a * 100)}%`;
  const d = desktopAlleen(k);
  return d !== null ? `desktop draagt ${Math.round(d * 100)}%` : `desktop en tablet dragen ${Math.round((1 - a) * 100)}%`;
}

/** Waar de knop staat: "net op de vouw (10 van 50 px zichtbaar op een scherm van 768 px)" of "onder de vouw, op 1100 px (...)". */
function vouwTekst(e: ElementFeit, f: PaginaFeiten): string {
  if (e.bovenVouw) return `net op de vouw (${Math.max(0, Math.round(f.hoogte - e.y))} van ${Math.round(e.hoogte)} px zichtbaar op een scherm van ${f.hoogte} px)`;
  return `onder de vouw, ${positie(e, f)}`;
}

/**
 * Wat er tussen de prijs en de knop staat en de knop omlaag duwt: keuzes (maat, kleur, variant) en een upsellblok
 * ("Complete your set"). Jury 18 december 2026: #3 en #4 waren twee keer Onvoldoende op hetzelfde vouwfeit, zonder de
 * oorzaak (twee keuzes en een blok met vijf accessoires vóór de knop).
 */
export function voorDeKnop(f: PaginaFeiten, knop: ElementFeit): { keuzes: ElementFeit[]; upsell: ElementFeit[]; extraProducten: ElementFeit[] } {
  // Vanaf de productprijs: de BOVENSTE prijs in de hoofdinhoud boven de knop (lager staan de prijzen van accessoires).
  const prijzen = metSoort(f, "prijs").filter((e) => e.zichtbaar && e.y < knop.y && !(e.context ?? []).some((c) => c === "header" || c === "mandje"));
  const prijsBoven = prijzen.length > 0 ? Math.min(...prijzen.map((e) => e.y)) : -1;
  const tussen = (e: ElementFeit) => e !== knop && e.zichtbaar && e.y < knop.y && e.y >= prijsBoven && !(e.context ?? []).some((c) => c === "header" || c === "nav" || c === "footer" || c === "mandje");
  // Een "keuze" die alleen een prijs is, is een extra product (een accessoire om bij te kopen), geen variant.
  const alleenPrijs = (e: ElementFeit) => new RegExp(`^\\s*\\+?\\s*(${PRIJS_BRON})\\s*$`, "i").test(e.tekst);
  const kandidaten = f.elementen.filter((e) => tussen(e) && (e.soorten.includes("kiezer") || (e.soorten.includes("cta") && CTA_KIEZER.test(e.tekst.trim()))));
  const keuzes = kandidaten.filter((e) => !alleenPrijs(e));
  const extraProducten = kandidaten.filter(alleenPrijs);
  const upsell = f.elementen.filter((e) => tussen(e) && e.soorten.includes("upsell"));
  return { keuzes, upsell, extraProducten };
}

function voorDeKnopTekst(v: { keuzes: ElementFeit[]; upsell: ElementFeit[]; extraProducten: ElementFeit[] }): string | null {
  const extra = v.extraProducten.length > 0 ? ` met ${v.extraProducten.length} extra producten` : "";
  const delen = [
    v.keuzes.length > 0 ? `${v.keuzes.length} ${v.keuzes.length === 1 ? "keuze" : "keuzes"} (${v.keuzes.slice(0, 3).map((e) => `"${e.tekst.slice(0, 40)}"`).join(", ")})` : null,
    ...v.upsell.slice(0, 2).map((e, i) => `het blok "${e.tekst.slice(0, 50)}"${i === 0 ? extra : ""}`),
    v.upsell.length === 0 && v.extraProducten.length > 0 ? `${v.extraProducten.length} extra producten om bij te kopen (${v.extraProducten.slice(0, 3).map((e) => e.tekst.trim()).join(", ")})` : null,
  ].filter(Boolean);
  return delen.length > 0 ? delen.join(" en ") : null;
}

// ── De telefoon als hoofdpad (#3, #4; jury 19 december 2026) ────────────────

/** Brengt de telefoon het grootste deel van de conversiewaarde (TELEFOON_PRIMAIR_AANDEEL)? */
export function telefoonIsHoofdpad(k: KlantKenmerken | null | undefined): boolean {
  const a = k?.telefoonAandeel;
  return a !== null && a !== undefined && Number.isFinite(a) && a >= TELEFOON_PRIMAIR_AANDEEL;
}

/** De zichtbare tel-link (of het zichtbare contactelement) op deze pagina, of null. */
function belknop(f: PaginaFeiten): ElementFeit | null {
  const c = metSoort(f, "contact").filter((e) => e.zichtbaar);
  return c.find((e) => /^tel:/i.test(e.href ?? "")) ?? c[0] ?? null;
}

/** "tel:+10000000000" of het nummer zoals het op de pagina staat. */
function belTekst(f: PaginaFeiten | undefined, e: ElementFeit | null): string | null {
  return e?.href && /^tel:/i.test(e.href) ? e.href : e?.tekst || f?.telLink || null;
}

/**
 * Bij een klant die vooral via de telefoon verkoopt: staat het nummer op mobiel klikbaar en groot genoeg (44 px) boven de
 * vouw? Het advies is dan een vaste belbalk, geen vaste koopknop (jury 19 december 2026: "een vaste koopknop" bij een winkel
 * waar het grootste deel van de waarde uit telefonische verkopen komt).
 */
function belpad(k: KlantKenmerken, mob: PaginaFeiten | undefined, d: PaginaFeiten | undefined): { advies: string; afwijking: string | null; bewijs: Bewijs | null; tel: string | null; boven: boolean } {
  const pct = Math.round((k.telefoonAandeel ?? 0) * 100);
  const el = mob ? belknop(mob) : null;
  const tel = belTekst(mob, el) ?? belTekst(d, d ? belknop(d) : null);
  const boven = !!el && !!mob && echtBovenVouw(el, mob) && el.hoogte >= 44 && /^tel:/i.test(el.href ?? "");
  const advies = `geef mobiel een vaste belbalk die in beeld blijft (${tel ? `${tel}, ` : "het nummer "}als klikbare knop van minstens 44 px): ${pct}% van de conversiewaarde komt via de telefoon`;
  const afwijking = !mob ? null
    : !el ? "op mobiel staat geen klikbaar telefoonnummer, terwijl de telefoon het hoofdpad is"
    : !/^tel:/i.test(el.href ?? "") ? `het telefoonnummer staat op mobiel niet als klikbare link ("${el.tekst.slice(0, 30)}")`
    : !echtBovenVouw(el, mob) ? `het telefoonnummer (${tel}) staat op mobiel ${vouwTekst(el, mob)}`
    : el.hoogte < 44 ? `het telefoonnummer (${tel}) is op mobiel ${el.hoogte} px hoog (minder dan 44)`
    : null;
  return { advies, afwijking, bewijs: mob && el ? bewijsEl(mob, "belknop_mobiel", el, tel ?? el.tekst) : null, tel, boven };
}

export function controleerFrictie(m: WebsiteMeting, k: KlantKenmerken): WebsiteOordeel {
  const p = conversiePagina(m);
  if (!p) return nietBeoordeeld(3, nietGeladenReden(m, ["lp", "pdp"], "landings- of productpagina"));
  const d = p.feiten.desktop;
  const mob = p.feiten.mobiel;
  // Dezelfde keuze als #4 (primaireCta met de klant), per viewport: #3 en #4 noemen per scherm dezelfde knop.
  const ctaD = d ? primaireCta(d, k) : null;
  const ctaM = mob ? primaireCta(mob, k) : null;
  if (!ctaD && !ctaM) return nietBeoordeeld(3, `Niet beoordeeld: op ${p.url} is geen CTA gevonden.`);
  const weging = wegendScherm(k);
  const afwijkingen: string[] = [];
  const opmerkingen: string[] = [];
  const bewijs: Array<Bewijs | null> = [];
  const ernstig: string[] = [];
  const advies: string[] = [];
  // De vouw per scherm (geen ernstig gebrek): met een bekend kostenaandeel telt die op beide schermen samen als ÉÉN
  // afwijking (review 19 december 2026: weegt desktop en staat de knop daar binnen een halve schermhoogte onder de vouw,
  // dan hoort dat Voldoende te zijn; maar op een PDP staat de knop op mobiel vrijwel altijd ook onder de vouw, en twee
  // afwijkingen maakten er Onvoldoende van).
  const vouw: string[] = [];
  for (const [vp, f, cta] of [["desktop", d, ctaD], ["mobiel", mob, ctaM]] as Array<[Viewport, PaginaFeiten | undefined, CtaKeuze | null]>) {
    if (!f) { opmerkingen.push(nietGemetenOpmerking(p, vp)); continue; }
    if (!cta) { afwijkingen.push(`geen CTA op ${vp}`); continue; }
    const e = cta.dominant;
    if (echtBovenVouw(e, f)) {
      bewijs.push(bewijsEl(f, `cta_${vp}`, e));
    } else {
      bewijs.push(bewijsEl(f, `cta_${vp}_positie`, e));
      // De oorzaak: wat er tussen prijs en knop staat.
      const v = voorDeKnop(f, e);
      const oorzaak = voorDeKnopTekst(v);
      for (const u of v.upsell.slice(0, 2)) bewijs.push(bewijsEl(f, "voor_de_knop", u));
      if (v.upsell.length === 0 && v.keuzes[0]) bewijs.push(bewijsEl(f, "voor_de_knop", v.keuzes[0]));
      if (v.upsell[0] && !advies.some((a) => a.includes(v.upsell[0].tekst.slice(0, 50)))) advies.push(`zet "${v.upsell[0].tekst.slice(0, 50)}" onder de knop`);
      else if (!v.upsell[0] && v.extraProducten.length > 0 && !advies.some((a) => a.includes("extra producten"))) advies.push("zet de extra producten onder de knop");
      const zin = `de CTA ("${e.tekst}") staat op ${vp} ${vouwTekst(e, f)}${oorzaak ? `; daarvoor staan ${oorzaak}` : ""}`;
      const schermen = vp === "mobiel" && e.y > 2 * f.hoogte ? `, pas na ${Math.floor(e.y / f.hoogte)} schermhoogtes` : "";
      // Het scherm met het grootste kostenaandeel weegt: daar is een knop onder de vouw een ernstig gebrek.
      // Desktop binnen een halve schermhoogte onder de vouw blijft een afwijking (jury 18 december 2026).
      if (weging === vp && (vp === "mobiel" || e.y > 1.5 * f.hoogte)) ernstig.push(`${zin}${schermen}, en ${aandeelZin(k, vp)} van de advertentiekosten${vensterZin(k)}`);
      else if (schermen) ernstig.push(`${zin}${schermen}`);
      else vouw.push(zin);
      if (vp === "mobiel" && !telefoonIsHoofdpad(k)) advies.push("geef mobiel een vaste koopknop die in beeld blijft");
    }
    if (vp === "mobiel" && e.hoogte < 44) afwijkingen.push(`de CTA is op mobiel ${e.hoogte} px hoog (minder dan 44)`);
  }
  for (const f of [d, mob].filter((x): x is PaginaFeiten => !!x)) {
    const ov = f.overlays.filter((o) => !o.cmp);
    const max = ov.reduce((a, o) => Math.max(a, o.aandeel), 0);
    const grootste = ov.find((o) => o.aandeel === max);
    if (max > 0.5) { ernstig.push(`een laag bedekt ${Math.round(max * 100)}% van het scherm (${f.viewport})`); bewijs.push(bewijsEl(f, "laag", element(f, grootste?.elementId), grootste?.tekst)); }
    else if (max > 0.3) { afwijkingen.push(`een laag bedekt ${Math.round(max * 100)}% van het scherm (${f.viewport})`); bewijs.push(bewijsEl(f, "laag", element(f, grootste?.elementId), grootste?.tekst)); }
    if (f.cmp || f.overlays.some((o) => o.cmp)) opmerkingen.push(`Cookiebanner${f.cmp ? ` (${f.cmp})` : ""} op ${f.viewport}; die telt niet mee, de meting klikt hem niet weg.`);
  }
  if (weging && vouw.length > 1) afwijkingen.unshift(vouw.join("; "));
  else afwijkingen.unshift(...vouw);
  // De telefoon als hoofdpad: het nummer op mobiel telt mee, en het advies is een belbalk.
  if (telefoonIsHoofdpad(k)) {
    const bp = belpad(k, mob, d);
    if (bp.afwijking) afwijkingen.push(bp.afwijking);
    bewijs.push(bp.bewijs);
    if (bp.afwijking || (ctaM && mob && !echtBovenVouw(ctaM.dominant, mob))) advies.push(bp.advies);
  }
  if (mob?.horizontaleScroll) afwijkingen.push("de pagina scrolt op mobiel zijwaarts");
  const form = (d ?? mob)!.formulieren.reduce((a, f) => Math.max(a, f.velden), 0);
  if (k.conversie !== "transactie" && form > 10) ernstig.push(`het formulier heeft ${form} velden`);
  else if (k.conversie !== "transactie" && form > 5) afwijkingen.push(`het formulier heeft ${form} velden (meer dan 5)`);
  const uniekeOpm = [...new Set(opmerkingen)];
  const adviesZin = advies.length > 0 ? ` Advies: ${[...new Set(advies)].join("; ")}.` : "";
  if (ernstig.length > 0 || afwijkingen.length >= 2) return uitkomst(3, "onvoldoende", `Het pad naar de CTA op ${p.url} heeft frictie: ${[...ernstig, ...afwijkingen].join("; ")}.${adviesZin}`, bewijs, [], uniekeOpm);
  if (afwijkingen.length === 1) return uitkomst(3, "voldoende", `Het pad naar de CTA op ${p.url} is grotendeels vrij, maar: ${afwijkingen[0]}.${adviesZin}`, bewijs, ["cta_desktop", "cta_mobiel"], uniekeOpm);
  return uitkomst(3, "goed", `De CTA op ${p.url} staat op desktop en mobiel boven de vouw, zonder storende lagen of zijwaarts scrollen${form ? `, formulier ${form} velden` : ""}.`, bewijs, ["cta_desktop", "cta_mobiel"], uniekeOpm);
}

// ── #4 Primaire CTA ─────────────────────────────────────────────────────────

/**
 * ", net boven de vouw: 8 van 58 px van de knop zichtbaar op een scherm van 768 px" als minder dan de helft van de knop
 * boven de vouw staat; anders leeg. "Boven de vouw" betekent in de meting: de bovenkant ligt binnen het scherm. Bij een
 * paar pixels is dat waar, maar de lezer moet weten dat een iets lager scherm hem eronder zet (review 17 december 2026).
 */
export function netBovenVouw(e: ElementFeit, f: PaginaFeiten): string {
  const zichtbaar = Math.max(0, Math.round(f.hoogte - e.y));
  if (!e.bovenVouw || e.hoogte <= 0 || zichtbaar >= e.hoogte / 2) return "";
  return `, net boven de vouw: ${zichtbaar} van ${Math.round(e.hoogte)} px van de knop zichtbaar op een scherm van ${f.hoogte} px (${f.viewport}); op een iets lager scherm staat hij eronder`;
}

/**
 * #4 oordeelt over het BESTAAN en de DUIDELIJKHEID van de primaire CTA, op het scherm met het grootste kostenaandeel (zonder
 * kostenaandeel: desktop, zoals voorheen). De positie en wat ervoor staat beoordeelt #3; hier houdt een knop die op dat
 * scherm niet (voor minstens de helft) boven de vouw staat alleen "Goed" tegen, met het advies (jury 18 december 2026:
 * "Goed" bij een knop waarvan maar een paar pixels in beeld stonden; en twee keer Onvoldoende op hetzelfde vouwfeit). Per viewport staat dezelfde
 * knop als bewijs als in #3.
 */
export function controleerCta(m: WebsiteMeting, k: KlantKenmerken): WebsiteOordeel {
  const p = conversiePagina(m);
  if (!p) return nietBeoordeeld(4, nietGeladenReden(m, ["lp", "pdp"], "landings- of productpagina"));
  const d = p.feiten.desktop;
  const mob = p.feiten.mobiel;
  const ctaD = d ? primaireCta(d, k) : null;
  const ctaM = mob ? primaireCta(mob, k) : null;
  if (!ctaD && !ctaM) {
    if (d && mob) return uitkomst(4, "onvoldoende", `Op ${p.url} staat geen CTA, op desktop én mobiel.`, [paginaBewijs(d, "geen_cta")]);
    return nietBeoordeeld(4, `Niet beoordeeld: op ${p.url} is geen CTA gevonden en niet beide viewports zijn gemeten.`);
  }
  const weging = wegendScherm(k);
  const hoofd: Viewport = weging === "mobiel" && ctaM ? "mobiel" : weging === "desktop" && ctaD ? "desktop" : ctaD ? "desktop" : "mobiel";
  const f = hoofd === "desktop" ? d! : mob!;
  const keuze = (hoofd === "desktop" ? ctaD : ctaM)!;
  const anderVp: Viewport = hoofd === "desktop" ? "mobiel" : "desktop";
  const anderF = hoofd === "desktop" ? mob : d;
  const ander = hoofd === "desktop" ? ctaM : ctaD;
  const e = keuze.dominant;
  const bewijs: Array<Bewijs | null> = [bewijsEl(f, "primaire_cta", e, e.tekst), ander && anderF ? bewijsEl(anderF, "primaire_cta", ander.dominant, ander.dominant.tekst) : null];
  const boven = echtBovenVouw(e, f);
  const anderBoven = ander && anderF ? echtBovenVouw(ander.dominant, anderF) : null;
  const gewogen = weging === hoofd ? ` (${aandeelZin(k, hoofd)} van de advertentiekosten${vensterZin(k)})` : "";
  // Op een scherm helemaal geen CTA en op het andere alleen onder de vouw: de bezoeker ziet nergens een actie.
  if (anderF && !ander && !boven) {
    return uitkomst(4, "onvoldoende", `Op ${p.url} staat op ${anderVp} geen CTA en op ${hoofd} alleen ${vouwTekst(e, f)} ("${e.tekst}").`, bewijs);
  }
  const mobielOnder = (hoofd === "mobiel" && !boven) || (anderVp === "mobiel" && anderBoven === false);
  // Verkoopt de klant vooral via de telefoon, dan is het nummer het hoofdpad en het advies een belbalk (jury 19 december 2026).
  const bp = telefoonIsHoofdpad(k) ? belpad(k, mob, d) : null;
  if (bp) bewijs.push(bp.bewijs);
  const belZin = bp ? ` De telefoon brengt ${Math.round((k.telefoonAandeel ?? 0) * 100)}% van de conversiewaarde: het nummer${bp.tel ? ` (${bp.tel})` : ""} is hier de primaire CTA, naast "${e.tekst}"${bp.boven ? "; het staat op mobiel klikbaar boven de vouw." : bp.afwijking ? `, maar ${bp.afwijking.replace(/, terwijl de telefoon het hoofdpad is$/, "").replace(/^het telefoonnummer \([^)]*\) /, "het ")}.` : "."}` : "";
  const adviesMobiel0 = bp ? `${belZin}${bp.boven && !mobielOnder ? "" : ` Advies: ${bp.advies}.`}` : mobielOnder ? " Advies: een vaste koopknop op mobiel die in beeld blijft." : "";
  // Weegt desktop en staat de knop daar onder de vouw, dan ook een advies voor desktop (jury 19 december 2026: alleen een
  // advies voor mobiel bij een oordeel over desktop).
  const adviesDesktop = hoofd === "desktop" && !boven && weging === "desktop" ? ` Advies voor desktop: zet wat tussen de prijs en de knop staat (zie #3) onder de knop, zodat hij op een laptopscherm (${f.hoogte} px hoog) boven de vouw staat.` : "";
  const adviesMobiel = `${adviesDesktop}${adviesMobiel0}`;
  const positieZin = !boven
    ? `${e.bovenVouw ? `${netBovenVouw(e, f)}${gewogen}` : `; hij staat op ${hoofd}${gewogen} ${vouwTekst(e, f)}`}; zie #3 voor wat ervoor staat`
    : "";
  const anderZin = boven && anderBoven === false && ander && anderF ? ` Op ${anderVp} staat hij ${vouwTekst(ander.dominant, anderF)}.` : "";
  const verhouding = keuze.verhouding === Infinity ? "geen concurrerende CTA" : `${keuze.verhouding.toFixed(1)}× prominenter dan de volgende`;
  if (keuze.intentie === "vaag") return uitkomst(4, "voldoende", `De meest prominente knop is vaag: "${e.tekst}" (${verhouding})${positieZin}.${anderZin}${adviesMobiel}`, bewijs);
  if (keuze.verhouding < 1.5) {
    const wie = keuze.verhouding < 1 && keuze.concurrent
      ? `de primaire CTA is "${e.tekst}", maar "${keuze.concurrent.tekst}" valt ${(1 / keuze.verhouding).toFixed(1)}× meer op`
      : `de meest prominente is "${e.tekst}" (${verhouding})`;
    return uitkomst(4, "voldoende", `Meerdere CTA's concurreren${boven ? " boven de vouw" : ""}; ${wie}${positieZin}.${anderZin}${adviesMobiel}`, bewijs);
  }
  if (!intentiePast(keuze.intentie, k)) return uitkomst(4, "voldoende", `Eén dominante CTA ("${e.tekst}"), maar die past niet bij het conversietype van de klant (${k.conversie})${positieZin}.${anderZin}${adviesMobiel}`, bewijs);
  if (!boven) return uitkomst(4, "voldoende", `Eén duidelijke primaire CTA ("${e.tekst}", ${verhouding})${positieZin}; daarom niet Goed.${adviesMobiel}`, bewijs);
  return uitkomst(4, "goed", `Eén dominante primaire CTA boven de vouw op ${hoofd}${gewogen}: "${e.tekst}" (${verhouding}).${anderZin}${adviesMobiel}`, bewijs, ["primaire_cta"]);
}

// ── #5 PDP / LP-informatie ──────────────────────────────────────────────────

function woorden(t: string): string[] {
  return t.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
}

/**
 * Is deze PDP de pagina van het feedproduct? Minstens 60% van de woorden uit de feedtitel staat in de h1 of de titel van
 * de pagina. De gemeten PDP kan een landingspagina of de best passende tegel zijn; de prijs van een ANDER product tegen de
 * feed leggen gaf een vals "risico op afkeuring" (review 17 december 2026).
 */
export function isFeedProduct(feedTitel: string | null | undefined, f: PaginaFeiten): boolean {
  const feed = [...new Set(woorden(feedTitel ?? ""))];
  if (feed.length === 0) return false;
  const pagina = new Set(woorden(`${f.h1 ?? ""} ${f.titel}`));
  return feed.filter((w) => pagina.has(w)).length / feed.length >= 0.6;
}

/**
 * De eerste vondst van `re` in de tekst van de pagina die NIET ook in de tekst van een sitebrede pagina (de homepage)
 * staat. Een USP-balk of een reviewscore in de header staat op elke pagina en zegt niets over dit product of deze LP.
 */
function eigenTekstMatch(f: PaginaFeiten, re: RegExp, sitebreed: readonly string[]): string | null {
  const globaal = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  for (const m of f.tekst.matchAll(globaal)) {
    if (!sitebreed.some((t) => t.toLowerCase().includes(m[0].toLowerCase()))) return m[0];
  }
  return null;
}

/** Een bedrag uit een prijstekst ("$4,899", "€ 49,95", "$1,299.00", "1.234,-"); null zonder bedrag. */
export function bedragUit(tekst: string | null | undefined): number | null {
  const m = (tekst ?? "").match(new RegExp(PRIJS_BRON, "i"));
  if (!m) return null;
  const ruw = m[0].replace(/[^0-9.,]/g, "").replace(/,-$/, "");
  if (!ruw) return null;
  const dec = ruw.match(/[.,](\d{1,2})$/);
  const heel = (dec ? ruw.slice(0, -dec[0].length) : ruw).replace(/[.,\s]/g, "");
  const w = Number(`${heel}${dec ? `.${dec[1]}` : ""}`);
  return Number.isFinite(w) ? w : null;
}

/**
 * De offer uit de Product-JSON-LD die bij deze pagina hoort: die van de getoonde variant (?variant= of het productformulier),
 * anders die van het feeditem (sku of variant-id in het item-id), anders de eerste met een prijs boven 0 (Shopify zet de
 * gekozen variant voorop). Jury 17 december 2026, derde ronde: een willekeurige offer gaf een vals "risico op afkeuring".
 */
export function kiesOffer(f: PaginaFeiten, k: KlantKenmerken): { prijs: number; valuta: string | null; bron: "variant" | "feeditem" | "eerste" } | null {
  const alleOffers = (f.jsonLd.productOffers ?? []).filter((o) => o.prijs !== null && o.prijs > 0);
  // Met een bekende markt eerst de offers in de valuta van die markt (een winkel met landinstellingen geeft er meer).
  const marktValuta = (k.markt?.valuta ?? "").toUpperCase();
  const inMarkt = marktValuta ? alleOffers.filter((o) => (o.valuta ?? "").toUpperCase() === marktValuta) : [];
  const offers = inMarkt.length > 0 ? inMarkt : alleOffers;
  const variantVan = (o: { url: string | null }) => { try { return o.url ? new URL(o.url, f.eindUrl || f.url).searchParams.get("variant") : null; } catch { return null; } };
  const v = f.geselecteerdeVariant ?? null;
  const opVariant = v ? offers.find((o) => variantVan(o) === v) : undefined;
  if (opVariant) return { prijs: opVariant.prijs!, valuta: opVariant.valuta, bron: "variant" };
  const opFeed = offerVanFeeditem(f, k);
  if (opFeed && opFeed.prijs) return { prijs: opFeed.prijs, valuta: opFeed.valuta, bron: "feeditem" };
  if (offers[0]) return { prijs: offers[0].prijs!, valuta: offers[0].valuta, bron: "eerste" };
  if (f.jsonLd.productPrijs && f.jsonLd.productPrijs > 0) return { prijs: f.jsonLd.productPrijs, valuta: f.jsonLd.productValuta, bron: "eerste" };
  return null;
}

/** De offer op deze pagina met de sku of het variant-id van het feeditem (k.feedId), of null. */
export function offerVanFeeditem(f: PaginaFeiten, k: KlantKenmerken): JsonLdOffer | null {
  const id = (k.feedId ?? "").trim().toLowerCase();
  if (!id) return null;
  const variantVan = (o: { url: string | null }) => { try { return o.url ? new URL(o.url, f.eindUrl || f.url).searchParams.get("variant") : null; } catch { return null; } };
  return (f.jsonLd.productOffers ?? []).find((o) => {
    const v = variantVan(o);
    // Het variant-id als los getal in het item-id ("shopify_US_1_123" bij variant 123). Alleen een numeriek id: de waarde
    // komt van de site en hoort nooit in een RegExp (review 17 december 2026: "?variant=12(3" liet de audit crashen).
    return (o.sku ?? "").toLowerCase() === id || (!!v && /^\d+$/.test(v) && id.split(/[^0-9]+/).includes(v));
  }) ?? null;
}

/** Galerijknoppen ("Photo 11", "Load image 3 in gallery view"): het aantal productafbeeldingen dat de galerij aanbiedt. */
function galerijAantal(f: PaginaFeiten): number {
  const nummers = new Set<number>();
  for (const e of f.elementen) {
    const m = e.tekst.match(/^(?:photo|image|foto|afbeelding|slide)\s*(\d+)$|(?:load|show|go to) (?:image|slide|item) (\d+)/i);
    if (m) nummers.add(Number(m[1] ?? m[2]));
  }
  return nummers.size;
}

/** Het stuk tekst (regel, en daarbinnen de zin) waarin `index` valt. */
function regelRond(tekst: string, index: number): string {
  const begin = tekst.lastIndexOf("\n", index) + 1;
  const eindN = tekst.indexOf("\n", index);
  const regel = tekst.slice(begin, eindN < 0 ? undefined : eindN);
  const rel = index - begin;
  const grens = /[.!?•|]\s+/g;
  let zinBegin = 0;
  let zinEind = regel.length;
  for (const g of regel.matchAll(grens)) {
    const na = (g.index ?? 0) + g[0].length;
    if (na <= rel) zinBegin = na;
    else if ((g.index ?? 0) >= rel) { zinEind = (g.index ?? 0) + 1; break; }
  }
  return regel.slice(zinBegin, zinEind).trim();
}

/**
 * Een informatiesignaal (verzending, levertijd, retour, voorraad, reviews) op de productpagina. Eerst tekst die alleen op
 * deze pagina staat; dan een sitebrede belofte in het hoofdgedeelte (staat ook op de homepage) of in een balk bovenaan
 * de pagina, met die vermelding (jury 17 december 2026, derde ronde: een balk met gratis verzending boven een bedrag stond boven de vouw op de
 * productpagina en toch heette verzending "afwezig"). Een link in de footer of het menu is geen belofte.
 */
function infoSignaal(f: PaginaFeiten, re: RegExp, sitebreed: readonly string[]): string | null {
  const bron = f.hoofdTekst ?? f.tekst;
  const globaal = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  let sitebreedVondst: string | null = null;
  for (const m of bron.matchAll(globaal)) {
    const regel = regelRond(bron, m.index ?? 0) || m[0];
    // Een zin die zegt dat de informatie ontbreekt of later komt, is geen signaal.
    if (GEEN_INFO.test(regel)) continue;
    const opHome = sitebreed.some((t) => t.toLowerCase().includes(regel.toLowerCase()) || (t.toLowerCase().includes(m[0].toLowerCase()) && regel.length <= m[0].length + 2));
    if (!opHome) return regel.slice(0, 100);
    // Alleen met een hoofdgedeelte: zonder main kan de regel uit de footer of het menu komen.
    if (!sitebreedVondst && f.hoofdTekst) sitebreedVondst = `${regel.slice(0, 90)} (sitebreed: staat ook op de homepage)`;
  }
  if (sitebreedVondst) return sitebreedVondst;
  const balk = f.elementen.find((e) => e.soorten.includes("usp") && e.zichtbaar && e.bovenVouw && !(e.context ?? []).includes("footer") && re.test(e.tekst) && !GEEN_INFO.test(e.tekst));
  return balk ? `${balk.tekst.slice(0, 90)} (sitebrede balk bovenaan de pagina)` : null;
}

/** Een product dat op bestelling gemaakt wordt: dan is "op voorraad" geen feit (jury 19 december 2026). */
const OP_BESTELLING = /\b(made[- ]to[- ]order|built[- ]to[- ]order|custom[- ]made to order|made on demand|op bestelling (?:gemaakt|geproduceerd|vervaardigd)|wordt (?:voor u )?op maat gemaakt)\b/i;

/** De zin "Made to order" uit de hoofdinhoud van de pagina (of de hele tekst zonder main), of null. */
export function opBestelling(f: PaginaFeiten): string | null {
  const bron = f.hoofdTekst ?? f.tekst;
  const m = bron.match(OP_BESTELLING);
  return m ? m[0] : null;
}

const BESCHRIJVING_KOP = /(specificaties|kenmerken|productinformatie|productbeschrijving|beschrijving|omschrijving|afmetingen|description|specifications|specs|dimensions|product details|details|about this|overview|features)/i;

function pdpOordeel(p: PaginaMeting, k: KlantKenmerken, sitebreed: readonly string[]): WebsiteOordeel {
  const f = (p.feiten.desktop ?? p.feiten.mobiel)!;
  const info = (re: RegExp) => infoSignaal(f, re, sitebreed);
  // De prijs telt alleen als de bezoeker hem ZIET: een zichtbaar bedrag boven de vouw, nooit 0 en nooit uit het mandje
  // of de kop (jury 17 december 2026, derde ronde: "$0.00" uit het minimandje). De JSON-LD kiest welk zichtbaar bedrag
  // het juiste is (de offer van de getoonde variant), maar is zelf geen zichtbare prijs (review 17 december 2026: een
  // pagina met "Call for price" en alleen een prijs in de JSON-LD werd Voldoende).
  const offer = kiesOffer(f, k);
  const prijsEls = metSoort(f, "prijs").filter((e) => {
    const w = bedragUit(e.tekst);
    const ctx = e.context ?? [];
    return e.zichtbaar && w !== null && w > 0 && !ctx.includes("mandje") && !ctx.includes("header");
  });
  // Met een bekende offer telt alleen een bedrag dat er gelijk aan is (de verkoopprijs, of naast een doorgestreepte
  // vergelijkingsprijs). Jury 18 december 2026: een bedrag in een andere valuta (de meting zag de winkel voor een
  // ander land) stond als prijsbewijs naast een offer in AUD.
  const pastBijOffer = (e: ElementFeit) => !!offer && bedragenUit(e.tekst).some((w) => Math.abs(w - offer.prijs) <= Math.max(0.01, offer.prijs * 0.005));
  const gelijk = offer ? prijsEls.filter(pastBijOffer) : [];
  const prijsEl = offer ? gelijk.find((e) => e.bovenVouw) ?? null : prijsEls.find((e) => e.bovenVouw) ?? null;
  const labelValuta = ((f.weergaveValuta ?? offer?.valuta) ?? "").toUpperCase();
  const metValuta = (e: ElementFeit) => labelValuta && /^[A-Z]{3}$/.test(labelValuta) && !new RegExp(`\\b${labelValuta}\\b`, "i").test(e.tekst) ? `${e.tekst.trim()} (${labelValuta})` : e.tekst;
  const prijsBewijsRuw = prijsEl ? bewijsEl(f, "prijs", prijsEl, metValuta(prijsEl)) : null;
  // Een zichtbaar bedrag boven de vouw dat NIET bij de offer past: de prijs is niet vastgesteld (geen bewijs en ook geen
  // "geen prijs"), met een opmerking.
  const afwijkend = offer && !prijsEl && gelijk.length === 0 ? prijsEls.find((e) => e.bovenVouw) ?? null : null;
  // De winkel toonde een andere valuta dan die van het account (Shopify kiest het land op het IP-adres van de meting):
  // geen prijsbewijs, ook als een getal toevallig gelijk is aan een offer (naspel jury 18 december 2026: de offers gaven
  // hetzelfde getal in USD en AUD, de pagina toonde USD).
  const marktValuta = (k.markt?.valuta ?? "").toUpperCase() || null;
  const toonValuta = (f.weergaveValuta ?? "").toUpperCase() || null;
  const andereMarkt = !!marktValuta && !!toonValuta && marktValuta !== toonValuta;
  const prijsBewijs = andereMarkt ? null : prijsBewijsRuw;
  // Staat er alleen ONDER de vouw een bedrag, dan staat de prijs niet boven de vouw, ook als dat bedrag afwijkt van de offer
  // (review 19 december 2026: een afwijkend bedrag op 900 px gaf "geen zichtbare prijs"); de afwijking staat erbij.
  const prijsOnder = prijsEl || afwijkend ? null : gelijk[0] ?? prijsEls[0] ?? null;
  const onderAfwijkend = !!prijsOnder && !!offer && !pastBijOffer(prijsOnder);
  const geenPrijs = prijsEl ? ""
    : prijsOnder ? `, de prijs staat niet boven de vouw ("${prijsOnder.tekst.slice(0, 30)}" ${positie(prijsOnder, f)}${onderAfwijkend ? `; dat bedrag wijkt bovendien af van de productgegevens, ${offer!.prijs}${offer!.valuta ? ` ${offer!.valuta}` : ""}` : ""})`
    : offer ? `, geen zichtbare prijs (alleen in de productgegevens, JSON-LD: ${offer.prijs}${offer.valuta ? ` ${offer.valuta}` : ""})`
    : ", geen zichtbare prijs";
  // De productgalerij telt ook lui geladen beelden en verborgen dia's (jury 18 december 2026: "Ontbreekt: afbeeldingen" bij
  // een galerij die pas bij het scrollen laadde). Minder dan 3 zonder getelde galerij is NIET VASTGESTELD, geen gebrek.
  const galerij = f.afbeeldingen.galerij ?? null;
  const afbeeldingen = Math.max(f.afbeeldingen.groot, galerijAantal(f), f.jsonLd.productAfbeeldingen ?? 0, galerij ?? 0);
  const afbeeldingTekst = f.afbeeldingen.groot >= 3 ? `${f.afbeeldingen.groot} afbeeldingen van minstens 300 px`
    : (galerij ?? 0) >= 3 ? `galerij met ${galerij} productbeelden (ook lui geladen)`
    : galerijAantal(f) >= 3 ? `galerij met ${galerijAantal(f)} productfoto's`
    : (f.jsonLd.productAfbeeldingen ?? 0) >= 3 ? `${f.jsonLd.productAfbeeldingen} afbeeldingen in de productgegevens (JSON-LD)` : null;
  const afbeeldingenOnbekend = afbeeldingen < 3 && galerij === null;
  const beschrijvingKop = f.tekstLengte >= 1500 ? (infoSignaal(f, BESCHRIJVING_KOP, []) ?? null) : null;
  // Het kopwoord alleen ("Overview") bewijst weinig: met de hoeveelheid tekst op de pagina erbij (review 17 december 2026).
  const beschrijving = beschrijvingKop ? bewijsTekst(f, "beschrijving", `kop "${beschrijvingKop.replace(/ \(sitebreed.*$/, "").slice(0, 60)}" met ${f.tekstLengte} tekens tekst op de pagina`)
    : (f.jsonLd.productBeschrijving ?? 0) >= 200 ? bewijsTekst(f, "beschrijving", `beschrijving van ${f.jsonLd.productBeschrijving} tekens in de productgegevens (JSON-LD)`) : null;
  const maatwerk = opBestelling(f);
  const signalen: Array<{ naam: string; bewijs: Bewijs | null }> = [
    { naam: "prijs", bewijs: prijsBewijs },
    // "Made to order" op de pagina: dan is InStock in de JSON-LD geen bewijs van voorraad (jury 19 december 2026).
    { naam: "voorraad", bewijs: maatwerk ? null : f.jsonLd.beschikbaarheid ? bewijsTekst(f, "voorraad", `${f.jsonLd.beschikbaarheid} (JSON-LD)`) : bewijsTekst(f, "voorraad", info(TEKST.voorraad)) },
    { naam: "levertijd", bewijs: bewijsTekst(f, "levertijd", info(TEKST.levertijd)) },
    { naam: "verzending", bewijs: bewijsTekst(f, "verzending", info(TEKST.verzending)) },
    { naam: "retour", bewijs: bewijsTekst(f, "retour", info(TEKST.retour)) },
    { naam: "afbeeldingen", bewijs: afbeeldingen >= 3 && afbeeldingTekst ? bewijsTekst(f, "afbeeldingen", afbeeldingTekst) : null },
    { naam: "beschrijving", bewijs: beschrijving },
    { naam: "productreviews", bewijs: f.jsonLd.aggregateRating ? bewijsTekst(f, "productreviews", `AggregateRating (JSON-LD)`) : bewijsTekst(f, "productreviews", eigenTekstMatch(f, TEKST.ratingTekst, sitebreed)) },
  ];
  // De koopknop: dezelfde keuze als #3 en #4, alleen een transactieknop (nooit "Checkout" uit het mandje).
  const keuze = primaireCta(f, { ...k, conversie: "transactie" });
  const knop = keuze && keuze.intentie === "transactie" ? keuze.dominant : null;
  const knopBewijs = bewijsEl(f, "winkelwagenknop", knop);
  const nietVastgesteld = new Map<string, string>();
  if (andereMarkt && (prijsEl || afwijkend)) nietVastgesteld.set("prijs", `de winkel toonde prijzen in ${toonValuta}, het account adverteert in ${marktValuta}`);
  else if (afwijkend) nietVastgesteld.set("prijs", `zichtbaar bedrag "${afwijkend.tekst.slice(0, 30)}" past niet bij de productgegevens`);
  if (maatwerk) nietVastgesteld.set("voorraad", `de pagina zegt "${maatwerk}"${f.jsonLd.beschikbaarheid ? `, de productgegevens ${f.jsonLd.beschikbaarheid}` : ""}`);
  if (afbeeldingenOnbekend) nietVastgesteld.set("afbeeldingen", `${f.afbeeldingen.groot} grote afbeelding${f.afbeeldingen.groot === 1 ? "" : "en"} gezien, geen productgalerij herkend`);
  const aanwezig = signalen.filter((s) => s.bewijs);
  const ontbreekt = signalen.filter((s) => !s.bewijs && !nietVastgesteld.has(s.naam)).map((s) => s.naam);
  const opmerkingen: string[] = [];
  if (maatwerk && /instock/i.test(f.jsonLd.beschikbaarheid ?? "")) {
    opmerkingen.push(`De productgegevens (JSON-LD) melden ${f.jsonLd.beschikbaarheid}, terwijl de pagina zegt dat het product op bestelling gemaakt wordt ("${maatwerk}"). Controleer of de beschikbaarheid in de productfeed daarbij past (bij een lange levertijd: backorder met een leverdatum); een beschikbaarheid die niet bij de site past, kan Merchant Center afkeuren.`);
  }
  if (andereMarkt && (prijsEl || afwijkend)) {
    opmerkingen.push(`De winkel toonde de meting prijzen in ${toonValuta}, terwijl het account in ${marktValuta} adverteert (de winkel kiest het land vaak op het IP-adres van de bezoeker); de zichtbare prijs is daarom niet beoordeeld. Controleer de prijs op de pagina in de markt van het account.`);
  } else if (afwijkend && offer) {
    opmerkingen.push(`De zichtbare prijs ("${afwijkend.tekst.slice(0, 30)}") wijkt af van de productgegevens (${offer.prijs}${offer.valuta ? ` ${offer.valuta}` : ""}); de meting zag de winkel mogelijk voor een ander land of in een andere valuta. Controleer de prijs op de pagina in de markt van het account.`);
  }
  // Vergelijk de offer van het feeditem als die op de pagina staat (een andere getoonde variant mag anders kosten).
  const feedOffer = offerVanFeeditem(f, k);
  const paginaPrijs = feedOffer?.prijs ?? offer?.prijs ?? null;
  const ditProduct = isFeedProduct(k.feedTitel, f) || !!feedOffer;
  // Alleen in dezelfde valuta (review 17 december 2026): Shopify Markets en vergelijkbare apps tonen per land een andere
  // valuta en prijs, en de meting draait niet vanuit het land van de feed. Geeft de pagina prijzen in meer valuta, of in
  // een andere valuta dan de feed, dan is er niets eerlijk te vergelijken.
  const valutas = [...new Set((f.jsonLd.productOffers ?? []).map((o) => (o.valuta ?? "").toUpperCase()).filter(Boolean))];
  const paginaValuta = ((feedOffer?.valuta ?? offer?.valuta) ?? "").toUpperCase() || null;
  const feedValuta = (k.feedValuta ?? "").toUpperCase() || null;
  const andereValuta = valutas.length > 1 || andereMarkt || (!!feedValuta && !!paginaValuta && feedValuta !== paginaValuta);
  // Zei de opmerking hierboven al dat de winkel een andere valuta toonde, dan zegt de feedvergelijking niets nieuws (review 19
  // december 2026: twee overlappende valuta-opmerkingen).
  const valutaAlGemeld = andereMarkt && (!!prijsEl || !!afwijkend);
  if (k.feedPrijs && paginaPrijs && ditProduct && andereValuta) {
    if (!valutaAlGemeld) opmerkingen.push(`De prijs op de pagina is niet met de productfeed vergeleken: de pagina geeft ${valutas.length > 1 ? `prijzen in meer valuta (${valutas.join(", ")})` : `de prijs in ${paginaValuta}`}${feedValuta ? `, de feed in ${feedValuta}` : ""}; de meting ziet mogelijk de prijs voor een ander land dan de feed.`);
  } else if (k.feedPrijs && paginaPrijs && ditProduct && Math.abs(paginaPrijs - k.feedPrijs) / k.feedPrijs > 0.01) {
    opmerkingen.push(k.feedPrijsProbleem
      ? `De prijs op de pagina (${paginaPrijs}) wijkt meer dan 1% af van de prijs in de productfeed (${k.feedPrijs}), en Merchant Center meldt een prijsprobleem voor dit item: risico op afkeuring.`
      : `De prijs op de pagina (${paginaPrijs}) wijkt af van de prijs in de productfeed (${k.feedPrijs}); Merchant Center meldt voor dit item geen prijsprobleem. Controleer de prijs van de getoonde variant en of de feed een actieprijs meestuurt.`);
  }
  const bewijs = [...aanwezig.map((s) => s.bewijs), knopBewijs];
  const telling = `${aanwezig.length} van 8 informatiesignalen op ${p.url}`;
  const mist = `${ontbreekt.length > 0 ? ` Ontbreekt: ${ontbreekt.join(", ")}.` : ""}${nietVastgesteld.size > 0 ? ` Niet vastgesteld: ${[...nietVastgesteld].map(([n, w]) => `${n} (${w})`).join("; ")}.` : ""}`;
  const prijs = signalen[0].bewijs;
  if (aanwezig.length <= 3 || (!prijs && !nietVastgesteld.has("prijs")) || !knop) {
    return uitkomst(5, "onvoldoende", `${telling}${!prijs && !nietVastgesteld.has("prijs") ? geenPrijs : ""}${!knop ? ", geen koopknop (in winkelwagen of configurator)" : ""}.${mist}`, bewijs.length > 0 ? bewijs : [paginaBewijs(f, "gemeten_pagina")], [], opmerkingen);
  }
  if (aanwezig.length >= 6 && signalen[5].bewijs) return uitkomst(5, "goed", `${telling}, met prijs, afbeeldingen en koopknop ("${knop.tekst}").${mist}`, bewijs, ["prijs", "afbeeldingen", "winkelwagenknop"], opmerkingen);
  return uitkomst(5, "voldoende", `${telling}.${mist}`, bewijs, [], opmerkingen);
}

function lpOordeel(p: PaginaMeting, k: KlantKenmerken, sitebreed: readonly string[]): WebsiteOordeel {
  const f = (p.feiten.desktop ?? p.feiten.mobiel)!;
  const cta = primaireCta(f, k);
  const vink = f.elementen.filter((e) => e.soorten.includes("vinklijst") || e.soorten.includes("usp"));
  const review = f.elementen.find((e) => e.soorten.includes("review") || e.soorten.includes("keurmerk"));
  const form = f.formulieren.reduce((a, x) => Math.max(a, x.velden), 0);
  const koppen = k.advertentieKoppen ?? [];
  const overlap = koppen.length > 0 && f.h1 ? headlineH1Overlap(koppen, f.h1) : null;
  const signalen: Array<{ naam: string; bewijs: Bewijs | null; meetbaar: boolean }> = [
    { naam: "kop_past_bij_advertentie", bewijs: overlap && overlap.ratio >= 0.3 ? bewijsTekst(f, "kop_past_bij_advertentie", f.h1) : null, meetbaar: !!overlap },
    { naam: "cta", bewijs: cta ? bewijsEl(f, "cta", cta.dominant) : null, meetbaar: true },
    { naam: "voordelen", bewijs: vink.length >= 3 ? bewijsEl(f, "voordelen", vink[0], `${vink.length} punten, o.a. "${vink[0].tekst}"`) : null, meetbaar: true },
    { naam: "social_proof", bewijs: review ? bewijsEl(f, "social_proof", review, review.tekst || review.tag) : bewijsTekst(f, "social_proof", eigenTekstMatch(f, TEKST.ratingTekst, sitebreed)), meetbaar: true },
    { naam: "contact", bewijs: f.telLink ? bewijsTekst(f, "contact", f.telLink) : bewijsTekst(f, "contact", telefoonIn(f.tekst)), meetbaar: true },
    { naam: "kort_formulier", bewijs: form > 0 && form <= 5 ? bewijsTekst(f, "kort_formulier", `formulier met ${form} velden`) : null, meetbaar: form > 0 },
  ];
  const meetbaar = signalen.filter((s) => s.meetbaar);
  const aanwezig = meetbaar.filter((s) => s.bewijs);
  const ontbreekt = meetbaar.filter((s) => !s.bewijs).map((s) => s.naam.replace(/_/g, " "));
  const telling = `${aanwezig.length} van ${meetbaar.length} signalen op de landingspagina ${p.url}`;
  const mist = ontbreekt.length > 0 ? ` Ontbreekt: ${ontbreekt.join(", ")}.` : "";
  const bewijs = aanwezig.map((s) => s.bewijs);
  if (!cta || aanwezig.length <= 2) return uitkomst(5, "onvoldoende", `${telling}${!cta ? ", geen CTA" : ""}.${mist}`, [...bewijs, paginaBewijs(f, "gemeten_pagina")]);
  // "Goed" eist een VASTE set (CTA, voordelen, social proof, en de kop tegen de advertenties als die te meten is), niet
  // de signalen die toevallig bewijs hadden: anders kon `uitkomst` nooit iets tegenhouden (review 17 december 2026).
  const vereist = ["cta", "voordelen", "social_proof", ...(signalen[0].meetbaar ? ["kop_past_bij_advertentie"] : [])];
  if (aanwezig.length >= meetbaar.length - 1 && aanwezig.length >= 4) return uitkomst(5, "goed", `${telling}.${mist}`, bewijs, vereist);
  return uitkomst(5, "voldoende", `${telling}.${mist}`, bewijs);
}

export function controleerInformatie(m: WebsiteMeting, k: KlantKenmerken): WebsiteOordeel {
  // De tekst van de homepage als sitebreed: wat daar ook staat (USP-balk, reviewscore in de header) telt niet als
  // informatie op deze product- of landingspagina.
  const sitebreed = vanType(m, "home").flatMap((h) => [h.feiten.desktop?.tekst, h.feiten.mobiel?.tekst]).filter((t): t is string => !!t);
  const pdp = vanType(m, "pdp").find(gerenderd);
  if (k.webshop && pdp) return pdpOordeel(pdp, k, sitebreed);
  const lp = vanType(m, "lp").find(gerenderd);
  if (lp && (!k.webshop || !lp.feiten.desktop?.jsonLd.typen.includes("Product"))) return k.webshop ? pdpOfLp(lp, k, sitebreed) : lpOordeel(lp, k, sitebreed);
  if (k.webshop) return nietBeoordeeld(5, nietGeladenReden(m, ["pdp", "lp"], "productpagina"));
  return nietBeoordeeld(5, nietGeladenReden(m, ["lp"], "landingspagina"));
}

/** Een webshop zonder gemeten PDP maar met een LP: de LP als productpagina als hij er een is, anders als LP. */
function pdpOfLp(lp: PaginaMeting, k: KlantKenmerken, sitebreed: readonly string[]): WebsiteOordeel {
  const f = lp.feiten.desktop ?? lp.feiten.mobiel!;
  return f.jsonLd.typen.includes("Product") ? pdpOordeel(lp, k, sitebreed) : lpOordeel(lp, k, sitebreed);
}

// ── #6 PLP ──────────────────────────────────────────────────────────────────

/**
 * Het aantal producten uit een telling als "Resultaten 1 - 12 van 14", "1.234 producten" of "Showing 1–24 of 310
 * results": het grootste getal (met duizendtallen), niet alle cijfers aan elkaar (dat maakte van "1 - 12 van 14" 11214).
 */
export function productAantal(telling: string | null | undefined): number {
  const getallen = (telling ?? "").match(/\d{1,3}(?:[.,\s]\d{3})+(?!\d)|\d+/g) ?? [];
  return getallen.reduce((max, g) => Math.max(max, Number(g.replace(/[.,\s]/g, "")) || 0), 0);
}

export function controleerPlp(m: WebsiteMeting, k: KlantKenmerken): WebsiteOordeel {
  if (!k.webshop) return { punt: 6, score: "niet_van_toepassing", toelichting: "Geen webshop (geen Shopping-producten en geen aankopen in de conversies): een categoriepagina hoort hier niet bij.", bewijs: [] };
  const p = vanType(m, "plp").find(gerenderd);
  if (!p) {
    // Een pagina die niet laadde (de homepage met zijn navigatie, een landingspagina, een categoriepagina) kan de
    // categoriepagina zijn geweest: dan de laadreden, nooit "geen categoriepagina gevonden" (jury 17 december 2026: dat
    // stond er terwijl er niets gelezen was).
    // Alleen pagina's die de categoriepagina KUNNEN zijn geweest (review 17 december 2026): een niet geladen PLP, de
    // homepage (zonder navigatie geen zoektocht) en een landingspagina die geen productadres is. Laadde de homepage en
    // faalde alleen een /products/-pagina, dan is er gewoon geen categoriepagina gevonden.
    const nietGeladen = m.paginas.filter((x) => !gerenderd(x) && (x.type === "home" || x.type === "plp" || (x.type === "lp" && !isProductAdres(x.url))));
    if (nietGeladen.length > 0) {
      const redenen = redenenVan(nietGeladen);
      return nietBeoordeeld(6, `Niet beoordeeld: de website kon niet worden geladen (${redenen.length > 0 ? redenen.join("; ") : "onbekende reden"}).`);
    }
    return nietBeoordeeld(6, "Niet beoordeeld: geen categoriepagina gevonden (niet onder de landingspagina's en niet in de navigatie van de homepage).");
  }
  const d = p.feiten.desktop;
  const mob = p.feiten.mobiel;
  const f = (d ?? mob)!;
  const t = f.tegels;
  // Geen producttegels herkend (bijvoorbeeld een PLP die alleen via JSON-LD ItemList herkend is): dan is er niets om
  // de prijzen aan af te lezen, dus Niet beoordeeld, niet "geen prijzen".
  if (!t || t.aantal === 0) return nietBeoordeeld(6, `Niet beoordeeld: op de categoriepagina ${p.url} zijn geen producttegels herkend; prijzen, filters en sorteren zijn zo niet te beoordelen.`);
  if (t.metPrijs === 0) return uitkomst(6, "onvoldoende", `Op de categoriepagina ${p.url} staan geen prijzen bij de ${t.aantal} producttegels.`, [bewijsEl(f, "tegels", element(f, t.elementId), `${t.aantal} tegels, geen met prijs`)]);
  const aantal = Math.max(t.aantal, productAantal(f.productTelling));
  const bewijs: Array<Bewijs | null> = [bewijsEl(f, "tegels", element(f, t.elementId), `${t.aantal} tegels, ${t.metPrijs} met prijs`)];
  // Een filter of sorteerkeuze die alleen op een klassenaam herkend is (geen zichtbare tekst), is geen bewijs: hij telt
  // niet als aanwezig voor "Goed" en niet als afwezig voor "Onvoldoende" (jury 17 december 2026, derde ronde).
  const filtersBewijs = bewijsTekst(f, "filters", f.filters);
  const sorterenBewijs = bewijsTekst(f, "sorteren", f.sorteren);
  bewijs.push(filtersBewijs, sorterenBewijs);
  if (!f.filters && !f.sorteren && aantal > 24) return uitkomst(6, "onvoldoende", `${aantal} producten op ${p.url} zonder filters en zonder sorteren.`, bewijs);
  const eersteMobiel = mob?.tegels && mob.tegels.eersteY !== null && mob.tegels.eersteY < mob.hoogte ? element(mob, mob.tegels.elementId) : null;
  if (eersteMobiel) bewijs.push(bewijsEl(mob!, "eerste_product_mobiel", eersteMobiel));
  const mist = [
    !f.filters ? "geen filters" : !filtersBewijs ? "filters alleen in de code herkend (geen zichtbare tekst)" : null,
    !f.sorteren ? "geen sorteren" : !sorterenBewijs ? "sorteren alleen in de code herkend (geen zichtbare tekst)" : null,
    !eersteMobiel && mob ? "het eerste product staat op mobiel onder de vouw" : null,
  ].filter(Boolean);
  const opmerkingen = mob ? [] : [nietGemetenOpmerking(p, "mobiel")];
  const vereist = ["tegels", "filters", "sorteren", "eerste_product_mobiel"];
  if (mist.length === 0 && mob) return uitkomst(6, "goed", `Categoriepagina met ${t.aantal} producttegels met prijs en afbeelding, filters en sorteren; het eerste product staat op mobiel boven de vouw.`, bewijs, vereist);
  if (mist.length === 0) return uitkomst(6, "voldoende", `Categoriepagina met ${t.aantal} producttegels met prijs, filters en sorteren op desktop; mobiel niet gemeten.`, bewijs, vereist, opmerkingen);
  return uitkomst(6, "voldoende", `Categoriepagina met producttegels met prijs, maar: ${mist.join("; ")}.`, bewijs, vereist, opmerkingen);
}

// ── #8 USP's ────────────────────────────────────────────────────────────────

export interface GevondenUsp {
  tekst: string;
  categorieen: string[];
  concreet: boolean;
  bovenVouw: boolean;
  bewijs: Bewijs;
  /**
   * Een tijdelijke prijsactie (een doorgestreepte vergelijkingsprijs): een promotie, geen vaste belofte. Sinds 19 december 2026
   * (jury): de doorgestreepte prijs telde als concrete USP, en bij twee accounts was dat de enige "concrete" belofte.
   */
  promotie?: boolean;
}

// ── Claims die niet bij het product of de winkel passen (jury 19 december 2026) ──

/**
 * Materiaalgroepen. Een USP op een productpagina die een materiaal uit een groep noemt die in de productgegevens niet voorkomt,
 * terwijl die gegevens wel een ander materiaal noemen, is een claim uit een ander domein (een sjabloonblok van een ander
 * product: "100% katoen, zacht voor de babyhuid" onder de koopknop van een stalen beker).
 */
const MATERIAAL_GROEPEN: ReadonlyArray<{ groep: string; re: RegExp }> = [
  { groep: "textiel", re: /\b(cotton|katoen|wool|wol|linen|linnen|silk|zijde|merino|cashmere|kasjmier|fibres?|fibers?|vezels?|fabric|polyester|nylon|fleece|denim|garments?|kleding\w*|embroider\w*|borduur\w*)\b/gi },
  { groep: "metaal", re: /\b(steel|stainless|staal|rvs|aluminium|aluminum|copper|koper|iron|ijzer|titanium|metal|metaal)\b/gi },
  { groep: "leer", re: /\b(leather|leer|leder|suede|su[eè]de)\b/gi },
  { groep: "hout", re: /\b(wood|wooden|hout|houten|oak|eiken|teak|walnut|bamboo|bamboe|pine|grenen|acacia)\b/gi },
  { groep: "glas", re: /\b(glass|glas|crystal|kristal)\b/gi },
  { groep: "keramiek", re: /\b(ceramic|keramiek|porcelain|porselein|stoneware|aardewerk)\b/gi },
  { groep: "steen", re: /\b(stone|steen|marble|marmer|granite|graniet|concrete|beton|travertine|travertin)\b/gi },
  { groep: "kunststof", re: /\b(plastic|kunststof|silicone|siliconen|rubber|resin|acrylic|acryl|polypropylene)\b/gi },
];

/**
 * Een onderdeel of de verpakking: een materiaal daarbij zegt niets over het materiaal van het product zelf (review ronde 12:
 * een leren bank met stalen veren, een rvs-bidon met een siliconen afdichting of een plastic deksel, een katoenen cadeauzak).
 */
const ONDERDEEL = /\b(?:lids?|seals?|caps?|straws?|frames?|springs?|legs?|feet|base|handles?|straps?|zippers?|buckles?|bags?|pouch(?:es)?|box(?:es)?|packag\w*|wrap\w*|gift\w*|cushions?|filling|stitch\w*|threads?|lining|deksels?|dopj?e?s?|rietjes?|veren|vering|poten|onderstel|voet|handvat\w*|hengsels?|rits\w*|gesp\w*|tas|tasje|zak|zakje|zakken|doos|doosje|verpakking\w*|kussens?|vulling|stiksels?|garen|sluiting\w*|afdichting\w*|voering)\b/i;

/** Een materiaal dat ontkend wordt ("plastic free", "BPA-vrij", "no plastic") is geen claim over het materiaal. */
function ontkend(tekst: string, index: number, lengte: number): boolean {
  const voor = tekst.slice(Math.max(0, index - 8), index).toLowerCase();
  const na = tekst.slice(index + lengte, index + lengte + 6).toLowerCase();
  return /(\bno|\bnon|\bgeen|\bzonder|\bwithout)[\s-]*$/.test(voor) || /^[\s-]*(free|vrij)\b/.test(na);
}

/** De materiaalgroepen die een tekst noemt (niet ontkend). */
export function materiaalGroepen(tekst: string): Set<string> {
  const uit = new Set<string>();
  for (const { groep, re } of MATERIAAL_GROEPEN) {
    for (const m of tekst.matchAll(new RegExp(re.source, re.flags))) if (!ontkend(tekst, m.index ?? 0, m[0].length)) { uit.add(groep); break; }
  }
  return uit;
}

/** Een herkomstclaim met een plaats: "Designed and made in X, Y", "Made in X", "Gemaakt in X". De plaats, of null. */
const HERKOMST_PLAATS = /\b(?:designed and made|designed & made|made|manufactured|produced|crafted|handmade|hand made|gemaakt|geproduceerd|vervaardigd)\s+(?:in|op)\s+([^.;|•\n]{2,60})/i;
/** Landen en landsdelen die geen plaats zijn: een claim op landniveau ("Made in the USA") wordt niet tegen een adres gelegd. */
const LANDEN = /^(the )?(usa|u\.s\.a\.?|us|u\.s\.?|america|united states( of america)?|australia|new zealand|nederland|the netherlands|netherlands|holland|belgi[eë]|belgium|germany|duitsland|deutschland|uk|u\.k\.|united kingdom|great britain|britain|england|engeland|scotland|wales|ireland|ierland|italy|italia|itali[eë]|france|frankrijk|spain|spanje|portugal|europe|europa|eu|canada|china|denmark|denemarken|sweden|zweden|norway|noorwegen|finland|austria|oostenrijk|switzerland|zwitserland|poland|polen|japan|india|vietnam|mexico|turkey|turkije)$/i;

/** De plaatsdelen van een herkomstclaim zonder de landen ("Kalkwijk, Westerland" -> ["kalkwijk", "westerland"]). */
function plaatsDelen(plaats: string): string[] {
  // Per deel alleen de woorden met een hoofdletter vooraan ("Zandhoven since 1990" -> "Zandhoven").
  const kop = (d: string) => {
    const w = d.replace(/[^\p{L}\s'’.-]/gu, " ").split(/\s+/).filter(Boolean);
    const i = w.findIndex((x) => !/^\p{Lu}/u.test(x));
    return (i < 0 ? w : w.slice(0, i)).join(" ").trim();
  };
  return plaats.split(/,|\band\b|\ben\b|&|\//i).map(kop)
    .filter((d) => d.length >= 3 && !LANDEN.test(d)).map((d) => d.toLowerCase());
}

export interface ClaimProbleem {
  tekst: string;
  soort: "ander_materiaal" | "herkomst";
  /** Voor de lezer: welk materiaal de productgegevens noemen, of welke adressen de site geeft. */
  reden: string;
  bewijs: Bewijs;
}

/**
 * Het probleem met een USP-tekst op deze pagina, of null: een materiaal uit een andere groep dan het product (alleen op een
 * pagina met productgegevens die zelf een materiaal noemen), of een herkomstplaats die niet in de adressen van de site staat
 * (alleen als de JSON-LD adressen geeft). Zonder die gegevens: nooit een probleem (een oudere meting, een site zonder
 * adressen: "Designed and made in Ohio" blijft gewoon concreet).
 */
export function claimProbleem(tekst: string, f: PaginaFeiten): Omit<ClaimProbleem, "tekst" | "bewijs"> | null {
  const product = f.jsonLd.productTekst ?? "";
  // Review ronde 12: een USP over een onderdeel of de verpakking ("silicone seal", "plastic lid", "steel springs", "cotton bag")
  // gaat niet over het materiaal van het product; een product van meer materialen is gewoon.
  if (f.jsonLd.typen.includes("Product") && product.length >= 80 && !ONDERDEEL.test(tekst)) {
    // Naast de productgegevens (de eerste 1.500 tekens) ook de hoofdtekst van de pagina, zonder de USP zelf.
    const vanProduct = materiaalGroepen(`${product} ${(f.hoofdTekst ?? "").split(tekst).join(" ")}`);
    const vanUsp = materiaalGroepen(tekst);
    const vreemd = [...vanUsp].filter((g) => !vanProduct.has(g));
    if (vanProduct.size > 0 && vreemd.length > 0) {
      return { soort: "ander_materiaal", reden: `noemt ${vreemd.join(" en ")}, terwijl de productgegevens ${[...vanProduct].join(" en ")} noemen` };
    }
  }
  const adressen = f.jsonLd.adressen ?? [];
  const m = tekst.match(HERKOMST_PLAATS);
  if (m && adressen.length > 0) {
    const delen = plaatsDelen(m[1]);
    const adres = adressen.join(" | ").toLowerCase();
    if (delen.length > 0 && !delen.some((d) => adres.includes(d))) {
      return { soort: "herkomst", reden: `noemt ${m[1].trim()}, een plaats die niet in de bedrijfsadressen op de site staat (${adressen.slice(0, 2).join("; ")})` };
    }
  }
  return null;
}

/**
 * De USP- en vinklijstteksten op een pagina met een claimprobleem (claimProbleem), elk één keer: een blok en zijn kop of
 * regel tellen samen één keer (het langste citaat). Niet uit menu, footer, kop of mandje.
 */
export function claimsOp(f: PaginaFeiten): ClaimProbleem[] {
  const uit: ClaimProbleem[] = [];
  for (const e of f.elementen) {
    if (!(e.soorten.includes("usp") || e.soorten.includes("vinklijst")) || !e.zichtbaar) continue;
    const ctx = e.context ?? [];
    if (ctx.includes("footer") || ctx.includes("nav") || ctx.includes("mandje")) continue;
    const t = e.tekst.replace(/^[✓✔☑✅·•|–\-\s]+/, "").replace(/\s+/g, " ").trim();
    if (t.length < 4) continue;
    const p = claimProbleem(t, f);
    if (!p) continue;
    const b = bewijsEl(f, `claim_${p.soort}`, e, t);
    if (!b) continue;
    const zelfde = uit.findIndex((x) => x.soort === p.soort && (x.tekst.includes(t) || t.includes(x.tekst)));
    if (zelfde >= 0) { if (t.length > uit[zelfde].tekst.length) uit[zelfde] = { tekst: t, ...p, bewijs: b }; continue; }
    uit.push({ tekst: t, ...p, bewijs: b });
  }
  return uit;
}

/** Een tekst om USP's mee te vergelijken: kleine letters, zonder leestekens en dubbele spaties. */
function uspSleutel(t: string): string {
  return t.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9%$€£]+/g, " ").trim();
}

/**
 * De USP's op een pagina: elementen uit een USP- of aankondigingsbalk of vinklijst met een CATEGORIE (verzending,
 * retour, garantie, korting, financiering, ...). Geen afteller, geen producttegel of productlink, geen menu- of
 * mandjelink, niets uit de footer of een reviewwidget, en elke belofte één keer (jury 17 december 2026, derde ronde: de
 * afteller, productnamen en "Live Chat" uit het menu telden als USP, en dezelfde USP stond er twee keer).
 */
/**
 * Voeg een USP toe, elke belofte één keer. Is de een een deel van de ander ("Free shipping" en "Free shipping on orders
 * over $50"), dan blijft de versie met de MEESTE INHOUD: concreet boven niet concreet, en een getal of bedrag dat de
 * ander mist (review 17 december 2026: de vaagste won, en het bedrag verdween). Alleen langer (een productnaam ervoor)
 * is geen inhoud: dan blijft de eerste.
 */
function voegUspToe(lijst: GevondenUsp[], u: GevondenUsp): void {
  const k = uspSleutel(u.tekst);
  const i = lijst.findIndex((x) => { const y = uspSleutel(x.tekst); return y.includes(k) || k.includes(y); });
  if (i < 0) { lijst.push(u); return; }
  const oud = lijst[i];
  const getallen = (t: string) => new Set(t.match(/\d+(?:[.,]\d+)?/g) ?? []);
  const go = getallen(oud.tekst);
  const gn = getallen(u.tekst);
  const meerGetallen = [...go].every((g) => gn.has(g)) && gn.size > go.size;
  if ((u.concreet && !oud.concreet) || (u.concreet === oud.concreet && meerGetallen)) lijst[i] = u;
}

/** Alle bedragen in een tekst ("$1,200.00 $1,450.00" geeft beide). */
export function bedragenUit(tekst: string | null | undefined): number[] {
  return [...(tekst ?? "").matchAll(new RegExp(PRIJS_BRON, "gi"))].map((m) => bedragUit(m[0])).filter((w): w is number => w !== null && w > 0);
}

/**
 * Een doorgestreepte vergelijkingsprijs naast de prijs: een korting die de bezoeker ziet ("$1,450 naar $1,200, 17%
 * korting"). Jury 18 december 2026: die telde niet als USP. Alleen met een zichtbare lagere prijs ernaast (hoogstens 80
 * px verschil in hoogte).
 */
function doorgestreepteKortingen(f: PaginaFeiten, marktValuta: string | null = null): Array<{ el: ElementFeit; tekst: string; bovenVouw: boolean }> {
  // Alleen bij het product van de pagina: de verkoopprijs naast de doorgestreepte prijs is die van de offer (naspel 19
  // december: op een homepage en bij accessoires stonden tientallen doorgestreepte prijzen, met de verkeerde prijs gekoppeld).
  const offer = (f.jsonLd.productOffers ?? []).find((o) => o.prijs && o.prijs > 0)?.prijs ?? (f.jsonLd.productPrijs && f.jsonLd.productPrijs > 0 ? f.jsonLd.productPrijs : null);
  if (!offer) return [];
  const prijzen = metSoort(f, "prijs").filter((e) => e.zichtbaar && !e.soorten.includes("doorgestreept") && !(e.context ?? []).some((c) => c === "mandje" || c === "header"))
    .filter((e) => { const w = bedragUit(e.tekst); return w !== null && Math.abs(w - offer) <= Math.max(0.01, offer * 0.005); });
  const uit: Array<{ el: ElementFeit; tekst: string; bovenVouw: boolean }> = [];
  for (const s of metSoort(f, "doorgestreept")) {
    const oud = bedragUit(s.tekst);
    if (!s.zichtbaar || !oud || uit.length > 0) continue;
    const afstand = (p: ElementFeit) => Math.hypot(p.x - s.x, p.y - s.y);
    const p = prijzen.filter((x) => Math.abs(x.y - s.y) <= 40 && Math.abs(x.x - s.x) <= 400).sort((a, b) => afstand(a) - afstand(b))[0];
    const nu = p ? { p, w: bedragUit(p.tekst) } : null;
    if (!nu || nu.w === null || nu.w >= oud) continue;
    const pct = Math.round(((oud - nu.w!) / oud) * 100);
    if (pct < 1) continue;
    const bedrag = (t: string) => (t.match(new RegExp(PRIJS_BRON, "i"))?.[0] ?? t).trim();
    // Toonde de winkel een andere valuta dan die van het account, dan alleen het percentage: de bedragen zijn niet die van
    // de markt (review 19 december 2026: #8 citeerde een prijs in USD die #5 bij een AUD-account juist weigerde).
    const toon = (f.weergaveValuta ?? "").toUpperCase() || null;
    const andereValuta = !!marktValuta && !!toon && toon !== marktValuta.toUpperCase();
    const tekst = andereValuta ? `doorgestreepte prijs, ${pct}% korting` : `doorgestreepte prijs ${bedrag(s.tekst)} naar ${bedrag(nu.p.tekst)} (${pct}% korting)`;
    uit.push({ el: s, tekst, bovenVouw: s.bovenVouw && nu.p.bovenVouw });
  }
  return uit;
}

/** De promoties op een pagina (een actie met code of einddatum): geen USP, wel het noemen waard. */
export function promotiesOp(f: PaginaFeiten): string[] {
  return [...new Set(f.elementen.filter((e) => (e.soorten.includes("usp") || e.soorten.includes("vinklijst")) && !(e.context ?? []).includes("footer"))
    .map((e) => zonderAfteller(e.tekst.replace(/^[✓✔☑✅\s]+/, ""))).filter((t) => t.length >= 4 && isPromotie(t)))];
}

/** `marktValuta`: de valuta van het account; toont de pagina een andere, dan noemt een doorgestreepte prijs geen bedragen. */
export function uspsOp(f: PaginaFeiten, marktValuta: string | null = null): GevondenUsp[] {
  const uit: GevondenUsp[] = [];
  for (const e of f.elementen) {
    if (!(e.soorten.includes("usp") || e.soorten.includes("vinklijst"))) continue;
    if (e.soorten.includes("nav") || e.soorten.includes("tegel")) continue;
    const ctx = e.context ?? [];
    if (ctx.includes("footer") || ctx.includes("review") || ctx.includes("mandje")) continue;
    if (e.href && (/\/products?\//i.test(e.href) || MANDJE_HREF.test(e.href) || /^javascript:/i.test(e.href))) continue;
    if (e.hoogte > 200) continue;
    // Een afteller is geen belofte; staat hij in dezelfde balk als de belofte, dan telt alleen de belofte.
    const t = zonderAfteller(e.tekst.replace(/^[✓✔☑✅·•|–\-\s]+/, ""));
    if (t.length < 4) continue;
    // Een actie met een code of een einddatum is een promotie, geen vaste belofte (jury 18 december 2026).
    if (isPromotie(t)) continue;
    const cats = uspCategorieenIn(t).map((c) => c.sleutel);
    if (cats.length === 0) continue;
    // Een claim die niet bij het product of de winkel past, is geen USP (claimsOp meldt hem apart).
    if (claimProbleem(t, f)) continue;
    const b = bewijsEl(f, "usp", e, t);
    if (!b) continue;
    voegUspToe(uit, { tekst: t, categorieen: cats, concreet: isConcreet(t), bovenVouw: e.bovenVouw && e.zichtbaar, bewijs: b });
  }
  for (const k of doorgestreepteKortingen(f, marktValuta)) {
    const b = bewijsEl(f, "usp", k.el, k.tekst);
    // Een promotie, geen vaste belofte (jury 19 december 2026): niet concreet, en controleerUsps telt hem niet als USP.
    if (b) voegUspToe(uit, { tekst: k.tekst, categorieen: ["korting"], concreet: false, bovenVouw: k.bovenVouw, bewijs: b, promotie: true });
  }
  return uit;
}

/** Een drempel voor gratis verzending ("over $50", "vanaf € 50"), of null. */
function verzendDrempel(tekst: string): number | null {
  const m = tekst.match(new RegExp(`(?:over|above|from|boven|vanaf|v\\.a\\.|orders? of)\\s*(${PRIJS_BRON}|\\d+)`, "i"));
  return m ? bedragUit(/\d/.test(m[1]) && !/[€$£]|eur/i.test(m[1]) ? `$${m[1]}` : m[1]) : null;
}

/**
 * De mediane productprijs van de gemeten pagina's: de offers van product- en landingspagina's en de prijzen op de
 * producttegels. Null zonder prijzen.
 */
function medianeProductprijs(m: WebsiteMeting): number | null {
  const prijzen: number[] = [];
  for (const p of m.paginas) {
    const f = p.feiten.desktop ?? p.feiten.mobiel;
    if (!f) continue;
    for (const o of f.jsonLd.productOffers ?? []) if (o.prijs && o.prijs > 0) { prijzen.push(o.prijs); break; }
    if (!(f.jsonLd.productOffers ?? []).length && f.jsonLd.productPrijs && f.jsonLd.productPrijs > 0) prijzen.push(f.jsonLd.productPrijs);
    for (const t of f.tegels?.links ?? []) { const w = bedragUit(t.tekst); if (w && w > 0) prijzen.push(w); }
  }
  return median(prijzen);
}

/** Onder dit deel van de mediane productprijs is een drempel voor gratis verzending geen onderscheid. */
export const VERZENDDREMPEL_ONDERSCHEID = 0.1;

export function controleerUsps(m: WebsiteMeting, k?: KlantKenmerken | null): WebsiteOordeel {
  const marktValuta = k?.markt?.valuta ?? null;
  const opAlles = (f: PaginaFeiten) => uspsOp(f, marktValuta);
  // Een doorgestreepte prijs is een promotie (jury 19 december 2026): apart, niet in de telling of de concrete beloften.
  const promoUsps: GevondenUsp[] = [];
  const op = (f: PaginaFeiten) => opAlles(f).filter((u) => { if (u.promotie) { voegUspToe(promoUsps, u); return false; } return true; });
  const home = vanType(m, "home").find(gerenderd);
  const conv = vanType(m, "pdp", "lp").filter(gerenderd);
  if (!home && conv.length === 0) return nietBeoordeeld(8, nietGeladenReden(m, ["home", "pdp", "lp"], "homepage, product- of landingspagina"));
  const homeD = home?.feiten.desktop;
  const convD = conv.map((p) => p.feiten.desktop).filter((f): f is PaginaFeiten => !!f);
  const homeUsps = homeD ? op(homeD) : [];
  const convUsps = convD.map(op).sort((a, b) => b.filter((u) => u.bovenVouw).length - a.filter((u) => u.bovenVouw).length)[0] ?? [];
  // Elke belofte één keer in de opsomming en het bewijs, ook als hij op meer pagina's staat.
  const alle: GevondenUsp[] = [];
  for (const u of [...homeUsps, ...convUsps, ...[home?.feiten.mobiel, ...conv.map((p) => p.feiten.mobiel)].filter((f): f is PaginaFeiten => !!f).flatMap(op)]) voegUspToe(alle, u);
  const opmerkingen: string[] = [];
  const valuta = (k?.feedPrijzen?.valuta ?? marktValuta) || null;
  const fmt = (w: number) => (valuta ? formatBedrag(w, valuta, { decimalen: Number.isInteger(w) ? 0 : 2 }) : String(Math.round(w)));
  // De drempel voor gratis verzending tegen de prijzen van wat de winkel ADVERTEERT (de feed), niet tegen de gemeten pagina's
  // (jury 19 december 2026: "de mediane productprijs (2150), dus elke bestelling haalt hem", terwijl de feedmediaan een derde
  // daarvan was en meer dan honderd producten onder de drempel lagen). Zonder feed (of met te weinig prijzen) de gemeten
  // pagina's, zoals voorheen, met de bron erbij.
  const feed = (k?.feedPrijzen?.prijzen?.length ?? 0) >= FEEDPRIJZEN_MIN ? k!.feedPrijzen! : null;
  const mediaan = feed ? median(feed.prijzen) : medianeProductprijs(m);
  if (mediaan) {
    for (const u of [...alle, ...homeUsps, ...convUsps]) {
      const drempel = u.categorieen.includes("verzending") ? verzendDrempel(u.tekst) : null;
      if (drempel === null) continue;
      if (feed) {
        const onder = feed.prijzen.filter((x) => x < drempel).length;
        const n = feed.prijzen.length;
        const wat = feed.bron === "geadverteerd" ? "geadverteerde producten (vertoningen in de laatste 30 dagen)" : "producten in de feed";
        const basis = `"${u.tekst}": ${getalNl(onder)} van de ${getalNl(n)} ${wat} kosten minder dan ${fmt(drempel)} (mediane feedprijs ${fmt(Math.round(mediaan))})`;
        let zin: string;
        if (onder / n >= 0.5) zin = `${basis}; de drempel ligt boven de prijs van de meeste producten, dus één product haalt hem meestal niet: een tweede product of een bundel is de hefboom.`;
        else if (drempel < VERZENDDREMPEL_ONDERSCHEID * mediaan && onder / n < 0.05) {
          if (u.concreet) u.concreet = false;
          zin = `${basis}; de drempel ligt zo ver onder de prijzen dat hij geen onderscheid maakt.`;
        } else zin = `${basis}.`;
        if (!opmerkingen.includes(zin)) opmerkingen.push(zin);
      } else if (drempel < VERZENDDREMPEL_ONDERSCHEID * mediaan && u.concreet) {
        u.concreet = false;
        const zin = `"${u.tekst}" is geen onderscheid: de drempel (${fmt(drempel)}) ligt ver onder de mediane prijs op de gemeten pagina's (${fmt(mediaan)}); de prijzen van de feed waren niet bekend.`;
        if (!opmerkingen.includes(zin)) opmerkingen.push(zin);
      }
    }
  }
  const promoties = [...new Set([homeD, ...convD].filter((f): f is PaginaFeiten => !!f).flatMap(promotiesOp))];
  if (promoties.length > 0) opmerkingen.push(`Promotie, geen USP: ${promoties.slice(0, 2).map((t) => `"${t.slice(0, 90)}"`).join(", ")} (een actie met een code of einddatum is geen vaste belofte).`);
  // Claims die niet bij het product of de winkel passen (jury 19 december 2026): een sjabloonblok van een ander product, een
  // herkomstplaats die niet in de adressen staat. Vooraan in de toelichting: de klant herkent ze direct als onwaar.
  const claims: ClaimProbleem[] = [];
  for (const f of [homeD, ...convD, home?.feiten.mobiel, ...conv.map((p) => p.feiten.mobiel)].filter((x): x is PaginaFeiten => !!x)) {
    for (const c of claimsOp(f)) if (!claims.some((x) => x.soort === c.soort && (x.tekst.includes(c.tekst) || c.tekst.includes(x.tekst)))) claims.push(c);
  }
  const materiaal = claims.filter((c) => c.soort === "ander_materiaal");
  const herkomst = claims.filter((c) => c.soort === "herkomst");
  const claimZin = [
    // Review ronde 12: "om te controleren", niet "verkeerd": de controle legt woorden naast woorden, niet het product zelf.
    materiaal.length > 0 ? `Materiaalclaim om te controleren op de productpagina: ${materiaal.slice(0, 2).map((c) => `"${c.tekst.slice(0, 90)}" (${c.reden})`).join("; ")}${materiaal.length > 2 ? ` (+${materiaal.length - 2} meer)` : ""}. Mogelijk een tekstblok van een ander product; kijk het na en corrigeer of verwijder het als het niet klopt. Telt niet als USP tot hij klopt.` : null,
    herkomst.length > 0 ? `Herkomstclaim om te controleren: ${herkomst.slice(0, 2).map((c) => `"${c.tekst.slice(0, 90)}" ${c.reden}`).join("; ")}. Telt niet als USP tot hij klopt.` : null,
  ].filter(Boolean).join(" ");
  const claimBewijs = claims.slice(0, 2).map((c) => c.bewijs);
  const promoZin = promoUsps.length > 0 ? ` Promotie, geen vaste USP: ${promoUsps.slice(0, 2).map((u) => `"${u.tekst}"`).join(", ")} (een tijdelijke prijsactie).` : "";
  const metClaims = (t: string) => `${claimZin ? `${claimZin} ` : ""}${t}${promoZin}`;
  const mobielHome = home?.feiten.mobiel;
  if (homeUsps.some((u) => u.bovenVouw) && mobielHome && op(mobielHome).filter((u) => u.bovenVouw).length === 0) {
    opmerkingen.push("De USP's boven de vouw op desktop staan op mobiel niet boven de vouw (verborgen of weggevallen).");
  }
  if (alle.length === 0) {
    const inTekst = [homeD, ...convD].filter((f): f is PaginaFeiten => !!f).flatMap((f) => uspCategorieenIn(f.hoofdTekst ?? f.tekst).map((c) => ({ f, c })));
    if (inTekst.length === 0) return uitkomst(8, "onvoldoende", metClaims("Op de gemeten pagina's is geen enkele USP gevonden (geen USP-balk, vinklijst of herkenbare belofte over verzending, levertijd, retour, garantie, korting of financiering)."), [homeD ? paginaBewijs(homeD, "gemeten_pagina") : null, convD[0] ? paginaBewijs(convD[0], "gemeten_pagina") : null, ...claimBewijs], [], opmerkingen);
    const eerste = inTekst[0];
    const bron = eerste.f.hoofdTekst ?? eerste.f.tekst;
    const vondst = bron.match(eerste.c.patroon);
    return uitkomst(8, "voldoende", metClaims(`USP's alleen in de lopende tekst (${[...new Set(inTekst.map((x) => x.c.label))].join(", ")}), niet als USP-balk of vinklijst.`), [bewijsTekst(eerste.f, "usp", vondst ? regelRond(bron, vondst.index ?? 0) : null), ...claimBewijs], [], opmerkingen);
  }
  const homeBoven = homeUsps.filter((u) => u.bovenVouw);
  const convBoven = convUsps.filter((u) => u.bovenVouw);
  const concreet = [...homeBoven, ...convBoven].find((u) => u.concreet);
  // Een verkeerde claim op de productpagina houdt "Goed" tegen.
  if (homeBoven.length >= 3 && convBoven.length >= 3 && concreet && materiaal.length === 0) {
    return uitkomst(8, "goed", metClaims(`USP's boven de vouw op de homepage (${homeBoven.length}) en op de product- of landingspagina (${convBoven.length}), waaronder concreet: "${concreet.tekst}".`),
      [{ ...homeBoven[0].bewijs, signaal: "usp_home" }, { ...convBoven[0].bewijs, signaal: "usp_conversiepagina" }, { ...concreet.bewijs, signaal: "concrete_usp" }],
      ["usp_home", "usp_conversiepagina", "concrete_usp"], opmerkingen);
  }
  const concreteOnder = alle.filter((u) => u.concreet);
  const waarom = [
    homeBoven.length < 3 ? `op de homepage ${homeBoven.length} van de 3 gewenste boven de vouw` : null,
    conv.length === 0 ? "geen product- of landingspagina gemeten" : convBoven.length < 3 ? `op de product- of landingspagina ${convBoven.length} van de 3 gewenste boven de vouw` : null,
    !concreet ? (concreteOnder.length > 0 ? `de concrete belofte ("${concreteOnder[0].tekst}") staat niet boven de vouw` : "geen concrete belofte (gratis verzending vanaf een bedrag, retour binnen een aantal dagen, garantie, financiering of korting)") : null,
    materiaal.length > 0 && homeBoven.length >= 3 && convBoven.length >= 3 && concreet ? "een verkeerde claim op de productpagina (zie boven)" : null,
  ].filter(Boolean);
  // De opsomming volgt de telling: eerst de concrete, apart van de rest (review 17 december 2026: "waarvan 4 concreet"
  // noemde een niet-concrete belofte tussen de vier).
  const citaten = (l: GevondenUsp[]) => l.map((u) => `"${u.tekst}"`).join(", ");
  const concreteLijst = concreteOnder.slice(0, 4);
  const overig = alle.filter((u) => !u.concreet).slice(0, Math.max(2, 6 - concreteLijst.length));
  const opsomming = [
    concreteLijst.length > 0 ? `concreet: ${citaten(concreteLijst)}` : null,
    overig.length > 0 ? `${concreteLijst.length > 0 ? "verder o.a." : "o.a."} ${citaten(overig)}` : null,
  ].filter(Boolean).join("; ");
  const concreetTelling = `${alle.length} USP${alle.length === 1 ? "" : "'s"}, waarvan ${concreteOnder.length} concreet`;
  return uitkomst(8, "voldoende", metClaims(`${concreetTelling} (${opsomming}), maar: ${waarom.join("; ")}.`), [...concreteLijst, ...alle.filter((u) => !u.concreet)].slice(0, 3).map((u) => u.bewijs).concat(claimBewijs), [], opmerkingen);
}

/** Onder dit aantal feedprijzen geen mediaan uit de feed (dan de gemeten pagina's). */
export const FEEDPRIJZEN_MIN = 20;

/** Een aantal met punten voor de duizendtallen ("2.195"). */
function getalNl(n: number): string {
  return new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 0 }).format(n);
}

/** Alle vaste controles behalve #7 (die vergelijkt met concurrenten, usp-vergelijk.ts). */
export function vasteControles(m: WebsiteMeting, k: KlantKenmerken): Record<1 | 2 | 3 | 4 | 5 | 6 | 8, WebsiteOordeel> {
  return {
    1: controleerNavigatie(m, k),
    2: controleerVertrouwen(m),
    3: controleerFrictie(m, k),
    4: controleerCta(m, k),
    5: controleerInformatie(m, k),
    6: controleerPlp(m, k),
    8: controleerUsps(m, k),
  };
}
