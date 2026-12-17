// Test: de sync-knop en de statusrij alleen voor een platformbeheerder (besluit eigenaar 10 december 2026).
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__sync_alleen_platform_test.ts
//
//   R  POST /api/sync weigert een niet-platformbeheerder met 403, server-side (lib/sync/sync-recht.ts);
//      het CRON_SECRET blijft een doorgang en een 401/403 van de toegangscheck gaat ongewijzigd terug.
//   S  De statusrij (bron, conversielag, datastand, sync) rendert niet voor een gewone gebruiker en
//      wel voor de platformbeheerder; ook niet zolang de rol nog laadt. De syncbadge zelf ook niet. In beide
//      weergaven staat de rij in de kop, direct onder de merkregel (S6).
//   K  Instellingen: het accountkaartje heeft zonder onSync geen knop "Nu synchroniseren".
//   L  De conversielag staat als zin in de uitleg bij de kerncijfers, niet meer als chip.
//   P  De platformbeheerder: de regels en meldingen uit de syncstatus (bel en Beheer).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SYNC_ALLEEN_PLATFORM, draagtCronGeheim, syncRechtBesluit, vereisSyncRecht } from "./sync-recht";
import { StatusRij, statusrijZichtbaar } from "../../components/dashboard/status-rij";
import { SyncStatusBadge } from "../../components/dashboard/sync-status-badge";
import { AccountKaartje } from "../../components/settings/google-accounts-sectie";
import { DatastandTabel } from "../../components/beheer/datastand-per-klant";
import { conversielagZin } from "./conversielag";
import { beoordeelSyncRegel, korteFout, syncMeldingen, VERS_UREN, type KlantSyncRegel } from "./platform-datastand";
import type { AccountRegel } from "../tenancy/google-accountkeuze";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const lees = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const zonderCommentaar = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\{\s*\}/g, "");

