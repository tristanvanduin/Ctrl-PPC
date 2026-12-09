// De DETECTOREN VAN BLOK C-c: wat de specialist van de gouden standaard (een meubelwebshop, dure producten,
// orderwaarde rond 5k) zag en wij niet, omdat de data ontbrak of verkeerd binnenkwam.
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
//   productdata   C5, S-01, R14   De productsync gaf 0 rijen en meldde dat als "geslaagd"; de maandanalyse van
//                                 8 december maakte er "herstel de Merchant Center-koppeling" van (T06). Nu:
//                                 Shopping draaide en het productniveau is NIET OPGEHAALD, met de feedvragen
//                                 (GTIN en MPN, custom labels, producten buiten campagnes) als vraag; geen
//                                 conclusie over de feed of de koppeling. Met productrijen: de dekking van de
//                                 custom labels, en bucketing als kans (K1, K3).
//   bieden        C6b, A-06, P3   "Te weinig conversiedata voor slim bieden" (zijn derde probleem, T04). De lat
//                                 is dertig conversies per campagne per maand (antwoord van de specialist,
//                                 9 december, bindend); een groot deel van de campagnes eronder over meerdere
//                                 maanden is het signaal. Ook bij handmatige CPC: daar is de vraag of de
//                                 overstap haalbaar is, en "handmatige CPC is verouderd" geen oordeel.
//   conversieacties (C6a, R11)    Geen eigen diagnose: de meetdiagnose (diagnoseMeting in diagnose.ts) noemt
//                                 de acties bij naam als de sync ze heeft (migratie 127): type, primair, waarde,
//                                 telling, nieuw, en het aandeel in de conversies en de waarde. De
//                                 trackingstatus ("verkeerd ingesteld", de melding die de specialist bij twee
//                                 primaire aankoopacties zag) geeft de API niet: dat blijft een vaste vraag,
//                                 nooit een aanname.
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__blok_c_data_test.ts en __gouden_lf_test.ts.

import type { CampagneStrategie, Strategiesoort } from "@/lib/analysis/actiepoort";
import { opsomming } from "@/lib/util/tekst";
import { BASIS_CA_CONVERSIES, BASIS_CA_WAARDE, BASIS_LABEL_DEKKING, BASIS_STRUCTUUR, structuurVenster } from "./diagnose-feiten";
import type { Diagnose, KandidaatActie } from "./diagnose-types";
import { DREMPELS } from "./drempels";
import { maandTekst, type BladFeit, type FeitenBlad } from "./feitenblad";

type Concept = Omit<Diagnose, "id">;
type Rij = Record<string, unknown>;

const v = (f: BladFeit | null | undefined) => (f ? `{${f.id}}` : "");
const ids = (...f: Array<BladFeit | null | undefined>): string[] => f.filter((x): x is BladFeit => !!x).map((x) => x.id);
const q = (naam: string) => `"${naam}"`;
const geenGevolgen = (): Concept["gevolgen"] => ({ verboden: [], verplicht: [], vragen: [], kandidaatActies: [] });

// ── C6a: de conversieacties ──────────────────────────────────────────────────

/** Een conversieactie zoals de meetdiagnose hem leest (uit ads_conversion_actions, migratie 127). */
export interface Conversieactie {
  naam: string;
  /** In woorden: "GA4-import", "Google-tag op de website", "telefoon", "import (offline)", ... */
  soort: string;
  primair: boolean;
  /** Telt mee in de kolom Conversies (include_in_conversions_metric); null: onbekend. */
  inConversies: boolean | null;
  actief: boolean;
  /** "vast", "dynamisch" of "geen" (vaste waarde 0); null: onbekend. */
  waarde: "vast" | "dynamisch" | "geen" | null;
  /** "één per klik" of "elke conversie"; null: onbekend. */
  telling: string | null;
  /** Na de eerste sync voor het eerst gezien (CONVERSIEACTIE_NIEUW_MARGE_DAGEN). */
  nieuw: boolean;
}

