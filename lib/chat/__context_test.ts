// De systeemprompt van de chat. Deterministisch, geen IO.
// Draaien: tsx --tsconfig ./tsconfig.json lib/chat/__context_test.ts
//
// Waar deze controles over gaan: bijna alles wat hier fout kan gaan, gaat stil fout. Een prompt
// die een blok weglaat levert geen foutmelding op -- het model antwoordt gewoon, alleen op minder
// dan je dacht. Dat is niet te zien aan de uitvoer en wél aan de rekening.

import {
  bouwSysteemPrompt, begrensHistorie, bouwGebruikersbericht, GEDRAGSREGELS, aandeelPerKanaal, laatsteBevindingen,
  MAX_MAANDEN, MAX_CAMPAGNES, MAX_CAMPAGNES_PER_KANAAL, MAX_BEVINDINGEN_PER_KANAAL, MAX_VOORSTELLEN, MAX_HISTORIE, TEKENS_PER_TOKEN, CAMPAGNES_TELLING,
  type Contextinvoer, type KanaalMaand,
} from "./context";
import { haalKlantContext, NIET_VOOR_KIJKER, twaalfMaanden, beursTekst } from "./klantcontext";
import { FakeSupabase } from "../decision/__fake_supabase";
import type { SupabaseClient } from "@supabase/supabase-js";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const leeg: Contextinvoer = {
  klantnaam: "Testklant", clientId: "gads-1", kanalen: [], perKanaal: [], venster: null, campagnes: [],
  bevindingen: [], beurs: "", voorstellen: { aantal: 0, lijst: [] }, hypotheses: [],
};

const VENSTER = { start: "2026-01-01", eind: "2026-12-07" };
const maand = (month: string, kosten: number, conversies: number, omzet = 0): KanaalMaand => ({ month, kosten, conversies, omzet });
const twaalf = (kosten: number, conversies: number, omzet = 0): KanaalMaand[] =>
  Array.from({ length: 12 }, (_, i) => maand(`2026-${String(i + 1).padStart(2, "0")}`, kosten, conversies, omzet));

// ── Absentie wordt benoemd, niet weggelaten ───────────────────────────────
//
// HET GEVAL DAT ERTOE DOET. Een prompt zonder Meta-blok leest voor het model als een klant zonder
// Meta. Een prompt die zegt "geen data" is iets anders, en dat verschil komt terug in het antwoord.

{
  const { prompt } = bouwSysteemPrompt(leeg);
  check("lege klant: maandcijfers worden benoemd", /Geen maandrijen gevonden/.test(prompt));
  check("lege klant: campagnes worden benoemd", /Geen campagnerijen/.test(prompt));
  check("lege klant: hypotheses worden benoemd", /Nog geen beoordeelde of lopende hypotheses/.test(prompt));
  check("lege klant: bevindingen worden benoemd", /Geen bevindingen uit analyses/.test(prompt));
  check("lege klant: kanalen worden benoemd", /geen enkel kanaal met data/.test(prompt),
    prompt.slice(0, 200));
  check("de gedragsregels staan er altijd in", prompt.includes(GEDRAGSREGELS));
  check("de gedragsregel: bij elk cijfer het kanaal of alle kanalen samen",
    /Noem bij elk cijfer het kanaal, of 'alle kanalen samen'/.test(GEDRAGSREGELS) && /nooit 'de status van het account'/.test(GEDRAGSREGELS));
}

// ── Alle kanalen erin, elk met zijn naam ──────────────────────────────────
//
// De oude context had alleen Google-cijfers, en het model noemde die "de status van het account".

