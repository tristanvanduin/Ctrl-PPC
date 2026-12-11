// Test: geen terugval op de sleutels van het platform voor Meta, LinkedIn en Microsoft (11 december 2026, review C1,
// docs/gedeelde-accounts.md). Het token van de omgeving (META_ADS_ACCESS_TOKEN, LINKEDIN_REFRESH_TOKEN,
// MICROSOFT_ADS_REFRESH_TOKEN) ziet de accounts van het platform en van iedereen die het platform toegang gaf. Drie
// wegen lieten een bureau daarmee lezen:
//   1. POST /api/kanaal-koppeling toetste alleen de VORM van het account-id: een bureau kon elk id aan een eigen klant
//      hangen (ook een account dat een ander bureau had ontkoppeld; de unieke index geldt alleen niet-disabled);
//   2. /api/meta-ads haalde met het platformtoken de maand-, week- en campagnecijfers op van elk account dat bij een
//      eigen klant stond;
//   3. na het intrekken van de eigen koppeling viel de nachtsync voor die klant terug op het platformtoken.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__kanaal_geen_omgevingsterugval_test.ts
//
//   A  accountInLijstBesluit (puur): alleen een account uit de lijst van het bureau.
//   C  De credentials per klant: met een omgevingstoken en geen of een ingetrokken bureaukoppeling: null.
//   N  De nachtsync: een bureau zonder (of met een ingetrokken) koppeling wordt overgeslagen, ook met omgevingstoken.
//   R  De koppelroute toetst de lijst vóór koppelKanaal, en kent geen omgevingsterugval meer.
//   M  /api/meta-ads: alles behalve de status alleen voor een platformbeheerder, vóór het platformtoken.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { accountInLijstBesluit } from "./kanaal-koppeling";
import type { AccountLijst } from "./kanaal-accounts";
import { heeftKoppelingOfTerugval, splitsOpKoppeling, KOPPELING_VAN_BRON, type KoppelingStand } from "./cron-koppeling";
import { metaCredentialsVoorKlant, linkedinCredentialsVoorKlant, microsoftCredentialsVoorKlant } from "@/lib/tenancy/kanaal-credentials";
import { FakeSupabase } from "../decision/__fake_supabase";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const lees = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

const OMGEVING: Record<string, string> = {
  META_ADS_APP_ID: "env-app", META_ADS_APP_SECRET: "env-secret", META_ADS_ACCESS_TOKEN: "platform-meta-token",
  LINKEDIN_CLIENT_ID: "env-li-id", LINKEDIN_CLIENT_SECRET: "env-li-secret", LINKEDIN_REFRESH_TOKEN: "platform-li-token",
  MICROSOFT_ADS_CLIENT_ID: "env-ms-id", MICROSOFT_ADS_CLIENT_SECRET: "env-ms-secret",
  MICROSOFT_ADS_DEVELOPER_TOKEN: "env-ms-dev", MICROSOFT_ADS_REFRESH_TOKEN: "platform-ms-token",
};

