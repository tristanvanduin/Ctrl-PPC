// Het scherm Koppelingen aan de serverkant: de bureaugrens, de beperkte modus zonder migratie 137, bevestigen alleen
// van huidige voorstellen, handmatig alleen uit de eigen catalogus, ongedaan maken, automatisch koppelen na het
// vernieuwen (met een nep-catalogus, geen platformaanroep), de wekelijkse domeincontrole, en de route zelf (bron).
// Draaien: tsx --tsconfig ./tsconfig.json lib/kanaal-koppelen/__kanalen_route_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { maakNepDb, type Rij } from "./__nep_db_kanalen";
import {
  bevestig, bevestigAlle, koppelHandmatig, leesActie, leesMatrix, magVernieuwen, ongedaan, toegangKoppelscherm, vernieuwCatalogus,
  voerAutomatischUit, wijsVoorstelAf, type Gebruiker, type HaalCatalogus,
} from "./matrix";
import { controleerDomeinen, kernfeitDomeinControle, wekelijkseDomeinControle } from "./domeincontrole";
import { automatischKoppelenAan } from "./schakelaar";
import { leesKlantSignalen, merknamenUitZoekwoorden, oudeWegGeblokkeerd } from "./opslag";
import { controleProbleem, syncMeldingen } from "@/lib/sync/platform-datastand";
import type { SignaalVoorrang } from "./catalogus";
import { gekoppeldeKanalen } from "./klant";
import { voorbeeldMatrix } from "./voorbeeld";
import type { CatalogusRij } from "./catalogus";
import type { GrootboekRij, CatalogusRegel } from "./opslag";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const gA: Gebruiker = { agencyId: A, userId: "user-a", isPlatform: false };

function catalogusRij(agency: string, platform: string, account_id: string, naam: string, domeinen: string[], extra: Rij = {}): Rij {
  return { agency_id: agency, platform, account_id, naam, valuta: "EUR", tijdzone: null, status: "ACTIVE", customer_id: null,
    domeinen, hoofddomein: domeinen[0] ?? null, merknamen: [], tagdomeinen: [], telefoons: [], actief: true, opgehaald_at: "2026-12-10T08:00:00Z", ...extra };
}

function basis(): Record<string, Rij[]> {
  return {
    accounts: [
      { client_id: "gads-1", name: "Acme Shop", source: "google-ads", external_id: "1", agency_id: A, currency: "EUR" },
      { client_id: "gads-2", name: "Zenith Tuin", source: "google-ads", external_id: "2", agency_id: A, currency: "EUR" },
      { client_id: "gads-3", name: "Delta Advies", source: "google-ads", external_id: "3", agency_id: A, currency: "EUR" },
      { client_id: "gads-9", name: "Ander Bureau BV", source: "google-ads", external_id: "9", agency_id: B, currency: "EUR" },
      { client_id: "demo-x", name: "Demo", source: "demo", external_id: null, agency_id: A, currency: "EUR" },
    ],
    google_ads_ad_meta: [
      { client_id: "gads-1", ad_id: "1", final_url: "https://www.acme.nl/a", status: "ENABLED" },
      { client_id: "gads-1", ad_id: "2", final_url: "https://acme.nl/b", status: "ENABLED" },
      { client_id: "gads-2", ad_id: "3", final_url: "https://zenith.nl/", status: "ENABLED" },
      { client_id: "gads-3", ad_id: "4", final_url: "https://delta-advies.nl/", status: "REMOVED" },
      { client_id: "gads-9", ad_id: "5", final_url: "https://ander.nl/", status: "ENABLED" },
    ],
    kanaal_accountcatalogus: [
      catalogusRij(A, "meta", "act_1001", "Acme Shop - Ads account", ["acme.nl"]),
      catalogusRij(A, "meta", "act_1002", "Account 2", ["zenith.nl"]),
      catalogusRij(A, "meta", "act_1003", "Losse Pagina", []),
      catalogusRij(B, "meta", "act_9009", "Ander Bureau BV", ["ander.nl"]),
    ],
    kanaal_koppelingen: [],
    meta_connections: [],
    linkedin_connections: [],
    microsoft_connections: [],
    agency_connections: [],
  };
}

const sb = (x: unknown) => x as SupabaseClient;