const vier: Contextinvoer = {
  ...leeg,
  kanalen: ["google", "meta", "linkedin", "microsoft"],
  perKanaal: [
    { kanaal: "google", maanden: twaalf(600, 30, 9000) },
    { kanaal: "meta", maanden: twaalf(200, 20) },
    { kanaal: "linkedin", maanden: twaalf(150, 5) },
    { kanaal: "microsoft", maanden: twaalf(50, 5) },
  ],
  venster: VENSTER,
  campagnes: [
    { kanaal: "google", campagnes: Array.from({ length: 9 }, (_, i) => ({ naam: `G-campagne ${i}`, kosten: 900 - i * 10, conversies: 3, klikken: 40 })) },
    { kanaal: "meta", campagnes: Array.from({ length: 7 }, (_, i) => ({ naam: `M-campagne ${i}`, kosten: 500 - i * 10, conversies: 2, klikken: 30 })) },
    { kanaal: "linkedin", campagnes: Array.from({ length: 6 }, (_, i) => ({ naam: `L-campagne ${i}`, kosten: 300 - i * 10, conversies: 1, klikken: 10 })) },
    { kanaal: "microsoft", campagnes: Array.from({ length: 8 }, (_, i) => ({ naam: `B-campagne ${i}`, kosten: 100 - i * 5, conversies: 1, klikken: 5 })) },
  ],
  bevindingen: [
    { kanaal: "google", titel: "Merkcampagne verliest vertoningsaandeel", ernst: "high", datum: "2026-12-06", analyse: "weekly" },
    { kanaal: "meta", titel: "Frequentie boven 4 in retargeting", ernst: "medium", datum: "2026-12-05", analyse: "meta_weekly" },
  ],
  beurs: "GreenTech Amsterdam (GRA), editie 2027: loopt voor op de vorige editie.",
  voorstellen: { aantal: 8, lijst: Array.from({ length: 7 }, (_, i) => ({ titel: `Voorstel ${i}`, ice: 9 - i, kanaal: i % 2 ? "meta" as const : null, datum: "2026-12-01" })) },
};

{
  const { prompt } = bouwSysteemPrompt(vier);
  for (const naam of ["Google Ads", "Meta", "LinkedIn", "Microsoft Ads"]) {
    check(`${naam} heeft een eigen maandblok met zijn naam`, prompt.split("\n").some((r) => r.startsWith(naam) && r.endsWith(":") && !r.includes("top")), naam);
    check(`${naam} staat in de verdeling met zijn aandeel`, prompt.split("\n").some((r) => r.startsWith(`  ${naam}: `) && r.includes("% van de kosten")), naam);
  }
  check("de verdeling telt alle kanalen samen, en zegt het", prompt.includes("Alle kanalen samen: kosten €12.000 | conversies 720"),
    prompt.split("\n").find((r) => r.includes("Alle kanalen samen")) ?? "");
  check("het aandeel klopt: Google 60% van de kosten, 50% van de conversies", prompt.includes("Google Ads: 60% van de kosten (€7.200), 50% van de conversies (360)"));
  check("de bevindingen noemen hun kanaal en analyse", prompt.includes("Google Ads, weekly van 6 dec 2026:\n  [hoog] Merkcampagne") && prompt.includes("Meta, meta_weekly van 5 dec 2026:"));
  check("de beursstatus staat erin", prompt.includes("BEURSSTATUS") && prompt.includes("GreenTech Amsterdam (GRA)"));
  check("een voorstel zonder kanaal heet 'alle kanalen samen'", prompt.includes("Voorstel 0 | ICE 9 | alle kanalen samen"));
  check("een campagne staat onder zijn kanaal", prompt.indexOf("M-campagne 0") > prompt.indexOf("Meta (top") && prompt.indexOf("M-campagne 0") < prompt.indexOf("LinkedIn (top"));
}

// ── Omzet en ROAS alleen waar omzet is ────────────────────────────────────

