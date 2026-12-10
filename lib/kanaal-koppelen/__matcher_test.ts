// De koppelmatcher: domeinen, namen, de kans per paar en de één-op-één toewijzing (besluit eigenaar 10 december 2026).
// Draaien: tsx --tsconfig ./tsconfig.json lib/kanaal-koppelen/__matcher_test.ts
//
// De tegenvoorbeelden uit de opdracht staan er elk als eigen geval: twee landen op één domein, naam gelijk maar
// domein anders, valuta tegen, één account bij twee klanten, geen signalen. Vindt iemand een nieuw geval waarin de
// matcher iets automatisch koppelt dat niet mag: hier toevoegen, dan pas de regels wijzigen.

import { domeinenUitUrls, domeinLabel, geregistreerdDomein, telefoonSleutel, urlsUitJson } from "./domein";
import { merkPast, naamGelijkenis, naamWoorden } from "./naam";
import {
  AUTO_MARGE, AUTO_MIN_KANS, GEWICHTEN, VOORSTEL_DREMPEL, accountSleutel, klantSleutel, paarSleutel, scoorPaar, toewijzen,
  type AccountSignalen, type KlantSignalen, type ToewijzingInvoer,
} from "./matcher";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

// ── Domeinen ────────────────────────────────────────────────────────────────

check("D1 subdomein en pad vallen weg", geregistreerdDomein("https://www.shop.acme.nl/fietsen?x=1") === "acme.nl");
check("D2 tweedelige suffix", geregistreerdDomein("https://m.acme.co.uk/p") === "acme.co.uk");
check("D3 zonder schema", geregistreerdDomein("acme.de") === "acme.de");
check("D4 hoofdletters", geregistreerdDomein("HTTPS://WWW.ACME.NL") === "acme.nl");
check("D5 platformdomein telt niet", geregistreerdDomein("https://www.facebook.com/acme") === null && geregistreerdDomein("https://lnkd.in/x") === null);
check("D6 IP-adres telt niet", geregistreerdDomein("http://10.0.0.1/x") === null);
check("D7 ValueTrack-sjabloon telt niet", geregistreerdDomein("{lpurl}") === null);
check("D8 rommel telt niet", geregistreerdDomein("geen url") === null && geregistreerdDomein("") === null && geregistreerdDomein(null) === null);
check("D9 kale suffix geeft geen domein", geregistreerdDomein("co.uk") === null);
check("D9b Shopify-winkels zijn verschillende domeinen", geregistreerdDomein("https://acme.myshopify.com/p") === "acme.myshopify.com"
  && geregistreerdDomein("https://zenith.myshopify.com") === "zenith.myshopify.com" && geregistreerdDomein("myshopify.com") === null);
check("D9c marktplaats en CDN tellen niet", geregistreerdDomein("https://www.bol.com/nl/p/acme") === null
  && geregistreerdDomein("https://scontent.cdninstagram.com/x.jpg") === null && geregistreerdDomein("https://lookaside.fbsbx.com/x") === null
  && geregistreerdDomein("https://www.amazon.co.uk/dp/1") === null);
check("D10 label zonder suffix", domeinLabel("acme-shop.co.uk") === "acme-shop" && domeinLabel("acme.nl") === "acme");
{
  const t = domeinenUitUrls([
    ...Array(10).fill("https://acme.nl/a"), "https://partner.de/x", "https://www.facebook.com/acme", "{lpurl}",
  ]);
  check("D11 meest gebruikt eerst, partner onder 10% valt weg, platform telt niet", JSON.stringify(t) === JSON.stringify([{ domein: "acme.nl", aantal: 10 }]), JSON.stringify(t));
  const twee = domeinenUitUrls(["https://a.nl", "https://b.nl", "https://b.nl"]);
  check("D12 twee echte domeinen blijven allebei", twee.map((d) => d.domein).join(",") === "b.nl,a.nl", JSON.stringify(twee));
}
{
  const urls = urlsUitJson({ object_story_spec: { link_data: { link: "https://acme.nl/x", call_to_action: { value: { link: "https://acme.nl/y" } } } }, x: "geen", n: 3 });
  check("D13 adressen diep uit JSON", urls.length === 2 && urls.every((u) => u.startsWith("https://acme.nl")), JSON.stringify(urls));
}
check("D14 telefoon: landcode en voorloopnul gelijk", telefoonSleutel("+31 20 123 4567") === telefoonSleutel("020-1234567"));
check("D15 te kort is geen nummer", telefoonSleutel("112") === null);

