// Test: de lezers die de maandroute tot 16 december 2026 niet aanriep (plaatsingen, RSA-assets, apparaten per campagne,
// feedkoppeling), hun blokken in de stapprompts, hun feiten op het blad en de remarketingdetector met de feedkoppeling.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__bronnen_blokken_test.ts
//
// Op de oude code faalt elk blok hieronder: er was geen blokfunctie, het blad kende geen niveau plaatsing of asset (een
// zin met de kosten van een plaatsing ging als "getal buiten het blad" weg), de apparaten per campagne kwamen niet op het
// blad, en de remarketingdetector zei "of de campagne dynamisch is ... staat niet in de data" (jury 12 december 2026)
// terwijl shopping_merchant_id in de campagnestand staat. Namen en bedragen verzonnen.

import { bouwFeitenblad } from "./feitenblad";
import { apparatenPerCampagneSectie, feedKoppelingSectie, MAX_PLAATSINGEN_IN_BLOK, plaatsingenSectie, rsaAssetsSectie } from "./bronnen-blokken";
import { toetsTekst } from "./cijferpoort";
import { diagnoseRemarketing, REMARKETING_VRAAG_FEED, REMARKETING_VRAAG_GEEN_FEED, REMARKETING_VRAAG_MATCHRATE } from "./detectoren-blok-c";
import { feedKoppelingUit } from "./bronnen-laden";
import { MIN_CONVERSIES_PER_SEGMENT } from "@/lib/analysis/maand-segmenten";
import { campagneStrategieen, type CampagneStrategie } from "@/lib/analysis/actiepoort";
import { ALFA, BETA, lfInvoer, blokCMeta, lfBlokCInvoer, REMARKETING } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

type R = Record<string, unknown>;
const FOCUS = "2026-11";

// ── Plaatsingen (stap 12) ────────────────────────────────────────────────────

