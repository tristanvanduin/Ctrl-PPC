// De koppelmatcher: domeinen, namen, de kans per paar en de één-op-één toewijzing (besluit eigenaar 10 december 2026).
// Draaien: tsx --tsconfig ./tsconfig.json lib/kanaal-koppelen/__matcher_test.ts
//
// De tegenvoorbeelden uit de opdracht staan er elk als eigen geval: twee landen op één domein, naam gelijk maar
// domein anders, valuta tegen, één account bij twee klanten, geen signalen. Vindt iemand een nieuw geval waarin de
// matcher iets automatisch koppelt dat niet mag: hier toevoegen, dan pas de regels wijzigen.

import { domeinenUitUrls, domeinLabel, domeinProfiel, geregistreerdDomein, telefoonSleutel, urlsUitJson } from "./domein";
import { domeinLand, merkPast, naamGelijkenis, naamLanden, naamWoorden } from "./naam";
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
{
  // Review 10 december 2026, punt 12: bouwers met een subdomein per klant, formulier- en chatdiensten, en de suffixen
  // co.nl en com.de.
  check("D16 subdomein per klant bij bouwers", ["jouwweb.nl", "weebly.com", "business.site", "webshopapp.com", "square.site", "unbouncepages.com",
    "godaddysites.com", "mijnwebwinkel.nl", "webnode.nl"].every((h) => geregistreerdDomein(`https://acme.${h}/x`) === `acme.${h}` && geregistreerdDomein(`https://zenith.${h}`) !== `acme.${h}`));
  check("D17 formulier- en chatdiensten tellen niet", geregistreerdDomein("https://share.hsforms.com/x") === null && geregistreerdDomein("https://wa.link/abc") === null);
  check("D18 co.nl en com.de", geregistreerdDomein("https://www.acme.co.nl") === "acme.co.nl" && geregistreerdDomein("https://acme.com.de/x") === "acme.com.de");
  const p = domeinProfiel([...Array(6).fill("https://acme.nl/a"), ...Array(4).fill("https://partner.nl/b")]);
  check("D19 hoofddomein: minstens de helft", p.hoofddomein === "acme.nl" && p.domeinen.join() === "acme.nl,partner.nl", JSON.stringify(p));
  const q = domeinProfiel(["https://a.nl", "https://b.nl", "https://c.nl"]);
  check("D20 geen domein boven de helft: geen hoofddomein", q.hoofddomein === null, JSON.stringify(q));
}

// ── Namen ───────────────────────────────────────────────────────────────────

check("N1 opschoning: {active}, Ads account, B.V., landcode", JSON.stringify(naamWoorden("{active} - Acme Shop B.V. NL - Ads account")) === JSON.stringify(["acme", "shop"]),
  JSON.stringify(naamWoorden("{active} - Acme Shop B.V. NL - Ads account")));
