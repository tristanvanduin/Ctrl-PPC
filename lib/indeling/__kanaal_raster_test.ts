// Het raster van een eigen kanaalindeling, en het bewijs dat de STANDAARD van elk kanaaltabblad de JSX
// van vóór fase 7 is (dashboard-indelingen fase 7).
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__kanaal_raster_test.ts
//
// R1 rendert Meta, LinkedIn en Microsoft (beide weergaven) zonder indeling, met null en met undefined: dezelfde
// HTML. Zonder de provider van het klantdashboard tekenen die views alleen hun kop en laadvlakken, dus
// R1 zegt weinig over de blokken zelf; daarom R2: per view de hele functie (ook de props aan
// KanaalOverzichtNieuw en de kopkaart), met alleen de wijzigingen van fase 7 eruit (de merktekens, de prop
// `indeling`, de regel met `rasterIds`), gehasht en gelegd naast de hash van commit 8d937de (de stand van
// vóór fase 7, 0003d73, plus de i-ronde; zie BASIS hieronder). Zonder git in de test: CI checkt ondiep uit.
// Verschilt een hash, dan is er in een standaardtak iets anders veranderd dan fase 7 mocht: kijk met
// `git diff 8d937de -- <bestand>` wat.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PeriodProvider } from "../period/period-context";
import { MetaView } from "../../components/dashboard/meta-view";
import { LinkedInView } from "../../components/dashboard/linkedin-view";
import { MicrosoftView } from "../../components/dashboard/microsoft-view";
import { IndelingRaster, KanaalIndelingRaster, RasterCellen } from "../../components/dashboard/indeling-raster";
import { WeergaveRegel } from "../../components/dashboard/pagina-aanpassen";
import { weergaveTekstKanaal, weergaveTekstOverzicht } from "./pagina-aanpassen";
import { blokMenuActies } from "./editor-staat";
import { isVastKanaal } from "./kanaal-editor-staat";
import { KanaalIndelingEditor } from "../../components/dashboard/kanaal-indeling-editor";
import type { BlokContext } from "./catalogus";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const bron = (pad: string) => readFileSync(join(__dirname, "..", "..", pad), "utf8");
const metPeriode = (kind: ReturnType<typeof h>) => renderToStaticMarkup(h(PeriodProvider, { scope: "kanaalraster", children: kind })).replace(/<!-- -->/g, "");
const tekst = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

// ── R1: de standaard zonder, met null en met undefined ──────────────────────────────────────────
console.log("R1 de views met de standaard: zonder prop, null en undefined zijn dezelfde HTML");
const VIEWS = [["Meta", MetaView], ["LinkedIn", LinkedInView], ["Microsoft", MicrosoftView]] as const;
for (const [naam, View] of VIEWS) {
  for (const nieuw of [false, true]) {
    const maak = (extra: Record<string, unknown>) => metPeriode(h(View as never, { clientId: "demo-greentech", nieuw, ...extra }));
    const zonder = maak({});
    check(`${naam} (${nieuw ? "nieuw" : "vertrouwd"}): zonder = null = undefined`, zonder === maak({ indeling: null }) && zonder === maak({ indeling: undefined }) && zonder.length > 200);
    check(`${naam} (${nieuw ? "nieuw" : "vertrouwd"}): de standaard is geen raster`, !/data-blok=/.test(zonder) && !/data-indeling=/.test(zonder));
  }
}