// ── Namen ───────────────────────────────────────────────────────────────────

check("N1 opschoning: {active}, Ads account, B.V., landcode", JSON.stringify(naamWoorden("{active} - Acme Shop B.V. NL - Ads account")) === JSON.stringify(["acme", "shop"]),
  JSON.stringify(naamWoorden("{active} - Acme Shop B.V. NL - Ads account")));
check("N2 Ltd en GmbH", naamWoorden("Acme Ltd").join(" ") === "acme" && naamWoorden("Acme GmbH").join(" ") === "acme");
check("N3 domein in de naam wordt het label", naamWoorden("acmeshop.nl").join(" ") === "acmeshop");
check("N4 gelijke sleutel is 1", naamGelijkenis("Acme Shop B.V.", "acme-shop - Ads account") === 1);
check("N5 aaneengeschreven tegen los is 1", naamGelijkenis("Acme Shop", "acmeshop.nl") === 1);
check("N6 een woord erbij is sterk (>= 0,8)", naamGelijkenis("Acme Shop", "Acme Shop Outlet") >= 0.8);
check("N7 een gedeeld woord van twee is half", naamGelijkenis("Acme Fietsen", "Acme Tuin") === 0.5);
check("N8 geen gedeelde woorden is 0", naamGelijkenis("Bakker", "Backer") === 0);
check("N9 alleen ruis is geen signaal (0)", naamGelijkenis("Ads account NL", "Acme") === 0);
check("N10 een korte naam in een lange is niet sterk", naamGelijkenis("Abc", "Abc Holding Groep Noord") < 0.8);
check("N11 merk past op domeinlabel", merkPast("Acme Shop", "acmeshop"));
check("N12 merk past niet op een ander merk", !merkPast("Acme", "Zenith"));
check("N13 een kort voorvoegsel is geen merk", !merkPast("Ac", "acmeshop"));

// ── Scores ──────────────────────────────────────────────────────────────────

const klant = (clientId: string, naam: string, domeinen: string[], extra: Partial<KlantSignalen> = {}): KlantSignalen => ({
  clientId, naam, domeinen, merknamen: [], valuta: "EUR", tijdzone: null, telefoons: [], actief: null, ...extra,
});
const acc = (accountId: string, naam: string | null, domeinen: string[], extra: Partial<AccountSignalen> = {}): AccountSignalen => ({
  platform: "meta", accountId, naam, valuta: "EUR", tijdzone: null, domeinen, merknamen: [], tagdomeinen: [], telefoons: [], actief: null, ...extra,
});

