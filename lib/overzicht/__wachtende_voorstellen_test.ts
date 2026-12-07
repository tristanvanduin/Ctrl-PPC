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
import { telWachtend, wachtendVoorVandaag, wachtendePerKlant, wachtendeVoorstellen } from "./wachtende-voorstellen";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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

  // Review 7 december 2026: twee gevallen waarin Wat nu een ander zwaarste voorstel toonde dan Vandaag.
  console.log("Demo en een vol logboek");
  {
    // De demo: leesLogboek voegt verzonnen voorbeelden toe, met een voorstel met ICE 7,7 van gisteren.
    // Vandaag en de chat lezen alleen de echte rijen; Wat nu zet het voorbeeld daarom achteraan.
    const demoRijen: Rij[] = [
      { id: "echt", client_id: "demo-greentech", status: "pending", hypothesis: "Echt voorstel", ice_total: 7.7, source: "microsoft_ads_monthly", created_at: dagenTerug(2) },
      { id: "lager", client_id: "demo-greentech", status: "pending", hypothesis: "Lager voorstel", ice_total: 6, source: "google_ads_weekly", created_at: dagenTerug(1) },
    ];
    const db = new FakeSupabase();
    db.seed("sprint_hypotheses", demoRijen as unknown as Record<string, unknown>[]);
    const demoLog = await leesLogboek(db as unknown as SupabaseClient, "demo-greentech", { nu: NU, meld: () => {}, demo: true });
    const metVoorbeeld = demoLog.items.filter((i) => i.soort === "voorstel");
    check("de demo heeft een verzonnen voorstel in het logboek (anders toetst dit niets)", metVoorbeeld.some((i) => i.voorbeeld));
    const boven = watNuItems(demoLog.items, "blended").find((i) => i.soort === "voorstel");
    const zelf = wachtendeVoorstellen(demoRijen, NU);
    check("demo: Wat nu zet hetzelfde zwaarste voorstel bovenaan als Vandaag en de chat", boven?.id === `voorstel:${zelf.zwaarste?.id}` && zelf.zwaarste?.id === "echt", `${boven?.id} tegen ${zelf.zwaarste?.id}`);
    check("demo: het voorbeeld staat wel in Wat nu, achter de echte", watNuItems(demoLog.items, "blended", 10).filter((i) => i.soort === "voorstel").at(-1)?.voorbeeld === true);

    // Een vol logboek: meer dan LOGBOEK_MAX regels in dertig dagen, en het zwaarste voorstel is ouder dan veertig ervan.
    const druk = new FakeSupabase();
    druk.seed("sprint_hypotheses", [
      { id: "zwaar", client_id: K, status: "pending", hypothesis: "Zwaar en ouder", ice_total: 9.1, source: "google_ads_monthly", created_at: dagenTerug(25) },
    ] as unknown as Record<string, unknown>[]);
    druk.seed("client_notes", Array.from({ length: 50 }, (_, i) => ({ id: `n${i}`, client_id: K, title: `Notitie ${i}`, content: "x", created_at: dagenTerug(i / 10), is_todo: false, done: false })));
    druk.seed("generation_jobs", Array.from({ length: 30 }, (_, i) => ({ job_id: `j${i}`, client_id: K, job_type: "weekly_sop", status: "completed", channel: "google_ads", completed_at: dagenTerug(i / 10), updated_at: dagenTerug(i / 10) })));
    const drukLog = await leesLogboek(druk as unknown as SupabaseClient, K, { nu: NU, meld: () => {} });
    check("vol logboek: er zijn genoeg regels om af te kappen (anders toetst dit niets)", drukLog.items.length >= 40, String(drukLog.items.length));
    check("vol logboek: Wat nu toont het zwaarste voorstel, zoals Vandaag", watNuItems(drukLog.items, "blended").find((i) => i.soort === "voorstel")?.id === "voorstel:zwaar"
      && wachtendeVoorstellen([{ id: "zwaar", hypothesis: "Zwaar en ouder", ice_total: 9.1, created_at: dagenTerug(25) }], NU).zwaarste?.id === "zwaar");
  }

  console.log("Vandaag in demo-modus");
  {
    const gemengd: (HypotheseRij & { client_id: string })[] = [
      { id: "d1", client_id: "demo-greentech", hypothesis: "Demo", ice_total: 7, created_at: dagenTerug(1) },
      { id: "e1", client_id: "echte-klant", hypothesis: "Echt", ice_total: 9, created_at: dagenTerug(1) },
    ];
    check("demo: het blok toont de demoklant, niet niets", wachtendVoorVandaag(gemengd, { demo: true, nu: NU }).map((k) => k.clientId).join() === "demo-greentech");
    check("buiten de demo: alle klanten", wachtendVoorVandaag(gemengd, { demo: false, nu: NU }).length === 2);
    const hook = readFileSync(join(import.meta.dirname, "../feed/use-today-feed.ts"), "utf8");
    check("de hook zet het blok in demo-modus niet meer op null", !/wachtendRes\.error \|\| demoMode/.test(hook) && /wachtendVoorVandaag\(rijen, \{ demo: demoMode/.test(hook));
    const rook = readFileSync(join(import.meta.dirname, "../../scripts/rookproef.mjs"), "utf8");
    // Sinds 7 december 2026 (besluit eigenaar: "God view mag nooit de standaard zijn") is /vandaag?demo=1
    // zonder sessie de cockpit in demomodus, niet meer de God View-demo. De rookproef logt niet in en
    // eist het blok daar. Dat het blok er zonder sessie echt staat, is volgens de code zo maar in de
    // browser nog te bewijzen (firstErr in use-today-feed.ts laat het weg; zie de rookproef).
    check("de rookproef eist het blok op /vandaag?demo=1", /\["vandaag", `\$\{BASIS\}\/vandaag\?demo=1`, \[\], true, "\[data-wachtend-per-klant\]"\]/.test(rook));
    check("... en zegt erbij dat dat in de browser nog te bewijzen is, en waarom", /IN DE BROWSER NOG TE BEWIJZEN/.test(rook) && /firstErr/.test(rook));
    // De eis is de aanwezigheid van het blok, niet een voorstel van de demo: het attribuut staat er ook bij 0.
    const blok = readFileSync(join(import.meta.dirname, "../../components/today/wachtende-voorstellen.tsx"), "utf8");
    check("het attribuut staat op de sectie, ook bij 0 klanten (de rookproef toetst dus alleen aanwezigheid)",
      /<section [^>]*data-wachtend-per-klant=\{stand\.perKlant\.length\}/.test(blok));
    check("de rookproef opent God View als demo en als upsell",
      /\["god-view demo", `\$\{BASIS\}\/god-view\?demo=1`, \[\], true\]/.test(rook) && /\["god-view upsell", `\$\{BASIS\}\/god-view`, \[\], false\]/.test(rook));
    const pagina = readFileSync(join(import.meta.dirname, "../../app/(app)/vandaag/page.tsx"), "utf8");
    check("... en dat klopt nog: Vandaag rendert altijd de cockpit, ook zonder sessie met ?demo=1",
      /return <TodayFeed[ />]/.test(pagina) && !/GodViewDemo|GodMode|AgencyGodView|searchParams/.test(pagina));
  }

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