/**
 * Een actie heet NIEUW als de sync hem pas zag na de eerste dag waarop hij acties zag, plus deze marge: de
 * eerste sync legt de basis (alle acties van toen staan er dan op dezelfde dag), en een eerste sync kan over
 * twee runs lopen. Zo is "form send verscheen op 1 december" te zien, zonder dat bij de eerste sync elke
 * actie "nieuw" heet. Praktijk.
 */
export const CONVERSIEACTIE_NIEUW_MARGE_DAGEN = 2;

/** Het type van Google (conversion_action.type, v23 ConversionActionType) in woorden. */
export function actieSoort(type: string | null | undefined): string {
  const t = String(type ?? "").toUpperCase();
  if (t.startsWith("GOOGLE_ANALYTICS_4")) return "GA4-import";
  if (t.startsWith("UNIVERSAL_ANALYTICS")) return "Universal Analytics-import (bestaat niet meer)";
  if (t === "WEBPAGE" || t === "WEBPAGE_CODELESS") return "Google-tag op de website";
  if (/CALL/.test(t)) return "telefoon";
  if (/^UPLOAD|SALESFORCE|STORE_SALES|^FLOODLIGHT/.test(t)) return "import (offline of extern)";
  if (/^ANDROID|^FIREBASE|^THIRD_PARTY_APP|^APP/.test(t)) return "app";
  return t ? t.toLowerCase().replace(/_/g, " ") : "onbekend type";
}

const waar = (x: unknown): boolean | null => (x === null || x === undefined ? null : x === true || String(x).toLowerCase() === "true");

/** Van de rijen van ads_conversion_actions naar Conversieactie; verwijderde acties vallen weg. */
export function conversieactiesUitRijen(rijen: readonly Rij[]): Conversieactie[] {
  const gezien = rijen.map((r) => Date.parse(String(r.first_seen_at ?? ""))).filter((t) => Number.isFinite(t));
  const basis = gezien.length > 0 ? Math.min(...gezien) : null;
  return rijen
    .filter((r) => String(r.status ?? "").toUpperCase() !== "REMOVED" && String(r.name ?? "").trim() !== "")
    .map((r) => {
      const vast = waar(r.always_use_default_value);
      const standaard = r.default_value === null || r.default_value === undefined || r.default_value === "" ? null : Number(r.default_value);
      const waarde: Conversieactie["waarde"] = vast === null ? null : vast ? (standaard !== null && standaard > 0 ? "vast" : "geen") : "dynamisch";
      const telling = String(r.counting_type ?? "").toUpperCase();
      const eerst = Date.parse(String(r.first_seen_at ?? ""));
      return {
        naam: String(r.name).trim(),
        soort: actieSoort(String(r.type ?? "")),
        primair: waar(r.primary_for_goal) === true,
        inConversies: waar(r.include_in_conversions_metric),
        actief: String(r.status ?? "").toUpperCase() === "ENABLED",
        waarde,
        telling: telling === "ONE_PER_CLICK" ? "één per klik" : telling === "MANY_PER_CLICK" ? "elke conversie" : null,
        nieuw: basis !== null && Number.isFinite(eerst) && eerst > basis + CONVERSIEACTIE_NIEUW_MARGE_DAGEN * 86_400_000,
      };
    });
}

const WAARDE_TEKST: Record<NonNullable<Conversieactie["waarde"]>, string> = { vast: "vaste waarde", dynamisch: "dynamische waarde", geen: "zonder waarde" };

/** "Telefoonverkoop" (telefoon, vaste waarde, elke conversie), nieuw */
function actieTekst(a: Conversieactie): string {
  const delen = [a.soort, a.waarde ? WAARDE_TEKST[a.waarde] : "", a.telling ?? ""].filter(Boolean);
  return `${q(a.naam)} (${delen.join(", ")})${a.nieuw ? ", nieuw sinds de eerste sync" : ""}`;
}

/** De vaste meetvraag als de acties bekend zijn: de trackingstatus geeft de API niet (antwoord van de specialist, punt 1). */
export function vraagVerkeerdIngesteld(primair: readonly string[], buitenWebsite: string): string {
  const namen = primair.length > 0 ? ` (${opsomming(primair.slice(0, 4).map(q))})` : "";
  return `Staat een van de primaire conversieacties${namen} in Google Ads op "verkeerd ingesteld" of met een andere melding? Die status geeft de API niet door. En komen verkopen die buiten de website worden afgerond (${buitenWebsite}) terug in Google?`;
}

