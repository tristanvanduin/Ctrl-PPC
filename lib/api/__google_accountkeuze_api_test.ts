// De twee Google-lijsten van de MCC- en accountkeuze (lib/api/google-ads.ts: toegankelijkeKlanten en
// accountsOnderManager), op fetch-niveau met de nep-API van de kettingtests. De regels eromheen staan
// in lib/tenancy/google-accountkeuze.ts en zijn getoetst in lib/tenancy/__google_accountkeuze_test.ts.
//
//   T-G1 toegankelijkeKlanten stuurt NOOIT een login-customer-id, ook niet als de credentials een MCC dragen
//        (de vraag is juist welke MCC's er zijn);
//   T-G2 een klant waarvan de query faalt, wordt overgeslagen en geteld; de rest komt terug; een GESLOTEN
//        klant (CUSTOMER_NOT_ENABLED) telt apart in `gesloten`, niet in `overgeslagen` (die maakt de lijst
//        onvolledig en blokkeert de automatische MCC-keuze);
//   T-G3 hoogstens 100 klanten bekeken (afgekapt), nooit meer dan 5 searchStream-verzoeken tegelijk open;
//   T-G4 accountsOnderManager stuurt login-customer-id = het MCC, leest camelCase en snake_case, zonder
//        statusfilter, ontdubbeld, zonder managers;
//   T-G5 geen verzoek zonder regel;
//   T-G6 alleIds is de VOLLEDIGE lijst (ook buiten de 100); klantGegevens vraagt één klant zonder
//        login-customer-id.
// Elk scenario een eigen refresh token: de accesstoken-cache is per client id + refresh token.
// Draaien: tsx --tsconfig ./tsconfig.json lib/api/__google_accountkeuze_api_test.ts

import { installeerNepFetch, maakCheck, type NepRegel } from "../sync/__nep_api";
import { accountsOnderManager, klantGegevens, toegankelijkeKlanten } from "./google-ads";

const { check, uitslag } = maakCheck();
const basis = { clientId: "c", clientSecret: "s" };
const token: NepRegel = { naam: "token", past: (v) => v.url === "https://oauth2.googleapis.com/token", antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } };
const nep = installeerNepFetch([token]);

const idVan = (url: string) => url.match(/customers\/(\d+)\/googleAds:searchStream/)?.[1] ?? "";
const lijstRegel = (ids: string[]): NepRegel => ({
  naam: "lijst", past: (v) => v.url.endsWith("customers:listAccessibleCustomers"),
  antwoord: { json: { resourceNames: ids.map((id) => `customers/${id}`) } },
});

