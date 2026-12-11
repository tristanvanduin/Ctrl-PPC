// De opslag van de maandanalyse (lib/analysis/maand-opslag.ts) tegen een nep-Supabase die doet wat
// Postgres doet: een decimaal in een integer-kolom weigeren.
//
// Waarom (11 december 2026): sop_recommendations.ice_impact/_confidence/_ease zijn integer, de
// maandcode rekende ze met een decimaal (9,5), en de insert werd stil geweigerd. 0 aanbevelingen
// voor alle vier de maandcadansen, elke maandtaak zonder recommendation_id, en de run zei
// "saved: true". Op de oude code (de functie in app/api/analysis/monthly/route.ts, zonder
// afronding en zonder foutcontrole) faalt test 1 (0 aanbevelingen, taken zonder koppeling) en
// test 3 (geen melding, geen opruimen).
//
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__maand_opslag_test.ts

import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { koppelAanbevelingIds, persistMonthlyStructuredData, maandOpslagMelding } from "./maand-opslag";
import { iceVoorOpslag, voegBijnaGelijkeTakenSamen, taakSleutel, eisOpslag } from "./sop-opslag";
import type { NormalizedFinding } from "./canonicalize";

let fouten = 0;
const check = (naam: string, ok: boolean, detail = ""): void => {
  if (ok) console.log(`  ok  ${naam}`);
  else { fouten += 1; console.error(`  FOUT ${naam}${detail ? `\n       ${detail}` : ""}`); }
};

// ── Nep-Supabase ────────────────────────────────────────────────────────────

const INTEGER_KOLOMMEN: Record<string, string[]> = {
  sop_recommendations: ["ice_impact", "ice_confidence", "ice_ease"],
};

type Rij = Record<string, unknown> & { id: string };

function nepSupabase(opts: { weigerTabel?: string; omgekeerd?: boolean; begin?: Record<string, Rij[]> } = {}) {
  const tabellen: Record<string, Rij[]> = { sop_insights: [], sop_recommendations: [], sop_tasks: [], ...(opts.begin ?? {}) };
  let volgnummer = 0;
  const client = {
    from(tabel: string) {
      return {
        insert(rijen: Record<string, unknown>[]) {
          return {
            async select(_kolommen: string) {
              if (opts.weigerTabel === tabel) return { data: null, error: { message: `nep: ${tabel} weigert` } };
              for (const rij of rijen) {
                for (const kolom of INTEGER_KOLOMMEN[tabel] ?? []) {
                  const v = rij[kolom];
                  if (v !== null && v !== undefined && !Number.isInteger(v)) {
                    return { data: null, error: { message: `invalid input syntax for type integer: "${String(v)}"` } };
                  }
                }
              }
              const nieuw = rijen.map((r) => ({ ...r, id: `${tabel}-${++volgnummer}` }));
              tabellen[tabel].push(...nieuw);
              // RETURNING belooft geen volgorde: met `omgekeerd` komt hij andersom terug.
              const terug = nieuw.map((r) => ({ id: r.id, hypothesis: (r as Record<string, unknown>).hypothesis }));
              return { data: opts.omgekeerd ? terug.reverse() : terug, error: null };
            },
          };
        },
        // update(...).eq(...).eq(...).eq(...).not("id", "in", "(a,b)"): genoeg van PostgREST voor `vervang`.
        update(waarden: Record<string, unknown>) {
          const filters: Array<(r: Rij) => boolean> = [];
          const bouwer = {
            eq(kolom: string, waarde: unknown) { filters.push((r) => r[kolom] === waarde); return bouwer; },
            not(kolom: string, _op: string, lijst: string) { const ids = lijst.replace(/[()]/g, "").split(","); filters.push((r) => !ids.includes(String(r[kolom]))); return bouwer; },
            then(ok: (v: { error: null }) => unknown) {
              for (const r of tabellen[tabel]) if (filters.every((f) => f(r))) Object.assign(r, waarden);
              return Promise.resolve({ error: null }).then(ok);
            },
          };
          return bouwer;
        },
        delete() {
          return {
            async in(_kolom: string, ids: string[]) {
              tabellen[tabel] = tabellen[tabel].filter((r) => !ids.includes(r.id));
              return { data: null, error: null };
            },
          };
        },
      };
    },
  };
  return { client: client as unknown as SupabaseClient, tabellen };
}