export interface ActieDeel {
  /** Een zin voor de toelichting van de meetdiagnose, met verwijzingen ({CA1}); leeg als er niets te zeggen is. */
  tekst: string;
  bewijs: string[];
  /** De namen van de actieve primaire acties die meetellen. */
  primair: string[];
  /** Actieve primaire acties zonder waarde: die tellen mee in Conversies en drukken de waarde per conversie. */
  zonderWaarde: string[];
  nieuw: string[];
}

/**
 * Het deel van de meetdiagnose over de acties: welke primair meetellen (met type, waarde en telling), welke
 * nieuw zijn, welke zonder waarde meetellen, en uit welke actie de conversies en de waarde kwamen (de
 * feiten van diagnose-feiten.ts, BASIS_CA_*). Null als de acties niet gesynct zijn.
 */
export function conversieactieDeel(blad: FeitenBlad, acties: readonly Conversieactie[] | null | undefined): ActieDeel | null {
  if (!acties || acties.length === 0) return null;
  const meetellend = acties.filter((a) => a.actief && a.primair && a.inConversies !== false);
  const zonderWaarde = meetellend.filter((a) => a.waarde === "geen").map((a) => a.naam);
  const nieuw = acties.filter((a) => a.actief && a.nieuw).map((a) => a.naam);
  const feit = (basis: string, periode: string) => blad.feiten.filter((f) => f.niveau === "conversieactie" && f.basis === basis && f.periode === periode).sort((a, b) => b.waarde - a.waarde);
  const twaalf = blad.feiten.find((f) => f.niveau === "conversieactie" && f.basis === BASIS_CA_WAARDE && f.periode.includes(".."))?.periode ?? null;
  const convFocus = feit(BASIS_CA_CONVERSIES, blad.focusMaand)[0] ?? null;
  const waardeFocus = feit(BASIS_CA_WAARDE, blad.focusMaand)[0] ?? null;
  const waardeTwaalf = twaalf ? feit(BASIS_CA_WAARDE, twaalf)[0] ?? null : null;
  const zinnen = [
    meetellend.length > 0 ? `Primair in de kolom Conversies: ${meetellend.slice(0, 5).map(actieTekst).join(", ")}` : "Geen actieve primaire conversieactie die in de kolom Conversies meetelt",
    convFocus ? `in ${maandTekst(blad.focusMaand)} kwam ${v(convFocus)} van de conversies uit ${q(convFocus.naam)}` : "",
    waardeFocus ? `${v(waardeFocus)} van de conversiewaarde uit ${q(waardeFocus.naam)}` : "",
    waardeTwaalf ? `over twaalf maanden ${v(waardeTwaalf)} van de waarde uit ${q(waardeTwaalf.naam)}` : "",
    zonderWaarde.length > 0 ? `zonder waarde, maar wel meetellend: ${zonderWaarde.map(q).join(", ")} (drukt de waarde per conversie)` : "",
    nieuw.length > 0 ? `nieuw sinds de eerste sync: ${nieuw.map(q).join(", ")}` : "",
  ].filter(Boolean);
  return {
    tekst: `${zinnen.join("; ")}.`,
    bewijs: ids(convFocus, waardeFocus, waardeTwaalf),
    primair: meetellend.map((a) => a.naam),
    zonderWaarde,
    nieuw,
  };
}

// ── C5: productdata (S-01) en de feed ───────────────────────────────────────

/** Wat de route weet van de productdata: de Shopping-productrijen van de geladen maanden, en of de sync ze niet kon ophalen. */
export interface ProductdataStand {
  /** Productrijen van Shopping-campagnes in de geladen maanden (ads_product_performance_monthly). */
  shoppingRijen: number;
  /** De sync meldde "ophalen mislukt" voor de productdata (ads_dimension_availability.notes). */
  mislukt: boolean;
}

