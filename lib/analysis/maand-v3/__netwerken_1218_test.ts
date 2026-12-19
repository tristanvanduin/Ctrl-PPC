// Test: de netwerklezer van de maandanalyse en de bedrading van ronde 18 december in de maandroute.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__netwerken_1218_test.ts
//
// Jury maandrun 18 december 2026: "Netwerken deels bekeken" was een zelfgemaakt excuus. Er waren 106 rijen, waarvan 90
// met kosten; de .limit(100) in de route liet alleen rijen zonder kosten weg, en de dekking noemde dat een afkapping.
// Nu: alle rijen (gepagineerd), afgekapt alleen als de lezer zelf op zijn plafond stopt, en de prompt krijgt de rijen met
// kosten met een regel over wat erbuiten viel. Daarnaast: de route geeft de cijferpoort de eigen data van de stap mee
// (de bron), en zet het blok "Sinds de focusmaand" in het klantdocument. Verzonnen namen en bedragen.

import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { laadNetwerkenMaanden, netwerkRijenVoorPrompt, MAX_NETWERKRIJEN_PROMPT } from "./bronnen-laden";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}
type Rij = Record<string, unknown>;

/** Een nep-Supabase met het plafond van 1.000 rijen per verzoek en sorteren op meer kolommen. */
function nep(rijen: Rij[]): SupabaseClient {
  const bouw = () => {
    let r = [...rijen];
    const sorteer: string[] = [];
    let bereik: [number, number] = [0, 999];
    const b = {
      select: () => b,
      eq: (k: string, v: unknown) => { r = r.filter((x) => x[k] === v); return b; },
      gte: (k: string, v: string) => { r = r.filter((x) => String(x[k]) >= v); return b; },
      lte: (k: string, v: string) => { r = r.filter((x) => String(x[k]) <= v); return b; },
      order: (k: string) => { sorteer.push(k); return b; },
      range: (a: number, z: number) => { bereik = [a, z]; return b; },
      limit: () => b,
      then: (ok: (v: { data: Rij[]; error: null }) => unknown) => {
        const s = [...r].sort((x, y) => { for (const k of sorteer) { if (x[k] !== y[k]) return String(x[k]) < String(y[k]) ? -1 : 1; } return 0; });
        return Promise.resolve({ data: s.slice(bereik[0], Math.min(bereik[1] + 1, bereik[0] + 1000)), error: null }).then(ok);
      },
    };
    return b;
  };
  return { from: () => bouw() } as unknown as SupabaseClient;
}

async function main(): Promise<void> {
  // 106 rijen, 16 zonder kosten (de vorm van de run van 18 december).
  const rijen: Rij[] = Array.from({ length: 106 }, (_, i) => ({
    id: i + 1, client_id: "nep", month: ["2026-09-01", "2026-10-01", "2026-11-01"][i % 3], campaign_name: `Campagne ${i % 40}`,
    network_type: ["SEARCH", "SEARCH_PARTNERS", "CONTENT"][i % 3], cost: i < 16 ? 0 : 10 + i, conversions: i % 5, conversions_value: 0, clicks: 5, impressions: 50,
  }));
  const g = await laadNetwerkenMaanden(nep(rijen), "nep", "2026-08-01", "2026-11-30");
  check("lezer: alle 106 rijen, niet afgekapt", g.data.length === 106 && !g.afgekapt, `${g.data.length} ${g.afgekapt}`);
  const veel: Rij[] = Array.from({ length: 2500 }, (_, i) => ({ id: i + 1, client_id: "nep", month: "2026-11-01", campaign_name: `C${i}`, network_type: "SEARCH", cost: 1 }));
  const g2 = await laadNetwerkenMaanden(nep(veel), "nep", "2026-08-01", "2026-11-30");
  check("lezer: voorbij het plafond van 1.000 rijen per verzoek", g2.data.length === 2500 && !g2.afgekapt, `${g2.data.length}`);
  const g3 = await laadNetwerkenMaanden(nep(veel), "nep", "2026-08-01", "2026-11-30", 2000);
  check("lezer: afgekapt alleen op het eigen plafond", g3.afgekapt);

  const p = netwerkRijenVoorPrompt(rijen);
  check("prompt: alleen de rijen met kosten (90)", p.rijen.length === 90 && p.rijen.every((r) => Number(r.cost) > 0), String(p.rijen.length));
  check("prompt: de regel noemt de 16 rijen zonder kosten, geen 'deels bekeken'", /16 rijen zonder kosten/.test(p.buiten ?? "") && !/deels/i.test(p.buiten ?? ""), String(p.buiten));
  const groot = netwerkRijenVoorPrompt(veel);
  check(`prompt: hooguit ${MAX_NETWERKRIJEN_PROMPT} rijen, de rest met hun kosten als regel`, groot.rijen.length === MAX_NETWERKRIJEN_PROMPT && /2400 rijen met samen 2400\.00 kosten/.test(groot.buiten ?? ""), String(groot.buiten));
  check("prompt: zonder iets erbuiten geen regel", netwerkRijenVoorPrompt(rijen.slice(16, 30)).buiten === null);

  // ── De maandroute ──
  const route = readFileSync("app/api/analysis/monthly/route.ts", "utf8");
  check("route: de netwerken via laadNetwerkenMaanden, geen .limit(100) meer", /laadNetwerkenMaanden\(supabase, clientId, monthsAgo\(3\), periodEnd\)/.test(route) && !/ads_network_performance_monthly"\)\.select\("\*"\)[^\n]*\.limit\(100\)/.test(route));
  check("route: netwerk afgekapt alleen uit de lezer", /if \(networkRes\.afgekapt\) zetAfgekapt\("netwerk"/.test(route) && !/afkappingBijLimiet\("ads_network_performance_monthly"/.test(route));
  check("route: de prompt van stap 12 via netwerkRijenVoorPrompt", /netwerkRijenVoorPrompt\(networkData/.test(route));
  check("route: de cijferpoort krijgt de eigen data van de stap", /doorCijferpoort\(parsed, `\$\{message\}\$\{feitenbladVoorStap\(stepNumber\)\}`\)/.test(route) && /pasCijferpoortToe\(parsed, feitenblad, \{ bron \}\)/.test(route));
  check("route: de synthese krijgt geen stapconclusies als bron", /doorCijferpoort\(conclusieOngetoetst, `\$\{strategieTabel\}\$\{feitenbladVoorStap\(13\)\}`\)/.test(route));
  check("route: het blok 'Sinds de focusmaand' in het klantdocument", /lopendeMaandBlok\(\{/.test(route) && /evaluatiepunten, lopendeMaand \}\)/.test(route));
  check("route: evaluaties in het verleden worden gemeten", /evaluatiepuntOpDatum\(e, vandaagRapport/.test(route));
}

main().then(() => {
  console.log(`netwerken en bedrading 18 december: ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}, (e) => { console.error(e); process.exit(1); });
