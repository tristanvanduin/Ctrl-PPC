// De entiteittabellen van Meta, LinkedIn en Microsoft zijn per KLANT, niet per platform-id (gedeelde accounts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__entiteit_per_klant_test.ts
//
// Waarom (review 11 december 2026, docs/gedeelde-accounts.md): met migratie 142 kunnen twee bureaus elk een eigen klant
// op hetzelfde LinkedIn-, Microsoft- of Meta-account hebben. De entiteittabellen hadden een primaire sleutel op het id
// van het platform alleen (linkedin_campaigns: campaign_urn, microsoft_campaigns: campaign_id, ...), en de sync upsertte
// met onConflict op dat id. De sync van B zette zo de rijen van A op de klant van B, en de nacht erna andersom: A verloor
// campagnenamen en budgetten door wat B deed, en B zag aan het verdwijnen dat er een tweede eigenaar was.
//
// Nu: 142 zet client_id in de primaire sleutel (punt 0), en de code upsert op de primaire sleutel (zonder onConflict),
// zodat dezelfde code vóór en na 142 klopt. Deze test bewaakt de code; scripts/proef-142 bewaakt de SQL (eis 14, met een
// zelftest die 142 zonder punt 0 moet afkeuren).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { vindUpserts } from "../data-access/upsert-sleutels";
import { FEITENTABELLEN } from "../data-access/feitentabellen";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const WORTEL = join(__dirname, "..", "..");

/** De entiteittabellen en de primaire sleutel die 142 ze geeft. */
const ENTITEITEN: Record<string, string> = {
  linkedin_campaign_groups: "client_id, group_urn",
  linkedin_campaigns: "client_id, campaign_urn",
  linkedin_creatives: "client_id, creative_urn",
  linkedin_lead_forms: "client_id, form_urn",
  meta_campaigns: "client_id, campaign_id",
  meta_adsets: "client_id, adset_id",
  meta_ads: "client_id, ad_id",
  meta_creatives: "client_id, creative_id",
  meta_creative_visual_features: "client_id, creative_id, asset_key",
  microsoft_campaigns: "client_id, campaign_id",
  microsoft_adgroups: "client_id, adgroup_id",
};

function bron(dir: string, uit: string[] = []): string[] {
  for (const naam of readdirSync(dir)) {
    if (naam === "node_modules" || naam.startsWith(".")) continue;
    const pad = join(dir, naam);
    if (statSync(pad).isDirectory()) bron(pad, uit);
    else if (/\.(ts|tsx)$/.test(naam) && !/__.*_test\.|\.test\./.test(naam)) uit.push(pad);
  }
  return uit;
}

console.log("de code: geen upsert op het platform-id alleen");
{
  const fout: string[] = [];
  let gezien = 0;
  for (const pad of [...bron(join(WORTEL, "lib")), ...bron(join(WORTEL, "app"))]) {
    const tekst = readFileSync(pad, "utf8");
    if (!Object.keys(ENTITEITEN).some((t) => tekst.includes(t))) continue;
    for (const v of vindUpserts(relative(WORTEL, pad), tekst, new Map(), FEITENTABELLEN)) {
      for (const d of v.doelen) {
        if (!(d.tabel in ENTITEITEN)) continue;
        gezien += 1;
        if (!d.kolommen.split(",").map((k) => k.trim()).includes("client_id")) fout.push(`${v.bestand}:${v.regel} ${d.tabel} onConflict "${d.kolommen}"`);
      }
    }
  }
  check("E1 elke upsert op een entiteittabel botst op een sleutel met client_id (of op de primaire sleutel)", fout.length === 0, fout.join("; "));
  check("E1 ... (en er staat er nu geen enkele met een eigen onConflict)", gezien === 0, String(gezien));
}