{
  const { prompt } = bouwSysteemPrompt(vier);
  const regels = prompt.split("\n");
  // De maandregels zijn kaal: maand, kosten, conversies, CPA, en alleen met omzet ook omzet en ROAS.
  const blok = (p: string, kop: string, volgende: string) => p.slice(p.indexOf(`\n${kop}`) + 1, p.indexOf(`\n${volgende}`)).split("\n").slice(1).filter((r) => /^ {2}20\d\d-\d\d /.test(r));
  const google = blok(prompt, "Google Ads:", "Meta");
  const meta = blok(prompt, "Meta (geen omzet", "LinkedIn");
  check("Google met omzet: zes kolommen, met omzet en ROAS", google.length === 12 && google.every((r) => r.trim().split(" ").length === 6) && google[0].endsWith(" 9000 15.00"), google[0]);
  check("Meta zonder omzet: vier kolommen, en dat staat erbij", meta.length === 12 && meta.every((r) => r.trim().split(" ").length === 4) && regels.some((r) => r.startsWith("Meta (geen omzet gemeten")), meta[0]);
  check("de kop noemt de kolommen", regels.some((r) => r.startsWith("MAANDCIJFERS PER KANAAL") && r.includes("kolommen: maand, kosten €, conversies, CPA €, omzet €, ROAS")));
  const zonder = bouwSysteemPrompt({ ...vier, perKanaal: vier.perKanaal.map((r) => ({ ...r, maanden: r.maanden.map((m) => ({ ...m, omzet: 0 })) })) }).prompt;
  const zonderRegels = zonder.split("\n");
  check("geen omzet bij geen enkel kanaal: geen omzet- en ROAS-kolom, ook niet in de kop of de verdeling",
    zonderRegels.filter((r) => /^ {2}20\d\d-\d\d /.test(r)).every((r) => r.trim().split(" ").length === 4)
    && !zonderRegels.some((r) => r.startsWith("MAANDCIJFERS") && r.includes("ROAS")) && !zonderRegels.some((r) => r.includes("Alle kanalen samen") && r.includes("ROAS")),
    zonderRegels.filter((r) => /ROAS/.test(r)).join(" | "));
}

// ── De begrenzing wordt opgeschreven ──────────────────────────────────────
//
// Een model dat niet weet dat het een selectie ziet, praat over die selectie alsof het het geheel
// is. Dan krijg je een stellige uitspraak over "alle campagnes" op basis van de twintig grootste.

{
  const veel: Contextinvoer = { ...leeg, kanalen: ["google"], perKanaal: [{ kanaal: "google", maanden: [...twaalf(100, 10), ...Array.from({ length: 5 }, (_, i) => maand(`2025-0${i + 1}`, 100, 10))] }] };
  const { prompt } = bouwSysteemPrompt(veel);
  check("te veel maanden: de weglating wordt gemeld, per kanaal", prompt.includes("4 oudere maanden niet meegestuurd"),
    prompt.split("\n").filter((r) => r.includes("niet meegestuurd")).join(" | "));
  const regels = prompt.split("\n").filter((r) => /^ {2}20\d\d-\d\d /.test(r));
  check(`hooguit ${MAX_MAANDEN} maanden per kanaal`, regels.length === MAX_MAANDEN, String(regels.length));
}