export const FEEDVRAAG_ATTRIBUTEN = "Staan GTIN of MPN en custom labels (bijvoorbeeld marge, prijsklasse of bestseller) in de productfeed? Wij lezen Merchant Center niet, en GTIN en MPN zitten niet in de data van Google Ads.";
export const FEEDVRAAG_BUITEN = "Zitten alle producten uit de feed in een Shopping-campagne, of vallen er producten buiten? Dat is in onze data niet te zien.";
export const PRODUCTDATA_OBJECT = "Productfeed (custom labels)";

/**
 * C5 (S-01, R14, T06). Alleen bij Shopping (de Performance Max-productgroepen komen uit een andere view).
 *   - Geen Shopping-productrijen: NIET BEOORDEELD, "productniveau niet opgehaald", met de reden (de sync
 *     mislukte, of leverde niets) en de feedvragen. Verbod geen_feedconclusie_zonder_productdata: de
 *     diagnosepoort haalt "herstel de Merchant Center-koppeling" en "er is geen feed" weg.
 *   - Wel productrijen: de dekking van de custom labels (BASIS_LABEL_DEKKING). Onder
 *     DREMPELS.customLabelsMinDekking is bucketing een kans (laag feed): producten op prestatie indelen,
 *     producten zonder verkoop naar een eigen bucket, niet verwijderen. GTIN, MPN en producten buiten
 *     campagnes blijven een vraag.
 * Null zonder Shopping of als de route de stand niet meegaf.
 */
export function diagnoseProductdata(blad: FeitenBlad, type: { shopping: boolean } | null, stand: ProductdataStand | null | undefined, opts: { metingRood: boolean; wanneer: string }): Concept | null {
  if (!type?.shopping || !stand) return null;
  const shoppingAandeel = blad.feiten.find((f) => f.niveau === "campagnetype" && f.naam.toUpperCase() === "SHOPPING" && f.metriek === "kosten" && f.relatie === "aandeel" && f.basis === "account" && f.periode === blad.focusMaand) ?? null;
  const labels = blad.feiten.find((f) => f.niveau === "account" && f.basis === BASIS_LABEL_DEKKING) ?? null;
  if (stand.shoppingRijen === 0) {
    const reden = `Shopping draaide${shoppingAandeel ? ` (${v(shoppingAandeel)} van de kosten)` : ""}, maar ${stand.mislukt ? "het ophalen van de productdata mislukte in onze sync" : "onze sync leverde geen productrijen"}. Dit is een datagat aan onze kant, geen fout in het account of de feed: custom labels, producttypes en productprestaties zijn niet bekeken.`;
    return {
      regel: "S-01", detector: "productdata", uitkomst: "niet_beoordeeld", label: "productniveau niet opgehaald",
      toelichting: reden, bewijs: ids(shoppingAandeel), zekerheid: "hoog", redenNietBeoordeeld: reden,
      gevolgen: { ...geenGevolgen(), verboden: ["geen_feedconclusie_zonder_productdata"], vragen: [FEEDVRAAG_ATTRIBUTEN, FEEDVRAAG_BUITEN] },
    };
  }
  const vragen = [labels ? FEEDVRAAG_ATTRIBUTEN.replace(" en custom labels (bijvoorbeeld marge, prijsklasse of bestseller)", "") : FEEDVRAAG_ATTRIBUTEN, FEEDVRAAG_BUITEN];
  if (!labels || labels.waarde >= DREMPELS.customLabelsMinDekking) {
    return {
      regel: "S-01", detector: "productdata", uitkomst: "groen",
      label: labels ? "productniveau opgehaald; custom labels in gebruik" : "productniveau opgehaald; custom labels niet te zien",
      toelichting: labels ? `${v(labels)} van de kosten van de Shopping-producten zit op producten met een custom label. Welke indeling de labels maken, is een vraag.` : "Er zijn productrijen, maar de custom labels zijn niet geladen.",
      bewijs: ids(labels, shoppingAandeel), zekerheid: "middel", gevolgen: { ...geenGevolgen(), vragen },
    };
  }
  const kandidaat: KandidaatActie = {
    object: PRODUCTDATA_OBJECT,
    ingreep: "Producten indelen met custom labels op prestatie (bijvoorbeeld sterk, gemiddeld, zwak, zonder verkoop) en per groep bieden of budgetteren; producten zonder verkoop naar een eigen groep met een laag bod, niet verwijderen",
    waarom: "De meeste productkosten zitten op producten zonder custom label: wat goed verkoopt en wat niet, krijgt hetzelfde bod",
    verwachtEffect: "Meer budget naar producten die verkopen, minder naar wat niet verkoopt; geen bedrag te noemen",
    risico: "Middel: een indeling op prestatie leest de kolom Conversies; met een onbetrouwbare meting delen we op de verkeerde conversies in",
    wanneer: opts.metingRood ? "na de meetfix; de labels zelf kunnen nu al in de feed" : opts.wanneer,
    laag: "feed",
    waaromNuZo: "Onbekend: waarom er (vrijwel) geen custom labels in de feed staan; zie de vraag over de feed",
    conflicten: [
      "Een nieuwe productindeling in de Shopping-campagnes zet de biedhistorie per productgroep op nul: niet tegelijk met andere wijzigingen in die campagnes",
      ...(opts.metingRood ? ["Botst met de meetfix: een indeling op prestatie leest de kolom Conversies"] : []),
    ],
    bijSucces: "Een feed die zichzelf op prestatie indeelt, zodat budget naar de producten gaat die verkopen",
    bijMislukking: "De oude productgroepen terugzetten; de labels in de feed kunnen blijven staan, de schade is een periode met minder gericht bieden",
    bewijs: ids(labels, shoppingAandeel),
    wie: "Bureau, met de klant",
  };
  return {
    regel: "S-01", detector: "productdata", uitkomst: "oranje", label: "kans: producten indelen met custom labels (bucketing op prestatie)",
    toelichting: `Maar ${v(labels)} van de kosten van de Shopping-producten zit op producten met een custom label: de feed is niet op prestatie of marge ingedeeld.`,
    bewijs: ids(labels, shoppingAandeel), zekerheid: "middel",
    gevolgen: { ...geenGevolgen(), vragen, kandidaatActies: [kandidaat] },
  };
}