async function main() {
  // ── Toegang ────────────────────────────────────────────────────────────────
  // De scope van een bureau-admin is de LIJST van zijn eigen klanten (lib/auth/scope.ts), geen ALL_CLIENTS: zo komt hij
  // hier echt binnen. Een eerste versie eiste ALL_CLIENTS en liet daarmee alleen het platform toe (zelfreview).
  const admin = { id: "u", role: "admin" as const, agencyIds: [A], isPlatform: false, scope: ["gads-1", "gads-2", "gads-3"] as readonly string[] };
  check("G1 niet ingelogd: 401", (() => { const t = toegangKoppelscherm(null); return !t.ok && t.status === 401; })());
  check("G2 meekijker: 403", (() => { const t = toegangKoppelscherm({ ...admin, role: "viewer" }); return !t.ok && t.status === 403; })());
  check("G3 twee bureaus: 409", (() => { const t = toegangKoppelscherm({ ...admin, agencyIds: [A, B] }); return !t.ok && t.status === 409; })());
  check("G4 een rol die niet het hele bureau ziet: 403 (ook met connection:manage zou dat zo zijn)",
    (() => { const t = toegangKoppelscherm({ ...admin, role: "performance_marketeer" }); return !t.ok && t.status === 403; })());
  check("G5 admin van het bureau (scope = zijn klantenlijst): het EIGEN bureau, nooit uit het verzoek", (() => { const t = toegangKoppelscherm(admin); return t.ok && t.gebruiker.agencyId === A && !t.gebruiker.isPlatform; })());
  check("G5b it (ook het hele bureau): toegelaten", toegangKoppelscherm({ ...admin, role: "it" }).ok);
  check("G5c platform: toegelaten, met isPlatform", (() => { const t = toegangKoppelscherm({ ...admin, isPlatform: true, scope: "all" }); return t.ok && t.gebruiker.isPlatform; })());

  // ── Verzoeken ──────────────────────────────────────────────────────────────
  check("V1 onbekende actie", !leesActie({ actie: "wis_alles" }).ok);
  check("V2 bevestig zonder paren", !leesActie({ actie: "bevestig", paren: [] }).ok);
  check("V3 paar met een onbekend platform", !leesActie({ actie: "handmatig", client_id: "gads-1", platform: "tiktok", account_id: "1" }).ok);
  check("V4 ongedaan zonder uuid", !leesActie({ actie: "ongedaan", koppeling_id: "1; drop" }).ok);
  check("V5 geen agency_id in een verzoek: wordt genegeerd (de actie kent hem niet)",
    (() => { const r = leesActie({ actie: "handmatig", client_id: "gads-1", platform: "meta", account_id: "act_1", agency_id: B }); return r.ok && !JSON.stringify(r.actie).includes(B); })());
  check("V6 rem: net vernieuwd niet, na tien minuten wel", !magVernieuwen(["2026-12-10T08:00:00Z"], Date.parse("2026-12-10T08:05:00Z")) && magVernieuwen(["2026-12-10T08:00:00Z"], Date.parse("2026-12-10T08:11:00Z")) && magVernieuwen([]));

  // ── Beperkte modus ─────────────────────────────────────────────────────────
  {
    const nep = maakNepDb(basis(), { ontbrekend: ["kanaal_koppelingen", "kanaal_accountcatalogus"] });
    const uit = await leesMatrix(sb(nep.db), gA);
    check("B1 zonder 137: niet beschikbaar, met de reden", !uit.beschikbaar && uit.reden.includes("137"), JSON.stringify(uit));
    check("B2 en niets geschreven", nep.schrijf.length === 0 && nep.rpcs.length === 0);
    const r = await wekelijkseDomeinControle(sb(nep.db), { vernieuwen: true, haalVoor: () => { throw new Error("mag niet"); } });
    check("B3 domeincontrole zonder 137 doet niets", r.ok && r.bureaus === 0 && nep.schrijf.length === 0, JSON.stringify(r));
  }

  // ── De matrix ──────────────────────────────────────────────────────────────
  {
    const nep = maakNepDb(basis());
    const uit = await leesMatrix(sb(nep.db), gA);
    check("M1 beschikbaar", uit.beschikbaar, JSON.stringify(uit));
    if (uit.beschikbaar) {
      const ids = uit.matrix.rijen.map((r) => r.clientId);
      check("M2 alleen de eigen klanten, geen demo, niet die van het andere bureau", JSON.stringify(ids) === JSON.stringify(["gads-1", "gads-3", "gads-2"]), JSON.stringify(ids));
      const acme = uit.matrix.rijen.find((r) => r.clientId === "gads-1")!.cellen.meta;
      check("M3 Acme: zeker voorstel (domein + naam)", acme.toestand === "voorstel" && acme.accountId === "act_1001" && acme.zeker, JSON.stringify(acme));
      const zenith = uit.matrix.rijen.find((r) => r.clientId === "gads-2")!.cellen.meta;
      check("M4 Zenith: voorstel zonder zekerheid (alleen domein)", zenith.toestand === "voorstel" && zenith.accountId === "act_1002" && !zenith.zeker, JSON.stringify(zenith));
      const delta = uit.matrix.rijen.find((r) => r.clientId === "gads-3")!.cellen.meta;
      check("M5 Delta (verwijderde advertentie telt niet): open", delta.toestand === "open", JSON.stringify(delta));
      check("M6 de vrije lijst heeft geen account van een ander bureau", uit.matrix.vrij.meta.every((a) => a.accountId !== "act_9009"), JSON.stringify(uit.matrix.vrij.meta));
      check("M7 de controle is niet zichtbaar voor een gebruiker", uit.matrix.rijen.every((r) => Object.values(r.cellen).every((c) => c.controle === undefined)));
    }
    check("M8 lezen schrijft niets", nep.schrijf.length === 0 && nep.rpcs.length === 0);
  }

  // ── Bevestigen ─────────────────────────────────────────────────────────────
  {
    const nep = maakNepDb(basis());
    const uit = await bevestig(sb(nep.db), gA, [
      { clientId: "gads-1", platform: "meta", accountId: "act_1001" },
      { clientId: "gads-3", platform: "meta", accountId: "act_1003" }, // geen voorstel
      { clientId: "gads-9", platform: "meta", accountId: "act_9009" }, // ander bureau
    ]);
    check("C1 een huidig voorstel wordt gekoppeld", uit[0].ok, JSON.stringify(uit));
    check("C2 een paar dat geen voorstel is niet", !uit[1].ok && uit[1].reden === "geen_voorstel");
    check("C3 een klant van een ander bureau niet", !uit[2].ok && uit[2].reden === "geen_voorstel");
    const boek = nep.tabellen.kanaal_koppelingen;
    check("C4 grootboek: wie, bron, kans, bewijs", boek.length === 1 && boek[0].gemaakt_door === "user-a" && boek[0].bron === "voorstel"
      && Number(boek[0].kans) > 0.9 && Array.isArray((boek[0].bewijs as Rij).regels), JSON.stringify(boek));
    check("C5 en de koppeltabel", nep.tabellen.meta_connections.some((r) => r.client_id === "gads-1" && r.ad_account_id === "act_1001" && r.status === "active"));
    const nogEens = await bevestig(sb(nep.db), gA, [{ clientId: "gads-1", platform: "meta", accountId: "act_1001" }]);
    check("C6 een tweede keer is geen voorstel meer", !nogEens[0].ok && nogEens[0].reden === "geen_voorstel");
  }
  {
    const nep = maakNepDb(basis());
    const uit = await bevestigAlle(sb(nep.db), gA);
    check("C7 alle voorstellen: Acme en Zenith", uit.length === 2 && uit.every((u) => u.ok), JSON.stringify(uit));
  }

  // ── Handmatig, afwijzen, ongedaan ──────────────────────────────────────────
  {
    const nep = maakNepDb(basis());
    const vreemd = await koppelHandmatig(sb(nep.db), gA, { clientId: "gads-3", platform: "meta", accountId: "act_9009" });
    check("H1 een account van een ander bureau: niet in de catalogus", !vreemd.ok && vreemd.reden === "niet_in_catalogus", JSON.stringify(vreemd));
    const klantB = await koppelHandmatig(sb(nep.db), gA, { clientId: "gads-9", platform: "meta", accountId: "act_1003" });
    check("H2 een klant van een ander bureau: onbekend", !klantB.ok && klantB.reden === "klant_onbekend");
    const ok = await koppelHandmatig(sb(nep.db), gA, { clientId: "gads-3", platform: "meta", accountId: "act_1003" });
    check("H3 handmatig uit de eigen lijst", ok.ok && nep.tabellen.kanaal_koppelingen[0].bron === "handmatig", JSON.stringify(ok));
    const dubbel = await koppelHandmatig(sb(nep.db), gA, { clientId: "gads-1", platform: "meta", accountId: "act_1003" });
    check("H4 hetzelfde account bij een tweede klant: bezet", !dubbel.ok && dubbel.reden === "bezet");

    const id = String(nep.tabellen.kanaal_koppelingen[0].id);
    const vreemdBureau = await ongedaan(sb(nep.db), { ...gA, agencyId: B }, id);
    check("H5 ongedaan door een ander bureau: niet gevonden", !vreemdBureau.ok && vreemdBureau.reden === "niet_gevonden");
    const terug = await ongedaan(sb(nep.db), gA, id);
    check("H6 ongedaan: grootboek en koppeltabel", terug.ok && nep.tabellen.kanaal_koppelingen[0].stand === "ongedaan"
      && nep.tabellen.meta_connections.find((r) => r.client_id === "gads-3")?.status === "disabled", JSON.stringify(nep.tabellen));
    const weer = await ongedaan(sb(nep.db), gA, id);
    check("H7 twee keer ongedaan: rustig", weer.ok && weer.uitkomst === "al_ongedaan");

    const af = await wijsVoorstelAf(sb(nep.db), gA, { clientId: "gads-2", platform: "meta", accountId: "act_1002" });
    check("H8 afwijzen", af.ok);
    const na = await leesMatrix(sb(nep.db), gA);
    const afCel = na.beschikbaar ? na.matrix.rijen.find((r) => r.clientId === "gads-2")!.cellen.meta : null;
    check("H9b het afgewezen voorstel staat bij het vakje, met de grootboekrij om terug te zetten", afCel?.afgewezen.length === 1 && afCel.afgewezen[0].accountId === "act_1002", JSON.stringify(afCel));
    if (afCel?.afgewezen[0]) {
      const t = await ongedaan(sb(nep.db), gA, afCel.afgewezen[0].koppelingId);
      const weerTerug = await leesMatrix(sb(nep.db), gA);
      check("H9c terugzetten: het voorstel komt terug, de koppeltabel is niet geraakt", t.ok && weerTerug.beschikbaar
        && weerTerug.matrix.rijen.find((r) => r.clientId === "gads-2")!.cellen.meta.accountId === "act_1002"
        && !nep.tabellen.meta_connections.some((r) => r.client_id === "gads-2"));
    }
    check("H9 een afgewezen voorstel komt niet terug", na.beschikbaar && na.matrix.rijen.find((r) => r.clientId === "gads-2")!.cellen.meta.accountId !== "act_1002", JSON.stringify(na.beschikbaar && na.matrix.rijen.find((r) => r.clientId === "gads-2")));
  }

  // ── Gedeeld met een ander bureau (gedeelde accounts, 11 december 2026) ────────
  // Tot 11 december 2026 was een account dat bij een klant van een ANDER bureau hing voor dit bureau "bezet": geen
  // voorstel en niet in de lijst. Dat vertelde A dat het account elders stond. Besluit eigenaar: elk bureau leest wat
  // zijn eigen koppeling ziet, ongeacht of het dubbel staat, en B mag niet weten dat het gedeeld is.
  {
    const start = basis();
    start.meta_connections = [{ client_id: "gads-9", ad_account_id: "act_1001", status: "active" }];
    const nep = maakNepDb(start);
    const uit = await leesMatrix(sb(nep.db), gA);
    const zonderAnder = await leesMatrix(sb(maakNepDb(basis()).db), gA);
    check("X1 een account dat bij een klant van een ander bureau hangt: voor A precies zoals een account dat nergens hangt",
      JSON.stringify(uit) === JSON.stringify(zonderAnder), `${JSON.stringify(uit).slice(0, 300)} | ${JSON.stringify(zonderAnder).slice(0, 300)}`);
    check("X1 ... dus ook gewoon voorgesteld en in de lijst vrij",
      uit.beschikbaar && (uit.matrix.rijen.find((r) => r.clientId === "gads-1")!.cellen.meta.accountId === "act_1001" || uit.matrix.vrij.meta.some((a) => a.accountId === "act_1001")));
    check("X2 en de naam van die klant staat nergens in het antwoord", !JSON.stringify(uit).includes("gads-9") && !JSON.stringify(uit).includes("Ander Bureau"));
    check("X3 de koppeltabellen worden alleen voor de eigen klanten gelezen", JSON.stringify(nep.schrijf).indexOf("gads-9") === -1);

    // X7 (review 11 december 2026): ZONDER 142 houdt de index van 137 een tweede bureau op hetzelfde account tegen. Dan
    // mag het scherm het account niet eerst aanbieden (vrij, voorstel) en daarna weigeren met "al aan een andere klant
    // gekoppeld": dat zei B duidelijker dan de afwezigheid van vóór deze bouw dat het account elders hangt. Zonder 142
    // dus de oude lezing over alle bureaus: het account staat er voor A niet, zoals vroeger.
    const zonder = await leesMatrix(sb(maakNepDb(start, { zonder142: true }).db), gA);
    const cel = zonder.beschikbaar ? zonder.matrix.rijen.find((r) => r.clientId === "gads-1")!.cellen.meta : null;
    check("X7 zonder 142: een account bij een klant van een ander bureau wordt niet voorgesteld",
      zonder.beschikbaar && cel?.accountId !== "act_1001", JSON.stringify(cel));
    check("X7 ... en staat niet in de lijst vrij", zonder.beschikbaar && !zonder.matrix.vrij.meta.some((a) => a.accountId === "act_1001"));
    check("X7 ... en de naam van die klant staat ook dan nergens in het antwoord", !JSON.stringify(zonder).includes("gads-9") && !JSON.stringify(zonder).includes("Ander Bureau"));
    const zonderAnderZonder142 = await leesMatrix(sb(maakNepDb(basis(), { zonder142: true }).db), gA);
    const vrijZonderAnder = zonderAnderZonder142.beschikbaar ? zonderAnderZonder142.matrix.rijen.find((r) => r.clientId === "gads-1")!.cellen.meta.accountId : null;
    check("X7 (controle) zonder dat andere bureau wordt het account zonder 142 wel voorgesteld", vrijZonderAnder === "act_1001"
      || (zonderAnderZonder142.beschikbaar && zonderAnderZonder142.matrix.vrij.meta.some((a) => a.accountId === "act_1001")));
  }
  {
    // Vastleggen: A koppelt act_1001, daarna B hetzelfde account bij zijn eigen klant. Met 142 mag dat; zonder 142 (de
    // beperkte modus) houdt de index van 137 het tegen en ziet B "bezet".
    const metB = () => {
      const st = basis();
      st.kanaal_accountcatalogus = [...st.kanaal_accountcatalogus, catalogusRij(B, "meta", "act_1001", "Acme via B", ["acme.nl"])];
      return st;
    };
    const gB: Gebruiker = { agencyId: B, userId: "user-b", isPlatform: false };
    const nep = maakNepDb(metB());
    const a = await koppelHandmatig(sb(nep.db), gA, { clientId: "gads-1", platform: "meta", accountId: "act_1001" });
    const b = await koppelHandmatig(sb(nep.db), gB, { clientId: "gads-9", platform: "meta", accountId: "act_1001" });
    check("X4 met 142: B koppelt hetzelfde account bij zijn eigen klant", a.ok && b.ok, JSON.stringify({ a, b }));
    check("X4 ... en de koppeling van A blijft staan", nep.tabellen.meta_connections.find((r) => r.client_id === "gads-1")?.status === "active"
      && nep.tabellen.meta_connections.find((r) => r.client_id === "gads-9")?.status === "active");
    const nep2 = maakNepDb(metB(), { zonder142: true });
    await koppelHandmatig(sb(nep2.db), gA, { clientId: "gads-1", platform: "meta", accountId: "act_1001" });
    const b2 = await koppelHandmatig(sb(nep2.db), gB, { clientId: "gads-9", platform: "meta", accountId: "act_1001" });
    // Zonder 142 leest de code de koppelingen weer over alle bureaus (X7), dus weigert al de code ("bezet"), zoals vóór
    // deze bouw; anders de index van 137 ("account_bezet"). Hoe dan ook: geen tweede bureau op het account zonder 142.
    check("X5 zonder 142 (beperkte modus): een tweede bureau op hetzelfde account wordt geweigerd", !b2.ok && (b2.reden === "bezet" || b2.reden === "account_bezet"), JSON.stringify(b2));
    const dubbel = await koppelHandmatig(sb(nep.db), gA, { clientId: "gads-2", platform: "meta", accountId: "act_1001" });
    check("X6 binnen één bureau blijft het één klant per account", !dubbel.ok && dubbel.reden === "bezet", JSON.stringify(dubbel));
  }

  // ── Signalen van de klant (punt 9): merkzoekwoorden en hoofddomein ─────────
  {
    const mz = merknamenUitZoekwoorden([
      { campaign_name: "Brand - Exact", keyword_text: "[acme shop]", status: "ENABLED" },
      { campaign_name: "Brand - Exact", keyword_text: "acme shop", status: "ENABLED" },
      { campaign_name: "Merk", keyword_text: "acme", status: "ENABLED" },
      { campaign_name: "Non-brand fietsen", keyword_text: "fietsen kopen", status: "ENABLED" },
      { campaign_name: "Brand", keyword_text: "acme shop klantenservice openingstijden vandaag", status: "ENABLED" },
      { campaign_name: "Brand", keyword_text: "oud", status: "REMOVED" },
    ]);
    check("KS1 merkzoekwoorden: alleen merkcampagnes, opgeschoond, vaakst eerst, geen lange zinnen of verwijderde", JSON.stringify(mz) === JSON.stringify(["acme shop", "acme"]), JSON.stringify(mz));
    // Tweede controle, punt 7: een merkcampagne op concurrenten levert geen merknamen van de klant.
    const conc = merknamenUitZoekwoorden([
      { campaign_name: "Brand - Concurrenten", keyword_text: "zenith tuin", status: "ENABLED" },
      { campaign_name: "Competitor brand", keyword_text: "zenith", status: "ENABLED" },
      { campaign_name: "Brand | Conquesting", keyword_text: "bakkerij jansen", status: "ENABLED" },
      { campaign_name: "Merk concurrentie", keyword_text: "fietsplezier", status: "ENABLED" },
      { campaign_name: "Brand", keyword_text: "acme shop", status: "ENABLED" },
    ]);
    check("KS1b merkcampagnes op concurrenten tellen niet als merk van de klant", JSON.stringify(conc) === JSON.stringify(["acme shop"]), JSON.stringify(conc));
    const start = basis();
    start.ads_keyword_inventaris = [
      { client_id: "gads-1", campaign_id: "1", ad_group_id: "1", keyword_id: "1", campaign_name: "Brand", keyword_text: "acme shop", status: "ENABLED" },
      { client_id: "gads-1", campaign_id: "2", ad_group_id: "2", keyword_id: "2", campaign_name: "Generiek", keyword_text: "fiets", status: "ENABLED" },
    ];
    start.google_ads_ad_meta.push({ client_id: "gads-1", ad_id: "6", final_url: "https://partner.nl/x", status: "ENABLED" });
    const nep = maakNepDb(start);
    const sig = await leesKlantSignalen(sb(nep.db), A, [{ id: "gads-1", name: "Acme Shop" }]);
    check("KS2 uit de database: merkzoekwoorden en het hoofddomein van de Google-eindadressen", JSON.stringify(sig.signalen[0].merknamen) === JSON.stringify(["acme shop"])
      && sig.signalen[0].hoofddomein === "acme.nl" && sig.signalen[0].domeinen.includes("partner.nl"), JSON.stringify(sig));
  }

  // ── De schakelaar (punt 8 van de review): standaard uit ─────────────────────
  {
    check("AU1 de schakelaar staat standaard uit; alleen precies 'aan' zet hem aan",
      !automatischKoppelenAan({}) && !automatischKoppelenAan({ KANAAL_AUTOMATISCH: "ja" }) && !automatischKoppelenAan({ KANAAL_AUTOMATISCH: "AAN" }) && automatischKoppelenAan({ KANAAL_AUTOMATISCH: "aan" }));
    const oud = process.env.KANAAL_AUTOMATISCH;
    delete process.env.KANAAL_AUTOMATISCH;
    const nep = maakNepDb(basis());
    const uit = await vernieuwCatalogus(sb(nep.db), A, async () => ({ ok: false, fout: "x", overslaan: true }));
    check("AU2 zonder schakelaar koppelt een ronde niets, ook niet wat zeker is", uit.automatisch.gekoppeld === 0 && uit.automatisch.uit === true && nep.rpcs.length === 0, JSON.stringify(uit.automatisch));
    const m = await leesMatrix(sb(nep.db), gA);
    check("AU3 het zekere paar blijft een voorstel (zeker = zou automatisch gaan)", m.beschikbaar && m.matrix.rijen.find((r) => r.clientId === "gads-1")!.cellen.meta.toestand === "voorstel"
      && m.matrix.rijen.find((r) => r.clientId === "gads-1")!.cellen.meta.zeker);
    if (oud === undefined) delete process.env.KANAAL_AUTOMATISCH; else process.env.KANAAL_AUTOMATISCH = oud;
  }

  // ── Vernieuwen en automatisch ──────────────────────────────────────────────
  process.env.KANAAL_AUTOMATISCH = "aan";
  {
    const nep = maakNepDb(basis());
    const rij = (accountId: string, naam: string, domeinen: string[], signalenGelezen = true, signalenPoging = signalenGelezen): CatalogusRij => ({
      platform: "linkedin", accountId, naam, valuta: "EUR", tijdzone: null, status: "ACTIVE", customerId: null,
      domeinen, hoofddomein: domeinen[0] ?? null, merknamen: [], tagdomeinen: [], telefoons: [], actief: null, signalenGelezen, signalenPoging,
    });
    const haal: HaalCatalogus = async (p) => {
      if (p === "meta") return { ok: false, fout: "Meta API 500" };
      if (p === "microsoft") return { ok: false, fout: "geen koppeling", overslaan: true };
      return { ok: true, rijen: [rij("urn:li:sponsoredAccount:501", "Acme Shop", ["acme.nl"]), rij("urn:li:sponsoredAccount:502", "Zenith", [], false)], metSignalen: 1, lijstAfgekapt: false, signalenAfgekapt: true };
    };
    const uit = await vernieuwCatalogus(sb(nep.db), A, haal);
    check("R1 een platform dat faalt houdt zijn oude catalogus", uit.perPlatform.meta.stand === "fout" && nep.tabellen.kanaal_accountcatalogus.filter((c) => c.platform === "meta" && c.agency_id === A).length === 3, JSON.stringify(uit));
    check("R2 een platform zonder koppeling: overgeslagen", uit.perPlatform.microsoft.stand === "overgeslagen");
    check("R3 LinkedIn bijgewerkt", uit.perPlatform.linkedin.stand === "bijgewerkt" && uit.perPlatform.linkedin.aantal === 2);
    const zenith = nep.tabellen.kanaal_accountcatalogus.find((c) => c.account_id === "urn:li:sponsoredAccount:502")!;
    check("R4 een account zonder gelezen signalen krijgt geen lege signalen geschreven", !("domeinen" in zenith), JSON.stringify(zenith));
    check("R4b en zonder poging ook geen poging", !("signalen_poging_at" in zenith), JSON.stringify(zenith));
    const acme = nep.tabellen.kanaal_accountcatalogus.find((c) => c.account_id === "urn:li:sponsoredAccount:501")!;
    check("R4c gelezen: signalen_at en poging gelijk, niet mislukt", !!acme.signalen_at && acme.signalen_poging_at === acme.signalen_at && acme.signalen_mislukt === false, JSON.stringify(acme));
    const auto = nep.tabellen.kanaal_koppelingen.filter((r) => r.bron === "automatisch" && r.gemaakt_door === null && r.client_id === "gads-1");
    check("R5 wat zeker is, is automatisch gekoppeld, zonder mens: LinkedIn uit de nieuwe catalogus", uit.automatisch.gekoppeld === 2 && auto.some((r) => r.platform === "linkedin"), JSON.stringify(uit.automatisch));
    check("R6 en Meta (een zeker voorstel uit de oude catalogus); Zenith (alleen domein) niet", auto.some((r) => r.platform === "meta") && !nep.tabellen.kanaal_koppelingen.some((r) => r.client_id === "gads-2"));
    const tweede = await voerAutomatischUit(sb(nep.db), A);
    check("R7 een tweede ronde koppelt niets dubbel", tweede.gekoppeld === 0 && tweede.mislukt === 0, JSON.stringify(tweede));
    check("R8 een verdwenen account in een volledige lijst wordt opgeruimd; in een afgekapte niet",
      (await (async () => {
        await vernieuwCatalogus(sb(nep.db), A, async (p) => p === "linkedin" ? { ok: true, rijen: [rij("urn:li:sponsoredAccount:501", "Acme Shop", ["acme.nl"])], metSignalen: 1, lijstAfgekapt: false, signalenAfgekapt: false } : { ok: false, fout: "x", overslaan: true });
        return !nep.tabellen.kanaal_accountcatalogus.some((c) => c.account_id === "urn:li:sponsoredAccount:502");
      })()));
  }

  // ── Ongedaan komt niet terug (punt 1 van de review) ────────────────────────
  {
    const nep = maakNepDb(basis());
    const eerst = await voerAutomatischUit(sb(nep.db), A, true);
    const rij = nep.tabellen.kanaal_koppelingen.find((r) => r.client_id === "gads-1" && r.platform === "meta");
    check("O1 eerst automatisch gekoppeld", eerst.gekoppeld === 1 && !!rij, JSON.stringify(eerst));
    const terug = await ongedaan(sb(nep.db), gA, String(rij!.id));
    check("O2 ongedaan gemaakt", terug.ok);
    const weer = await voerAutomatischUit(sb(nep.db), A, true);
    check("O3 de volgende ronde koppelt het paar NIET opnieuw", weer.gekoppeld === 0 && nep.tabellen.kanaal_koppelingen.filter((r) => r.stand === "gekoppeld").length === 0
      && nep.tabellen.meta_connections.find((r) => r.client_id === "gads-1")?.status === "disabled", JSON.stringify(weer));
    const ver = await vernieuwCatalogus(sb(nep.db), A, async () => ({ ok: false, fout: "x", overslaan: true }));
    check("O4 ook niet via Vernieuwen (de wekelijkse ronde)", ver.automatisch.gekoppeld === 0 && nep.tabellen.meta_connections.find((r) => r.client_id === "gads-1")?.status === "disabled");
    const m = await leesMatrix(sb(nep.db), gA);
    const cel = m.beschikbaar ? m.matrix.rijen.find((r) => r.clientId === "gads-1")!.cellen.meta : null;
    check("O5 hooguit een voorstel, niet zeker, met de reden", cel?.toestand === "voorstel" && !cel.zeker && cel.nietAutomatisch.some((n) => n.includes("ongedaan")), JSON.stringify(cel));
    const mens = await bevestig(sb(nep.db), gA, [{ clientId: "gads-1", platform: "meta", accountId: "act_1001" }]);
    check("O6 een mens kan hem wel weer bevestigen", mens[0].ok && nep.tabellen.meta_connections.find((r) => r.client_id === "gads-1")?.status === "active", JSON.stringify(mens));
  }

  // ── Voorrang voor de signalen (punt 4) ─────────────────────────────────────
  {
    const start = basis();
    start.kanaal_accountcatalogus = start.kanaal_accountcatalogus.map((r) => ({ ...r, signalen_at: r.account_id === "act_1002" ? "2026-12-01T00:00:00Z" : null }));
    start.meta_connections = [{ client_id: "gads-1", ad_account_id: "act_1001", status: "active" }];
    const nep = maakNepDb(start);
    const gezien: Partial<Record<string, SignaalVoorrang>> = {};
    await vernieuwCatalogus(sb(nep.db), A, async (p, v) => { gezien[p] = v; return { ok: false, fout: "x", overslaan: true }; });
    const v = gezien.meta;
    check("VR1 vernieuwen geeft de voorrang door: doel matchen, het gekoppelde account ligt vast, de leeftijd van de signalen",
      v?.doel === "matchen" && v.vastliggend.has("act_1001") && v.signalenAt.get("act_1002") === "2026-12-01T00:00:00Z" && v.signalenAt.get("act_1003") === null, JSON.stringify(v && { ...v, vastliggend: [...v.vastliggend] }));
    // De wekelijkse ronde vernieuwt alleen met een bureaukoppeling (hier niet); de doelkeuze toetsen we dus direct.
    const c: Partial<Record<string, SignaalVoorrang>> = {};
    await vernieuwCatalogus(sb(nep.db), A, async (p, x) => { c[p] = x; return { ok: false, fout: "x", overslaan: true }; }, undefined, "controle");
    check("VR2 de domeincontrole vraagt doel controle", c.meta?.doel === "controle");
    const dc = readFileSync(join(import.meta.dirname, "domeincontrole.ts"), "utf8");
    check("VR3 en de wekelijkse ronde gebruikt dat doel", /vernieuwCatalogus\([\s\S]{0,120}"controle"\)/.test(dc));
  }
  {
    // Tweede controle, punt 5: een account waarvan het lezen faalt, krijgt een poging vastgelegd (oude signalen blijven)
    // en schuift daarmee achteraan in de volgorde.
    const start = basis();
    start.kanaal_accountcatalogus = start.kanaal_accountcatalogus.map((r) => r.account_id === "act_1003"
      ? { ...r, domeinen: ["oud.nl"], signalen_at: "2026-11-01T00:00:00Z" } : r);
    const nep = maakNepDb(start);
    const oud = start.kanaal_accountcatalogus.find((r) => r.account_id === "act_1003")!;
    const mislukt: CatalogusRij = {
      platform: "meta", accountId: "act_1003", naam: (oud.naam as string | null) ?? null, valuta: "EUR", tijdzone: null, status: "ACTIVE", customerId: null,
      domeinen: [], hoofddomein: null, merknamen: [], tagdomeinen: [], telefoons: [], actief: null, signalenGelezen: false, signalenPoging: true,
    };
    await vernieuwCatalogus(sb(nep.db), A, async (p) => p === "meta"
      ? { ok: true, rijen: [mislukt], metSignalen: 1, lijstAfgekapt: true, signalenAfgekapt: false } : { ok: false, fout: "x", overslaan: true });
    const na = nep.tabellen.kanaal_accountcatalogus.find((r) => r.account_id === "act_1003")!;
    check("VR4 mislukte poging: vastgelegd met de vlag, de oude signalen blijven", !!na.signalen_poging_at && na.signalen_mislukt === true
      && JSON.stringify(na.domeinen) === JSON.stringify(["oud.nl"]) && na.signalen_at === "2026-11-01T00:00:00Z", JSON.stringify(na));
    const gezien: Partial<Record<string, SignaalVoorrang>> = {};
    await vernieuwCatalogus(sb(nep.db), A, async (p, v) => { gezien[p] = v; return { ok: false, fout: "x", overslaan: true }; });
    check("VR5 de voorrang telt de laatste poging, niet alleen de laatste geslaagde lezing", gezien.meta?.signalenAt.get("act_1003") === na.signalen_poging_at,
      JSON.stringify(gezien.meta && [...gezien.meta.signalenAt]));
  }

  // ── Grootboek en oude weg (punt 5) ─────────────────────────────────────────
  {
    const start = basis();
    start.kanaal_koppelingen = [{ id: "kk-9", agency_id: A, client_id: "gads-1", platform: "meta", account_id: "act_1001", stand: "gekoppeld", bron: "voorstel", kans: 0.9,
      bewijs: { regels: [] }, gemaakt_at: "2026-12-01", gemaakt_door: "user-a", ongedaan_at: null, vorige_stand: null, controle_at: null, controle_afwijking: null }];
    start.meta_connections = [{ client_id: "gads-1", ad_account_id: "act_1001", status: "active" }];
    const nep = maakNepDb(start);
    check("OW1 de oude weg mag een koppeling uit het grootboek niet ontkoppelen of wijzigen", (await oudeWegGeblokkeerd(sb(nep.db), "gads-1", "meta", null))?.includes("beheerder van het bureau") === true
      && !(await oudeWegGeblokkeerd(sb(nep.db), "gads-1", "meta", null))?.includes("Instellingen")
      && (await oudeWegGeblokkeerd(sb(nep.db), "gads-1", "meta", "act_1003")) !== null);
    check("OW2 en geen account uit het grootboek bij een andere klant zetten", (await oudeWegGeblokkeerd(sb(nep.db), "gads-2", "meta", "act_1001"))?.includes("andere klant") === true
      && (await oudeWegGeblokkeerd(sb(nep.db), "gads-2", "meta", "act_1001"))?.includes("beheerder van het bureau") === true);
    check("OW3 een klant en account buiten het grootboek: vrij", (await oudeWegGeblokkeerd(sb(nep.db), "gads-2", "meta", "act_1002")) === null);
    // Gedeelde accounts: een account uit het grootboek van een ANDER bureau blokkeert de oude weg niet (en verraadt dus
    // ook niet dat het daar hangt).
    const metAnder = maakNepDb({ ...start, kanaal_koppelingen: [{ ...start.kanaal_koppelingen[0], agency_id: B, client_id: "gads-9" }] });
    check("OW3b hetzelfde account in het grootboek van een ander bureau: vrij", (await oudeWegGeblokkeerd(sb(metAnder.db), "gads-2", "meta", "act_1001")) === null);
    const zonder = maakNepDb(start, { ontbrekend: ["kanaal_koppelingen"] });
    check("OW4 zonder migratie 137: de oude weg werkt zoals vandaag", (await oudeWegGeblokkeerd(sb(zonder.db), "gads-1", "meta", null)) === null);

    // De matrix markeert een grootboek dat uit de pas loopt (een koppeling van vóór de blokkade).
    nep.tabellen.meta_connections[0].status = "disabled";
    const m = await leesMatrix(sb(nep.db), gA);
    check("OW5 grootboek gekoppeld, koppeltabel uit: gemarkeerd", m.beschikbaar && (m.matrix.rijen.find((r) => r.clientId === "gads-1")!.cellen.meta.uitDePas ?? "").includes("staat uit"));
    nep.tabellen.meta_connections[0] = { client_id: "gads-1", ad_account_id: "act_1003", status: "active" };
    const m2 = await leesMatrix(sb(nep.db), gA);
    check("OW6 ander account in de koppeltabel: gemarkeerd", m2.beschikbaar && (m2.matrix.rijen.find((r) => r.clientId === "gads-1")!.cellen.meta.uitDePas ?? "").includes("ander account"));
    nep.tabellen.meta_connections[0] = { client_id: "gads-1", ad_account_id: "act_1001", status: "active" };
    const m3 = await leesMatrix(sb(nep.db), gA);
    check("OW7 in de pas: geen markering", m3.beschikbaar && m3.matrix.rijen.find((r) => r.clientId === "gads-1")!.cellen.meta.uitDePas === null);

    const wortel = join(import.meta.dirname, "..", "..");
    const oud = readFileSync(join(wortel, "app/api/kanaal-koppeling/route.ts"), "utf8");
    const post = oud.slice(oud.indexOf("export async function POST"), oud.indexOf("export async function DELETE"));
    const del = oud.slice(oud.indexOf("export async function DELETE"));
    check("OW8 de oude route toetst het grootboek vóór elke schrijfactie (POST en DELETE), met 409",
      post.indexOf("oudeWegGeblokkeerd(") > 0 && post.indexOf("oudeWegGeblokkeerd(") < post.indexOf("koppelKanaal(supabase")
      && del.indexOf("oudeWegGeblokkeerd(") > 0 && del.indexOf("oudeWegGeblokkeerd(") < del.indexOf("ontkoppelKanaal(") && /blok[\s\S]{0,80}status: 409/.test(post) && /blok[\s\S]{0,80}status: 409/.test(del));
    check("OW9 een bezet account (23505) is een rustige 409, geen databasemelding", post.includes("AccountBezetFout") && /AccountBezetFout\)[^\n]*409/.test(post)
      && /23505[\s\S]{0,200}AccountBezetFout/.test(readFileSync(join(wortel, "lib/sync/kanaal-koppeling.ts"), "utf8")));
  }

  // ── Domeincontrole ─────────────────────────────────────────────────────────
  {
    const boek = (id: string, clientId: string, accountId: string, domein: string): GrootboekRij => ({
      id, clientId, platform: "meta", accountId, stand: "gekoppeld", bron: "automatisch", kans: 0.97,
      bewijs: { regels: [{ signaal: "domein", richting: "voor", gewicht: 4, tekst: `Advertenties gaan naar hetzelfde domein: ${domein}` }] },
      gemaaktAt: "2026-12-01", gemaaktDoor: null, ongedaanAt: null, vorigeStand: null, controleAt: null, controleAfwijking: null,
    });
    const cat = (accountId: string, domeinen: string[]): CatalogusRegel => ({
      platform: "meta", accountId, naam: null, valuta: null, tijdzone: null, status: "ACTIVE", customerId: null, domeinen, hoofddomein: domeinen[0] ?? null, merknamen: [],
      tagdomeinen: [], telefoons: [], actief: null, signalenGelezen: true, opgehaaldAt: null, signalenAt: null,
    });
    const r = controleerDomeinen(
      [boek("1", "k1", "act_1", "acme.nl"), boek("2", "k2", "act_2", "zenith.nl"), boek("3", "k3", "act_3", "delta.nl"), boek("4", "k4", "act_4", "x.nl")],
      [cat("act_1", ["acme.nl"]), cat("act_2", ["ander-merk.nl"]), cat("act_3", [])],
      new Map([["k1", ["acme.nl"]], ["k2", ["zenith.nl"]], ["k3", ["delta.nl"]], ["k4", ["x.nl"]]]),
    );
    check("DC1 zelfde domein: geen afwijking; ander domein: wel; geen domeinen: niet; weg uit de catalogus: verdwenen",
      JSON.stringify(r.afwijkingen.map((a) => [a.koppelingId, a.soort])) === JSON.stringify([["2", "ander_domein"], ["4", "verdwenen"]]) && r.gecontroleerd.length === 4,
      JSON.stringify(r));
    const r2 = controleerDomeinen([boek("5", "k5", "act_5", "oud.nl")], [cat("act_5", ["oud.nl"])], new Map([["k5", ["nieuw.nl"]]]));
    check("DC2 het domein waarop gekoppeld werd telt als toegestaan", r2.afwijkingen.length === 0);

    const start = basis();
    start.kanaal_koppelingen = [{ id: "kk-1", agency_id: A, client_id: "gads-2", platform: "meta", account_id: "act_1001", stand: "gekoppeld", bron: "voorstel", kans: 0.6,
      bewijs: { regels: [] }, gemaakt_at: "2026-12-01", gemaakt_door: "user-a", ongedaan_at: null, controle_at: null, controle_afwijking: null }];
    const nep = maakNepDb(start);
    const meldingen: string[] = [];
    const oud = console.log;
    console.log = (...a: unknown[]) => { meldingen.push(a.map(String).join(" ")); };
    let uit;
    try {
      uit = await wekelijkseDomeinControle(sb(nep.db), { vernieuwen: false });
    } finally {
      console.log = oud;
    }
    check("DC3 de ronde vindt de afwijking (Zenith aan het account van acme.nl)", uit.ok && uit.afwijkingen === 1 && uit.gecontroleerd === 1, JSON.stringify(uit));
    check("DC4 de uitkomst staat bij de koppeling", (nep.tabellen.kanaal_koppelingen[0].controle_afwijking as string[] | undefined)?.[0]?.includes("ander domein") === true, JSON.stringify(nep.tabellen.kanaal_koppelingen[0]));
    check("DC5 de melding gaat naar het platform (notify, alerts_log), niet naar een klant", meldingen.some((m) => m.includes("[alert]") && m.includes("afwijking"))
      && nep.tabellen.alerts_log?.some((r) => r.event_type === "koppeling_domein_afwijking" && r.client_id === null), JSON.stringify(nep.tabellen.alerts_log));
    check("DC5b de melding (Slack) noemt geen klant-id en geen domein, alleen het aantal", kernfeitDomeinControle(1) === meldingen.find((m) => m.includes("afwijking"))?.match(/Kanaalkoppelingen:[^\n]*/)?.[0]
      && !meldingen.join(" ").includes("gads-2") && !meldingen.join(" ").includes("acme.nl") && !JSON.stringify(nep.tabellen.alerts_log).includes("gads-2"), JSON.stringify(meldingen));
    const zin = controleProbleem("meta", ["ander domein: account acme.nl; klant zenith.nl"]);
    check("DC8 voor het platform: in de bel (rood) en in Beheer, Datastand per klant", zin.includes("domeincontrole wijkt af") && zin.includes("acme.nl")
      && syncMeldingen([{ clientId: "gads-2", naam: "Zenith Tuin", kanaal: "meta", laatsteSync: null, laatsteGeslaagd: null, status: "active", fout: null, probleem: zin }])[0]?.severity === "critical");
    const pd = readFileSync(join(import.meta.dirname, "..", "sync", "platform-datastand.ts"), "utf8");
    check("DC9 leesPlatformDatastand leest de controle uit het grootboek", /from\("kanaal_koppelingen"\)[\s\S]{0,120}controle_afwijking/.test(pd) && pd.includes("controleProbleem("));
    const gebruiker = await leesMatrix(sb(nep.db), gA);
    check("DC6 een gebruiker ziet de controle niet", gebruiker.beschikbaar && !JSON.stringify(gebruiker.matrix).includes("ander domein"));
    const platform = await leesMatrix(sb(nep.db), { ...gA, isPlatform: true });
    check("DC7 het platform wel", platform.beschikbaar && JSON.stringify(platform.matrix).includes("ander domein"));
  }

  // ── Bij de klant ───────────────────────────────────────────────────────────
  {
    const nep = maakNepDb({ meta_connections: [{ client_id: "k", ad_account_id: "act_1", status: "active" }], linkedin_connections: [{ client_id: "k", ad_account_urn: "urn:li:sponsoredAccount:1", status: "expired" }], microsoft_connections: [{ client_id: "k", account_id: "1", status: "disabled" }] });
    const k = await gekoppeldeKanalen(sb(nep.db), "k");
    check("K1 per kanaal alleen ja/nee en verlopen, geen account-id", JSON.stringify(k) === JSON.stringify([
      { platform: "meta", gekoppeld: true, opnieuwKoppelen: false }, { platform: "linkedin", gekoppeld: true, opnieuwKoppelen: true }, { platform: "microsoft", gekoppeld: false, opnieuwKoppelen: false },
    ]), JSON.stringify(k));
  }

  // ── Het voorbeeld ──────────────────────────────────────────────────────────
  {
    const v = voorbeeldMatrix();
    const cel = (id: string, p: "meta" | "linkedin" | "microsoft") => v.rijen.find((r) => r.clientId === id)!.cellen[p];
    check("VB1 het voorbeeld toont wat de regels doen: zeker, voorstel, twee landen niet automatisch, open",
      cel("voorbeeld-1", "meta").zeker && cel("voorbeeld-2", "meta").toestand === "voorstel" && !cel("voorbeeld-2", "meta").zeker
      && cel("voorbeeld-2", "microsoft").toestand === "voorstel" && !cel("voorbeeld-2", "microsoft").zeker
      && cel("voorbeeld-3", "linkedin").zeker && cel("voorbeeld-1", "linkedin").toestand === "open",
      JSON.stringify(v.rijen.map((r) => [r.clientId, Object.values(r.cellen).map((c) => `${c.platform}:${c.toestand}:${c.zeker}`)])));
    check("VB2 alleen verzonnen namen", v.rijen.every((r) => r.naam.startsWith("Voorbeeldklant")));
  }

  // ── De route (bron) ────────────────────────────────────────────────────────
  {
    const wortel = join(import.meta.dirname, "..", "..");
    const bron = readFileSync(join(wortel, "app/api/connections/kanalen/route.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
    const post = bron.slice(bron.indexOf("export async function POST"));
    const get = bron.slice(bron.indexOf("export async function GET"), bron.indexOf("export async function POST"));
    check("RT1 GET en POST toetsen eerst toegangKoppelscherm", get.indexOf("toegangKoppelscherm(") < get.indexOf("getSupabaseAdmin(") && post.indexOf("toegangKoppelscherm(") < post.indexOf("request.json()"));
    check("RT2 POST toetst de migratie vóór elke actie", post.indexOf("migratieAanwezig(db)") > 0 && post.indexOf("migratieAanwezig(db)") < post.indexOf("switch (actie.actie)") && post.includes("status: 503"));
    check("RT3 het bureau komt uit de sessie (toegang.gebruiker), nooit uit de body", !/agency_id|agencyId\s*:\s*body/.test(bron.replace(/g\.agencyId/g, "")));
    check("RT4 vernieuwen heeft een rem", post.includes("magVernieuwen(") && post.includes("429"));
    const cron = readFileSync(join(wortel, "app/api/cron/kanaal-domeincontrole/route.ts"), "utf8");
    check("RT5 de cron is CRON_SECRET fail-closed", cron.includes("if (!cronSecret)") && cron.includes("Bearer ${cronSecret}"));
    const vercel = readFileSync(join(wortel, "vercel.json"), "utf8");
    check("RT6 de cron staat (nog) niet gepland", !vercel.includes("kanaal-domeincontrole"));
  }

  delete process.env.KANAAL_AUTOMATISCH;
  console.log(`\nkanalen-route: ${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
}

void main();