{
  const { prompt } = bouwSysteemPrompt(vier);
  const campagneRegels = prompt.split("\n").filter((r) => /^ {2}[GMLB]-campagne \d/.test(r));
  check(`campagnes: hooguit ${MAX_CAMPAGNES_PER_KANAAL} per kanaal en ${MAX_CAMPAGNES} samen`, campagneRegels.length === MAX_CAMPAGNES
    && ["G", "M", "L", "B"].every((p) => campagneRegels.filter((r) => r.startsWith(`  ${p}-`)).length === MAX_CAMPAGNES_PER_KANAAL), String(campagneRegels.length));
  check("het aantal wordt gemeld", prompt.includes("Google Ads (top 4 op kosten van 9)"));
  // De staart wordt OPGETELD en niet weggelaten: anders klopt de som van de campagnes niet met de
  // kanaalcijfers, en gaat het gesprek over dat verschil in plaats van over de campagnes.
  check("de weggelaten campagnes worden als bedrag opgeteld", prompt.includes("+ 5 kleinere, samen €4.200, 15 conv."),
    prompt.split("\n").find((r) => r.includes("kleinere")) ?? "");
  check("de duurste staat er wel in, de goedkoopste niet", prompt.includes("G-campagne 0:") && !prompt.includes("G-campagne 8:"));
  const meer: Contextinvoer = { ...vier, campagnes: [...vier.campagnes, { kanaal: "google", campagnes: Array.from({ length: 6 }, (_, i) => ({ naam: `X-campagne ${i}`, kosten: 10, conversies: 0, klikken: 1 })) }] };
  const totaal = bouwSysteemPrompt(meer).prompt.split("\n").filter((r) => /^ {2}[GMLBX]-campagne \d/.test(r)).length;
  check(`over alle kanalen nooit meer dan ${MAX_CAMPAGNES}`, totaal === MAX_CAMPAGNES, String(totaal));
  const voorstelRegels = prompt.split("\n").filter((r) => /^ {2}Voorstel \d/.test(r));
  check(`hooguit ${MAX_VOORSTELLEN} voorstellen, met het totaal dat wacht`, voorstelRegels.length === MAX_VOORSTELLEN && prompt.includes("de bovenste 5 van 8 die op een oordeel wachten"));
  const fout = bouwSysteemPrompt({ ...vier, campagnes: [{ kanaal: "meta", campagnes: [], fout: "meta_campaign_daily: time-out" }] }).prompt;
  check("campagnes die niet te lezen waren, staan er als niet te lezen", fout.includes("Meta: niet te lezen (meta_campaign_daily: time-out)"));
}

// ── De recentste analyse per kanaal ───────────────────────────────────────

{
  const rij = (sop: string, titel: string, ernst: string, dag: string) => ({ sop_type: sop, title: titel, severity: ernst, analysis_date: dag, created_at: `${dag}T08:00:00Z` });
  const b = laatsteBevindingen([
    rij("weekly", "G nieuw laag", "low", "2026-12-06"),
    rij("weekly", "G nieuw kritiek", "critical", "2026-12-06"),
    rij("weekly", "G nieuw hoog", "high", "2026-12-06"),
    rij("weekly", "G nieuw middel", "medium", "2026-12-06"),
    rij("monthly", "G maand oud", "critical", "2026-12-01"),
    rij("meta_weekly", "M nieuw", "medium", "2026-12-05"),
    rij("meta_monthly", "M oud", "critical", "2026-11-03"),
    rij("linkedin_weekly", "", "high", "2026-12-05"),
  ]);
  check("per kanaal alleen de recentste analyse", b.filter((x) => x.kanaal === "google").every((x) => x.analyse === "weekly") && !b.some((x) => x.titel === "M oud"), b.map((x) => x.titel).join());
  check(`hooguit ${MAX_BEVINDINGEN_PER_KANAAL} per kanaal, zwaarste eerst`, b.filter((x) => x.kanaal === "google").map((x) => x.titel).join() === "G nieuw kritiek,G nieuw hoog,G nieuw middel");
  check("het kanaal komt uit het sop_type", b.find((x) => x.titel === "M nieuw")?.kanaal === "meta");
  check("een lege titel telt niet", !b.some((x) => x.kanaal === "linkedin"));
}

// ── De helpers van de lezer ───────────────────────────────────────────────

