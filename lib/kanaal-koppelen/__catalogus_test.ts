// De catalogus-vullers per platform tegen een NEP-API (geen enkele echte aanvraag bij Meta, LinkedIn of Microsoft).
// Draaien: tsx --tsconfig ./tsconfig.json lib/kanaal-koppelen/__catalogus_test.ts
//
// Wat dit bewijst: de verwerking (ids naar de vorm van de koppeltabellen, domeinen uit de creaties, paginering,
// grenzen, een fout per account die de rest niet breekt, geen token in de URL). Wat het NIET bewijst: dat de
// platforms zo antwoorden. Dat is pas met een echt account te toetsen (docs/kanalen-koppelen.md, "Open").

import { META_GRAPH_BASE } from "@/lib/meta/api-version";
import { CATALOGUS_GELEZEN, META_CREATIE_VELDEN, isBruikbaarAccount, linkedinCatalogus, metaCatalogus, microsoftCatalogus, signaalVolgorde, type Haal } from "./catalogus";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

interface Verzoek { url: string; init?: RequestInit }

function nepApi(antwoord: (url: string, init?: RequestInit) => { status?: number; body: unknown } | null): { haal: Haal; verzoeken: Verzoek[] } {
  const verzoeken: Verzoek[] = [];
  const haal: Haal = async (url, init) => {
    verzoeken.push({ url, init });
    const a = antwoord(url, init);
    if (!a) return new Response(JSON.stringify({ error: "onbekend" }), { status: 404 });
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200 });
  };
  return { haal, verzoeken };
}

