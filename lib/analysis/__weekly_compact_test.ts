// WEEKLY_COMPACT: de schakelaar, de compacte tabel en de weekvergelijking van weekly stap 3.
// Deterministisch, geen IO behalve het vastgelegde bestand ernaast.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__weekly_compact_test.ts
//
// Het zwaarste deel is het eerste blok: ZONDER schakelaar moet de prompt van stap 3 byte voor byte
// gelijk zijn aan wat het model op 6 december 2026 werkelijk kreeg. Dat is de belofte achter "de
// besparing staat standaard uit": productie verandert niet. __weekly_compact_vastgelegd.json komt
// uit eval_fixtures (scripts/meet-weekly-compact.ts --maak-testfixture), ingekort tot de laatste 16
// dagen campagnerijen met de bijbehorende tabelregels; --herbouw doet hetzelfde op de volle sets.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { toPromptTable, TECHNISCHE_KOLOMMEN } from "./prompt-table";
import { weeklyCompactAan, berekenWeekvergelijking, stap3Campagnedeel, isVerhoudingKolom, EERDER_GEMETEN_PREFIX, type Stap3Kanaal } from "./weekly-compact";
import { buildWeeklyStep3Prompt, type AccountType } from "@/lib/prompts/sop-prompts";
import { ontleedStap3, herbouwStap3, controleerVolledigheid, eersteVerschil, maakBlindeParen, actiesUitStap3, leesTabel } from "@/lib/eval/weekly-compact-meting";
import { bouwBronFeiten, inBron } from "./brondata-toets";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

// ── De schakelaar ──────────────────────────────────────────────────────────

console.log("de schakelaar staat alleen aan bij precies \"aan\"");
{
  check("leeg is uit", !weeklyCompactAan({}));
  for (const w of ["true", "1", "Aan", "aan ", "ja", "on"]) check(`"${w}" is uit`, !weeklyCompactAan({ WEEKLY_COMPACT: w }));
  check("\"aan\" is aan", weeklyCompactAan({ WEEKLY_COMPACT: "aan" }));
}

// ── De compacte tabel ──────────────────────────────────────────────────────

console.log("toPromptTable compact: technische en lege kolommen weg, met de regel eronder");
{
  const rijen = [
    { date: "2026-12-01", entity_id: "c1", entity_urn: "urn:1", client_id: "k", raw: null, created_at: "x", updated_at: "y", spend: 10, cpa: null, clicks: 0 },
    { date: "2026-12-02", entity_id: "c1", entity_urn: "urn:1", client_id: "k", raw: null, created_at: "x", updated_at: "y", spend: 12, cpa: null, clicks: 0 },
  ];
  const zonder = toPromptTable(rijen);
  check("zonder optie: alle kolommen zoals voorheen", zonder.split("\n")[1] === "date\tentity_id\tentity_urn\tclient_id\traw\tcreated_at\tupdated_at\tspend\tcpa\tclicks", zonder);
  check("zonder optie: geen regel over niet gemeten", !zonder.includes("niet gemeten in deze periode"));
  const met = toPromptTable(rijen, { compact: true });
  const kop = met.split("\n")[0];
  check("compact: kop zonder technische kolommen en zonder lege cpa", kop === "date\tentity_id\tentity_urn\tspend\tclicks", met);
  check("compact: entity_id en entity_urn blijven", kop.includes("entity_id") && kop.includes("entity_urn"));
  check("compact: een kolom met overal 0 blijft (0 is gemeten)", kop.includes("clicks"));
  check("compact: de lege kolom staat bij naam onder de tabel", met.endsWith("\nniet gemeten in deze periode: cpa"), met);
  check("compact: raw (technisch) staat niet in de niet-gemeten-regel", !/niet gemeten.*raw/.test(met));
  check("compact: geen null meer, dus geen null-uitleg", !met.startsWith("Tab-gescheiden."));
  for (const k of TECHNISCHE_KOLOMMEN) check(`compact: ${k} weg`, !kop.split("\t").includes(k));
  const deels = toPromptTable([{ a: 1, b: null }, { a: 2, b: 3 }], { compact: true });
  check("compact: een deels lege kolom blijft, met null zichtbaar", deels.includes("\nnull") || deels.includes("\tnull"), deels);
  check("compact: niet-tabelbare data valt nog steeds terug op JSON", toPromptTable({ a: 1 }, { compact: true }) === "{\"a\":1}");
  const eigen = toPromptTable(rijen, { compact: true, voet: (leeg) => `eigen: ${leeg.join("|")}` });
  check("compact met voet: de eigen regel in plaats van niet gemeten", eigen.endsWith("\neigen: cpa") && !eigen.includes("niet gemeten"), eigen);
  check("voet zonder lege kolommen: geen regel", !toPromptTable([{ a: 1 }], { compact: true, voet: () => "x" }).includes("\nx"));
  check("voet zonder compact: genegeerd, uitvoer zoals voorheen", toPromptTable(rijen, { voet: () => "x" }) === zonder);
}