// ── C6b: te weinig conversiedata voor slim bieden ───────────────────────────

const SLIM: ReadonlySet<Strategiesoort> = new Set<Strategiesoort>(["max_conversies", "max_conversiewaarde", "doel_cpa", "doel_roas"]);
const HANDMATIG: ReadonlySet<Strategiesoort> = new Set<Strategiesoort>(["handmatig", "max_klikken"]);

/**
 * C6b (A-06; gouden standaard P3, antwoord van de specialist van 9 december, bindend). Per campagne die het
 * structuurvenster draaide (dezelfde feiten als C1: BASIS_STRUCTUUR, conversies over vijf volle maanden; met
 * minstens DREMPELS.structuurMinAandeelKosten van de kosten over het venster, zodat een catch-campagne van
 * centen niet meetelt) het gemiddelde per maand MET KOSTEN, tegen de lat van
 * DREMPELS.slimBiedenMinConversiesPerMaand. Oranje als minstens DREMPELS.slimBiedenGrootDeelCampagnes van
 * die campagnes eronder zit: "te weinig conversiedata voor slim bieden". Performance Max telt mee (die biedt
 * altijd slim). Bij handmatige CPC of Max. klikken: de overstap is pas haalbaar met meer conversies per
 * campagne (bundelen, C1), en "handmatige CPC is verouderd" is geen oordeel (verbod).
 */
