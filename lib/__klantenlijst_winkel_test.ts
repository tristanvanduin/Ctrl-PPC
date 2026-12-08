// De klantenwinkel in de browser (lib/clients.ts, lib/visible-clients.ts).
//
// Wat hier vastligt: de lijst komt uit GET /api/klanten en NIET meer uit localStorage (de oude kopie
// van het platformblob wordt opgeruimd en nooit gelezen); de demoklant staat er in demo-modus pas bij
// als na de lading vaststaat dat er geen sessie is (geen flits bij een ingelogde bureaugebruiker), en
// in demo-modus vooraan; een gebruiker zonder bureau krijgt dat apart te horen (zonderBureau); een
// mislukte opslag van de zichtbaarheid herlaadt de lijst en gooit; één verzoek tegelijk en vijf minuten bewaren; een fout bewaart niets en laat de vorige
// lijst staan; forceer start altijd een nieuw verzoek en een ouder antwoord overschrijft geen nieuwer;
// uitloggen maakt een lopend verzoek ongeldig; en de server rendert de begintoestand, ook als de
// winkel al gevuld is (anders een hydratatiefout bij ?demo=1). Zie docs/klantenlijst-per-bureau.md.
//
// Draaien: tsx --tsconfig ./tsconfig.json lib/__klantenlijst_winkel_test.ts

import { createElement } from "react";
import { renderToString } from "react-dom/server";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) { passed += 1; console.log("  PASS  " + label); }
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

// ── Nep-browser ─────────────────────────────────────────────────────────────
const opslag = (m: Map<string, string>) => ({
  getItem: (k: string) => m.get(k) ?? null,
  setItem: (k: string, v: string) => { m.set(k, String(v)); },
  removeItem: (k: string) => { m.delete(k); },
});
const local = new Map<string, string>();
const session = new Map<string, string>();
const events: Record<string, number> = {};
const loc = { search: "", pathname: "/", href: "http://x/", hostname: "x" };
const nepWindow = {
  location: loc,
  localStorage: opslag(local),
  sessionStorage: opslag(session),
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: (e: Event) => { events[e.type] = (events[e.type] ?? 0) + 1; return true; },
};

interface Antwoord { status: number; body: unknown }
let fetches: string[] = [];
let antwoord: Antwoord = { status: 200, body: { sessie: false, isPlatform: false, zichtbareIds: null, klanten: [] } };
let openhouden = false;
let open: Array<(a: Antwoord) => void> = [];
/** Het antwoord van /api/data/* (de opslag van de zichtbaarheid). */
let dataAntwoord: Antwoord = { status: 200, body: { data: [] } };
function nepFetch(url: string): Promise<Response> {
  fetches.push(url);
  const maak = (a: Antwoord) => new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
  if (url.startsWith("/api/data/")) return Promise.resolve(maak(dataAntwoord));
  if (openhouden) return new Promise((los) => { open.push((a) => los(maak(a))); });
  return Promise.resolve(maak(antwoord));
}

function installeerBrowser() {
  Object.assign(globalThis, { window: nepWindow, fetch: nepFetch });
}
function verwijderBrowser() {
  delete (globalThis as Record<string, unknown>).window;
}

const KLANT = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, source: "google-ads", agencyId: "A", status: "gekoppeld", isPrimary: true, ...extra });
const ids = (l: Array<{ id: string }>) => l.map((c) => c.id).join(",");