// ── Een maandrun zoals op 11 december: decimale ICE, drie keer dezelfde validatietaak ──

const bevinding = (id: string): NormalizedFinding => ({
  finding_id: id, step: 3, issue_cluster: "tracking_cvr_drop", entity_name: "Heel account", entity_type: "account",
  metric: "CVR", current_value: 1.2, previous_value: 2.4, change_pct: -50, severity: "high", insight_type: "anomaly",
  cause: "meting", is_seasonal: false, is_structural: true, action_required: true,
} as unknown as NormalizedFinding);

const aanbeveling = (i: number, ice: [number, number, number]) => ({
  cluster_id: `c${i}`, thread_id: `t${i}`, phase: "immediate", hypothesis: `Hypothese ${i}`, expected_result: "x", measurement_metric: "CVR",
  timeframe: "Deze week", rationale: "r", ice_impact: ice[0], ice_confidence: ice[1], ice_ease: ice[2], ice_total: (ice[0] + ice[1] + ice[2]) / 3,
});

const VALIDATIE = "Valideer tracking en conversiemeting voor Heel account voordat bied- of budgetwijzigingen live gaan";
const taak = (rec: number, handeling: string, priority: string, dagen: number, campagne: string | null = null) => ({
  recommendation_index: rec, cluster_id: `c${rec}`, thread_id: `t${rec}`, phase: "immediate",
  title: `Validatie: ${handeling}`.slice(0, 80),
  description: `Handeling: ${handeling}. Object: Object ${rec}. Meet via CVR binnen Deze week.`,
  action_type: "audit", owner: "specialist", affected_campaign: campagne, affected_adgroup: null, affected_keyword: null,
  current_value: null, target_value: "CVR", priority, frequency: "direct", due_date_days: dagen,
});

const structured = {
  clusters: [0, 1, 2].map((i) => ({ cluster_id: `c${i}`, related_finding_ids: [`f${i}`] })),
  recommendations: [aanbeveling(0, [9.5, 9.4, 5.5]), aanbeveling(1, [8.5, 8.8, 6.2]), aanbeveling(2, [6.5, 7, 6])],
  tasks: [
    taak(0, VALIDATIE, "high", 5, "Campagne B"),
    taak(1, VALIDATIE, "critical", 3),
    taak(2, VALIDATIE, "high", 4),
    taak(0, "Sluit product 123 uit in Campagne A", "medium", 7),
  ],
} as unknown as Parameters<typeof persistMonthlyStructuredData>[0]["structured"];

const basis = {
  clientId: "klant-x", analysisId: null, sopType: "monthly", analysisDate: "2026-12-11",
  curatedFindings: ["f0", "f1", "f2"].map(bevinding), structured,
};