{
  check("twaalf maanden: de 1e van elf maanden terug t/m vandaag", JSON.stringify(twaalfMaanden("2026-12-07")) === JSON.stringify({ start: "2026-01-01", eind: "2026-12-07" })
    && twaalfMaanden("2026-03-15").start === "2025-04-01");
  const a = aandeelPerKanaal([{ kanaal: "google", maanden: [maand("2025-12", 999, 99), maand("2026-01", 100, 10)] }, { kanaal: "meta", maanden: [maand("2026-02", 300, 30)] }], VENSTER);
  check("het aandeel telt alleen het venster", a.totaal.kosten === 400 && a.kanalen[0].aandeelKosten === 0.25 && a.kanalen[1].aandeelConversies === 0.75);
  const rapport = "<!-- berekend:beursedities -->\n## Beursedities\n\nUitleg.\n\n### Beurs X (BX), editie 2027, beursdag 2027-06-10\n\n- Aanloop: nog 192 dagen.\n- Status: loopt achter op de vorige editie.\n- Kosten tot nu: €1.\n- Conversies tot nu: 10, tegen 20 (-50%).\n- CPA over dezelfde fase: €2, tegen €1 (+100%).\n\nBerekend uit de campagnedata, niet door het model geschreven.\n<!-- /berekend:beursedities -->";
  const kort = beursTekst(rapport, "2026-11-30");
  check("de beursstatus kort: kop, status, conversies en CPA; geen merktekens, uitleg of kosten",
    kort.split("\n").slice(1).join("|") === "Beurs X (BX), editie 2027, beursdag 2027-06-10|  Status: loopt achter op de vorige editie.|  Conversies tot nu: 10, tegen 20 (-50%).|  CPA over dezelfde fase: €2, tegen €1 (+100%)."
    && kort.includes("peildatum 2026-11-30") && !kort.includes("berekend"), kort);
  check("zonder beurs: lege tekst", beursTekst("", "2026-11-30") === "");
}

// ── Een hypothese zonder uitkomst is geen mislukte hypothese ──────────────

{
  const { prompt } = bouwSysteemPrompt({
    ...leeg,
    hypotheses: [
      { hypothesis: "Bod omhoog op merk", status: "accepted", accepted_at: "2026-07-01" },
      { hypothesis: "Zoekwoord uitsluiten", status: "accepted", evaluated_at: "2026-06-01",
        outcome: "CPA daalde 12%", learning: "werkte" },
    ],
  });
  check("lopende hypothese wordt als lopend gemeld", prompt.includes("nog niet geëvalueerd"),
    prompt.split("\n").filter((r) => /geëvalueerd|uitkomst/.test(r)).join(" | "));
  check("afgeronde hypothese toont zijn uitkomst", prompt.includes("CPA daalde 12%"));
  check("en de les erbij", prompt.includes("werkte"));
  // De recentste eerst: bij een lange lijst is de kop het informatiefst.
  check("de recentste staat bovenaan",
    prompt.indexOf("Bod omhoog op merk") < prompt.indexOf("Zoekwoord uitsluiten"));
}

// ── Delen door nul geeft "n.v.t." en niet nul ─────────────────────────────
//
// Een CPA van €0 leest als een schitterende uitkomst terwijl het betekent dat er niets te delen
// viel. Datzelfde onderscheid ging in deze codebase eerder mis bij safeDiv, waar vier van de vijf
// varianten 0 teruggaven bij een oneindige noemer.

{
  const een = (m: KanaalMaand) => bouwSysteemPrompt({ ...leeg, kanalen: ["google"], perKanaal: [{ kanaal: "google", maanden: [m] }] }).prompt;
  // Met omzet in een andere maand, zodat de omzet- en ROAS-kolom er staan.
  const metOmzet = (m: KanaalMaand) => bouwSysteemPrompt({ ...leeg, kanalen: ["google"], perKanaal: [{ kanaal: "google", maanden: [m, maand("2026-06", 100, 1, 50)] }] }).prompt;
  const r = (p: string) => p.split("\n").find((x) => x.startsWith("  2026-07")) ?? "";
  check("geen conversies: CPA is n.v.t. en niet €0", r(een(maand("2026-07", 500, 0))) === "  2026-07 500 0 n.v.t.", r(een(maand("2026-07", 500, 0))));
  // En hier juist WEL een getal: €500 uitgegeven en €0 opgehaald is een ROAS van 0. Dat is een
  // gemeten uitkomst en geen ontbrekende waarde; "n.v.t." zou een slecht resultaat uit beeld halen.
  check("wel spend, geen waarde: ROAS is een gemeten 0", r(metOmzet(maand("2026-07", 500, 0, 0))).endsWith(" 0 0.00"), r(metOmzet(maand("2026-07", 500, 0, 0))));
  check("zonder spend is de ROAS n.v.t.", r(metOmzet(maand("2026-07", 0, 0, 0))).endsWith("n.v.t."), r(metOmzet(maand("2026-07", 0, 0, 0))));
  check("met conversies wordt de CPA wel berekend", r(een(maand("2026-07", 500, 10))) === "  2026-07 500 10 50");
  check("en de ROAS ook", r(metOmzet(maand("2026-07", 500, 10, 2000))).endsWith("4.00"));
}

