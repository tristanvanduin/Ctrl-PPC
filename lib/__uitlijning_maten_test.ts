// De maten van de uitlijningsronde (11 december 2026), vastgelegd in de bron. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/__uitlijning_maten_test.ts
//
// scripts/check-uitlijning.mjs meet de pagina's in een browser en staat bewust niet in de poorten.
// Deze test houdt de KEUZES vast die uit die meting volgden, zodat ze niet stil terugzakken:
//
// 1. Afstand: één maat per niveau. Tussen secties en losse blokken die een eigen onderwerp zijn
//    40 px (SECTIE_RUIMTE, mt-10); binnen een sectie 16 px; de paginakop staat in de space-y-6 van
//    het tabblad. Het logboek en Wat nu op een kanaaltabblad, Wat nu op het Overzicht, To-do's en
//    Notities, het maandverloop van Microsoft en de T-minus Forecaster staan op sectieniveau.
// 2. Kaartkop: één stijl voor inhoudskaarten, de kopband (components/ui/kaart-kop.ts). Account
//    Health per kanaal, Pacing & jaaroverzicht, Weken tot de beurs, To-do's en Notities hadden de
//    open kop in kleine hoofdletters.
// 3. Binnenruimte: Instellingen 20 px opzij (zoals de uitklappanelen), de analysepanelen 20 px,
//    Vandaag 16/12 in de zijkolom zoals de feed; wat bewust anders is, draagt data-padding-eigen
//    met een reden.
// 4. Pacingtegels: label, kerncijfer en regel eronder in drie rijen van het raster (subgrid), zodat
//    de kerncijfers op één lijn staan bij labels van ongelijke lengte.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SECTIE_RUIMTE, SECTIE_RUIMTE_ONDER } from "../components/ui/sectie";
import { KAART_KOP_BAND, KAART_KOP_TITEL } from "../components/ui/kaart-kop";
import { PACINGTEGEL, PACINGTEGEL_RASTER, PACING_RIJEN } from "../components/dashboard/pacing-tegel";

let geslaagd = 0, gefaald = 0;
function check(label: string, voorwaarde: boolean, detail = ""): void {
  if (voorwaarde) { geslaagd += 1; return; }
  gefaald += 1;
  console.error(`  FAIL: ${label}${detail ? `\n        ${detail}` : ""}`);
}
const bron = (pad: string) => readFileSync(join(__dirname, "..", pad), "utf8");
/** De bron zonder JSX- en regelcommentaar: een klasse in een toelichting telt niet. */
const code = (pad: string) => bron(pad).replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const tel = (s: string, naald: string) => s.split(naald).length - 1;

// ── 1. Afstand ──────────────────────────────────────────────────────────────────────────────────
check("sectieruimte is 40 px boven", SECTIE_RUIMTE === "mt-10", SECTIE_RUIMTE);
check("sectieruimte onder een los blok is 40 px", SECTIE_RUIMTE_ONDER === "mb-10", SECTIE_RUIMTE_ONDER);
const sectie = code("components/ui/sectie.tsx");
check("Sectie gebruikt SECTIE_RUIMTE", sectie.includes('className={eerste ? "" : SECTIE_RUIMTE}'));
check("binnen een sectie 16 px", sectie.includes('className="space-y-4 sectie-kaarten"'));

const dash = code("components/dashboard/client-dashboard.tsx");
check("client-dashboard: geen losse mt-10 meer (één maat, via SECTIE_RUIMTE)", !dash.includes('"mt-10"'));
for (const [blok, onderdeel] of [["logboek", "<OverzichtLogboek"], ["watnu", "<OverzichtWatNu"], ["notities", "<ClientNotes"]] as const) {
  const re = new RegExp(`<div className=\\{SECTIE_RUIMTE\\} data-los-blok="${blok}">\\s*${onderdeel}`);
  check(`client-dashboard: ${onderdeel.slice(1)} staat op sectieniveau (40 px)`, re.test(dash));
}
check("client-dashboard: de ruimte boven Inzichten is dezelfde sectieruimte", dash.includes('<div className={SECTIE_RUIMTE} data-inzichten-ruimte="">'));
const cross = code("components/dashboard/cross-channel-view.tsx");
check("cross-channel-view: logboek en geo via SECTIE_RUIMTE", tel(cross, "<div className={SECTIE_RUIMTE}>") === 2 && !cross.includes('"mt-10"'));
const ms = code("components/dashboard/microsoft-view.tsx");
check("Microsoft (vertrouwd): het maandverloop staat op sectieniveau", /<div className=\{SECTIE_RUIMTE\} data-los-blok="verloop">\s*<ChannelMonthlyChart \/>/.test(ms));
const ef = code("components/dashboard/event-forecaster.tsx");
check("T-minus Forecaster: 40 px tot de eerste Sectie eronder", ef.includes("className={`terminal space-y-4 ${SECTIE_RUIMTE_ONDER}`}"));

// ── 2. Kaartkop ─────────────────────────────────────────────────────────────────────────────────
check("de kopband: 20 px opzij, 12 px boven en onder, lijn eronder",
  KAART_KOP_BAND.includes("px-5") && KAART_KOP_BAND.includes("py-3") && KAART_KOP_BAND.includes("border-b"), KAART_KOP_BAND);