// ── De weekvergelijking, synthetisch ───────────────────────────────────────

/** Dagrijen van `van` tot en met `tm` voor één campagne. */
function dagen(id: string, van: string, tm: string, f: (d: string, i: number) => Record<string, unknown>): Record<string, unknown>[] {
  const uit: Record<string, unknown>[] = [];
  let d = new Date(`${van}T00:00:00Z`);
  const eind = new Date(`${tm}T00:00:00Z`);
  for (let i = 0; d <= eind; i++, d = new Date(d.getTime() + 86400000)) {
    const iso = d.toISOString().slice(0, 10);
    uit.push({ date: iso, entity_id: id, entity_name: `Campagne ${id}`, client_id: "k", raw: null, ...f(iso, i) });
  }
  return uit;
}

console.log("weekvergelijking: anker, vlaggen, sommen");
{
  // Data t/m 4 december; "vandaag" doet er niet toe. Het venster begint op 6 oktober.
  const rijen = [
    ...dagen("vast", "2026-10-06", "2026-12-04", () => ({ spend: 10, clicks: 5, ctr: 0.05, reach: 100, leads: null })),
    // Vanaf 28 november 50% meer spend: afwijking.
    ...dagen("stijger", "2026-10-06", "2026-12-04", (d) => ({ spend: d >= "2026-11-28" ? 15 : 10, clicks: 5, ctr: 0.05, reach: 100, leads: 1 })),
    // Begint op 1 december: nieuw, geen afwijking.
    ...dagen("nieuwkomer", "2026-12-01", "2026-12-04", () => ({ spend: 20, clicks: 2, ctr: 0.1, reach: 50, leads: 0 })),
    // Vorige week niets uitgegeven, nu wel: hervat.
    ...dagen("slaper", "2026-10-06", "2026-12-04", (d) => ({ spend: d >= "2026-11-21" && d <= "2026-11-27" ? 0 : 3, clicks: 1, ctr: 0.01, reach: 10, leads: null })),
    // Kommagetallen: de som mag niet als 0,30000000000000004 in de prompt.
    ...dagen("komma", "2026-10-06", "2026-12-04", () => ({ spend: 0.1, clicks: 0, ctr: null, reach: null, leads: null })),
  ];
  const w = berekenWeekvergelijking(rijen, { vensterStart: "2026-10-06" });
  check("anker is de laatste datadag", w.anker === "2026-12-04", String(w.anker));
  check("laatste 7 dagen: 28 nov t/m 4 dec", w.laatste?.van === "2026-11-28" && w.laatste?.tm === "2026-12-04");
  check("vorige 7 dagen: 21 t/m 27 nov", w.vorige?.van === "2026-11-21" && w.vorige?.tm === "2026-11-27");
  const per = (id: string) => w.perCampagne.find((r) => r.entity_id === id)!;
  check("vast: geen vlag, 0%", per("vast").vlag === "" && per("vast").spend_pct === 0, JSON.stringify(per("vast")));
  check("vast: spend per week 70 en 70", per("vast").spend_vorige7 === 70 && per("vast").spend_laatste7 === 70);
  check("stijger: vlag afwijking bij +50%", per("stijger").vlag === "afwijking" && per("stijger").spend_pct === 50, JSON.stringify(per("stijger")));
  check("nieuwkomer: vlag nieuw, geen percentage", per("nieuwkomer").vlag === "nieuw" && per("nieuwkomer").spend_pct === "n.v.t.", JSON.stringify(per("nieuwkomer")));
  check("slaper: vlag hervat, percentage n.v.t.", per("slaper").vlag === "hervat" && per("slaper").spend_pct === "n.v.t.", JSON.stringify(per("slaper")));
  check("komma: 7 x 0,1 is 0,7", per("komma").spend_laatste7 === 0.7, String(per("komma").spend_laatste7));
  check("leads: niet gemeten blijft null, geen 0%", per("vast").leads_pct === null, String(per("vast").leads_pct));
  check("verhoudingen krijgen geen weekpercentage", !("ctr_pct" in per("vast")) && !("reach_pct" in per("vast")));
  check("ctr en reach staan als niet opgeteld", w.nietOpgeteld.includes("ctr") && w.nietOpgeteld.includes("reach"), w.nietOpgeteld.join(","));

  const weken = w.weektotalen.filter((r) => r.entity_id === "vast");
  check("weektotalen: het hele venster, 9 weken", weken.length === 9, String(weken.length));
  check("weektotalen: laatste week eindigt op het anker", weken[weken.length - 1].week_tm === "2026-12-04");
  check("weektotalen: oudste week eerst, onvolledig gemarkeerd", weken[0].week_vanaf === "2026-10-03" && weken[0].dagen_met_data === 4, JSON.stringify(weken[0]));
  check("weektotalen: som klopt", weken[3].spend === 70 && weken[3].clicks === 35);
  check("weektotalen: geen ctr- of reachsom", !("ctr" in weken[3]) && !("reach" in weken[3]));
  check("weektotalen: leads niet gemeten is null, geen 0", weken[3].leads === null);
  check("weektotalen: nieuwkomer heeft één week", w.weektotalen.filter((r) => r.entity_id === "nieuwkomer").length === 1);
  check("laatste 14 dagen: alleen 21 nov t/m 4 dec", w.laatste14.every((r) => String(r.date) >= "2026-11-21") && w.laatste14.length === 14 * 4 + 4);

  // Een venster dat de vorige week niet dekt: dan is niets "nieuw", er is gewoon geen basis.
  const kort = berekenWeekvergelijking(rijen.filter((r) => String(r.date) >= "2026-11-30"), { vensterStart: "2026-11-30" });
  check("kort venster: geen basis in plaats van nieuw", kort.perCampagne.every((r) => r.vlag === "geen basis"), kort.perCampagne.map((r) => r.vlag).join(","));

  // Het anker volgt de data, niet de klok: met data t/m 2 december schuiven de weken mee.
  const achter = berekenWeekvergelijking(rijen.filter((r) => String(r.date) <= "2026-12-02"), { vensterStart: "2026-10-06" });
  check("anker volgt de data", achter.anker === "2026-12-02" && achter.laatste?.van === "2026-11-26");

  // De brondata-toets herkent de weeksommen pas met de tabellen erbij.
  const deel = stap3Campagnedeel(rijen, { compact: true, vensterStart: "2026-10-06" });
  const zonder = bouwBronFeiten([rijen]);
  const met = bouwBronFeiten([rijen, ...deel.bronFeiten]);
  const weekSom = { waarde: 105, stap: 1 };
  check("toets: weekspend 105 van de stijger zit niet in de dagrijen", !inBron(weekSom, "bedrag", zonder));
  check("toets: met de weektabel erbij wel", inBron(weekSom, "bedrag", met));
  check("uit: geen extra brondata", stap3Campagnedeel(rijen, { compact: false, vensterStart: "2026-10-06" }).bronFeiten.length === 0);
}

