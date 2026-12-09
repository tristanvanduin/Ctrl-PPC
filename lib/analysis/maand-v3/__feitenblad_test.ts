// Test: het feitenblad van de maandanalyse (lib/analysis/maand-v3/feitenblad.ts en feit-render.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__feitenblad_test.ts
//
// Nep-data in de vorm van de run van 8 december (__lf_vorm.ts). Elke check hoort bij een fout uit de
// foutenlijst (GO4, GO5, GO10) en faalt zonder het blad: het label komt uit de code, één definitie van
// conversieratio, de spreiding over twaalf maanden, de rangorde, en bedragen in de valuta van het account.

import { bouwFeitenblad, plaatsIn, zoekFeiten, type BladFeit, type FeitenBlad } from "./feitenblad";
import { feitRegel, feitregelsVoorStap, ranglijstRegel, renderFeit, vulVerwijzingenIn, vulVerwijzingenInUitvoer, MAX_FEITREGELS_PER_STAP } from "./feit-render";
import { toetsTekst } from "./cijferpoort";
import { feitenbladSectie, FEITENBLAD_INSTRUCTIE } from "@/lib/prompts/monthly-v2";
import { ALFA, BETA, lfInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const blad = bouwFeitenblad(lfInvoer());
// Intl zet een harde spatie tussen teken en bedrag; voor de vergelijking telt die als spatie.
const r = (f: BladFeit, b: FeitenBlad = blad) => renderFeit(f, b).replace(/\u00a0/g, " ");
const een = (b: FeitenBlad, vraag: Parameters<typeof zoekFeiten>[1]): BladFeit => {
  const r = zoekFeiten(b, vraag).filter((f) => vraag.basis !== undefined || !f.basis || vraag.relatie !== "waarde");
  if (r.length !== 1) throw new Error(`verwacht één feit voor ${JSON.stringify(vraag)}, kreeg ${r.length}`);
  return r[0];
};
const acc = { niveau: "account" as const, naam: "account", periode: "2026-11" };

// ── Elk getal een id ─────────────────────────────────────────────────────────

check("elk feit heeft een id", blad.feiten.length > 100 && blad.feiten.every((f) => /^[A-Z]+\d+$/.test(f.id)), String(blad.feiten.length));
check("ids zijn uniek", new Set(blad.feiten.map((f) => f.id)).size === blad.feiten.length);
check("het register van de poort draagt dezelfde objecten (met id)", blad.register.feiten.every((f) => typeof (f as BladFeit).id === "string"));
check("account-ids beginnen met A, campagnes met C", een(blad, { ...acc, metriek: "kosten", relatie: "waarde" }).id.startsWith("A")
  && zoekFeiten(blad, { niveau: "campagne", naam: ALFA, metriek: "cpa", relatie: "waarde", periode: "2026-11" })[0]?.id.startsWith("C"));

// Dezelfde data in een andere volgorde: dezelfde ids (ontwerp 2.9).
const geschud = lfInvoer();
const omgekeerd = bouwFeitenblad({ ...geschud, account: [...geschud.account].reverse(), campagnes: [...geschud.campagnes].reverse(), zoektermen: [...(geschud.zoektermen ?? [])].reverse() });
const sleutel = (f: BladFeit) => `${f.niveau}|${f.naam}|${f.campagne ?? ""}|${f.metriek}|${f.relatie}|${f.periode}|${f.basis ?? ""}|${f.waarde.toFixed(6)}`;
const idsA = new Map(blad.feiten.map((f) => [sleutel(f), f.id]));
check("ids stabiel bij een andere rijvolgorde", omgekeerd.feiten.every((f) => idsA.get(sleutel(f)) === f.id));

// ── Maand op maand en jaar op jaar, met het juiste label ─────────────────────

const roasMom = een(blad, { ...acc, metriek: "roas", relatie: "mom" });
check("ROAS maand op maand exact -95,68% (#29: niet -95,7, -95,82 en -95,8 door elkaar)", Math.abs(roasMom.waarde + 95.68) < 0.01, String(roasMom.waarde));
check("ingevuld met het label uit de code", r(roasMom, blad) === "-95,7% maand op maand", r(roasMom, blad));
const waardeYoy = een(blad, { ...acc, metriek: "waarde", relatie: "yoy" });
check("conversiewaarde jaar op jaar -57,1%", r(waardeYoy, blad) === "-57,1% jaar op jaar", r(waardeYoy, blad));
check("YoY uit de maandreeks (november 2025 in ads_account_monthly)", waardeYoy.basis === "2025-11");
const cpcMom = een(blad, { ...acc, metriek: "cpc", relatie: "mom" });
check("CPC maand op maand +23,6% (#29: niet 23,4)", r(cpcMom, blad) === "+23,6% maand op maand", r(cpcMom, blad));

// ── Eén conversieratio (#23) ─────────────────────────────────────────────────

const cvrMom = een(blad, { ...acc, metriek: "cvr", relatie: "mom" });
check("conversieratio maand op maand +40,0% (conversies/klikken)", Math.abs(cvrMom.waarde - 40.02) < 0.05, String(cvrMom.waarde));
check("de opgeslagen ratio van Google (+43,1%) staat NIET op het blad", !blad.feiten.some((f) => f.metriek === "cvr" && Math.abs(f.waarde - 43.06) < 0.1));

// ── Afstand tot het gemiddelde (jury e) ──────────────────────────────────────

const cpaAlfa = een(blad, { niveau: "campagne", naam: ALFA, campagne: null, metriek: "cpa", relatie: "mom", periode: "2026-11" });
const cpaAlfaVsAccount = een(blad, { niveau: "campagne", naam: ALFA, campagne: null, metriek: "cpa", relatie: "vs_gemiddelde", periode: "2026-11", basis: "account" });
check("Alfa: CPA maand op maand -31,4%", r(cpaAlfa, blad) === "-31,4% maand op maand", r(cpaAlfa, blad));
check("Alfa: CPA tegen het account +86,0%, met dat label", r(cpaAlfaVsAccount, blad) === "+86,0% tegen het accountgemiddelde", r(cpaAlfaVsAccount, blad));
const aandeel = een(blad, { niveau: "campagne", naam: ALFA, campagne: null, metriek: "kosten", relatie: "aandeel", periode: "2026-11", basis: "account" });
check("aandeel van de kosten van het account", r(aandeel, blad) === "25,8% van de kosten van het account", r(aandeel, blad));

// ── Waarde per conversie en de spreiding over twaalf maanden (GO6, #56) ─────

const wpc = een(blad, { ...acc, metriek: "aov", relatie: "waarde" });
check("waarde per conversie november 47,91", Math.abs(wpc.waarde - 47.907) < 0.01, String(wpc.waarde));
const sp = blad.spreiding.find((s) => s.metriek === "aov");
check("spreiding van de waarde per conversie bestaat", !!sp);
if (sp) {
  check("laagste 8,50 (december 2025)", Math.abs(blad.perId.get(sp.laagsteId)!.waarde - 8.5) < 0.001);
  check("hoogste 1.255,95 (oktober 2026)", Math.abs(blad.perId.get(sp.hoogsteId)!.waarde - 1255.97) < 0.05, String(blad.perId.get(sp.hoogsteId)!.waarde));
  check("mediaan 105", Math.abs(blad.perId.get(sp.mediaanId)!.waarde - 105) < 0.001);
  check("november op plaats 3 van 12 (van laag naar hoog)", sp.plaats === 3 && sp.van === 12, `${sp.plaats}/${sp.van}`);
  const afstand = blad.perId.get(sp.afstandId!)!;
  check("afstand tot de mediaan als eigen feit, met dat label", r(afstand, blad) === "-54,4% tegen de mediaan van 12 maanden", r(afstand, blad));
  check("en het venster zonder maandnamen (de poort leest het als 12 maanden)", r(blad.perId.get(sp.laagsteId)!, blad) === "US$ 8,50 (laagste maand van de 12)", r(blad.perId.get(sp.laagsteId)!, blad));
}
// Review B1: de plaats en de maanden van de laagste en de hoogste komen bij het model (via een P-token).
if (sp) {
  const plaats = blad.periodes.find((p) => p.id === sp.plaatsId);
  check("de plaats van de focusmaand als P-token, met de maanden van de laagste en de hoogste", !!plaats
    && plaats.tekst.includes("plaats 3 van 12") && plaats.tekst.includes("december 2025") && plaats.tekst.includes("oktober 2026"), plaats?.tekst);
  check("en het P-token staat in de prompt van stap 1", feitregelsVoorStap(blad, 1).some((x) => x.startsWith(`{${sp.plaatsId}} plaats 3 van 12`)));
  const regel = feitRegel(blad.perId.get(sp.laagsteId)!, blad).replace(/\u00a0/g, " ");
  check("de promptregel van de laagste noemt de maand en het P-token", regel.includes("(in december 2025; plaats van november 2026: {" + sp.plaatsId + "})"), regel);
  const ingevuld = vulVerwijzingenIn(`De waarde per conversie van het account stond op {${sp.plaatsId}}.`, blad).tekst;
  check("ingevuld gaat het P-token door de poort", toetsTekst(ingevuld, blad).zinnen[0]?.uitkomst === "goed", ingevuld);
}
const som12 = zoekFeiten(blad, { ...acc, periode: "2025-12..2026-11", metriek: "kosten", relatie: "waarde", basis: "som van 12 maanden" });
check("som over precies twaalf maanden", som12.length === 1 && Math.abs(som12[0].waarde - 319975.55) < 0.01, String(som12[0]?.waarde));

// ── Rangorde (jury f) ────────────────────────────────────────────────────────

const zonder = blad.lijsten.find((l) => l.niveau === "zoekterm" && l.zonderConversies);
check("ranglijst zoektermen zonder conversies op kosten", !!zonder && zonder.leden[0].naam === "alpha leather sofa", zonder?.leden.map((l) => l.naam).join(", "));
check("de term van 339,72 staat op plaats 6", !!zonder && plaatsIn(zonder, "zeta leather sectional") === 6);
check("een term met conversies staat niet in die lijst", !!zonder && plaatsIn(zonder, "kappa sectional sale") === null);
const opKosten = blad.lijsten.find((l) => l.niveau === "campagne" && l.metriek === "kosten");
check("campagnes op kosten: Overig, Alfa, Gamma", opKosten?.leden.slice(0, 3).map((l) => l.naam).join("|") === `Campagne Overig|${ALFA}|Shopping Gamma`, opKosten?.leden.map((l) => l.naam).join("|"));
check("zoektermen hebben geen conversiewaarde in de bron: geen ROAS-feit per term", !blad.feiten.some((f) => f.niveau === "zoekterm" && (f.metriek === "roas" || f.metriek === "waarde")));

// Review B1: een advertentiegroep hoort bij zijn campagne; twee groepen met dezelfde naam zijn twee leden.
const metGroepen = bouwFeitenblad(lfInvoer({ advertentiegroepen: [
  { month: "2026-11-01", campaign_name: ALFA, ad_group_name: "Banken", cost: 400, conversions: 1, conversions_value: 10, clicks: 10, impressions: 100 },
  { month: "2026-11-01", campaign_name: BETA, ad_group_name: "Banken", cost: 300, conversions: 1, conversions_value: 10, clicks: 10, impressions: 100 },
  { month: "2026-11-01", campaign_name: BETA, ad_group_name: "Stoelen", cost: 500, conversions: 1, conversions_value: 10, clicks: 10, impressions: 100 },
] }));
const agLijst = metGroepen.lijsten.find((l) => l.niveau === "advertentiegroep");
check("advertentiegroepen op kosten per (campagne, naam): Stoelen 500 vóór Banken 400 en Banken 300", agLijst?.leden.map((l) => `${l.naam}@${l.campagne}:${l.waarde}`).join("|") === `Stoelen@${BETA}:500|Banken@${ALFA}:400|Banken@${BETA}:300`, agLijst?.leden.map((l) => `${l.naam}@${l.campagne}:${l.waarde}`).join("|"));
check("en de promptregel noemt de campagne", !!agLijst && ranglijstRegel(agLijst, metGroepen).includes(`"Banken" (in "${ALFA}")`));

// ── Invarianten (review R14) ─────────────────────────────────────────────────

check("de nep-data is consistent: geen inconsistenties", blad.inconsistenties.length === 0, blad.inconsistenties.join("; "));
// Een campagnerij die ontbreekt (een campagnetabel die op het plafond stopte): de som klopt niet meer.
const zonderGamma = lfInvoer();
const kapot = bouwFeitenblad({ ...zonderGamma, campagnes: zonderGamma.campagnes.filter((c) => !(c.campaign_name === "Shopping Gamma" && String(c.month).startsWith("2026-11"))) });
check("een ontbrekende campagnerij laat de invariant afgaan", kapot.inconsistenties.some((i) => /november 2026: kosten van de campagnes/.test(i)), kapot.inconsistenties.join("; "));
check("als B-feit met status inconsistent, en in de prompt", kapot.bronnen.some((b) => b.status === "inconsistent") && feitregelsVoorStap(kapot, 1).some((x) => /^\{B\d+\} inconsistent: /.test(x)));
// Een campagne zonder type is geen schending (die telt bij de types op), een dubbeltelling wel.
const zonderType = lfInvoer();
const zt = bouwFeitenblad({ ...zonderType, campagnes: zonderType.campagnes.map((c) => (c.campaign_name === "Campagne Overig" ? { ...c, campaign_type: null } : c)) });
check("een campagne zonder type: geen schending", zt.inconsistenties.length === 0, zt.inconsistenties.join("; "));
const dubbel = bouwFeitenblad({ ...zonderType, campagnes: [...zonderType.campagnes, zonderType.campagnes[0]] });
check("een dubbel geladen campagnerij: schending", dubbel.inconsistenties.length > 0);

// ── Afgekapte bronnen (review B1, GO4 #21, #59, #86) ─────────────────────────

const afgekapt = bouwFeitenblad(lfInvoer({ afgekapt: { zoekterm: { bron: "ads_search_terms_monthly", geladen: 20000, limiet: 20000 } } }));
check("elk feit van een afgekapt niveau heeft status afgekapt", afgekapt.feiten.filter((f) => f.niveau === "zoekterm").every((f) => f.status === "afgekapt")
  && afgekapt.feiten.some((f) => f.niveau === "zoekterm") && !afgekapt.feiten.some((f) => f.niveau !== "zoekterm" && f.status === "afgekapt"));
check("geen ranglijst over een afgekapt niveau (geen 'hoogste' uit een deel)", !afgekapt.lijsten.some((l) => l.niveau === "zoekterm"));
check("een B-feit in de prompt", feitregelsVoorStap(afgekapt, 7).some((x) => /^\{B1\} ads_search_terms_monthly: afgekapt, 20000 rijen geladen/.test(x)), feitregelsVoorStap(afgekapt, 7).filter((x) => x.startsWith("{B")).join(" | "));
const zt7 = afgekapt.feiten.find((f) => f.niveau === "zoekterm" && f.metriek === "kosten" && f.relatie === "waarde")!;
check("de promptregel zegt [afgekapt]", feitRegel(zt7, afgekapt).includes("[afgekapt: ads_search_terms_monthly niet volledig geladen]"), feitRegel(zt7, afgekapt));

// ── Getallen uit de tabellen van de route (review B1) ────────────────────────

const metReeks = bouwFeitenblad(lfInvoer({
  maandreeks: { spreiding: { waarde: { laagste: 1020, mediaan: 11000, hoogste: 87691.6, maanden: 12 }, waardePerConversie: null, roas: null } },
  biedstrategieen: [{ naam: ALFA, type: "SEARCH", strategie: "doel_cpa", strategieRuw: "TARGET_CPA", doel: 120, dagbudget: 250, status: "ENABLED", actief: true, budgetverlies: null }],
}));
const reeksLaag = metReeks.feiten.find((f) => f.basis === "laagste van de 12 maanden ervoor" && f.metriek === "waarde");
check("de spreiding van de maandreeks (12 maanden VÓÓR de focusmaand) staat op het blad", !!reeksLaag && reeksLaag.periode === "2025-11..2026-10" && reeksLaag.waarde === 1020, `${reeksLaag?.periode} ${reeksLaag?.waarde}`);
check("met dat venster als toegestane periode", metReeks.register.vrijePeriodes.has("2025-11..2026-10"));
check("het doel en het dagbudget uit de biedstrategietabel", metReeks.feiten.some((f) => f.niveau === "campagne" && f.naam === ALFA && f.metriek === "cpa" && f.waarde === 120)
  && metReeks.feiten.some((f) => f.naam === ALFA && f.metriek === "budget" && f.waarde === 250));
check("de doel-CPA van de biedstrategie gaat door de poort", toetsTekst(`${ALFA} heeft een doel-CPA van US$ 120,00.`, metReeks).zinnen[0]?.uitkomst === "goed");

// ── Vertoningsaandeel en matchtypes ──────────────────────────────────────────

const isMom = zoekFeiten(blad, { niveau: "campagne", naam: BETA, campagne: null, metriek: "is", relatie: "mom", periode: "2026-11" });
check("IS van Beta steeg maand op maand (#14, #22, #78)", isMom.length === 1 && isMom[0].waarde > 30, String(isMom[0]?.waarde));
const ctrVerschil = zoekFeiten(blad, { niveau: "zoekwoordtype", naam: "EXACT", metriek: "ctr", relatie: "verschil", periode: "2026-11" });
check("EXACT tegen PHRASE: CTR +22,7% (#21: niet 5,2%)", ctrVerschil.length === 1 && r(ctrVerschil[0], blad) === "+22,7% tegenover PHRASE", ctrVerschil.map((f) => r(f, blad)).join(" | "));
const vertVerschil = zoekFeiten(blad, { niveau: "zoekwoordtype", naam: "EXACT", metriek: "vertoningen", relatie: "verschil", periode: "2026-11" });
check("EXACT tegen PHRASE: 69% MEER vertoningen (#77: niet 42% minder)", vertVerschil.length === 1 && Math.abs(vertVerschil[0].waarde - 68.96) < 0.05, String(vertVerschil[0]?.waarde));

// ── Valuta (lib/format/bedrag.ts) ────────────────────────────────────────────

const kosten = een(blad, { ...acc, metriek: "kosten", relatie: "waarde" });
check("bedrag in de valuta van het account (USD)", r(kosten, blad) === "US$ 28.758,10", r(kosten, blad));
const zonderValuta = bouwFeitenblad(lfInvoer({ valuta: null }));
check("onbekende valuta: geen teken", r(een(zonderValuta, { ...acc, metriek: "kosten", relatie: "waarde" }), zonderValuta) === "28.758,10");
const vorigJaar = een(blad, { ...acc, periode: "2025-11", metriek: "waarde", relatie: "waarde" });
check("een maand buiten de focus met jaartal", r(vorigJaar, blad) === "US$ 8.990,97 (november 2025)", r(vorigJaar, blad));

// ── Verwijzingen ─────────────────────────────────────────────────────────────

const ingevuld = vulVerwijzingenIn(`De CPA van ${ALFA} daalde {${cpaAlfa.id}} en ligt {${cpaAlfaVsAccount.id}}; kosten {${kosten.id}:waarde} in {P1}.`, blad);
check("verwijzing ingevuld met getal en label", ingevuld.tekst.replace(/\u00a0/g, " ") === `De CPA van ${ALFA} daalde -31,4% maand op maand en ligt +86,0% tegen het accountgemiddelde; kosten US$ 28.758,10 in november 2026.`, ingevuld.tekst);
const onbekend = vulVerwijzingenIn("De ROAS was {A99999}.", blad);
check("een onbekend id blijft staan en wordt gemeld (niet stil weggelaten)", onbekend.tekst === "De ROAS was {A99999}." && onbekend.onbekend[0] === "A99999");
const json = vulVerwijzingenInUitvoer(JSON.stringify({ narrative: `Kosten {${kosten.id}}.` }), bouwFeitenblad(lfInvoer({ campagnes: [{ month: "2026-11-01", campaign_name: 'Merk "Alfa"', cost: 10, conversions: 1, conversions_value: 1, clicks: 1, impressions: 1 }] })));
check("ingevuld in ruwe JSON blijft geldige JSON", (() => { try { JSON.parse(json); return true; } catch { return false; } })(), json);

// ── De promptregels per stap ─────────────────────────────────────────────────

const stap1 = feitregelsVoorStap(blad, 1);
check("stap 1 krijgt de periodes, het account, de types en de campagnes", stap1[0] === "{P1} november 2026" && stap1.some((r) => r.includes(`campagne "${ALFA}"`)) && stap1.some((r) => r.includes("campagnetype \"SEARCH\"")));
check("de regel noemt de vergelijking voluit", stap1.some((r) => r.startsWith(`{${cpaAlfa.id}} CPA · campagne "${ALFA}" · november 2026 t.o.v. oktober 2026 (maand op maand): -31,4%`)), stap1.find((r) => r.startsWith(`{${cpaAlfa.id}}`)));
check("hooguit het maximum aan feitregels", stap1.length <= MAX_FEITREGELS_PER_STAP + blad.periodes.length + blad.bronnen.length + blad.lijsten.length, String(stap1.length));
const stap7 = feitregelsVoorStap(blad, 7);
check("stap 7 krijgt de matchtypes en de zoektermlijst", stap7.some((r) => r.includes('matchtype "EXACT"')) && stap7.some((r) => r.includes("zoektermen zonder conversies")));
check("stap 10 krijgt de apparaten", feitregelsVoorStap(blad, 10).some((r) => r.includes('apparaat "MOBILE"')));
const sectie = feitenbladSectie(stap1);
check("de promptsectie: de regels en de instructie", sectie.startsWith(FEITENBLAD_INSTRUCTIE) && sectie.includes(stap1[1]));
check("zonder feiten geen sectie (het bericht blijft zoals het was)", feitenbladSectie([]) === "");

// ── Doelen ───────────────────────────────────────────────────────────────────

const metDoel = bouwFeitenblad(lfInvoer({ doelen: { cpa: 300 } }));
const doelAfstand = zoekFeiten(metDoel, { ...acc, metriek: "cpa", relatie: "doel" });
check("een ingesteld doel en de afstand ertoe", doelAfstand.length === 1 && r(doelAfstand[0], metDoel) === "+18,9% tegen het ingestelde doel", doelAfstand.map((f) => r(f, metDoel)).join(" | "));
check("geen doel zonder ingesteld doel (#31: geen prognose als target)", !blad.feiten.some((f) => f.relatie === "doel"));

console.log(`feitenblad: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