console.log("\nde drie schrijvers upserten op de primaire sleutel");
{
  const runs = readFileSync(join(WORTEL, "lib/sync/kanaal-runs.ts"), "utf8");
  for (const t of ["linkedin_campaign_groups", "linkedin_campaigns", "linkedin_creatives"]) {
    const m = new RegExp(`from\\("${t}"\\)\\.upsert\\(([^;]*)\\);`).exec(runs);
    check(`E2 ${t}: upsert zonder onConflict`, !!m && !m[1].includes("onConflict"), m?.[0] ?? "niet gevonden");
  }
  const ms = readFileSync(join(WORTEL, "lib/microsoft/sync.ts"), "utf8");
  check("E3 microsoft_campaigns: op de primaire sleutel (null)", /upsert\(ctx, "microsoft_campaigns", campagneRijen, null,/.test(ms));
  check("E3 microsoft_adgroups: op de primaire sleutel (null)", /upsert\(ctx, "microsoft_adgroups", adgroupRijen, null,/.test(ms));
  check("E3 het hulpje stuurt bij null geen onConflict mee", /onConflict === null\s*\?\s*await ctx\.supabase\.from\(tabel\)\.upsert\(rijen, \{ ignoreDuplicates: false \}\)/.test(ms));
  const mc = readFileSync(join(WORTEL, "app/api/analysis/meta-creatives/route.ts"), "utf8");
  check("E4 de beeldanalyse: geen onConflict op (creative_id, asset_key)", !/onConflict:\s*"creative_id,asset_key"/.test(mc));
  check("E5 de inventaris van upserts ziet null als de primaire sleutel",
    vindUpserts("a.ts", `await upsert(ctx, "microsoft_campaigns", r, null, "campaigns")`, new Map(), FEITENTABELLEN).length === 0);
}

console.log("\nmigratie 142 zet client_id in de primaire sleutel van elke entiteittabel");
{
  const sql = readFileSync(join(WORTEL, "scripts/migrations/142_gedeelde_accounts.sql"), "utf8");
  const punt0 = /-- ── 0\. de entiteittabellen[\s\S]*?\nend \$\$;/.exec(sql)?.[0] ?? "";
  for (const [tabel, sleutel] of Object.entries(ENTITEITEN)) {
    check(`E6 142: ${tabel} krijgt (${sleutel})`, punt0.includes(`('${tabel}', '${sleutel}')`));
  }
  check("E6 punt 0 staat vóór de indexen per bureau (die maken het delen pas mogelijk)",
    punt0.length > 0 && sql.indexOf(punt0) < sql.indexOf("een_klant_per_account_per_bureau\n"));
}

// Review 11 december 2026: na 142 kan de code niet terug naar een deploy van vóór deze bouw (instant rollback): de oude
// upserts met onConflict op het platform-id geven 42P10, ook die van de beeldanalyse (meta_creative_visual_features).
console.log("\nde waarschuwing tegen terugrollen staat in de kop van 142 en in README_MIGRATIES");
{
  const sql = readFileSync(join(WORTEL, "scripts/migrations/142_gedeelde_accounts.sql"), "utf8");
  const kop = sql.slice(0, sql.indexOf("\nbegin;"));
  const terug = kop.slice(kop.indexOf("── TERUGDRAAIEN"));
  const readme = readFileSync(join(WORTEL, "scripts/migrations/README_MIGRATIES.md"), "utf8");
  const regel142 = readme.slice(readme.indexOf("- 142 gedeelde_accounts"), readme.indexOf("\n## ", readme.indexOf("- 142 gedeelde_accounts")));
  check("E7 kop 142, TERUGDRAAIEN: niet terugrollen naar een deploy van vóór deze bouw", /NIET TERUGROLLEN NAAR EEN DEPLOY VAN VÓÓR DEZE BOUW/.test(terug));
  check("E7 kop 142, TERUGDRAAIEN: eerst punt 0 terug, of alleen de database", /eerst punt 0 terug/.test(terug) && /alleen de database terug en laat de code staan/.test(terug));
  check("E7 kop 142: de 42P10-plekken noemen ook de beeldanalyse", /42P10[\s\S]{0,200}meta_creative_visual_features/.test(kop.slice(0, kop.indexOf("── WAAROM"))));
  check("E7 README 142: niet terugrollen", /niet terugrollen naar een deploy van vóór deze bouw/.test(regel142) && /alleen de database terug en laat de code staan/.test(regel142));
  check("E7 README 142: de 42P10-plekken noemen ook de beeldanalyse", /meta_creative_visual_features[\s\S]{0,200}42P10/.test(regel142));
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