console.log("verhoudingen per week: de stap in de frequentie van weken terug blijft zichtbaar (S2)");
{
  // Zoals Awareness EU in de seed: frequentie 1,3 tot en met 6 november, 1,6 vanaf 7 november; het
  // anker op 4 december ligt 28 dagen later, dus de laatste 14 dagen tonen alleen 1,6.
  const rijen = dagen("aw", "2026-10-06", "2026-12-04", (d) => ({ spend: 100, impressions: 3000, frequency: d >= "2026-11-07" ? 1.6 : 1.3, ctr: 0.0123 }));
  const w = berekenWeekvergelijking(rijen, { vensterStart: "2026-10-06" });
  const freq = w.weektotalen.map((r) => r.frequency_daggem);
  check("weektotalen: frequency_daggem per week", freq.every((x) => typeof x === "number"), JSON.stringify(freq));
  check("weektotalen: 1,3 vóór en 1,6 na de stap", freq[0] === 1.3 && freq[freq.length - 1] === 1.6 && freq.includes(1.3) && freq.includes(1.6), JSON.stringify(freq));
  check("weektotalen: een fractie verliest haar decimalen niet", w.weektotalen[0].ctr_daggem === 0.0123, String(w.weektotalen[0].ctr_daggem));
  check("weektotalen: geen frequentiesom", !("frequency" in w.weektotalen[0]));
  const tekst = stap3Campagnedeel(rijen, { compact: true, vensterStart: "2026-10-06" }).tekst;
  const dag = leesTabel(tekst, "## Campaign Performance (dagelijks, laatste 14 dagen");
  check("de dagtabel heeft alleen 1,6", dag !== null && dag.rijen.every((r) => r.frequency === "1.6"));
  check("de kop legt _daggem uit", /Per week staat [^\n]*frequency_daggem[^\n]*het gemiddelde van de dagwaarden/.test(tekst), tekst.slice(0, 900));
  check("volledigheid: niets kwijt", controleerVolledigheid(rijen, tekst).length === 0, controleerVolledigheid(rijen, tekst).join(" | "));

  // Zonder de weekwaarde moet de volledigheidstoets het zien: zo zag de eerste versie eruit, en
  // die meldde "niets kwijt".
  const zonderKolom = (t: string, kolom: string) => {
    const kop = "## Weektotalen per campagne";
    const i = t.indexOf(kop), b = t.indexOf("```\n", i) + 4, e = t.indexOf("\n```", b);
    const regels = t.slice(b, e).split("\n");
    const k = regels.findIndex((r) => r.split("\t").includes(kolom));
    const j = regels[k].split("\t").indexOf(kolom);
    const nieuw = regels.map((r, n) => (n < k || !r.includes("\t") ? r : r.split("\t").filter((_, x) => x !== j).join("\t")));
    return t.slice(0, b) + nieuw.join("\n") + t.slice(e);
  };
  const kapot = controleerVolledigheid(rijen, zonderKolom(tekst, "frequency_daggem"));
  check("volledigheid: een verhouding zonder weekwaarde is een probleem", kapot.some((p) => p.includes("frequency") && p.includes("geen weekwaarde")), kapot.join(" | "));
  const fout = controleerVolledigheid(rijen, tekst.replace(/\t1\.3(\t|\n)/, "\t1.4$1"));
  check("volledigheid: een verkeerd daggemiddelde is een probleem", fout.some((p) => p.includes("frequency_daggem")), fout.join(" | "));
}

