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
import { normaliseerUrl } from "./paginakeuze";
import {
  GEEN_CTA, GENERIEKE_USP, REVIEW_HOSTS, TEKST, ctaIntentie, isConcreet, uspCategorieenIn, type CtaIntentie,
} from "./signalen";
import {
  nietLeesbaarTekst, type Bewijs, type ElementFeit, type KlantKenmerken, type NietLeesbaarReden, type PaginaFeiten,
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

function bewijsEl(f: PaginaFeiten, signaal: string, el: ElementFeit | null | undefined, citaat?: string): Bewijs | null {
  if (!el) return null;
  const c = (citaat ?? el.tekst).trim();
  return { signaal, url: f.eindUrl || f.url, viewport: f.viewport, elementId: el.id, citaat: c || `<${el.tag}>` };
}

function bewijsTekst(f: PaginaFeiten, signaal: string, citaat: string | null | undefined): Bewijs | null {
  if (!citaat) return null;
  return { signaal, url: f.eindUrl || f.url, viewport: f.viewport, citaat: citaat.slice(0, 120) };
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
  const bewijs = bewijzen.filter((b): b is Bewijs => !!b);
  let s = score;
  let t = toelichting;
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
}

function prominentie(e: ElementFeit): number {
  return e.breedte * e.hoogte * Math.max(1, e.contrast ?? 1) * (e.knopachtig ? 1.5 : 1);
}

/** De meest prominente CTA boven de vouw (of overal met `overal`), met zijn intentie en de verhouding. */
export function primaireCta(f: PaginaFeiten, overal = false): CtaKeuze | null {
  const kandidaten = f.elementen
    .filter((e) => e.soorten.includes("cta") && e.zichtbaar && (overal || e.bovenVouw) && e.tekst && !GEEN_CTA.test(e.tekst))
    .sort((a, b) => prominentie(b) - prominentie(a));
  const dominant = kandidaten[0];
  if (!dominant) return null;
  const intentie = ctaIntentie(dominant.tekst);
  const volgende = kandidaten.slice(1).find((k) => ctaIntentie(k.tekst) !== intentie);
  return { dominant, intentie, verhouding: volgende ? prominentie(dominant) / Math.max(1, prominentie(volgende)) : Infinity };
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

export function controleerNavigatie(m: WebsiteMeting, k: KlantKenmerken): WebsiteOordeel {
  const home = vanType(m, "home")[0];
  const d = home?.feiten.desktop;
  const mob = home?.feiten.mobiel;
  if (!home || !d) return nietBeoordeeld(1, home && mob ? "Niet beoordeeld: de homepage is op desktop niet geladen; de navigatie is daar niet te zien." : nietGeladenReden(m, ["home"], "homepage"));
  const navEl = metSoort(d, "nav").find((e) => e.zichtbaar);
  if (!d.nav.zichtbaar || !navEl) {
    return uitkomst(1, "onvoldoende", "Op desktop staat op de homepage geen zichtbare navigatie.", [bewijsTekst(d, "geen_navigatie", d.titel || d.eindUrl)]);
  }
  const bewijs: Array<Bewijs | null> = [bewijsEl(d, "navigatie", navEl, `${d.nav.topItems} items, o.a. "${navEl.tekst}"`)];
  const afwijkingen: string[] = [];
  const opmerkingen: string[] = [];
  const vereist = ["navigatie", "menuknop_mobiel"];
  if (mob) {
    const knop = mob.menuknop && mob.menuknop.zichtbaar && mob.menuknop.y <= 120 ? element(mob, mob.menuknop.elementId) : null;
    if (knop) bewijs.push(bewijsEl(mob, "menuknop_mobiel", knop, knop.tekst || "menuknop"));
    else if (mob.nav.zichtbaar) bewijs.push(bewijsEl(mob, "menuknop_mobiel", metSoort(mob, "nav").find((e) => e.zichtbaar), "navigatie zichtbaar op mobiel"));
    else return uitkomst(1, "onvoldoende", "Op mobiel is de navigatie verborgen en staat er geen zichtbare menuknop bovenaan.", bewijs);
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
    const metBk = diep.map((p) => p.feiten.desktop ?? p.feiten.mobiel!).find((f) => f.broodkruimels);
    if (metBk) bewijs.push(element(metBk, metBk.broodkruimels!.elementId) ? bewijsEl(metBk, "broodkruimels", element(metBk, metBk.broodkruimels!.elementId), metBk.broodkruimels!.tekst) : bewijsTekst(metBk, "broodkruimels", metBk.broodkruimels!.tekst));
    else afwijkingen.push("geen broodkruimels op de product- of categoriepagina");
  }
  const plp = vanType(m, "plp").find(gerenderd);
  if (plp) {
    const alle = new Set(d.nav.links.map((l) => normaliseerUrl(l.href)));
    // Alleen een kanttekening: de gemeten categoriepagina kan via een landingspagina gekozen zijn, en de klikdiepte meet
    // de analyse niet (review 17 december 2026: het ontwerp zegt diepte hoogstens 2 is goed, dat is hier niet te bewijzen).
    if (!alle.has(normaliseerUrl(plp.url))) opmerkingen.push("De gemeten categoriepagina staat niet in het menu van de homepage (ook niet in een submenu); de klikdiepte is niet gemeten.");
  }
  if (afwijkingen.length === 0) return uitkomst(1, "goed", `Navigatie met ${d.nav.topItems} items, bereikbaar op mobiel${k.webshop ? ", met zoekveld" : ""}${diep.length > 0 ? " en broodkruimels" : ""}.`, bewijs, vereist, opmerkingen);
  if (afwijkingen.length <= 2) return uitkomst(1, "voldoende", `Navigatie aanwezig, maar: ${afwijkingen.join("; ")}.`, bewijs, vereist, opmerkingen);
  return uitkomst(1, "onvoldoende", `Navigatie met meerdere tekortkomingen: ${afwijkingen.join("; ")}.`, bewijs, vereist, opmerkingen);
}

// ── #2 Vertrouwen ───────────────────────────────────────────────────────────

function reviewHosts(f: PaginaFeiten): string[] {
  return f.hosts.filter((h) => REVIEW_HOSTS.some((r) => h === r || h.endsWith(`.${r}`)));
}

export function controleerVertrouwen(m: WebsiteMeting): WebsiteOordeel {
  const paginas = vanType(m, "home", "pdp", "lp").filter(gerenderd);
  if (paginas.length === 0) return nietBeoordeeld(2, nietGeladenReden(m, ["home", "pdp", "lp"], "homepage, product- of landingspagina"));
  const feiten = paginas.flatMap((p) => [p.feiten.desktop, p.feiten.mobiel].filter((f): f is PaginaFeiten => !!f));
  let boven: Bewijs | null = null;
  let ergens: Bewijs | null = null;
  let contact: Bewijs | null = null;
  let https: Bewijs | null = null;
  for (const f of feiten) {
    const elBoven = f.elementen.find((e) => (e.soorten.includes("review") || e.soorten.includes("keurmerk")) && e.bovenVouw && e.zichtbaar);
    if (!boven && elBoven) boven = bewijsEl(f, "review_boven_vouw", elBoven, elBoven.tekst || elBoven.tag);
    if (!ergens) {
      const el = f.elementen.find((e) => e.soorten.includes("review") || e.soorten.includes("keurmerk"));
      const host = reviewHosts(f)[0];
      ergens = el ? bewijsEl(f, "review", el, el.tekst || el.tag)
        : host ? bewijsTekst(f, "review", `script van ${host}`)
        : f.jsonLd.aggregateRating ? bewijsTekst(f, "review", `AggregateRating ${f.jsonLd.aggregateRating.waarde ?? ""} (JSON-LD)`)
        : bewijsTekst(f, "review", tekstMatch(f, TEKST.ratingTekst));
    }
    if (!contact) {
      const telEl = metSoort(f, "contact")[0];
      contact = telEl ? bewijsEl(f, "contact", telEl, f.telLink ?? telEl.tekst) : bewijsTekst(f, "contact", tekstMatch(f, TEKST.telefoonNl) ?? (f.contactLink ? `contactpagina ${f.contactLink}` : null));
    }
    if (!https && /^https:/i.test(f.eindUrl)) https = bewijsTekst(f, "https", f.eindUrl);
  }
  const cmp = feiten.find((f) => f.cmp)?.cmp ?? null;
  if (!boven && !ergens) {
    if (cmp) return nietBeoordeeld(2, `Niet beoordeeld: geen review- of keurmerksignaal gevonden, maar de cookiebanner (${cmp}) kan een reviewwidget tegenhouden tot er toestemming is; de meting klikt die niet weg.`);
    return uitkomst(2, "onvoldoende", "Op geen enkele gemeten pagina een review- of keurmerksignaal (widget, beoordeling, keurmerklogo).", [contact, https]);
  }
  const vereist = ["review_boven_vouw", "contact", "https"];
  if (boven && contact && https) return uitkomst(2, "goed", "Review- of keurmerksignaal boven de vouw, met contactgegevens en https.", [boven, contact, https], vereist);
  const mist = [!boven ? "reviews of keurmerk alleen onder de vouw of in de footer" : null, !contact ? "geen telefoonnummer of contactpagina gevonden" : null, !https ? "niet via https" : null].filter(Boolean);
  return uitkomst(2, "voldoende", `Vertrouwenssignalen aanwezig, maar: ${mist.join("; ")}.`, [boven ?? ergens, contact, https], vereist);
}

// ── #3 Frictieloos pad ──────────────────────────────────────────────────────

export function controleerFrictie(m: WebsiteMeting, k: KlantKenmerken): WebsiteOordeel {
  const p = conversiePagina(m);
  if (!p) return nietBeoordeeld(3, nietGeladenReden(m, ["lp", "pdp"], "landings- of productpagina"));
  const d = p.feiten.desktop;
  const mob = p.feiten.mobiel;
  const ctaD = d ? primaireCta(d, true) : null;
  const ctaM = mob ? primaireCta(mob, true) : null;
  if (!ctaD && !ctaM) return nietBeoordeeld(3, `Niet beoordeeld: op ${p.url} is geen CTA gevonden.`);
  const afwijkingen: string[] = [];
  const opmerkingen: string[] = [];
  const bewijs: Array<Bewijs | null> = [];
  let ernstig: string | null = null;
  if (d && ctaD) {
    if (ctaD.dominant.bovenVouw) bewijs.push(bewijsEl(d, "cta_desktop", ctaD.dominant));
    else afwijkingen.push("de CTA staat op desktop onder de vouw");
  } else if (d) afwijkingen.push("geen CTA op desktop");
  else opmerkingen.push(nietGemetenOpmerking(p, "desktop"));
  if (mob && ctaM) {
    if (ctaM.dominant.bovenVouw) bewijs.push(bewijsEl(mob, "cta_mobiel", ctaM.dominant));
    else afwijkingen.push("de CTA staat op mobiel onder de vouw");
    if (ctaM.dominant.y > 2 * mob.hoogte) ernstig = `de CTA staat op mobiel pas na ${Math.floor(ctaM.dominant.y / mob.hoogte)} schermhoogtes`;
    if (ctaM.dominant.hoogte < 44) afwijkingen.push(`de CTA is op mobiel ${ctaM.dominant.hoogte} px hoog (minder dan 44)`);
  } else if (mob) afwijkingen.push("geen CTA op mobiel");
  else opmerkingen.push(nietGemetenOpmerking(p, "mobiel"));
  for (const f of [d, mob].filter((x): x is PaginaFeiten => !!x)) {
    const ov = f.overlays.filter((o) => !o.cmp);
    const max = ov.reduce((a, o) => Math.max(a, o.aandeel), 0);
    if (max > 0.5) ernstig = ernstig ?? `een laag bedekt ${Math.round(max * 100)}% van het scherm (${f.viewport})`;
    else if (max > 0.3) afwijkingen.push(`een laag bedekt ${Math.round(max * 100)}% van het scherm (${f.viewport})`);
    if (f.cmp || f.overlays.some((o) => o.cmp)) opmerkingen.push(`Cookiebanner${f.cmp ? ` (${f.cmp})` : ""} op ${f.viewport}; die telt niet mee, de meting klikt hem niet weg.`);
  }
  if (mob?.horizontaleScroll) afwijkingen.push("de pagina scrolt op mobiel zijwaarts");
  const form = (d ?? mob)!.formulieren.reduce((a, f) => Math.max(a, f.velden), 0);
  if (k.conversie !== "transactie" && form > 10) ernstig = ernstig ?? `het formulier heeft ${form} velden`;
  else if (k.conversie !== "transactie" && form > 5) afwijkingen.push(`het formulier heeft ${form} velden (meer dan 5)`);
  const uniekeOpm = [...new Set(opmerkingen)];
  if (ernstig || afwijkingen.length >= 2) return uitkomst(3, "onvoldoende", `Het pad naar de CTA op ${p.url} heeft frictie: ${[ernstig, ...afwijkingen].filter(Boolean).join("; ")}.`, bewijs, [], uniekeOpm);
  if (afwijkingen.length === 1) return uitkomst(3, "voldoende", `Het pad naar de CTA op ${p.url} is grotendeels vrij, maar: ${afwijkingen[0]}.`, bewijs, ["cta_desktop", "cta_mobiel"], uniekeOpm);
  return uitkomst(3, "goed", `De CTA op ${p.url} staat op desktop en mobiel boven de vouw, zonder storende lagen of zijwaarts scrollen${form ? `, formulier ${form} velden` : ""}.`, bewijs, ["cta_desktop", "cta_mobiel"], uniekeOpm);
}

// ── #4 Primaire CTA ─────────────────────────────────────────────────────────

export function controleerCta(m: WebsiteMeting, k: KlantKenmerken): WebsiteOordeel {
  const p = conversiePagina(m);
  if (!p) return nietBeoordeeld(4, nietGeladenReden(m, ["lp", "pdp"], "landings- of productpagina"));
  const d = p.feiten.desktop;
  const mob = p.feiten.mobiel;
  const ctaD = d ? primaireCta(d) : null;
  const ctaM = mob ? primaireCta(mob) : null;
  if (!ctaD && !ctaM) {
    if (d && mob) return uitkomst(4, "onvoldoende", `Op ${p.url} staat boven de vouw geen CTA, op desktop én mobiel.`, [bewijsTekst(d, "geen_cta", d.h1 ?? d.titel)]);
    return nietBeoordeeld(4, `Niet beoordeeld: op ${p.url} is boven de vouw geen CTA gevonden en niet beide viewports zijn gemeten.`);
  }
  const f = ctaD ? d! : mob!;
  const keuze = (ctaD ?? ctaM)!;
  const b = bewijsEl(f, "primaire_cta", keuze.dominant, keuze.dominant.tekst);
  const verhouding = keuze.verhouding === Infinity ? "geen concurrerende CTA" : `${keuze.verhouding.toFixed(1)}× prominenter dan de volgende`;
  if (keuze.intentie === "vaag") return uitkomst(4, "voldoende", `De meest prominente knop is vaag: "${keuze.dominant.tekst}" (${verhouding}).`, [b]);
  if (keuze.verhouding < 1.5) return uitkomst(4, "voldoende", `Meerdere CTA's concurreren boven de vouw; de meest prominente is "${keuze.dominant.tekst}" (${verhouding}).`, [b]);
  if (!intentiePast(keuze.intentie, k)) return uitkomst(4, "voldoende", `Eén dominante CTA ("${keuze.dominant.tekst}"), maar die past niet bij het conversietype van de klant (${k.conversie}).`, [b]);
  return uitkomst(4, "goed", `Eén dominante primaire CTA boven de vouw: "${keuze.dominant.tekst}" (${verhouding}).`, [b], ["primaire_cta"]);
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

function pdpOordeel(p: PaginaMeting, k: KlantKenmerken, sitebreed: readonly string[]): WebsiteOordeel {
  const f = (p.feiten.desktop ?? p.feiten.mobiel)!;
  const eigen = (re: RegExp) => eigenTekstMatch(f, re, sitebreed);
  const prijsEl = metSoort(f, "prijs").find((e) => e.bovenVouw);
  const signalen: Array<{ naam: string; bewijs: Bewijs | null }> = [
    { naam: "prijs", bewijs: prijsEl ? bewijsEl(f, "prijs", prijsEl) : null },
    { naam: "voorraad", bewijs: f.jsonLd.beschikbaarheid ? bewijsTekst(f, "voorraad", `${f.jsonLd.beschikbaarheid} (JSON-LD)`) : bewijsTekst(f, "voorraad", eigen(TEKST.voorraad)) },
    { naam: "levertijd", bewijs: bewijsTekst(f, "levertijd", eigen(TEKST.levertijd)) },
    { naam: "verzending", bewijs: bewijsTekst(f, "verzending", eigen(TEKST.verzending)) },
    { naam: "retour", bewijs: bewijsTekst(f, "retour", eigen(TEKST.retour)) },
    { naam: "afbeeldingen", bewijs: f.afbeeldingen.groot >= 3 ? bewijsTekst(f, "afbeeldingen", `${f.afbeeldingen.groot} afbeeldingen van minstens 300 px`) : null },
    { naam: "beschrijving", bewijs: f.tekstLengte >= 1500 ? bewijsTekst(f, "beschrijving", eigen(/(specificaties|kenmerken|productinformatie|productbeschrijving|beschrijving|description|specifications)/i)) : null },
    { naam: "productreviews", bewijs: f.jsonLd.aggregateRating ? bewijsTekst(f, "productreviews", `AggregateRating (JSON-LD)`) : bewijsTekst(f, "productreviews", eigen(TEKST.ratingTekst)) },
  ];
  const knop = f.elementen.find((e) => e.soorten.includes("cta") && e.zichtbaar && ctaIntentie(e.tekst) === "transactie");
  const knopBewijs = bewijsEl(f, "winkelwagenknop", knop);
  const aanwezig = signalen.filter((s) => s.bewijs);
  const ontbreekt = signalen.filter((s) => !s.bewijs).map((s) => s.naam);
  const opmerkingen: string[] = [];
  const paginaPrijs = f.jsonLd.productPrijs;
  if (k.feedPrijs && paginaPrijs && isFeedProduct(k.feedTitel, f) && Math.abs(paginaPrijs - k.feedPrijs) / k.feedPrijs > 0.01) {
    opmerkingen.push(`De prijs op de pagina (${paginaPrijs}) wijkt meer dan 1% af van de prijs in de productfeed (${k.feedPrijs}): risico op afkeuring in Merchant Center.`);
  }
  const bewijs = [...aanwezig.map((s) => s.bewijs), knopBewijs];
  const telling = `${aanwezig.length} van 8 informatiesignalen op ${p.url}`;
  const mist = ontbreekt.length > 0 ? ` Ontbreekt: ${ontbreekt.join(", ")}.` : "";
  const prijs = signalen[0].bewijs;
  if (aanwezig.length <= 3 || !prijs || !knop) {
    return uitkomst(5, "onvoldoende", `${telling}${!prijs ? ", geen prijs boven de vouw" : ""}${!knop ? ", geen in-winkelwagenknop" : ""}.${mist}`, bewijs, [], opmerkingen);
  }
  if (aanwezig.length >= 6 && signalen[5].bewijs) return uitkomst(5, "goed", `${telling}, met prijs, afbeeldingen en in-winkelwagenknop.${mist}`, bewijs, ["prijs", "afbeeldingen", "winkelwagenknop"], opmerkingen);
  return uitkomst(5, "voldoende", `${telling}.${mist}`, bewijs, [], opmerkingen);
}

function lpOordeel(p: PaginaMeting, k: KlantKenmerken, sitebreed: readonly string[]): WebsiteOordeel {
  const f = (p.feiten.desktop ?? p.feiten.mobiel)!;
  const cta = primaireCta(f, true);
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
    { naam: "contact", bewijs: f.telLink ? bewijsTekst(f, "contact", f.telLink) : bewijsTekst(f, "contact", tekstMatch(f, TEKST.telefoonNl)), meetbaar: true },
    { naam: "kort_formulier", bewijs: form > 0 && form <= 5 ? bewijsTekst(f, "kort_formulier", `formulier met ${form} velden`) : null, meetbaar: form > 0 },
  ];
  const meetbaar = signalen.filter((s) => s.meetbaar);
  const aanwezig = meetbaar.filter((s) => s.bewijs);
  const ontbreekt = meetbaar.filter((s) => !s.bewijs).map((s) => s.naam.replace(/_/g, " "));
  const telling = `${aanwezig.length} van ${meetbaar.length} signalen op de landingspagina ${p.url}`;
  const mist = ontbreekt.length > 0 ? ` Ontbreekt: ${ontbreekt.join(", ")}.` : "";
  const bewijs = aanwezig.map((s) => s.bewijs);
  if (!cta || aanwezig.length <= 2) return uitkomst(5, "onvoldoende", `${telling}${!cta ? ", geen CTA" : ""}.${mist}`, bewijs);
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
  if (f.filters) bewijs.push(bewijsTekst(f, "filters", f.filters));
  if (f.sorteren) bewijs.push(bewijsTekst(f, "sorteren", f.sorteren));
  if (!f.filters && !f.sorteren && aantal > 24) return uitkomst(6, "onvoldoende", `${aantal} producten op ${p.url} zonder filters en zonder sorteren.`, bewijs);
  const eersteMobiel = mob?.tegels && mob.tegels.eersteY !== null && mob.tegels.eersteY < mob.hoogte ? element(mob, mob.tegels.elementId) : null;
  if (eersteMobiel) bewijs.push(bewijsEl(mob!, "eerste_product_mobiel", eersteMobiel));
  const mist = [!f.filters ? "geen filters" : null, !f.sorteren ? "geen sorteren" : null, !eersteMobiel && mob ? "het eerste product staat op mobiel onder de vouw" : null].filter(Boolean);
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
}

/** De USP's op een pagina: elementen uit een USP-balk, vinklijst of USP-klasse met een categorie of een getal. */
export function uspsOp(f: PaginaFeiten): GevondenUsp[] {
  const gezien = new Set<string>();
  const uit: GevondenUsp[] = [];
  for (const e of f.elementen) {
    if (!(e.soorten.includes("usp") || e.soorten.includes("vinklijst"))) continue;
    const t = e.tekst.replace(/^[✓✔☑✅\s]+/, "").trim();
    if (!t || gezien.has(t.toLowerCase())) continue;
    const cats = uspCategorieenIn(t).map((c) => c.sleutel);
    const generiek = GENERIEKE_USP.test(t);
    if (cats.length === 0 && !isConcreet(t) && !generiek) continue;
    gezien.add(t.toLowerCase());
    uit.push({ tekst: t, categorieen: cats, concreet: isConcreet(t) && cats.length > 0, bovenVouw: e.bovenVouw && e.zichtbaar, bewijs: bewijsEl(f, "usp", e, t)! });
  }
  return uit;
}

export function controleerUsps(m: WebsiteMeting): WebsiteOordeel {
  const home = vanType(m, "home").find(gerenderd);
  const conv = vanType(m, "pdp", "lp").filter(gerenderd);
  if (!home && conv.length === 0) return nietBeoordeeld(8, nietGeladenReden(m, ["home", "pdp", "lp"], "homepage, product- of landingspagina"));
  const homeD = home?.feiten.desktop;
  const convD = conv.map((p) => p.feiten.desktop).filter((f): f is PaginaFeiten => !!f);
  const homeUsps = homeD ? uspsOp(homeD) : [];
  const convUsps = convD.map(uspsOp).sort((a, b) => b.filter((u) => u.bovenVouw).length - a.filter((u) => u.bovenVouw).length)[0] ?? [];
  const alle = [...homeUsps, ...convUsps, ...[home?.feiten.mobiel, ...conv.map((p) => p.feiten.mobiel)].filter((f): f is PaginaFeiten => !!f).flatMap(uspsOp)];
  const opmerkingen: string[] = [];
  const mobielHome = home?.feiten.mobiel;
  if (homeUsps.some((u) => u.bovenVouw) && mobielHome && uspsOp(mobielHome).filter((u) => u.bovenVouw).length === 0) {
    opmerkingen.push("De USP's boven de vouw op desktop staan op mobiel niet boven de vouw (verborgen of weggevallen).");
  }
  if (alle.length === 0) {
    const inTekst = [homeD, ...convD].filter((f): f is PaginaFeiten => !!f).flatMap((f) => uspCategorieenIn(f.tekst).map((c) => ({ f, c })));
    if (inTekst.length === 0) return uitkomst(8, "onvoldoende", "Op de gemeten pagina's is geen enkele USP gevonden (geen USP-balk, vinklijst of herkenbare belofte over verzending, levertijd, retour, garantie en dergelijke).", [], [], opmerkingen);
    const eerste = inTekst[0];
    return uitkomst(8, "voldoende", `USP's alleen in de lopende tekst (${[...new Set(inTekst.map((x) => x.c.label))].join(", ")}), niet als USP-balk of vinklijst.`, [bewijsTekst(eerste.f, "usp", tekstMatch(eerste.f, eerste.c.patroon))], [], opmerkingen);
  }
  const homeBoven = homeUsps.filter((u) => u.bovenVouw);
  const convBoven = convUsps.filter((u) => u.bovenVouw);
  const concreet = [...homeBoven, ...convBoven].find((u) => u.concreet);
  if (homeBoven.length >= 3 && convBoven.length >= 3 && concreet) {
    return uitkomst(8, "goed", `USP's boven de vouw op de homepage (${homeBoven.length}) en op de product- of landingspagina (${convBoven.length}), waaronder concreet: "${concreet.tekst}".`,
      [{ ...homeBoven[0].bewijs, signaal: "usp_home" }, { ...convBoven[0].bewijs, signaal: "usp_conversiepagina" }, { ...concreet.bewijs, signaal: "concrete_usp" }],
      ["usp_home", "usp_conversiepagina", "concrete_usp"], opmerkingen);
  }
  const waarom = [
    homeBoven.length < 3 ? `op de homepage ${homeBoven.length} boven de vouw` : null,
    conv.length === 0 ? "geen product- of landingspagina gemeten" : convBoven.length < 3 ? `op de product- of landingspagina ${convBoven.length} boven de vouw` : null,
    !concreet ? "geen concrete USP (met een getal of voorwaarde)" : null,
  ].filter(Boolean);
  return uitkomst(8, "voldoende", `USP's gevonden (${alle.slice(0, 4).map((u) => `"${u.tekst}"`).join(", ")}), maar: ${waarom.join("; ")}.`, alle.slice(0, 3).map((u) => u.bewijs), [], opmerkingen);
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
    8: controleerUsps(m),
  };
}