export function diagnoseSlimBieden(blad: FeitenBlad, opts: { strategieen: readonly CampagneStrategie[] | null | undefined }): Concept {
  const periode = structuurVenster(blad.focusMaand);
  const [van] = periode.split("..");
  const venster = `${maandTekst(van)} t/m ${maandTekst(blad.focusMaand)}`;
  const conv = blad.feiten.filter((f) => f.basis === BASIS_STRUCTUUR && f.niveau === "campagne" && f.periode === periode);
  if (conv.length === 0) {
    return {
      regel: "A-06", detector: "bieden", uitkomst: "niet_beoordeeld", label: "conversiedata voor slim bieden niet te beoordelen",
      toelichting: "Geen vijf volle maanden campagnecijfers.", bewijs: [], zekerheid: "laag",
      redenNietBeoordeeld: "Geen vijf volle maanden campagnecijfers: het aantal conversies per campagne per maand is niet te tellen.", gevolgen: geenGevolgen(),
    };
  }
  const kostenPerMaand = (niveau: "account" | "campagne", naam: string) => blad.feiten
    .filter((f) => f.niveau === niveau && f.naam === naam && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && !f.campagne && /^\d{4}-\d{2}$/.test(f.periode) && f.periode >= van && f.periode <= blad.focusMaand);
  const accountKosten = kostenPerMaand("account", "account").reduce((a, f) => a + f.waarde, 0);
  const strategie = new Map((opts.strategieen ?? []).map((s) => [s.naam, s.strategie] as const));
  const leden = conv
    .map((f) => {
      const maanden = kostenPerMaand("campagne", f.naam);
      const kosten = maanden.reduce((a, m) => a + m.waarde, 0);
      const metKosten = Math.max(1, maanden.filter((m) => m.waarde > 0).length);
      return { naam: f.naam, conv: f, perMaand: f.waarde / metKosten, aandeel: accountKosten > 0 ? (kosten / accountKosten) * 100 : 0, strategie: strategie.get(f.naam) ?? "onbekend" as Strategiesoort };
    })
    .filter((l) => l.aandeel >= DREMPELS.structuurMinAandeelKosten);
  if (leden.length === 0) {
    return {
      regel: "A-06", detector: "bieden", uitkomst: "niet_beoordeeld", label: "conversiedata voor slim bieden niet te beoordelen",
      toelichting: "Geen campagne met een noemenswaardig deel van de kosten over het venster.", bewijs: [], zekerheid: "laag",
      redenNietBeoordeeld: "Geen campagne met een noemenswaardig deel van de kosten over het venster.", gevolgen: geenGevolgen(),
    };
  }
  const onder = leden.filter((l) => l.perMaand < DREMPELS.slimBiedenMinConversiesPerMaand).sort((a, b) => a.perMaand - b.perMaand);
  const aandeelOnder = (onder.length / leden.length) * 100;
  const groot = onder.length > 0 && aandeelOnder >= DREMPELS.slimBiedenGrootDeelCampagnes;
  const slim = onder.filter((l) => SLIM.has(l.strategie));
  const handmatig = onder.filter((l) => HANDMATIG.has(l.strategie));
  const lijst = (xs: typeof onder) => xs.slice(0, 8).map((l) => `${q(l.naam)} ${v(l.conv)}`).join(", ");
  const toelichting = [
    onder.length > 0 ? `Onder de dertig conversies per campagne per maand (conversies over ${venster}): ${lijst(onder)}` : `Elke campagne met kosten haalde over ${venster} gemiddeld dertig conversies per maand of meer`,
    slim.length > 0 ? `op slim bieden zonder genoeg data: ${slim.slice(0, 6).map((l) => q(l.naam)).join(", ")}` : "",
    handmatig.length > 0 ? `op handmatige CPC of Max. klikken: ${handmatig.slice(0, 6).map((l) => q(l.naam)).join(", ")}; de overstap naar slim bieden is daar pas haalbaar met meer conversies per campagne (bundelen, B-06)` : "",
    opts.strategieen ? "" : "de biedstrategieën zijn niet geladen",
  ].filter(Boolean).join("; ");
  if (!groot) {
    return {
      regel: "A-06", detector: "bieden", uitkomst: "groen", label: "genoeg conversiedata voor slim bieden in de meeste campagnes",
      toelichting: `${toelichting}.`, bewijs: ids(...onder.map((l) => l.conv)).slice(0, 8), zekerheid: "middel", campagnes: onder.map((l) => l.naam),
      gevolgen: geenGevolgen(),
    };
  }
  return {
    regel: "A-06", detector: "bieden", uitkomst: "oranje",
    label: "te weinig conversiedata voor slim bieden: het grootste deel van de campagnes haalt geen dertig conversies per maand",
    toelichting: `${toelichting}.`,
    bewijs: ids(...onder.map((l) => l.conv)).slice(0, 8), zekerheid: opts.strategieen ? "hoog" : "middel", campagnes: onder.map((l) => l.naam),
    gevolgen: { ...geenGevolgen(), verboden: ["geen_waardebieden_advies", "geen_handmatig_verouderd"] },
  };
}
