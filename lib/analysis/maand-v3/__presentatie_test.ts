// Test: de presentatie van het klantdocument van de maandanalyse (ronde 3, onderzoek stap 4; jury maandrun 11 december
// 2026, verbeterpunt 6 en 9).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__presentatie_test.ts
//
// Het document dat naar de klant zou gaan, had een Engelse stappenbijlage van ~390 regels ("Primary thread", "Supporting
// evidence", "null", dubbele taken), de klant-id als sleutel ("gads-...: ROAS"), regelcodes in de diagnosetabel (A-01,
// S-02) en in elke actierij hetzelfde meetvenster ("Wijzig niets anders aan X in dezelfde twee weken"). Op de oude code
// faalt elk blok (geen stapAlineas, klantTekst of WANNEER_KOP; de tabel had de zin in elke rij). Namen verzonnen.

import { geenSchaalkansUit } from "./kansen";
import { alsMoment, zonderRegelcodes, actieTabel, klantTekst, MEETVENSTER_VOETNOOT, stapAlineas, stapAlineaTekst, STAPPEN_KORT_KOP, WANNEER_KOP } from "./format";
import type { Actierij } from "./format";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

// ── Klanttekst: geen sleutels, codes, Thread of null ────────────────────────
const t1 = klantTekst("gads-1234567890: ROAS (-95.7%) - de meting is instabiel.");
check("de klant-id als sleutel wordt 'Account:'", !/gads-\d/.test(t1) && /^Account: ROAS/.test(t1), t1);
const t2 = klantTekst("Campagne Alfa: Search IS - null");
check("een losse null valt weg", !/null/i.test(t2) && t2 === "Campagne Alfa: Search IS", t2);
check("een poortsleutel wordt gewone taal", klantTekst("geweigerd: geen_roas_advies bij een rode meting") === "geweigerd: geen roas advies bij een rode meting");
check("een product-id blijft heel", klantTekst("Sluit item shopify_us_8092310667325 uit.").includes("shopify_us_8092310667325"));
check("een regel met 'Thread:' valt weg", !/thread/i.test(klantTekst("Thread: meting\nDe meting is rood.")));
check("regelcodes tussen haakjes vallen weg", klantTekst("Pas na de meting (R2, B-06).") === "Pas na de meting.");

// ── Per stap één Nederlandse alinea ─────────────────────────────────────────
const alineas = stapAlineas([
  { stepNumber: 1, stepName: "Macro & Portfolio Performance", step_conclusion: "Conclusie: Het volume valt binnen de spreiding van 12 maanden; de meting is het probleem." },
  { stepNumber: 8, stepName: "Creative Performance", step_conclusion: "", narrative: "Advertentie Beta trekt de meeste klikken (412). De rest volgt op afstand. Een derde zin die niet meer hoeft." },
  { stepNumber: 10, stepName: "Device & Engagement Performance", step_conclusion: "gads-1234567890: Search IS - null", zonderData: true },
  { stepNumber: 13, stepName: "Hypotheses & Sprintplanning", step_conclusion: "Sprint." },
]);
check("de kop is Nederlands, en elke stap heeft een Nederlandse naam", alineas.startsWith(STAPPEN_KORT_KOP) && /\*\*Stap 1, Account en campagnes\.\*\* Het volume/.test(alineas) && /\*\*Stap 8, Advertenties\.\*\*/.test(alineas) && !/Macro & Portfolio|Creative Performance/.test(alineas), alineas);
check("zonder conclusie: de eerste twee zinnen van het verhaal", /Advertentie Beta trekt de meeste klikken \(412\)\. De rest volgt op afstand\./.test(alineas) && !/derde zin/.test(alineas), alineas);
check("een stap zonder data zegt dat, zonder sleutel of null", /Stap 10, Apparaten\.\*\* Niet bekeken: geen data/.test(alineas) && !/gads-|null/.test(alineas));
check("de synthese (stap 13) staat er niet als stap in (die zit in de samenvatting en de acties)", !/Stap 13/.test(alineas));
check("geen Engelse sjabloonkoppen", !/Primary thread|Supporting evidence|What is NOT|Recommendations|Tasks|QA self-check/i.test(alineas));