check("de titel van de kopband: text-title, geen hoofdletters", KAART_KOP_TITEL.includes("text-title") && !KAART_KOP_TITEL.includes("uppercase"));
// Spend per kanaal (campaign-type-split.tsx), de kaart naast Account Health, heeft deze kop al.
const cts = code("components/dashboard/campaign-type-split.tsx");
check("Spend per kanaal: kopband px-5 py-3 met text-title", cts.includes('className="border-b border-border px-5 py-3"') && cts.includes('text-title font-semibold text-brand-gray'));
for (const pad of [
  "components/dashboard/kanaal-health-ranking.tsx",
  "components/dashboard/pacing-jaaroverzicht.tsx",
  "components/dashboard/fair-weeks-overview.tsx",
  "components/dashboard/client-notes.tsx",
]) {
  const s = code(pad);
  const kop = /<h3 className="[^"]*uppercase tracking-wide[^"]*"/.test(s);
  check(`${pad}: geen kaarttitel in hoofdletters`, !kop);
  check(`${pad}: de kopband (KAART_KOP_BAND en KAART_KOP_TITEL)`, s.includes("KAART_KOP_BAND") && s.includes("KAART_KOP_TITEL"));
}
check("Account Health per kanaal: geen p-5 om de kop (de padding staat onder de band)",
  !code("components/dashboard/kanaal-health-ranking.tsx").includes("rounded-xl border border-border p-5 shadow-sm"));
check("To-do's en Notities: twee kopbanden", tel(code("components/dashboard/client-notes.tsx"), "className={`${KAART_KOP_BAND} justify-between`}") === 2);

// ── 3. Binnenruimte ─────────────────────────────────────────────────────────────────────────────
for (const pad of [
  "components/dashboard/client-settings.tsx",
  "components/dashboard/channel-conversion-settings.tsx",
  "components/dashboard/event-settings.tsx",
  "components/dashboard/ga4-settings.tsx",
  "components/dashboard/search-console-settings.tsx",
  "components/dashboard/agency-branding-section.tsx",
  "components/dashboard/full-branding-toggle.tsx",
  "components/dashboard/geo-clone-settings.tsx",
  "components/dashboard/conversie-trechter-settings.tsx",
]) {
  const s = code(pad);
  check(`${pad}: instellingenkaart 20 px opzij (geen p-6)`, !/rounded-xl border border-border (bg-card )?p-6/.test(s) && !s.includes("sm:p-6"));
}
check("client-settings: de uitklappanelen 20 px (geen p-6 pt-5)", !code("components/dashboard/client-settings.tsx").includes('"p-6 pt-5"'));
check("Instellingen: de kanalenregel 20 px opzij", code("components/settings/klant-kanalen-regel.tsx").includes("px-5 py-3"));
check("Kerncijfers (28 dagen): tegels op de lijn van de kop (px-5)", code("components/dashboard/channel-performance.tsx").includes('className="px-5 py-4 grid grid-cols-2 lg:grid-cols-4 gap-3"'));
const analysePanelen = dash.split('<CollapsiblePanel id="analyse').slice(1).map((d) => d.match(/<div className="([^"]*)">/)?.[1] ?? "");
check("Analyseren: elk paneel 20 px binnenruimte", analysePanelen.length >= 9 && analysePanelen.every((k) => /\bp-5\b/.test(k) && !/\bp-4\b/.test(k)), analysePanelen.join(" | "));
const vandaag = code("components/today/today-feed.tsx");
check("Vandaag: de zijkolom 16/12 zoals de feed", tel(vandaag, 'className="bg-card rounded-xl border border-border shadow-sm px-4 py-3"') === 2 && !vandaag.includes("border-border shadow-sm p-4"));

// Bewust anders: alleen met een reden (een leeg attribuut telt in de meting niet).
for (const [pad, wat] of [
  ["components/branding/brand-header-bar.tsx", "koptegel van de klant"],
  ["components/dashboard/sjabloon-voorstelbalk.tsx", "voorstelbalk"],
  ["components/dashboard/dag-kerncijfers.tsx", "kerncijfertegels"],
  ["components/dashboard/period-summary.tsx", "kerncijfertegels"],
  ["components/dashboard/channel-performance.tsx", "maandtabel"],
  ["components/terminal/god-view-premium.tsx", "premiumkaart"],
] as const) {
  const m = bron(pad).match(/data-padding-eigen="([^"]*)"/);
  check(`${wat} (${pad}): data-padding-eigen met reden`, !!m && m[1].trim().length >= 10, m?.[1] ?? "geen attribuut");
}

// ── 4. Pacingtegels ─────────────────────────────────────────────────────────────────────────────
check("pacingtegel: drie rijen van het raster (subgrid)", PACINGTEGEL_RASTER.includes("grid-rows-subgrid") && PACINGTEGEL_RASTER.includes(PACING_RIJEN) && PACING_RIJEN === "row-span-3");
check("pacingtegel: met de scheidingslijn", PACINGTEGEL.startsWith(PACINGTEGEL_RASTER) && PACINGTEGEL.includes("border-l"));
for (const [pad, tegels, ringen] of [
  ["components/dashboard/channel-pacing.tsx", 4, 2],
  ["components/dashboard/pacing-monitor.tsx", 4, 2],
  ["components/dashboard/blended-pacing.tsx", 4, 0],
] as const) {
  const s = code(pad);
  check(`${pad}: geen verticaal gecentreerde tegel meer`, !/flex flex-col justify-(center|start) border-l/.test(s));
  check(`${pad}: ${tegels} tegels op het raster`, tel(s, "className={PACINGTEGEL}") === tegels, String(tel(s, "className={PACINGTEGEL}")));
  check(`${pad}: de ringcellen beslaan dezelfde drie rijen`, tel(s, "className={`${ringcel} ${PACING_RIJEN}`}") === ringen);
}
check("blended-pacing: de vergelijkingstegel op het raster", code("components/dashboard/blended-pacing.tsx").includes("<div className={PACINGTEGEL_RASTER}>"));

console.log(`uitlijning-maten: ${geslaagd} geslaagd, ${gefaald} gefaald`);
if (gefaald > 0) process.exit(1);