// ── De omvang wordt geschat ───────────────────────────────────────────────
// Niet om op af te rekenen -- dat doet de provider -- maar om te kunnen zien of een prompt
// ongemerkt groeit.

{
  const { prompt, geschatteTokens } = bouwSysteemPrompt(leeg);
  check("de schatting is evenredig met de lengte",
    geschatteTokens === Math.ceil(prompt.length / TEKENS_PER_TOKEN), String(geschatteTokens));
  check("een lege klant levert een kleine prompt", geschatteTokens < 900, String(geschatteTokens));
  // Vier kanalen met alle blokken vol: de begrenzing houdt de prompt onder ~4.000 tokens.
  const vol = bouwSysteemPrompt(vier).geschatteTokens;
  check("vier kanalen met alles vol blijft begrensd", vol < 4000, String(vol));
  // De verhouding is gemeten en geen vuistregel: 4 tekens per token (Engels proza) zat er 40%
  // naast op deze prompt, die vol staat met Nederlandse tekst, euro's en pipe-tekens.
  check("de verhouding staat op de gemeten waarde", TEKENS_PER_TOKEN === 2.4,
    String(TEKENS_PER_TOKEN));
}

// ── De viewer krijgt geen voorstellen ─────────────────────────────────────
//
// Wat nu en het Logboek zijn "niet voor klant". Wat niet in de prompt staat, kan het model niet
// doorvertellen; de lezer laat ze voor de viewer dus al weg, vóór de prompt.

async function viewer(): Promise<void> {
  const sb = new FakeSupabase();
  sb.seed("sprint_hypotheses", [
    { id: "v1", client_id: "k1", hypothesis: "Geheim voorstel van het bureau", status: "pending", ice_total: 9, created_at: "2026-12-01T08:00:00Z" },
    { id: "h1", client_id: "k1", hypothesis: "Beoordeelde hypothese", status: "accepted", created_at: "2026-11-01T08:00:00Z" },
    { id: "x1", client_id: "ander", hypothesis: "Van een andere klant", status: "pending", ice_total: 10, created_at: "2026-12-01T08:00:00Z" },
  ]);
  const db = sb as unknown as SupabaseClient;
  const nu = new Date("2026-12-07T09:00:00Z");
  const alsKijker = await haalKlantContext(db, "k1", { kijker: true, vandaag: "2026-12-07", nu });
  const alsSpecialist = await haalKlantContext(db, "k1", { kijker: false, vandaag: "2026-12-07", nu });
  const pk = bouwSysteemPrompt({ klantnaam: "K", clientId: "k1", ...alsKijker }).prompt;
  const ps = bouwSysteemPrompt({ klantnaam: "K", clientId: "k1", ...alsSpecialist }).prompt;
  check("de viewer: geen voorstellen en geen logboek in de invoer", alsKijker.voorstellen === null && alsKijker.hypotheses === null);
  check("... en niets ervan in de prompt, met de reden", !pk.includes("Geheim voorstel") && !pk.includes("Beoordeelde hypothese") && pk.includes(NIET_VOOR_KIJKER));
  check("de specialist krijgt ze wel", ps.includes("Geheim voorstel van het bureau") && ps.includes("Beoordeelde hypothese") && alsSpecialist.voorstellen?.aantal === 1, ps.slice(-600));
  check("alleen data van deze klant", !ps.includes("Van een andere klant"));
  check("zonder database: leeg, en voor de viewer nog steeds niets", (await haalKlantContext(null, "k1", { kijker: true })).voorstellen === null);
}