// ── Het meetvenster één keer in de kolomkop ─────────────────────────────────
const rij = (campagne: string, wanneer: string): Actierij => ({
  laag: "bijsturing", campagne, ingreep: "Bod 10% lager", waarom: "boven de lat", verwachtEffect: "lagere CPA", risico: "minder volume", wanneer, wie: "Bureau",
  conflicten: [], bijSucces: "", bijMislukking: "", bron: "stap", bewijs: [],
} as unknown as Actierij);
const tabel = actieTabel([
  rij("Campagne Alfa", "Wijzig niets anders aan Campagne Alfa in dezelfde twee weken, zodat het effect te meten is."),
  rij("Campagne Beta", "Na de piek (30 december). Wijzig niets anders aan Campagne Beta in dezelfde twee weken, zodat het effect te meten is."),
]);
check("de kolomkop is kort, het meetvenster staat één keer als voetnoot", tabel.includes(`| ${WANNEER_KOP} |`) && WANNEER_KOP === "Wanneer" && tabel.split(MEETVENSTER_VOETNOOT).length === 2);
check("en in geen enkele rij meer", (tabel.match(/in dezelfde twee weken/g) ?? []).length === 0, tabel);
check("een rij die alleen het meetvenster had wordt 'Nu ¹', een met een moment houdt dat", /\| Nu ¹ \| Bureau \|/.test(tabel) && /\| Na de piek \(30 december\)\. ¹ \| Bureau \|/.test(tabel), tabel);
// Review ronde 3, klein 5: een lege Wanneer is niet "Nu", en een meetactie zonder meetvenster krijgt geen voetnoot.
const meet = actieTabel([{ ...rij("Account", ""), laag: "meting" } as Actierij]);
check("klein 5: een lege Wanneer wordt 'Niet gepland', niet 'Nu'", /\| Niet gepland \| Bureau \|/.test(meet) && !/\| Nu/.test(meet), meet);
check("klein 5: zonder meetvenster geen voetnoot", !meet.includes(MEETVENSTER_VOETNOOT), meet);

// ── Review ronde 3, K4: geen advies, Engels of interne woorden in de stapalinea's ─────────
const k4 = stapAlineas([
  { stepNumber: 10, stepName: "Device", step_conclusion: "DESKTOP realiseert een structureel hogere conversieratio dan MOBILE. Dit vereist gerichte apparaatbodcorrecties." },
  { stepNumber: 6, stepName: "Products", step_conclusion: "Drie producten kostten samen 1.200 zonder verkoop. De uitsluiting van deze bleeders stopt directe budgetlekkage." },
  { stepNumber: 12, stepName: "Checkout", step_conclusion: "Werkwijze A: Checkout funnel data niet beschikbaar; het ad schedule valt buiten de periode van 30 dagen." },
  { stepNumber: 8, stepName: "Creative", step_conclusion: "Primaire thread: ad 755328845718 trok de meeste spend (38%) met de nieuwe ad-copy." },
], { metingRood: true });
check("K4: geen advieszin (vereist, uitsluiting van, stopt)", !/vereist|bodcorrectie|uitsluiting van/i.test(k4), k4);
check("K4: bij een rode meting geen apparaatoordeel", !/desktop|mobile|mobiel/i.test(k4), k4);
check("K4: geen Engelse of interne woorden", !/Werkwijze A|Primaire thread|funnel|ad schedule|\bspend\b|ad-copy|bleeders|755328845718/i.test(k4), k4);
check("K4: wat overblijft is de vaststelling, in het Nederlands", /Drie producten kostten samen 1\.200 zonder verkoop\./.test(k4) && /afrekenstappen/.test(k4) && /advertentietekst/.test(k4), k4);
check("K4: een stap waarvan alles advies was, zegt dat er niets buiten de acties is", /Stap 10, Apparaten\.\*\* Geen vaststelling buiten de acties/.test(k4), k4);
check("K4: met een gezonde meting blijft het apparaatoordeel, zonder het advies", /desktop realiseert/i.test(stapAlineaTekst("DESKTOP realiseert een hogere conversieratio. Dit vereist bodcorrecties.")) && !/vereist/.test(stapAlineaTekst("DESKTOP realiseert een hogere conversieratio. Dit vereist bodcorrecties.")));
check("K4: een feitelijke verleden tijd is geen advies", stapAlineaTekst("De campagne stopte op 3 november; de kosten verhoogden daarna niet.").includes("stopte op 3 november"));

// ── Review ronde 3, klein 4: klantTekst laat namen heel ─────────────────────
check("klein 4: een conversieactie met underscores blijft zoals in Google Ads", klantTekst("De actie chat_widget_click GTM telde 40 keer.").includes("chat_widget_click GTM"));
check("klein 4: 'account gads-123: x' wordt 'het account: x'", klantTekst("Op account gads-123: de meting is rood.") === "Op het account: de meting is rood.", klantTekst("Op account gads-123: de meting is rood."));
check("klein 4: 'Waarde: null' wordt 'Waarde: onbekend'", klantTekst("Waarde: null") === "Waarde: onbekend", klantTekst("Waarde: null"));

