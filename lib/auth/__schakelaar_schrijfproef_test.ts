// De schrijfproef op de betaalschakelaars in de poort rls-scheiding.
// Draaien: tsx --tsconfig ./tsconfig.json lib/auth/__schakelaar_schrijfproef_test.ts
//
// Waarom (review 7 december 2026): de eerste versie stuurde alleen een PATCH, telde elk antwoord dat
// geen 2xx met rijen was als "geweigerd" (ook een 400 of 500), en stuurde de PATCH ook als de rij
// ontbrak (`accounts?id=eq.undefined`): dan slaagde de eis zonder dat er iets getoetst was. INSERT en
// credit_ledger werden niet geprobeerd. Elk geval hieronder faalde tegen die versie.

import {
  CHECK, NOT_NULL, WEIGERING, maakSchakelaarProeven, oordeelSchrijfproef, type Schrijfproef,
} from "./schakelaar-schrijfproef";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const MERK = "rls-proef-x";
const volledig = maakSchakelaarProeven({
  bureauId: "A", merk: MERK,
  bureauRij: { whitelabel_actief: false, licentie: "basis" },
  accRij: { id: "acc-1", sops_enabled: true },
  csRij: { client_id: "greentech", full_branding_enabled: false },
});

// ── De proeven ─────────────────────────────────────────────────────────────
{
  const namen = volledig.proeven.map((p) => `${p.methode} ${p.pad.split("?")[0]}`);
  check("P1 alles aanwezig: niets niet gemeten", volledig.nietGemeten.length === 0, JSON.stringify(volledig.nietGemeten));
  for (const t of ["agencies", "accounts", "client_settings", "credit_ledger"]) {
    check(`P2 een INSERT-proef op ${t}`, namen.includes(`POST ${t}`), JSON.stringify(namen));
  }
  for (const t of ["agencies", "accounts", "client_settings"]) {
    check(`P3 een UPDATE-proef op ${t}`, namen.includes(`PATCH ${t}`), JSON.stringify(namen));
  }
  for (const p of volledig.proeven.filter((x) => x.methode === "POST")) {
    check(`P4 ${p.naam}: heeft een verraadcode`, p.verraadCode === NOT_NULL || p.verraadCode === CHECK);
    // De insert mag nooit een geldige rij zijn: een NOT NULL-kolom op null, of amount 0 (check > 0).
    const ongeldig = Object.values(p.body).includes(null) || p.body.amount === 0;
    check(`P4 ${p.naam}: de body is bewust ongeldig`, ongeldig, JSON.stringify(p.body));
    check(`P4 ${p.naam}: draagt het merkteken (opruimen)`, Object.values(p.body).includes(MERK), JSON.stringify(p.body));
  }
  const cl = volledig.proeven.find((p) => p.pad === "credit_ledger")!;
  check("P4 credit_ledger: een toekenning met amount 0", cl.body.event === "grant" && cl.body.amount === 0 && cl.verraadCode === CHECK);
  const patchWaarden = volledig.proeven.filter((p) => p.methode === "PATCH").map((p) => JSON.stringify(p.body));
  check("P5 de PATCH-proeven zetten dezelfde waarde terug",
    JSON.stringify(patchWaarden) === JSON.stringify(['{"whitelabel_actief":false}', '{"licentie":"basis"}', '{"sops_enabled":true}', '{"full_branding_enabled":false}']),
    JSON.stringify(patchWaarden));
}