const plaatsingen: R[] = [
  // Twintig plaatsingen met kosten in november; de duurste zonder conversies.
  ...Array.from({ length: 20 }, (_, i) => ({
    month: "2026-11-01", campaign_id: "1", campaign_name: ALFA, placement: `site${i + 1}.example`, display_name: `Site ${i + 1}`, placement_type: "WEBSITE",
    cost: 100 - i, clicks: 10, impressions: 1000, conversions: i === 0 ? 0 : i % 4 === 0 ? 0 : 1, conversions_value: 0, metrics_complete: true,
  })),
  // Dezelfde plaatsing in een tweede campagne: één plaatsing op het blad en in het blok.
  { month: "2026-11-01", campaign_id: "2", campaign_name: BETA, placement: "site1.example", display_name: "Site 1", placement_type: "WEBSITE", cost: 12.4, clicks: 2, impressions: 300, conversions: 0, metrics_complete: true },
  // Een PMax-plaatsing: alleen vertoningen (Google geeft geen kosten per plaatsing); een kostenwaarde mag niet meetellen.
  { month: "2026-11-01", campaign_id: "3", campaign_name: "PMax Alfa", placement: "app.voorbeeld", display_name: "Voorbeeld App", placement_type: "MOBILE_APPLICATION", cost: 55, clicks: 3, impressions: 98765, conversions: 0, metrics_complete: false, source: "pmax" },
  // Oktober: hoort niet in het blok van november.
  { month: "2026-10-01", campaign_id: "1", campaign_name: ALFA, placement: "oktober.example", display_name: "Alleen Oktober", placement_type: "WEBSITE", cost: 999, clicks: 1, impressions: 10, conversions: 0, metrics_complete: true },
];
const pBlok = plaatsingenSectie(plaatsingen, FOCUS);
check("plaatsingen: de duurste plaatsing bij naam, over de campagnes opgeteld (100 + 12,40)", /"Site 1" \(WEBSITE\), campagnes "Campagne Alfa \[TOF\]", "Campagne Beta \[BOF\]": kosten 112,40/.test(pBlok), pBlok);
check("plaatsingen: hoogstens 15 bij naam, de rest als staart met aantal en totaal",
  (pBlok.match(/^- "Site /gm) ?? []).length === MAX_PLAATSINGEN_IN_BLOK && /Buiten deze lijst: 5 plaatsingen met samen kosten 415,00 en 4,00 conversies\./.test(pBlok), pBlok);
check("plaatsingen: de plaatsingen met kosten en 0 conversies geteld", /Plaatsingen met kosten en 0 conversies: 5, samen kosten 472,40\./.test(pBlok), pBlok);
check("plaatsingen: PMax apart, alleen vertoningen, geen kosten", /PMax-plaatsingen .*: 1; de meeste vertoningen: "Voorbeeld App" 98\.765 vertoningen\./.test(pBlok) && !/"Voorbeeld App".*kosten/.test(pBlok), pBlok);
check("plaatsingen: alleen de focusmaand", !/Alleen Oktober/.test(pBlok));
check("plaatsingen: afgekapt staat er hardop", /LET OP: de lezer van ads_video_placements stopte op zijn plafond/.test(plaatsingenSectie(plaatsingen, FOCUS, { afgekapt: true })));
check("plaatsingen: zonder rijen en zonder bekende campagnetypes geen stellige uitspraak", /Geen plaatsingsrijen in de database/.test(plaatsingenSectie([], FOCUS)) && !/er is geen video/.test(plaatsingenSectie([], FOCUS)));

// Review 16 december 2026, punt 2: ads_video_placements kent alleen VIDEO, DEMAND_GEN en PMax (detail_placement_view in
// lib/api/google-ads.ts); Display wordt per plaatsing niet gesynct. Het blok beloofde "video, Display, Demand Gen en PMax"
// en schreef bij een klant met alleen Display "er is geen video-, Display-, Demand Gen- of PMax-campagne".
const alleenDisplay = new Map([["Display Prospectie", "DISPLAY"], ["Zoeken Merk", "SEARCH"]]);
const dBlokLeeg = plaatsingenSectie([], FOCUS, { campagneTypes: alleenDisplay });
check("plaatsingen: de kop belooft geen Display", !/Display/.test(pBlok.split("\n")[1]), pBlok.split("\n")[1]);
check("plaatsingen: bij Display-campagnes staat er dat hun plaatsingen niet gesynct worden, met naam",
  /Display-plaatsingen worden NIET gesynct: van de Display-campagnes "Display Prospectie"/.test(dBlokLeeg) && !/geen video-, Display-/.test(dBlokLeeg), dBlokLeeg);
check("plaatsingen: zonder Display-campagne ook de vaste zin dat Display niet gesynct wordt", /Display-plaatsingen worden niet gesynct/.test(pBlok));
check("plaatsingen: geen video/PMax-campagne en geen rijen: geen lek te zoeken (types bekend)", /geen video-, Demand Gen- of PMax-campagne: er is hier geen plaatsingenlek te zoeken/.test(dBlokLeeg), dBlokLeeg);

// Punt 4: een leesfout of een nog niet gevulde tabel is "onbekend", geen "er is geen campagne".
const metVideo = new Map([["YouTube Bereik", "VIDEO"], ["PMax Alles", "PERFORMANCE_MAX"]]);
const pFout = plaatsingenSectie([], FOCUS, { leesfout: true, campagneTypes: metVideo });
check("plaatsingen: een leesfout zegt NIET GELEZEN en onbekend, niet 'er is geen'", /NIET GELEZEN/.test(pFout) && /onbekend/.test(pFout) && !/er is geen|Geen plaatsingen gesynct/.test(pFout), pFout);
const nietGevuld = plaatsingenSectie([], FOCUS, { campagneTypes: metVideo });
check("plaatsingen: wel video/PMax-campagnes maar geen rijen: ONBEKEND, niet 'geen lek'", /Er zijn video-, Demand Gen- of PMax-campagnes \("PMax Alles", "YouTube Bereik"\), maar er staan geen plaatsingsrijen/.test(nietGevuld) && /ONBEKEND/.test(nietGevuld), nietGevuld);
const rsaFout = rsaAssetsSectie([], FOCUS, { leesfout: true });
check("RSA: een leesfout is onbekend, niet 'geen responsive zoekadvertenties'", /NIET GELEZEN/.test(rsaFout) && !/geen responsive zoekadvertenties/.test(rsaFout), rsaFout);
const rsaNietGevuld = rsaAssetsSectie([], FOCUS, { campagneTypes: alleenDisplay });
check("RSA: wel zoekcampagnes maar geen assets: ONBEKEND", /Er zijn zoekcampagnes \("Zoeken Merk"\).*ONBEKEND/.test(rsaNietGevuld), rsaNietGevuld);
check("apparaten per campagne: een leesfout is onbekend", /NIET GELEZEN/.test(apparatenPerCampagneSectie([], FOCUS, { leesfout: true })));

// Punt 8: twee plaatsingen met dezelfde titel (verschillende id's) zijn op het blad één rij; in het blok ook.
const zelfdeTitel: R[] = [
  { month: "2026-11-01", campaign_name: ALFA, placement: "vid-a", display_name: "Zelfde Titel", placement_type: "YOUTUBE_VIDEO", cost: 10, clicks: 1, impressions: 100, conversions: 0, metrics_complete: true },
  { month: "2026-11-01", campaign_name: ALFA, placement: "vid-b", display_name: "Zelfde Titel", placement_type: "YOUTUBE_VIDEO", cost: 15, clicks: 1, impressions: 100, conversions: 0, metrics_complete: true },
];
const ztBlok = plaatsingenSectie(zelfdeTitel, FOCUS);
check("plaatsingen: dezelfde titel is één regel met de som, zoals op het blad", (ztBlok.match(/^- "Zelfde Titel"/gm) ?? []).length === 1 && /"Zelfde Titel" \(YOUTUBE_VIDEO\), campagnes "Campagne Alfa \[TOF\]": kosten 25,00/.test(ztBlok), ztBlok);
const ztBlad = bouwFeitenblad(lfInvoer({ plaatsingen: zelfdeTitel }));
check("plaatsingen: de som uit het blok gaat door de cijferpoort", toetsTekst(`De plaatsing "Zelfde Titel" kostte in november US$ 25,00.`, ztBlad).zinnen[0]?.uitkomst === "goed");

// Punt 8b: alleen PMax in de focusmaand, video in een eerdere maand: in de focusmaand geen feit "kosten 0".
const gemengd: R[] = [
  { month: "2026-10-01", campaign_name: ALFA, placement: "kanaal-y", display_name: "Kanaal Y", placement_type: "YOUTUBE_CHANNEL", cost: 30, clicks: 3, impressions: 500, conversions: 1, metrics_complete: true },
  { month: "2026-11-01", campaign_name: "PMax Alfa", placement: "kanaal-y", display_name: "Kanaal Y", placement_type: "YOUTUBE_CHANNEL", cost: 0, clicks: 0, impressions: 4000, conversions: 0, metrics_complete: false },
];
const gBlad = bouwFeitenblad(lfInvoer({ plaatsingen: gemengd }));
const gFeit = (periode: string, metriek: string) => gBlad.feiten.find((f) => f.niveau === "plaatsing" && f.naam === "Kanaal Y" && f.metriek === metriek && f.relatie === "waarde" && f.periode === periode);
check("blad: een plaatsing die in de focusmaand alleen PMax is, heeft daar geen kostenfeit", !gFeit(FOCUS, "kosten") && gFeit(FOCUS, "vertoningen")?.waarde === 4000);
check("blad: in de maand met video blijven de kosten een feit", gFeit("2026-10", "kosten")?.waarde === 30);

// ── RSA-assets (stap 8) ──────────────────────────────────────────────────────

const assets: R[] = [
  { month: "2026-11-01", campaign_name: ALFA, ad_id: "a1", asset_id: "h1", field_type: "HEADLINE", asset_text: "Leren banken op maat", performance_label: "BEST", impressions: 5000, clicks: 200, conversions: 4, cost: 300 },
  { month: "2026-11-01", campaign_name: ALFA, ad_id: "a2", asset_id: "h1", field_type: "HEADLINE", asset_text: "Leren banken op maat", performance_label: "GOOD", impressions: 1000, clicks: 50, conversions: 1, cost: 75.5 },
  { month: "2026-11-01", campaign_name: ALFA, ad_id: "a1", asset_id: "h2", field_type: "HEADLINE", asset_text: "Gratis bezorging in heel Nederland", performance_label: "LOW", impressions: 4000, clicks: 20, conversions: 0, cost: 120 },
  { month: "2026-11-01", campaign_name: BETA, ad_id: "b1", asset_id: "d1", field_type: "DESCRIPTION", asset_text: "Bekijk onze collectie en kom langs in de showroom.", performance_label: "LEARNING", impressions: 800, clicks: 5, conversions: 0, cost: 10 },
  { month: "2026-10-01", campaign_name: ALFA, ad_id: "a1", asset_id: "h9", field_type: "HEADLINE", asset_text: "Alleen in oktober", performance_label: "LOW", impressions: 9, clicks: 0, conversions: 0, cost: 1 },
];
const aBlok = rsaAssetsSectie(assets, FOCUS, { max: 1 });
check("RSA: labels geteld per asset in een advertentie", /Label van Google per asset in een advertentie: BEST 1, GOOD 1, LOW 1, LEARNING 1\./.test(aBlok), aBlok);
check("RSA: dezelfde kop in twee advertenties van één campagne is één asset (kosten 375,50)", /"Leren banken op maat" \(kop, campagne "Campagne Alfa \[TOF\]", 2 advertenties; label BEST 1x, GOOD 1x\): vertoningen 6\.000, klikken 250, kosten 375,50/.test(aBlok), aBlok);
check("RSA: de assets met label LOW bij naam", /Assets met label LOW \(1 van 1, op vertoningen\):\n- "Gratis bezorging in heel Nederland"/.test(aBlok), aBlok);
check("RSA: de staart als aantal, met waarom er geen kostentotaal is", /Buiten deze lijsten: 1 koppen en beschrijvingen\. Geen kostentotaal/.test(aBlok), aBlok);
check("RSA: alleen de focusmaand", !/Alleen in oktober/.test(aBlok));

// ── Apparaten per campagne (stap 10) ─────────────────────────────────────────

const apparatenCampagne: R[] = [
  { month: "2026-11-01", level: "campaign", campaign_name: ALFA, device: "MOBILE", cost: 600, conversions: 3, conversions_value: 900 },
  { month: "2026-11-01", level: "campaign", campaign_name: ALFA, device: "DESKTOP", cost: 400, conversions: 5, conversions_value: 2000 },
  { month: "2026-11-01", level: "campaign", campaign_name: BETA, device: "MOBILE", cost: 50, conversions: 0, conversions_value: 0 },
  { month: "2026-11-01", level: "account", campaign_name: null, device: "MOBILE", cost: 99999, conversions: 1 },
];
const dBlok = apparatenPerCampagneSectie(apparatenCampagne, FOCUS, { max: 1 });
check("apparaten per campagne: per apparaat kosten, aandeel, conversies en CPA", /- "Campagne Alfa \[TOF\]" \(kosten 1\.000,00\): MOBILE kosten 600,00 \(60,0%\), 3,00 conversies, CPA 200,00, te weinig voor advies; DESKTOP kosten 400,00 \(40,0%\), 5,00 conversies, CPA 80,00, te weinig voor advies/.test(dBlok), dBlok);
check("apparaten per campagne: de staart met aantal en totaal", /Buiten deze lijst: 1 campagnes met samen kosten 50,00 en 0,00 conversies\./.test(dBlok), dBlok);
check("apparaten per campagne: een accountrij telt niet mee", !/99\.999/.test(dBlok));

// Punt 5: de drempel is MIN_CONVERSIES_PER_SEGMENT (één constante met het accountblok), en het oordeel staat per
// apparaat in het blok (de som over het venster stond er niet, het model kon de drempel niet toetsen).
const venster: R[] = [
  ...apparatenCampagne,
  { month: "2026-09-01", level: "campaign", campaign_name: ALFA, device: "DESKTOP", cost: 2000, conversions: MIN_CONVERSIES_PER_SEGMENT - 5, conversions_value: 0 },
  { month: "2026-12-01", level: "campaign", campaign_name: ALFA, device: "MOBILE", cost: 2000, conversions: 500, conversions_value: 0 },
];
const vBlok = apparatenPerCampagneSectie(venster, FOCUS);
check("apparaten per campagne: oordeel per apparaat over het venster t/m de focusmaand (niet erna)",
  /DESKTOP kosten 400,00 \(40,0%\), 5,00 conversies, CPA 80,00, advies toegestaan/.test(vBlok) && /MOBILE kosten 600,00 \(60,0%\), 3,00 conversies, CPA 200,00, te weinig voor advies/.test(vBlok), vBlok);
check("apparaten per campagne: de drempel uit de gedeelde constante, met het aantal maanden", new RegExp(`minstens ${MIN_CONVERSIES_PER_SEGMENT} conversies .* over de 2 maanden van het venster`).test(vBlok) && !/drempel 30 per apparaat over het venster\)/.test(vBlok), vBlok);

// ── Feedkoppeling (stap 9) ───────────────────────────────────────────────────

const feed = feedKoppelingUit([
  { campaign_id: "1", campaign_name: REMARKETING, campaign_type: "DISPLAY", shopping_merchant_id: "123456" },
  { campaign_id: "2", campaign_name: "Display Prospectie", campaign_type: "DISPLAY", shopping_merchant_id: null },
  { campaign_id: "3", campaign_name: "Shopping Alles", campaign_type: "SHOPPING", shopping_merchant_id: "123456" },
  { campaign_id: "4", campaign_name: "Search Merk", campaign_type: "SEARCH", shopping_merchant_id: "0" },
]);
const fBlok = feedKoppelingSectie(feed);
check("feed: dynamisch bij naam, zonder feed bij naam, Shopping geteld",
  /Dynamisch \(productfeed gekoppeld\): "Remarketing Nu #2 \(DISPLAY\)"\./.test(fBlok) && /ZONDER productfeed \(niet dynamisch\): "Display Prospectie \(DISPLAY\)"\./.test(fBlok) && /Shopping en Performance Max: 1 van 1/.test(fBlok) && !/Search Merk/.test(fBlok), fBlok);
check("feed: 'staat in de data' voor de campagnes in de stand, alleen de match rate niet", /Voor de campagnes in deze stand staat hiermee in de data of ze dynamisch zijn/.test(fBlok) && /match rate .* staat NIET in de data/.test(fBlok));
// Punt 6: een campagne die niet in de stand staat (gepauzeerd na de focusmaand) is onbekend; video zonder feed geen oordeel.
check("feed: een campagne buiten de stand is onbekend, als vraag", /een campagne die hier niet staat .* is onbekend, stel dat als vraag/.test(fBlok), fBlok);
const metVideoFeed = feedKoppelingSectie(feedKoppelingUit([
  { campaign_id: "5", campaign_name: "YouTube Bereik", campaign_type: "VIDEO", shopping_merchant_id: null },
  { campaign_id: "2", campaign_name: "Display Prospectie", campaign_type: "DISPLAY", shopping_merchant_id: null },
]));
check("feed: video zonder feed staat niet als 'niet dynamisch' (geen feedadvies voor video)", !/YouTube Bereik/.test(metVideoFeed) && /Video: 0 van 1 met een gekoppelde productfeed \(bij video is zonder feed gewoon/.test(metVideoFeed) && /ZONDER productfeed \(niet dynamisch\): "Display Prospectie \(DISPLAY\)"/.test(metVideoFeed), metVideoFeed);
check("feed niet gelezen: onbekend, nooit 'geen feed'", /onbekend/.test(feedKoppelingSectie(null)) && !/ZONDER productfeed/.test(feedKoppelingSectie(null)));

// ── Het blad: plaatsing, asset en apparaat per campagne ─────────────────────

const blad = bouwFeitenblad(lfInvoer({ plaatsingen, rsaAssets: assets, apparaten: [...(lfInvoer().apparaten ?? []), ...apparatenCampagne.filter((r) => r.level === "campaign")] }));
const feit = (niveau: string, naam: string, metriek: string, campagne?: string) => blad.feiten.find((f) => f.niveau === niveau && f.naam === naam && f.metriek === metriek && f.relatie === "waarde" && f.periode === FOCUS && (campagne === undefined ? !f.campagne : f.campagne === campagne));
check("blad: een plaatsing is een feit (kosten over de campagnes, PL-id)", Math.abs((feit("plaatsing", "Site 1", "kosten")?.waarde ?? 0) - 112.4) < 1e-9 && /^PL\d+$/.test(feit("plaatsing", "Site 1", "kosten")?.id ?? ""), String(feit("plaatsing", "Site 1", "kosten")?.waarde));
check("blad: een PMax-plaatsing heeft alleen vertoningen, geen kosten", feit("plaatsing", "Voorbeeld App", "vertoningen")?.waarde === 98765 && !blad.feiten.some((f) => f.niveau === "plaatsing" && f.naam === "Voorbeeld App" && f.metriek !== "vertoningen"));
check("blad: een asset per tekst en campagne, zonder conversiewaarde of ROAS", Math.abs((feit("asset", "Leren banken op maat", "kosten", ALFA)?.waarde ?? 0) - 375.5) < 1e-9 && !blad.feiten.some((f) => f.niveau === "asset" && (f.metriek === "roas" || f.metriek === "waarde")));
check("blad: apparaat per campagne met de campagne erbij", feit("apparaat", "MOBILE", "kosten", ALFA)?.waarde === 600 && feit("apparaat", "DESKTOP", "cpa", ALFA)?.waarde === 80);
const accountMobiel = bouwFeitenblad(lfInvoer()).feiten.find((f) => f.niveau === "apparaat" && f.naam === "MOBILE" && f.metriek === "kosten" && f.relatie === "waarde" && f.periode === FOCUS && !f.campagne)?.waarde;
check("blad: het account-apparaat telt de campagnerijen niet dubbel", accountMobiel !== undefined && feit("apparaat", "MOBILE", "kosten")?.waarde === accountMobiel, `${accountMobiel} tegen ${feit("apparaat", "MOBILE", "kosten")?.waarde}`);
check("blad: de invarianten blijven heel", blad.inconsistenties.length === 0, blad.inconsistenties.join(" | "));

// Punt 7: een RSA-kop of plaatsing met de naam van een advertentiegroep mag die advertentiegroep niet overschrijven in het
// register van entiteiten (rangordeFout en herstelGetal lezen het niveau van de naam).
const botsBlad = bouwFeitenblad(lfInvoer({
  advertentiegroepen: [{ month: "2026-11-01", campaign_name: ALFA, ad_group_name: "Leren Banken", cost: 200, conversions: 4, conversions_value: 800, clicks: 40, impressions: 2000 }],
  rsaAssets: [{ month: "2026-11-01", campaign_name: ALFA, ad_id: "a1", asset_id: "h1", field_type: "HEADLINE", asset_text: "Leren Banken", performance_label: "GOOD", impressions: 100, clicks: 5, conversions: 0, cost: 7 }],
  plaatsingen: [{ month: "2026-11-01", campaign_name: ALFA, placement: "x", display_name: ALFA, cost: 3, clicks: 1, impressions: 10, conversions: 0, metrics_complete: true }],
}));
check("register: een advertentiegroep wint van een RSA-kop met dezelfde naam", botsBlad.register.entiteiten.get("Leren Banken") === "advertentiegroep", String(botsBlad.register.entiteiten.get("Leren Banken")));
check("register: een campagne wint van een plaatsing met dezelfde naam", botsBlad.register.entiteiten.get(ALFA) === "campagne", String(botsBlad.register.entiteiten.get(ALFA)));

// De cijferpoort kent de getallen van de blokken: een juiste zin blijft, een verzonnen bedrag niet.
const goed = toetsTekst(`De plaatsing "Site 1" kostte in november US$ 112,40.`, blad);
check("poort: het bedrag van een plaatsing uit het blok gaat door", goed.zinnen[0]?.uitkomst === "goed", JSON.stringify(goed.zinnen[0]));
const fout = toetsTekst(`De plaatsing "Site 1" kostte in november US$ 131,40.`, blad);
check("poort: een verzonnen bedrag bij een plaatsing gaat niet door", fout.zinnen[0]?.uitkomst !== "goed", JSON.stringify(fout.zinnen[0]));
const assetZin = toetsTekst(`De kop "Leren banken op maat" in ${ALFA} kostte in november US$ 375,50.`, blad);
check("poort: het bedrag van een asset uit het blok gaat door", assetZin.zinnen[0]?.uitkomst === "goed", JSON.stringify(assetZin.zinnen[0]));
const apparaatZin = toetsTekst(`In ${ALFA} had desktop in november een CPA van US$ 80,00.`, blad);
check("poort: de CPA van een apparaat in een campagne gaat door", apparaatZin.zinnen[0]?.uitkomst === "goed", JSON.stringify(apparaatZin.zinnen[0]));

// ── De remarketingdetector met de feedkoppeling (jury 12 december 2026) ────

const strategieen: CampagneStrategie[] = campagneStrategieen(blokCMeta(), [], FOCUS);
const rmBlad = bouwFeitenblad(lfBlokCInvoer());
const basis = { strategieen, metingRood: true, metingGroen: false, wanneer: "deze maand" };
const zonderFeed = diagnoseRemarketing(rmBlad, basis);
check("remarketing zonder feedstand: zoals voorheen een vraag", !!zonderFeed && /dynamisch is .* staan niet in de data/.test(zonderFeed.toelichting) && zonderFeed.gevolgen.vragen.includes(REMARKETING_VRAAG_FEED), zonderFeed?.toelichting);
const metFeed = diagnoseRemarketing(rmBlad, { ...basis, feed });
check("remarketing met feed: dynamisch staat in de data, niet meer 'staat niet in de data'",
  !!metFeed && /Dynamisch \(productfeed gekoppeld, uit de campagnestand\): "Remarketing Nu #2"/.test(metFeed.toelichting) && !/dynamisch is \(de productfeed gekoppeld\)/.test(metFeed.toelichting) && /match rate van de product-id's staat niet in de data/.test(metFeed.toelichting), metFeed?.toelichting);
check("remarketing met feed: alleen de vraag naar de match rate", !!metFeed && metFeed.gevolgen.vragen.includes(REMARKETING_VRAAG_MATCHRATE) && !metFeed.gevolgen.vragen.includes(REMARKETING_VRAAG_FEED));
const geenFeed = diagnoseRemarketing(rmBlad, { ...basis, feed: feedKoppelingUit([{ campaign_id: "1", campaign_name: REMARKETING, campaign_type: "DISPLAY", shopping_merchant_id: "" }]) });
check("remarketing zonder gekoppelde feed: niet dynamisch, met de vraag of dat bewust is", !!geenFeed && /Zonder productfeed \(niet dynamisch/.test(geenFeed.toelichting) && geenFeed.gevolgen.vragen.includes(REMARKETING_VRAAG_GEEN_FEED), geenFeed?.toelichting);
const andereCampagne = diagnoseRemarketing(rmBlad, { ...basis, feed: feedKoppelingUit([{ campaign_id: "9", campaign_name: "Iets anders", campaign_type: "DISPLAY", shopping_merchant_id: "1" }]) });
check("remarketing die de stand niet kent: onbekend, de oude vraag blijft", !!andereCampagne && /Niet in de campagnestand/.test(andereCampagne.toelichting) && andereCampagne.gevolgen.vragen.includes(REMARKETING_VRAAG_FEED), andereCampagne?.toelichting);

console.log(`${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
