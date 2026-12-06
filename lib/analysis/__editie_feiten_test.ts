// Het feitenblok over beursedities voor de maandanalyse (editie-feiten.ts).
//
// Wat hier vastligt: de code rekent de aanloop tegen dezelfde fase van de vorige editie zelf uit,
// zegt bij een eerste editie dat er geen vorige is, laat een klant zonder beurs met rust (lege
// tekst, prompt byte voor byte gelijk), en de maandroute zet het blok in stap 1 en stap 13, en
// NIET als eigen sectie in de deliverable (dan scoorde de evaluatieset de code in plaats van het
// model). Ook: geen "eerste editie" als er eerder al campagnes liepen, geen richtingslabel op een
// handvol conversies, en een lezing die afkapt geeft geen blok. Bewust met verzonnen beurzen en afkortingen die NIET in de vaste
// catalogus staan: het blok moet voor elke klant werken, niet voor die ene demo.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  bouwEditieFeiten, formatEditieFeiten, metEditieFeiten, editieFeitenContext, ondergrens,
  VOORBIJ_NOG_TONEN_DAGEN, MIN_CONVERSIES_VOOR_OORDEEL, type BeursInstelling,
} from "./editie-feiten";
import type { CampaignMonthlyRow } from "@/lib/fair/geo-clone-aggregate";
import type { SupabaseClient } from "@supabase/supabase-js";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

const rij = (campaign_name: string, month: string, conversions: number, cost: number): CampaignMonthlyRow => ({
  campaign_name, month, conversions, cost, impressions: 1000, clicks: 100, conversions_value: 0,
});
const maanden = (van: string, tot: string): string[] => {
  const uit: string[] = [];
  let [j, m] = van.split("-").map(Number);
  const [tj, tm] = tot.split("-").map(Number);
  while (j < tj || (j === tj && m <= tm)) {
    uit.push(`${j}-${String(m).padStart(2, "0")}-01`);
    m++; if (m > 12) { m = 1; j++; }
  }
  return uit;
};

const PEIL = "2026-01-31";
// Twee edities met aanloopdata: de vorige aanloop 30 conversies per maand, de huidige 20, bij
// dezelfde kosten. Ontworpen: een derde achter, een effectiviteitsvraag.
const vakbeurs: BeursInstelling = { naam: "Vakbeurs Noord", afkorting: "VKN", cadans: "annual", edities: [{ date: "2025-03-10", label: "2025" }, { date: "2026-03-09", label: "2026" }] };
// Een eerste editie: één datum, campagnes pas sinds oktober.
const expo: BeursInstelling = { naam: "Expo Zuid", afkorting: "EXZ", cadans: "custom", edities: [{ date: "2026-04-20", label: "2026" }] };
// Een beurs met edities maar zonder campagne met de afkorting.
const bouw: BeursInstelling = { naam: "Bouwexpo", afkorting: "BXP", cadans: "annual", edities: [{ date: "2026-06-01", label: "2026" }] };
// Een beurs die lang voorbij is en geen volgende editie heeft.
const oud: BeursInstelling = { naam: "Oude Beurs", afkorting: "OUD", cadans: "annual", edities: [{ date: "2025-05-01", label: "2025" }] };

const rijen: CampaignMonthlyRow[] = [
  ...maanden("2024-03", "2026-01").map((m) => rij("VKN | Search | NL", m, m < "2025-03" ? 30 : 20, 1000)),
  ...maanden("2025-10", "2026-01").map((m) => rij("EXZ | Search", m, 5, 400)),
  ...maanden("2024-03", "2025-05").map((m) => rij("OUD | Search", m, 3, 100)),
  ...maanden("2024-03", "2026-01").map((m) => rij("Merk | Brand", m, 50, 500)),
];

console.log("twee edities, de aanloop tegen dezelfde fase van de vorige:");
const feiten = bouwEditieFeiten({ beurzen: [vakbeurs, expo, bouw, oud], rijen, peildatum: PEIL });
const vkn = feiten.find((f) => f.afkorting === "VKN")!;
{
  assert(vkn?.status === "vergeleken", `vergeleken (${vkn?.status})`);
  assert(vkn.editie === "2026" && vkn.vorigeEditie === "2025", "de aankomende editie tegen de vorige");
  assert(vkn.dagenTotBeurs === 37, `37 dagen tot de beurs (${vkn.dagenTotBeurs})`);
  const d = vkn.conversies.deltaPct ?? 0;
  assert(d <= -0.3 && d >= -0.36, `conversies een derde achter (${d})`);
  assert(Math.abs(vkn.kosten.deltaPct ?? 1) <= 0.01, `kosten gelijk (${vkn.kosten.deltaPct})`);
  assert((vkn.cpa.deltaPct ?? 0) > 0.4, `CPA over dezelfde fase hoger (${vkn.cpa.deltaPct})`);
  // De merkcampagne draagt geen afkorting en telt dus niet mee: 20 per maand over ~10,5 maand.
  assert((vkn.conversies.nu ?? 0) > 200 && (vkn.conversies.nu ?? 0) < 220, `alleen de campagnes van de beurs (${vkn.conversies.nu})`);
}