console.log("niet gemeten geldt voor het hele venster, niet alleen de laatste 14 dagen");
{
  // cpl tot drie weken terug gevuld, daarna leeg; video_views nooit gemeten.
  const rijen = dagen("lg", "2026-10-06", "2026-12-04", (d) => ({ spend: 50, leads: 2, cpl: d <= "2026-11-13" ? 25 : null, video_views: null }));
  const w = berekenWeekvergelijking(rijen, { vensterStart: "2026-10-06" });
  check("eerderGemeten: cpl", w.eerderGemeten.includes("cpl") && !w.eerderGemeten.includes("video_views"), w.eerderGemeten.join(","));
  const tekst = stap3Campagnedeel(rijen, { compact: true, vensterStart: "2026-10-06" }).tekst;
  const dagDeel = tekst.slice(tekst.indexOf("## Campaign Performance (dagelijks"));
  check("dagtabel: cpl als eerder gemeten, niet als niet gemeten", dagDeel.includes(`${EERDER_GEMETEN_PREFIX}cpl`) && !/niet gemeten in deze periode: .*cpl/.test(dagDeel), dagDeel.slice(-300));
  check("dagtabel: video_views wel als niet gemeten", /niet gemeten in deze periode: video_views/.test(dagDeel));
  check("weektotalen: cpl als daggemiddelde", /cpl_daggem/.test(tekst));
  check("volledigheid: niets kwijt", controleerVolledigheid(rijen, tekst).length === 0, controleerVolledigheid(rijen, tekst).join(" | "));
  const gelogen = tekst.replace(`${EERDER_GEMETEN_PREFIX}cpl`, "niet gemeten in deze periode: cpl");
  const p = controleerVolledigheid(rijen, gelogen);
  check("volledigheid: cpl als niet gemeten melden terwijl hij eerder gemeten is, is een probleem", p.some((x) => x.startsWith("cpl: als niet gemeten gemeld")), p.join(" | "));
}