async function main() {
  // ── R: de route ──────────────────────────────────────────────────────────────
  console.log("R de route");
  {
    const gewoon = syncRechtBesluit({ cronGeheim: false, gebruiker: { isPlatform: false } });
    check("R1 een gewone gebruiker (ook admin van een bureau): 403", gewoon?.status === 403);
    check("R1 ... met een rustige zin, geen technische tekst", (await gewoon?.json())?.error === SYNC_ALLEEN_PLATFORM);
    check("R2 een platformbeheerder: door", syncRechtBesluit({ cronGeheim: false, gebruiker: { isPlatform: true } }) === null);
    const nietIngelogd = Response.json({ error: "Niet ingelogd" }, { status: 401 });
    check("R3 de weigering van de toegangscheck (401/403) gaat ongewijzigd terug", syncRechtBesluit({ cronGeheim: false, gebruiker: nietIngelogd }) === nietIngelogd);
    check("R4 het CRON_SECRET: door, zonder gebruiker", syncRechtBesluit({ cronGeheim: true, gebruiker: nietIngelogd }) === null);
    check("R5 zonder geheim in de omgeving telt een lege Bearer niet", !draagtCronGeheim(new Headers({ authorization: "Bearer " }), "") && !draagtCronGeheim(new Headers({ authorization: "Bearer undefined" }), undefined));
    check("R5 ... met het geheim wel", draagtCronGeheim(new Headers({ authorization: "Bearer geheim" }), "geheim"));

    let gevraagd = 0;
    const oud = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "geheim";
    const metGeheim = await vereisSyncRecht(new Request("http://x/api/sync", { method: "POST", headers: { authorization: "Bearer geheim" } }), async () => { gevraagd++; return { isPlatform: false }; });
    const zonder = await vereisSyncRecht(new Request("http://x/api/sync", { method: "POST" }), async () => { gevraagd++; return { isPlatform: false }; });
    if (oud === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = oud;
    check("R6 vereisSyncRecht: met het geheim door en zonder de gebruiker op te halen", metGeheim === null && gevraagd === 1);
    check("R6 ... zonder het geheim een gewone gebruiker 403", zonder?.status === 403);

    const route = zonderCommentaar(lees("app/api/sync/route.ts"));
    const post = route.slice(route.indexOf("export async function POST"), route.indexOf("export async function GET"));
    const slot = post.indexOf("vereisSyncRecht(request, () => requireClientAccess(\"sync:run\", clientId))");
    check("R7 de route: het slot vóór de eerste lezing (klantVanId) en vóór syncClient", slot > 0 && slot < post.indexOf("klantVanId(") && slot < post.indexOf("syncClient("));
    check("R7 ... de weigering komt terug (if (toegang) return toegang)", /const toegang = await vereisSyncRecht\([^\n]*\);\s*if \(toegang\) return toegang;/.test(post));
    check("R8 niet meer vereisKlantToegangUitBody: die laat lokaal zonder login iedereen door", !post.includes("vereisKlantToegangUitBody("));
    // De eerste sync na koppelen gaat niet via de route (syncClient rechtstreeks), dus blijft werken.
    check("R9 planEersteSync roept syncClient rechtstreeks aan, niet POST /api/sync", /syncClient/.test(lees("lib/sync/eerste-sync.ts")) && !/fetch\([^)]*\/api\/sync/.test(lees("lib/sync/eerste-sync.ts")));
    // Wie roept POST /api/sync aan in de browser? Alleen plekken achter isPlatform.
    const admin = lees("app/(app)/admin/page.tsx");
    check("R10 'Alle klanten inhalen' staat alleen in het platformblok van Beheer", /access\.isPlatform && \(\s*<>\s*<DatastandPerKlant \/>\s*<InhaalSectie \/>/.test(admin));
  }

  // ── S: de statusrij ──────────────────────────────────────────────────────────
  console.log("S de statusrij");
  {
    const rij = (zichtbaar: boolean, extra: Partial<Parameters<typeof StatusRij>[0]> = {}) => renderToStaticMarkup(createElement(StatusRij, {
      zichtbaar, laden: false, fout: false, demo: false, kanalenTekst: "Google Ads", lagDays: 3,
      stand: { tekst: "data t/m 9 dec 2026", alarm: false }, kanaalLabel: "", clientId: "gads-1", kanalen: ["google"], onSyncComplete: () => {}, eerlijkeTijd: true,
      ...extra,
    }));
    check("S1 gewone gebruiker: geen rij (geen bron, geen conversielag, geen datastand)", rij(false) === "", rij(false));
    check("S1 ... ook niet bij een mislukte sync of alarm in de datastand", rij(false, { stand: { tekst: "stil sinds 1 nov 2026", alarm: true } }) === "");
    check("S1 ... en niet als laadvlak", rij(false, { laden: true }) === "");
    const platform = rij(true);
    check("S2 platformbeheerder: de rij met bron, conversielag en datastand", /data-statusrij/.test(platform) && platform.includes("Live data uit Google Ads") && platform.includes("Conversielag: 3 dagen") && platform.includes("Data t/m 9 dec 2026"), platform);
    check("S2 ... compact (text-micro, py-0.5)", /text-micro/.test(platform) && /py-0\.5/.test(platform));
    check("S2 ... in de demo 'Demodata', nooit 'Live'", rij(true, { demo: true }).includes("Demodata") && !rij(true, { demo: true }).includes("Live data"));
    check("S3 statusrijZichtbaar: alleen een bevestigde platformbeheerder", statusrijZichtbaar({ isPlatform: true, loading: false })
      && !statusrijZichtbaar({ isPlatform: true, loading: true }) && !statusrijZichtbaar({ isPlatform: false, loading: false }));
    // Zonder sessie (lokaal, O1_AUTH_ENFORCED=false) en tijdens het laden geeft useAccess isPlatform false: geen badge.
    const badge = renderToStaticMarkup(createElement(SyncStatusBadge, { clientId: "gads-1" }));
    check("S4 de syncbadge zelf rendert niets zonder platformrol", badge === "", badge);
    const badgeBron = zonderCommentaar(lees("components/dashboard/sync-status-badge.tsx"));
    check("S4 ... en leest niets zonder platformrol", /useEffect\(\(\) => \{\s*if \(isPlatform\) loadStatus\(\);\s*\}, \[loadStatus, isPlatform\]\);/.test(badgeBron) && /if \(!isPlatform\) return null;/.test(badgeBron));
    const dash = zonderCommentaar(lees("components/dashboard/client-dashboard.tsx"));
    check("S5 het dashboard gebruikt StatusRij met statusrijZichtbaar(toegang), in beide weergaven (één bronrij)", /zichtbaar=\{statusrijZichtbaar\(toegang\)\}/.test(dash) && (dash.match(/\{bronrij\}/g) ?? []).length === 2);
    check("S5 ... en heeft geen eigen chips meer", !dash.includes("Conversielag:") && !dash.includes("Live data uit") && !dash.includes("<SyncStatusBadge"));

    // S6 (17 december 2026): "Ik mis de sync knop in de nieuwe weergave, ik zag deze alleen toen ik het knopje
    // omzette." In de nieuwe weergave (sinds 16 december de standaard) stond de rij onder de kaarten, de tegels en
    // de grafiek. Nu in BEIDE weergaven in de kop, direct onder de merkregel en vóór de tabbladen, onvoorwaardelijk
    // (de enige regel is statusrijZichtbaar(toegang) binnen StatusRij, uit useAccess).
    const begin = dash.indexOf("{nieuweWeergave ? (");
    const midden = dash.indexOf(") : (", begin);
    const eind = dash.indexOf("</>\n      )}", midden);
    check("S6 de kop kiest tussen twee takken", begin > 0 && midden > begin && eind > midden, `${begin} / ${midden} / ${eind}`);
    const nieuw = dash.slice(begin, midden);
    const oud = dash.slice(midden, eind);
    for (const [naam, tak] of [["nieuwe", nieuw], ["vertrouwde", oud]] as const) {
      const plek = tak.indexOf("{bronrij}");
      const kopregel = tak.indexOf("data-kopregel");
      const tussen = tak.slice(kopregel, plek);
      check(`S6 ${naam} weergave: de bronrij precies één keer, los (geen eigen voorwaarde)`, (tak.match(/\{bronrij\}/g) ?? []).length === 1 && /\n\s*\{bronrij\}\n/.test(tak));
      check(`S6 ${naam} weergave: direct onder de merkregel (de kopregel sluit, dan de rij), vóór de tabbladen`, kopregel > 0 && plek > kopregel && plek < tak.indexOf("{tabnav}")
        && /\{aanpasKnop\}\s*<\/div>\s*$/.test(tussen) && !/\{geenDataMelding\}|\{tabnav\}|<OverzichtBovenkant|voorstelbalk/.test(tussen), `kopregel ${kopregel}, bronrij ${plek}`);
    }
    const nieuwPlek = nieuw.indexOf("{bronrij}");
    check("S6 nieuwe weergave: boven de kaarten, de tegels en de grafiek (OverzichtBovenkant) en de voorstelbalk",
      nieuwPlek >= 0 && nieuwPlek < nieuw.indexOf("<OverzichtBovenkant") && nieuwPlek < nieuw.indexOf("&& voorstelbalk}"));
    check("S6 de bronrij hangt niet af van de weergave of het tabblad: alleen statusrijZichtbaar(toegang) uit useAccess",
      /const toegang = useAccess\(\);/.test(dash)
      && /const bronrij = clientData\.source === "api" && \(\s*<StatusRij\s+zichtbaar=\{statusrijZichtbaar\(toegang\)\}/.test(dash));
  }

  // ── K: Instellingen ──────────────────────────────────────────────────────────
  console.log("K Instellingen");
  {
    const regel: AccountRegel = {
      customerId: "1234567890", naam: "Groen-Tech BV", valuta: "EUR", tijdzone: "Europe/Amsterdam", status: "ENABLED",
      isManager: false, isTestaccount: false, stand: "gekoppeld", klant: { clientId: "gads-1234567890", naam: "Groen-Tech" },
    };
    const kaart = (onSync?: () => void) => renderToStaticMarkup(createElement(AccountKaartje, {
      account: regel, keuze: "overslaan", onKeuze: () => {}, resultaat: null, sync: null, onSync, syncUit: false,
    }));
    check("K1 zonder onSync (gebruiker): geen 'Nu synchroniseren'", !kaart().includes("Nu synchroniseren"));
    check("K2 met onSync (platform): wel", kaart(() => {}).includes("Nu synchroniseren"));
    const sectie = zonderCommentaar(lees("components/settings/google-accounts-sectie.tsx"));
    check("K3 de sectie geeft onSync en de reeks alleen aan een platformbeheerder", /onSync=\{magSyncen \?/.test(sectie) && /const zelfTeSyncenLijst = magSyncen \?/.test(sectie));
  }

  // ── L: de conversielag ───────────────────────────────────────────────────────
  console.log("L de conversielag");
  {
    check("L1 de zin noemt de dagen", conversielagZin(3).includes("3 dagen") && conversielagZin(1).includes("1 dag "));
    const band = zonderCommentaar(lees("components/dashboard/period-summary.tsx"));
    check("L2 de band en de tegels tonen hem in een Uitleg naast het periodelabel", (band.match(/\{lagUitleg\}/g) ?? []).length === 2 && /<Uitleg label="Uitleg bij de kerncijfers"[^>]*>\{conversielagZin\(conversielag\)\}<\/Uitleg>/.test(band));
    const dash = zonderCommentaar(lees("components/dashboard/client-dashboard.tsx"));
    check("L3 beide weergaven geven de conversielag door", /<PeriodSummary [^\n]*conversielag=\{lagDays\}/.test(dash) && /conversielag=\{lagDays\}\s*\/>/.test(dash)
      && /conversielag=\{conversielag\}/.test(lees("components/dashboard/overzicht-bovenkant.tsx")));
  }

  // ── P: de platformbeheerder ──────────────────────────────────────────────────
  console.log("P de platformbeheerder");
  {
    const NU = Date.parse("2026-12-10T12:00:00Z");
    const uurGeleden = (u: number) => new Date(NU - u * 3_600_000).toISOString();
    const g = (extra: Partial<KlantSyncRegel>): Omit<KlantSyncRegel, "probleem"> => ({
      clientId: "gads-1", naam: "K", kanaal: "google", laatsteSync: uurGeleden(2), laatsteGeslaagd: uurGeleden(2), status: "success", fout: null, ...extra,
    });
    check("P1 Google geslaagd en vers: geen probleem", beoordeelSyncRegel(g({}), NU) === null);
    check("P2 laatste Google-run mislukt", beoordeelSyncRegel(g({ status: "failed" }), NU) === "Laatste Google-sync mislukt");
    check("P2 ... onvolledig", beoordeelSyncRegel(g({ status: "partial" }), NU) === "Laatste Google-sync onvolledig");
    check("P2 ... toegang verlopen", /toegang verlopen/.test(beoordeelSyncRegel(g({ status: "toegang_verlopen" }), NU) ?? ""));
    check(`P3 meer dan ${VERS_UREN} uur geen geslaagde sync`, beoordeelSyncRegel(g({ laatsteGeslaagd: uurGeleden(VERS_UREN + 1) }), NU) === `Google-sync: ${VERS_UREN + 1} uur geen verse data`);
    check(`P3 ... precies ${VERS_UREN - 1} uur is nog vers`, beoordeelSyncRegel(g({ laatsteGeslaagd: uurGeleden(VERS_UREN - 1) }), NU) === null);
    check("P3 ... nooit geslaagd", beoordeelSyncRegel(g({ laatsteGeslaagd: null }), NU) === "Google-sync: nog nooit geslaagd");
    const meta = g({ kanaal: "meta", status: "active" });
    check("P4 kanaal vers zonder fout: geen probleem", beoordeelSyncRegel(meta, NU) === null);
    check("P4 kanaal te oud", beoordeelSyncRegel({ ...meta, laatsteGeslaagd: uurGeleden(40) }, NU) === "Meta-sync: 40 uur geen verse data");
    check("P4 kanaal met foutregel", beoordeelSyncRegel({ ...meta, fout: "x" }, NU) === "Meta-sync: fout bij de laatste poging");
    check("P4 kanaal verlopen", beoordeelSyncRegel({ ...meta, status: "expired" }, NU) === "Meta-sync: toegang verlopen");
    check("P5 korteFout: één regel, hoogstens 200 tekens", korteFout("a\n  b") === "a b" && (korteFout("x".repeat(500))?.length ?? 0) === 200 && korteFout("") === null);

    const regels: KlantSyncRegel[] = [
      { ...g({ clientId: "gads-1", naam: "Mislukt", status: "failed", fout: "Google Ads API error (503)" }), probleem: "Laatste Google-sync mislukt" },
      { ...g({ clientId: "gads-2", naam: "Oud" }), probleem: "Google-sync: 40 uur geen verse data" },
      { ...g({ clientId: "gads-3", naam: "Goed" }), probleem: null },
    ];
    const m = syncMeldingen(regels);
    check("P6 de bel: een melding per probleem, niet voor wat goed is", m.length === 2 && !m.some((x) => x.clientName === "Goed"));
    check("P6 ... mislukt rood met de foutregel, te oud amber", m[0].severity === "critical" && m[0].message.includes("503") && m[1].severity === "warning");
    const top = zonderCommentaar(lees("components/layout/top-bar.tsx"));
    // Sinds de aansluitverzoeken (10 december 2026) staan er drie soorten in de bel; de syncmeldingen alleen voor het platform.
    check("P7 de bel haalt de syncmeldingen alleen voor een platformbeheerder", /if \(!isPlatform\) return;\s*let afgebroken = false;\s*fetch\("\/api\/admin\/datastand"\)/.test(top)
      && /const alleMeldingen = \[[^\n]*\.\.\.\(isPlatform \? syncNotifications : \[\]\)[^\n]*\];/.test(top) && (top.match(/\.\.\.(?:\(isPlatform \? )?syncNotifications/g) ?? []).length === 1);
    const route = zonderCommentaar(lees("app/api/admin/datastand/route.ts"));
    check("P8 de route eist een platformbeheerder", /const auth = await vereisPlatform\(\);\s*if \(auth instanceof Response\) return auth;/.test(route));
    const tabel = renderToStaticMarkup(createElement(DatastandTabel, { regels }));
    check("P9 Beheer: de tabel met de foutregel en de problemen gemarkeerd", tabel.includes("2 van 3 syncs met een probleem") && (tabel.match(/data-datastand-regel="probleem"/g) ?? []).length === 2 && tabel.includes("Google Ads API error (503)"));
  }

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