{
  const p = scoorPaar(klant("k1", "Acme Shop", ["acme.nl"]), acc("act_1001", "Acme Shop - Ads account", ["acme.nl"]));
  check("S1 domein + naam: boven de autogrens", p.kans >= AUTO_MIN_KANS && p.domein === "acme.nl" && p.tweedeSignaal && !p.hardTegen, JSON.stringify(p));
  check("S1 het bewijs noemt domein en naam", p.bewijs.some((b) => b.signaal === "domein") && p.bewijs.some((b) => b.signaal === "naam"));
}
{
  const p = scoorPaar(klant("k1", "Acme Shop", ["acme.nl"]), acc("act_1001", "Account 1", ["acme.nl"]));
  check("S2 domein alleen: voorstel, geen tweede signaal", p.kans >= VOORSTEL_DREMPEL && p.kans < AUTO_MIN_KANS && !p.tweedeSignaal, String(p.kans));
}
{
  const p = scoorPaar(klant("k1", "Acme Shop", []), acc("act_1001", "Acme Shop", []));
  check("S3 naam alleen (geen domeinen bekend): voorstel", p.kans >= VOORSTEL_DREMPEL && p.domein === null, String(p.kans));
}
{
  const p = scoorPaar(klant("k1", "Acme Shop", ["acme.nl"]), acc("act_1001", "Acme Shop", ["acme-reizen.nl"]));
  check("S4 naam gelijk maar domein anders: open", p.kans < VOORSTEL_DREMPEL && p.bewijs.some((b) => b.signaal === "domein" && b.richting === "tegen"), String(p.kans));
}
{
  const p = scoorPaar(klant("k1", "Acme Shop", ["acme.nl"], { valuta: "EUR" }), acc("act_1001", "Acme Shop", ["acme.nl"], { valuta: "GBP" }));
  check("S5 valuta tegen: hard tegen, niet boven de autogrens", p.hardTegen && p.kans < AUTO_MIN_KANS, String(p.kans));
  const q = scoorPaar(klant("k1", "Acme", ["acme.nl"]), acc("act_1001", "Account", ["acme.nl"], { valuta: "USD" }));
  check("S5b domein alleen met andere valuta: open", q.kans < VOORSTEL_DREMPEL, String(q.kans));
}
{
  const p = scoorPaar(klant("k1", "Acme Shop", ["acme.nl"], { tijdzone: "Europe/Amsterdam" }), acc("act_1001", "Acme Shop", ["acme.nl"], { tijdzone: "America/New_York" }));
  check("S6 tijdzone tegen: hard tegen", p.hardTegen);
}
{
  const p = scoorPaar(klant("k1", "Acme Shop", [], { valuta: null }), acc("act_1001", null, [], { valuta: null }));
  check("S7 geen signalen: open, geen bewijs", p.kans < VOORSTEL_DREMPEL && p.bewijs.length === 0, JSON.stringify(p));
}
{
  const p = scoorPaar(klant("k1", "Acme Shop", ["acmeshop.nl"]), acc("act_1001", "Account 7", ["acmeshop.nl"], { merknamen: ["Acme Shop"] }));
  check("S8 domein + merknaam (pagina): tweede signaal", p.tweedeSignaal && p.kans >= AUTO_MIN_KANS, JSON.stringify(p.bewijs));
}
{
  const p = scoorPaar(klant("k1", "Acme", ["acme.nl"], { telefoons: ["020 1234567"] }), acc("act_1001", "X", [], { telefoons: ["+31201234567"] }));
  check("S9 telefoon alleen: open (middel)", p.bewijs.some((b) => b.signaal === "telefoon") && p.kans < VOORSTEL_DREMPEL, String(p.kans));
}
{
  const p = scoorPaar(klant("k1", "Acme", ["acme.nl"]), acc("act_1001", "X", [], { tagdomeinen: ["acme.nl"] }));
  check("S10 pixel op het domein van de klant: voorstel", p.bewijs.some((b) => b.signaal === "tagdomein") && p.kans >= VOORSTEL_DREMPEL, String(p.kans));
}
check("S11 de gewichten houden de rangorde van de eigenaar aan",
  GEWICHTEN.domeinGelijk > GEWICHTEN.naamSterk && GEWICHTEN.naamSterk >= GEWICHTEN.merk && GEWICHTEN.merk > GEWICHTEN.telefoon
  && GEWICHTEN.telefoon > GEWICHTEN.valutaGelijk && GEWICHTEN.valutaAnders < -GEWICHTEN.telefoon && GEWICHTEN.activiteit < GEWICHTEN.telefoon);

// ── Toewijzen ───────────────────────────────────────────────────────────────

const leeg = (): Pick<ToewijzingInvoer, "klantBezet" | "accountBezet" | "afgewezen"> => ({ klantBezet: new Set(), accountBezet: new Set(), afgewezen: new Set() });

