// Het oordeel van de poort rls-scheiding over een viewer met één klant (lib/auth/rls-beperkt.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/auth/__rls_beperkt_test.ts
//
// De poort zelf maakt proefgebruikers in de live database en draait dus niet in de tests. Wat hier
// staat is de zelftest van zijn oordeel: een database die de klantgrens houdt moet slagen, de
// database van vóór migratie 118 (bureau-only) moet falen op precies de lekken uit A7, en een meting
// die niets zegt (token geweigerd, effect onbekend) mag niet als geslaagd lezen.

import { beoordeelBeperkteGebruiker, type BeperktGemeten, type BeperktVerwacht } from "./rls-beperkt";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const t = (rijen: number | null, status = 200) => ({ status, rijen });
const verwacht: BeperktVerwacht = { klant: "a1", accounts: 1, factCore: 10, googleMetrics: 5 };

/** Wat een database met migratie 118 teruggeeft. */
function goed(): BeperktGemeten {
  return {
    accounts: t(1), factCore: t(10), googleMetrics: t(5),
    eigenGesprek: t(1), eigenBerichten: t(1), anderGesprek: t(0), anderBerichten: t(0),
    portfolioSynthese: t(0), groepsleden: t(1),
    schrijven: [
      { label: "assistant-bericht in eigen gesprek", status: 403, effect: false },
      { label: "bericht in ander gesprek", status: 403, effect: false },
      { label: "gesprek aanmaken", status: 403, effect: false },
      // Een update zonder policy is bij PostgREST een 204 met nul rijen: ook een weigering.
      { label: "titel wijzigen", status: 204, effect: false },
    ],
    zonderKlant: { accounts: t(0), factCore: t(0) },
  };
}

function falend(o: ReturnType<typeof beoordeelBeperkteGebruiker>): string[] {
  return o.gemeten ? o.eisen.filter((e) => !e.ok).map((e) => e.label) : [];
}

// ── Een database die de grens houdt ──────────────────────────────────────────
{
  const o = beoordeelBeperkteGebruiker(verwacht, goed());
  check("goed: gemeten", o.gemeten);
  check("goed: geen enkele eis faalt", falend(o).length === 0, falend(o).join(" | "));
  check("goed: alle eisen staan erin (11 lezen + 4 schrijven)", o.gemeten && o.eisen.length === 15);
}

// ── De database van vóór 118: het hele bureau, en schrijven lukt ─────────────
// Getallen uit de lokale nabootsing: bureau A met drie klanten van elk 10 fact_core-rijen.
{
  const g = goed();
  g.accounts = t(3); g.factCore = t(30); g.googleMetrics = t(15);
  g.anderGesprek = t(1); g.anderBerichten = t(2);
  g.portfolioSynthese = t(1); g.groepsleden = t(2);
  g.schrijven = g.schrijven.map((s) => ({ ...s, status: 201, effect: true }));
  g.zonderKlant = { accounts: t(3), factCore: t(30) };
  const o = beoordeelBeperkteGebruiker(verwacht, g);
  const f = falend(o);
  check("lek: gemeten", o.gemeten);
  check("lek: de klantenlijst valt op", f.some((l) => l.includes("account(s)")));
  check("lek: fact_core valt op", f.some((l) => l.includes("fact_core-rijen")));
  check("lek: google_metrics valt op", f.some((l) => l.includes("google_metrics")));
  check("lek: het gesprek van een collega valt op", f.some((l) => l.includes("andere klant van zijn bureau niet")));
  check("lek: de prompt-injectie valt op", f.some((l) => l.includes("assistant")));
  check("lek: de viewer zonder klant valt op", f.some((l) => l.includes("zonder klant ziet geen account")));
  check("lek: de portfolio-synthese valt op", f.some((l) => l.includes("portfolio-synthese")));
  check("lek: de groepsleden vallen op", f.some((l) => l.includes("groep")));
  check("lek: alleen de eigen kant blijft goed", f.length === 13, `${f.length} gefaald: ${f.join(" | ")}`);
}