async function main(): Promise<void> {
// ── 1. Decimale ICE: wordt afgerond en opgeslagen, taken hangen aan hun aanbeveling ──

console.log("1. opslaan met decimale ICE-waarden");
{
  const { client, tabellen } = nepSupabase();
  const opslag = await persistMonthlyStructuredData({ supabase: client, ...basis });
  check("ok", opslag.ok, JSON.stringify(opslag));
  check("3 aanbevelingen in sop_recommendations (was 0)", tabellen.sop_recommendations.length === 3, String(tabellen.sop_recommendations.length));
  const eerste = tabellen.sop_recommendations[0];
  check("9,5 / 9,4 / 5,5 staat als 10 / 9 / 6", eerste?.ice_impact === 10 && eerste?.ice_confidence === 9 && eerste?.ice_ease === 6, JSON.stringify(eerste));
  check("totaal uit de opgeslagen delen (8,3)", eerste?.ice_total === 8.3, String(eerste?.ice_total));
  const recIds = new Set(tabellen.sop_recommendations.map((r) => r.id));
  check("elke taak hangt aan een opgeslagen aanbeveling", tabellen.sop_tasks.length > 0 && tabellen.sop_tasks.every((t) => recIds.has(String(t.recommendation_id))),
    JSON.stringify(tabellen.sop_tasks.map((t) => t.recommendation_id)));
  check("bevindingen staan aan hun aanbeveling", tabellen.sop_recommendations.every((r) => typeof r.insight_id === "string"));
  // Samenvoegen: drie keer dezelfde validatie wordt één taak, de vierde blijft.
  check("4 taken worden 2 (drie keer dezelfde validatie samengevoegd)", tabellen.sop_tasks.length === 2 && opslag.samengevoegdeTaken === 2,
    tabellen.sop_tasks.map((t) => t.title).join(" | "));
  const validatie = tabellen.sop_tasks.find((t) => String(t.title).startsWith("Validatie: Valideer"));
  check("de samengevoegde taak houdt de hoogste prioriteit", validatie?.priority === "critical", String(validatie?.priority));
  check("... hangt aan de aanbeveling van die taak (index 1)", validatie?.recommendation_id !== undefined && validatie?.recommendation_id === tabellen.sop_recommendations[1]?.id);
  check("... en noemt de andere twee aanbevelingen", /Geldt ook voor: "Hypothese 0"; "Hypothese 2"/.test(String(validatie?.description)), String(validatie?.description));
  check("... zonder campagne, want de delen waren het daar niet over eens", validatie?.affected_campaign === null);
  check("tellers kloppen met de tabellen", opslag.inzichten === 3 && opslag.aanbevelingen === 3 && opslag.taken === 2);
}

// ── 2. De taak met de vroegste termijn wint de termijn ──
console.log("2. samenvoegen: termijn en volgorde");
{
  const { taken } = voegBijnaGelijkeTakenSamen(structured.tasks as unknown as Parameters<typeof voegBijnaGelijkeTakenSamen>[0]);
  check("vroegste termijn (3 dagen)", taken[0].due_date_days === 3, String(taken[0].due_date_days));
  check("volgorde van de eerste keer blijft", taken[1].title.startsWith("Validatie: Sluit product"));
  // Bijna gelijk: hoofdletters, spaties en leestekens tellen niet; een ander getal wel.
  const a = taak(0, "Verhoog het bod met +20% op Campagne A", "high", 3);
  const b = taak(1, "verhoog  het bod met +20% op campagne A!", "high", 3);
  const c = taak(2, "Verhoog het bod met +10% op Campagne A", "high", 3);
  check("hoofdletters, spaties en leestekens: zelfde sleutel", taakSleutel(a) === taakSleutel(b));
  check("ander percentage: andere sleutel", taakSleutel(a) !== taakSleutel(c));
  // Zonder "Handeling:" (de korte cadans): titel plus object.
  const z1 = { ...a, description: "vrije tekst", title: "Pauzeer zoekwoord x" };
  const z2 = { ...z1, affected_campaign: "Andere campagne" };
  check("zonder handeling: zelfde titel op een ander object blijft apart", taakSleutel(z1) !== taakSleutel(z2));
}

// ── 3. Een weigering wordt gemeld, en wat al stond wordt opgeruimd ──
console.log("3. weigering van sop_tasks");
{
  const { client, tabellen } = nepSupabase({ weigerTabel: "sop_tasks" });
  const opslag = await persistMonthlyStructuredData({ supabase: client, ...basis });
  check("ok is false", opslag.ok === false);
  check("de fout noemt de tabel en de reden", /sop_tasks.*nep: sop_tasks weigert/.test(opslag.fout ?? ""), String(opslag.fout));
  check("bevindingen en aanbevelingen van deze aanroep zijn weer weg", tabellen.sop_insights.length === 0 && tabellen.sop_recommendations.length === 0,
    `${tabellen.sop_insights.length} / ${tabellen.sop_recommendations.length}`);
  check("opgeruimd", opslag.opgeruimd === true);
  check("de melding zegt dat opslaan mislukte", maandOpslagMelding(opslag).startsWith("Opslaan van bevindingen, aanbevelingen en taken mislukt"));
}
console.log("3b. een niet-afgeronde waarde zou geweigerd worden (de nep-database werkt)");
{
  const { client } = nepSupabase();
  const r = await client.from("sop_recommendations").insert([{ ice_impact: 9.5 }]).select("id");
  let gegooid = "";
  try { eisOpslag(r, "aanbevelingen opslaan"); } catch (e) { gegooid = e instanceof Error ? e.message : String(e); }
  check("integer-kolom weigert 9.5, en eisOpslag gooit", /integer: "9.5"/.test(gegooid), gegooid);
}

// ── 4. iceVoorOpslag ──
console.log("4. iceVoorOpslag");
{
  const r = iceVoorOpslag({ ice_impact: 6.5, ice_confidence: 0.2, ice_ease: 12, ice_total: 6.23 });
  check("6,5 -> 7; onder 1 -> 1; boven 10 -> 10", r.ice_impact === 7 && r.ice_confidence === 1 && r.ice_ease === 10, JSON.stringify(r));
  const leeg = iceVoorOpslag({ ice_impact: Number.NaN, ice_confidence: 5, ice_ease: 5, ice_total: 5.04 });
  check("geen getal -> null, totaal blijft het gegeven totaal (afgerond)", leeg.ice_impact === null && leeg.ice_total === 5, JSON.stringify(leeg));
}

// ── 5. Bedrading: elke insert in de drie tabellen loopt via de gedeelde regels ──
console.log("5. bedrading");
{
  const route = readFileSync("app/api/analysis/monthly/route.ts", "utf8");
  check("de maandroute schrijft niet meer zelf in sop_insights/sop_recommendations/sop_tasks",
    !/from\("sop_(insights|recommendations|tasks)"\)\s*\.insert/.test(route.replace(/\s+/g, " ").replace(/\) \./g, ").")));
  check("de maandroute meldt een mislukte opslag (4 paden: Google, Meta, LinkedIn, Microsoft)",
    (route.match(/return opslagMisluktAntwoord\(/g) ?? []).length === 4, String((route.match(/return opslagMisluktAntwoord\(/g) ?? []).length));
  const kort = readFileSync("lib/analysis/extract-structured.ts", "utf8");
  check("de korte cadans rondt de ICE-delen ook af voor sop_recommendations", /\.\.\.iceVoorOpslag\(rec\)/.test(kort));
}

// ── 6. Review ronde 3 ──
console.log("6. K5: een nieuwe maandrun sluit de open punten van de vorige af");
{
  const oud = (tabel: string, id: string, status: string, sopType = "monthly", client = "klant-x"): Rij => ({ id, client_id: client, sop_type: sopType, status, tabel });
  const { client, tabellen } = nepSupabase({ begin: {
    sop_recommendations: [oud("r", "oud-r1", "open"), oud("r", "oud-r2", "in_behandeling"), oud("r", "oud-r3", "open", "weekly"), oud("r", "oud-r4", "open", "monthly", "klant-y")],
    sop_tasks: [oud("t", "oud-t1", "open"), oud("t", "oud-t2", "afgerond")],
  } });
  const opslag = await persistMonthlyStructuredData({ supabase: client, ...basis });
  const status = (tabel: string, id: string) => tabellen[tabel].find((r) => r.id === id)?.status;
  check("ok, en vorigeVervangen", opslag.ok && opslag.vorigeVervangen === true, JSON.stringify(opslag));
  check("een open aanbeveling en taak van de vorige maandrun: vervangen", status("sop_recommendations", "oud-r1") === "vervangen" && status("sop_tasks", "oud-t1") === "vervangen");
  check("in behandeling of afgerond blijft staan", status("sop_recommendations", "oud-r2") === "in_behandeling" && status("sop_tasks", "oud-t2") === "afgerond");
  check("een andere cadans of klant blijft open", status("sop_recommendations", "oud-r3") === "open" && status("sop_recommendations", "oud-r4") === "open");
  check("de nieuwe punten blijven open", tabellen.sop_recommendations.filter((r) => !String(r.id).startsWith("oud")).every((r) => r.status === "open") && tabellen.sop_tasks.filter((r) => !String(r.id).startsWith("oud")).every((r) => r.status === "open"));
}
{
  const { client, tabellen } = nepSupabase({ weigerTabel: "sop_tasks", begin: { sop_recommendations: [{ id: "oud-r1", client_id: "klant-x", sop_type: "monthly", status: "open" }] } });
  await persistMonthlyStructuredData({ supabase: client, ...basis });
  check("K5: een mislukte opslag sluit niets af", tabellen.sop_recommendations.find((r) => r.id === "oud-r1")?.status === "open");
}
console.log("6b. klein 7: de taken hangen aan hun aanbeveling, ook als RETURNING de volgorde omdraait");
{
  const { client, tabellen } = nepSupabase({ omgekeerd: true });
  await persistMonthlyStructuredData({ supabase: client, ...basis });
  const hyp = new Map(tabellen.sop_recommendations.map((r) => [r.id, r.hypothesis]));
  const sluit = tabellen.sop_tasks.find((t) => String(t.title).startsWith("Validatie: Sluit product"));
  check("de taak van aanbeveling 0 hangt aan 'Hypothese 0'", hyp.get(String(sluit?.recommendation_id)) === "Hypothese 0", String(hyp.get(String(sluit?.recommendation_id))));
  const validatie = tabellen.sop_tasks.find((t) => String(t.title).startsWith("Validatie: Valideer"));
  check("de samengevoegde taak hangt aan 'Hypothese 1'", hyp.get(String(validatie?.recommendation_id)) === "Hypothese 1");
  check("koppelAanbevelingIds: dubbele hypotheses elk één keer", JSON.stringify(koppelAanbevelingIds(["a", "a", "b"], [{ id: "3", hypothesis: "b" }, { id: "2", hypothesis: "a" }, { id: "1", hypothesis: "a" }])) === JSON.stringify(["2", "1", "3"]));
  check("koppelAanbevelingIds: niet te vinden is null", koppelAanbevelingIds(["x"], [{ id: "1", hypothesis: "y" }])[0] === null);
}
console.log("6c. klein 8: dezelfde handeling op een tegenstrijdig object blijft apart");
{
  const a = taak(0, "Verlaag het bod op Merkterm met 10%", "high", 3, "Campagne A");
  const b = { ...taak(1, "Verlaag het bod op Merkterm met 10%", "high", 3, "Campagne B"), affected_adgroup: "Merkterm" };
  const { taken, samengevoegd } = voegBijnaGelijkeTakenSamen([a, b] as unknown as Parameters<typeof voegBijnaGelijkeTakenSamen>[0]);
  check("twee taken, elk met zijn object", taken.length === 2 && samengevoegd === 0 && taken[0].affected_campaign === "Campagne A" && taken[1].affected_adgroup === "Merkterm", JSON.stringify(taken.map((t) => [t.affected_campaign, t.affected_adgroup])));
}

if (fouten > 0) {
  console.error(`\n${fouten} fout(en)`);
  process.exit(1);
}
console.log("\nalles ok");
}

main().catch((e) => { console.error(e); process.exit(1); });
