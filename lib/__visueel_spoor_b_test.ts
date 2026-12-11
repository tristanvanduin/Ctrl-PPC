// Visuele ronde 11 december 2026, spoor B (tabellen en kaarten). Elke reparatie met een toets die op
// de oude code faalt: op de pure functie waar die er is, anders op de gerenderde markup
// (react-dom/server, geen browser) of op de bron. De kaarthoogte- en kaartoverloop-meting horen
// erbij, maar hebben een server met de nieuwe code nodig: die draait de orkestrator na de build.
// Draaien: tsx --tsconfig ./tsconfig.json lib/__visueel_spoor_b_test.ts

import "./__test_supabase_env"; // eerst: zie dat bestand
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { scrollHintStand } from "../components/ui/scrollhint";
import { Tabel } from "../components/dashboard/data-table";
import { ClientNotes, NotitiesNietGelezen } from "../components/dashboard/client-notes";
import { EERSTE_RIJEN, eersteRijen } from "../components/ui/disclosure";
import { isStil, splitsStil } from "../components/dashboard/stille-rijen";
import { heeftVerandering, redenGeenVerandering } from "../components/dashboard/campagne-verandering";
import type { CampagneRegel } from "./campagnes/campagne-periode";
import { ranglijstIndeling } from "../components/terminal/god-mode";
import { trajectKolommen } from "../components/dashboard/dgm-view";
import { SCHUIF_MAX, SCHUIF_MIN, SNELKNOPPEN, schuifPositie } from "../components/dashboard/budget-scenario";
import { scrollHintStandVerticaal } from "../components/ui/scrollhint";
import { VerdelingRegel } from "../components/dashboard/verdeling-regel";
import { TRECHTER_WAARDEKOLOM } from "../components/dashboard/overzicht-trechter";

let geslaagd = 0, gefaald = 0;
function check(label: string, voorwaarde: boolean, detail = ""): void {
  if (voorwaarde) { geslaagd += 1; return; }
  gefaald += 1;
  console.error(`  FAIL: ${label}${detail ? `\n        ${detail}` : ""}`);
}
const bron = (pad: string) => readFileSync(join(__dirname, "..", pad), "utf8");
const tekst = (html: string) => html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

console.log("B0a: scrollhint");
{
  check("past precies: geen hint", JSON.stringify(scrollHintStand({ scrollLeft: 0, scrollWidth: 800, clientWidth: 800 })) === '{"links":false,"rechts":false}');
  check("subpixel over: geen hint", !scrollHintStand({ scrollLeft: 0, scrollWidth: 801, clientWidth: 800 }).rechts);
  const begin = scrollHintStand({ scrollLeft: 0, scrollWidth: 1200, clientWidth: 800 });
  check("breder, aan het begin: rechts, niet links", begin.rechts && !begin.links);
  const midden = scrollHintStand({ scrollLeft: 200, scrollWidth: 1200, clientWidth: 800 });
  check("opgeschoven: beide kanten", midden.rechts && midden.links);
  const eind = scrollHintStand({ scrollLeft: 400, scrollWidth: 1200, clientWidth: 800 });
  check("aan het eind: alleen links", eind.links && !eind.rechts);
  const html = renderToStaticMarkup(createElement(Tabel, null, createElement("tbody", null)));
  check("Tabel: buitenlaag scrolt niet, binnenlaag wel (de hint blijft op zijn plek)",
    /^<div class="relative min-w-0 "[^>]*data-tabel=""><div class="relative overflow-x-auto"><table/.test(html), html);
  check("Tabel: op de server geen hint (markup gelijk tot er gemeten is)", !html.includes("data-scrollhint"));
}

console.log("B4: notities");
{
  const html = renderToStaticMarkup(createElement(ClientNotes, { clientId: "k1" }));
  check("voor de lezing: geen 'Laden...' als tekst", !tekst(html).includes("Laden"), tekst(html));
  check("voor de lezing: geen teller (0)", !tekst(html).includes("(0)"), tekst(html));
  check("voor de lezing: een skelet per kaart", (html.match(/data-notities="wacht"/g) ?? []).length === 2);
  const fout = renderToStaticMarkup(createElement(NotitiesNietGelezen, { stand: "fout", onOpnieuw: () => {} }));
  check("mislukt: melding met Opnieuw", /role="alert"/.test(fout) && tekst(fout).includes("Opnieuw"));
  const b = bron("components/dashboard/client-notes.tsx");
  check("de lezing zet een fout om in de stand 'fout' (niet stil leeg)", /if \(error\) return \{ stand: "fout", voor \}/.test(b) && /\.then\(\(r\) => \{ if \(!weg\) verwerk\(r\); \}\)/.test(b));
  check("ruimere voorsprong dan 200 px", /rootMargin: "100% 0px"/.test(b));
}