async function main() {
  // ── Meta ──────────────────────────────────────────────────────────────────
  {
    const { haal, verzoeken } = nepApi((url) => {
      if (url.includes("/me/adaccounts") && !url.includes("after=")) {
        return { body: { data: [
          { id: "act_1001", name: "Acme Shop - Ads account", currency: "eur", timezone_name: "Europe/Amsterdam", account_status: 1 },
          { id: "act_1002", name: "Oud account", currency: "EUR", account_status: 101 },
        ], paging: { next: `${META_GRAPH_BASE}/me/adaccounts?after=X` } } };
      }
      if (url.includes("/me/adaccounts") && url.includes("after=")) return { body: { data: [{ id: "1003", name: "Zenith", currency: "GBP", account_status: 1 }] } };
      if (url.includes("act_1001/adcreatives")) {
        return { body: { data: [
          { object_story_spec: { page_id: "555", link_data: { link: "https://www.acme.nl/fietsen" } } },
          { object_story_spec: { page_id: "555", video_data: { call_to_action: { value: { link: "https://acme.nl/x" } } } } },
          { link_url: "https://www.facebook.com/acme" },
        ] } };
      }
      if (url.includes("act_1003/adcreatives")) return { status: 403, body: { error: { message: "geen rechten" } } };
      if (url.includes("?ids=555")) return { body: { "555": { name: "Acme Shop", id: "555" } } };
      if (url.includes("act_1001/insights")) return { body: { data: [{ spend: "12.50" }] } };
      return null;
    });
    const uit = await metaCatalogus("TOKEN-META", { haal });
    check("M1 ok", uit.ok, JSON.stringify(uit));
    if (uit.ok) {
      check("M2 drie accounts over twee pagina's, ids als act_", uit.rijen.map((r) => r.accountId).join(",") === "act_1001,act_1002,act_1003", JSON.stringify(uit.rijen.map((r) => r.accountId)));
      const a = uit.rijen[0];
      check("M3 valuta in hoofdletters, tijdzone, status", a.valuta === "EUR" && a.tijdzone === "Europe/Amsterdam" && a.status === "ACTIVE");
      check("M4 domein uit de creaties, facebook.com telt niet", JSON.stringify(a.domeinen) === JSON.stringify(["acme.nl"]), JSON.stringify(a.domeinen));
      check("M5 paginanaam als merknaam", JSON.stringify(a.merknamen) === JSON.stringify(["Acme Shop"]));
      check("M6 kosten in 30 dagen: actief", a.actief === true && a.signalenGelezen);
      check("M7 gesloten account: geen signaalaanvragen", !verzoeken.some((v) => v.url.includes("act_1002/")) && !uit.rijen[1].signalenGelezen);
      check("M8 een account dat faalt breekt de rest niet; zijn signalen tellen als niet gelezen", uit.rijen[2].domeinen.length === 0 && !uit.rijen[2].signalenGelezen);
      check("M8b maar de poging telt (zodat het account achteraan schuift); een gesloten account kreeg geen poging",
        uit.rijen[2].signalenPoging === true && uit.rijen[0].signalenPoging === true && !uit.rijen[1].signalenPoging);
      check("M9 lijst niet afgekapt", !uit.lijstAfgekapt && !uit.signalenAfgekapt);
    }
    check("M10 het token staat nooit in de URL, wel in de kop", verzoeken.every((v) => !v.url.includes("TOKEN-META"))
      && verzoeken.every((v) => (v.init?.headers as Record<string, string>)?.Authorization === "Bearer TOKEN-META"));
    check("M11 alleen GET (alleen lezen)", verzoeken.every((v) => !v.init?.method || v.init.method === "GET"));
    check("M12 van een creatie alleen de pagina en de webadressen (veldselectie), niet de hele creatie",
      verzoeken.filter((v) => v.url.includes("/adcreatives")).every((v) => new URL(v.url).searchParams.get("fields") === META_CREATIE_VELDEN)
      && !/message|body|title|lead_gen|phone|call_to_action\{type/.test(META_CREATIE_VELDEN));
    if (uit.ok) check("M13 hoofddomein: acme.nl (alle bruikbare adressen)", uit.rijen[0].hoofddomein === "acme.nl", JSON.stringify(uit.rijen[0]));
  }

  // ── Voorrang voor de signalen (review 10 december 2026, punt 4) ─────────────
  {
    const r = (accountId: string) => ({ accountId });
    const rijen = ["a1", "a2", "a3", "a4"].map(r);
    const signalenAt = new Map<string, string | null>([["a1", "2026-12-08T00:00:00Z"], ["a2", null], ["a3", "2026-11-01T00:00:00Z"]]);
    const vastliggend = new Set(["a4"]);
    check("V1 matchen: vastliggende accounts overslaan, eerst nooit gelezen, dan de oudste",
      signaalVolgorde(rijen, { doel: "matchen", signalenAt, vastliggend }).map((x) => x.accountId).join() === "a2,a3,a1");
    check("V2 controle: eerst de vastliggende, dan de rest", signaalVolgorde(rijen, { doel: "controle", signalenAt, vastliggend }).map((x) => x.accountId).join() === "a4,a2,a3,a1");
    check("V3 zonder voorrang: de volgorde van het platform", signaalVolgorde(rijen, undefined).map((x) => x.accountId).join() === "a1,a2,a3,a4");
    // Met de echte vuller: hoogstens één account met signalen, en dat is het nooit gelezen account, niet het eerste.
    const { haal, verzoeken } = nepApi((url) => {
      if (url.includes("/me/adaccounts")) return { body: { data: [{ id: "act_2001", name: "Een", account_status: 1 }, { id: "act_2002", name: "Twee", account_status: 1 }, { id: "act_2003", name: "Drie", account_status: 1 }] } };
      if (url.includes("/adcreatives")) return { body: { data: [] } };
      if (url.includes("/insights")) return { body: { data: [] } };
      return null;
    });
    const uit = await metaCatalogus("T", { haal, maxSignaalAccounts: 1, voorrang: { doel: "matchen", vastliggend: new Set(["act_2002"]), signalenAt: new Map([["act_2001", "2026-12-01T00:00:00Z"], ["act_2003", null]]) } });
    check("V4 de signalen gaan naar het account dat ze het langst mist, niet steeds naar de eerste",
      uit.ok && uit.rijen.find((x) => x.accountId === "act_2003")!.signalenGelezen && !uit.rijen.find((x) => x.accountId === "act_2001")!.signalenGelezen
      && !verzoeken.some((v) => v.url.includes("act_2002/")) && uit.signalenAfgekapt, JSON.stringify(uit));
  }
  {
    const { haal } = nepApi(() => ({ status: 401, body: { error: { message: "Invalid OAuth access token" } } }));
    const uit = await metaCatalogus("x", { haal });
    check("M12 een fout op de lijst zelf: ok false met de reden", !uit.ok && uit.fout.includes("401"), JSON.stringify(uit));
  }
  {
    const { haal, verzoeken } = nepApi((url) => {
      if (url.includes("/me/adaccounts")) return { body: { data: Array.from({ length: 5 }, (_, i) => ({ id: `act_${2000 + i}`, name: `A${i}`, account_status: 1 })) } };
      return { body: { data: [] } };
    });
    const uit = await metaCatalogus("x", { haal, maxAccounts: 3, maxSignaalAccounts: 2 });
    check("M13 grenzen: 3 accounts, signalen voor 2, beide afgekapt", uit.ok && uit.rijen.length === 3 && uit.metSignalen === 2 && uit.lijstAfgekapt && uit.signalenAfgekapt, JSON.stringify(uit));
    check("M14 geen signaalaanvraag voor het derde account", !verzoeken.some((v) => v.url.includes("act_2002/")));
    let t = 0;
    const deadline = await metaCatalogus("x", { haal, deadlineMs: 5, nu: () => (t += 10) });
    check("M15 deadline: geen signalen, wel de lijst", deadline.ok && deadline.metSignalen === 0 && deadline.rijen.length === 5 && deadline.signalenAfgekapt);
  }

  // ── LinkedIn ──────────────────────────────────────────────────────────────
  {
    const { haal, verzoeken } = nepApi((url) => {
      if (url.includes("/adAccounts?q=search")) return { body: { elements: [
        { id: 5085, name: "Acme Shop", currency: "EUR", status: "ACTIVE", reference: "urn:li:organization:1" },
        { id: 5086, name: "Weg", currency: "EUR", status: "CANCELED" },
      ] } };
      if (url.includes("/adAccounts/5085/creatives")) return { body: { elements: [{ content: { textAd: { landingPage: "https://acme.nl/lp" } } }, { content: { reference: "urn:li:share:1" }, x: "https://lnkd.in/abc" }] } };
      return null;
    });
    const uit = await linkedinCatalogus("TOKEN-LI", { haal });
    check("L1 ok, URN-vorm", uit.ok && uit.rijen[0].accountId === "urn:li:sponsoredAccount:5085", JSON.stringify(uit));
    if (uit.ok) {
      check("L2 domein uit de creatie, lnkd.in telt niet", JSON.stringify(uit.rijen[0].domeinen) === JSON.stringify(["acme.nl"]), JSON.stringify(uit.rijen[0].domeinen));
      check("L3 opgezegd account: niet bruikbaar, geen signalen", !isBruikbaarAccount(uit.rijen[1]) && !uit.rijen[1].signalenGelezen);
    }
    check("L4 versiekop en Rest.li-kop", verzoeken.every((v) => {
      const h = v.init?.headers as Record<string, string>;
      return h["LinkedIn-Version"] && h["X-Restli-Protocol-Version"] === "2.0.0" && h.Authorization === "Bearer TOKEN-LI";
    }));
  }

  // ── Microsoft ─────────────────────────────────────────────────────────────
  {
    const { haal, verzoeken } = nepApi((url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      if (url.endsWith("/AccountsInfo/Query")) return { body: { AccountsInfo: [{ Id: 9001, Name: "Acme Shop", AccountLifeCycleStatus: "Active" }, { Id: 9002, Name: "Dicht", AccountLifeCycleStatus: "Inactive" }] } };
      if (url.endsWith("/Account/Query") && body.AccountId === 9001) return { body: { Account: { CurrencyCode: "EUR", TimeZone: "AmsterdamBerlinBernRomeStockholmVienna" } } };
      if (url.endsWith("/Campaigns/QueryByAccountId")) return { body: { Campaigns: [{ Id: 1, Status: "Active" }, { Id: 2 }, { Id: 3 }, { Id: 4 }] } };
      if (url.endsWith("/AdGroups/QueryByCampaignId")) return { body: { AdGroups: [{ Id: Number(body.CampaignId) * 10 }] } };
      if (url.endsWith("/Ads/QueryByAdGroupId")) return { body: { Ads: [{ FinalUrls: ["https://www.acme.nl/a"] }] } };
      return null;
    });
    const uit = await microsoftCatalogus({ accessToken: "TOKEN-MS", developerToken: "DEV", customerId: "123456" }, { haal });
    check("MS1 ok, twee accounts, customer-id mee", uit.ok && uit.rijen.length === 2 && uit.rijen[0].customerId === "123456", JSON.stringify(uit));
    if (uit.ok) {
      const a = uit.rijen[0];
      check("MS2 valuta, tijdzone, domein, actief", a.valuta === "EUR" && !!a.tijdzone && JSON.stringify(a.domeinen) === JSON.stringify(["acme.nl"]) && a.actief === true, JSON.stringify(a));
      check("MS3 inactief account: geen signalen", !uit.rijen[1].signalenGelezen);
    }
    check("MS4 hoogstens drie campagnes per account", verzoeken.filter((v) => v.url.endsWith("/AdGroups/QueryByCampaignId")).length === 3);
    check("MS5 alleen Query-aanroepen (alleen lezen)", verzoeken.every((v) => /\/(Query|QueryByAccountId|QueryByCampaignId|QueryByAdGroupId)$/.test(v.url)), verzoeken.map((v) => v.url).join(" "));
  }

  check("P1 de lijst van wat gelezen wordt staat per platform vast (privacytekst, juridisch G14)",
    JSON.stringify(CATALOGUS_GELEZEN) === JSON.stringify({
      meta: ["adaccounts", "adcreatives", "pagina-naam", "insights-30d-kosten"], linkedin: ["adAccounts", "creatives"],
      microsoft: ["AccountsInfo", "Account", "Campaigns", "AdGroups", "Ads"],
    }));

  console.log(`\ncatalogus: ${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
}

void main();
