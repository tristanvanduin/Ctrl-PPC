// Wie een dashboardsjabloon mag kiezen, en voor welke klant. De regel (lib/indeling/rechten.ts) en
// dat de twee routes hem ook echt aanroepen.
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__indeling_rechten_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { weigeringVoorKeuzes, magBureauIndelen, type IndelingGebruiker } from "./rechten";
import { keuzeUitWaarde, keuzeRij, keuzeSleutel, KEUZE_VOORVOEGSEL } from "./keuze-opslag";
import { ALL_CLIENTS, capabilityForApi } from "../auth/roles";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

const bureauVan = new Map<string, string | null>([["a1", "A"], ["a2", "A"], ["b1", "B"], ["los", null]]);
const gebruiker = (over: Partial<IndelingGebruiker>): IndelingGebruiker => ({
  id: "u", role: "admin", scope: ["a1", "a2"], agencyIds: ["A"], isPlatform: false, ...over,
});

console.log("het recht");
check("admin van bureau A mag een klant van A", weigeringVoorKeuzes(gebruiker({}), ["a1"], bureauVan) === null);
check("de performance marketeer ook", weigeringVoorKeuzes(gebruiker({ role: "performance_marketeer" }), ["a1", "a2"], bureauVan) === null);
check("een meekijker (viewer) niet", weigeringVoorKeuzes(gebruiker({ role: "viewer" }), ["a1"], bureauVan)?.status === 403);
check("een beursverantwoordelijke niet (geen settings:write)", weigeringVoorKeuzes(gebruiker({ role: "beurs_manager" }), ["a1"], bureauVan)?.status === 403);
check("zonder rol niet", weigeringVoorKeuzes(gebruiker({ role: null }), ["a1"], bureauVan)?.status === 403);

console.log("de bureaugrens");
check("een klant van bureau B niet, ook al zou de scope hem noemen",
  weigeringVoorKeuzes(gebruiker({ scope: ["a1", "b1"] }), ["b1"], bureauVan)?.status === 403);
check("buiten de scope niet", weigeringVoorKeuzes(gebruiker({}), ["b1"], bureauVan)?.status === 403);
check("de weigering noemt de klant", weigeringVoorKeuzes(gebruiker({}), ["a1", "b1"], bureauVan)?.error === "Onvoldoende rechten voor klant b1");
check("één klant van een ander bureau weigert de hele aanvraag",
  weigeringVoorKeuzes(gebruiker({ scope: ["a1", "b1"] }), ["a1", "b1"], bureauVan)?.status === 403);
check("een klant zonder bureau: alleen het platform", weigeringVoorKeuzes(gebruiker({ scope: ["los"] }), ["los"], bureauVan)?.status === 403
  && weigeringVoorKeuzes(gebruiker({ isPlatform: true, scope: ALL_CLIENTS }), ["los"], bureauVan) === null);
check("een onbekende klant (geen accountrij) niet", weigeringVoorKeuzes(gebruiker({ scope: ["nieuw"] }), ["nieuw"], bureauVan)?.status === 403);
check("de platformbeheerder mag over bureaus heen", weigeringVoorKeuzes(gebruiker({ isPlatform: true, scope: ALL_CLIENTS, agencyIds: [] }), ["a1", "b1"], bureauVan) === null);

console.log("de lijst van een bureau");
check("eigen bureau", magBureauIndelen(gebruiker({}), "A"));
check("ander bureau niet", !magBureauIndelen(gebruiker({}), "B"));
check("meekijker niet, ook niet het eigen bureau", !magBureauIndelen(gebruiker({ role: "viewer" }), "A"));
check("leeg bureau niet", !magBureauIndelen(gebruiker({}), "") && !magBureauIndelen(gebruiker({}), null));

console.log("de opslag");
check("één sleutel per klant", keuzeSleutel("gads-1") === `${KEUZE_VOORVOEGSEL}gads-1`);
const rij = keuzeRij("gads-1", "lokaal", "2026-12-06T10:00:00Z");
check("een geschreven rij leest terug", keuzeUitWaarde(rij.value)?.sjabloon === "lokaal" && keuzeUitWaarde(rij.value)?.gekozenOp === "2026-12-06T10:00:00Z");
// app_settings was voor elke ingelogde gebruiker leesbaar, over bureaus heen (migratie 115); migratie 123
// (GEDRAAID op 10 december 2026) haalde dat leesrecht weg. Toch geen gebruikers-id erin: de keuze hoort bij de
// klant, niet bij wie hem maakte, en zo hangt de privacy niet aan één migratie.
check("geen gebruikers-id in de opgeslagen waarde", Object.keys(rij.value).sort().join(",") === "gekozen_op,sjabloon", JSON.stringify(rij.value));
check("een onbekend sjabloon telt als niets gekozen", keuzeUitWaarde({ sjabloon: "merkbekendheid" }) === null);
check("rommel ook", keuzeUitWaarde(null) === null && keuzeUitWaarde("lokaal") === null);

console.log("de routes");
const wortel = join(import.meta.dirname, "..", "..");
const sjabloonRoute = readFileSync(join(wortel, "app/api/indeling/sjabloon/route.ts"), "utf8");
const bureauRoute = readFileSync(join(wortel, "app/api/indeling/bureau/route.ts"), "utf8");
const post = sjabloonRoute.slice(sjabloonRoute.indexOf("export async function POST"));
check("POST toetst met weigeringVoorKeuzes", /weigeringVoorKeuzes\(user,/.test(post));
// Via bureausVanKlanten (lib/indeling/keuze-opslag.ts), die accounts leest met de service-rol.
check("   op het bureau uit accounts, niet uit de body", /await bureausVanKlanten\(db, uniek\.map/.test(post)
  && /from\("accounts"\)\.select\("client_id, agency_id"\)/.test(readFileSync(join(wortel, "lib/indeling/keuze-opslag.ts"), "utf8")));
check("   en eist een gebruiker als de controle aan staat", /const user = authAfgedwongen\(\) \? await requireUser\(\) : null;\s*if \(user instanceof Response\) return user;/.test(post));
check("   en toetst de rechten zodra er een gebruiker is", /if \(user\) \{\s*const weigering = weigeringVoorKeuzes\(user,/.test(post));
check("   eigen blokken eisen het pakket (magEigenIndeling)", /magEigenIndeling\(/.test(post) && /GEEN_EIGEN_INDELING_TEKST/.test(post));
check("GET toetst precies het ene klant-id", /vereisKlantToegangUitBody\(request, "client:read", clientId\)/.test(sjabloonRoute));
check("de lijstroute toetst het bureau", /magBureauIndelen\(user, agencyId\)/.test(bureauRoute) && /canAccessClient\(user\.scope/.test(bureauRoute));
check("de poortwachter eist settings:write voor het opslaan", capabilityForApi("/api/indeling/sjabloon", "POST") === "settings:write");
// Dat elke handler die een klant-id leest een controle aanroept, toetst lib/__klanttoegang_routes_test.ts
// over alle routes, deze twee inbegrepen.

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