{
  const uit = toewijzen({ ...leeg(),
    klanten: [klant("k1", "Acme Shop", ["acme.nl"]), klant("k2", "Zenith Tuin", ["zenith.nl"])],
    accounts: [acc("act_1", "Acme Shop", ["acme.nl"]), acc("act_2", "Zenith Tuin NL", ["zenith.nl"])],
  });
  check("T1 twee duidelijke paren: allebei automatisch", uit.length === 2 && uit.every((t) => t.besluit === "automatisch"), JSON.stringify(uit.map((t) => [t.clientId, t.accountId, t.besluit, t.nietAutomatisch])));
  check("T1 en het juiste paar", uit.find((t) => t.clientId === "k1")?.accountId === "act_1" && uit.find((t) => t.clientId === "k2")?.accountId === "act_2");
}
{
  // Twee landen op één domein: nooit automatisch.
  const uit = toewijzen({ ...leeg(),
    klanten: [klant("k1", "Acme", ["acme.com"])],
    accounts: [acc("act_1", "Acme NL", ["acme.com"]), acc("act_2", "Acme BE", ["acme.com"])],
  });
  check("T2 twee landen op één domein: hooguit een voorstel", uit.length === 1 && uit[0].besluit === "voorstel", JSON.stringify(uit));
  check("T2 met de reden en het alternatief", uit[0].nietAutomatisch.some((n) => n.includes("Meer accounts op acme.com")) && uit[0].alternatieven.length === 1, JSON.stringify(uit[0]));
}
{
  // Twee klanten op één domein (bijvoorbeeld twee Google-accounts van hetzelfde merk): ook nooit automatisch.
  const uit = toewijzen({ ...leeg(),
    klanten: [klant("k1", "Acme NL", ["acme.com"]), klant("k2", "Acme BE", ["acme.com"])],
    accounts: [acc("act_1", "Acme NL", ["acme.com"])],
  });
  check("T3 één account, twee klanten op hetzelfde domein: één voorstel, niet automatisch", uit.length === 1 && uit[0].besluit === "voorstel"
    && uit[0].nietAutomatisch.some((n) => n.includes("Meer klanten op acme.com")), JSON.stringify(uit));
}
{
  // Eén account bij twee klanten: de toewijzing geeft het account aan hoogstens één klant.
  const uit = toewijzen({ ...leeg(),
    klanten: [klant("k1", "Acme Shop", ["acme.nl"]), klant("k2", "Acme Shop Outlet", [])],
    accounts: [acc("act_1", "Acme Shop", ["acme.nl"])],
  });
  const opAccount = uit.filter((t) => t.accountId === "act_1");
  check("T4 één account bij twee klanten: maar één toewijzing", opAccount.length === 1 && opAccount[0].clientId === "k1", JSON.stringify(uit));
}
{
  // Een account dat al bij een klant hoort (ook bij een ander bureau) wordt niet nog eens toegewezen.
  const uit = toewijzen({ ...leeg(), accountBezet: new Set([accountSleutel("meta", "act_1")]),
    klanten: [klant("k1", "Acme Shop", ["acme.nl"])], accounts: [acc("act_1", "Acme Shop", ["acme.nl"])],
  });
  check("T5 bezet account: niets", uit.length === 0, JSON.stringify(uit));
  const uit2 = toewijzen({ ...leeg(), klantBezet: new Set([klantSleutel("meta", "k1")]),
    klanten: [klant("k1", "Acme Shop", ["acme.nl"])], accounts: [acc("act_1", "Acme Shop", ["acme.nl"])],
  });
  check("T6 klant al gekoppeld op dit platform: niets", uit2.length === 0);
  const uit3 = toewijzen({ ...leeg(), afgewezen: new Set([paarSleutel("meta", "k1", "act_1")]),
    klanten: [klant("k1", "Acme Shop", ["acme.nl"])], accounts: [acc("act_1", "Acme Shop", ["acme.nl"])],
  });
  check("T7 afgewezen paar komt niet terug", uit3.length === 0);
}
{
  // Marge: een tweede kandidaat dichtbij houdt automatisch tegen, ook als het domein klopt.
  const uit = toewijzen({ ...leeg(),
    klanten: [klant("k1", "Acme Shop", ["acme.nl"])],
    accounts: [acc("act_1", "Acme Shop", ["acme.nl"]), acc("act_2", "Acme Shop", ["acme.nl", "acme-outlet.nl"])],
  });
  check("T8 tweede kandidaat dichtbij: voorstel", uit.length === 1 && uit[0].besluit === "voorstel", JSON.stringify(uit));
  // Een zwakke tweede (alleen een half gelijke naam) mag wel.
  const uit2 = toewijzen({ ...leeg(),
    klanten: [klant("k1", "Acme Shop", ["acme.nl"])],
    accounts: [acc("act_1", "Acme Shop", ["acme.nl"]), acc("act_2", "Acme Reizen", [])],
  });
  check("T9 zwakke tweede: automatisch", uit2.length === 1 && uit2[0].besluit === "automatisch", JSON.stringify(uit2));
  check("T9 marge en minimum zijn de vastgelegde", AUTO_MARGE === 0.25 && AUTO_MIN_KANS === 0.9 && VOORSTEL_DREMPEL === 0.3);
}
{
  // Naam gelijk maar domein anders: niet automatisch, en ook geen voorstel.
  const uit = toewijzen({ ...leeg(),
    klanten: [klant("k1", "Acme", ["acme.nl"])], accounts: [acc("act_1", "Acme", ["acme-reizen.nl"])],
  });
  check("T10 naam gelijk, domein anders: open", uit.length === 0, JSON.stringify(uit));
}
{
  // Valuta tegen: domein en naam kloppen, toch geen automatisch.
  const uit = toewijzen({ ...leeg(),
    klanten: [klant("k1", "Acme Shop", ["acme.nl"])], accounts: [acc("act_1", "Acme Shop", ["acme.nl"], { valuta: "GBP" })],
  });
  check("T11 valuta tegen: voorstel met de reden", uit.length === 1 && uit[0].besluit === "voorstel" && uit[0].nietAutomatisch.some((n) => n.includes("Valuta")), JSON.stringify(uit));
}
{
  // Geen signalen: niets.
  const uit = toewijzen({ ...leeg(), klanten: [klant("k1", "Acme", [], { valuta: null })], accounts: [acc("act_1", null, [], { valuta: null })] });
  check("T12 geen signalen: open", uit.length === 0);
}
{
  // Per platform apart: een Meta-account en een LinkedIn-account kunnen bij dezelfde klant.
  const uit = toewijzen({ ...leeg(),
    klanten: [klant("k1", "Acme Shop", ["acme.nl"])],
    accounts: [acc("act_1", "Acme Shop", ["acme.nl"]), { ...acc("urn:li:sponsoredAccount:5", "Acme Shop", ["acme.nl"]), platform: "linkedin" }],
  });
  check("T13 per platform één", uit.length === 2 && new Set(uit.map((t) => t.platform)).size === 2, JSON.stringify(uit.map((t) => [t.platform, t.besluit])));
}
{
  // Gelijke kans voor twee klanten: vaste volgorde (klant-id), en dan nooit automatisch.
  const uit = toewijzen({ ...leeg(),
    klanten: [klant("k2", "Acme", ["acme.nl"]), klant("k1", "Acme", ["acme.nl"])], accounts: [acc("act_1", "Acme", ["acme.nl"])],
  });
  check("T14 gelijke kans: deterministisch en geen automatisch", uit.length === 1 && uit[0].clientId === "k1" && uit[0].besluit === "voorstel", JSON.stringify(uit));
}
{
  // Een gulzige keuze die een ander vakje open laat: k1 past bij A (0,97) en B (0,73); k2 alleen bij B. Toewijzing
  // A->k1 en B->k2, allebei gevuld.
  const uit = toewijzen({ ...leeg(),
    klanten: [klant("k1", "Acme Shop", ["acme.nl"]), klant("k2", "Zenith", ["zenith.nl", "acme.nl"])],
    accounts: [acc("act_A", "Acme Shop", ["acme.nl"]), acc("act_B", "Zenith", ["zenith.nl"])],
  });
  check("T15 beide vakjes gevuld, elk met zijn eigen account",
    uit.find((t) => t.clientId === "k1")?.accountId === "act_A" && uit.find((t) => t.clientId === "k2")?.accountId === "act_B", JSON.stringify(uit.map((t) => [t.clientId, t.accountId])));
}

console.log(`\nmatcher: ${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
