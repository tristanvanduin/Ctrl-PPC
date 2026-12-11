// De wijzigingsgeschiedenis in de maandanalyse (A2 van de foutenlijst, GO1).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__wijzigingen_test.ts
//
// De maandrun van 8 december (november 2026) kreeg "Recente wijzigingen (laatste 60 dagen)" vanaf de
// dag van de run: november was leeg, de herstructurering van 1 december (200 rijen op één dag,
// nieuwe campagnes, een budget van 425 naar 65) stond er als "recent", en de analyse adviseerde wat
// de klant net zelf had gedaan. Nep-data die dat patroon naspeelt; namen geanonimiseerd.

import { readFileSync } from "node:fs";
import { splitsWijzigingen, wijzigingenSectie, afgekaptUitRuns, laadWijzigingenVoorMaand, zonderMicros, type WijzigingRij } from "./wijzigingen";
import { bladerWijzigingen, type ChangeEvent } from "../api/google-ads";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) { passed += 1; console.log(`  PASS  ${label}`); } else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

// 200 rijen op 1 december (de herstructurering), geen enkele in november.
const herstructurering: WijzigingRij[] = Array.from({ length: 200 }, (_, i) => ({
  change_datetime: `2026-12-01T07:${String(42 + Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}+00:00`,
  change_type: i === 0 ? "UPDATE" : "CREATE",
  resource_type: i === 0 ? "CAMPAIGN_BUDGET" : i < 120 ? "AD_GROUP_CRITERION" : "AD_GROUP_AD",
  campaign_name: i === 0 ? "Alfa TOF" : i < 100 ? "Alfa Sofa Dec 2026" : "Alfa Sectional Dec 2026",
  old_value: i === 0 ? '{"amountMicros":"425000000"}' : '""',
  new_value: i === 0 ? '{"amountMicros":"65000000"}' : '""',
}));

console.log("\n1. Splitsen op de analysemaand");
{
  const { inMaand, naMaand } = splitsWijzigingen([...herstructurering, { change_datetime: "2026-10-15T10:00:00Z", change_type: "UPDATE", resource_type: "CAMPAIGN", campaign_name: "Oud" }], "2026-11-30");
  check("november: geen rijen", inMaand.length === 0);
  check("december: alle 200 rijen staan NA de analysemaand", naMaand.length === 200);
  check("oktober (vóór de analysemaand) valt weg", ![...inMaand, ...naMaand].some((r) => r.campaign_name === "Oud"));
}