console.log("R1b-e een eigen indeling: het raster");
{
  const meta = metPeriode(h(MetaView, { clientId: "demo-greentech", indeling: "pacing,gezondheid" }));
  const cellen = [...meta.matchAll(/data-blok="([a-z]+)"/g)].map((m) => m[1]);
  check("Meta: de cellen in de volgorde van de indeling", cellen.join() === "pacing,gezondheid", cellen.join());
  check("Meta: het raster draagt het kanaal en staat op items-start", /class="grid grid-cols-1 items-start gap-4 lg:grid-cols-4" data-indeling="pacing,gezondheid" data-kanaal="meta"/.test(meta), meta.slice(0, 400));
  check("Meta: halve cellen (M) voor pacing en gezondheid", /class="min-w-0 lg:col-span-2" data-blok="pacing"/.test(meta) && /class="min-w-0 lg:col-span-2" data-blok="gezondheid"/.test(meta));
  check("Meta: geen koppen van de standaardopmaak", !/Jaar, beurs en markten|Gezondheid en pacing|Detail op aanvraag/.test(tekst(meta)));
  for (const nieuw of [false, true]) {
    const vorm = metPeriode(h(MetaView, { clientId: "demo-greentech", nieuw, indeling: "pacing" }));
    check(`Meta (${nieuw ? "nieuw" : "vertrouwd"}): dezelfde rastervorm in beide weergaven`, /data-blok="pacing"/.test(vorm) && !/Jaar, beurs en markten/.test(tekst(vorm)));
  }
  const leeg = metPeriode(h(MetaView, { clientId: "demo-greentech", indeling: "" }));
  check("een lege indeling: geen cel en geen standaardkop", !/data-blok=/.test(leeg) && !/Jaar, beurs en markten|Gezondheid en pacing/.test(tekst(leeg)));
  const ms = metPeriode(h(MicrosoftView, { clientId: "demo-greentech", indeling: "geo,pacing" }));
  check("Microsoft: geo bestaat daar niet, alleen pacing", [...ms.matchAll(/data-blok="([a-z]+)"/g)].map((m) => m[1]).join() === "pacing" && /data-kanaal="microsoft"/.test(ms));
  const zonderBeurs = metPeriode(h(LinkedInView, { clientId: "demo-greentech", indeling: "beursweken,pacing" }));
  check("de beursweken zonder beurs vallen weg", [...zonderBeurs.matchAll(/data-blok="([a-z]+)"/g)].map((m) => m[1]).join() === "pacing");
  const editie = { eventName: "GreenTech Amsterdam", eventDate: "2027-06-09", eventStartDate: "2027-06-09", weeksUntil: 26 };
  const metBeurs = metPeriode(h(LinkedInView, { clientId: "demo-greentech", indeling: "beursweken,pacing", edition: editie as never }));
  check("met een beurs staan ze er", [...metBeurs.matchAll(/data-blok="([a-z]+)"/g)].map((m) => m[1]).join() === "beursweken,pacing", metBeurs.slice(0, 300));
  const beursmodus = metPeriode(h(MetaView, { clientId: "demo-greentech", indeling: "over,pacing", geoClone: "GTNA" }));
  const blokken = [...beursmodus.matchAll(/data-blok="([a-z]+)"/g)].map((m) => m[1]).join();
  check("in de beursmodus valt 'Over dit tabblad' weg en staat de kopkaart bovenaan het raster",
    blokken === "pacing" && beursmodus.indexOf("Meta Ads") >= 0 && beursmodus.indexOf("Meta Ads") < beursmodus.indexOf('data-blok="pacing"'), blokken);
  const raster = bron("components/dashboard/kanaal-raster.tsx");
  check("boven het raster: in de beursmodus de kop, anders de koppelwaarschuwing", /\{geoClone \? kop : waarschuwing\}\s*<KanaalIndelingRaster/.test(raster));
  check("Meta geeft de waarschuwing van de nieuwe weergave mee (ook 'status onbekend')", /<KanaalRaster kanaal="meta"[^>]*waarschuwing=\{waarschuwingNieuw\}/.test(bron("components/dashboard/meta-view.tsx")));
  check("Google: boven het raster het landfilter", /<>\s*\{landfilter\}\s*<KanaalIndelingRaster kanaal="google"/.test(raster));
  check("de tekeningen staan binnen GoogleRaster en KanaalRaster (de vensterlabeltest leest de functies)",
    raster.indexOf("const teken") > raster.indexOf("export function GoogleRaster(") && raster.lastIndexOf("const teken") > raster.indexOf("export function KanaalRaster("));
}

// ── R2/R3: de standaardtakken en de Campagnes-tabbladen zijn byte-gelijk aan 8d937de (0003d73 + i-ronde) ──
console.log("R2/R3 de standaardtakken en Campagnes zijn ongewijzigd sinds 8d937de (0003d73 plus de i-ronde; op fase 7 na)");
function functie(s: string, kop: string): string {
  const a = s.indexOf(kop);
  if (a < 0) return "";
  const rest = s.slice(a + kop.length);
  const b = rest.search(/\n(export )?(function|const|interface|type) /);
  return kop + (b < 0 ? rest : rest.slice(0, b));
}
/**
 * De functie zonder wat fase 7 erin zette: merktekens, de prop `indeling`, de rasterregel(s). Witruimte samengeperst.
 * Alleen de twee EXACTE regels van fase 7 vallen weg (`const rasterIds = kanaalIdsUitTekst(...)` en de
 * `if (rasterIds !== null...) return <...Raster`-regel), niet elke regel met rasterIds: anders viel een
 * latere wijziging aan de standaardtak op zo'n regel buiten de hash.
 */