console.log("verhoudingskolommen");
{
  for (const k of ["ctr", "cpc", "cpm", "cpa", "cpl", "avg_cpc", "roas", "purchase_roas", "frequency", "reach", "hook_rate", "hold_rate", "ctr_link", "cpc_link", "form_completion_rate", "video_completion_rate", "quality_score"]) {
    check(`${k} telt niet op`, isVerhoudingKolom(k));
  }
  for (const k of ["spend", "impressions", "clicks", "clicks_all", "link_clicks", "conversions", "conversion_value", "leads", "one_click_leads", "add_to_cart", "initiate_checkout", "landing_page_views", "video_p25", "video_completions", "external_website_conversions", "one_click_lead_form_opens"]) {
    check(`${k} telt op`, !isVerhoudingKolom(k));
  }
}

// ── De vastgelegde prompts van 6 december ───────────────────────────────────

interface Vastgelegd {
  fixtureSet: string;
  kanaal: Stap3Kanaal;
  accountType: AccountType;
  systemPrompt: string;
  userMessage: string;
  goalsSection: string;
  campagnes: { kolommen: string[]; rijen: unknown[][] };
  instellingen: Record<string, unknown>[];
  impressieaandeel: Record<string, unknown>[] | null;
}

const vastgelegd = JSON.parse(readFileSync(join(__dirname, "__weekly_compact_vastgelegd.json"), "utf8")) as Vastgelegd[];
check("drie kanalen vastgelegd", new Set(vastgelegd.map((v) => v.kanaal)).size === 3);

for (const v of vastgelegd) {
  console.log(`vastgelegd: ${v.fixtureSet}`);
  const campagneRijen = v.campagnes.rijen.map((r) => Object.fromEntries(v.campagnes.kolommen.flatMap((k, i) => (r[i] === "__ontbreekt__" ? [] : [[k, r[i]]]))));
  // De brondata zoals de route ze aan de extractie geeft; alleen de plekken die stap 3 leest.
  const bron: unknown[] = [];
  bron[0] = v.goalsSection;
  const idx = v.kanaal === "microsoft_ads" ? 13 : 12;
  bron[idx] = campagneRijen;
  bron[idx + 1] = v.instellingen;
  if (v.impressieaandeel) bron[idx + 2] = v.impressieaandeel;

  const invoer = ontleedStap3(v.kanaal, v.userMessage, bron);
  if ("fout" in invoer) { check(`${v.kanaal}: ontleden`, false, invoer.fout); continue; }

  const uit = herbouwStap3(invoer, false);
  check(`${v.kanaal}: userMessage zonder schakelaar byte voor byte gelijk`, uit.userMessage === v.userMessage, eersteVerschil(uit.userMessage, v.userMessage) ?? "");
  check(`${v.kanaal}: systemprompt zonder schakelaar byte voor byte gelijk`, buildWeeklyStep3Prompt(v.goalsSection, v.accountType, v.kanaal) === v.systemPrompt);
  check(`${v.kanaal}: systemprompt met compact: false gelijk`, buildWeeklyStep3Prompt(v.goalsSection, v.accountType, v.kanaal, { compact: false }) === v.systemPrompt);
  check(`${v.kanaal}: zonder schakelaar geen extra brondata`, uit.bronFeitenExtra.length === 0);

  const aan = herbouwStap3(invoer, true);
  const problemen = controleerVolledigheid(campagneRijen, aan.userMessage);
  check(`${v.kanaal}: compact verliest niets`, problemen.length === 0, problemen.slice(0, 5).join(" | "));
  check(`${v.kanaal}: compact is korter`, aan.userMessage.length < uit.userMessage.length, `${aan.userMessage.length} tegen ${uit.userMessage.length}`);
  check(`${v.kanaal}: compact zonder 60-dagentabel`, !aan.userMessage.includes("laatste 60 dagen"));
  check(`${v.kanaal}: compact zonder client_id of created_at in de tabellen`, !/\tcreated_at|\tclient_id|^client_id/m.test(aan.userMessage.slice(aan.userMessage.indexOf("## Weekvergelijking"))));
  check(`${v.kanaal}: compact draagt de weektabellen naar de brondata-toets`, aan.bronFeitenExtra.length === 2);
  check(`${v.kanaal}: de rest van de prompt is ongewijzigd`, aan.userMessage.startsWith(v.userMessage.slice(0, v.userMessage.indexOf("## Campaign Performance (laatste 60 dagen"))));

  const sysAan = buildWeeklyStep3Prompt(v.goalsSection, v.accountType, v.kanaal, { compact: true });
  check(`${v.kanaal}: compacte opdrachtzin`, sysAan.includes("tel niet zelf opnieuw op") && !sysAan.includes("dus tel zelf de laatste 7 dagen"));
}

