// Visuele ronde 11 december 2026, spoor C: de kleine weergaveregels die geen eigen module hebben.
// Elke regel hier faalde op de stand van vóór de reparatie.
import { readFileSync } from "node:fs";
import { initialen } from "./initialen";
import { formatConversies } from "@/lib/format/conversies";
import { toonNogLabel } from "@/components/ui/disclosure";
import { menuActief, paginaTitel } from "./paginatitel";
import { campagnetypeLabel, factorLabel } from "./woordenlijst";
import { anker, koppenUitMarkdown } from "./inhoudsopgave";
import { ratioKlasse } from "./pacing-duiding";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else { failed++; console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`); }
}
const lees = (p: string) => readFileSync(p, "utf8");
const code = (p: string) => lees(p).split("\n").filter((r) => !/^\s*(\/\/|\*|\{\/\*)/.test(r)).join("\n");

// C12: geen ∞ bij nul conversies.
// (De vertrouwde weergave, CampaignTableVast, is byte voor byte de basis en houdt zijn ∞: zie
// lib/campagnes/__campagne_periode_test.ts.)
{
  const ct = code("components/dashboard/campaign-table.tsx");
  const nieuw = ct.slice(ct.indexOf("export function CampagneTabelGoogle("));
  check("C12: nieuwe campagnetabel zonder ∞", nieuw.length > 0 && !nieuw.includes("∞"));
}

// C13/C15: conversies onder 10 met een decimaal, daarboven heel; "Toon nog 1 land".
check("C15: 501,3 wordt 501", formatConversies(501.3) === "501", formatConversies(501.3));
check("C15: 2.378,5 wordt 2.379", formatConversies(2378.5) === "2.379", formatConversies(2378.5));
check("C15: 2,5 blijft 2,5", formatConversies(2.5) === "2,5");
check("C15: null is een streep", formatConversies(null) === "—");
check("C13: enkelvoud", toonNogLabel(1, "landen") === "Toon nog 1 land", toonNogLabel(1, "landen"));
check("C13: meervoud", toonNogLabel(3, "landen") === "Toon nog 3 landen");
check("C13: alle kanalen met kleine letter", code("components/dashboard/geo-empty-state.tsx").includes(`"alle kanalen"`));
check("C13: uitleg bij de geo-totalen", /Uitleg label="Waarom deze totalen lager zijn/.test(lees("components/dashboard/geo-map-card.tsx")));
check("C14: logaritmische schaal uitgelegd", /logaritmische schaal/.test(lees("components/dashboard/overzicht-trechter.tsx")));

// C16: geen K-notatie of `x` achter een ROAS in God View en de forecaster.
for (const p of ["components/terminal/god-mode.tsx", "components/terminal/god-view-premium.tsx", "components/terminal/god-view-premium-teaser.tsx", "components/dashboard/event-forecaster.tsx"]) {
  const c = code(p);
  check(`C16: ${p} zonder compactNumber/compactCurrency`, !/compact(Number|Currency)\(/.test(c));
  check(`C16: ${p} zonder "x" achter een ROAS`, !/toFixed\(2\)\}x|\}x`/.test(c));
  check(`C16: ${p} zonder monospace`, !/font-mono|teller-waarde/.test(c));
}

// C17: initialen.
check("C17: GreenTech (demo) is GR, niet G(", initialen("GreenTech (demo)") === "GR", initialen("GreenTech (demo)"));
check("C17: twee woorden", initialen("Klant Voorbeeld") === "KV");
check("C17: alleen tekens", initialen("(demo)") === "D");
check("C17: leeg", initialen("   ") === "•");

// C18: de datum op Vandaag zonder `capitalize` (die gaf "December").
check("C18: geen capitalize op de datum", !/capitalize">\{dateStr\}/.test(lees("components/today/today-feed.tsx")));
// C19: geen tilde voor een minteken; de telkaart noemt wat hij telt.
check("C19: geen ~− in de demo-impact", !/~−|~-/.test(lees("lib/feed/owners-mock.ts")));
check("C19: telkaart telt klanten", /label="Klanten met aandacht"/.test(lees("components/today/today-feed.tsx")));
// C35: geen monospace op Vandaag, vaste knoppen op de kaart.
check("C35: geen monospace op Vandaag", !/font-mono/.test(code("components/today/today-feed.tsx")));
check("C35: toewijzen staat er altijd", !/kind === "assign"\) && item\.ownerName/.test(lees("components/today/feed-card.tsx")));