console.log("\n2. De sectie voor de prompt: twee gelabelde blokken, geen 'recent'");
{
  const tekst = wijzigingenSectie({ rijen: herstructurering, periodEnd: "2026-11-30", afgekapt: null, oudsteBekend: "2026-12-01T07:42:00Z" });
  check("blok 'in de analysemaand (2026-11)'", /### Wijzigingen in de analysemaand \(2026-11\)/.test(tekst));
  check("november heet onbekend, niet 'geen wijzigingen' (de geschiedenis dekt november niet)", /Onbekend: de bewaarde geschiedenis dekt 2026-11 niet/.test(tekst) && !/Geen wijzigingen gevonden/.test(tekst));
  check("blok 'NA de analysemaand (al uitgevoerd)'", /### Wijzigingen NA de analysemaand \(al uitgevoerd, 2026-12-01 t\/m 2026-12-01\)/.test(tekst));
  check("opdracht: niet opnieuw adviseren, evalueren", /Adviseer ze niet opnieuw/.test(tekst) && /evalueer het effect/.test(tekst));
  check("de stand van vandaag is niet die van de analysemaand", /NIET de stand van de analysemaand/.test(tekst));
  // Sinds de jury van 11 december 2026 omgerekend (zonderMicros): "425000000 micros" belandde anders zo in het rapport.
  check("de budgetwijziging staat erin, in bedragen", /Alfa TOF, van budget 425,00 naar budget 65,00/.test(tekst), tekst);
  check("de rest geteld per dag, campagne en soort (geen 200 regels)", /- en 175 meer, geteld:/.test(tekst) && /\dx 2026-12-01: AD_GROUP_CRITERION CREATE op Alfa Sofa Dec 2026/.test(tekst) && tekst.split("\n").length < 60, String(tekst.split("\n").length));
  check("geen 'recent'", !/\brecent/i.test(tekst));
  check("geen e-mailadres in de prompt", !/@/.test(tekst));
}

console.log("\n3. De status van de bron");
{
  const afgekapt = wijzigingenSectie({ rijen: herstructurering, periodEnd: "2026-11-30", afgekapt: true });
  check("afgekapt: 'zeg nooit geen wijzigingen'", /AFGEKAPT/.test(afgekapt) && /Zeg nooit dat er geen wijzigingen waren/.test(afgekapt));
  const leegAfgekapt = wijzigingenSectie({ rijen: [], periodEnd: "2026-11-30", afgekapt: true });
  check("ook zonder rijen een sectie als de bron afgekapt was", /AFGEKAPT/.test(leegAfgekapt));
  check("zonder rijen en niet afgekapt: geen sectie", wijzigingenSectie({ rijen: [], periodEnd: "2026-11-30", afgekapt: false }) === "");
  const volledig = wijzigingenSectie({
    rijen: [{ change_datetime: "2026-11-12T09:00:00Z", change_type: "UPDATE", resource_type: "CAMPAIGN", campaign_name: "Bravo BOF", old_value: "a", new_value: "b" }],
    periodEnd: "2026-11-30", afgekapt: false, oudsteBekend: "2026-10-01T00:00:00Z",
  });
  check("een wijziging in de maand staat in het eerste blok", /### Wijzigingen in de analysemaand \(2026-11\)\n- 2026-11-12: UPDATE \(CAMPAIGN\) op Bravo BOF/.test(volledig), volledig);
  check("zonder wijzigingen erna: geen tweede blok", !/NA de analysemaand/.test(volledig));

  check("afgekapt uit de nieuwste run met de dataset", afgekaptUitRuns([
    { dataset_results: [{ name: "ads_account_monthly", success: true }] },
    { dataset_results: [{ name: "ads_change_history", success: true, afgekapt: true }] },
    { dataset_results: [{ name: "ads_change_history", success: true, afgekapt: false }] },
  ]) === true);
  check("een mislukte ophaal telt niet; de run ervoor beslist", afgekaptUitRuns([
    { dataset_results: [{ name: "ads_change_history", success: false }] },
    { dataset_results: [{ name: "ads_change_history", success: true, afgekapt: false }] },
  ]) === false);
  check("een run van vóór de vlag (200 rijen, geen veld): onbekend", afgekaptUitRuns([{ dataset_results: [{ name: "ads_change_history", success: true, rows: 200 }] }]) === null);
  check("geen run: onbekend", afgekaptUitRuns([]) === null);
}

async function bladeren(): Promise<void> {
console.log("\n4. Doorbladeren in de sync (bladerWijzigingen)");
{
  const ev = (t: string, n: string): ChangeEvent => ({ changeDateTime: t, resourceType: "AD_GROUP_AD", changeResourceName: n, campaignName: "X", changeType: "CREATE", oldValue: '""', newValue: '""', userEmail: "", changedFields: null });
  // Drie pagina's van 3 (per pagina 3), de grens-rij komt op de volgende pagina terug.
  const alle = [
    ev("2026-12-08 10:00:00", "a"), ev("2026-12-07 10:00:00", "b"), ev("2026-12-06 10:00:00", "c"),
    ev("2026-12-05 10:00:00", "d"), ev("2026-12-04 10:00:00", "e"), ev("2026-12-03 10:00:00", "f"),
    ev("2026-12-02 10:00:00", "g"),
  ];
  const grenzen: Array<string | null> = [];
  const pagina = async (tot: string | null) => { grenzen.push(tot); return alle.filter((e) => tot == null || e.changeDateTime <= tot).slice(0, 3); };
  const r = await bladerWijzigingen(pagina, { perPagina: 3, maxPaginas: 10 });
  check("alle 7 wijzigingen, zonder dubbele", r.events.length === 7, String(r.events.length));
  check("niet afgekapt", r.afgekapt === false);
  check("de tweede pagina begint bij de oudste van de eerste", grenzen[1] === "2026-12-06 10:00:00");

  const plafond = await bladerWijzigingen(pagina, { perPagina: 3, maxPaginas: 2 });
  check("op het plafond: afgekapt", plafond.afgekapt === true && plafond.paginas === 2);

  // Een volle pagina met allemaal hetzelfde moment: geen voortgang, dus afgekapt, en geen eindeloze lus.
  const zelfde = Array.from({ length: 5 }, (_, i) => ev("2026-12-01 07:42:52", `r${i}`));
  const vast = await bladerWijzigingen(async () => zelfde.slice(0, 3), { perPagina: 3, maxPaginas: 10 });
  check("geen voortgang: afgekapt en gestopt", vast.afgekapt === true && vast.paginas <= 3, `${vast.paginas}`);
  check("minder dan een volle pagina: compleet in één keer", (await bladerWijzigingen(async () => alle.slice(0, 2), { perPagina: 3 })).afgekapt === false);
}

}

// Een nep-PostgREST zoals het echte: hooguit 1.000 rijen per antwoord, filters, volgorde en range.
function nepPostgrest(rijen: Record<string, unknown>[]) {
  return {
    from() {
      const filters: Array<(r: Record<string, unknown>) => boolean> = [];
      const orders: Array<[string, boolean]> = [];
      let van = 0, tot = Infinity, limiet = Infinity;
      const b = {
        select() { return b; },
        eq(k: string, v: unknown) { filters.push((r) => r[k] === v); return b; },
        gte(k: string, v: string) { filters.push((r) => String(r[k]) >= v); return b; },
        lte(k: string, v: string) { filters.push((r) => String(r[k]) <= v); return b; },
        order(k: string, o?: { ascending?: boolean }) { orders.push([k, o?.ascending !== false]); return b; },
        range(a: number, z: number) { van = a; tot = z; return b; },
        limit(n: number) { limiet = n; return b; },
        then(ok: (u: { data: Record<string, unknown>[]; error: null }) => unknown) {
          const uit = rijen.filter((r) => filters.every((f) => f(r))).sort((x, y) => {
            for (const [k, op] of orders) { const c = String(x[k]).localeCompare(String(y[k]), undefined, { numeric: true }); if (c !== 0) return op ? c : -c; }
            return 0;
          });
          return Promise.resolve(ok({ data: uit.slice(van, Math.min(tot + 1, van + Math.min(1000, limiet))), error: null }));
        },
      };
      return b;
    },
  };
}

async function lezing(): Promise<void> {
console.log("\n4b. De lezing van de maandvariant: de analysemaand en erna apart (review fase A)");
{
  // 1.200 rijen na de maand (een bulk aan uitsluitingen) en 3 in de maand. Eén lezing nieuwste eerst met
  // een plafond van 1.000 (PostgREST) liet de analysemaand weg, en de sectie zei dan "Geen wijzigingen".
  const na = Array.from({ length: 1200 }, (_, i) => ({ id: 10_000 + i, client_id: "k", change_datetime: `2026-12-0${1 + (i % 8)}T08:00:${String(i % 60).padStart(2, "0")}Z`, resource_type: "CAMPAIGN_CRITERION", change_type: "CREATE", campaign_name: "Alfa TOF", old_value: '""', new_value: '""' }));
  const inNov = [3, 12, 25].map((d, i) => ({ id: i + 1, client_id: "k", change_datetime: `2026-11-${String(d).padStart(2, "0")}T09:00:00Z`, resource_type: "CAMPAIGN", change_type: "UPDATE", campaign_name: "Bravo BOF", old_value: "a", new_value: "b" }));
  const db = nepPostgrest([...na, ...inNov]);
  const oud = await (db as unknown as { from(): { select(): { eq(k: string, v: string): { gte(k: string, v: string): { lte(k: string, v: string): { order(k: string, o: object): { limit(n: number): PromiseLike<{ data: WijzigingRij[] }> } } } } } } })
    .from().select().eq("client_id", "k").gte("change_datetime", "2026-11-01").lte("change_datetime", "2026-12-09T23:59:59").order("change_datetime", { ascending: false }).limit(2000);
  check("(ter vergelijking: de oude ene lezing mist de hele analysemaand)", splitsWijzigingen(oud.data, "2026-11-30").inMaand.length === 0);
  const gelezen = await laadWijzigingenVoorMaand(db as never, "k", "2026-11-30", "2026-12-09");
  check("de analysemaand apart gelezen: alle 3", gelezen.inMaand.length === 3 && gelezen.inMaandAfgekapt === false, String(gelezen.inMaand.length));
  check("na de maand doorgebladerd: alle 1.200", gelezen.naMaand.length === 1200 && gelezen.naMaandAfgekapt === false, String(gelezen.naMaand.length));
  const tekst = wijzigingenSectie({ rijen: [...gelezen.inMaand, ...gelezen.naMaand], periodEnd: "2026-11-30", afgekapt: false, oudsteBekend: "2026-10-01T00:00:00Z", inMaandLezingAfgekapt: gelezen.inMaandAfgekapt, naMaandLezingAfgekapt: gelezen.naMaandAfgekapt });
  check("de sectie noemt de wijzigingen van november, niet 'geen wijzigingen'", /- 2026-11-25: UPDATE \(CAMPAIGN\) op Bravo BOF/.test(tekst) && !/Geen wijzigingen gevonden/.test(tekst));
  const plafond = await laadWijzigingenVoorMaand(db as never, "k", "2026-11-30", "2026-12-09", 1000);
  check("op het plafond: afgekapt gemeld", plafond.naMaandAfgekapt === true);
}
}

async function hoofd(): Promise<void> {
await bladeren();
await lezing();
console.log("\n5. Bedrading");
{
  const el = readFileSync(new URL("./expert-layers.ts", import.meta.url).pathname, "utf8");
  check("de maandvariant gebruikt de nieuwe sectie", /if \(periodEnd\) return wijzigingenVoorMaand\(/.test(el) && /wijzigingenSectie\(\{/.test(el));
  check("de maandvariant leest de analysemaand en erna apart", /laadWijzigingenVoorMaand\(supabase, clientId, periodEnd,/.test(el) && !/\.limit\(2000\)/.test(el));
  const en = readFileSync(new URL("./enrichment.ts", import.meta.url).pathname, "utf8");
  check("de verrijking geeft de analysemaand mee bij de maandanalyse", /fetchEnhancedChangeHistory\(supabase, clientId, 60, sopType === "monthly" \? analysisDate : undefined\)/.test(en));
}

// Jury maandrun 11 december 2026, punt i: "budgetverhoging naar 425000000 micros". De sync bewaart de ruwe JSON van
// Google; de sectie voor het model rekent de micros om.
check("micros: een budget in micros wordt een bedrag", zonderMicros('{"campaignBudget":{"amountMicros":"425000000"}}') === "budget 425,00", zonderMicros('{"campaignBudget":{"amountMicros":"425000000"}}'));
check("micros: de andere velden blijven, met het bedrag omgerekend", /^budget 20,00 \(/.test(zonderMicros('{"campaignBudget":{"name":"Remarketing","amountMicros":"20000000"}}')) && !/20000000/.test(zonderMicros('{"campaignBudget":{"name":"Remarketing","amountMicros":"20000000"}}')));
check("micros: kale tekst met micros", zonderMicros("425000000 micros") === "425,00");
check("micros: gewone tekst blijft", zonderMicros("ENABLED") === "ENABLED");
const microsSectie = wijzigingenSectie({ rijen: [{ change_datetime: "2026-11-24T10:00:00", change_type: "UPDATE", resource_type: "CAMPAIGN_BUDGET", campaign_name: "Search Omega", old_value: '{"campaignBudget":{"amountMicros":"175000000"}}', new_value: '{"campaignBudget":{"amountMicros":"425000000"}}' }], periodEnd: "2026-11-30", afgekapt: false });
check("micros: de sectie voor het model noemt geen micros meer", /van budget 175,00 naar budget 425,00/.test(microsSectie) && !/Micros/.test(microsSectie), microsSectie);

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
}

void hoofd();