console.log("Google: de compacte variant raakt de maandprompt niet");
{
  const g = buildWeeklyStep3Prompt("doelen", "leadgen_cpa", "google_ads");
  check("google: compact verandert niets", buildWeeklyStep3Prompt("doelen", "leadgen_cpa", "google_ads", { compact: true }) === g);
}

// ── De route gebruikt het allemaal ──────────────────────────────────────────

console.log("de weekly-route");
{
  const route = readFileSync(join(__dirname, "..", "..", "app", "api", "analysis", "weekly", "route.ts"), "utf8");
  check("drie keer de schakelaar gelezen", (route.match(/weeklyCompactAan\(\)/g) ?? []).length === 3);
  check("drie keer het campagnedeel", (route.match(/stap3Campagnedeel\(/g) ?? []).length === 3);
  check("drie keer de systemprompt met { compact }", (route.match(/buildWeeklyStep3Prompt\([^)]*\{ compact \}\)/g) ?? []).length === 3);
  check("drie keer de weektabellen naar de brondata-toets", (route.match(/\.\.\.campagnedeel\.bronFeiten\]/g) ?? []).length === 3);
  check("geen inline 60-dagentabel meer", !route.includes("## Campaign Performance (laatste 60 dagen"));
}

// ── De meethulpjes ──────────────────────────────────────────────────────────

console.log("blinde paren en acties");
{
  const runs = [
    { kanaal: "meta_ads", variant: "uit" as const, label: "u1", stap3: "UIT-1" },
    { kanaal: "meta_ads", variant: "aan" as const, label: "a1", stap3: "AAN-1" },
    { kanaal: "meta_ads", variant: "uit" as const, label: "u2", stap3: "UIT-2" },
    { kanaal: "meta_ads", variant: "aan" as const, label: "a2", stap3: "AAN-2" },
  ];
  const paren = maakBlindeParen(runs, "zaad");
  check("twee paren", paren.length === 2);
  check("geen variant in de tekst", paren.every((p) => !/\b(uit|aan)\b \(/.test(p.tekst)));
  check("de sleutel klopt met de tekst", paren.every((p) => p.tekst.includes(`## A\n\n${p.sleutel.A.startsWith("uit") ? "UIT" : "AAN"}`)));
  check("zelfde zaad, zelfde letters", JSON.stringify(maakBlindeParen(runs, "zaad")) === JSON.stringify(paren));
  const acties = actiesUitStap3("ACTIES DEZE WEEK:\n[KRITIEK]: pauzeer X\n[HOOG]: verlaag Y\n[LAAG / meenemen in bi-weekly]: Z");
  check("acties: KRITIEK en HOOG, LAAG niet", acties.length === 2 && acties[0].prioriteit === "KRITIEK");
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