console.log("eerste editie:");
const exz = feiten.find((f) => f.afkorting === "EXZ")!;
{
  assert(exz?.status === "eerste_editie", `eerste editie (${exz?.status})`);
  assert(exz.vorigeEditie === null && exz.conversies.vorige === null && exz.conversies.deltaPct === null, "geen vorige, geen verschil");
  assert(Math.round(exz.conversies.nu ?? 0) === 20, `de aanloop tot nu (${exz.conversies.nu})`);
}

console.log("geen campagnes, en een editie die lang voorbij is:");
{
  const bxp = feiten.find((f) => f.afkorting === "BXP");
  assert(bxp?.status === "geen_data", `geen campagne met de afkorting: geen_data (${bxp?.status})`);
  assert(!feiten.some((f) => f.afkorting === "OUD"), `een editie van meer dan ${VOORBIJ_NOG_TONEN_DAGEN} dagen geleden zonder opvolger valt weg`);
}

console.log("het blok:");
const blok = formatEditieFeiten(feiten, PEIL);
{
  const deel = (afk: string) => blok.slice(blok.indexOf(`(${afk})`), blok.indexOf("\n\n", blok.indexOf(`(${afk})`)));
  assert(/Status: LOOPT ACHTER OP DE VORIGE EDITIE/.test(deel("VKN")), "VKN: vast label achter");
  assert(/37 dagen tot de beurs/.test(deel("VKN")), "VKN: dagen tot de beurs");
  assert(/Conversies opgebouwd tot nu: \d+ vs \d+ op hetzelfde aantal dagen voor de vorige editie: -3\d,\d%/.test(deel("VKN")), "VKN: conversies met procent");
  assert(/effectiviteitsvraag/.test(deel("VKN")), "VKN: gelijke kosten, dus effectiviteit");
  assert(/EERSTE EDITIE: er is geen vorige editie/.test(deel("EXZ")) && /geen jaar-op-jaar/.test(deel("EXZ")), "EXZ: eerste editie, geen jaar-op-jaaroordeel");
  assert(!/ vs /.test(deel("EXZ")), "EXZ: nergens een vergelijking");
  assert(/GEEN DATA/.test(deel("BXP")), "BXP: geen data, met reden");
  assert(/INSTRUCTIE:[\s\S]*EERSTE EDITIE zeg je dat er geen vorige editie is/.test(blok), "de instructie staat in het blok");
}

console.log("klant zonder beurs: niets");
{
  assert(bouwEditieFeiten({ beurzen: [], rijen, peildatum: PEIL }).length === 0, "geen beurzen: geen feiten");
  assert(bouwEditieFeiten({ beurzen: [{ ...vakbeurs, afkorting: "" }], rijen, peildatum: PEIL }).length === 0, "beurs zonder afkorting: geen feiten (geen campagnes toe te wijzen)");
  assert(bouwEditieFeiten({ beurzen: [{ ...vakbeurs, edities: [] }], rijen, peildatum: PEIL }).length === 0, "beurs zonder edities: geen feiten");
  assert(formatEditieFeiten([], PEIL) === "", "lege tekst");
  const prompt = "## VOORBEREKENDE VERGELIJKINGEN\n- CPA: 40 vs 38";
  assert(metEditieFeiten(prompt, "") === prompt, "prompt zonder edities byte voor byte gelijk");
  assert(metEditieFeiten(prompt, blok) === `${prompt}\n\n${blok}`, "prompt met edities: het blok erachter");
}