// C10: geen vaste lichte sporen onder de balken (in donker bijna wit).
for (const p of ["components/dashboard/monthly-overview.tsx", "components/dashboard/fair-weeks-overview.tsx"]) {
  check(`C10: ${p} zonder bg-white/80-spoor`, !/bg-white\/80 rounded-full overflow-hidden/.test(lees(p)));
}
// C11: geen los streepje op de bovenrand van een kerncijfertegel.
for (const p of ["components/dashboard/period-summary.tsx", "components/dashboard/dag-kerncijfers.tsx"]) {
  check(`C11: ${p} zonder streep op de tegel`, !/h-0\.5 rounded-b-full bg-brand-gray/.test(lees(p)));
}

// C32: de bovenbalk kent elke pagina, en de namen zijn die van het menu.
check("C32: Klanten", paginaTitel("/clients", []) === "Klanten");
check("C32: Beheer", paginaTitel("/admin", []) === "Beheer");
check("C32: Koppelingen", paginaTitel("/settings/koppelingen", []) === "Koppelingen");
check("C32: Portfolio heet Portfolio", paginaTitel("/portfolio", []) === "Portfolio");
check("C32: nooit 'Dashboard'", paginaTitel("/iets-onbekends", []) !== "Dashboard");
check("C32: klantnaam", paginaTitel("/client/k1", [{ id: "k1", name: "Klant Een" }]) === "Klant Een");
check("C32: Instellingen actief op Koppelingen", menuActief("/settings/koppelingen", "/settings"));
check("C32: de bovenbalk gebruikt paginaTitel", /paginaTitel\(pathname/.test(lees("components/layout/top-bar.tsx")));

// C21: woordenlijst.
check("C21: factor in het Nederlands", factorLabel("Auction Pressure") === "Veilingdruk" && factorLabel("Efficiency") === "Efficiëntie");
check("C21: onbekende factor blijft", factorLabel("Hygiëne") === "Hygiëne");
check("C21: demand_gen", campagnetypeLabel("demand_gen") === "Demand Gen");
check("C21: geen snake_case naar buiten", !/_/.test(campagnetypeLabel("iets_nieuws_hier")));
for (const [p, verboden] of [
  ["components/dashboard/budget-scenario.tsx", /Budget Scenario Builder|Budget wijziging/],
  ["components/insights/sprint-planning.tsx", /"CSV Import"|label: "On going"|label: "To Do"/],
  ["components/dashboard/search-scorecard.tsx", /titel="Search Scorecard"/],
  ["components/dashboard/blended-pacing.tsx", />Tempo spend</],
] as const) check(`C21: ${p}`, !verboden.test(lees(p)));

// C25: 81-88% is geen alarmrood.
check("C25: 85% groen", ratioKlasse(0.85) === "text-green-600");
check("C25: 81% amber", ratioKlasse(0.81) === "text-amber-600");
check("C25: 60% rood", ratioKlasse(0.6) === "text-red-500");
check("C25: CPA 110% van verwacht is in de pas", ratioKlasse(1.1, true) === "text-green-600");
check("C25: legenda bij de T-minus", /data-tminus-legenda/.test(lees("components/dashboard/event-tminus-chart.tsx")));
check("C25: geen Engelse status", !/Pacing Behind|Ahead of Goal"/.test(code("components/dashboard/event-forecaster.tsx")));

// C22: één kanaalfilter op Prognose.
check("C22: de forecaster volgt de tab", /<EventForecaster clientId=\{client\.id\} kanaal=\{channel\} \/>/.test(lees("components/dashboard/client-dashboard.tsx")));
// C24: de x-as slaat maanden gelijkmatig over.
check("C24: equidistante as", /interval="equidistantPreserveStart"/.test(lees("components/dashboard/chart-chrome.tsx")));
// C26: Wat er gebeurde laat weg wat Wat nu toont.
check("C26: logboek naast Wat nu", /naastWatNu\s/.test(lees("components/dashboard/overzicht-logboek.tsx")) && /watNuItems\(alle, channel\)/.test(lees("components/dashboard/overzicht-logboek.tsx")));
// C27: badge telt wat er staat.
check("C27: geen opgetelde badge", !/dynamicCount \+ aiTasks\.length/.test(lees("components/insights/tasks-block.tsx")));
check("C27: sprintlabel zegt voorgesteld", /voorgesteld voor de sprint/.test(lees("components/insights/proposal-queue.tsx")));
// C28: geen jargon in de lege toestand.
check("C28: geen Code Rood of Amber", !/geen Code Rood of Amber/.test(lees("lib/overzicht/logboek.ts")));
// C29: kanaaloverstijgende sub-analyses alleen bij 2+ kanalen.
check("C29: sub-analyses achter kanalen.length > 1", /kanalen\.length > 1 \? \(\s*<CollapsiblePanel id="analyse-kern-blended"/.test(lees("components/dashboard/client-dashboard.tsx")));
// C33: geen ontwikkelaarstekst en geen lege Architectuur-kaart; Microsoft heeft een kaart.
{
  const inst = code("app/(app)/settings/page.tsx");
  check("C33: geen Architectuur", !/>Architectuur</.test(inst));
  check("C33: Microsoft-kaart", /provider="microsoft_ads"/.test(inst));
  check("C33: .env.local alleen voor het platform", (inst.match(/envFallback=\{!isPlatform \? null/g) ?? []).length === 2);
}
// C34: verlopen sessie op Koppelingen.
check("C34: lege toestand bij 401", /res\.status === 401/.test(lees("components/settings/koppelingen-matrix.tsx")) && /Je sessie is verlopen/.test(lees("components/settings/koppelingen-matrix.tsx")));
// #92: inhoudsopgave uit de koppen.
check("#92: ankers", anker("1.3 Uitnodigingen en verzoeken") === "1-3-uitnodigingen-en-verzoeken");
check("#92: koppen uit de markdown", koppenUitMarkdown("# T\n\n## Een\ntekst\n## Twee [link](x)\n```\n## niet\n```\n").map((k) => k.tekst).join("|") === "Een|Twee link");
// #93: Accepteren en Later bij elkaar in de voet.
check("#93: Accepteren in de voet bij één uitnodiging", /enkel && enkelOpen &&/.test(lees("components/layout/uitnodiging-popup.tsx")));

// Review visueel #8: een afgeleid CPA-doel draagt het merkteken van een ingesteld jaardoel niet.
{
  const dgm = lees("components/dashboard/dgm-view.tsx");
  check("#8: de CPA-kaart merkt het doel alleen als het ingesteld is", /doelGemerkt=\{cpaDoel\?\.herkomst !== "afgeleid"\}/.test(dgm));
  check("#8: zonder merkteken geen data-cijfer", /doelGemerkt\s*\?\s*<span data-cijfer="jaardoel"[^]*?:\s*<span data-doel-afgeleid/.test(dgm));
}
// Review visueel #9: de notities lezen ook zonder in beeld te komen, en tonen geen vorige klant.
{
  const cn = lees("components/dashboard/client-notes.tsx");
  check("#9: uiterlijk-tijd naast de observer", /setTimeout\(\(\) => \{ setInBeeld\(true\)/.test(cn) && /NOTITIES_UITERLIJK_MS = \d+/.test(cn));
  check("#9: notities horen bij de klant waarvoor ze gelezen zijn", /gelezenVoor === clientId/.test(cn) && /setGelezenVoor\(r\.voor\)/.test(cn));
}
// Review visueel #11: bij één kanaal staat de uitleg achter een (i).
{
  const cd = lees("components/dashboard/client-dashboard.tsx");
  const blok = cd.slice(cd.indexOf("data-analyse-een-kanaal"), cd.indexOf("data-analyse-een-kanaal") + 500);
  check("#11: de uitleg staat in een Uitleg", /<Uitleg label=/.test(blok) && !/^[^<]*vergelijken kanalen met elkaar; die staan/.test(blok), blok.slice(0, 200));
}
// Review visueel #14: geen merknaam van het platform in de Microsoft-uitleg (whitelabel).
check("#14: Microsoft-uitleg zonder platformnaam", !/Microsoft-app voor Ctrl PPC/.test(lees("app/(app)/settings/page.tsx")));

console.log(`visueel spoor C: ${passed} geslaagd, ${failed} gefaald`);
if (failed) process.exit(1);
