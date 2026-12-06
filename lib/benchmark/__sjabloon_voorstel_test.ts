// Het sjabloonvoorstel: de regels, hun volgorde en de invoer uit de bronnen.
// Draaien: tsx --tsconfig ./tsconfig.json lib/benchmark/__sjabloon_voorstel_test.ts

import {
  stelSjabloonVoor, voorstelUitRegels, telPerSjabloon, heeftLeadSignaal, linkedinTeltLeads,
  voorstelInvoerUitBronnen, SJABLOON_IDS, beginTwaalfMaanden, linkedinUitgavenTwaalfMaanden, type VoorstelInvoer,
} from "./sjabloon-voorstel";
import { aankomendeBeurs } from "../indeling/beurs-editie";
import { bouwVoorstelRijen, klantenUitAccounts } from "../indeling/voorstel-bronnen";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

const basis: VoorstelInvoer = { omzet12m: 0, kosten12m: 1000 };
const sj = (inv: Partial<VoorstelInvoer>) => stelSjabloonVoor({ ...basis, ...inv }).sjabloon;
const BEURS = { naam: "GreenTech Amsterdam", datum: "10 jun 2027" };

console.log("de volgorde: de eerste regel die raakt, wint");
check("1. een opgeslagen keuze gaat voor alles", sj({ gekozen: "lokaal", aankomendeBeurs: BEURS, omzet12m: 5000 }) === "lokaal");
check("   en zegt dat het een keuze is", stelSjabloonVoor({ ...basis, gekozen: "lokaal" }).bron === "keuze");
check("2. de bureaustandaard gaat voor de regels", sj({ bureaustandaard: "management", aankomendeBeurs: BEURS }) === "management");
check("   maar niet voor de keuze", sj({ gekozen: "ecommerce", bureaustandaard: "management" }) === "ecommerce");
check("3. Beurs gaat voor E-commerce", sj({ aankomendeBeurs: BEURS, omzet12m: 5000 }) === "beurs");
check("   en voor B2B", sj({ aankomendeBeurs: BEURS, bedrijfsmodel: "b2b" }) === "beurs");
check("4. E-commerce gaat voor B2B (een B2B-webshop stuurt op omzet)", sj({ omzet12m: 5000, bedrijfsmodel: "b2b" }) === "ecommerce");
check("5. B2B gaat voor Lokaal", sj({ bedrijfsmodel: "b2b", niche: "bouw_installatie" }) === "leadgen_b2b");
check("7. niets bekend: Standaard", sj({ omzet12m: null, kosten12m: null }) === "standaard");
check("voorstelUitRegels negeert de keuze", voorstelUitRegels({ ...basis, gekozen: "lokaal", bedrijfsmodel: "b2b" }).sjabloon === "leadgen_b2b");

console.log("E-commerce");
check("omzet gelijk aan 20% van de kosten telt", sj({ omzet12m: 200, kosten12m: 1000 }) === "ecommerce");
check("omzet net onder 20% niet", sj({ omzet12m: 199, kosten12m: 1000 }) !== "ecommerce");
check("omzet zonder kosten telt", sj({ omzet12m: 10, kosten12m: 0 }) === "ecommerce");
check("de reden noemt de verhouding", stelSjabloonVoor({ ...basis, omzet12m: 4100 }).reden === "omzet 4,1× de kosten (12 mnd)", stelSjabloonVoor({ ...basis, omzet12m: 4100 }).reden);
check("een Merchant Center-account", sj({ merchantAccountId: "123" }) === "ecommerce");
check("een leeg Merchant Center-veld niet", sj({ merchantAccountId: "  " }) !== "ecommerce");
check("sector ecommerce_*", sj({ sector: "ecommerce_mid_ticket" }) === "ecommerce");
check("een orderwaarde-segment", sj({ aovSegment: "hoog" }) === "ecommerce");

console.log("Leadgen B2B");
check("bedrijfsmodel b2b ingevuld", sj({ bedrijfsmodel: "b2b" }) === "leadgen_b2b");
check("b2b via de niche als het model leeg is", sj({ niche: "software" }) === "leadgen_b2b");
check("   en de reden zegt dat", /niche software/i.test(stelSjabloonVoor({ ...basis, niche: "software" }).reden));
check("een ingevuld b2c gaat voor het model van de niche", sj({ bedrijfsmodel: "b2c", niche: "software" }) !== "leadgen_b2b");
check("LinkedIn-leads tellen mee", sj({ linkedinLeadsTellen: true }) === "leadgen_b2b");
check("sector b2b_*", sj({ sector: "b2b_saas" }) === "leadgen_b2b");