check("N2 Ltd en GmbH", naamWoorden("Acme Ltd").join(" ") === "acme" && naamWoorden("Acme GmbH").join(" ") === "acme");
check("N3 domein in de naam wordt het label", naamWoorden("acmeshop.nl").join(" ") === "acmeshop");
check("N4 gelijke sleutel is 1", naamGelijkenis("Acme Shop B.V.", "acme-shop - Ads account") === 1);
check("N5 aaneengeschreven tegen los is 1", naamGelijkenis("Acme Shop", "acmeshop.nl") === 1);
check("N6 een woord erbij is sterk (>= 0,8), maar niet gelijk (1)", naamGelijkenis("Acme Shop", "Acme Shop Outlet") >= 0.8 && naamGelijkenis("Acme Shop", "Acme Shop Outlet") < 1);
check("N7 een gedeeld woord van twee is half", naamGelijkenis("Acme Fietsen", "Acme Tuin") === 0.5);
check("N8 geen gedeelde woorden is 0", naamGelijkenis("Bakker", "Backer") === 0);
check("N9 alleen ruis is geen signaal (0)", naamGelijkenis("Ads account NL", "Acme") === 0);
check("N10 een korte naam in een lange is niet sterk", naamGelijkenis("Abc", "Abc Holding Groep Noord") < 0.8);
check("N11 merk past op domeinlabel", merkPast("Acme Shop", "acmeshop"));
check("N12 merk past niet op een ander merk", !merkPast("Acme", "Zenith"));
check("N13 een kort voorvoegsel is geen merk", !merkPast("Ac", "acmeshop"));
// Review 10 december 2026, punt 11: op hele woorden, niet op een voorvoegsel van letters.
check("N14 'Bakker' past niet bij 'Bakkerij De Vries'", !merkPast("Bakker", "Bakkerij De Vries") && !merkPast("Bakkerij De Vries", "Bakker"));
check("N15 hele woorden wel: 'Acme Shop' in 'Acme Shop Outlet'", merkPast("Acme Shop", "Acme Shop Outlet") && merkPast("acme shop", "Acme Shop B.V."));
check("N16 een kort woord (onder 5 letters) in een langere naam niet", !merkPast("Acme", "Acme Shop"));
check("N17 landen: code in hoofdletters, landnaam in elke vorm", [...naamLanden("{active} - Acme Shop B.V. NL")].join() === "nl"
  && [...naamLanden("Acme - Belgie")].join() === "be" && [...naamLanden("acme belgium")].join() === "be");
check("N18 'de' of 'De' is geen Duitsland, 'EU' en 'Benelux' zijn geen land", naamLanden("Bakkerij De Vries").size === 0 && naamLanden("bakkerij de vries").size === 0
  && naamLanden("Acme EU").size === 0 && naamLanden("Acme Benelux").size === 0);
// Tweede controle 10 december 2026, punt 6: in een naam helemaal in hoofdletters telt een code alleen als laatste woord.
check("N18b 'BAKKERIJ DE VRIES' is geen Duitsland; 'ACME NL' en 'ACME NL - ADS ACCOUNT' wel Nederland",
  naamLanden("BAKKERIJ DE VRIES").size === 0 && [...naamLanden("ACME NL")].join() === "nl" && [...naamLanden("{active} - ACME SHOP B.V. NL - ADS ACCOUNT")].join() === "nl"
  && [...naamLanden("ACME-BE")].join() === "be" && [...naamLanden("Bakkerij Jansen DE")].join() === "de", [...naamLanden("BAKKERIJ DE VRIES")].join());
check("N19 land van een domein: landdomein wel, .com en .eu niet", domeinLand("acme.nl") === "nl" && domeinLand("acme.co.uk") === "gb" && domeinLand("acme.com") === null && domeinLand("acme.eu") === null);

// ── Scores ──────────────────────────────────────────────────────────────────