async function main(): Promise<void> {
  // ── A ──
  const lijst: AccountLijst = { ok: true, bron: "bureau", accounts: [{ id: "act_111", naam: "Eigen", valuta: "EUR", status: "ACTIVE" }] };
  check("A1 een account uit de lijst van het bureau mag", accountInLijstBesluit(lijst, "act_111", "meta").ok);
  const vreemd = accountInLijstBesluit(lijst, "act_999", "meta");
  check("A2 een account buiten de lijst: 403 (het tegenvoorbeeld van de review)", !vreemd.ok && vreemd.status === 403, JSON.stringify(vreemd));
  const li: AccountLijst = { ok: true, bron: "bureau", accounts: [{ id: "urn:li:sponsoredAccount:5085", naam: "B2B", valuta: null, status: null }] };
  check("A3 de lijst wordt in dezelfde vorm vergeleken als het verzoek", accountInLijstBesluit(li, "urn:li:sponsoredAccount:5085", "linkedin").ok && !accountInLijstBesluit(li, "urn:li:sponsoredAccount:5086", "linkedin").ok);
  const geen = accountInLijstBesluit({ ok: false, reden: "geen_credentials", fout: "x" }, "act_111", "meta");
  check("A4 zonder lijst (geen credentials): weigeren, 409", !geen.ok && geen.status === 409);
  const apiFout = accountInLijstBesluit({ ok: false, reden: "api_fout", fout: "boem" }, "act_111", "meta");
  check("A5 zonder lijst (API-fout): weigeren, 502 (niet stil doorlaten)", !apiFout.ok && apiFout.status === 502);
  // Review 11 december 2026: "handmatig" liet elk Microsoft-account-id door; met de unieke index van 137 kon een bureau zo
  // testen of een account bij een ander bureau hangt (409), of het vooraf bezetten.
  const handmatig = accountInLijstBesluit({ ok: false, reden: "handmatig", fout: "x" }, "777", "microsoft");
  check("A6 Microsoft zonder customer-id (handmatig): weigeren, 422 met de weg erbij", !handmatig.ok && handmatig.status === 422 && handmatig.fout.includes("customer-id"), JSON.stringify(handmatig));
  check("A7 een lege lijst laat niets door", !accountInLijstBesluit({ ok: true, bron: "bureau", accounts: [] }, "act_111", "meta").ok);

  // ── C ──
  for (const [k, v] of Object.entries(OMGEVING)) process.env[k] = v;
  const lezers = [
    { naam: "meta", provider: "meta", lees: metaCredentialsVoorKlant },
    { naam: "linkedin", provider: "linkedin", lees: linkedinCredentialsVoorKlant },
    { naam: "microsoft", provider: "microsoft_ads", lees: microsoftCredentialsVoorKlant },
  ];
  for (const l of lezers) {
    for (const status of [null, "ingetrokken"] as const) {
      const sb = new FakeSupabase();
      sb.seed("accounts", [{ id: "u1", client_id: "kB", name: "Klant van B", source: l.naam, external_id: null, agency_id: "bureauB" }]);
      if (status) sb.seed("agency_connections", [{ agency_id: "bureauB", provider: l.provider, external_id: null, token_ref: null, scopes: [], status, expires_at: null, connected_at: null, last_refreshed_at: null, last_error: null }]);
      const uit = await l.lees(sb as never, "kB");
      check(`C1 ${l.naam}, ${status ?? "geen rij"}: geen credentials, ook met het platformtoken in de omgeving`, uit === null, JSON.stringify(uit));
    }
    const zonderBureau = await l.lees(new FakeSupabase() as never, "onbekend");
    check(`C2 ${l.naam}: een klant zonder bureau krijgt het platformtoken ook niet`, zonderBureau === null);
  }

  // ── N ──
  const standen = new Map<string, KoppelingStand>();
  for (const bron of ["meta", "linkedin", "microsoft"] as const) {
    check(`N1 ${bron}: geen terugval-token in de nachtsync`, KOPPELING_VAN_BRON[bron].terugvalToken === null);
    check(`N2 ${bron}: bureau zonder koppeling wordt overgeslagen, ook met het platformtoken`, !heeftKoppelingOfTerugval(standen, "bureauB", bron, OMGEVING));
    const s = splitsOpKoppeling(["kB"], () => "bureauB", bron, standen, OMGEVING);
    check(`N3 ${bron}: splitsOpKoppeling draait de klant niet`, s.draaien.length === 0 && (s.overgeslagen.get("bureauB") ?? []).length === 1);
  }
  for (const k of Object.keys(OMGEVING)) delete process.env[k];

  const cred = lees("lib/tenancy/kanaal-credentials.ts");
  for (const f of ["metaCredentialsVoorKlant", "linkedinCredentialsVoorKlant", "microsoftCredentialsVoorKlant", "metaCredentialsVoorBureau", "linkedinCredentialsVoorBureau", "microsoftCredentialsVoorBureau"]) {
    const i = cred.indexOf(`export async function ${f}`);
    const romp = cred.slice(i, cred.indexOf("\n}\n", i));
    check(`C3 ${f} leest geen token uit de omgeving`, i > 0 && !/process\.env\.\w*(_ACCESS_TOKEN|_REFRESH_TOKEN)|bron: "omgeving"/.test(romp), romp.slice(0, 160));
  }

  // ── R ──
  const route = lees("app/api/kanaal-koppeling/route.ts");
  const post = route.slice(route.indexOf("export async function POST"), route.indexOf("export async function DELETE"));
  const lijstToets = post.indexOf("accountInLijstBesluit(lijst,");
  check("R1 koppelen toetst het account tegen de lijst van het bureau", lijstToets > 0 && post.indexOf("const lijst = await kanaalAccounts(") > 0 && post.indexOf("const lijst = await kanaalAccounts(") < lijstToets);
  check("R1b bij Microsoft onder het customer-id uit het verzoek (dat leest de sync)", /kanaalAccounts\(supabase, verzoek\.clientId, verzoek\.kanaal, \{ microsoftCustomerId: verzoek\.customerId \}\)/.test(post));
  check("R2 en dat vóór koppelKanaal", lijstToets > 0 && lijstToets < post.indexOf("koppelKanaal("));
  check("R3 de route kent geen omgevingsterugval of platformuitzondering meer", !/omgeving"|isPlatform|OMGEVING_/.test(route));

  // ── T ── tekst en takken die nog een terugval beweerden (review 11 december 2026)
  const credTekst = lees("lib/tenancy/credentials.ts");
  check("T1 CredentialBron kent alleen \"bureau\"", /export type CredentialBron = "bureau";/.test(credTekst));
  check("T2 de kop van credentials.ts zegt niet meer dat de kanalen hun terugval nog hebben", !/hun terugval nog hebben/.test(credTekst));
  const runs = lees("lib/sync/kanaal-runs.ts");
  check("T3 kanaal-runs.ts heeft geen tak voor bron \"omgeving\" meer", !/bron === "omgeving"|bron is de omgeving/.test(runs));
  const instellingen = lees("app/(app)/settings/page.tsx");
  check("T4 Instellingen vraagt geen LINKEDIN_REFRESH_TOKEN meer (niets leest hem)", !instellingen.includes("LINKEDIN_REFRESH_TOKEN"));
  const liBlok = instellingen.slice(instellingen.indexOf('provider="linkedin"'), instellingen.indexOf('provider="microsoft_ads"'));
  check("T5 Instellingen belooft geen LinkedIn-verbindingstest (die bestaat niet)", liBlok.length > 0 && !liBlok.includes("verbindingstest"));
  check("T6 het koppelscherm kent geen bureautoken 'uit de omgevingsvariabelen' meer", !lees("components/settings/kanaal-koppelingen-sectie.tsx").includes("uit de omgevingsvariabelen"));

  // ── M ──
  const meta = lees("app/api/meta-ads/route.ts");
  const get = meta.slice(meta.indexOf("export async function GET"));
  const poort = get.indexOf("if (!(await isPlatformGebruiker()))");
  check("M1 /api/meta-ads toetst de platformbeheerder", poort > 0);
  check("M2 vóór het platformtoken wordt gelezen en vóór elke actie", poort > 0 && poort < get.indexOf("getCredentials()") && poort < get.indexOf("switch (action)"));
  check("M3 alleen de status (uit de database) zit ervoor", get.slice(0, poort).includes('=== "status"') && !/listAdAccounts|getAccountMetrics|getCampaignMetrics|getConversionEvents/.test(get.slice(0, poort)));
  check("M4 isPlatform komt uit de sessie, niet uit het verzoek", /getAuthUser\(\)\)\?\.isPlatform === true/.test(meta) && !/searchParams\.get\("platform"\)/.test(meta));

  console.log(`kanaal geen omgevingsterugval: ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
