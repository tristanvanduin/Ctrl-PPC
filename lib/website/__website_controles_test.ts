// De vaste controles van de website-analyse (controles.ts), op verzonnen PaginaFeiten. Per punt Goed, Voldoende,
// Onvoldoende, Niet beoordeeld (en NvT waar dat kan), plus de invarianten:
//   - "Goed" heeft altijd een bewijs voor elk vereist signaal (ook als een fixture dat bewijs weglaat);
//   - een renderer die niet beschikbaar is, geeft voor elk punt "Niet beoordeeld";
//   - een cookiebanner zonder reviewsignaal geeft bij #2 "Niet beoordeeld";
//   - een prijsverschil met de feed geeft bij #5 een opmerking.

import { allesNietBeoordeeld, voerWebsiteAuditUit } from "./audit";
import {
  controleerCta, controleerFrictie, controleerInformatie, controleerNavigatie, controleerPlp, controleerUsps,
  controleerVertrouwen, productAantal, vasteControles, type PaginaMeting, type WebsiteMeting,
} from "./controles";
import { demoPaginas, el, leegFeiten } from "./nep-feiten";
import { onbeschikbareRenderer, nepRenderer } from "./renderer";
import { ALLES_TOEGESTAAN } from "./robots";
import { NIET_LEESBAAR_TEKST, type KlantKenmerken, type PaginaFeiten, type PaginaType, type WebsiteOordeel } from "./types";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

const D = "https://www.winkel.example";
const shop: KlantKenmerken = { webshop: true, conversie: "transactie" };
const lead: KlantKenmerken = { webshop: false, conversie: "lead" };
const alle: WebsiteOordeel[] = [];
const zie = (o: WebsiteOordeel) => { alle.push(o); return o; };

function pagina(url: string, type: PaginaType, desktop: PaginaFeiten | null, mobiel: PaginaFeiten | null): PaginaMeting {
  return { url, type, feiten: { ...(desktop ? { desktop } : {}), ...(mobiel ? { mobiel } : {}) }, redenen: { ...(desktop ? {} : { desktop: "bot_blokkade" as const }), ...(mobiel ? {} : { mobiel: "bot_blokkade" as const }) } };
}
const m = (...p: PaginaMeting[]): WebsiteMeting => ({ paginas: p });
const demo = demoPaginas();
const dHome = demo[`${D.replace("winkel", "demo-winkel")}/`];

function goedeHome(): PaginaMeting {
  return pagina(`${D}/`, "home", dHome("desktop"), dHome("mobiel"));
}