// Jury maandrun 12 december 2026, punten 6, 8 en 10: een stapsamenvatting spreekt "bewust niet" niet tegen, zonder Engels
// jargon, en "veilingvraag" voor de groei van de vertoningen. Op de oude code bleven deze zinnen staan.
check("6: 'directe containment via productuitsluitingen is noodzakelijk' gaat uit de stapalinea", stapAlineaTekst("Er zijn 300 producten zonder verkoop. Directe containment via productuitsluitingen is noodzakelijk om budget vrij te spelen.") === "Er zijn 300 producten zonder verkoop.", stapAlineaTekst("Er zijn 300 producten zonder verkoop. Directe containment via productuitsluitingen is noodzakelijk om budget vrij te spelen."));
check("10: geen Engels jargon in de stapalinea", !/containment|CVR-lekkage|creative fatigue/i.test(stapAlineaTekst("De teksten kampen met CVR-lekkage. Demand Gen kampt met creative fatigue.")), stapAlineaTekst("De teksten kampen met CVR-lekkage. Demand Gen kampt met creative fatigue."));
check("8: 'veilingvraag' wordt 'het aantal vertoningen'", /het aantal vertoningen binnen Search/i.test(stapAlineaTekst("De veilingvraag binnen Search groeide (+68,8%).")), stapAlineaTekst("De veilingvraag binnen Search groeide (+68,8%)."));
check("6: een verliespost en 'geen kans om op te schalen' geven geen schaalkans", (() => {
  const m = geenSchaalkansUit([
    { id: "D1", regel: "B-04", detector: "verlies", uitkomst: "oranje", label: "mogelijke verliespost", toelichting: "", bewijs: [], zekerheid: "laag", campagnes: ["Zoek Een"], gevolgen: { verboden: [], verplicht: [], vragen: [], kandidaatActies: [] } },
    { id: "D2", regel: "A-13", detector: "budget", uitkomst: "groen", label: "budgetverlies, maar geen kans om op te schalen", toelichting: "", bewijs: [], zekerheid: "middel", campagnes: ["Zoek Twee"], gevolgen: { verboden: [], verplicht: [], vragen: [], kandidaatActies: [] } },
  ]);
  return m.get("zoek een") === "een (mogelijke) verliespost" && m.get("zoek twee") === "geen kans om op te schalen";
})());

// Jury maandrun 12 december 2026, punt 10: een werkwijze is geen "wanneer", en geen interne codes of woorden in de klanttekst.
check("10: 'Vergelijk de conversieacties ...' als wanneer wordt 'nu'", alsMoment("Vergelijk de conversieacties in Google Ads met de orders en leads van de klant over dezelfde maand.") === "nu");
// Review ronde 2: een toekomstig moment of een deadline is geen werkwijze; die werden "nu".
check("10: een later moment of een deadline blijft staan, ook niet vooraan in de zin", ["Over twee weken, na de evaluatie", "Uiterlijk 17 januari 2027", "Volgende maand", "Medio januari", "Begin januari", "Eind van de maand", "Na evaluatie van de budgetwijziging van 1 december"].every((t) => alsMoment(t) === t),
  ["Over twee weken, na de evaluatie", "Uiterlijk 17 januari 2027", "Volgende maand", "Medio januari", "Begin januari"].map(alsMoment).join(" | "));
check("10: tegenvoorbeeld: een werkwijze met 'begin' of 'volgende' blijft 'nu'", alsMoment("Begin met de feed na te lopen") === "nu" && alsMoment("Controleer de volgende conversieacties") === "nu");
check("10: een moment of voorwaarde blijft staan", ["na de piek, vanaf 2026-12-30", "Pas na de controle van de conversiemeting", "zodra de meetfix klaar is", "2026-12-15"].every((t) => alsMoment(t) === t));
check("10: een diagnosenummer tussen haakjes gaat uit de klanttekst", zonderRegelcodes("recent zelf gewijzigd (D10): eerst die wijziging evalueren") === "recent zelf gewijzigd: eerst die wijziging evalueren", zonderRegelcodes("recent zelf gewijzigd (D10): eerst die wijziging evalueren"));
check("10: 'structuurvenster' en 'klantfeit' in gewone taal", klantTekst("conversies over het structuurvenster (klantfeit: marge 30%)") === "conversies over het venster (opgave van de klant: marge 30%)", klantTekst("conversies over het structuurvenster (klantfeit: marge 30%)"));
// Jury maandrun 19 december 2026, punt 3: de indruk zonder getal komt er nog steeds niet in, maar de stap verdwijnt niet meer
// (stap 7 en 8 vielen zo weg terwijl hun verhaal cijfers had): de kop blijft met de vaste zin.
check("10: een stapsamenvatting zonder getal komt er niet in (de stap blijft met de vaste zin), met een getal blijft", (() => {
  const md = stapAlineas([
    { stepNumber: 8, stepName: "Creative", step_conclusion: "De advertenties kampen met slijtage en een lagere conversieratio." },
    { stepNumber: 9, stepName: "Doelgroepen", step_conclusion: "98,6% van de doelgroepkosten zit op één brede lijst." },
  ]);
  return !/slijtage/.test(md) && /Stap 8, Advertenties\.\*\* Geen vaststelling buiten de acties/.test(md) && /Stap 9, Doelgroepen en regio's\.\*\* 98,6%/.test(md);
})());

console.log(`presentatie: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