// ── De historie wordt begrensd ────────────────────────────────────────────
//
// De systeemprompt gaat elke beurt volledig mee en is niet in te korten zonder de klant kwijt te
// raken. De gespreksgeschiedenis wél, en dáár zit het groeigedrag: die wordt elke beurt langer.

{
  const berichten = Array.from({ length: MAX_HISTORIE + 12 }, (_, i) => i);
  const kort = begrensHistorie(berichten);
  check("de historie wordt afgekapt", kort.length === MAX_HISTORIE, String(kort.length));
  // De LAATSTE en niet de eerste: een gesprek gaat over waar het nu staat.
  check("de recentste berichten blijven", kort[kort.length - 1] === berichten.length - 1,
    String(kort[kort.length - 1]));
  check("een kort gesprek blijft heel", begrensHistorie([1, 2, 3]).length === 3);
}

// ── Het gebruikersbericht ─────────────────────────────────────────────────
//
// De historie hoort HIER en niet in de systeemprompt. Gemini cachet op een gedeeld promptbegin;
// blijft de systeemprompt tussen twee beurten byte-identiek, dan telt hij de tweede keer tegen een
// kwart. Dat is precies waar de campagnedata in zit, dus dat is de hele korting. Zou de historie
// in de systeemprompt staan, dan verandert het begin elke beurt en vervalt hij bij élk bericht.

{
  const eerste = bouwGebruikersbericht([], "Waarom daalt mijn CTR?");
  check("zonder historie gaat de vraag kaal mee", eerste === "Waarom daalt mijn CTR?", eerste);
}

{
  const bericht = bouwGebruikersbericht(
    [{ rol: "user", inhoud: "Hoe staat merk ervoor?" }, { rol: "assistant", inhoud: "CPA €42." }],
    "En generiek?"
  );
  check("de historie staat erin", /Hoe staat merk ervoor\?/.test(bericht), bericht);
  check("het antwoord ook", /CPA €42\./.test(bericht));
  check("de nieuwe vraag staat achteraan",
    bericht.trimEnd().endsWith("SPECIALIST: En generiek?"), bericht.slice(-60));
}

{
  const lang = Array.from({ length: MAX_HISTORIE + 6 }, (_, i) => ({
    rol: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
    inhoud: `bericht ${i}`,
  }));
  const bericht = bouwGebruikersbericht(lang, "en nu?");
  // Weglaten mag, stilzwijgend weglaten niet: anders verwijst iemand naar iets van tien beurten
  // terug en krijgt hij een antwoord dat doet alsof dat nooit gezegd is.
  check("het afkappen wordt gemeld", /De eerste 6 berichten van dit gesprek zijn niet meegestuurd/.test(bericht),
    bericht.split("\n")[0]);
  check("het oudste bericht is weg", !/bericht 0\b/.test(bericht));
  check("het nieuwste staat er wel in", /bericht 25\b/.test(bericht));
}

// ── Een leesfout is geen "geen data" ─────────────────────────────────────
//
// Review 7 december 2026: `.catch(() => null)` op de blended lezer maakte van een time-out op
// client_settings "geen enkel kanaal met data" en "nog niets gesynchroniseerd". Een fout in
// sop_insights las als "geen bevindingen", een fout in het logboek als "nog geen hypotheses".