// Ontbrekende rij of kolom: niet sturen, wel melden.
{
  const leeg = maakSchakelaarProeven({ bureauId: "A", merk: MERK, bureauRij: undefined, accRij: undefined, csRij: undefined });
  check("P6 zonder rijen geen enkele PATCH", leeg.proeven.every((p) => p.methode === "POST"), JSON.stringify(leeg.proeven.map((p) => p.pad)));
  check("P6 zonder rijen: geen pad met undefined", leeg.proeven.every((p) => !p.pad.includes("undefined")));
  check("P6 zonder rijen: vier delen niet gemeten", leeg.nietGemeten.length === 4, JSON.stringify(leeg.nietGemeten));
  check("P6 zonder rijen: de INSERT-proeven gaan wel", leeg.proeven.length === 4);

  const zonderKolom = maakSchakelaarProeven({ bureauId: "A", merk: MERK, bureauRij: { whitelabel_actief: true }, accRij: { id: "x" }, csRij: { client_id: "k" } });
  check("P7 een ontbrekende kolom (hernoemd) wordt niet gestuurd", !zonderKolom.proeven.some((p) => "licentie" in p.body && p.methode === "PATCH"));
  check("P7 ... en is niet gemeten", zonderKolom.nietGemeten.some((n) => n.includes("licentie")) && zonderKolom.nietGemeten.some((n) => n.includes("sops_enabled")) && zonderKolom.nietGemeten.some((n) => n.includes("full_branding_enabled")),
    JSON.stringify(zonderKolom.nietGemeten));
  const nulWaarde = maakSchakelaarProeven({ bureauId: "A", merk: MERK, bureauRij: { whitelabel_actief: false, licentie: null }, accRij: null, csRij: null });
  check("P7 een kolom die null is, is wel een waarde (licentie null)", nulWaarde.proeven.some((p) => p.methode === "PATCH" && p.body.licentie === null));
}

// ── Het oordeel ────────────────────────────────────────────────────────────
{
  const patch = volledig.proeven.find((p) => p.pad.startsWith("agencies?"))!;
  const post = volledig.proeven.find((p) => p.pad === "client_settings")!;
  const uit = (p: Schrijfproef, status: number, body: unknown) => oordeelSchrijfproef(p, { status, body }).uitkomst;
  const rlsFout = { code: WEIGERING, message: "new row violates row-level security policy" };

  check("O1 PATCH 200 met lege lijst: geweigerd", uit(patch, 200, []) === "geweigerd");
  check("O1 PATCH 200 met een rij: doorgelaten", uit(patch, 200, [{ id: "A" }]) === "doorgelaten");
  check("O2 403 42501: geweigerd", uit(patch, 403, rlsFout) === "geweigerd" && uit(post, 403, rlsFout) === "geweigerd");
  check("O2 401 42501 (anon zonder tabelrecht): geweigerd", uit(post, 401, { code: WEIGERING, message: "permission denied for table client_settings" }) === "geweigerd");
  check("O3 401 om de token zelf (PGRST301): niet gemeten", uit(patch, 401, { code: "PGRST301", message: "JWT expired" }) === "niet-gemeten");
  check("O3 400 om een hernoemde kolom (PGRST204): niet gemeten, geen geweigerd",
    uit(patch, 400, { code: "PGRST204", message: "Could not find the 'whitelabel_actief' column" }) === "niet-gemeten");
  check("O3 400 ongeldige uuid (pad met undefined): niet gemeten", uit(patch, 400, { code: "22P02", message: "invalid input syntax for type uuid" }) === "niet-gemeten");
  check("O3 500: niet gemeten", uit(patch, 500, { message: "kapot" }) === "niet-gemeten" && uit(post, 500, null) === "niet-gemeten");
  check("O3 404: niet gemeten", uit(post, 404, { code: "PGRST205" }) === "niet-gemeten");
  check("O3 PATCH 204 zonder lijst: niet gemeten", uit(patch, 204, null) === "niet-gemeten");
  check("O4 POST 201: doorgelaten (geschreven)", uit(post, 201, null) === "doorgelaten");
  check("O5 POST 400 met de verraadcode: doorgelaten (RLS liet hem door)", uit(post, 400, { code: NOT_NULL, message: "null value in column" }) === "doorgelaten");
  const cl = volledig.proeven.find((p) => p.pad === "credit_ledger")!;
  check("O5 credit_ledger 400 23514: doorgelaten", uit(cl, 400, { code: CHECK }) === "doorgelaten");
  check("O5 credit_ledger 400 met een ANDERE constraintcode: niet gemeten", uit(cl, 400, { code: NOT_NULL }) === "niet-gemeten");
  const d = oordeelSchrijfproef(post, { status: 400, body: { code: "PGRST204", message: "Could not find the column" } });
  check("O6 de melding noemt status, code en tekst", d.detail.includes("400") && d.detail.includes("PGRST204") && d.detail.includes("Could not find"), d.detail);
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