console.log("Lokaal");
check("een lokale niche", sj({ niche: "fysiotherapie" }) === "lokaal");
check("een lokale niche via de oude sector", sj({ sector: "fysiotherapie" }) === "lokaal");
check("sector leadgen_generiek", sj({ sector: "leadgen_generiek" }) === "lokaal");
// Besluit eigenaar 6 december 2026: Lokaal alleen bij een LOKALE niche.
{
  const v = stelSjabloonVoor({ ...basis, bedrijfsmodel: "b2c", niche: "mode" });
  check("b2c zonder omzet met een NIET-lokale niche (mode): Standaard, niet Lokaal", v.sjabloon === "standaard", JSON.stringify(v));
  check("   en de reden zegt dat de niche niet lokaal is", /niche mode & kleding is niet lokaal/.test(v.reden), v.reden);
  check("opleidingen ook niet", sj({ bedrijfsmodel: "b2c", niche: "opleidingen" }) === "standaard");
}
for (const niche of ["diensten_lokaal", "retail_lokaal", "fysiotherapie", "tandheelkunde", "zorg_overig", "horeca", "bouw_installatie", "automotive"]) {
  check(`lokale niche ${niche}: Lokaal`, sj({ niche }) === "lokaal");
}
// De opgeslagen schrijfwijze: het instellingenscherm bewaart de niche met een streepje.
check("niche in de opgeslagen schrijfwijze (diensten-lokaal)", sj({ bedrijfsmodel: "b2c", niche: "diensten-lokaal" }) === "lokaal");
check("   zorg-overig ook", sj({ niche: "zorg-overig" }) === "lokaal");
check("   en zakelijke-diensten wordt B2B via de niche", sj({ niche: "zakelijke-diensten" }) === "leadgen_b2b");
check("sector retail_local", sj({ sector: "retail_local" }) === "lokaal");

console.log("Lokaal tegen E-commerce (besluit eigenaar 6 december 2026)");
check("lokale niche MET omzet boven 20%: Lokaal, niet E-commerce", sj({ niche: "fysiotherapie", omzet12m: 5000, kosten12m: 1000 }) === "lokaal");
check("lokale niche met een orderwaarde-segment: Lokaal", sj({ niche: "horeca", aovSegment: "hoog" }) === "lokaal");
check("lokale niche via de oude sector met omzet: Lokaal", sj({ sector: "fysiotherapie", omzet12m: 5000 }) === "lokaal");
check("lokale niche met een Merchant Center-account: E-commerce (hard signaal)", sj({ niche: "retail_lokaal", merchantAccountId: "123", omzet12m: 5000 }) === "ecommerce");
check("lokale niche met sector ecommerce_*: E-commerce (hard signaal)", sj({ niche: "retail_lokaal", sector: "ecommerce_mid_ticket" }) === "ecommerce");
check("niet-lokale niche met omzet: E-commerce zoals altijd", sj({ niche: "mode", omzet12m: 5000 }) === "ecommerce");
check("lokale niche maar bedrijfsmodel b2b ingevuld: B2B gaat voor Lokaal", sj({ niche: "bouw_installatie", bedrijfsmodel: "b2b", omzet12m: 5000 }) === "leadgen_b2b");
{
  // Geen enkele maandrij is onbekend, geen gemeten nul: dan geen Lokaal "zonder omzet".
  const v = stelSjabloonVoor({ omzet12m: null, kosten12m: null, bedrijfsmodel: "b2c", niche: "mode" });
  check("b2c met een niche maar zonder cijfers: Standaard, niet Lokaal", v.sjabloon === "standaard" && v.reden === "nog geen cijfers over 12 maanden", JSON.stringify(v));
}
check("b2c MET wat omzet en een niet-lokale niche niet", sj({ bedrijfsmodel: "b2c", niche: "reizen", omzet12m: 50 }) === "standaard");

console.log("Standaard: de reden zegt wat er ontbreekt");
check("zonder cijfers", stelSjabloonVoor({ omzet12m: null, kosten12m: null }).reden === "nog geen cijfers over 12 maanden");
check("b2c zonder niche", stelSjabloonVoor({ ...basis, bedrijfsmodel: "b2c" }).reden === "B2C, geen niche, geen omzet");
check("niets ingevuld", stelSjabloonVoor(basis).reden === "geen bedrijfsmodel, geen niche, geen omzet");
check("Management komt nooit uit de regels", ![
  basis, { ...basis, omzet12m: 1 }, { ...basis, bedrijfsmodel: "b2b" }, { ...basis, aankomendeBeurs: BEURS },
].some((i) => stelSjabloonVoor(i).sjabloon === "management"));

console.log("leadsignaal (voor de kanaaltaal van Beurs en Management)");
check("b2b", heeftLeadSignaal({ ...basis, bedrijfsmodel: "b2b" }));
check("LinkedIn-leads", heeftLeadSignaal({ ...basis, linkedinLeadsTellen: true }));
check("b2c zonder LinkedIn niet", !heeftLeadSignaal({ ...basis, bedrijfsmodel: "b2c" }));

