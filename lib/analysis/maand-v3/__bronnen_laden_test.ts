// Test: de bronnen van het feitenblad worden volledig geladen (lib/analysis/maand-v3/bronnen-laden.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__bronnen_laden_test.ts
//
// Review B1 op de run van 8 december (GO4 #21, #59, #86): de route las de 300 duurste zoekwoordrijen
// van 3.421 en de advertentiegroepen zonder paginering (1.084 rijen, PostgREST stopt op 1.000). Op het
// blad stond EXACT november daardoor op 9.526,61 kosten, werkelijk 12.904,71, en de cijferpoort dwong
// die foute som af. Deze nep-Supabase speelt het plafond van 1.000 rijen per verzoek na; de rijen zijn
// verzonnen in dezelfde vorm (aantallen zoals op 8 december, bedragen niet).

import type { SupabaseClient } from "@supabase/supabase-js";
import { afkappingBijLimiet, duursteRijen, laadAdvertentiegroepenMaanden, laadZoekwoordenMaanden } from "./bronnen-laden";
import { bouwFeitenblad, zoekFeiten } from "./feitenblad";
import { toetsTekst } from "./cijferpoort";
import { lfInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

type Rij = Record<string, unknown>;
const PLAFOND = 1000;

/** Een nep-Supabase: filters op client_id en month, sorteren, en hooguit 1.000 rijen per verzoek. */
function nepSupabase(tabellen: Record<string, Rij[]>): { client: SupabaseClient; verzoeken: () => number } {
  let verzoeken = 0;
  const bouw = (rijen: Rij[]) => {
    let r = [...rijen];
    const sorteer: Array<[string, boolean]> = [];
    let bereik: [number, number] | null = null;
    let limiet: number | null = null;
    const b = {
      select: () => b,
      eq: (k: string, v: unknown) => { r = r.filter((x) => x[k] === v); return b; },
      gte: (k: string, v: string) => { r = r.filter((x) => String(x[k]) >= v); return b; },
      lte: (k: string, v: string) => { r = r.filter((x) => String(x[k]) <= v); return b; },
      order: (k: string, o?: { ascending?: boolean }) => { sorteer.push([k, o?.ascending !== false]); return b; },
      range: (a: number, z: number) => { bereik = [a, z]; return b; },
      limit: (n: number) => { limiet = n; return b; },
      then: (ok: (v: { data: Rij[]; error: null }) => unknown) => {
        verzoeken += 1;
        const s = [...r].sort((x, y) => {
          for (const [k, op] of sorteer) {
            const a = x[k] as number | string, c = y[k] as number | string;
            if (a !== c) return (a < c ? -1 : 1) * (op ? 1 : -1);
          }
          return 0;
        });
        const [a, z] = bereik ?? [0, s.length - 1];
        const deel = s.slice(a, Math.min(z + 1, a + PLAFOND, limiet ?? Infinity));
        return Promise.resolve({ data: deel, error: null }).then(ok);
      },
    };
    return b;
  };
  const client = { from: (t: string) => bouw(tabellen[t] ?? []) } as unknown as SupabaseClient;
  return { client, verzoeken: () => verzoeken };
}

// Deterministisch pseudo-toeval: dezelfde rijen bij elke run.
let zaad = 7;
const toeval = () => { zaad = (zaad * 1103515245 + 12345) % 2147483648; return zaad / 2147483648; };

// 3.421 zoekwoordrijen over drie maanden, EXACT en PHRASE, met veel goedkope rijen in de staart.
const zoekwoorden: Rij[] = [];
for (let i = 0; i < 3421; i++) {
  const maand = ["2026-09-01", "2026-10-01", "2026-11-01"][i % 3];
  const kosten = Math.round((i < 200 ? 20 + toeval() * 60 : toeval() * 12) * 100) / 100;
  zoekwoorden.push({ id: i + 1, client_id: "nep", month: maand, match_type: i % 7 < 4 ? "EXACT" : "PHRASE", keyword_text: `kw ${i}`, cost: kosten, conversions: 0, clicks: 3, impressions: 40 });
}
// 1.084 advertentiegroeprijen over 13 maanden; november heeft er 159.
const groepen: Rij[] = [];
const maanden = Array.from({ length: 13 }, (_, i) => { const d = new Date(Date.UTC(2025, 10 + i, 1)); return d.toISOString().slice(0, 10); });
let gid = 0;
for (const m of maanden) {
  const n = m === "2026-11-01" ? 159 : Math.floor((1084 - 159) / 12) + (m === "2025-11-01" ? (1084 - 159) % 12 : 0);
  for (let j = 0; j < n; j++) groepen.push({ id: ++gid, client_id: "nep", month: m, campaign_name: `Campagne ${j % 5}`, ad_group_name: `Groep ${j}`, cost: 10 + j, conversions: 1, conversions_value: 50, clicks: 5, impressions: 100 });
}

const somEXACT = zoekwoorden.filter((r) => r.month === "2026-11-01" && r.match_type === "EXACT").reduce((a, r) => a + Number(r.cost), 0);
const { client, verzoeken } = nepSupabase({ ads_keyword_performance_monthly: zoekwoorden, ads_adgroup_monthly: groepen });

async function main(): Promise<void> {
  const kw = await laadZoekwoordenMaanden(client, "nep", "2026-09-01", "2026-11-30");
  check("alle 3.421 zoekwoordrijen, voorbij het plafond van 1.000", kw.data.length === 3421 && !kw.afgekapt, `${kw.data.length} ${kw.afgekapt}`);
  check("in pagina's van 1.000 (4 verzoeken)", verzoeken() === 4, String(verzoeken()));
  const ag = await laadAdvertentiegroepenMaanden(client, "nep", "2025-11-01", "2026-11-30");
  check("alle 1.084 advertentiegroeprijen, ook de 159 van november", ag.data.length === 1084 && ag.data.filter((r) => r.month === "2026-11-01").length === 159, String(ag.data.length));
  const krap = await laadZoekwoordenMaanden(client, "nep", "2026-09-01", "2026-11-30", 2000);
  check("een bron die op zijn maximum stopt, zegt dat (afgekapt)", krap.afgekapt && krap.data.length === 2000);

  // Het blad op de volledige rijen: de matchtypesom is de som over ALLE rijen.
  const blad = bouwFeitenblad(lfInvoer({ zoekwoorden: kw.data }));
  const exact = zoekFeiten(blad, { niveau: "zoekwoordtype", naam: "EXACT", metriek: "kosten", relatie: "waarde", periode: "2026-11" })[0];
  check("EXACT november op het blad = de som over alle rijen", !!exact && Math.abs(exact.waarde - somEXACT) < 0.005, `${exact?.waarde} tegen ${somEXACT}`);
  // Zo ging het op 8 december: de 300 duurste rijen geven een andere som, en die kreeg een id.
  const oud = bouwFeitenblad(lfInvoer({ zoekwoorden: duursteRijen(zoekwoorden, 300) }));
  const oudExact = zoekFeiten(oud, { niveau: "zoekwoordtype", naam: "EXACT", metriek: "kosten", relatie: "waarde", periode: "2026-11" })[0];
  check("(de 300 duurste rijen gaven een te lage som: het patroon van 8 december)", !!oudExact && oudExact.waarde < somEXACT - 100, `${oudExact?.waarde} tegen ${somEXACT}`);
  const juisteZin = `EXACT had in november ${blad.valuta ? "US$ " : ""}${somEXACT.toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kosten.`;
  check("de juiste som gaat door de poort", toetsTekst(juisteZin, blad).zinnen[0]?.uitkomst === "goed", `${juisteZin} -> ${toetsTekst(juisteZin, blad).zinnen[0]?.uitkomst}`);

  // Een bron die de route met een limiet laadt (advertenties 100, doelgroepen 100): bij precies de
  // limiet is hij afgekapt, eronder niet.
  check("afkappingBijLimiet: 100 van 100 is afgekapt", afkappingBijLimiet("ads_creative_performance", new Array(100).fill({}), 100)?.geladen === 100);
  check("afkappingBijLimiet: 99 van 100 niet", afkappingBijLimiet("ads_creative_performance", new Array(99).fill({}), 100) === null);

  console.log(`bronnen-laden: ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