// ── Eén lek tegelijk wordt ook gevonden ──────────────────────────────────────
{
  const g = goed(); g.schrijven[0] = { ...g.schrijven[0], status: 201, effect: true };
  check("alleen de injectie: precies die eis faalt", falend(beoordeelBeperkteGebruiker(verwacht, g)).length === 1);
  const h = goed(); h.schrijven[3] = { ...h.schrijven[3], status: 204, effect: true };
  check("een 204 MET effect is geen weigering", falend(beoordeelBeperkteGebruiker(verwacht, h)).length === 1);
}

// ── Te streng is ook fout: legitieme toegang moet blijven ─────────────────────
{
  const g = goed(); g.accounts = t(0); g.factCore = t(0); g.eigenGesprek = t(0); g.eigenBerichten = t(0);
  g.groepsleden = t(0);
  const f = falend(beoordeelBeperkteGebruiker(verwacht, g));
  check("dichtgetimmerd: de eigen klant kwijt faalt", f.length === 5, f.join(" | "));
}

// ── Niet gemeten is niet geslaagd ────────────────────────────────────────────
{
  const g = goed(); g.accounts = t(0, 401); g.factCore = t(0, 401);
  const o = beoordeelBeperkteGebruiker(verwacht, g);
  check("token geweigerd: niet gemeten", !o.gemeten && o.reden.includes("token geweigerd"));

  const h = goed(); h.anderGesprek = t(null, 500);
  check("geen telling: niet gemeten", !beoordeelBeperkteGebruiker(verwacht, h).gemeten);

  // De synthese is RLS met alleen een select-grant: een 403 daarop zou als "ziet niets" lezen.
  const k = goed(); k.portfolioSynthese = t(0, 403);
  const ok = beoordeelBeperkteGebruiker(verwacht, k);
  check("synthese geweigerd: niet gemeten", !ok.gemeten && ok.reden.includes("portfolio-synthese"));

  const i = goed(); i.schrijven[2] = { ...i.schrijven[2], effect: null };
  const oi = beoordeelBeperkteGebruiker(verwacht, i);
  check("effect onbekend: niet gemeten", !oi.gemeten && oi.reden.includes("gesprek aanmaken"));

  const j = beoordeelBeperkteGebruiker({ ...verwacht, accounts: 0 }, goed());
  check("klant zonder account: niet gemeten", !j.gemeten);
}

// ── dashboard_indelingen (migratie 119) ──────────────────────────────────────
{
  const metIndelingen = (eigen: number, ander: number, bureau: number, status = 200): BeperktGemeten => ({
    ...goed(), indelingen: { eigenKlant: t(eigen, status), andereKlant: t(ander, status), bureaustandaard: t(bureau, status) },
  });
  const o = beoordeelBeperkteGebruiker(verwacht, metIndelingen(1, 0, 1));
  check("indelingen goed: geen eis faalt, drie eisen erbij", o.gemeten && falend(o).length === 0 && o.eisen.length === 18, falend(o).join(" | "));
  const lek = falend(beoordeelBeperkteGebruiker(verwacht, metIndelingen(1, 1, 1)));
  check("indelingen lek: de rij van de andere klant valt op", lek.length === 1 && lek[0].includes("andere klant"), lek.join(" | "));
  const dicht = falend(beoordeelBeperkteGebruiker(verwacht, metIndelingen(0, 0, 0)));
  check("indelingen dichtgetimmerd: eigen klant en bureaustandaard kwijt vallen op", dicht.length === 2, dicht.join(" | "));
  const geweigerd = beoordeelBeperkteGebruiker(verwacht, metIndelingen(0, 0, 0, 403));
  check("indelingen geweigerd: niet gemeten", !geweigerd.gemeten && geweigerd.reden.includes("indeling"));
  const zonder = beoordeelBeperkteGebruiker(verwacht, { ...goed(), indelingen: null });
  check("zonder de tabel (null): dezelfde 15 eisen als voorheen", zonder.gemeten && zonder.eisen.length === 15);
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