console.log("eerdere campagnes zonder ingestelde vorige editie: geen eerste editie");
{
  // Alleen de komende datum ingevuld, maar de beurs draait al jaren campagnes: het voor de hand
  // liggende gebruik van de instellingen. "Er is geen vorige editie" zou dan verzonnen zijn.
  const xyz: BeursInstelling = { naam: "Xyz Beurs", afkorting: "XYZ", cadans: "annual", edities: [{ date: "2027-03-10", label: "2027" }] };
  const r = maanden("2024-01", "2026-11").map((m) => rij("XYZ | Search | NL", m, 25, 800));
  const [f] = bouwEditieFeiten({ beurzen: [xyz], rijen: r, peildatum: "2026-11-30" });
  assert(f?.status === "vorige_niet_ingesteld", `vorige niet ingesteld (${f?.status})`);
  const t = formatEditieFeiten([f], "2026-11-30");
  assert(/VORIGE EDITIE NIET INGESTELD/.test(t) && /het is geen eerste editie/.test(t), "het blok zegt dat het geen eerste editie is");
  assert(!/Status: EERSTE EDITIE/.test(t) && !/ vs /.test(t), "geen eerste-editiestatus en geen vergelijking");
  // Zonder die eerdere maanden is het wel een eerste editie.
  const [g] = bouwEditieFeiten({ beurzen: [xyz], rijen: r.filter((x) => x.month >= "2026-04"), peildatum: "2026-11-30" });
  assert(g?.status === "eerste_editie", `zonder eerdere campagnes: eerste editie (${g?.status})`);
  // Een andere campagne zonder de afkorting telt niet als eerdere activiteit.
  const [h] = bouwEditieFeiten({ beurzen: [xyz], rijen: [...r.filter((x) => x.month >= "2026-04"), rij("Merk | Brand", "2024-06-01", 40, 300)], peildatum: "2026-11-30" });
  assert(h?.status === "eerste_editie", `merkcampagne ervoor maakt het geen vervolgeditie (${h?.status})`);
}

console.log("te weinig volume: geen richtingslabel en geen duiding");
{
  const abc: BeursInstelling = { naam: "Abc Beurs", afkorting: "ABC", cadans: "annual", edities: [{ date: "2026-06-10", label: "2026" }, { date: "2027-06-10", label: "2027" }] };
  const conv: Record<string, number> = { "2025-09": 1, "2025-10": 1, "2025-11": 1, "2026-09": 0, "2026-10": 1, "2026-11": 0 };
  const r = maanden("2025-06", "2026-11").map((m) => rij("ABC | Search", m, conv[m.slice(0, 7)] ?? 0, 100));
  const [f] = bouwEditieFeiten({ beurzen: [abc], rijen: r, peildatum: "2026-11-30" });
  assert(f?.status === "te_weinig_volume", `te weinig volume (${f?.status}, vorige ${f?.conversies.vorige})`);
  const t = formatEditieFeiten([f], "2026-11-30");
  assert(/TE WEINIG VOLUME VOOR EEN OORDEEL/.test(t) && new RegExp(`minder dan ${MIN_CONVERSIES_VOOR_OORDEEL}`).test(t), "het label noemt de grens");
  assert(!/LOOPT ACHTER|LOOPT VOOR|effectiviteitsvraag|%/.test(t.split("INSTRUCTIE:")[0].split("\n").filter((l) => l.startsWith("- ")).join("\n")), "geen richting, geen procent, geen duiding");
}

console.log("een voorbije editie: evaluatielabel in de verleden tijd");
{
  const pvb: BeursInstelling = { naam: "Voorbij Beurs", afkorting: "PVB", cadans: "annual", edities: [{ date: "2025-09-15", label: "2025" }, { date: "2026-09-15", label: "2026" }] };
  const r = maanden("2024-09", "2026-11").map((m) => rij("PVB | Search", m, m < "2025-09-20" ? 30 : 18, 1000));
  const [f] = bouwEditieFeiten({ beurzen: [pvb], rijen: r, peildatum: "2026-11-30" });
  const t = formatEditieFeiten([f], "2026-11-30");
  assert(f?.status === "vergeleken" && (f.dagenTotBeurs ?? 0) < 0, `voorbij en vergeleken (${f?.status}, ${f?.dagenTotBeurs})`);
  assert(/Status: BLEEF ACHTER BIJ DE VORIGE EDITIE/.test(t) && !/LOOPT ACHTER/.test(t), "verleden tijd, geen 'loopt achter'");
}

