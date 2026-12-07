// Wachtende voorstellen: Vandaag (en de chat) tellen hetzelfde als "Wat nu" op het Overzicht.
// Draaien: tsx --tsconfig ./tsconfig.json lib/overzicht/__wachtende_voorstellen_test.ts
//
// Wat deze test vasthoudt (besluit eigenaar 7 december 2026): voor dezelfde klant en dezelfde rijen
// van sprint_hypotheses geven beide plekken hetzelfde aantal wachtende voorstellen en hetzelfde
// zwaarste voorstel. De ene kant is het logboek zoals het Overzicht het leest (leesLogboek op een nep-
// database, dan watNuItems); de andere de zuivere samenvatting (wachtendeVoorstellen).

import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeSupabase } from "../decision/__fake_supabase";
import { leesLogboek } from "./logboek-lezer";
import { watNuItems } from "./trechter";
import { telWachtend, wachtendePerKlant, wachtendeVoorstellen } from "./wachtende-voorstellen";
import type { HypotheseRij } from "./logboek";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const NU = new Date("2026-12-07T09:00:00Z");
const dagenTerug = (d: number) => new Date(NU.getTime() - d * 86_400_000).toISOString();

type Rij = HypotheseRij & { client_id: string; status: string };
const K = "klant-a";
const rijen: Rij[] = [
  // Oud (buiten het venster van dertig dagen): telt mee in het aantal, is geen regel.
  ...Array.from({ length: 12 }, (_, i): Rij => ({ id: `oud-${i}`, client_id: K, status: "pending", hypothesis: `Oud ${i}`, ice_total: 9.5, source: "google_ads_monthly", created_at: "2026-08-01T08:00:00Z" })),
  // Tien in het venster: alleen de acht nieuwste zijn regels (VOORSTELLEN_MAX), en daarvan wint de hoogste ICE.
  ...Array.from({ length: 10 }, (_, i): Rij => ({ id: `nieuw-${i}`, client_id: K, status: "pending", hypothesis: `Nieuw ${i}`, ice_total: i === 9 ? 9.9 : i === 4 ? 8.1 : 5 + i / 10, source: i % 2 ? "meta_biweekly" : "google_ads_weekly", created_at: dagenTerug(i + 1) })),
  { id: "leeg", client_id: K, status: "pending", hypothesis: "", ice_total: 10, created_at: dagenTerug(1) },
  { id: "ontbreekt", client_id: K, status: "pending", hypothesis: null, ice_total: 10, created_at: dagenTerug(1) },
  { id: "klaar", client_id: K, status: "completed", hypothesis: "Al beoordeeld", ice_total: 10, created_at: dagenTerug(1) },
  { id: "ander", client_id: "klant-b", status: "pending", hypothesis: "Van een ander", ice_total: 7, created_at: dagenTerug(2) },
];

async function main(): Promise<void> {
  console.log("Overzicht en Vandaag tellen hetzelfde");
  const sb = new FakeSupabase();
  sb.seed("sprint_hypotheses", rijen as unknown as Record<string, unknown>[]);
  const log = await leesLogboek(sb as unknown as SupabaseClient, K, { nu: NU, meld: () => {} });
  const watNuBoven = watNuItems(log.items, "blended").find((i) => i.soort === "voorstel");

  // De Vandaag-kant leest de wachtende rijen (status pending) van alle klanten in één verzoek.
  const wachtend = rijen.filter((r) => r.status === "pending");
  const vandaag = wachtendePerKlant(wachtend, NU);
  const a = vandaag.find((k) => k.clientId === K);
  check("hetzelfde aantal als 'In totaal wachten er N' op het Overzicht", !!a && a.aantal === log.wachtOpOordeel && a.aantal === 22, `${a?.aantal} tegen ${log.wachtOpOordeel}`);
  check("hetzelfde zwaarste voorstel als bovenaan Wat nu", !!a?.zwaarste && `voorstel:${a.zwaarste.id}` === watNuBoven?.id && a.zwaarste.titel === watNuBoven?.titel, `${a?.zwaarste?.id} tegen ${watNuBoven?.id}`);
  check("... en dat is de hoogste ICE onder de acht nieuwste, niet een oude of de negende", a?.zwaarste?.id === "nieuw-4" && a.zwaarste.ice === 8.1, a?.zwaarste?.id);
  check("het kanaal komt mee", a?.zwaarste?.kanaal === "google");
  check("een andere klant telt apart", vandaag.find((k) => k.clientId === "klant-b")?.aantal === 1);
  check("de zwaarste ICE eerst", vandaag.map((k) => k.clientId).join() === "klant-a,klant-b");

  console.log("Randen");
  check("lege en ontbrekende hypothese tellen niet, zoals de telling in de database", telWachtend([{ hypothesis: "" }, { hypothesis: null }, { hypothesis: "x" }]) === 1);
  const alleenOud = wachtendeVoorstellen(rijen.filter((r) => r.id.startsWith("oud-")), NU);
  check("alleen oude voorstellen: wel een aantal, geen zwaarste (Wat nu toont ze ook niet)", alleenOud.aantal === 12 && alleenOud.zwaarste === null);
  check("niets wacht: de klant staat er niet", wachtendePerKlant([], NU).length === 0);
  const tekst = wachtendeVoorstellen([{ id: "t", hypothesis: "Met tekst-ICE", ice_total: "7.5" as unknown as number, created_at: dagenTerug(1) }], NU);
  check("een ICE als tekst (numeric uit PostgREST) wordt een getal", tekst.zwaarste?.ice === 7.5, String(tekst.zwaarste?.ice));

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