const klant = (clientId: string, naam: string, domeinen: string[], extra: Partial<KlantSignalen> = {}): KlantSignalen => ({
  clientId, naam, domeinen, hoofddomein: domeinen[0] ?? null, merknamen: [], valuta: "EUR", tijdzone: null, telefoons: [], actief: null, ...extra,
});
const acc = (accountId: string, naam: string | null, domeinen: string[], extra: Partial<AccountSignalen> = {}): AccountSignalen => ({
  platform: "meta", accountId, naam, valuta: "EUR", tijdzone: null, domeinen, hoofddomein: domeinen[0] ?? null, merknamen: [], tagdomeinen: [], telefoons: [], actief: null, ...extra,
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

// ── De tegenvoorbeelden van de review (10 december 2026) ────────────────────
// Elk ging onder de vorige regels AUTOMATISCH via de echte toewijzen. Nu: hooguit een voorstel, met de reden.
{
  // (a) Moederbedrijf: de klant Acme Shop (acme.nl) en de klant Acme Outlet zonder Google-advertenties. Het Meta-account
  // "Acme Outlet" adverteert op acme.nl met de pagina "Acme". Vroeger: merk "Acme" tegen het domeinlabel "acme" telde
  // als tweede signaal, en Acme Outlet telde niet mee voor "meer klanten op dit domein" (geen Google-URL's).
  const uit = toewijzen({ ...leeg(),
    klanten: [klant("k1", "Acme Shop", ["acme.nl"]), klant("k2", "Acme Outlet", [])],
    accounts: [acc("act_1", "Acme Outlet", ["acme.nl"], { merknamen: ["Acme"] })],
  });
  const t = uit.find((x) => x.accountId === "act_1");
  check("TV-a moederbedrijf: niet automatisch", !!t && t.besluit === "voorstel", JSON.stringify(uit));
  check("TV-a met de redenen: geen tweede signaal (merk tegen het domeinlabel telt niet) en een andere klant met die naam",
    !!t && t.nietAutomatisch.some((n) => n.startsWith("Geen tweede signaal")) && t.nietAutomatisch.some((n) => n.includes("andere klant")), JSON.stringify(t?.nietAutomatisch));
  check("TV-a het merk tegen het domeinlabel weegt niet mee als er al een gedeeld domein is",
    !scoorPaar(klant("k1", "Acme Shop", ["acme.nl"]), acc("act_1", "Acme Outlet", ["acme.nl"], { merknamen: ["Acme"] })).bewijs.some((b) => b.signaal === "merk"));
}
{
  // (b) Partnerdomein: een reisbureau dat voor 20% naar tui.nl linkt; het account "TUI Nederland" met de pagina "TUI".
  const reisbureau: KlantSignalen = { ...klant("k1", "Reisbureau Zonnig", []), ...domeinProfiel([...Array(8).fill("https://www.zonnig.nl/reis"), ...Array(2).fill("https://www.tui.nl/x")]) };
  const uit = toewijzen({ ...leeg(), klanten: [reisbureau], accounts: [acc("act_1", "TUI Nederland", ["tui.nl"], { merknamen: ["TUI"] })] });
  check("TV-b partnerdomein: het gedeelde domein telt, maar niet automatisch", uit.length === 1 && uit[0].besluit === "voorstel"
    && uit[0].nietAutomatisch.some((n) => n.includes("niet aan beide kanten het hoofddomein")) && uit[0].nietAutomatisch.some((n) => n.startsWith("Geen tweede signaal")), JSON.stringify(uit));
}
{
  // (c) Landen, maar één zichtbaar: de klant Acme op acme.com, het account "Acme Belgie" op acme.com. De naam is na de
  // opschoning gelijk ("acme"), het land verdween.
  const uit = toewijzen({ ...leeg(), klanten: [klant("k1", "Acme", ["acme.com"])], accounts: [acc("act_1", "Acme Belgie", ["acme.com"])] });
  check("TV-c land in de accountnaam, land van de klant onbekend: niet automatisch", uit.length === 1 && uit[0].besluit === "voorstel"
    && uit[0].nietAutomatisch.some((n) => n.includes("noemt een land (BE)")), JSON.stringify(uit));
  // Zelfde land (naam of landdomein) blijft wel automatisch: "Acme Shop NL" op acme.nl.
  const ok = toewijzen({ ...leeg(), klanten: [klant("k1", "Acme Shop", ["acme.nl"])], accounts: [acc("act_1", "{active} - Acme Shop NL - Ads account", ["acme.nl"])] });
  check("TV-c zelfde land: automatisch", ok.length === 1 && ok[0].besluit === "automatisch", JSON.stringify(ok));
}
{
  // (d) Tweeling zonder signalen: de klant Acme NL; "Acme BE" heeft signalen (acme.com), "Acme NL" niet (viel buiten de
  // 80). Vroeger ging de klant automatisch naar BE.
  const uit = toewijzen({ ...leeg(),
    klanten: [klant("k1", "Acme NL", ["acme.com"])],
    accounts: [acc("act_be", "Acme BE", ["acme.com"]), acc("act_nl", "Acme NL", [], { hoofddomein: null })],
  });
  const t = uit.find((x) => x.clientId === "k1");
  check("TV-d tweeling: niet automatisch", !!t && t.besluit === "voorstel", JSON.stringify(uit));
  check("TV-d met de redenen: ander land, en een ander account met een sterk gelijkende naam",
    !!t && t.nietAutomatisch.some((n) => n.includes("land verschilt")) && t.nietAutomatisch.some((n) => n.includes("ander account")), JSON.stringify(t?.nietAutomatisch));
  check("TV-d het land weegt tegen", scoorPaar(klant("k1", "Acme NL", ["acme.com"]), acc("act_be", "Acme BE", ["acme.com"])).bewijs.some((b) => b.signaal === "land" && b.richting === "tegen"));
}
{
  // Punt 1: een ongedaan gemaakte koppeling komt niet automatisch terug, hooguit als voorstel.
  const uit = toewijzen({ ...leeg(), ongedaan: new Set([paarSleutel("meta", "k1", "act_1")]),
    klanten: [klant("k1", "Acme Shop", ["acme.nl"])], accounts: [acc("act_1", "Acme Shop", ["acme.nl"])] });
  check("TV-1 ongedaan: voorstel met de reden", uit.length === 1 && uit[0].besluit === "voorstel" && uit[0].nietAutomatisch.some((n) => n.includes("ongedaan")), JSON.stringify(uit));
}
{
  // Punt 9: de merkzoekwoorden van de klant zijn een tweede signaal, ook als de accountnaam niets zegt.
  const uit = toewijzen({ ...leeg(), klanten: [klant("k1", "Jansen Holding", ["fietsplezier.nl"], { merknamen: ["fietsplezier"] })],
    accounts: [acc("act_1", "Account 7", ["fietsplezier.nl"], { merknamen: ["Fietsplezier"] })] });
  check("TV-9 merk tegen de merkzoekwoorden: automatisch", uit.length === 1 && uit[0].besluit === "automatisch", JSON.stringify(uit));
}

// ── De tegenvoorbeelden van de tweede controle (10 december 2026) ──────────
// Elk ging AUTOMATISCH via de echte toewijzen (valuta EUR aan beide kanten). Nu: hooguit een voorstel, met de reden.
{
  // F3: moederbedrijf via de PAGINA. Het account heeft geen bruikbare naam; de pagina is die van de andere klant.
  for (const naam of [null, "Ad account 123"]) {
    const uit = toewijzen({ ...leeg(),
      klanten: [klant("k1", "Bakkerij Jansen", ["jansen.nl"]), klant("k2", "Bakkerij Jansen Catering", [])],
      accounts: [acc("act_1", naam, ["jansen.nl"], { merknamen: ["Bakkerij Jansen Catering"] })],
    });
    const t = uit.find((x) => x.accountId === "act_1");
    check(`F3 pagina van een andere klant (naam ${naam}): niet automatisch`, !!t && t.besluit === "voorstel", JSON.stringify(uit));
    check(`F3 met de redenen: regel 5 op de pagina, geen tweede signaal, merknaam niet gelijk (naam ${naam})`,
      !!t && t.nietAutomatisch.some((n) => n.includes("andere klant") && n.includes("pagina")) && t.nietAutomatisch.some((n) => n.startsWith("Geen tweede signaal"))
      && t.nietAutomatisch.some((n) => n.includes("Merknaam (pagina)") && n.includes("catering")), JSON.stringify(t?.nietAutomatisch));
  }
}
{
  // O1: outlet die geen klant is. Klant Acme Shop (acmeshop.nl), account "Acme Shop Outlet" op hetzelfde domein.
  const uit = toewijzen({ ...leeg(), klanten: [klant("k1", "Acme Shop", ["acmeshop.nl"])], accounts: [acc("act_1", "Acme Shop Outlet", ["acmeshop.nl"])] });
  check("O1 outlet (geen klant): voorstel, met de woorden die de klant niet heeft", uit.length === 1 && uit[0].besluit === "voorstel"
    && uit[0].nietAutomatisch.some((n) => n.includes("woorden die de klant niet heeft (outlet)")) && uit[0].nietAutomatisch.some((n) => n.startsWith("Geen tweede signaal")), JSON.stringify(uit));
}
{
  // F4: HQ-klant, account van een franchisenemer op het gedeelde domein.
  const uit = toewijzen({ ...leeg(), klanten: [klant("k1", "Snackbar Keten", ["snackketen.nl"])], accounts: [acc("act_1", "Snackbar Keten Zwolle", ["snackketen.nl"], { merknamen: ["Snackbar Keten"] })] });
  check("F4 franchisenemer-account bij de HQ-klant: voorstel, ook met een pagina die gelijk is aan de klant", uit.length === 1 && uit[0].besluit === "voorstel"
    && uit[0].nietAutomatisch.some((n) => n.includes("(zwolle)")), JSON.stringify(uit));
}
{
  // F1: franchisenemer-klant, HQ-account. Ook als het merkzoekwoord van de klant de naam van het hoofdkantoor is.
  for (const merknamen of [[], ["franchise"]]) {
    const uit = toewijzen({ ...leeg(), klanten: [klant("k1", "Franchise Utrecht", ["franchise.nl"], { merknamen })], accounts: [acc("act_1", "Franchise", ["franchise.nl"], { merknamen: ["Franchise"] })] });
    check(`F1 HQ-account bij de franchisenemer (merkzoekwoorden ${JSON.stringify(merknamen)}): voorstel`, uit.length === 1 && uit[0].besluit === "voorstel"
      && uit[0].nietAutomatisch.some((n) => n.includes("mist woorden van de klant (utrecht)")), JSON.stringify(uit));
  }
}
{
  // Wat WEL automatisch blijft: gelijke naam na de opschoning, of geen naam en een pagina gelijk aan de klant (L1).
  const a = toewijzen({ ...leeg(), klanten: [klant("k1", "Bakkerij Jansen", ["jansen.nl"])], accounts: [acc("act_1", "{active} - Bakkerij Jansen B.V. - Ads account", ["jansen.nl"])] });
  const b = toewijzen({ ...leeg(), klanten: [klant("k1", "Bakkerij Jansen", ["jansen.nl"])], accounts: [acc("act_1", null, ["jansen.nl"], { merknamen: ["Bakkerij Jansen"] })] });
  check("TC-ok gelijke naam of gelijke pagina blijft automatisch", a[0]?.besluit === "automatisch" && b[0]?.besluit === "automatisch", JSON.stringify([a, b]));
  // Een paginanaam die alleen in een merkzoekwoord PAST ("acme shop openingstijden") weegt mee, maar is geen tweede
  // signaal en geen afwijking (merkzoekwoorden zijn vaak langer dan het merk).
  const p = scoorPaar(klant("k1", "Jansen Holding", ["fietsplezier.nl"], { merknamen: ["fietsplezier amsterdam"] }), acc("act_1", null, ["fietsplezier.nl"], { merknamen: ["Fietsplezier"] }));
  check("TC-merk alleen een deel van een merkzoekwoord: gewicht, geen tweede signaal, geen afwijking", !p.tweedeSignaal && p.naamAfwijking.length === 0 && p.bewijs.some((b) => b.signaal === "merk"), JSON.stringify(p));
}
{
  // C1: accountnaam in hoofdletters. "DE" midden in de naam is geen land; het paar gaat automatisch zonder "Ander land".
  const uit = toewijzen({ ...leeg(), klanten: [klant("k1", "Bakkerij de Vries", ["devries.nl"])], accounts: [acc("act_1", "BAKKERIJ DE VRIES", ["devries.nl"])] });
  check("C1 'BAKKERIJ DE VRIES' tegen devries.nl: geen ander land, automatisch", uit.length === 1 && uit[0].besluit === "automatisch"
    && !uit[0].bewijs.some((b) => b.signaal === "land"), JSON.stringify(uit));
}

console.log(`\nmatcher: ${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