console.log("ingekorte vergelijking: niet 'hele aanloop'");
{
  // De data begint midden in het venster van de vorige editie.
  const kort: BeursInstelling = { naam: "Korte Historie", afkorting: "KHS", cadans: "annual", edities: [{ date: "2025-09-15", label: "2025" }, { date: "2026-09-15", label: "2026" }] };
  const r = maanden("2025-03", "2026-11").map((m) => rij("KHS | Search", m, 30, 1000));
  const [f] = bouwEditieFeiten({ beurzen: [kort], rijen: r, peildatum: "2026-11-30" });
  const t = formatEditieFeiten([f], "2026-11-30");
  assert(f?.vergelekenVanafDagen != null, `vergeleken vanaf een later punt (${f?.vergelekenVanafDagen}, ${f?.status})`);
  assert(!/hele aanloop/.test(t), "nergens 'hele aanloop' als het een ingekort stuk is");
  assert(new RegExp(`vanaf ${f?.vergelekenVanafDagen} dagen voor de beurs tot de beurs`).test(t), "het stuk staat erbij");
}

async function lezen() {
console.log("lezen: ondergrens, paginering, afgekapt is geen blok");
  assert(ondergrens([vakbeurs]) === "2023-03-01", `een cadans voor het eerste venster (${ondergrens([vakbeurs])})`);
  assert(ondergrens([{ ...vakbeurs, edities: [] }]) === null, "zonder editiedatum geen ondergrens");

  // Een nep-client: client_settings met de beurs, en ads_campaign_monthly die per range antwoordt.
  const maak = (alle: CampaignMonthlyRow[], log: string[]) => ({
    from(tabel: string) {
      const filters: Record<string, unknown> = {};
      let bereik: [number, number] | null = null;
      const q: Record<string, unknown> = {
        select: () => q, eq: () => q, order: () => q,
        gte: (k: string, v: unknown) => { filters.gte = v; return q; },
        lte: (k: string, v: unknown) => { filters.lte = v; return q; },
        range: (a: number, b: number) => { bereik = [a, b]; return q; },
        maybeSingle: () => Promise.resolve({ data: { rai_events: { events: [{ name: vakbeurs.naam, abbrev: "vkn", cadence: "annual", editions: vakbeurs.edities }] } }, error: null }),
        then: (ok: (v: unknown) => unknown) => {
          if (tabel === "ads_campaign_monthly") {
            log.push(`gte=${filters.gte} lte=${filters.lte} range=${bereik}`);
            const [a, b] = bereik ?? [0, 999];
            return Promise.resolve({ data: alle.slice(a, b + 1), error: null }).then(ok);
          }
          return Promise.resolve({ data: [], error: null }).then(ok);
        },
      };
      return q;
    },
  }) as unknown as SupabaseClient;

  const log: string[] = [];
  const uit = await editieFeitenContext(maak(rijen.filter((r) => r.campaign_name.startsWith("VKN")), log), "c", PEIL);
  assert(/LOOPT ACHTER OP DE VORIGE EDITIE/.test(uit.promptContext), "de context levert het blok");
  assert(log.length > 0 && log.every((l) => l.startsWith("gte=2023-03-01 lte=2026-01-31 range=")), `met onder- en bovengrens en range (${log[0]})`);

  const veel: CampaignMonthlyRow[] = Array.from({ length: 26_000 }, (_, i) => rij(`VKN | ${i}`, "2025-06-01", 1, 1));
  const afgekapt = await editieFeitenContext(maak(veel, []), "c", PEIL);
  assert(afgekapt.promptContext === "", "afgekapte lezing: geen blok in plaats van een valse achterstand");
}

void lezen().then(() => {
console.log("de maandroute zet het blok in stap 1 en stap 13, niet in de deliverable:");
{
  const route = readFileSync(join(process.cwd(), "app/api/analysis/monthly/route.ts"), "utf8");
  const stap1 = route.slice(route.indexOf('runNarrativeStep(1, "Macro & Portfolio Performance"'), route.indexOf("## NIVEAU 2 DATA"));
  assert(stap1.includes("${metEditieFeiten(comparisonFactsText, editieFeitenText)}"), "stap 1: naast de voorberekende vergelijkingen");
  const stap13 = route.slice(route.indexOf("stepNumber: 13,"), route.indexOf("steps.push(conclusion);"));
  assert(/metEditieFeiten\([\s\S]*geoCloneGoogleText[\s\S]*editieFeitenText\)/.test(stap13), "stap 13: na de sub-accounts");
  const structured = readFileSync(join(process.cwd(), "lib/analysis/monthly-structured.ts"), "utf8");
  assert(!/editieFeiten|Beursedities/i.test(structured), "de eindlaag schrijft geen eigen beurssectie: 'full' is wat het model zei");
}

if (failed > 0) { console.error(`\n${failed} mislukt`); process.exit(1); }
console.log("\nalles geslaagd");
});