async function leesfouten(): Promise<void> {
  const nu = new Date("2026-12-07T09:00:00Z");
  const prompt = async (faal: string[], kijker = false) => {
    const sb = new FakeSupabase();
    sb.seed("sprint_hypotheses", [{ id: "h1", client_id: "k1", hypothesis: "Iets", status: "accepted", created_at: "2026-11-01T08:00:00Z" }]);
    sb.seed("accounts", [{ id: "acc1", client_id: "k1", name: "K", source: "google_ads", external_id: "1", agency_id: "b1" }]);
    for (const t of faal) sb.faalOp(t, "time-out");
    const ctx = await haalKlantContext(sb as unknown as SupabaseClient, "k1", { kijker, vandaag: "2026-12-07", nu });
    return { ctx, prompt: bouwSysteemPrompt({ klantnaam: "K", clientId: "k1", ...ctx }).prompt };
  };

  const settings = await prompt(["client_settings"]);
  check("blended lezer faalt: de fout gaat mee, niet 'geen data'", !!settings.ctx.leesfouten?.maanden, JSON.stringify(settings.ctx.leesfouten));
  check("... de prompt zegt niet 'nog niets gesynchroniseerd' en niet 'geen enkel kanaal'",
    !settings.prompt.includes("nog niets gesynchroniseerd") && !settings.prompt.includes("geen enkel kanaal met data"), settings.prompt.slice(0, 1500));
  check("... maar 'niet te lezen', met de melding", /MAANDCIJFERS PER KANAAL\nNiet te lezen \(.*time-out/.test(settings.prompt) && /GEKOPPELDE KANALEN MET DATA: onbekend\. Niet te lezen/.test(settings.prompt));
  check("... en de campagnes zeggen niet 'geen campagnerijen'", !settings.prompt.includes("Geen campagnerijen") && /CAMPAGNES PER KANAAL\nNiet gelezen/.test(settings.prompt));

  const inzichten = await prompt(["sop_insights"]);
  check("sop_insights faalt: 'niet te lezen', niet 'geen bevindingen'",
    /LAATSTE BEVINDINGEN PER KANAAL\nNiet te lezen \(time-out\)/.test(inzichten.prompt) && !inzichten.prompt.includes("Geen bevindingen uit analyses vastgelegd"));

  const hyp = await prompt(["sprint_hypotheses"]);
  check("het logboek faalt: 'niet te lezen', niet 'nog geen hypotheses'",
    /HYPOTHESE-LOGBOEK\nNiet te lezen \(time-out\)/.test(hyp.prompt) && !hyp.prompt.includes("Nog geen beoordeelde of lopende hypotheses"));
  check("... de voorstellen ook", hyp.prompt.includes("De open voorstellen waren niet te lezen"));
  const hypKijker = await prompt(["sprint_hypotheses"], true);
  check("de viewer: nog steeds 'niet opgenomen', geen leesfout (er is niets gelezen)", hypKijker.prompt.includes(NIET_VOOR_KIJKER) && !/HYPOTHESE-LOGBOEK\nNiet te lezen/.test(hypKijker.prompt));

  const gezond = await prompt([]);
  check("zonder fout: geen 'niet te lezen' en wel 'nog niets gesynchroniseerd' bij een lege klant",
    !gezond.prompt.includes("Niet te lezen (") && gezond.prompt.includes("nog niets gesynchroniseerd"), gezond.prompt.slice(0, 1200));

  const zonderDb = bouwSysteemPrompt({ klantnaam: "K", clientId: "k1", ...(await haalKlantContext(null, "k1", { kijker: false })) }).prompt;
  check("zonder database: 'niet te lezen', niet 'nog niets gesynchroniseerd'", !zonderDb.includes("nog niets gesynchroniseerd") && zonderDb.includes("geen databaseverbinding"));
}

// ── De campagnes per dag, de kanaalcijfers per maand ─────────────────────
{
  const p = bouwSysteemPrompt({
    klantnaam: "K", clientId: "k1", kanalen: ["google"], perKanaal: [{ kanaal: "google", maanden: [{ month: "2026-11-01", kosten: 100, conversies: 4, omzet: 0 }] }],
    venster: { start: "2026-01-01", eind: "2026-12-07" }, campagnes: [{ kanaal: "google", campagnes: [{ naam: "A", kosten: 101, conversies: 5, klikken: 1 }] }],
    bevindingen: [], beurs: "", voorstellen: null, hypotheses: null,
  }).prompt;
  check("het campagneblok zegt dat campagnes per dag en kanaalcijfers per maand tellen", p.includes(CAMPAGNES_TELLING));
}

viewer().then(leesfouten).catch((e) => check("de viewer- en leesfouttest draaien", false, String(e))).finally(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
});