async function main() {
  console.log("#1 navigatie:");
  const plpD = demo["https://www.demo-winkel.example/planten"]("desktop");
  const pdpD = demo["https://www.demo-winkel.example/vijgenboom-120"]("desktop");
  const homeD = dHome("desktop");
  const homeM = dHome("mobiel");
  const navGoed = zie(controleerNavigatie(m(pagina("https://www.demo-winkel.example/", "home", homeD, homeM), pagina("https://www.demo-winkel.example/planten", "plp", plpD, null), pagina("https://www.demo-winkel.example/vijgenboom-120", "pdp", pdpD, null)), shop));
  assert(navGoed.score === "goed", `goede webshopnavigatie: Goed (${navGoed.score}: ${navGoed.toelichting})`);
  const zonderZoek = zie(controleerNavigatie(m(pagina("https://www.demo-winkel.example/", "home", { ...homeD, zoekveld: null }, { ...homeM, zoekveld: null })), shop));
  assert(zonderZoek.score === "voldoende" && /zoekveld/.test(zonderZoek.toelichting), "geen zoekveld bij een webshop: Voldoende");
  const geenNav = zie(controleerNavigatie(m(pagina(`${D}/`, "home", leegFeiten(`${D}/`, "desktop"), leegFeiten(`${D}/`, "mobiel"))), shop));
  assert(geenNav.score === "onvoldoende", "geen navigatie op desktop: Onvoldoende");
  const mobielZonder = zie(controleerNavigatie(m(pagina("https://www.demo-winkel.example/", "home", homeD, { ...homeM, menuknop: null })), lead));
  assert(mobielZonder.score === "onvoldoende" && /mobiel/.test(mobielZonder.toelichting), "mobiel geen menuknop en nav verborgen: Onvoldoende");
  const navNb = zie(controleerNavigatie(m(pagina(`${D}/`, "home", null, null)), shop));
  assert(navNb.score === "niet_beoordeeld" && /kon niet worden geladen/.test(navNb.toelichting), "homepage niet gerenderd: Niet beoordeeld met reden");
  assert(/botbescherming/.test(navNb.toelichting), "de reden noemt de bot-blokkade");

  console.log("#2 vertrouwen:");
  const vGoed = zie(controleerVertrouwen(m(goedeHome())));
  assert(vGoed.score === "goed", `review boven de vouw + contact + https: Goed (${vGoed.toelichting})`);
  const onder = leegFeiten(`${D}/`, "desktop", { elementen: [el("E1", ["review"], "Kiyoh 9,1", { bovenVouw: false, y: 3000 })], telLink: "tel:0200000000", tekst: "Bel 020 000 0000" });
  const vVold = zie(controleerVertrouwen(m(pagina(`${D}/`, "home", onder, null))));
  assert(vVold.score === "voldoende" && /onder de vouw/.test(vVold.toelichting), "review alleen onder de vouw: Voldoende");
  const kaal = leegFeiten(`${D}/`, "desktop", { tekst: "Welkom in onze winkel" });
  const vOnv = zie(controleerVertrouwen(m(pagina(`${D}/`, "home", kaal, null))));
  assert(vOnv.score === "onvoldoende", "geen review, geen keurmerk en geen cookiebanner: Onvoldoende");
  const metCmp = leegFeiten(`${D}/`, "desktop", { cmp: "Cookiebot", tekst: "Welkom" });
  const vCmp = zie(controleerVertrouwen(m(pagina(`${D}/`, "home", metCmp, null))));
  assert(vCmp.score === "niet_beoordeeld" && /Cookiebot/.test(vCmp.toelichting), "cookiebanner zonder reviewsignaal: Niet beoordeeld met de reden");
  const viaHost = leegFeiten(`${D}/`, "desktop", { hosts: ["widget.trustpilot.com"], telLink: "tel:1" });
  assert(controleerVertrouwen(m(pagina(`${D}/`, "home", viaHost, null))).score === "voldoende", "reviewscript op host telt als signaal (niet boven de vouw bewezen: Voldoende)");

  console.log("#3 frictie en #4 CTA:");
  const lpF = (vp: "desktop" | "mobiel", over: Partial<PaginaFeiten> = {}) => leegFeiten(`${D}/offerte`, vp, {
    elementen: [
      el("E1", ["cta"], "Vraag een offerte aan", { y: 300, breedte: 300, hoogte: 52, knopachtig: true, contrast: 6 }),
      el("E2", ["cta"], "Lees meer", { y: 320, breedte: 90, hoogte: 30, contrast: 2 }),
    ],
    formulieren: [{ velden: 4, verplicht: 3, y: 400, elementId: "E9" }], ...over,
  });
  const lpGoed = pagina(`${D}/offerte`, "lp", lpF("desktop"), lpF("mobiel"));
  const fGoed = zie(controleerFrictie(m(lpGoed), lead));
  assert(fGoed.score === "goed", `CTA boven de vouw op beide, geen lagen: Goed (${fGoed.toelichting})`);
  const metLaag = pagina(`${D}/offerte`, "lp", lpF("desktop"), lpF("mobiel", { overlays: [{ aandeel: 0.6, cmp: false, tekst: "Nieuwsbrief", elementId: "E7" }] }));
  assert(zie(controleerFrictie(m(metLaag), lead)).score === "onvoldoende", "laag over 60% van het scherm: Onvoldoende");
  const metCmpLaag = pagina(`${D}/offerte`, "lp", lpF("desktop"), lpF("mobiel", { overlays: [{ aandeel: 0.6, cmp: true, tekst: "Cookies", elementId: "E7" }], cmp: "OneTrust" }));
  const fCmp = zie(controleerFrictie(m(metCmpLaag), lead));
  assert(fCmp.score === "goed" && (fCmp.opmerkingen ?? []).some((o) => /OneTrust/.test(o)), "cookiebanner telt niet mee maar staat als opmerking");
  const langForm = pagina(`${D}/offerte`, "lp", lpF("desktop", { formulieren: [{ velden: 7, verplicht: 7, y: 400, elementId: "E9" }] }), lpF("mobiel"));
  assert(zie(controleerFrictie(m(langForm), lead)).score === "voldoende", "formulier van 7 velden: Voldoende");
  const ctaLaag = pagina(`${D}/offerte`, "lp", lpF("desktop"), lpF("mobiel", { elementen: [el("E1", ["cta"], "Vraag een offerte aan", { y: 2000, bovenVouw: false, hoogte: 52 })] }));
  assert(zie(controleerFrictie(m(ctaLaag), lead)).score === "onvoldoende", "CTA op mobiel pas na 2 schermhoogtes: Onvoldoende");
  assert(zie(controleerFrictie(m(goedeHome()), lead)).score === "niet_beoordeeld", "geen LP of PDP: Niet beoordeeld");

  const cGoed = zie(controleerCta(m(lpGoed), lead));
  assert(cGoed.score === "goed" && cGoed.bewijs.some((b) => b.elementId === "E1"), "dominante leadknop: Goed, met het element als bewijs");
  assert(zie(controleerCta(m(lpGoed), shop)).score === "voldoende", "leadknop bij een webshop: past niet bij het conversietype, Voldoende");
  const twee = pagina(`${D}/offerte`, "lp", lpF("desktop", { elementen: [el("E1", ["cta"], "Vraag een offerte aan", { breedte: 200, hoogte: 48, contrast: 4 }), el("E2", ["cta"], "Bel ons direct", { breedte: 190, hoogte: 48, contrast: 4 })] }), null);
  assert(zie(controleerCta(m(twee), lead)).score === "goed", "twee knoppen met dezelfde intentie concurreren niet");
  const concurrent = pagina(`${D}/offerte`, "lp", lpF("desktop", { elementen: [el("E1", ["cta"], "Vraag een offerte aan", { breedte: 200, hoogte: 48, contrast: 4 }), el("E2", ["cta"], "Koop nu", { breedte: 190, hoogte: 48, contrast: 4 })] }), null);
  assert(zie(controleerCta(m(concurrent), lead)).score === "voldoende", "twee even prominente knoppen met een andere intentie: Voldoende");
  const vaag = pagina(`${D}/offerte`, "lp", lpF("desktop", { elementen: [el("E1", ["cta"], "Lees meer", { breedte: 300, hoogte: 52, contrast: 6 })] }), null);
  assert(zie(controleerCta(m(vaag), lead)).score === "voldoende", "vage tekst als meest prominente: Voldoende");
  const geen = pagina(`${D}/offerte`, "lp", lpF("desktop", { elementen: [el("E1", ["cta"], "Vraag een offerte aan", { y: 1500, bovenVouw: false })] }), lpF("mobiel", { elementen: [] }));
  const geenBoven = zie(controleerCta(m(geen), lead));
  assert(geenBoven.score === "onvoldoende" && geenBoven.bewijs.some((b) => b.elementId === "E1"), "geen CTA boven de vouw op desktop en mobiel: Onvoldoende, met de CTA en zijn positie als bewijs");
  assert(zie(controleerCta(m(), lead)).score === "niet_beoordeeld", "niets gemeten: Niet beoordeeld");

  console.log("#5 informatie:");
  const pdp = (over: Partial<PaginaFeiten> = {}) => pagina(`${D}/vijg`, "pdp", { ...demo["https://www.demo-winkel.example/vijgenboom-120"]("desktop"), ...over }, null);
  const iGoed = zie(controleerInformatie(m(pdp()), shop));
  assert(iGoed.score === "goed", `complete PDP: Goed (${iGoed.toelichting})`);
  const zonderKnop = pdp({ elementen: [el("E40", ["prijs"], "€ 49,95")] });
  assert(zie(controleerInformatie(m(zonderKnop), shop)).score === "onvoldoende", "PDP zonder in-winkelwagenknop: Onvoldoende");
  const weinig = pdp({ tekst: "Vijgenboom € 49,95", tekstLengte: 100, afbeeldingen: { groot: 1, altSrc: [] }, jsonLd: { ...pdpD.jsonLd, beschikbaarheid: null, aggregateRating: null } });
  const iVold = zie(controleerInformatie(m(weinig), shop));
  assert(iVold.score === "onvoldoende" || iVold.score === "voldoende", `PDP met weinig informatie zakt (${iVold.score})`);
  const middel = pdp({ afbeeldingen: { groot: 1, altSrc: [] }, jsonLd: { ...pdpD.jsonLd, aggregateRating: null }, tekst: "Vijgenboom € 49,95. Op voorraad. Gratis verzending. 30 dagen retour." , tekstLengte: 200 });
  assert(zie(controleerInformatie(m(middel), shop)).score === "voldoende", "4-5 signalen: Voldoende");
  // Jury 17 december 2026, derde ronde: "risico op afkeuring" alleen als Merchant Center zelf een prijsprobleem meldt.
  const prijsAnders = zie(controleerInformatie(m(pdp()), { ...shop, feedPrijs: 59.95, feedTitel: "Vijgenboom 120 cm", feedPrijsProbleem: true }));
  assert((prijsAnders.opmerkingen ?? []).some((o) => /afkeuring/.test(o)), "prijs wijkt >1% af en Merchant Center meldt een prijsprobleem: risico op afkeuring");
  const prijsAndersZonderProbleem = zie(controleerInformatie(m(pdp()), { ...shop, feedPrijs: 59.95, feedTitel: "Vijgenboom 120 cm" }));
  assert((prijsAndersZonderProbleem.opmerkingen ?? []).some((o) => /geen prijsprobleem/.test(o) && /Controleer/.test(o)) && !(prijsAndersZonderProbleem.opmerkingen ?? []).some((o) => /afkeuring/.test(o)), "prijs wijkt af zonder melding in Merchant Center: controleer, geen afkeuringsrisico");
  assert(!(zie(controleerInformatie(m(pdp()), { ...shop, feedPrijs: 49.95, feedTitel: "Vijgenboom 120 cm" })).opmerkingen ?? []).length, "gelijke prijs: geen opmerking");
  const lpLead = zie(controleerInformatie(m(pagina(`${D}/offerte`, "lp", lpF("desktop", {
    elementen: [el("E1", ["cta"], "Vraag een offerte aan", { breedte: 300, hoogte: 52, contrast: 6 }), el("E3", ["vinklijst"], "Gratis advies"), el("E4", ["vinklijst"], "Binnen 2 werkdagen reactie"), el("E5", ["vinklijst"], "15 jaar ervaring"), el("E6", ["review"], "9,2 uit 300 reviews")],
    telLink: "tel:0200000000", h1: "Zonnepanelen offerte", tekst: "Zonnepanelen offerte",
  }), null)), { ...lead, advertentieKoppen: ["Zonnepanelen offerte aanvragen"] }));
  assert(lpLead.score === "goed", `complete leadpagina: Goed (${lpLead.toelichting})`);
  assert(zie(controleerInformatie(m(pagina(`${D}/x`, "lp", leegFeiten(`${D}/x`, "desktop", { tekst: "tekst" }), null)), lead)).score === "onvoldoende", "LP zonder CTA: Onvoldoende");
  assert(zie(controleerInformatie(m(goedeHome()), lead)).score === "niet_beoordeeld", "geen LP gemeten: Niet beoordeeld");

  console.log("#6 PLP:");
  const plpM = demo["https://www.demo-winkel.example/planten"]("mobiel");
  const pGoed = zie(controleerPlp(m(pagina(`${D}/planten`, "plp", plpD, { ...plpM, tegels: { ...plpM.tegels!, eersteY: 300 } })), shop));
  assert(pGoed.score === "goed", `tegels, filters, sorteren, eerste product boven de vouw: Goed (${pGoed.toelichting})`);
  assert(zie(controleerPlp(m(pagina(`${D}/planten`, "plp", { ...plpD, sorteren: null }, { ...plpM, tegels: { ...plpM.tegels!, eersteY: 300 } })), shop)).score === "voldoende", "geen sorteren: Voldoende");
  assert(zie(controleerPlp(m(pagina(`${D}/planten`, "plp", { ...plpD, filters: null, sorteren: null }, null)), shop)).score === "onvoldoende", "48 producten zonder filters en sorteren: Onvoldoende");
  assert(zie(controleerPlp(m(pagina(`${D}/planten`, "plp", { ...plpD, tegels: { ...plpD.tegels!, metPrijs: 0 } }, null)), shop)).score === "onvoldoende", "geen prijzen op de tegels: Onvoldoende");
  assert(zie(controleerPlp(m(goedeHome()), lead)).score === "niet_van_toepassing", "geen webshop: Niet van toepassing");
  assert(zie(controleerPlp(m(goedeHome()), shop)).score === "niet_beoordeeld", "webshop zonder gevonden PLP: Niet beoordeeld");

  console.log("#8 USP's:");
  const uspEl = (id: string, t: string, boven = true) => el(id, ["usp"], t, { y: boven ? 10 : 2000, bovenVouw: boven });
  const homeU = leegFeiten(`${D}/`, "desktop", { elementen: [uspEl("E1", "Gratis verzending vanaf 50 euro"), uspEl("E2", "30 dagen retour"), uspEl("E3", "Voor 23:00 besteld, morgen in huis")] });
  const pdpU = leegFeiten(`${D}/vijg`, "desktop", { elementen: [uspEl("E1", "Gratis verzending vanaf 50 euro"), uspEl("E2", "30 dagen retour"), uspEl("E3", "2 jaar garantie")] });
  const uGoed = zie(controleerUsps(m(pagina(`${D}/`, "home", homeU, null), pagina(`${D}/vijg`, "pdp", pdpU, null))));
  assert(uGoed.score === "goed", `drie USP's boven de vouw op home en PDP, concreet: Goed (${uGoed.toelichting})`);
  const alleenHome = zie(controleerUsps(m(pagina(`${D}/`, "home", homeU, null))));
  assert(alleenHome.score === "voldoende", "USP's alleen op de homepage: Voldoende");
  const onderVouw = leegFeiten(`${D}/`, "desktop", { elementen: [uspEl("E1", "Gratis verzending", false), uspEl("E2", "30 dagen retour", false), uspEl("E3", "Snelle levering", false)] });
  assert(zie(controleerUsps(m(pagina(`${D}/`, "home", onderVouw, null), pagina(`${D}/vijg`, "pdp", pdpU, null)))).score === "voldoende", "USP's op home alleen onder de vouw: Voldoende");
  const tekstUsp = zie(controleerUsps(m(pagina(`${D}/`, "home", leegFeiten(`${D}/`, "desktop", { tekst: "Wij bieden gratis verzending op alles." }), null))));
  assert(tekstUsp.score === "voldoende" && /lopende tekst/.test(tekstUsp.toelichting), "USP alleen in de lopende tekst: Voldoende");
  assert(zie(controleerUsps(m(pagina(`${D}/`, "home", leegFeiten(`${D}/`, "desktop", { tekst: "Welkom" }), null)))).score === "onvoldoende", "geen enkele USP: Onvoldoende");
  const mobielWeg = zie(controleerUsps(m(pagina(`${D}/`, "home", homeU, leegFeiten(`${D}/`, "mobiel")), pagina(`${D}/vijg`, "pdp", pdpU, null))));
  assert((mobielWeg.opmerkingen ?? []).some((o) => /mobiel/.test(o)), "USP-balk verborgen op mobiel: opmerking");
  assert(zie(controleerUsps(m())).score === "niet_beoordeeld", "niets gemeten: Niet beoordeeld");

  console.log("review 17 december 2026:");
  // (7) De feedprijs hoort bij het product met de meeste kosten; een andere gemeten PDP krijgt geen prijswaarschuwing.
  const anderProduct = zie(controleerInformatie(m(pdp()), { ...shop, feedPrijs: 59.95, feedTitel: "Olijfboom in pot 80 cm" }));
  assert(!(anderProduct.opmerkingen ?? []).some((o) => /Merchant Center/.test(o)), "PDP van een ander product dan het feedproduct: geen prijsopmerking");
  assert(!(zie(controleerInformatie(m(pdp()), { ...shop, feedPrijs: 59.95 })).opmerkingen ?? []).length, "zonder feedtitel: geen vergelijking");
  // (9) Een sitebrede belofte (ook op de homepage) telt sinds 17 december 2026 (derde ronde) WEL, met de vermelding dat
  // hij sitebreed is, als hij in een balk boven de vouw of in het hoofdgedeelte van de productpagina staat; een link in de
  // footer of het menu niet.
  const bar = "Gratis verzending vanaf 50 euro. 30 dagen retour.";
  const pdpBar = pdp({ tekst: `Vijgenboom 120 cm. ${bar}`, tekstLengte: 2000, jsonLd: { ...pdpD.jsonLd, aggregateRating: null } });
  const zonderHome = zie(controleerInformatie(m(pdpBar), shop));
  const metHome = zie(controleerInformatie(m(pagina(`${D}/`, "home", leegFeiten(`${D}/`, "desktop", { tekst: `Welkom. ${bar}` }), null), pdpBar), shop));
  assert(zonderHome.bewijs.some((b) => b.signaal === "retour") && metHome.bewijs.some((b) => b.signaal === "verzending" && /sitebre/.test(b.citaat)), "verzending uit de sitebrede balk boven de vouw telt mee, met de vermelding sitebreed");
  const footerAlleen = pdp({ tekst: "Vijgenboom 120 cm. Retourbeleid", tekstLengte: 2000, hoofdTekst: "Vijgenboom 120 cm.", elementen: pdpD.elementen.filter((e) => !e.soorten.includes("usp")) });
  const metFooter = zie(controleerInformatie(m(pagina(`${D}/`, "home", leegFeiten(`${D}/`, "desktop", { tekst: "Welkom. Retourbeleid" }), null), pagina(`${D}/vijg`, "pdp", footerAlleen.feiten.desktop!, null)), shop));
  assert(!metFooter.bewijs.some((b) => b.signaal === "retour"), "een retourlink buiten het hoofdgedeelte (footer) telt niet als retourbelofte");
  const lpZonderSocial = zie(controleerInformatie(m(pagina(`${D}/offerte`, "lp", lpF("desktop", {
    elementen: [el("E1", ["cta"], "Vraag een offerte aan", { breedte: 300, hoogte: 52, contrast: 6 }), el("E3", ["vinklijst"], "Gratis advies"), el("E4", ["vinklijst"], "Binnen 2 werkdagen reactie"), el("E5", ["vinklijst"], "15 jaar ervaring")],
    telLink: "tel:0200000000", h1: "Zonnepanelen offerte", tekst: "Zonnepanelen offerte", formulieren: [],
  }), null)), { ...lead, advertentieKoppen: ["Zonnepanelen offerte aanvragen"] }));
  assert(lpZonderSocial.score === "voldoende" && (lpZonderSocial.vereist ?? []).includes("social_proof"), `LP zonder social proof: niet Goed, social proof is een vaste eis (${lpZonderSocial.score})`);
  // (3) Een viewport die niet laadde is geen gebrek van de site.
  const alleenDesktopForm = zie(controleerFrictie(m(pagina(`${D}/offerte`, "lp", lpF("desktop", { formulieren: [{ velden: 7, verplicht: 7, y: 400, elementId: "E9" }] }), null)), lead));
  assert(alleenDesktopForm.score === "voldoende" && (alleenDesktopForm.opmerkingen ?? []).some((o) => /Mobiel niet gemeten/.test(o)), `#3 één echte afwijking en mobiel niet geladen: Voldoende, niet Onvoldoende (${alleenDesktopForm.score})`);
  const alleenDesktopGoed = zie(controleerFrictie(m(pagina(`${D}/offerte`, "lp", lpF("desktop"), null)), lead));
  assert(alleenDesktopGoed.score === "voldoende", `#3 desktop in orde, mobiel niet geladen: Voldoende (kan niet Goed) (${alleenDesktopGoed.score})`);
  const veelItems = { ...homeD, zoekveld: null, nav: { ...homeD.nav, topItems: 15 } };
  const navZonderMobiel = zie(controleerNavigatie(m(pagina("https://www.demo-winkel.example/", "home", veelItems, null)), shop));
  assert(navZonderMobiel.score === "voldoende" && (navZonderMobiel.opmerkingen ?? []).some((o) => /Mobiel niet gemeten/.test(o)), `#1 twee echte afwijkingen en mobiel niet geladen: Voldoende (${navZonderMobiel.score})`);
  // Het eindadres hoort bij de gemeten pagina: sinds 18 december 2026 telt ook het adres na een doorverwijzing (apex/www).
  const plpElders = pagina("https://www.demo-winkel.example/verborgen-categorie", "plp", { ...plpD, url: "https://www.demo-winkel.example/verborgen-categorie", eindUrl: "https://www.demo-winkel.example/verborgen-categorie" }, null);
  const navPlpElders = zie(controleerNavigatie(m(pagina("https://www.demo-winkel.example/", "home", homeD, homeM), plpElders, pagina("https://www.demo-winkel.example/vijgenboom-120", "pdp", pdpD, null)), shop));
  assert(navPlpElders.score === "goed" && (navPlpElders.opmerkingen ?? []).some((o) => /klikdiepte/.test(o)), `#1 categoriepagina niet in het menu: kanttekening, geen afwijking (${navPlpElders.score})`);
  const plpZonderMobiel = zie(controleerPlp(m(pagina(`${D}/planten`, "plp", plpD, null)), shop));
  assert(plpZonderMobiel.score === "voldoende" && !/maar: .*mobiel niet gemeten/.test(plpZonderMobiel.toelichting) && (plpZonderMobiel.opmerkingen ?? []).some((o) => /Mobiel niet gemeten/.test(o)), "#6 mobiel niet geladen: opmerking, geen gebrek");
  // (15) De telling en een PLP zonder herkende tegels.
  assert(productAantal("Resultaten 1 - 12 van 14") === 14 && productAantal("1.234 producten") === 1234 && productAantal("Showing 1–24 of 310 results") === 310 && productAantal(null) === 0, "productAantal: het grootste getal, niet alle cijfers aan elkaar");
  const kleinePlp = zie(controleerPlp(m(pagina(`${D}/planten`, "plp", { ...plpD, filters: null, sorteren: null, productTelling: "Resultaten 1 - 12 van 14", tegels: { ...plpD.tegels!, aantal: 12, metPrijs: 12 } }, null)), shop));
  assert(kleinePlp.score === "voldoende", `14 producten zonder filters en sorteren: Voldoende, geen 11214 (${kleinePlp.score})`);
  const itemList = zie(controleerPlp(m(pagina(`${D}/planten`, "plp", { ...plpD, tegels: null }, null)), shop));
  assert(itemList.score === "niet_beoordeeld", `PLP zonder herkende tegels: Niet beoordeeld, niet "geen prijzen" (${itemList.score})`);

  console.log("invariant: Goed alleen met bewijs voor elk vereist signaal:");
  const goede = alle.filter((o) => o.score === "goed");
  assert(goede.length >= 8, `er zijn Goed-oordelen om te toetsen (${goede.length})`);
  for (const o of goede) {
    const ok = (o.vereist ?? []).length > 0 && (o.vereist ?? []).every((v) => o.bewijs.some((b) => b.signaal === v && b.citaat.trim().length > 0));
    assert(ok, `#${o.punt} Goed heeft bewijs voor ${JSON.stringify(o.vereist)}`);
  }
  // Een fixture die het bewijs voor de menuknop weglaat (geen element bij het id): nooit Goed.
  const zonderBewijs = controleerNavigatie(m(pagina("https://www.demo-winkel.example/", "home", homeD, { ...homeM, menuknop: { zichtbaar: true, y: 10, elementId: "E999" } })), lead);
  assert(zonderBewijs.score !== "goed", `menuknop zonder element: geen Goed (${zonderBewijs.score})`);

  console.log("invariant: renderer onbeschikbaar of niets gemeten:");
  const { resultaat } = await voerWebsiteAuditUit({
    datum: "2026-12-17", start: { hoofddomein: "winkel.example", homepage: `${D}/`, landingspaginas: [`${D}/offerte`], reden: null },
    concurrentUrls: ["https://concurrent-a.example/", "https://concurrent-b.example/"], kenmerken: shop, duursteProduct: null,
  }, { renderer: onbeschikbareRenderer("geen chromium"), haalRobots: async () => ALLES_TOEGESTAAN, wacht: async () => {} });
  for (const [p, o] of Object.entries(resultaat.oordelen)) {
    assert(o.score === "niet_beoordeeld", `#${p} Niet beoordeeld zonder renderer (${o.score})`);
  }
  assert(resultaat.paginas.every((p) => p.status === "niet_leesbaar" && p.reden === "renderer_onbeschikbaar"), "elke pagina staat als niet leesbaar met de reden");
  const v = vasteControles({ paginas: [] }, shop);
  assert(Object.values(v).every((o) => o.score === "niet_beoordeeld" || o.score === "niet_van_toepassing"), "lege meting: geen enkel oordeel");
  assert(Object.values(allesNietBeoordeeld("x")).length === 8, "allesNietBeoordeeld dekt de acht punten");

  console.log("audit: concurrent op het eigen domein, Crawl-delay per site, robots.txt per origin naar de renderer:");
  {
    const wachttijden: number[] = [];
    const robotsGevraagd: string[] = [];
    const nep = nepRenderer({ [`${D}/`]: leegFeiten(`${D}/`, "desktop", { tekst: "Welkom" }), "https://www.concurrent-a.example/": leegFeiten("https://www.concurrent-a.example/", "desktop", { tekst: "Welkom" }) });
    const run = await voerWebsiteAuditUit({
      datum: "2026-12-17", start: { hoofddomein: "winkel.example", homepage: `${D}/`, landingspaginas: [], reden: null },
      concurrentUrls: ["https://www.concurrent-a.example/", "https://shop.winkel.example/"], kenmerken: lead, duursteProduct: null,
    }, {
      renderer: nep, wacht: async (ms) => { wachttijden.push(ms); },
      haalRobots: async (origin) => { robotsGevraagd.push(origin); return origin.includes("concurrent-a") ? { ...ALLES_TOEGESTAAN, crawlDelayS: 3 } : ALLES_TOEGESTAAN; },
    });
    assert(wachttijden.at(-1) === 3000 && wachttijden[0] === 1000, `de pauze vóór de concurrent volgt zijn eigen Crawl-delay (${JSON.stringify(wachttijden)})`);
    assert(nep.verzoeken.every((v) => typeof v.robotsVoor === "function"), "de renderer krijgt robots.txt per origin mee (voor een doorverwijzing naar www of een subdomein)");
    assert(!nep.verzoeken.some((v) => v.url.includes("shop.winkel.example")), "een concurrent op het domein van de klant wordt niet geopend");
    const t7 = run.resultaat.oordelen[7].toelichting;
    assert(t7.includes(NIET_LEESBAAR_TEKST.eigen_domein) && !t7.includes(NIET_LEESBAAR_TEKST.onveilig_adres), `en #7 noemt de eigen reden, niet 'onveilig adres' (${t7})`);
  }

  console.log("de demo-meting:");
  const demoRun = await voerWebsiteAuditUit({
    datum: "2026-12-17", start: { hoofddomein: "demo-winkel.example", homepage: "https://www.demo-winkel.example/", landingspaginas: ["https://www.demo-winkel.example/planten"], reden: null },
    concurrentUrls: [], kenmerken: { ...shop, feedPrijs: 49.95 }, duursteProduct: "Vijgenboom 120 cm",
  }, { renderer: nepRenderer(demo), haalRobots: async () => ALLES_TOEGESTAAN, wacht: async () => {} });
  const typen = demoRun.resultaat.paginas.map((p) => p.type);
  assert(typen.includes("home") && typen.includes("plp") && typen.includes("pdp"), `home, PLP (uit de LP) en PDP (uit de tegel) gemeten: ${[...new Set(typen)].join(", ")}`);
  assert(demoRun.resultaat.oordelen[7].score === "niet_beoordeeld" && /concurrent/.test(demoRun.resultaat.oordelen[7].toelichting), "#7 zonder concurrenten: Niet beoordeeld met de reden");
  assert(["goed", "voldoende"].includes(demoRun.resultaat.oordelen[1].score), "demo: navigatie beoordeeld");

  if (failed > 0) { console.error(`\n${failed} gefaald`); process.exit(1); }
  console.log("\nAlle website-controle-tests groen.");
}

void main();