async function main(): Promise<void> {
  console.log("T-G1 geen login-customer-id op de rechtstreekse lijst");
  {
    nep.zet([token, lijstRegel(["1111111111", "2222222222"]), {
      naam: "klant", past: (v) => v.url.includes("googleAds:searchStream"),
      antwoord: (v) => ({ json: [{ results: [{ customer: { id: idVan(v.url), descriptiveName: `K${idVan(v.url)}`, manager: idVan(v.url) === "2222222222", status: "ENABLED", currencyCode: "EUR" } }] }] }),
    }]);
    const uit = await toegankelijkeKlanten({ ...basis, refreshToken: "rt-g1", managerCustomerId: "9999999999", developerToken: "dev" });
    await nep.wachtTotStil();
    const google = nep.verzoeken.filter((v) => v.url.includes("googleads.googleapis.com"));
    check("T-G1 drie googleads-verzoeken (lijst + 2 klanten)", google.length === 3, JSON.stringify(google.map((v) => v.url)));
    check("T-G1 geen enkel verzoek met login-customer-id", google.every((v) => !("login-customer-id" in v.headers)), JSON.stringify(google.map((v) => v.headers)));
    check("T-G1 manager-vlag en naam gelezen", uit.klanten.length === 2 && uit.klanten.find((k) => k.customerId === "2222222222")?.isManager === true
      && uit.klanten.find((k) => k.customerId === "1111111111")?.naam === "K1111111111", JSON.stringify(uit));
    check("T-G1 niet afgekapt, niets overgeslagen", !uit.afgekapt && uit.overgeslagen === 0);
    check("T-G1 de query vraagt manager, status en test_account", google.filter((v) => v.url.includes("searchStream")).every((v) => /customer\.manager/.test(v.body) && /customer\.status/.test(v.body) && /customer\.test_account/.test(v.body)));
    check("T-G5 geen onbekende verzoeken", nep.onbekend.length === 0, JSON.stringify(nep.onbekend.map((v) => v.url)));
  }

  console.log("\nT-G2 een klant met een queryfout wordt overgeslagen");
  {
    await nep.wachtTotStil();
    nep.zet([token, lijstRegel(["1111111111", "2222222222", "3333333333", "4444444444"]), {
      naam: "klant", past: (v) => v.url.includes("googleAds:searchStream"),
      antwoord: (v) => idVan(v.url) === "2222222222"
        ? { status: 400, tekst: '{"error":{"status":"PERMISSION_DENIED","message":"CUSTOMER_NOT_ENABLED"}}' }
        : idVan(v.url) === "4444444444"
          ? { status: 403, tekst: '{"error":{"status":"PERMISSION_DENIED","message":"USER_PERMISSION_DENIED"}}' }
          : { json: [{ results: [{ customer: { id: idVan(v.url), descriptive_name: "snake", manager: false, status: "CLOSED" } }] }] },
    }]);
    const uit = await toegankelijkeKlanten({ ...basis, refreshToken: "rt-g2" });
    await nep.wachtTotStil();
    check("T-G2 de gesloten klant (CUSTOMER_NOT_ENABLED) telt in gesloten, niet in overgeslagen", uit.gesloten === 1, JSON.stringify(uit));
    check("T-G2 een andere queryfout telt in overgeslagen", uit.overgeslagen === 1, JSON.stringify(uit));
    check("T-G2 de andere twee komen terug", uit.klanten.map((k) => k.customerId).sort().join(",") === "1111111111,3333333333");
    check("T-G2 snake_case en status CLOSED gelezen", uit.klanten.every((k) => k.naam === "snake" && k.status === "CLOSED"));
    check("T-G5 geen onbekende verzoeken", nep.onbekend.length === 0);
  }

  console.log("\nT-G3 afkappen op 100 en hoogstens 5 tegelijk");
  {
    await nep.wachtTotStil();
    const ids = Array.from({ length: 120 }, (_, i) => String(1000000000 + i));
    let open = 0, piek = 0;
    nep.zet([token, lijstRegel(ids), {
      naam: "klant", past: (v) => v.url.includes("googleAds:searchStream"),
      antwoord: (v) => ({ json: [{ results: [{ customer: { id: idVan(v.url), manager: false, status: "ENABLED" } }] }] }),
    }]);
    // Gelijktijdigheid tellen om de nep heen: een verzoek is open van de aanroep tot het antwoord er is.
    const nepFetch = globalThis.fetch;
    globalThis.fetch = (async (invoer: RequestInfo | URL, init?: RequestInit) => {
      const stroom = String(invoer).includes("searchStream");
      if (stroom) { open++; piek = Math.max(piek, open); }
      try {
        await new Promise<void>((r) => setImmediate(r));
        return await nepFetch(invoer, init);
      } finally {
        if (stroom) open--;
      }
    }) as typeof fetch;
    const uit = await toegankelijkeKlanten({ ...basis, refreshToken: "rt-g3" });
    await nep.wachtTotStil();
    globalThis.fetch = nepFetch;
    check("T-G3 precies 100 searchStream-verzoeken", nep.aantal("searchStream") === 100, String(nep.aantal("searchStream")));
    check("T-G3 afgekapt true, 100 klanten", uit.afgekapt && uit.klanten.length === 100);
    check("T-G6 alleIds is de volledige lijst van 120, in de volgorde van Google", uit.alleIds.length === 120 && uit.alleIds[119] === ids[119]);
    check("T-G6 onbekeken zijn precies de 20 ids na de eerste 100", uit.onbekeken.length === 20 && uit.onbekeken[0] === ids[100] && uit.onbekeken[19] === ids[119]);
    check("T-G3 nooit meer dan 5 tegelijk open", piek <= 5 && piek > 1, `piek ${piek}`);
    check("T-G5 geen onbekende verzoeken", nep.onbekend.length === 0);
  }

  console.log("\nT-G4 accountsOnderManager");
  {
    await nep.wachtTotStil();
    nep.zet([token, {
      naam: "cc", past: (v) => v.url.includes("customers/9876543210/googleAds:searchStream"),
      antwoord: { json: [{ results: [
        { customerClient: { id: "1111111111", descriptiveName: "Camel", currencyCode: "EUR", timeZone: "Europe/Amsterdam", status: "ENABLED", manager: false, testAccount: true } },
        { customer_client: { id: "2222222222", descriptive_name: "Snake", currency_code: "USD", time_zone: "America/New_York", status: "SUSPENDED", manager: false, test_account: false } },
        { customerClient: { id: "1111111111", descriptiveName: "Camel dubbel", status: "ENABLED", manager: false } },
        { customerClient: { id: "3333333333", descriptiveName: "Sub-MCC", status: "ENABLED", manager: true } },
      ] }] },
    }]);
    const uit = await accountsOnderManager({ ...basis, refreshToken: "rt-g4", developerToken: "dev" }, "987-654-3210");
    await nep.wachtTotStil();
    const stroom = nep.verzoeken.filter((v) => v.url.includes("searchStream"));
    check("T-G4 één verzoek, login-customer-id = het MCC", stroom.length === 1 && stroom[0].headers["login-customer-id"] === "9876543210", JSON.stringify(stroom.map((v) => v.headers)));
    check("T-G4 query zonder statusfilter, met manager = false", /customer_client\.manager = false/.test(stroom[0]?.body ?? "") && !/ENABLED/.test(stroom[0]?.body ?? ""));
    check("T-G4 ontdubbeld en zonder manager: 2 accounts", uit.length === 2, JSON.stringify(uit));
    const camel = uit.find((k) => k.customerId === "1111111111");
    const snake = uit.find((k) => k.customerId === "2222222222");
    check("T-G4 camelCase omgezet", camel?.naam === "Camel" && camel.valuta === "EUR" && camel.tijdzone === "Europe/Amsterdam" && camel.isTestaccount === true, JSON.stringify(camel));
    check("T-G4 snake_case omgezet", snake?.naam === "Snake" && snake.valuta === "USD" && snake.tijdzone === "America/New_York" && snake.status === "SUSPENDED" && !snake.isTestaccount, JSON.stringify(snake));
    check("T-G5 geen onbekende verzoeken", nep.onbekend.length === 0);
  }

  console.log("\nT-G6 klantGegevens");
  {
    await nep.wachtTotStil();
    nep.zet([token, {
      naam: "een", past: (v) => v.url.includes("customers/7777777777/googleAds:searchStream"),
      antwoord: { json: [{ results: [{ customer: { id: "7777777777", descriptiveName: "Ver MCC", manager: true, status: "ENABLED" } }] }] },
    }]);
    const k = await klantGegevens({ ...basis, refreshToken: "rt-g6", managerCustomerId: "9999999999" }, "777-777-7777");
    await nep.wachtTotStil();
    const stroom = nep.verzoeken.filter((v) => v.url.includes("searchStream"));
    check("T-G6 één verzoek zonder login-customer-id", stroom.length === 1 && !("login-customer-id" in stroom[0].headers), JSON.stringify(stroom.map((v) => v.headers)));
    check("T-G6 manager-vlag en naam", k?.isManager === true && k.naam === "Ver MCC" && k.customerId === "7777777777", JSON.stringify(k));
    check("T-G5 geen onbekende verzoeken", nep.onbekend.length === 0);
  }

  const { passed, failed } = uitslag();
  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
