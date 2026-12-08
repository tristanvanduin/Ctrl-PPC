// De developer-token-header van de Google Ads API: alleen meegestuurd als er een token is.
//
// Sinds 9 september 2026 negeert Google de developer token: het toegangsniveau hoort bij het
// Cloud-project van de OAuth-client (docs/platformtoegang.md, "Gevolg voor de code"). Ctrl PPC draait
// op een eigen Cloud-project met alleen client id en secret. Deze test bewaakt:
//   - zonder token GEEN developer-token-header, ook geen lege en niet de tekst "undefined" (dat is een
//     ongeldige waarde, geen afwezige, en Google kondigt aan de header later te weigeren);
//   - met token gaat hij mee, getrimd, op beide plekken die hem zetten (searchStream en
//     customers:listAccessibleCustomers), en de andere headers blijven zoals ze waren.
//
// Geen netwerk: de nep-API van de kettingtests vangt elke fetch. Die legt headers vast met
// String(waarde), dus een implementatie die `"developer-token": undefined` zet, verschijnt hier als
// AANWEZIGE sleutel met de tekst "undefined" en faalt de afwezigheidstoets. Elk scenario heeft een
// eigen refresh token: de accesstoken-cache in google-oauth.ts is per client id + refresh token.

import { installeerNepFetch, maakCheck, type NepRegel } from "../sync/__nep_api";
import { listAccessibleCustomers, developerTokenHeader, type GoogleAdsCredentials } from "./google-ads";

const { check, uitslag } = maakCheck();

const regels: NepRegel[] = [
  { naam: "token", past: (v) => v.url === "https://oauth2.googleapis.com/token", antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } },
  { naam: "lijst", past: (v) => v.url.endsWith("customers:listAccessibleCustomers"), antwoord: { json: { resourceNames: ["customers/111"] } } },
  { naam: "stroom", past: (v) => v.url.includes("googleAds:searchStream"), antwoord: { json: [] } },
];

const nep = installeerNepFetch(regels);
const googleVerzoeken = () => nep.verzoeken.filter((v) => v.url.includes("googleads.googleapis.com"));
const basis = { clientId: "c", clientSecret: "s" };

async function scenario(naam: string, credentials: GoogleAdsCredentials, toets: (uitkomst: unknown) => void): Promise<void> {
  await nep.wachtTotStil();
  nep.zet(regels);
  let uitkomst: unknown;
  try {
    uitkomst = await listAccessibleCustomers(credentials);
  } catch (e) {
    check(`${naam}: geen fout`, false, String(e));
    return;
  }
  toets(uitkomst);
  await nep.wachtTotStil();
  check(`${naam}: geen verzoek zonder regel (T5)`, nep.onbekend.length === 0, JSON.stringify(nep.onbekend.map((v) => v.url)));
}

async function main(): Promise<void> {
  console.log("\nT0: developerTokenHeader zelf");
  check("T0a: zonder sleutel: {}", JSON.stringify(developerTokenHeader({})) === "{}");
  check("T0b: lege string: {}", JSON.stringify(developerTokenHeader({ developerToken: "" })) === "{}");
  check("T0b: alleen witruimte: {}", JSON.stringify(developerTokenHeader({ developerToken: "   " })) === "{}");
  check("T0c: getrimd meegestuurd", JSON.stringify(developerTokenHeader({ developerToken: " dev " })) === JSON.stringify({ "developer-token": "dev" }));

  console.log("\nMet MCC (alleen searchStream)");
  await scenario("T1 met token", { ...basis, refreshToken: "rt-1", managerCustomerId: "123-456-7890", developerToken: "dev" }, (uit) => {
    const g = googleVerzoeken();
    check("T1: precies één googleads-verzoek, searchStream op de MCC", g.length === 1 && g[0].url.includes("customers/1234567890/googleAds:searchStream"), JSON.stringify(g.map((v) => v.url)));
    const h = g[0]?.headers ?? {};
    check("T1: developer-token dev", h["developer-token"] === "dev", JSON.stringify(h));
    check("T1: authorization ongewijzigd", h["authorization"] === "Bearer at", JSON.stringify(h));
    check("T1: login-customer-id ongewijzigd", h["login-customer-id"] === "1234567890", JSON.stringify(h));
    check("T1: content-type ongewijzigd", h["content-type"] === "application/json", JSON.stringify(h));
    check("T1: uitkomst leeg", Array.isArray(uit) && uit.length === 0, JSON.stringify(uit));
  });
  await scenario("T2 zonder token", { ...basis, refreshToken: "rt-2", managerCustomerId: "123-456-7890" }, () => {
    const g = googleVerzoeken();
    check("T2: één googleads-verzoek", g.length === 1, JSON.stringify(g.map((v) => v.url)));
    const h = g[0]?.headers ?? {};
    check("T2: geen developer-token-sleutel", !("developer-token" in h), JSON.stringify(h));
    check("T2: authorization en login-customer-id zoals T1", h["authorization"] === "Bearer at" && h["login-customer-id"] === "1234567890", JSON.stringify(h));
  });
  await scenario("T2b lege token", { ...basis, refreshToken: "rt-2b", managerCustomerId: "123-456-7890", developerToken: "" }, () => {
    const g = googleVerzoeken();
    check("T2b: één googleads-verzoek zonder developer-token-sleutel", g.length === 1 && !("developer-token" in (g[0]?.headers ?? {})), JSON.stringify(g.map((v) => v.headers)));
  });

  console.log("\nZonder MCC (listAccessibleCustomers, dan searchStream per klant)");
  await scenario("T3 met token", { ...basis, refreshToken: "rt-3", developerToken: "dev" }, () => {
    const g = googleVerzoeken();
    check("T3: twee googleads-verzoeken: lijst (GET) en searchStream op 111",
      g.length === 2 && g[0].url.endsWith("customers:listAccessibleCustomers") && g[0].methode === "GET" && g[1].url.includes("customers/111/googleAds:searchStream"),
      JSON.stringify(g.map((v) => `${v.methode} ${v.url}`)));
    check("T3: beide met developer-token dev", g.length === 2 && g.every((v) => v.headers["developer-token"] === "dev"), JSON.stringify(g.map((v) => v.headers)));
  });
  await scenario("T4 zonder token", { ...basis, refreshToken: "rt-4" }, () => {
    const g = googleVerzoeken();
    check("T4: twee googleads-verzoeken", g.length === 2, JSON.stringify(g.map((v) => v.url)));
    check("T4: geen van beide heeft een developer-token-sleutel", g.every((v) => !("developer-token" in v.headers)), JSON.stringify(g.map((v) => v.headers)));
  });

  const { passed, failed } = uitslag();
  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