async function main() {
  installeerBrowser();
  const winkel = await import("./clients");
  const zicht = await import("./visible-clients");
  const { laadKlanten, getAllClients, klantenStand, vergeetKlanten, zetZichtbareIds, useKlanten } = winkel;
  const reset = () => {
    vergeetKlanten(); fetches = []; openhouden = false; open = [];
    loc.search = ""; session.clear();
    for (const k of Object.keys(events)) delete events[k];
  };

  console.log("T-B1: de lijst komt uit /api/klanten, niet uit de oude localStorage-kopie");
  reset();
  local.set("rm-dashboard-api-clients", JSON.stringify([{ id: "gads-1", name: "Platformklant", source: "google-ads" }]));
  antwoord = { status: 200, body: { sessie: true, isPlatform: false, zichtbareIds: null, klanten: [KLANT("gads-9", "Nieuwe Klant", { agencyId: "N" })] } };
  check("T-B1 vóór laden: leeg (de oude kopie wordt NIET gelezen)", getAllClients().length === 0, ids(getAllClients()));
  await laadKlanten();
  check("T-B1 na laden: de klant van het eigen bureau", ids(getAllClients()) === "gads-9", ids(getAllClients()));
  check("T-B1 de oude localStorage-sleutel is opgeruimd", !local.has("rm-dashboard-api-clients"));
  check("T-B1 het verzoek gaat naar /api/klanten", fetches.length === 1 && fetches[0] === "/api/klanten", fetches.join(","));

  console.log("\nT-B2/T-B3: demo-modus");
  reset();
  loc.search = "?demo=1";
  antwoord = { status: 200, body: { sessie: false, isPlatform: false, zichtbareIds: null, klanten: [] } };
  check("T-B2 vóór laden: nog geen demoklant (of er een sessie is, is nog niet bekend)", ids(getAllClients()) === "", ids(getAllClients()));
  await laadKlanten();
  check("T-B2 na laden zonder sessie: demo-greentech", ids(getAllClients()) === "demo-greentech", ids(getAllClients()));
  check("T-B2 zichtbaar idem", ids(zicht.getVisibleClients()) === "demo-greentech", ids(zicht.getVisibleClients()));
  reset();
  loc.search = "?demo=1";
  antwoord = { status: 200, body: { sessie: true, isPlatform: true, zichtbareIds: null, klanten: [KLANT("gads-1", "Een"), { ...KLANT("demo-greentech", "DEMO"), source: "demo" }] } };
  await laadKlanten();
  check("T-B3 platform met de demo van de server: geen dubbele, en in demo-modus vooraan", ids(getAllClients()) === "demo-greentech,gads-1", ids(getAllClients()));
  loc.search = ""; session.clear();
  check("T-B3 buiten demo-modus: de volgorde van de server", ids(getAllClients()) === "gads-1,demo-greentech", ids(getAllClients()));
  reset();
  loc.search = "?demo=1";
  antwoord = { status: 200, body: { sessie: true, isPlatform: false, zichtbareIds: null, klanten: [KLANT("gads-9", "Nieuwe Klant")] } };
  await laadKlanten();
  check("T-B3b bureaugebruiker MET sessie in demo-modus: geen client-side demoklant (de middleware laat hem er niet in)",
    ids(getAllClients()) === "gads-9", ids(getAllClients()));
  // De flits: zolang de lijst laadt, mag de demoklant er niet staan. Anders zag een ingelogde
  // bureaugebruiker hem even, en startte Portfolio een demolading die de middleware weigert.
  reset();
  loc.search = "?demo=1";
  openhouden = true;
  const bureauLading = laadKlanten();
  check("T-B3c tijdens het laden in demo-modus: geen demoklant in de lijst", ids(getAllClients()) === "", ids(getAllClients()));
  check("T-B3c tijdens het laden: ook niet zichtbaar", zicht.getVisibleClientIds().length === 0, zicht.getVisibleClientIds().join(","));
  open[0]({ status: 200, body: { sessie: true, isPlatform: false, zichtbareIds: null, klanten: [KLANT("gads-9", "Nieuwe Klant")] } });
  await bureauLading;
  check("T-B3c na de lading met sessie: nog steeds geen", ids(getAllClients()) === "gads-9", ids(getAllClients()));
  reset();
  loc.search = "?demo=1";
  antwoord = { status: 401, body: { error: "Niet ingelogd" } };
  await laadKlanten();
  check("T-B3d een mislukte lading zonder sessie (401): de demoklant staat er", ids(getAllClients()) === "demo-greentech", ids(getAllClients()));

  console.log("\nT-B4/T-B5: één verzoek, vijf minuten");
  reset();
  antwoord = { status: 200, body: { sessie: true, isPlatform: false, zichtbareIds: null, klanten: [KLANT("gads-1", "Een")] } };
  const drie = await Promise.all([laadKlanten(), laadKlanten(), laadKlanten()]);
  check("T-B4 drie gelijktijdige ladingen: één fetch", fetches.length === 1, String(fetches.length));
  check("T-B4 alle drie dezelfde stand", drie[0] === drie[1] && drie[1] === drie[2]);
  await laadKlanten();
  check("T-B5 binnen de TTL geen nieuw verzoek", fetches.length === 1, String(fetches.length));
  await laadKlanten({ forceer: true });
  check("T-B5 forceer: wel", fetches.length === 2, String(fetches.length));

  console.log("\nT-B6: een fout bewaart niets en laat de vorige lijst staan");
  antwoord = { status: 500, body: { error: "stuk" } };
  await laadKlanten({ forceer: true });
  check("T-B6 status fout met de melding", klantenStand().status === "fout" && klantenStand().fout === "stuk", JSON.stringify(klantenStand()));
  check("T-B6 de vorige lijst blijft staan", ids(getAllClients()) === "gads-1", ids(getAllClients()));
  antwoord = { status: 200, body: { sessie: true, isPlatform: false, zichtbareIds: null, klanten: [KLANT("gads-1", "Een")] } };
  const voor = fetches.length;
  await laadKlanten();
  check("T-B6 de volgende lading zonder forceer doet WEL een fetch (de TTL is vervallen)", fetches.length === voor + 1, `${voor} -> ${fetches.length}`);
  check("T-B6 en is weer klaar", klantenStand().status === "klaar");

  console.log("\nT-B7/T-B8: zichtbaarheid");
  reset();
  antwoord = { status: 200, body: { sessie: true, isPlatform: true, zichtbareIds: ["gads-1"], klanten: [KLANT("gads-1", "Een"), KLANT("gads-2", "Twee")] } };
  await laadKlanten();
  check("T-B7 selectie geldt", zicht.getVisibleClientIds().join(",") === "gads-1", zicht.getVisibleClientIds().join(","));
  zetZichtbareIds(null);
  check("T-B7 zonder selectie: alles", zicht.getVisibleClientIds().join(",") === "gads-1,gads-2", zicht.getVisibleClientIds().join(","));
  reset();
  loc.search = "?demo=1";
  antwoord = { status: 200, body: { sessie: false, isPlatform: false, zichtbareIds: ["gads-1"], klanten: [KLANT("gads-1", "Een"), KLANT("gads-2", "Twee")] } };
  await laadKlanten();
  check("T-B8 demo-modus: de client-side demoklant is altijd zichtbaar",
    zicht.getVisibleClientIds().join(",") === "demo-greentech,gads-1", zicht.getVisibleClientIds().join(","));

  console.log("\nT-B7b: een mislukte opslag van de zichtbaarheid herlaadt en gooit");
  reset();
  antwoord = { status: 200, body: { sessie: true, isPlatform: true, zichtbareIds: ["gads-1"], klanten: [KLANT("gads-1", "Een"), KLANT("gads-2", "Twee")] } };
  await laadKlanten();
  dataAntwoord = { status: 403, body: { error: "verboden" } };
  const voorOpslag = fetches.length;
  let gegooid: unknown = null;
  try { await zicht.setVisibleClientIds(["gads-2"]); } catch (e) { gegooid = e; }
  dataAntwoord = { status: 200, body: { data: [] } };
  check("T-B7b de fout wordt doorgegooid", gegooid instanceof Error && gegooid.message === "verboden", String(gegooid));
  const naOpslag = fetches.slice(voorOpslag);
  check("T-B7b na de mislukte opslag volgt een geforceerde lading van /api/klanten",
    naOpslag.length === 2 && naOpslag[0] === "/api/data/app_settings" && naOpslag[1] === "/api/klanten", naOpslag.join(","));
  check("T-B7b de selectie is weer die van de server, niet de lokaal gezette",
    zicht.getVisibleClientIds().join(",") === "gads-1", zicht.getVisibleClientIds().join(","));
  dataAntwoord = { status: 200, body: { data: [] } };
  const voorGoed = fetches.length;
  await zicht.setVisibleClientIds(["gads-2"]);
  check("T-B7b een geslaagde opslag: geen herlading, de nieuwe selectie blijft",
    fetches.length === voorGoed + 1 && zicht.getVisibleClientIds().join(",") === "gads-2", `${fetches.slice(voorGoed).join(",")} ${zicht.getVisibleClientIds().join(",")}`);

  console.log("\nT-B16: zonder bureau");
  reset();
  antwoord = { status: 200, body: { sessie: true, isPlatform: false, zichtbareIds: null, zonderBureau: true, klanten: [] } };
  await laadKlanten();
  check("T-B16 zonderBureau uit het antwoord komt in de stand", klantenStand().zonderBureau === true, JSON.stringify(klantenStand()));
  reset();
  antwoord = { status: 200, body: { sessie: true, isPlatform: false, zichtbareIds: null, klanten: [KLANT("gads-1", "Een")] } };
  await laadKlanten();
  check("T-B16 zonder het veld: false", klantenStand().zonderBureau === false, JSON.stringify(klantenStand()));
  check("T-B16 de begintoestand: false", (vergeetKlanten(), klantenStand().zonderBureau === false));

  console.log("\nT-B9: vergeetKlanten");
  reset();
  antwoord = { status: 200, body: { sessie: true, isPlatform: false, zichtbareIds: null, klanten: [KLANT("gads-1", "Een")] } };
  await laadKlanten();
  vergeetKlanten();
  check("T-B9 terug naar de begintoestand", klantenStand().status === "laden" && klantenStand().klanten.length === 0 && klantenStand().sessie === false);
  check("T-B9 getAllClients leeg (niet demo)", getAllClients().length === 0);

  console.log("\nT-B10: ongeldige antwoorden");
  reset();
  antwoord = { status: 200, body: { klanten: "x" } };
  await laadKlanten();
  check("T-B10 klanten geen lijst -> fout", klantenStand().status === "fout", JSON.stringify(klantenStand()));
  reset();
  antwoord = { status: 200, body: { sessie: true, klanten: [KLANT("gads-1", "Een"), { id: 3, name: "x" }, { id: "gads-4" }, null, { name: "zonder id" }] } };
  await laadKlanten();
  check("T-B10 elementen zonder string-id of naam vallen weg", ids(getAllClients()) === "gads-1", ids(getAllClients()));

  console.log("\nT-B11: events");
  reset();
  antwoord = { status: 200, body: { sessie: true, klanten: [KLANT("gads-1", "Een")] } };
  await laadKlanten();
  check("T-B11 één clients-changed na een lading", events["clients-changed"] === 1, JSON.stringify(events));
  antwoord = { status: 500, body: {} };
  await laadKlanten({ forceer: true });
  check("T-B11 ook na een mislukte lading precies één", events["clients-changed"] === 2, JSON.stringify(events));
  zetZichtbareIds(["gads-1"]);
  check("T-B11 zetZichtbareIds geeft visible-clients-changed", events["visible-clients-changed"] === 1, JSON.stringify(events));

  console.log("\nT-B13/T-B14: generaties");
  reset();
  openhouden = true;
  const oud = laadKlanten();
  vergeetKlanten();
  open[0]({ status: 200, body: { sessie: true, klanten: [KLANT("gads-vorige", "Van de vorige gebruiker")] } });
  await oud;
  check("T-B13 een verzoek van vóór vergeetKlanten landt niet in de stand",
    klantenStand().status === "laden" && klantenStand().klanten.length === 0, JSON.stringify(klantenStand()));
  reset();
  openhouden = true;
  const eerste = laadKlanten();
  const tweede = laadKlanten({ forceer: true });
  check("T-B14 forceer tijdens een lopend verzoek: een tweede fetch", fetches.length === 2, String(fetches.length));
  open[1]({ status: 200, body: { sessie: true, klanten: [KLANT("gads-nieuw", "Na de insert")] } });
  await tweede;
  open[0]({ status: 200, body: { sessie: true, klanten: [KLANT("gads-oud", "Van vóór de insert")] } });
  await eerste;
  check("T-B14 het oudere antwoord overschrijft het nieuwere niet", ids(getAllClients()) === "gads-nieuw", ids(getAllClients()));

  console.log("\nT-B15: de server rendert de begintoestand (geen hydratatieverschil bij ?demo=1)");
  reset();
  loc.search = "?demo=1";
  antwoord = { status: 200, body: { sessie: false, klanten: [] } };
  await laadKlanten();
  check("T-B15 voorwaarde: de winkel heeft in de browser de demoklant", ids(getAllClients()) === "demo-greentech");
  function Probe() {
    const { stand, klanten, zichtbaar } = useKlanten();
    return createElement("span", null, `${stand.status}|${klanten.length}|${zichtbaar.length}`);
  }
  const html = renderToString(createElement(Probe));
  check("T-B15 renderToString geeft laden en nul klanten, zoals de server zonder window", html.includes("laden|0|0"), html);

  console.log("\nT-B12: server (zonder window)");
  reset();
  verwijderBrowser();
  const voorServer = fetches.length;
  const s = await laadKlanten();
  check("T-B12 laadKlanten doet geen fetch", fetches.length === voorServer && s.status === "laden");
  check("T-B12 getAllClients leeg", getAllClients().length === 0);

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