console.log("B1: lange naslaglijsten kort");
{
  const rij = Array.from({ length: 500 }, (_, i) => i);
  const dicht = eersteRijen(rij, EERSTE_RIJEN, false);
  check("500 regels: 20 open, 480 verborgen", EERSTE_RIJEN === 20 && dicht.zichtbaar.length === 20 && dicht.verborgen === 480);
  check("uitgeklapt: alles", eersteRijen(rij, EERSTE_RIJEN, true).zichtbaar.length === 500);
  check("korte lijst: niets verborgen", eersteRijen([1, 2], EERSTE_RIJEN, false).verborgen === 0);
  const st = bron("components/dashboard/search-terms-table.tsx");
  check("zoektermen, ad groups en producten tonen de ingekorte lijst",
    /\{termLijst\.zichtbaar\.map/.test(st) && /\{bleederLijst\.zichtbaar\.map/.test(st) && /\{productLijst\.zichtbaar\.map/.test(st)
      && (st.match(/<MeerKnop /g) ?? []).length === 3);
  check("het totaal en de teller blijven over alle zoektermen", /Totaal verspild \(\{sortedTerms\.length\}\)/.test(st) && /const totalWaste = terms\.reduce/.test(st));
  const bl = bron("components/dashboard/channel-bleeders-table.tsx");
  check("kanaal-bleeders: ingekort, totaal over alles", /\{zichtbaar\.map\(\(b\)/.test(bl) && /<MeerKnop /.test(bl) && /Totaal verspild \(\{bleeders\.length\}\)/.test(bl));
}

console.log("B2: campagnes zonder kosten dicht");
{
  check("stil: geen kosten, vertoningen of conversies", isStil({ spend: 0, impressions: 0, conversions: 0 }) && !isStil({ spend: 0, impressions: 5 }) && !isStil({ spend: 1 }) && !isStil({ spend: 0, conversions: 1 }));
  const rijen = [{ spend: 10, impressions: 100, n: "a" }, { spend: 0, impressions: 0, n: "b" }, { spend: 0, impressions: 0, n: "c" }];
  const dicht = splitsStil(rijen, false);
  check("dicht: alleen de actieve, twee stil", dicht.zichtbaar.map((r) => r.n).join() === "a" && dicht.stil === 2);
  check("open: alles, de volgorde blijft", splitsStil(rijen, true).zichtbaar.map((r) => r.n).join() === "a,b,c");
  const behoud = splitsStil(rijen, false, (r) => r.n === "c");
  check("een gestopte campagne blijft staan en telt niet als stil", behoud.zichtbaar.map((r) => r.n).join() === "a,c" && behoud.stil === 1);
  for (const [pad, n] of [["components/dashboard/campaign-table.tsx", 1], ["components/dashboard/channel-campaign-table.tsx", 1], ["components/dashboard/campaigns-per-channel.tsx", 1]] as const) {
    const b = bron(pad);
    check(`${pad}: ${n} tabel(len) met de knop`, (b.match(/<StilleRijenKnop /g) ?? []).length === n && (b.match(/getoond\.zichtbaar\.map/g) ?? []).length === n);
  }
  const ct = bron("components/dashboard/campaign-table.tsx");
  check("de totaalrij telt alle rijen (filtered en som), niet de getoonde",
    /<TotaalCel>Totaal \(\{filtered\.length\}\)<\/TotaalCel>/.test(ct) && !/Totaal \(\{getoond/.test(ct)
      && /data-cijfer="campagnes-totaal-kosten" data-kanaal="google">\{fmt\(som\.spend\)\}/.test(ct));
  const cpc = bron("components/dashboard/campaigns-per-channel.tsx");
  check("per kanaal: de gemerkte totaalrij blijft het kanaaltotaal (blok.nu.totaal)", /const tot = blok\.nu\.totaal;/.test(cpc) && /data-cijfer="campagnes-totaal-kosten" data-kanaal=\{blok\.kanaal\}>\{eur\(tot\.spend\)\}/.test(cpc));
}

console.log("B3: een lege kolom Verandering valt weg");
{
  const r = (x: Partial<CampagneRegel>): CampagneRegel => ({ sleutel: "s", naam: "n", spend: 1, conversions: 1, impressions: 1, clicks: 1, status: null, kosten: null, conversies: null, ...x });
  const streep = { pct: null, reden: "geen campagnegegevens vóór 11 okt 2025" };
  check("alleen strepen: geen verandering", !heeftVerandering([r({ kosten: streep, conversies: streep }), r({ kosten: streep, conversies: streep })]));
  check("een percentage: wel", heeftVerandering([r({ kosten: { pct: 0.1, reden: null } })]));
  check("nieuw of gestopt: wel", heeftVerandering([r({ status: "nieuw" })]) && heeftVerandering([r({ status: "gestopt" })]));
  check("de reden: die van de periodes als die er is", redenGeenVerandering([r({ kosten: streep })], "Periode-reden.") === "Periode-reden.");
  check("anders die van de cel", redenGeenVerandering([r({ kosten: streep })], null) === "Geen verandering per campagne: geen campagnegegevens vóór 11 okt 2025.");
  for (const pad of ["components/dashboard/campaign-table.tsx", "components/dashboard/channel-campaign-table.tsx", "components/dashboard/campaigns-per-channel.tsx"]) {
    const b = bron(pad);
    check(`${pad}: kolom, cel en totaalcel volgen toonVerandering`, !/\{metVergelijking && <(KolomKop|CampagneStatusCel|TotaalCel)/.test(b) && (b.match(/\{toonVerandering && </g) ?? []).length >= 3);
  }
}

console.log("B5: de verdelingsregel begint geen regel met een punt");
{
  const html = renderToStaticMarkup(createElement(VerdelingRegel, { delen: Array.from({ length: 6 }, (_, i) => ({ sleutel: `s${i}`, label: `S${i}`, aandeel: "1%", kleur: "#000" })), waarvan: "van de kosten" }));
  check("geen '·' tussen de delen of voor 'en N andere'", !html.includes("·") && /en 3 andere/.test(tekst(html)), tekst(html));
}

console.log("B6: maandkaarten en maandstrip");
{
  const b = bron("components/dashboard/monthly-overview.tsx");
  check("de strip schuift met scrollhint", /<ScrollVak className="flex gap-0\.5 pr-2">/.test(b) && !/<div className="flex gap-0\.5 overflow-x-auto">/.test(b));
  check("twee maandkaarten op twee kolommen", /=== 2 \? "md:grid-cols-2"/.test(b));
}

console.log("B7: sprintbord");
{
  const b = bron("components/insights/sprint-planning.tsx");
  check("leeg bord: één lege toestand, geen zes kaders", /if \(items\.length === 0\) \{[\s\S]{0,200}data-sprintbord-leeg/.test(b));
  check("gevuld bord: veegstrook met hint, 3 kolommen tussen lg en 2xl", /<ScrollVak className="px-5 py-4">/.test(b) && /lg:grid-cols-3 2xl:grid-cols-6/.test(b) && !/gridTemplateColumns: "repeat\(6/.test(b));
}

console.log("B8: bandbreedte en budgetschuif");
{
  const f = bron("components/dashboard/forecast-table.tsx");
  check("de bandbreedte is een regel in de kaart Jaarprognose, geen eigen kaart",
    /data-jaarprognose-kaart[\s\S]*data-bandbreedte[\s\S]*<\/div>\s*\{\/\* Het doel zelf, waar/.test(f) && !/grid grid-cols-1 sm:grid-cols-2 gap-4/.test(f));
  check("de snelknoppen beginnen bij de ondergrens van de as en eindigen bij de bovengrens", SNELKNOPPEN[0] === SCHUIF_MIN && SNELKNOPPEN[SNELKNOPPEN.length - 1] === SCHUIF_MAX);
  check("posities op het spoor", schuifPositie(SCHUIF_MIN) === 0 && Math.abs(schuifPositie(0) - 100 / 3) < 1e-9 && schuifPositie(SCHUIF_MAX) === 100 && schuifPositie(500) === 100);
  const bs = bron("components/dashboard/budget-scenario.tsx");
  check("de band ligt op het spoor (verticaal gecentreerd), niet top-0", /data-is-band=""\s*className="absolute top-1\/2/.test(bs) && !/absolute top-0 h-2 bg-green-200/.test(bs));
}

console.log("B9: maandtabellen zonder 'breed' op Maand");
{
  for (const pad of ["components/dashboard/forecast-table.tsx", "components/dashboard/channel-performance.tsx", "components/dashboard/dgm-view.tsx"]) {
    check(`${pad}: Maand zonder breed`, !/<KolomKop breed>Maand<\/KolomKop>/.test(bron(pad)));
  }
}

console.log("B10: trajecttegels vullen de breedte");
{
  check("kolommen volgen het aantal", trajectKolommen(3) === "sm:grid-cols-3" && trajectKolommen(2) === "sm:grid-cols-2" && trajectKolommen(5).includes("xl:grid-cols-5") && trajectKolommen(4).includes("xl:grid-cols-4") && trajectKolommen(1) === "");
  const d = bron("components/dashboard/dgm-view.tsx");
  check("het raster gebruikt trajectKolommen, niet vast vijf", /data-trajecttegels/.test(d) && !/grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">\s*\{conv\.annualTarget/.test(d));
  check("'Doel: 1.370' breekt niet in het getal", /<span className="whitespace-nowrap text-micro text-muted-foreground">\{doelNaam\}:/.test(d));
}

console.log("B11-B14: God View");
{
  const rij = (id: string, spend: number) => ({ clientId: id, name: id, agencyId: null, spend, conversions: 0, conversionValue: 0, roas: null });
  const negen = Array.from({ length: 9 }, (_, i) => rij(`k${i}`, 100 - i));
  const een = ranglijstIndeling(negen, [...negen].reverse(), 9);
  check("negen accounts: één ranglijst, geen dubbele", een.soort === "een" && een.rows.length === 9 && een.rows[0].spend === 100);
  const veel = Array.from({ length: 30 }, (_, i) => rij(`k${i}`, 100 - i));
  check("dertig accounts: Top en Bottom", ranglijstIndeling(veel.slice(0, 10), veel.slice(-10), 30).soort === "twee");
  const gm = bron("components/terminal/god-mode.tsx");
  check("B13: geen losse max-w per blok", !/className="max-w-3xl/.test(gm) && !/className="max-w-5xl/.test(bron("components/terminal/god-view-premium.tsx")));
  check("B12: kolomkoppen Account, Kosten, Conversies, ROAS met vaste breedtes, geen monospace", /RAUW_KOLOMMEN = "grid grid-cols-\[minmax\(0,1fr\)/.test(gm) && /role="columnheader">Account</.test(gm) && !/teller-waarde/.test(gm));
  const gp = bron("components/terminal/god-view-premium.tsx");
  check("B11: naast elkaar pas vanaf xl, cellen min-w-0", /grid grid-cols-1 gap-5 xl:grid-cols-2/.test(gp) && (gp.match(/<section className="min-w-0">/g) ?? []).length === 2);
  check("B14: de filterkeuze krimpt mee op een telefoon", (gp.match(/flex w-full min-w-0 items-center gap-1\.5/g) ?? []).length === 2 && (gp.match(/min-w-0 flex-1 rounded-md/g) ?? []).length === 2);
}

console.log("B15-B18: Bevindingen");
{
  const pq = bron("components/insights/proposal-queue.tsx");
  check("B15: knoppen onder de tekst op een telefoon", /flex flex-col gap-2 sm:flex-row sm:items-start" data-voorstel-rij/.test(pq));
  const kk = bron("components/dashboard/kanaalkaarten.tsx");
  check("B16: het kruisje zonder zichtbare woorden tot 2xl, wel voor een schermlezer (review #10)", /<X className="h-2\.5 w-2\.5" aria-hidden="true" \/><span className="sr-only 2xl:not-sr-only">alle kanalen<\/span>/.test(kk));
  check("B16: de woorden niet meer hidden (geen naam voor een schermlezer)", !/hidden 2xl:inline">alle kanalen/.test(kk));
  const tb = bron("components/insights/tasks-block.tsx");
  check("B17: de badge in de knop, niet absoluut op de hoek", !/absolute -top-1 -right-1/.test(tb) && (tb.match(/data-taakbadge/g) ?? []).length === 2);
  check("B17: zonder taken geen voortgangsbalk", /\{tasks\.length > 0 && (?:!toontAiLijst && )?\(\s*<div className="mb-4" role="progressbar"/.test(tb) && /\{completed\} van \{tasks\.length\} afgerond/.test(tb));
  const cd = bron("components/dashboard/client-dashboard.tsx");
  check("B18: ruimte tussen wachtrij en Inzichten", /<div className=\{SECTIE_RUIMTE\} data-inzichten-ruimte="">\s*<InsightsBlock/.test(cd));
}

console.log("B19: kanaaltotalen over de volle breedte");
{
  const b = bron("components/dashboard/cross-channel-view.tsx");
  const html = renderToStaticMarkup(createElement(Tabel, { kolommen: [null, "10rem"] } as unknown as Parameters<typeof Tabel>[0], createElement("tbody", null)));
  check("Tabel met kolommen: een colgroup met vaste breedtes, de naam neemt de rest",
    /<colgroup><col\/><col style="width:10rem"\/><\/colgroup>/.test(html), html);
  check("zonder kolommen geen colgroup", !renderToStaticMarkup(createElement(Tabel, null, createElement("tbody", null))).includes("colgroup"));
  const cpc = bron("components/dashboard/campaigns-per-channel.tsx");
  check("de campagnetabellen per kanaal delen hun kolombreedtes", /<Tabel kolommen=\{toonVerandering \? \[\.\.\.PERIODE_KOLOMMEN, VERANDERING_KOLOM\] : PERIODE_KOLOMMEN\}>/.test(cpc));
  check("geen raster van 8+4 meer, geen los grijs blok", !/lg:col-span-8/.test(b) && !/<aside className="flex flex-col gap-3 lg:col-span-4">/.test(b) && /data-kanaaltabel-vol/.test(b));
}

console.log("B20: kop en tabbalk op een telefoon");
{
  const cd = bron("components/dashboard/client-dashboard.tsx");
  check("de tabbalk met scrollhint", (cd.match(/<ScrollVak buitenClassName="max-w-full" kleur="from-background">\{tabnav\}<\/ScrollVak>/g) ?? []).length === 2);
  check("de actieve tab schuift in beeld", /scrollIntoView\(\{ block: "nearest", inline: "nearest" \}\)/.test(cd) && /ref=\{active \? actieveTabRef : undefined\}/.test(cd));
  check("de klantnaam op een eigen regel op een telefoon", /max-sm:basis-full sm:min-w-64" data-merkregel/.test(bron("components/branding/brand-header-bar.tsx")));
}

console.log("B21: lijst conversieacties");
{
  check("vervaging onderaan zolang er meer staat", scrollHintStandVerticaal({ scrollTop: 0, scrollHeight: 800, clientHeight: 350 }).rechts && !scrollHintStandVerticaal({ scrollTop: 450, scrollHeight: 800, clientHeight: 350 }).rechts);
  const cs = bron("components/dashboard/client-settings.tsx");
  check("KPI-doelstellingen in twee kolommen zonder rijen (geen gat onder een KPI die uit staat)",
    /className="gap-4 md:columns-2 \[&>\*\]:mb-4 \[&>\*\]:break-inside-avoid" data-kpi-kolommen/.test(cs) && !/items-start gap-4 md:grid-cols-2" data-rij-ongelijk="een KPI/.test(cs));
  check("de lijst gebruikt ScrollLijst", /<ScrollLijst className="space-y-1\.5 max-h-\[350px\]">/.test(bron("components/dashboard/client-settings.tsx")));
}

console.log("B22-B23: uitlijning");
{
  check("B22: tempo-blokken bovenaan uitgelijnd", !/flex flex-col justify-center border-l/.test(bron("components/dashboard/pacing-monitor.tsx")));
  check("B23: vaste waardekolom in de trechter", TRECHTER_WAARDEKOLOM === "sm:grid-cols-[7rem_minmax(0,1fr)_11rem]" && !/sm:grid-cols-\[7rem_minmax\(0,1fr\)_minmax\(9rem,auto\)\]/.test(bron("components/dashboard/overzicht-trechter.tsx")));
}

console.log("B24: Vandaag, Portfolio, Beheer");
{
  const tf = bron("components/today/today-feed.tsx");
  check("telkaarten twee gelijke kolommen op een telefoon", /grid w-full grid-cols-2 gap-2 sm:flex/.test(tf));
  check("filterknoppen breken niet", /shrink-0 whitespace-nowrap text-\[12\.5px\]/.test(tf));
  const ps = bron("components/portfolio/portfolio-scoreboard.tsx");
  check("Portfolio: hero-getallen op één lijn, geen gat na Klant", /grid-cols-3 items-end gap-6/.test(ps) && /sorteerKop\("name", "Klant"\)/.test(ps));
  check("Beheer: de kostentabellen scrollen met hint", /<ScrollVak>\s*<table className="w-full text-meta">/.test(bron("app/(app)/admin/page.tsx")));
  check("Beheer: de paginacontainer van de app", !/className="mx-auto max-w-5xl px-4 py-8"/.test(bron("app/(app)/admin/page.tsx")));
}

console.log(`\n${geslaagd} geslaagd, ${gefaald} mislukt`);
if (gefaald > 0) process.exit(1);