console.log("de LinkedIn-selectie");
check("geen selectie: de standaard telt lead-formulieren", linkedinTeltLeads(null));
check("lead-formulieren gekozen", linkedinTeltLeads({ linkedin_ads: ["one_click_leads"] }));
check("alleen website-conversies niet", !linkedinTeltLeads({ linkedin_ads: ["external_website_conversions"] }));
check("alleen ongeldige velden: de standaard, zoals resolveChannelConversionConfig", linkedinTeltLeads({ linkedin_ads: ["foo"] }));
check("geen object: de standaard", linkedinTeltLeads("rommel"));

console.log("het LinkedIn-signaal op het Overzicht: zelfde venster als de bulklijst");
const li = (month: string, adSpend: number) => [{ kanaal: "linkedin", maanden: [{ month, adSpend }] }];
check("kosten binnen twaalf maanden: ja", linkedinUitgavenTwaalfMaanden(li("2026-01", 10), "2026-12-06"));
check("alleen oude rijen: nee", !linkedinUitgavenTwaalfMaanden(li("2025-12", 10), "2026-12-06"));
check("rijen zonder kosten: nee", !linkedinUitgavenTwaalfMaanden(li("2026-06", 0), "2026-12-06"));
check("niet geladen of fout: nee", !linkedinUitgavenTwaalfMaanden(null, "2026-12-06"));
check("een ander kanaal telt niet", !linkedinUitgavenTwaalfMaanden([{ kanaal: "meta", maanden: [{ month: "2026-06", adSpend: 5 }] }], "2026-12-06"));
check("zonder LinkedIn-data telt de selectie niet",
  !voorstelInvoerUitBronnen({ instellingen: {}, omzet12m: 0, kosten12m: 0, heeftLinkedIn: false, aankomendeBeurs: null }).linkedinLeadsTellen);

console.log("de telling");
const telling = telPerSjabloon(["standaard", "ecommerce", "ecommerce"]);
check("elk sjabloon staat erin, ook met nul", telling.length === SJABLOON_IDS.length && telling.find((t) => t.sjabloon === "lokaal")?.aantal === 0);
check("en de som is het aantal klanten", telling.reduce((s, t) => s + t.aantal, 0) === 3);

console.log("de beurs");
const events = { events: [{ name: "GreenTech Amsterdam", abbrev: "GRT", cadence: "annual", editions: [{ date: "2026-06-11", label: "2026" }, { date: "2027-06-10", label: "2027" }] }] };
check("de volgende editie", aankomendeBeurs(events, "2026-12-06")?.naam === "GreenTech Amsterdam");
check("met de datum", aankomendeBeurs(events, "2026-12-06")?.datum === "10 jun 2027", aankomendeBeurs(events, "2026-12-06")?.datum);
check("geen events: geen beurs", aankomendeBeurs(null, "2026-12-06") === null && aankomendeBeurs({ events: [] }, "2026-12-06") === null);
check("alleen een verleden editie zonder cadans: geen beurs",
  aankomendeBeurs({ events: [{ name: "X", editions: [{ date: "2025-01-01", label: "2025" }] }] }, "2026-12-06") === null);

console.log("de bronnen");
check("twaalf maanden inclusief de lopende", beginTwaalfMaanden("2026-12-06") === "2026-01-01" && beginTwaalfMaanden("2026-03-31") === "2025-04-01");
const klanten = klantenUitAccounts([
  { client_id: "a", name: "Bravo", agency_id: "b1", is_primary: false },
  { client_id: "a", name: "Alfa primair", agency_id: "b1", is_primary: true },
  { client_id: "c", name: "Charlie", agency_id: null },
]);
check("één rij per klant, de primaire naam", klanten.length === 2 && klanten.find((k) => k.clientId === "a")?.naam === "Alfa primair");
check("een klant zonder bureau houdt null", klanten.find((k) => k.clientId === "c")?.agencyId === null);
const rijen = bouwVoorstelRijen({
  klanten: [{ clientId: "a", naam: "A", agencyId: "b1" }, { clientId: "b", naam: "B", agencyId: "b1" }, { clientId: "c", naam: "C", agencyId: "b1" }],
  instellingen: new Map([["b", { bedrijfsmodel: "b2b" }]]),
  maanden: [
    { client_id: "a", channel: "google_ads", spend: "100", conversion_value: "400" },
    { client_id: "a", channel: "meta_ads", spend: 100, conversion_value: 0 },
    { client_id: "b", channel: "linkedin_ads", spend: 50, conversion_value: null },
  ],
  keuzes: new Map([["b", "management" as const]]),
  vandaag: "2026-12-06",
});
check("omzet en kosten over de kanalen opgeteld", rijen[0].omzet12m === 400 && rijen[0].kosten12m === 200);
check("   en dat is E-commerce", rijen[0].voorstel.sjabloon === "ecommerce" && rijen[0].geldt === "ecommerce");
check("een keuze staat naast het voorstel", rijen[1].gekozen === "management" && rijen[1].voorstel.sjabloon === "leadgen_b2b" && rijen[1].geldt === "management");
check("een klant zonder maandrijen: onbekend, niet nul", rijen[2].voorstel.reden === "nog geen cijfers over 12 maanden");

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