const FASE7_REGEL = [
  /^\s*const rasterIds = kanaalIdsUitTekst\("(google|meta|linkedin|microsoft)", indeling\);\s*$/,
  /^\s*if \(rasterIds !== null( && !geoClone)?\) return <(GoogleRaster |ChannelDataProvider clientId=\{clientId\} channel="[a-z]+"><KanaalRaster )/,
];
function normaliseer(t: string): string {
  return t
    .replace(/\{\/\* kblok-(oud|nieuw):[a-z]+ \*\/\}/g, "")
    .replace(/\(rasterIds === null \|\| rasterIds\.includes\("gezondheid"\)\) && /g, "")
    .split("\n").filter((r) => !FASE7_REGEL.some((re) => re.test(r)) && !/^\s*indeling\?: string \| null;\s*$/.test(r)).join("\n")
    .replace(/, indeling = null(?=[,\s])/g, "")
    .replace(/\s+/g, " ").trim();
}
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
// BASIS van 8d937de, reden: de i-ronde (47a20c2, "Kanaaltabbladen: informatieteksten achter een i") zette in
// deze views bijschrift/subtitle om naar `uitleg` (en in de nieuwe weergave van de campagnetabel bijschrift
// naar uitleg). Fase 7 takte af van 0003d73, vóór die ronde. Bij de merge (8 december 2026) is per functie
// nagegaan: normaliseer(merge) is byte-gelijk aan de functie op 8d937de (zonder fase 7), en het verschil
// 0003d73 -> 8d937de in deze bestanden is alleen 47a20c2, uitsluitend bijschrift/subtitle -> uitleg. De
// hashes van 0003d73 waren: GoogleViewRuw ddb2645f…, GoogleCampagnes 06263e22…, MetaViewRuw bf6c8818…,
// MetaCampagnes 398f7a17…, LinkedInViewRuw f56d837a…, LinkedInCampagnes 4b8202eb…, MicrosoftViewRuw
// 053f9a20…, MicrosoftCampagnes 56441cc8…, KanaalOverzichtNieuw 695f1645…; LadeInhoud is ongewijzigd.
// Dus: de standaardtak is die van vóór fase 7 plus alleen de i-ronde. ONDERHOUD: een volgende, terechte
// wijziging aan een view vraagt een nieuwe hash; zet dan de commit erbij ("BASIS van <sha>, reden") en pas
// BASIS_COMMIT aan.
//
// BASIS van claude/grafieken (10 december 2026), reden: in de vertrouwde weergave van Google, Meta en
// LinkedIn staat de landenlijst NAAST de wereldkaart (`naast`, zoals in de nieuwe weergave) in plaats van
// eronder (`verdieping`), en de hero staat vanaf 1800 px op `items-start`; op Google staan de twee
// maandgrafieken zonder `groeit` in een raster op `items-start`. Alleen hoogte, geen blok erbij of weg
// (check-kaarthoogte.mjs). De vorige hashes (8d937de): GoogleViewRuw 17bd3b30…, MetaViewRuw 99f71e76…,
// LinkedInViewRuw df55c528…; de rest is ongewijzigd.
//
// Herstelronde op dezelfde branch (10 december 2026, na review van a820be9), reden: op Google staat de rij
// "Verloop en verdeling" tussen lg en xl in twee kolommen met de ringenkaart over de volle breedte
// (een cel `grid lg:col-span-2 xl:col-span-1` om CampaignTypeSplit) en rekt hij weer; op Meta staat
// "Verdeling en verloop" onder xl onder elkaar, vanaf xl met twee kolommen en vanaf 1800 px met drie
// (het maandverloop in een cel `grid xl:col-span-2`), en rekt de verdeling in de nieuwe weergave; op
// LinkedIn staat "Verdeling en verloop" pas vanaf 1800 px naast elkaar; en de hero vanaf 1800 px draagt
// `data-rij-ongelijk` (Health naast de wereldkaart mag ongelijk zijn, check-kaarthoogte.mjs). Weer alleen
// opmaak, geen blok erbij of weg. De hashes van a820be9: GoogleViewRuw ffd0c5cd…, MetaViewRuw 943281b8…,
// LinkedInViewRuw 557329fd…; de rest ongewijzigd.
//
// BASIS_COMMIT noemt de stand waar de hashes bij horen. Komt de wijziging in dezelfde commit als de nieuwe
// hash, dan heeft die stand nog geen sha: noem dan de vorige commit plus wat erbij kwam, zoals hier.
//
// Uitlijningsronde (11 december 2026), reden: in de vertrouwde weergave van Microsoft staat het
// maandverloop in een omhulsel met sectieruimte (`<div className={SECTIE_RUIMTE} data-los-blok="verloop">`,
// 40 px zoals de secties eromheen; scripts/check-uitlijning.mjs). Alleen opmaak, geen blok erbij of weg.
// De vorige hash: MicrosoftViewRuw 338a4a35…; de rest ongewijzigd.
//
// Ronde op een echte klant (11 december 2026), reden: in de nieuwe weergave draagt de rij "Gezondheid en
// pacing" (Account Health | Pacing, vanaf 1800 px naast elkaar) `data-rij-ongelijk`: Account Health groeit
// met het aantal anomalieën (502 tegen 364 px), check-kaarthoogte.mjs keurde de rij als rafelig af. Alleen
// een attribuut en commentaar, geen blok erbij of weg. De vorige hashes: GoogleViewRuw 96196be5…,
// KanaalOverzichtNieuw 6a4d2604…; de rest ongewijzigd.
const BASIS_COMMIT = "a820be9 plus de herstelronde, de uitlijningsronde en de rij-ongelijkronde";
const BASIS: [string, string, string][] = [
  ["google-view.tsx", "function GoogleViewRuw(", "143a8d04ebeccbf9632e9ec93add762ca511c6171ca2bef1281c6a360528c5e5"],
  ["google-view.tsx", "export function GoogleCampagnes(", "63fd2b12e721fb715eba82009ba1ebcea272bf6e99639db6fb2fcb2627db8917"],
  ["meta-view.tsx", "function MetaViewRuw(", "48683409a12a71ae1571cdbc63f9eee017a597989d54c73c160dd74de90c00ad"],
  ["meta-view.tsx", "export function MetaCampagnes(", "d0ce0463c981ba508bd3105c6b229befa467d0b7030840d4153ff51e0b74d1c5"],
  ["linkedin-view.tsx", "function LinkedInViewRuw(", "d7af0e4057621bef4d67c832f3480f2acff935085893cec50313b78912486eb2"],
  ["linkedin-view.tsx", "export function LinkedInCampagnes(", "12b49aa5948cc89083bae533df68e40f7ebae465dc253b68b23a7d0936f29eee"],
  ["microsoft-view.tsx", "function MicrosoftViewRuw(", "09b618ceaa546974194b3865deeb59a3fa660f97d58e53fe901497946ee49651"],
  ["microsoft-view.tsx", "export function MicrosoftCampagnes(", "1eeba6a22fbf03eb3767441bd8d36bd1f646255db449c9707ea72b315ae40416"],
  ["kanaal-overzicht-nieuw.tsx", "export function KanaalOverzichtNieuw(", "38ad1fd5a49401a2991299ff0a7ad651b4add3808760476c41fec6f68f63a0b1"],
  ["kanaal-overzicht-nieuw.tsx", "export function LadeInhoud(", "703d761443b587c0161be4fd62be6f24af23a3fdbe8d7849ab2131cfff883384"],
];
for (const [bestand, kop, verwacht] of BASIS) {
  const f = functie(bron(`components/dashboard/${bestand}`), kop);
  check(`${bestand} ${kop.replace(/\($/, "")}: gelijk aan ${BASIS_COMMIT} (0003d73 plus de i-ronde, plus de kaarthoogte van 10 december)`, f.length > 100 && sha(normaliseer(f)) === verwacht, sha(normaliseer(f)));
}
{
  // Een wijziging aan de standaardtak op een regel waar rasterIds in staat, valt NIET buiten de hash.
  const g = functie(bron("components/dashboard/google-view.tsx"), "function GoogleViewRuw(");
  const gemuteerd = g.replace("if (nieuw && !geoClone) {", "if (nieuw && !geoClone) {\n    if (rasterIds === null) console.log(\"x\");");
  check("normaliseer: een extra regel met rasterIds in de standaardtak verandert de hash", gemuteerd !== g && sha(normaliseer(gemuteerd)) !== sha(normaliseer(g)));
  check("normaliseer: alleen de twee exacte fase 7-regels vallen weg (per view twee)",
    (["google", "meta", "linkedin", "microsoft"] as const).every((k) => bron(`components/dashboard/${k}-view.tsx`).split("\n").filter((r) => FASE7_REGEL.some((re) => re.test(r))).length === 2));
  // De Campagnes-functies zijn ongenormaliseerd ook al gelijk: geen merkteken, geen rasterregel.
  for (const [bestand, kop] of BASIS.filter(([, k]) => /Campagnes\(/.test(k))) {
    const f = functie(bron(`components/dashboard/${bestand}`), kop);
    check(`${kop.replace(/\($/, "")}: geen spoor van fase 7`, !/kblok-|rasterIds|indeling=/.test(f));
  }
  // Wat fase 7 in een view mag doen, en niet meer: één rasterregel, en bij Google de Account Health
  // in de beursmodus die de lijst volgt.
  const google = bron("components/dashboard/google-view.tsx");
  const tak = google.indexOf("if (nieuw && !geoClone) {");
  const regel = google.indexOf("if (rasterIds !== null && !geoClone) return <GoogleRaster ");
  check("Google: de rasterregel staat vóór de nieuwe tak en is de enige", regel > 0 && regel < tak && (google.match(/return <GoogleRaster /g) ?? []).length === 1);
  check("Google: in de beursmodus volgt Account Health de lijst",
    /\{geoClone && \(rasterIds === null \|\| rasterIds\.includes\("gezondheid"\)\) && <HealthBadge clientId=\{clientId\} \/>\}/.test(google));
  for (const [bestand, kanaal] of [["meta-view.tsx", "meta"], ["linkedin-view.tsx", "linkedin"], ["microsoft-view.tsx", "microsoft"]] as const) {
    const s = bron(`components/dashboard/${bestand}`);
    check(`${kanaal}: één rasterregel, vóór de nieuwe tak, binnen de eigen provider`,
      (s.match(/return <ChannelDataProvider clientId=\{clientId\} channel="[a-z]+"><KanaalRaster /g) ?? []).length === 1
      && s.indexOf(`if (rasterIds !== null) return <ChannelDataProvider clientId={clientId} channel="${kanaal}"><KanaalRaster kanaal="${kanaal}"`) > 0
      && s.indexOf("if (rasterIds !== null)") < s.indexOf("if (nieuw) {"));
  }
  check("Microsoft: geen geodata in het raster", /<KanaalRaster kanaal="microsoft"[^>]*geo=\{null\}/.test(bron("components/dashboard/microsoft-view.tsx")));
}

// ── R4: de cellen, gedeeld door het Overzicht en de kanalen ─────────────────────────────────────
console.log("R4 RasterCellen, IndelingRaster en KanaalIndelingRaster");
{
  const ctx: BlokContext = { kanalen: ["google", "meta"], maandRijen: true, jaarData: true, aankomendeBeurs: true, doelIngevoerd: false };
  const teken = {
    kanaaltotalen: () => h("span", { "data-cijfer": "kanaaltotaal-kosten" }, "€ 1.000"),
    doel: () => h("p", null, "doel"), pacing: () => h("p", null, "pacing"), watnu: () => h("p", null, "watnu"),
  };
  // De HTML van IndelingRaster vóór fase 7 (gerenderd met de versie van 0003d73): data-indeling is de HELE
  // indeling, ook wat wegvalt (Doel zonder doel, Markten zonder tekening).
  const VOOR = '<div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-4" data-indeling="watnu,doel,kanaaltotalen,geo,pacing"><div class="min-w-0 lg:col-span-2" data-blok="watnu"><p>watnu</p></div><div class="min-w-0 lg:col-span-4" data-blok="kanaaltotalen"><span data-cijfer="kanaaltotaal-kosten">€ 1.000</span></div><div class="min-w-0 lg:col-span-2" data-blok="pacing"><p>pacing</p></div></div>';
  const nu = renderToStaticMarkup(h(IndelingRaster, { blokken: ["watnu", "doel", "kanaaltotalen", "geo", "pacing"], context: ctx, teken, standaard: () => h("div", null, "S") }));
  check("IndelingRaster: precies de HTML van vóór fase 7, met data-indeling ongefilterd", nu === VOOR, nu);
  check("RasterCellen zonder zichtbare cel: niets", renderToStaticMarkup(h(RasterCellen<string>, { alle: ["a"], zichtbaar: [], maat: () => "L" as const, naam: () => "A", teken: {} })) === "");
  const k = renderToStaticMarkup(h(KanaalIndelingRaster, {
    kanaal: "meta", ids: ["weglekken", "beursweken", "geo", "pacing", "video"], context: { beurs: false, geoClone: false },
    teken: { weglekken: () => h("p", null, "w"), beursweken: () => h("p", null, "b"), pacing: () => h("p", null, "p"), video: () => h("p", null, "v") },
  }));
  const kc = [...k.matchAll(/data-blok="([a-z]+)"/g)].map((m) => m[1]).join();
  check("KanaalIndelingRaster: zonder beurs geen beursweken, zonder tekening geen geo", kc === "weglekken,pacing,video", kc);
  check("KanaalIndelingRaster: data-kanaal en de hele indeling in data-indeling", /data-indeling="weglekken,beursweken,geo,pacing,video" data-kanaal="meta"/.test(k));
  check("KanaalIndelingRaster: de maat uit de kanaalcatalogus", /class="min-w-0 lg:col-span-4" data-blok="weglekken"/.test(k) && /class="min-w-0 lg:col-span-2" data-blok="pacing"/.test(k));
  check("KanaalIndelingRaster: leeg is niets", renderToStaticMarkup(h(KanaalIndelingRaster, { kanaal: "google", ids: [], context: { beurs: false, geoClone: false }, teken: {} })) === "");
  // De regel "Weergave: ..." (sinds het herontwerp van 7-8 december 2026 in plaats van de balk
  // "Indeling: ... [Aanpassen]"): dezelfde vraag, de regel noemt wat er staat en op een kanaal het kanaal.
  const regel = renderToStaticMarkup(h(WeergaveRegel, weergaveTekstOverzicht({ sjabloon: "standaard", blokken: null }, "product")));
  check("WeergaveRegel zonder kanaal: 'Weergave: Standaard', zonder herkomst bij de productstandaard",
    /data-indeling-weergave/.test(regel) && /Weergave: <strong[^>]*>Standaard<\/strong><\/span><\/p>$/.test(regel) && !/data-kanaal/.test(regel) && !/·/.test(regel), regel);
  const kanaalRegel = renderToStaticMarkup(h(WeergaveRegel, { kanaal: "meta", ...weergaveTekstKanaal("eigen indeling", "keuze") }));
  check("WeergaveRegel op een kanaal: 'Weergave: Eigen indeling' en data-kanaal",
    /data-kanaal="meta"/.test(kanaalRegel) && /Weergave: <strong[^>]*>Eigen indeling<\/strong>/.test(kanaalRegel), kanaalRegel);
}

// ── R5: de merktekens van de campagnetabel in het raster ────────────────────────────────────────
console.log("R5 de campagnetabel houdt zijn merktekens");
{
  const raster = bron("components/dashboard/kanaal-raster.tsx");
  check("Google: CampaignTable met de werkelijke weergave en zonder beurs",
    /<CampaignTable clientId=\{clientId\} geoClone=\{null\} countryFilter=\{countryFilter\} onCountryFilterChange=\{onCountryFilterChange\} nieuw=\{nieuw\} omzet=\{omzet\} \/>/.test(raster));
  check("Meta, LinkedIn, Microsoft: ChannelCampaignTable met de werkelijke weergave",
    /<ChannelCampaignTable clientId=\{clientId\} channel=\{kanaal\} geoClone=\{geoClone\} nieuw=\{nieuw\} omzet=\{omzet\} \/>/.test(raster));
  const ct = bron("components/dashboard/campaign-table.tsx");
  check("CampaignTable zet zijn merkteken alleen zonder filter (ongewijzigd)",
    /\{gefilterd \? fmt\(som\.spend\) : <span data-cijfer="campagnes-totaal-kosten" data-kanaal="google">/.test(ct)
    && /\{gefilterd \? num\(som\.conversions\) : <span data-cijfer="campagnes-totaal-conversies" data-kanaal="google">/.test(ct));
  check("ChannelCampaignTable: zonder beurs met merkteken (ongewijzigd)",
    /\{geoClone \? eur\(som\.spend\) : <span data-cijfer="campagnes-totaal-kosten" data-kanaal=\{channel\}>/.test(bron("components/dashboard/channel-campaign-table.tsx")));
  // In de vertrouwde weergave noemt de campagnetabel zijn venster niet zelf; de Sectie in het raster wel.
  check("de vertrouwde campagnetabel krijgt zijn venster van de Sectie",
    /actie=\{nieuw \? undefined : <Vensterlabel soort="vast" venster="laatste 30 dagen" \/>\}/.test(raster)
    && /actie=\{nieuw \? undefined : <Vensterlabel soort="vast" venster="laatste 28 dagen" \/>\}/.test(raster));
}

// ── R6: de kanaal-editor, het slotje en de knop voor het bureau ─────────────────────────────────
console.log("R6 de kanaal-editor: geen slotje naast een vinkje dat werkt");
{
  const leeg = async () => null;
  const html = renderToStaticMarkup(h(KanaalIndelingEditor, {
    clientId: "k1", klantNaam: "Klant", kanaal: "google", weergave: "nieuw",
    begin: [{ id: "campagnes" }, { id: "zoektermen" }, { id: "pacing" }], bron: "keuze",
    context: { beurs: false, geoClone: false }, rechten: { schrijven: true, eigen: true, bureau: true }, bureaustandaardStaat: true,
    onConcept: () => {}, onSluit: () => {}, slaOp: leeg, volg: leeg, onBureauOpgeslagen: () => {},
  }));
  const li = html.match(/<li[^>]*data-editor-blok="campagnes"[\s\S]*?<\/li>/)?.[0] ?? "";
  check("campagnes (merktekens, niet in de standaard): geen slotje", li.length > 0 && !/aria-label="vergrendeld"/.test(li), li.slice(0, 400));
  // Weghalen zit sinds het herontwerp in het ⋯-menu (Verwijderen): de rij heeft het menu, Verwijderen mag
  // (niet vast), en de schakelaar "Klant ziet dit" is niet uitgeschakeld. Dezelfde eis als het oude vinkje.
  const schakelaar = li.match(/<button[^>]*data-klant-ziet="campagnes"[^>]*>/)?.[0] ?? "";
  check("campagnes: weghalen kan (het menu, en Verwijderen mag)", /data-blok-menu="campagnes"/.test(li)
    && blokMenuActies({ kop: false, vast: isVastKanaal("google", "campagnes"), positie: 0, aantal: 3 }).verwijderen, li.slice(0, 400));
  check("campagnes: de schakelaar werkt (niet disabled)", schakelaar.length > 0 && !/ disabled=""/.test(schakelaar), schakelaar);
  check("nergens een slotje: VERGRENDELD_IN_KANAALSTANDAARD is leeg", !/aria-label="vergrendeld"/.test(html));
  const editor = bron("components/dashboard/kanaal-indeling-editor.tsx");
  check("het slotje hangt aan isVastKanaal, niet aan def.vergrendeld", /\{vast && <Lock [^>]*aria-label="vergrendeld"/.test(editor) && !/\{def\.vergrendeld && /.test(editor));
  check("de knop 'bureau terug naar de standaard': alleen met een bureaustandaard, POST doel bureau en volgen",
    /\{bureaustandaardStaat && \(\s*<button type="button" data-bureau-naar-standaard/.test(editor)
    && /body: JSON\.stringify\(\{ clientId, kanaal, doel: "bureau", volgen: true \}\)/.test(editor));
  check("client-dashboard geeft mee of er een bureaustandaard staat",
    /bureaustandaardStaat=\{indeling\.kanaalBureau\[channel\] !== undefined\}/.test(bron("components/dashboard/client-dashboard.tsx")));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
