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
//                                 nooit een aanname. Sinds pakket 1 (migratie 135, detectoren-sync-stand.ts) wel
//                                 GEMETEN: auto-tagging, de conversiemeting van het account, het laatste signaal
//                                 per actie en "verkeerd ingesteld" volgens de biedstatus van Google.
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__blok_c_data_test.ts en __gouden_lf_test.ts.

import type { CampagneStrategie, Strategiesoort } from "@/lib/analysis/actiepoort";
import { opsomming } from "@/lib/util/tekst";
import { median } from "@/lib/util/stats";
import { BASIS_CA_CONVERSIES, BASIS_CA_WAARDE, BASIS_LABEL_DEKKING, BASIS_LABEL_DEKKING_AFGEKAPT, BASIS_STRUCTUUR, structuurVenster, VERKOOP_CATEGORIEEN } from "./diagnose-feiten";
import { actiesPerCampagne, biedband, cpcPortfolioActie, cpcSignaal, googleAanbeveling, nieuwAccount, portfolioGroepen, portfolioKandidaten, startadvies, waardebiedenBijKapotteMeting, zelfdeActies } from "./biedlat";
import { wachtOpMeetfix } from "./actielagen";
import { onderDeLat, vensterCampagnes } from "./detectoren-blok-c";
import type { Biedband, Diagnose, KandidaatActie, MeetLichten } from "./diagnose-types";
import { DREMPELS } from "./drempels";
import { BASIS_DOEL, maandTekst, type BladFeit, type FeitenBlad } from "./feitenblad";
import { maandPlus } from "@/lib/eval/cijfercontrole";
import { geldigMomentOfNull } from "@/lib/sync/lege-datum";
import { biedStatusDeel, catalogusActie, catalogusDeel } from "./detectoren-sync-stand";
import { stilleActiesVraag, stilleActiesZin, type StilleActie } from "./data-die-er-is";

/** De stille verkoop- en leadacties (data-die-er-is.ts) met de eerste maand van de reeks ("0 conversies sinds ..."). */
export interface StilleActiesStand { acties: StilleActie[]; sinds: string }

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
  /**
   * "vast", "dynamisch" of "geen"; null: onbekend. Eerst uit de data (ads_conversion_action_monthly: conversies
   * zonder enige waarde is "geen", wat de instelling ook zegt), en alleen zonder data uit value_settings.
   */
  waarde: "vast" | "dynamisch" | "geen" | null;
  /** "één per klik" of "elke conversie"; null: onbekend. */
  telling: string | null;
  /** Nieuw: de eerste conversies vallen na het begin van de reeks (of, zonder conversies, na de eerste sync). */
  nieuw: boolean;
  /** De eerste maand met conversies, als hij daarom nieuw heet ("2026-12"); null anders. */
  nieuwVanaf: string | null;
  /**
   * Pakket 1 (migratie 135): wanneer de tag of import van deze actie voor het laatst iets stuurde
   * (metrics.conversion_last_received_request_date_time, "YYYY-MM-DD HH:MM:SS", accounttijd). Null of weggelaten: niet
   * gemeten (geen kolom) of nooit; dat onderscheid maakt de API niet, dus zegt de meetdiagnose er dan niets over.
   */
  laatsteVerzoekOp?: string | null;
  /**
   * De laatste maand met conversies in de maandreeks (ads_conversion_action_monthly, "2026-11"); null of weggelaten:
   * geen conversies in de reeks of geen reeks. Een actie met conversies in de laatste dertig dagen is nooit "stil"
   * (meetSignalen), wat de tijdstempel ook zegt.
   */
  laatsteMaandMetConversies?: string | null;
  /**
   * Jury maandrun 18 december 2026, punt 6 ("meetellend" uit de tellingen, niet uit de instellingen): de conversies van deze
   * actie in de KOLOM Conversies (metrics.conversions, niet all_conversions) over de twaalf maanden t/m de focusmaand, in de
   * focusmaand, de maanden waarin ze er in stond, en na de focusmaand (na: een actie die net begon). Weggelaten of null: geen maandreeks of geen focusmaand (dan geldt de
   * instelling, zoals vóór deze ronde).
   */
  kolom?: { twaalf: number; focus: number; maanden: string[]; na: number } | null;
  /** conversion_action.category (PURCHASE, DEFAULT, ...) in hoofdletters; weggelaten of leeg: onbekend. */
  categorie?: string;
}

/**
 * Een actie zonder conversies in de reeks heet NIEUW als de sync hem pas zag na de eerste dag waarop hij acties
 * zag, plus deze marge: de eerste sync legt de basis (alle acties van toen staan er dan op dezelfde dag), en een
 * eerste sync kan over twee runs lopen. Herkomst: eigen afleiding: een eerste sync over twee runs, dus twee dagen marge.
 */
export const CONVERSIEACTIE_NIEUW_MARGE_DAGEN = 2;

/**
 * Een actie MET conversies heet nieuw als zijn eerste maand met conversies na het begin van de reeks valt EN
 * niet langer dan zoveel maanden voor de focusmaand ligt (de lopende maand na de focusmaand telt ook). Zonder
 * die tweede grens heet een actie die een jaar geleden begon "nieuw"; de specialist bedoelde een actie van
 * deze weken ("form send", aangemaakt rond 1 december). Uit first_seen_at alleen kon dat niet: migratie 127
 * draait pas na 1 december, en dan staat zo'n actie al in de eerste sync (review C-c, punt 5). Herkomst: eigen afleiding:
 * hetzelfde venster van drie maanden als de lens breder dan een maand (eigenaar, vraag 1 (10 dec 2026)).
 */
export const CONVERSIEACTIE_NIEUW_RECENT_MAANDEN = 3;

/**
 * Een vaste waarde per conversie van hoogstens dit bedrag telt als "geen waarde". Google Ads vult bij een actie
 * zonder waarde mogelijk een standaardwaarde van 1 in; of de API "geen waarde gebruiken" zo doorgeeft, is niet
 * nagekeken (OPEN VRAAG, review C-c punt 5). Verdedigbare standaard: één eenheid per conversie is in elk
 * account met een echte orderwaarde geen waarde, en een leadwaarde van 1 is nooit bewust gekozen. Herkomst: eigen
 * afleiding: 1 is de standaardwaarde die Google Ads invult als er geen waarde is opgegeven.
 */
export const WAARDE_PLAATSHOUDER_MAX = 1;

/** Het type van Google (conversion_action.type, v23 ConversionActionType) in woorden. */
export function actieSoort(type: string | null | undefined): string {
  const t = String(type ?? "").toUpperCase();
  if (t.startsWith("GOOGLE_ANALYTICS_4")) return "GA4-import";
  if (t.startsWith("UNIVERSAL_ANALYTICS")) return "Universal Analytics-import (bestaat niet meer)";
  if (t === "WEBPAGE" || t === "WEBPAGE_CODELESS") return "Google-tag op de website";
  // Eerst de import: UPLOAD_CALLS (een upload van gesprekken, bijvoorbeeld uit een belplatform) is een import, geen
  // telefoonactie met een eigen tag (review 11 december).
  if (/^UPLOAD|SALESFORCE|STORE_SALES|^FLOODLIGHT/.test(t)) return "import (offline of extern)";
  if (/CALL/.test(t)) return "telefoon";
  if (/^ANDROID|^FIREBASE|^THIRD_PARTY_APP|^APP/.test(t)) return "app";
  return t ? t.toLowerCase().replace(/_/g, " ") : "onbekend type";
}

const waar = (x: unknown): boolean | null => (x === null || x === undefined ? null : x === true || String(x).toLowerCase() === "true");
const getal = (x: unknown): number => { const g = Number(x); return Number.isFinite(g) ? g : 0; };
const maandVanRij = (x: unknown): string => String(x ?? "").slice(0, 7);

/** Per actie (id, anders naam) de conversies en de waarde over de geladen maanden, en de eerste maand met conversies. */
function maandenPerActie(maanden: readonly Rij[]): { per: Map<string, { c: number; w: number; eerste: string; laatste: string }>; reeksStart: string | null } {
  const per = new Map<string, { c: number; w: number; eerste: string; laatste: string }>();
  let reeksStart: string | null = null;
  for (const r of maanden) {
    const m = maandVanRij(r.month);
    if (!/^\d{4}-\d{2}$/.test(m)) continue;
    if (reeksStart === null || m < reeksStart) reeksStart = m;
    // Ook secundaire acties: all_conversions telt alles, conversions alleen wat in de kolom Conversies meetelt.
    const c = r.all_conversions !== undefined && r.all_conversions !== null ? getal(r.all_conversions) : getal(r.conversions);
    const w = r.all_conversions_value !== undefined && r.all_conversions_value !== null ? getal(r.all_conversions_value) : getal(r.conversions_value);
    for (const sleutel of [String(r.conversion_action_id ?? "").trim(), `naam:${String(r.conversion_action_name ?? "").trim()}`]) {
      if (!sleutel || sleutel === "naam:") continue;
      const t = per.get(sleutel) ?? { c: 0, w: 0, eerste: "", laatste: "" };
      t.c += c; t.w += w;
      if (c > 0 && (t.eerste === "" || m < t.eerste)) t.eerste = m;
      if (c > 0 && m > t.laatste) t.laatste = m;
      per.set(sleutel, t);
    }
  }
  return { per, reeksStart };
}

/**
 * Per actie (id, en naam) de conversies in de KOLOM Conversies over de twaalf maanden t/m de focusmaand, in de focusmaand, en
 * de maanden met zulke conversies (jury maandrun 18 december 2026, punt 6). Lineair in de rijen van één account.
 */
function kolomPerActie(maanden: readonly Rij[], focus: string): Map<string, { twaalf: number; focus: number; maanden: string[]; na: number }> {
  const van = maandPlus(focus, -11);
  const per = new Map<string, { twaalf: number; focus: number; maanden: string[]; na: number }>();
  for (const r of maanden) {
    const m = maandVanRij(r.month);
    if (!/^\d{4}-\d{2}$/.test(m) || m < van) continue;
    const c = getal(r.conversions);
    for (const sleutel of [String(r.conversion_action_id ?? "").trim(), `naam:${String(r.conversion_action_name ?? "").trim()}`]) {
      if (!sleutel || sleutel === "naam:") continue;
      const t = per.get(sleutel) ?? { twaalf: 0, focus: 0, maanden: [], na: 0 };
      // Na de focusmaand (de lopende maand): een nieuwe actie die net begon, is geen dode tag.
      if (m > focus) { t.na += c; per.set(sleutel, t); continue; }
      t.twaalf += c;
      if (m === focus) t.focus += c;
      if (c > 0 && !t.maanden.includes(m)) t.maanden.push(m);
      per.set(sleutel, t);
    }
  }
  return per;
}

/**
 * Telt de actie mee in de kolom Conversies? Met een maandreeks (kolom): uit de TELLINGEN (jury maandrun 18 december 2026,
 * punt 6): ze telde in de focusmaand mee, of ze staat in de instellingen op primair en telde in de twaalf maanden mee. Een
 * actie die secundair staat en toch meetelt (via een campagnedoel), telt dus mee; een primaire actie zonder één conversie in
 * twaalf maanden niet (een opruimpunt, opruimActies). Zonder reeks: de instelling, zoals voorheen.
 */
export function teltMee(a: Conversieactie): boolean {
  if (a.kolom) return a.kolom.focus > 0 || (a.actief && a.primair && a.inConversies !== false && (a.kolom.twaalf > 0 || a.kolom.na > 0));
  return a.actief && a.primair && a.inConversies !== false;
}

/** Primair en actief in de instellingen, maar geen enkele conversie in de kolom in twaalf maanden: opruimen, geen rode telling. */
export function opruimActies(acties: readonly Conversieactie[]): Conversieactie[] {
  return acties.filter((a) => a.kolom && a.kolom.twaalf <= 0 && a.kolom.na <= 0 && a.actief && a.primair && a.inConversies !== false);
}

/**
 * Van de rijen van ads_conversion_actions naar Conversieactie; verwijderde acties vallen weg. Met de maandreeks
 * (ads_conversion_action_monthly, ook na de focusmaand) en de focusmaand komen "zonder waarde" en "nieuw" uit de
 * DATA, en de instellingen alleen als terugval (review C-c, punt 5).
 */
export function conversieactiesUitRijen(rijen: readonly Rij[], maanden?: readonly Rij[] | null, opts: { focusMaand?: string } = {}): Conversieactie[] {
  const gezien = rijen.map((r) => Date.parse(String(r.first_seen_at ?? ""))).filter((t) => Number.isFinite(t));
  const basis = gezien.length > 0 ? Math.min(...gezien) : null;
  const reeks = maanden && maanden.length > 0 ? maandenPerActie(maanden) : null;
  const recentVanaf = opts.focusMaand ? maandPlus(opts.focusMaand, -(CONVERSIEACTIE_NIEUW_RECENT_MAANDEN - 1)) : null;
  const kolom = maanden && maanden.length > 0 && opts.focusMaand ? kolomPerActie(maanden, opts.focusMaand) : null;
  return rijen
    .filter((r) => String(r.status ?? "").toUpperCase() !== "REMOVED" && String(r.name ?? "").trim() !== "")
    .map((r) => {
      const naam = String(r.name).trim();
      const vast = waar(r.always_use_default_value);
      const standaard = r.default_value === null || r.default_value === undefined || r.default_value === "" ? null : Number(r.default_value);
      const uitInstelling: Conversieactie["waarde"] = vast === null ? null : vast ? (standaard !== null && standaard > WAARDE_PLAATSHOUDER_MAX ? "vast" : "geen") : "dynamisch";
      const data = reeks ? reeks.per.get(String(r.conversion_action_id ?? "").trim()) ?? reeks.per.get(`naam:${naam}`) ?? null : null;
      // De data gaat voor: conversies en geen enkele waarde is "zonder waarde", ook als de instelling
      // "dynamisch" zegt (de tag stuurt dan niets mee). Wel waarde en de instelling zegt "geen": dan is de
      // instelling niet te vertrouwen en zeggen we niets.
      const zonderWaardeUitData = !!data && data.c > 0 && (data.w <= 0 || data.w <= data.c * WAARDE_PLAATSHOUDER_MAX + 1e-6);
      const waarde: Conversieactie["waarde"] = zonderWaardeUitData ? "geen" : data && data.c > 0 && data.w > 0 && uitInstelling === "geen" ? null : uitInstelling;
      const telling = String(r.counting_type ?? "").toUpperCase();
      const eerstGezien = Date.parse(String(r.first_seen_at ?? ""));
      const nieuwUitData = !!data && data.eerste !== "" && !!reeks?.reeksStart && data.eerste > reeks.reeksStart && (recentVanaf === null || data.eerste >= recentVanaf);
      const nieuwUitSync = (!data || data.c <= 0) && basis !== null && Number.isFinite(eerstGezien) && eerstGezien > basis + CONVERSIEACTIE_NIEUW_MARGE_DAGEN * 86_400_000;
      return {
        naam,
        soort: actieSoort(String(r.type ?? "")),
        primair: waar(r.primary_for_goal) === true,
        inConversies: waar(r.include_in_conversions_metric),
        actief: String(r.status ?? "").toUpperCase() === "ENABLED",
        waarde,
        telling: telling === "ONE_PER_CLICK" ? "één per klik" : telling === "MANY_PER_CLICK" ? "elke conversie" : null,
        nieuw: nieuwUitData || nieuwUitSync,
        nieuwVanaf: nieuwUitData ? data!.eerste : null,
        // Een rij van vóór de opschoning in de sync kan nog de lege waarde van de API dragen (1969-12-31): onbekend.
        laatsteVerzoekOp: geldigMomentOfNull(r.last_request_at),
        laatsteMaandMetConversies: data && data.laatste ? data.laatste : null,
        ...(String(r.category ?? "").trim() ? { categorie: String(r.category).trim().toUpperCase() } : {}),
        ...(kolom ? { kolom: kolom.get(String(r.conversion_action_id ?? "").trim()) ?? kolom.get(`naam:${naam}`) ?? { twaalf: 0, focus: 0, maanden: [], na: 0 } } : {}),
      };
    });
}

const WAARDE_TEKST: Record<NonNullable<Conversieactie["waarde"]>, string> = { vast: "vaste waarde", dynamisch: "dynamische waarde", geen: "zonder waarde" };

/** "Telefoonverkoop" (telefoon, vaste waarde, elke conversie), nieuw */
function actieTekst(a: Conversieactie): string {
  const delen = [a.soort, a.waarde ? WAARDE_TEKST[a.waarde] : "", a.telling ?? ""].filter(Boolean);
  const nieuw = a.nieuwVanaf ? `, nieuw: eerste conversies in ${maandTekst(a.nieuwVanaf)}` : a.nieuw ? ", nieuw sinds de eerste sync" : "";
  return `${q(a.naam)} (${delen.join(", ")})${nieuw}`;
}

/**
 * De vaste meetvraag als de acties bekend zijn: de trackingstatus geeft de API niet (antwoord van de specialist,
 * punt 1), en hoe de aankopen binnenkomen (GA4-import of een Google-tag) en of Enhanced Conversions aanstaan
 * evenmin (R11, C6a; de specialist: "waarom GA4 als standaard in plaats van GTM", en EC lijkt niet aan te staan).
 */
export function vraagVerkeerdIngesteld(primair: readonly string[], buitenWebsite: string | null, bekend: { status?: boolean; ingang?: boolean; enhanced?: boolean } = {}): string {
  const namen = primair.length > 0 ? ` (${opsomming(primair.slice(0, 4).map(q))})` : "";
  // Wat een klantfeit al beantwoordt (lib/memory/klantfeiten.ts), wordt niet meer gevraagd: de status, hoe de
  // aankopen binnenkomen, Enhanced Conversions, en verkopen buiten de website bij "alleen online" (null).
  const ingang = bekend.ingang ? "" : "Komen de aankopen binnen via een GA4-import of via een Google-tag (bijvoorbeeld met Google Tag Manager)";
  const ec = bekend.enhanced ? "" : "staan Enhanced Conversions aan";
  return [
    bekend.status ? "" : `Staat een van de primaire conversieacties${namen} in Google Ads op "verkeerd ingesteld" of met een andere melding? Die status geeft de API niet door.`,
    ingang && ec ? `${ingang}, en ${ec}?` : ingang ? `${ingang}?` : ec ? `${ec.charAt(0).toUpperCase()}${ec.slice(1)}?` : "",
    buitenWebsite ? `${bekend.status && !ingang && !ec ? "Komen" : "En komen"} verkopen die buiten de website worden afgerond (${buitenWebsite}) terug in Google?` : "",
  ].filter(Boolean).join(" ");
}

/** R11/C6a: een GA4-import en een Google-tag tellen allebei primair mee. */
export const vraagGa4EnTag = (ga4: readonly string[], tag: readonly string[]): string =>
  `Zowel een GA4-import (${opsomming(ga4.slice(0, 3).map(q))}) als een Google-tag (${opsomming(tag.slice(0, 3).map(q))}) telt primair mee: meten ze dezelfde aankoop? Dan telt de kolom Conversies hem dubbel. Welke is leidend?`;

/**
 * De hoofdactie van een maand: de actie met het grootste aandeel, als dat minstens zoveel procent is. Daaronder
 * is er geen hoofdactie, en een "wissel" tussen twee acties van rond de helft is ruis. Herkomst: eigen afleiding: een
 * meerderheid (meer dan de helft) is de hoofdzaak.
 */
export const CONVERSIEACTIE_HOOFD_MIN_AANDEEL = 50;

export interface ActieWissel {
  metriek: "conversies" | "waarde";
  /** De maand waarin de nieuwe hoofdactie begint. */
  maand: string;
  vorige: string;
  van: string;
  naar: string;
  /** De feiten (de vorige maand, de maand van de wissel), voor het bewijs. */
  bewijs: [string, string];
  tekst: string;
  /**
   * De eerste maand van de aaneengesloten reeks gecontroleerde maanden waarin `van` de hoofdbron was, tot en met `vorige`
   * (jury maandrun 17 december 2026, fout d: "tot mei vooral A" rustte op één maand). Gelijk aan `vorige` bij één maand.
   */
  vanSinds: string;
  /** De laatste maand van de aaneengesloten reeks waarin `naar` de hoofdbron bleef, vanaf `maand`. */
  naarTot: string;
  /** `vorige` is de maand direct vóór `maand` (geen maanden zonder duidelijke hoofdbron ertussen). */
  aaneengesloten: boolean;
  /**
   * Heen en terug (review 17 december 2026): de ene bron was maar ÉÉN maand de hoofdbron, met in de maand ervoor en erna
   * (aaneengesloten) dezelfde andere bron (A-B-A). Dat is een uitschieter, geen wissel: geen vraag, niet in de toelichting.
   */
  heenEnTerug?: boolean;
  /**
   * De focusmaand heeft geen actie met een meerderheid, en de grootste is een andere dan de laatste hoofdbron (review 17
   * december 2026: de jury noemde de grootste actie van de focusmaand, zonder meerderheid). `naar` is dan de grootste, zonder meerderheid.
   */
  zonderMeerderheid?: boolean;
}

/**
 * Wisselde de hoofdactie (op waarde, of op conversies) tussen twee maanden van de twaalf t/m de focusmaand? Van de
 * maandfeiten van diagnose-feiten.ts (BASIS_CA_*): "tot en met september kwam de waarde uit A, vanaf oktober uit
 * B". Dat is dé toets voor "de tracking is kapot" (D1): een reeks die van bron wisselt, meet iets anders.
 */
export function hoofdactieWissels(blad: FeitenBlad): ActieWissel[] {
  const uit: ActieWissel[] = [];
  for (const [metriek, basis] of [["waarde", BASIS_CA_WAARDE], ["conversies", BASIS_CA_CONVERSIES]] as const) {
    const perMaand = new Map<string, BladFeit>();
    for (const f of blad.feiten) {
      if (f.niveau !== "conversieactie" || f.basis !== basis || !/^\d{4}-\d{2}$/.test(f.periode) || f.periode > blad.focusMaand) continue;
      const nu = perMaand.get(f.periode);
      if (!nu || f.waarde > nu.waarde) perMaand.set(f.periode, f);
    }
    const reeks = [...perMaand.entries()].filter(([, f]) => f.waarde >= CONVERSIEACTIE_HOOFD_MIN_AANDEEL).sort(([a], [b]) => a.localeCompare(b));
    // Een reeks van dezelfde hoofdbron telt alleen over AANEENGESLOTEN gecontroleerde maanden: een maand zonder
    // meerderheid breekt hem (jury 17 december, fout d).
    const opeen = (a: string, b: string) => maandPlus(a, 1) === b;
    for (let i = 1; i < reeks.length; i++) {
      const [vorige, fv] = reeks[i - 1];
      const [maand, fn] = reeks[i];
      if (fv.naam === fn.naam) continue;
      let j = i - 1;
      while (j > 0 && reeks[j - 1][1].naam === fv.naam && opeen(reeks[j - 1][0], reeks[j][0])) j -= 1;
      let k = i;
      while (k + 1 < reeks.length && reeks[k + 1][1].naam === fn.naam && opeen(reeks[k][0], reeks[k + 1][0])) k += 1;
      const wat = metriek === "waarde" ? "de conversiewaarde" : "de conversies";
      // A-B-A: B alleen in `maand`, aaneengesloten A ervoor en erna (de wissel heen), of B alleen in `vorige` met
      // aaneengesloten A ervoor en `maand` (de wissel terug).
      const heen = k === i && opeen(vorige, maand) && i + 1 < reeks.length && reeks[i + 1][1].naam === fv.naam && opeen(maand, reeks[i + 1][0]);
      const terug = j === i - 1 && opeen(vorige, maand) && i - 2 >= 0 && reeks[i - 2][1].naam === fn.naam && opeen(reeks[i - 2][0], vorige);
      uit.push({
        metriek, maand, vorige, van: fv.naam, naar: fn.naam, bewijs: [fv.id, fn.id],
        vanSinds: reeks[j][0], naarTot: reeks[k][0], aaneengesloten: opeen(vorige, maand),
        ...(heen || terug ? { heenEnTerug: true } : {}),
        tekst: `de hoofdbron van ${wat} wisselde in ${maandTekst(maand)}: in ${maandTekst(vorige)} kwam ${v(fv)} uit ${q(fv.naam)}, in ${maandTekst(maand)} ${v(fn)} uit ${q(fn.naam)}`,
      });
    }
    // De focusmaand zonder meerderheid, met een andere grootste bron dan de laatste hoofdbron (review 17 december 2026).
    const focus = perMaand.get(blad.focusMaand);
    const laatste = reeks.at(-1);
    if (focus && focus.waarde < CONVERSIEACTIE_HOOFD_MIN_AANDEEL && laatste && laatste[0] < blad.focusMaand && laatste[1].naam !== focus.naam) {
      const [vorige, fv] = laatste;
      let j = reeks.length - 1;
      while (j > 0 && reeks[j - 1][1].naam === fv.naam && opeen(reeks[j - 1][0], reeks[j][0])) j -= 1;
      const wat = metriek === "waarde" ? "de conversiewaarde" : "de conversies";
      uit.push({
        metriek, maand: blad.focusMaand, vorige, van: fv.naam, naar: focus.naam, bewijs: [fv.id, focus.id],
        vanSinds: reeks[j][0], naarTot: blad.focusMaand, aaneengesloten: opeen(vorige, blad.focusMaand), zonderMeerderheid: true,
        tekst: `in ${maandTekst(blad.focusMaand)} kwam het grootste deel van ${wat} uit ${q(focus.naam)} (${v(focus)}, geen meerderheid), in ${maandTekst(vorige)} nog ${v(fv)} uit ${q(fv.naam)}`,
      });
    }
  }
  return uit;
}

/**
 * De vraag bij een wissel van de hoofdbron, met alleen de maanden die werkelijk gecontroleerd zijn (jury maandrun 17
 * december 2026, fout d: "tot mei 2026 vooral uit A en daarna uit B" rustte op één maand met een meerderheid, terwijl B
 * in de maanden daarvoor de grootste was). Een periode ("van ... t/m ...") alleen bij minstens twee aaneengesloten maanden
 * met dezelfde hoofdbron; anders de ene maand. Maanden zonder meerderheid ertussen worden genoemd, niet weggelaten.
 */
export const vraagWissel = (w: ActieWissel): string => {
  const wat = w.metriek === "waarde" ? "de conversiewaarde" : "de conversies";
  const kwam = w.metriek === "waarde" ? "kwam" : "kwamen";
  const voor = w.vanSinds && w.vanSinds < w.vorige ? `van ${maandTekst(w.vanSinds)} t/m ${maandTekst(w.vorige)}` : `in ${maandTekst(w.vorige)}`;
  const na = w.naarTot && w.naarTot > w.maand ? `van ${maandTekst(w.maand)} t/m ${maandTekst(w.naarTot)}` : `in ${maandTekst(w.maand)}`;
  const tussen = w.aaneengesloten === false ? " (de maanden ertussen hadden geen actie met meer dan de helft)" : "";
  const uitNaar = w.zonderMeerderheid ? `het meest uit ${q(w.naar)} (zonder meerderheid)` : `uit ${q(w.naar)}`;
  return `Wat veranderde er rond ${maandTekst(w.maand)} aan de conversieacties? ${voor.charAt(0).toUpperCase()}${voor.slice(1)} ${kwam} ${wat} vooral uit ${q(w.van)}, ${na} ${uitNaar}${tussen}: is er een actie toegevoegd, primair gezet of gestopt met meten?`;
};

export interface ActieDeel {
  /** Een zin voor de toelichting van de meetdiagnose, met verwijzingen ({CA1}); leeg als er niets te zeggen is. */
  tekst: string;
  bewijs: string[];
  /** De namen van de actieve primaire acties die meetellen. */
  primair: string[];
  /** Actieve primaire acties zonder waarde: die tellen mee in Conversies en drukken de waarde per conversie. */
  zonderWaarde: string[];
  nieuw: string[];
  /** De hoofdactie wisselde tussen twee maanden (D1). */
  wissels: ActieWissel[];
  /** Vragen die uit de acties volgen (GA4 en tag samen, een wissel); de vaste meetvraag staat er niet in. */
  vragen: string[];
  /** Een GA4-import en een Google-tag tellen allebei primair mee (eigenaar, vraag 21 (10 dec 2026): meetlicht oranje). */
  ga4EnTag?: boolean;
}

/**
 * Het deel van de meetdiagnose over de acties: welke primair meetellen (met type, waarde en telling), welke
 * nieuw zijn, welke zonder waarde meetellen, uit welke actie de conversies en de waarde kwamen (de feiten van
 * diagnose-feiten.ts, BASIS_CA_*), of de hoofdactie tussen twee maanden wisselde, en of een GA4-import en een
 * Google-tag allebei primair meetellen. Null als de acties niet gesynct zijn.
 */
export function conversieactieDeel(blad: FeitenBlad, acties: readonly Conversieactie[] | null | undefined, stil: StilleActiesStand | null = null): ActieDeel | null {
  if (!acties || acties.length === 0) return null;
  // Jury maandrun 18 december 2026, punt 6: meetellend uit de tellingen (teltMee), niet uit de instellingen.
  const meetellend = acties.filter(teltMee);
  const viaDoel = meetellend.filter((a) => !!a.kolom && !(a.primair && a.inConversies !== false)).map((a) => a.naam);
  const opruim = opruimActies(acties).map((a) => a.naam);
  const zonderWaarde = meetellend.filter((a) => a.waarde === "geen").map((a) => a.naam);
  const nieuw = acties.filter((a) => a.actief && a.nieuw).map((a) => a.naam);
  // Een GA4-import en een tag tellen alleen "allebei" mee als ze in dezelfde maand allebei conversies in de kolom hadden
  // (met een reeks); zonder reeks de instelling.
  // Dubbeltelling gaat over DEZELFDE AANKOOP: een tussenstap (een winkelwagen zonder waarde, een paginabezoek) naast een
  // aankooptag telt niet dubbel. Mee doen: een verkoopcategorie, of een onbekende of standaardcategorie met waarde.
  const aankoopAchtig = (a: Conversieactie) => !a.categorie || VERKOOP_CATEGORIEEN.has(a.categorie) || (a.categorie === "DEFAULT" && a.waarde !== "geen");
  const ga4A = meetellend.filter((a) => a.soort === "GA4-import" && aankoopAchtig(a));
  const tagA = meetellend.filter((a) => a.soort === "Google-tag op de website" && aankoopAchtig(a));
  const samen = ga4A.some((g) => tagA.some((t) => !g.kolom || !t.kolom || g.kolom.maanden.some((m) => t.kolom!.maanden.includes(m))));
  const ga4 = samen ? ga4A.map((a) => a.naam) : [];
  const tag = samen ? tagA.map((a) => a.naam) : [];
  const feit = (basis: string, periode: string) => blad.feiten.filter((f) => f.niveau === "conversieactie" && f.basis === basis && f.periode === periode).sort((a, b) => b.waarde - a.waarde);
  const twaalf = blad.feiten.find((f) => f.niveau === "conversieactie" && f.basis === BASIS_CA_WAARDE && f.periode.includes(".."))?.periode ?? null;
  const convFocus = feit(BASIS_CA_CONVERSIES, blad.focusMaand)[0] ?? null;
  const waardeFocus = feit(BASIS_CA_WAARDE, blad.focusMaand)[0] ?? null;
  const waardeTwaalf = twaalf ? feit(BASIS_CA_WAARDE, twaalf)[0] ?? null : null;
  // Een heen-en-terug van één maand is een uitschieter, geen wissel (review 17 december 2026).
  const wissels = hoofdactieWissels(blad).filter((w) => !w.heenEnTerug).slice(-2);
  const zinnen = [
    meetellend.length > 0 ? `${acties.some((a) => a.kolom) ? "Meetellend in de kolom Conversies (uit de tellingen)" : "Primair in de kolom Conversies"}: ${meetellend.slice(0, 5).map(actieTekst).join(", ")}` : "Geen actieve primaire conversieactie die in de kolom Conversies meetelt",
    convFocus ? `in ${maandTekst(blad.focusMaand)} kwam ${v(convFocus)} van de conversies uit ${q(convFocus.naam)}` : "",
    waardeFocus ? `${v(waardeFocus)} van de conversiewaarde uit ${q(waardeFocus.naam)}` : "",
    waardeTwaalf ? `over twaalf maanden ${v(waardeTwaalf)} van de waarde uit ${q(waardeTwaalf.naam)}` : "",
    ...wissels.map((w) => w.tekst),
    zonderWaarde.length > 0 ? `zonder waarde, maar wel meetellend: ${zonderWaarde.map(q).join(", ")} (drukt de waarde per conversie)` : "",
    viaDoel.length > 0 ? `secundair in de instellingen, maar ${viaDoel.length === 1 ? "telt" : "tellen"} in ${maandTekst(blad.focusMaand)} wel mee in de kolom Conversies (vermoedelijk via een campagnedoel; dat synct Ctrl PPC niet): ${viaDoel.slice(0, 4).map(q).join(", ")}` : "",
    opruim.length > 0 ? `primair in de instellingen zonder één conversie in twaalf maanden (opruimpunt, geen meetfout): ${opruim.slice(0, 5).map(q).join(", ")}${opruim.length > 5 ? " en meer" : ""}` : "",
    ga4.length > 0 && tag.length > 0 ? `een GA4-import en een Google-tag tellen allebei primair mee: kans dat dezelfde aankoop dubbel telt` : "",
    nieuw.length > 0 ? `nieuw: ${acties.filter((a) => a.actief && a.nieuw).map((a) => `${q(a.naam)}${a.nieuwVanaf ? ` (eerste conversies in ${maandTekst(a.nieuwVanaf)})` : ""}`).join(", ")}` : "",
    // Jury maandrun 19 december 2026, punt 8: verkoop- en leadacties die aan staan zonder één conversie in de hele reeks.
    stil && stil.acties.length > 0 ? stilleActiesZin(stil.acties, stil.sinds) : "",
  ].filter(Boolean);
  const stilVraag = stil && stil.acties.length > 0 ? stilleActiesVraag(stil.acties, stil.sinds) : null;
  return {
    tekst: `${zinnen.join("; ")}.`,
    bewijs: [...ids(convFocus, waardeFocus, waardeTwaalf), ...wissels.flatMap((w) => w.bewijs)],
    primair: meetellend.map((a) => a.naam),
    zonderWaarde,
    nieuw,
    wissels,
    vragen: [...(stilVraag ? [stilVraag] : []), ...(ga4.length > 0 && tag.length > 0 ? [vraagGa4EnTag(ga4, tag)] : []), ...wissels.slice(-1).map(vraagWissel)],
    ga4EnTag: ga4.length > 0 && tag.length > 0,
  };
}

// ── De verdwenen verkoopactie (jury maandrun 11 december 2026, verbeterpunt 1) ──

/**
 * Een actie die in de maanden vóór de focusmaand MEER dan dit deel van de conversiewaarde leverde en in de focusmaand
 * niets, maakt de maand onleesbaar: de ROAS van die maand is dan vooral een ontbrekende import. Herkomst: eigen afleiding,
 * zoals CONVERSIEACTIE_HOOFD_MIN_AANDEEL: een meerderheid is de hoofdzaak.
 */
export const VERDWENEN_MIN_AANDEEL = 50;
/** Het venster vóór de focusmaand waarover het aandeel telt. Herkomst: eigen afleiding: een half jaar, genoeg om een offline import van een paar verkopen per maand te zien (de klant van 11 december: 8, 7, 3, 10). */
export const VERDWENEN_VENSTER_MAANDEN = 6;
/** In minstens zoveel maanden van het venster waarde: één losse uitschieter is geen vaste bron. */
export const VERDWENEN_MIN_MAANDEN = 2;

export interface VerdwenenActie {
  naam: string;
  /** Het aandeel in de conversiewaarde over het venster vóór de focusmaand (0..100). */
  aandeel: number;
  /** In hoeveel maanden van het venster de actie waarde had. */
  maandenMetWaarde: number;
  /** De laatste maand met waarde ("2026-10"): altijd de maand vóór de focusmaand (de eerste maand zonder). */
  laatsteMaand: string;
  /** Een import (upload, offline, extern): true; een tag of andere bron: false; onbekend (geen acties uit de sync): null. */
  isImport: boolean | null;
}

/**
 * Welke actie leverde in de maanden vóór de focusmaand meer dan VERDWENEN_MIN_AANDEEL procent van de conversiewaarde
 * (de kolom Conversies; zonder die kolom alle conversies) en in de focusmaand geen enkele conversie en geen waarde?
 * Uit ads_conversion_action_monthly (per actie per campagne per maand, opgeteld per actie). De klant van 11 december
 * 2026: een offline import van telefoonverkopen met 8, 7, 3 en 10 verkopen (samen het grootste deel van de waarde) en
 * in november niets, waardoor de ROAS van november 95% lager leek; de analyse noemde het niet. Puur.
 *
 * Alleen een echte, nieuwe breuk (review 11 december, B2: op 17 klanten ~37 treffers, vooral valse):
 *  - met de acties uit de sync: alleen een actie die NU actief is en in de kolom Conversies meetelt (een verwijderde
 *    "Add To Cart" of een vervangen aankoopactie is geen ontbrekende import);
 *  - alleen in de EERSTE maand zonder (de laatste maand met waarde is de maand vóór de focusmaand): anders alarmeert een
 *    actie die al maanden weg is elke maand opnieuw;
 *  - alleen als de waarde van het account ook echt inzakt: in de focusmaand ontbreekt minstens de helft van wat de actie
 *    de maand ervoor bracht (VERDWENEN_MIN_ONTBREKEND). Is de waarde naar een andere actie verhuisd, dan niet;
 *  - alleen als het account in de focusmaand nog meet (andere acties hebben conversies).
 */
export function verdwenenWaardeacties(maanden: readonly Rij[] | null | undefined, focus: string, opts: { acties?: readonly Conversieactie[] | null } = {}): VerdwenenActie[] {
  if (!maanden || maanden.length === 0 || !/^\d{4}-\d{2}$/.test(focus)) return [];
  const van = maandPlus(focus, -VERDWENEN_VENSTER_MAANDEN);
  const tot = maandPlus(focus, -1);
  const waarde = (r: Rij) => (r.conversions_value !== undefined && r.conversions_value !== null ? getal(r.conversions_value) : getal(r.all_conversions_value));
  const conversies = (r: Rij) => (r.conversions !== undefined && r.conversions !== null ? getal(r.conversions) : getal(r.all_conversions));
  const per = new Map<string, { w: number; maanden: Set<string>; laatste: string; focusC: number; focusW: number; vorigeW: number }>();
  let totaal = 0, accountFocus = 0, accountFocusC = 0, accountVorige = 0;
  for (const r of maanden) {
    const m = maandVanRij(r.month);
    const naam = String(r.conversion_action_name ?? "").trim();
    if (!naam || !/^\d{4}-\d{2}$/.test(m)) continue;
    const t = per.get(naam) ?? { w: 0, maanden: new Set<string>(), laatste: "", focusC: 0, focusW: 0, vorigeW: 0 };
    if (m === focus) { t.focusC += conversies(r); t.focusW += waarde(r); accountFocus += waarde(r); accountFocusC += conversies(r); }
    else if (m >= van && m <= tot) {
      const w = waarde(r);
      t.w += w; totaal += w;
      if (m === tot) { t.vorigeW += w; accountVorige += w; }
      if (w > 0) { t.maanden.add(m); if (m > t.laatste) t.laatste = m; }
    }
    per.set(naam, t);
  }
  // Geen enkele conversie in de focusmaand (geen rijen): een stilgevallen account of een sync zonder data. Dat leest de
  // telling (telAlarm), geen ontbrekende actie.
  if (!(totaal > 0) || !(accountFocusC > 0)) return [];
  const bekend = opts.acties && opts.acties.length > 0 ? new Map(opts.acties.map((a) => [a.naam.toLowerCase(), a] as const)) : null;
  const uit: VerdwenenActie[] = [];
  for (const [naam, t] of per) {
    if (!((t.w / totaal) * 100 > VERDWENEN_MIN_AANDEEL && t.maanden.size >= VERDWENEN_MIN_MAANDEN && t.focusC <= 0 && t.focusW <= 0)) continue;
    if (t.laatste !== tot) continue;
    if (!(accountVorige - accountFocus >= (VERDWENEN_MIN_ONTBREKEND / 100) * t.vorigeW)) continue;
    const actie = bekend ? bekend.get(naam.toLowerCase()) ?? null : undefined;
    // Met de acties uit de sync: een actie die er niet (meer) in staat, is verwijderd (conversieactiesUitRijen laat
    // REMOVED weg); uitgezet of buiten de kolom Conversies telt ook niet.
    if (actie === null) continue;
    if (actie && (!actie.actief || actie.inConversies === false)) continue;
    uit.push({ naam, aandeel: (t.w / totaal) * 100, maandenMetWaarde: t.maanden.size, laatsteMaand: t.laatste, isImport: actie ? /^import\b/.test(actie.soort) : null });
  }
  return uit;
}

// ── De verkoopimport in batches (jury maandrun 17 december 2026, verbeterpunt 7) ──

/**
 * Een week of maand telt als "nog niet binnen" onder dit deel van het gewone niveau (de mediaan van de weken of maanden
 * ervoor). Herkomst: dezelfde grens als het telalarm (DREMPELS.telAlarmMaxDeel, verduidelijking 9: een derde van normaal).
 */
export const BATCH_MAX_DEEL = 1 / 3;
/** Zoveel laatste weken bekijkt de batchtoets hoogstens; de weken daarvoor zijn het gewone niveau. */
export const BATCH_RECENTE_WEKEN = 6;
/** Zoveel weken ervoor zijn minstens nodig voor een gewoon niveau; anders de maandtoets. */
export const BATCH_MIN_BASIS_WEKEN = 4;
/**
 * Zoveel lage weken aan het eind zijn minstens nodig (review 17 december 2026): één lage week is ruis (bij de klant van de
 * jury stond tussen gewone weken van duizenden euro's een losse week van een paar honderd, en ook de basisweken schommelden).
 */
export const BATCH_MIN_LAGE_WEKEN = 2;

/**
 * Vanaf welke dag de route de weken voor de batchtoets laadt (review 17 december 2026: met de weken van twee maanden waren
 * er hoogstens 9, dus 3 basisweken, en kwam de toets nooit verder dan "niveau 0"). Drie maanden vóór de focusmaand: genoeg
 * voor BATCH_RECENTE_WEKEN + BATCH_MIN_BASIS_WEKEN (13 of meer hele weken). De route laadt ze tot VANDAAG, niet tot het eind
 * van de focusmaand: of de import in batches komt, zie je aan de weken die nog niet binnen zijn, en die liggen na de maand.
 */
export function batchWekenVan(focusMaand: string): string {
  return `${maandPlus(focusMaand, -3)}-01`;
}
/**
 * Het terugkijkvenster als de sync het niet heeft (click_through_lookback_window_days ontbreekt): 90 dagen, het langste
 * venster van Google Ads voor klikconversies en geïmporteerde conversies. Herkomst: Google Ads Help, "About conversion
 * windows" (maximaal 90 dagen).
 */
export const BATCH_STANDAARD_TERUGKIJKDAGEN = 90;

export interface BatchImport {
  /** De importacties die de waarde dragen (primair, in de kolom Conversies). */
  acties: string[];
  /** De weken (week_start, "JJJJ-MM-DD") aan het eind met veel minder waarde dan gewoon; leeg bij de maandtoets. */
  wekenLaag: string[];
  /** Vanaf deze dag zijn de cijfers voorlopig: de eerste lage week, of de eerste dag van de focusmaand (maandtoets). */
  voorlopigVanaf: string;
  /** Het terugkijkvenster in dagen (het langste van de importacties, anders de standaard). */
  terugkijkDagen: number;
  /** Tot deze dag kan een verkoop op een klik in de focusmaand nog binnenkomen: laatste dag focusmaand + terugkijkDagen. */
  uiterlijk: string;
  /** De waarde die na de oudste dagrij van de focusmaand nog binnenkwam (syncGroei in lopende-maand.ts), als die er is. */
  bijgekomen?: { bedrag: number; sinds: string | null };
}

/**
 * Komt de waarde uit een IMPORT (upload, offline, extern) en komt die in batches? Bij de klant van de jury werden de
 * verkopen per batch geüpload: een maand die bij de ene sync nog geen enkele verkoop had, had er een paar dagen later wel,
 * en de weken van de focusmaand hadden nog maar een fractie van de gewone waarde. Een analyse die de laatste weken als
 * definitief leest, trekt de verkeerde conclusie.
 *
 * Signaal (puur): een actieve primaire importactie die meer dan de helft van de conversiewaarde draagt (zes maanden t/m de
 * focusmaand, VERDWENEN_MIN_AANDEEL), en dan
 *   - weektoets: de laatste weken (hoogstens BATCH_RECENTE_WEKEN, aaneengesloten tot de laatste week, minstens
 *     BATCH_MIN_LAGE_WEKEN) met minder dan
 *     BATCH_MAX_DEEL van de mediaan van de weken ervoor (minstens BATCH_MIN_BASIS_WEKEN);
 *   - zonder genoeg weken de maandtoets: de importactie bracht in de focusmaand minder dan BATCH_MAX_DEEL van haar mediaan
 *     over de maanden ervoor met waarde (een focusmaand met 0 is de verdwenen actie, verdwenenWaardeacties).
 * Null zonder signaal. Een vergelijking met de vorige sync (een maand die van nul naar een aantal verkopen ging) kan pas als de stand per sync bewaard wordt: open.
 */
export function batchImport(opts: {
  focusMaand: string;
  acties: readonly Conversieactie[] | null | undefined;
  /** ads_conversion_actions als ruwe rijen (name, click_through_lookback_window_days); voor het terugkijkvenster. */
  actieRijen?: readonly Rij[] | null;
  actieMaanden: readonly Rij[] | null | undefined;
  /** ads_account_weekly: week_start en conversions_value, hele weken vanaf batchWekenVan(focusMaand) tot vandaag. */
  weken?: readonly Rij[] | null;
  /**
   * Jury maandrun 19 december 2026, verbeterpunt 4: kwam er na de oudste dagrij van de focusmaand nog waarde bij (de
   * maandtabel tegen de dagrijen, syncGroei in lopende-maand.ts), dan is de HELE focusmaand voorlopig, niet alleen de lage
   * weken aan het eind ("vanaf 30 november" terwijl voor heel november nog verkoop binnenkwam).
   */
  syncGroei?: { bedrag: number; sinds: string | null } | null;
}): BatchImport | null {
  const { focusMaand } = opts;
  if (!opts.acties || !opts.actieMaanden || opts.actieMaanden.length === 0 || !/^\d{4}-\d{2}$/.test(focusMaand)) return null;
  const imports = opts.acties.filter((a) => a.actief && a.primair && a.inConversies !== false && /^import\b/.test(a.soort)).map((a) => a.naam);
  if (imports.length === 0) return null;
  const isImport = new Set(imports.map((x) => x.toLowerCase()));
  const van = maandPlus(focusMaand, -5);
  let totaal = 0, uitImport = 0;
  const perMaand = new Map<string, number>();
  const dragers = new Map<string, number>();
  for (const r of opts.actieMaanden) {
    const m = maandVanRij(r.month), naam = String(r.conversion_action_name ?? "").trim();
    if (!naam || m < maandPlus(focusMaand, -12) || m > focusMaand) continue;
    const w = getal(r.conversions_value);
    if (m >= van) totaal += w;
    if (!isImport.has(naam.toLowerCase())) continue;
    perMaand.set(m, (perMaand.get(m) ?? 0) + w);
    if (m >= van) { uitImport += w; dragers.set(naam, (dragers.get(naam) ?? 0) + w); }
  }
  if (!(totaal > 0) || (uitImport / totaal) * 100 <= VERDWENEN_MIN_AANDEEL) return null;
  // Jury maandrun 18 december 2026, punt 6: alleen een importactie met minstens DREMPELS.verkoopDragerMinAandeel procent van de
  // importwaarde draagt verkopen (een telefoonimport met 50 op honderdduizenden heette een verkoop).
  const acties = [...dragers.entries()].filter(([, w]) => w > 0 && (w / uitImport) * 100 >= DREMPELS.verkoopDragerMinAandeel).sort((a, b) => b[1] - a[1]).map(([n]) => n);

  let wekenLaag: string[] = [];
  let voorlopigVanaf: string | null = null;
  const weken = [...(opts.weken ?? [])].map((r) => ({ start: String(r.week_start ?? "").slice(0, 10), w: getal(r.conversions_value) }))
    .filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.start)).sort((a, b) => a.start.localeCompare(b.start));
  if (weken.length >= BATCH_MIN_BASIS_WEKEN + 1) {
    const recent = weken.slice(-BATCH_RECENTE_WEKEN);
    const basis = weken.slice(0, weken.length - recent.length);
    const niveau = basis.length >= BATCH_MIN_BASIS_WEKEN ? (median(basis.map((x) => x.w)) ?? 0) : 0;
    if (niveau > 0) {
      // Van achteren: aaneengesloten lage weken tot de laatste; de eerste daarvan begint het voorlopige stuk. Een lage week
      // die door een gewone gevolgd wordt, telt niet (review 17 december 2026: dat was een losse ruisweek, de batch van die
      // week was er al), en minder dan BATCH_MIN_LAGE_WEKEN lage weken aan het eind ook niet.
      const laag: string[] = [];
      for (let i = recent.length - 1; i >= 0 && recent[i].w < niveau * BATCH_MAX_DEEL; i--) laag.unshift(recent[i].start);
      if (laag.length >= BATCH_MIN_LAGE_WEKEN) { wekenLaag = laag; voorlopigVanaf = laag[0]; }
    }
  } else {
    const eerder = [...perMaand.entries()].filter(([m, w]) => m < focusMaand && w > 0).map(([, w]) => w);
    const nu = perMaand.get(focusMaand) ?? 0;
    if (eerder.length >= 2 && nu > 0 && nu < (median(eerder) ?? 0) * BATCH_MAX_DEEL) voorlopigVanaf = `${focusMaand}-01`;
  }
  // De groei na de oudste dagrij is het directe bewijs: dan is de maand vanaf de eerste dag voorlopig.
  if (opts.syncGroei && opts.syncGroei.bedrag > 0) voorlopigVanaf = `${focusMaand}-01`;
  if (!voorlopigVanaf) return null;
  const dagen = Math.max(0, ...(opts.actieRijen ?? []).filter((r) => isImport.has(String(r.name ?? "").trim().toLowerCase())).map((r) => getal(r.click_through_lookback_window_days)));
  const terugkijkDagen = dagen > 0 ? dagen : BATCH_STANDAARD_TERUGKIJKDAGEN;
  const laatste = new Date(Date.UTC(Number(focusMaand.slice(0, 4)), Number(focusMaand.slice(5, 7)), 0));
  laatste.setUTCDate(laatste.getUTCDate() + terugkijkDagen);
  return { acties, wekenLaag, voorlopigVanaf, terugkijkDagen, uiterlijk: laatste.toISOString().slice(0, 10), ...(opts.syncGroei && opts.syncGroei.bedrag > 0 ? { bijgekomen: { bedrag: opts.syncGroei.bedrag, sinds: opts.syncGroei.sinds } } : {}) };
}

/**
 * Een actie die normaal meetelt in de kolom Conversies en in de focusmaand NUL is (besluit eigenaar 13 december 2026):
 * het aantal conversies blijft in het rapport staan, met de kanttekening dat het mogelijk deze actie mist. `normaal` is
 * de mediaan van de conversies per maand over het venster ervoor (VERDWENEN_VENSTER_MAANDEN); `secundair`: de actie
 * telt in de focusmaand nog wel in alle conversies (all_conversions > 0), dus ze is uit de kolom gehaald, niet stil.
 */
export interface OntbrekendeTelactie {
  naam: string;
  normaal: number;
  laatsteMaand: string;
  secundair: boolean;
}

/**
 * De acties die in de maand vóór de focusmaand conversies telden, in minstens VERDWENEN_MIN_MAANDEN maanden van het venster
 * (een vaste bron, geen uitschieter), en in de focusmaand geen enkele conversie in de kolom Conversies. Alleen als het
 * account in de focusmaand nog meet (andere acties tellen). Met de acties uit de sync: alleen wat nu actief is en in de
 * kolom Conversies hoort; een uitgezette of verwijderde actie is een keuze, geen gat. Puur.
 */
export function ontbrekendeTelacties(maanden: readonly Rij[] | null | undefined, focus: string, opts: { acties?: readonly Conversieactie[] | null } = {}): OntbrekendeTelactie[] {
  if (!maanden || maanden.length === 0 || !/^\d{4}-\d{2}$/.test(focus)) return [];
  const van = maandPlus(focus, -VERDWENEN_VENSTER_MAANDEN);
  const tot = maandPlus(focus, -1);
  const per = new Map<string, { perMaand: Map<string, number>; focusC: number; focusAll: number }>();
  let accountFocusC = 0;
  for (const r of maanden) {
    const m = maandVanRij(r.month);
    const naam = String(r.conversion_action_name ?? "").trim();
    if (!naam || !/^\d{4}-\d{2}$/.test(m)) continue;
    const t = per.get(naam) ?? { perMaand: new Map<string, number>(), focusC: 0, focusAll: 0 };
    const c = getal(r.conversions);
    if (m === focus) { t.focusC += c; t.focusAll += getal(r.all_conversions); accountFocusC += c; }
    else if (m >= van && m <= tot) t.perMaand.set(m, (t.perMaand.get(m) ?? 0) + c);
    per.set(naam, t);
  }
  if (!(accountFocusC > 0)) return [];
  const bekend = opts.acties && opts.acties.length > 0 ? new Map(opts.acties.map((a) => [a.naam.toLowerCase(), a] as const)) : null;
  const uit: OntbrekendeTelactie[] = [];
  for (const [naam, t] of per) {
    if (t.focusC > 0) continue;
    if (!((t.perMaand.get(tot) ?? 0) > 0)) continue;
    const metConv = [...t.perMaand.values()].filter((x) => x > 0);
    if (metConv.length < VERDWENEN_MIN_MAANDEN) continue;
    const actie = bekend ? bekend.get(naam.toLowerCase()) ?? null : undefined;
    if (actie === null) continue;
    if (actie && (!actie.actief || actie.inConversies === false)) continue;
    // De mediaan over alle maanden van het venster, nul meegeteld (een maand zonder rij is nul).
    const reeks = Array.from({ length: VERDWENEN_VENSTER_MAANDEN }, (_, i) => t.perMaand.get(maandPlus(focus, -VERDWENEN_VENSTER_MAANDEN + i)) ?? 0).sort((a, b) => a - b);
    const normaal = (reeks[(reeks.length - 1) >> 1] + reeks[reeks.length >> 1]) / 2;
    uit.push({ naam, normaal, laatsteMaand: tot, secundair: t.focusAll > 0 });
  }
  return uit.sort((a, b) => b.normaal - a.normaal);
}

/** De kanttekening bij het aantal conversies van de focusmaand; leeg zonder ontbrekende actie. */
export function telKanttekening(acties: readonly OntbrekendeTelactie[], focus: string): string {
  if (acties.length === 0) return "";
  const getalTekst = (n: number) => new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 1 }).format(n);
  const stil = acties.filter((a) => !a.secundair);
  const uitKolom = acties.filter((a) => a.secundair);
  return [
    stil.length > 0 ? `het aantal conversies van ${maandTekst(focus)} mist mogelijk ${opsomming(stil.map((a) => `"${a.naam}"`))} (normaal ${opsomming(stil.map((a) => `${getalTekst(a.normaal)} per maand`))}, nu 0)` : "",
    uitKolom.length > 0 ? `${opsomming(uitKolom.map((a) => `"${a.naam}"`))} telt in ${maandTekst(focus)} niet meer mee in de kolom Conversies, wel in alle conversies (uit de kolom gehaald, geen stille meting)` : "",
  ].filter(Boolean).join("; ");
}

/**
 * Hoeveel procent van wat de actie de maand vóór de focusmaand bracht, moet in de waarde van het account ontbreken.
 * Herkomst: eigen afleiding: minder dan de helft kwijt betekent dat een andere actie het grootste deel overnam (een
 * migratie naar een nieuwe aankoopactie), geen ontbrekende import.
 */
export const VERDWENEN_MIN_ONTBREKEND = 50;

/** Het herkenbare deel van de vraag bij een verdwenen verkoopactie: kiesVragen (format.ts) zet die vraag vooraan. */
export const VRAAG_VERDWENEN_KERN = "het grootste deel van de conversiewaarde bracht";
/** Wat er waarschijnlijk mis is, kort, voor het label: alleen bij een import "een import die nog niet binnen is". */
export const verdwenenVermoeden = (acties: readonly VerdwenenActie[]): string =>
  acties.every((a) => a.isImport === true) ? "een import die nog niet binnen is?"
    : acties.every((a) => a.isImport === false) ? "meet de tag of de koppeling nog?"
      : "een import of tag die niets meer stuurt?";
/** De vraag aan de klant bij een verdwenen verkoopactie. */
export const vraagVerdwenen = (a: VerdwenenActie, focus: string): string => {
  const kop = `"${a.naam}" leverde in ${maandTekst(focus)} geen enkele conversie, terwijl die actie in de maanden ervoor ${VRAAG_VERDWENEN_KERN} (laatst in ${maandTekst(a.laatsteMaand)}).`;
  if (a.isImport === true) return `${kop} Wanneer zijn die conversies voor het laatst geüpload of geïmporteerd, loopt die import automatisch, en komen de verkopen van ${maandTekst(focus)} nog?`;
  if (a.isImport === false) return `${kop} Is er aan de tag, de site of de koppeling van die actie iets veranderd, en meet hij nog?`;
  return `${kop} Hoe komen die conversies binnen (een upload, een import of een tag), en wanneer kwam er voor het laatst iets binnen?`;
};

// ── Leads per verkoop (jury maandrun 17 december 2026, verbeterpunt 9) ─────────

/** Een verkoopactie aan haar naam (aankoop, verkoop, order); de rest met conversies in de kolom telt als lead. */
const VERKOOPACTIE = /(?:purchase\w*|\bsales?\b|aankoop|aankopen|verkoop|verkopen|\borders?\b|bestelling\w*|transacti\w*)/i;

/** Een maand telt mee als haar verkopen minstens dit deel van het niveau van de nieuwste maanden zijn. */
export const VERKOOP_NIVEAU_MIN = 0.25;

export interface LeadsPerVerkoop {
  leads: number;
  verkopen: number;
  /** Leads per verkoop, op één decimaal. */
  perVerkoop: number;
  /** De eerste en de laatste maand van het doorlopende venster met gemeten verkopen (YYYY-MM). */
  van: string;
  tot: string;
  verkoopacties: string[];
}

/**
 * Hoeveel leads er in de kolom Conversies op één verkoop komen, over de doorlopende reeks nieuwste maanden (t/m de
 * focusmaand, hoogstens twaalf) waarin de verkoopmeting op niveau liep. Een verkoopactie herkent de code aan haar naam (VERKOOPACTIE) en aan een
 * waarde; de rest met conversies is een lead. De jury vond "Welke conversieacties tellen als lead en welke als verkoop?"
 * terwijl de data het antwoord bij benadering gaf: rekenen en ter bevestiging voorleggen. Null zonder verkoopactie, met
 * minder dan twee maanden met verkopen of minder dan drie verkopen. Zuiver.
 */
export function leadsPerVerkoop(maanden: readonly Rij[] | null | undefined, focus: string): LeadsPerVerkoop | null {
  if (!maanden || maanden.length === 0 || !/^\d{4}-\d{2}$/.test(focus)) return null;
  const van = maandPlus(focus, -11);
  const per = new Map<string, { leads: number; verkopen: number }>();
  const acties = new Set<string>();
  for (const r of maanden) {
    const m = String(r.month ?? "").slice(0, 7);
    const naam = String(r.conversion_action_name ?? "").trim();
    const c = Number(r.conversions) || 0;
    if (!naam || m < van || m > focus || c <= 0) continue;
    const t = per.get(m) ?? { leads: 0, verkopen: 0 };
    const verkoop = VERKOOPACTIE.test(naam) && (Number(r.conversions_value) || 0) > 0;
    if (verkoop) { t.verkopen += c; acties.add(naam); } else t.leads += c;
    per.set(m, t);
  }
  // Review 17 december 2026, punt 2: alleen de maanden waarin de verkoopmeting DOORLOPEND en op niveau liep. Losse
  // verkopen van een paar per maand (een GA4-aankoop die af en toe vuurt) vóór de echte import gaven over twaalf maanden
  // een verhouding die twee tot tweeënhalf keer te hoog was (dezelfde vensterfout als jury-fout a). Terug vanaf de
  // nieuwste maand met verkopen: elke maand met verkopen van minstens VERKOOP_NIVEAU_MIN van het niveau (de mediaan van
  // de nieuwste drie maanden met verkopen); de eerste maand die daaronder valt (of nul heeft) sluit het venster af.
  const metVerkoop = [...per.keys()].sort().filter((m) => per.get(m)!.verkopen > 0);
  if (metVerkoop.length === 0) return null;
  const nieuwste = metVerkoop.slice(-3).map((m) => per.get(m)!.verkopen).sort((a, b) => a - b);
  const niveau = nieuwste[Math.floor((nieuwste.length - 1) / 2)];
  const met: Array<[string, { leads: number; verkopen: number }]> = [];
  for (let m = metVerkoop.at(-1)!; m >= van; m = maandPlus(m, -1)) {
    const t = per.get(m);
    if (!t || t.verkopen <= 0 || t.verkopen < VERKOOP_NIVEAU_MIN * niveau) break;
    met.unshift([m, t]);
  }
  const leads = met.reduce((s, [, t]) => s + t.leads, 0), verkopen = met.reduce((s, [, t]) => s + t.verkopen, 0);
  if (met.length < 2 || verkopen < 3 || leads <= 0) return null;
  return { leads, verkopen, perVerkoop: Math.round((leads / verkopen) * 10) / 10, van: met[0][0], tot: met.at(-1)![0], verkoopacties: [...acties].sort() };
}

const nl1 = (x: number) => new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 1 }).format(x);

/** De vraag ter bevestiging, met de berekende verhouding; zonder berekening de open vraag zoals voorheen. */
export function leadVerkoopVraag(lpv: LeadsPerVerkoop | null): string {
  if (!lpv) return "Welke conversieacties tellen als lead en welke als verkoop, en welke waarde geeft u een lead?";
  const periode = lpv.van === lpv.tot ? maandTekst(lpv.van) : `${maandTekst(lpv.van)} t/m ${maandTekst(lpv.tot)}`;
  return `Over ${periode} (de maanden waarin de verkoopmeting doorlopend liep) telde de kolom Conversies ${nl1(lpv.leads)} leads op ${nl1(lpv.verkopen)} verkopen (${lpv.verkoopacties.map((a) => `"${a}"`).join(", ")}): ongeveer ${nl1(lpv.perVerkoop)} leads per verkoop. Klopt dat ongeveer met wat u ziet, en welke waarde geeft u dan een lead?`;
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
  // Pakket 1 (migratie 135, detectoren-sync-stand.ts): de catalogus uit Google Ads (status, issues, labels) is GEMETEN,
  // ook als de productprestaties niet binnenkwamen. Null: niet gemeten, de tekst zoals voorheen.
  const cat = catalogusDeel(blad);
  const catActie = cat?.problemen ? [catalogusActie(cat, opts.wanneer)] : [];
  // De vraag naar de custom labels vervalt als de catalogus ze gemeten heeft (GTIN en MPN blijven een vraag).
  const attribuutVraag = cat?.labels ? FEEDVRAAG_ATTRIBUTEN.replace(" en custom labels (bijvoorbeeld marge, prijsklasse of bestseller)", "") : FEEDVRAAG_ATTRIBUTEN;
  // Jury maandrun 17 december 2026, verbeterpunt 9: "vallen er producten buiten een campagne? Dat is in onze data niet te
  // zien" terwijl de catalogus het juist meet (557 producten in geen campagne): dan geen vraag, het staat in de tekst.
  const buitenVraag = cat?.geenCampagneGemeten ? [] : [FEEDVRAAG_BUITEN];
  if (stand.shoppingRijen === 0) {
    const reden = `Shopping draaide${shoppingAandeel ? ` (${v(shoppingAandeel)} van de kosten)` : ""}, maar ${stand.mislukt ? "het ophalen van de productdata mislukte in onze sync" : "onze sync leverde geen productrijen"}. Dit is een datagat aan onze kant, geen fout in het account of de feed: ${cat ? "de productprestaties zijn niet bekeken." : "custom labels, producttypes en productprestaties zijn niet bekeken."}${cat ? ` ${cat.tekst}` : ""}`;
    return {
      regel: "S-01", detector: "productdata", uitkomst: "niet_beoordeeld", label: "productniveau niet opgehaald",
      toelichting: reden, bewijs: [...ids(shoppingAandeel), ...(cat?.bewijs ?? [])], zekerheid: "hoog", redenNietBeoordeeld: reden,
      gevolgen: { ...geenGevolgen(), verboden: ["geen_feedconclusie_zonder_productdata"], vragen: [attribuutVraag, ...buitenVraag], kandidaatActies: catActie },
    };
  }
  const vragen = [labels || cat?.labels ? FEEDVRAAG_ATTRIBUTEN.replace(" en custom labels (bijvoorbeeld marge, prijsklasse of bestseller)", "") : FEEDVRAAG_ATTRIBUTEN, ...buitenVraag];
  const catZin = cat ? ` ${cat.tekst}` : "";
  const catBewijs = cat?.bewijs ?? [];
  // Niet alle productrijen geladen: het aandeel gaat over de duurste rijen en beslist niet over bucketing.
  const deel = labels ? null : blad.feiten.find((f) => f.niveau === "account" && f.basis === BASIS_LABEL_DEKKING_AFGEKAPT) ?? null;
  if (deel) {
    return {
      regel: "S-01", detector: "productdata", uitkomst: "groen", label: "productniveau opgehaald; custom labels alleen in de geladen productrijen geteld",
      toelichting: `${v(deel)} van de kosten van de geladen Shopping-productrijen zit op producten met een custom label. Niet alle productrijen kwamen binnen: of de feed op prestatie is ingedeeld, is hiermee niet te zeggen.${catZin}`,
      bewijs: [...ids(deel, shoppingAandeel), ...catBewijs], zekerheid: "laag", gevolgen: { ...geenGevolgen(), vragen: [attribuutVraag, ...buitenVraag], kandidaatActies: catActie },
    };
  }
  if (!labels || labels.waarde >= DREMPELS.customLabelsMinDekking) {
    return {
      regel: "S-01", detector: "productdata", uitkomst: "groen",
      label: labels ? "productniveau opgehaald; custom labels in gebruik" : "productniveau opgehaald; custom labels niet te zien",
      toelichting: `${labels ? `${v(labels)} van de kosten van de Shopping-producten zit op producten met een custom label. Welke indeling de labels maken, is een vraag.` : "Er zijn productrijen, maar de custom labels zijn niet geladen."}${catZin}`,
      bewijs: [...ids(labels, shoppingAandeel), ...catBewijs], zekerheid: "middel", gevolgen: { ...geenGevolgen(), vragen, kandidaatActies: catActie },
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
    toelichting: `Maar ${v(labels)} van de kosten van de Shopping-producten zit op producten met een custom label: de feed is niet op prestatie of marge ingedeeld.${catZin}`,
    bewijs: [...ids(labels, shoppingAandeel), ...catBewijs], zekerheid: "middel",
    gevolgen: { ...geenGevolgen(), vragen, kandidaatActies: [...catActie, kandidaat] },
  };
}

// ── C6b: te weinig conversiedata voor slim bieden ───────────────────────────

/** 8b: één campagne op slim bieden onder de lat: is dat met dit volume haalbaar? */
export const vraagSlimHaalbaar = (naam: string): string =>
  `${q(naam)} biedt slim maar haalt geen dertig conversies per maand: is het volume er te vergroten, of is een ruimer doel of handmatig bieden tot het volume er is beter?`;
/** 8b: één campagne op handmatig bieden onder de lat: is de overstap naar slim bieden haalbaar? */
export const vraagOverstapHaalbaar = (naam: string): string =>
  `${q(naam)} biedt handmatig en haalt geen dertig conversies per maand: groeit het volume daar, zodat een overstap naar slim bieden later haalbaar is?`;

const SLIM: ReadonlySet<Strategiesoort> = new Set<Strategiesoort>(["max_conversies", "max_conversiewaarde", "doel_cpa", "doel_roas"]);
const HANDMATIG: ReadonlySet<Strategiesoort> = new Set<Strategiesoort>(["handmatig", "max_klikken"]);

/**
 * C6b (A-06; gouden standaard P3, antwoord van de specialist van 9 december, bindend). Per campagne die het
 * structuurvenster draaide (dezelfde feiten als C1: BASIS_STRUCTUUR, conversies over vijf volle maanden; met
 * minstens DREMPELS.structuurMinAandeelKosten van de kosten over het venster, zodat een catch-campagne van
 * centen niet meetelt) het gemiddelde per maand MET KOSTEN, tegen de lat van
 * DREMPELS.slimBiedenMinConversiesPerMaand. Oranje als minstens DREMPELS.slimBiedenGrootDeelCampagnes van
 * die campagnes eronder zit: "te weinig conversiedata voor slim bieden". Performance Max telt mee (die biedt
 * altijd slim), maar staat apart: "één campagne onder de lat" en bundelen gaan, net als in C1, over de andere.
 * Zit er maar één (andere) campagne onder de lat, dan oranje als die slim biedt en anders groen, altijd met de vraag
 * of slim bieden (of de overstap ernaartoe) met dat volume haalbaar is (8b; review C-d, punt 8). Bij handmatige CPC
 * of Max. klikken: de overstap is pas haalbaar met meer conversies per
 * campagne (bundelen, C1, alleen als er meerdere campagnes onder de lat zitten: aanvulling 8b), en "handmatige
 * CPC is verouderd" is geen oordeel (verbod). Een overstap naar slim bieden is verboden, ook bij een groene meting
 * (geen_slim_bieden_zonder_volume, afgedwongen in kiesActies). Shopping op Max. klikken staat erbij als risico (L-03).
 */
export interface SlimBiedenOpties {
  strategieen: readonly CampagneStrategie[] | null | undefined;
  bundels?: boolean;
  /** ads_conversion_action_monthly (per actie per campagne): dezelfde acties (vraag 4) en de acties per campagne (vraag 13). */
  conversieactieMaanden?: readonly Rij[] | null;
  /** De primaire acties van het account (namen), uit de sync; null: onbekend. */
  primaireActies?: readonly string[] | null;
  /** De meetlichten (meting-lichten.ts): vraag 8 (waardebieden bij een kapotte waarde). */
  lichten?: MeetLichten;
  /** Is de meting rood: de portfolio-kandidaat wacht dan op de meetfix (vraag 6). */
  metingRood?: boolean;
  /** Campagnes met een budgetwijziging in de geladen geschiedenis vanaf de focusmaand; null: geschiedenis niet geladen. */
  budgetGewijzigd?: ReadonlySet<string> | null;
  wanneer?: string;
}

/** De gemiddelde conversies per maand MET KOSTEN van een niveau over maanden van..tot (blad, zonder basis). */
function perMaandMetKosten(blad: FeitenBlad, niveau: "account" | "campagne", naam: string, van: string, tot: string): { perMaand: number | null; maanden: number; kosten: number; conv: number } {
  const reeks = (metriek: "kosten" | "conversies") => blad.feiten.filter((f) => f.niveau === niveau && f.naam === naam && f.metriek === metriek && f.relatie === "waarde" && !f.basis && !f.campagne
    && /^\d{4}-\d{2}$/.test(f.periode) && f.periode >= van && f.periode <= tot);
  const kosten = reeks("kosten").filter((f) => f.waarde > 0);
  const maanden = new Set(kosten.map((f) => f.periode));
  const conv = reeks("conversies").filter((f) => maanden.has(f.periode)).reduce((x, f) => x + f.waarde, 0);
  return { perMaand: maanden.size > 0 ? conv / maanden.size : null, maanden: maanden.size, kosten: kosten.reduce((x, f) => x + f.waarde, 0), conv };
}

/** Kosten, klikken en conversies van een campagne over de maanden van..tot; null als een maand kosten of klikken mist. */
function somOver(blad: FeitenBlad, naam: string, van: string, tot: string): { kosten: number; klikken: number; conv: number; ids: string[] } | null {
  const uit = { kosten: 0, klikken: 0, conv: 0, ids: [] as string[] };
  for (let m = van; m <= tot; m = maandPlus(m, 1)) {
    const f = (metriek: "kosten" | "klikken" | "conversies") => blad.feiten.find((x) => x.niveau === "campagne" && x.naam === naam && x.metriek === metriek && x.relatie === "waarde" && !x.basis && !x.campagne && x.periode === m) ?? null;
    const k = f("kosten"), c = f("klikken"), cv = f("conversies");
    if (!k || !c) return null;
    uit.kosten += k.waarde; uit.klikken += c.waarde; uit.conv += cv?.waarde ?? 0;
    uit.ids.push(k.id, c.id);
  }
  return uit;
}

const DAGEN = (maand: string) => new Date(Date.UTC(Number(maand.slice(0, 4)), Number(maand.slice(5, 7)), 0)).getUTCDate();

/**
 * C6b met de lat van specialist 8c en de antwoorden van de eigenaar (10 dec 2026; biedlat.ts). Per campagne van het
 * structuurvenster de band (onder 15, grijs 15-30, veilig vanaf 30) in `biedbanden`, met het gemiddelde over twaalf
 * maanden als context (vraag 14); het account per maand (vraag 4) en of alle campagnes dezelfde acties gebruiken
 * (`zelfdeActies`). Het oordeel per overstap (kiesActies, keurBiedOverstap) leest de band van DIE campagne, niet meer een
 * verbod voor het hele account. 15-30 heet "mogelijk, met risico", nooit fout. Daarnaast: een nieuw account krijgt het
 * startadvies (vraag 3), een portfolio-kandidaat (vraag 13), bieden op waarde bij een kapotte waarde een risico en soms
 * een vraag (vraag 8), en Google's aanbevelingen voor PMax en Demand Gen als bijzaak (vraag 19).
 */
export function diagnoseSlimBieden(blad: FeitenBlad, opts: SlimBiedenOpties): Concept {
  const lichten = opts.lichten ?? { telling: "onbekend", waarde: "onbekend", waardeTelt: true, actiesBekend: false };
  const [van] = structuurVenster(blad.focusMaand).split("..");
  const account = perMaandMetKosten(blad, "account", "account", van, blad.focusMaand);
  const accountMaanden = perMaandMetKosten(blad, "account", "account", "0000-00", blad.focusMaand).maanden;
  if (!blad.feiten.some((f) => f.basis === BASIS_STRUCTUUR && f.niveau === "campagne")) {
    // Vraag 3 (verduidelijking 3): een nieuw account start met handmatige CPC of Max. klikken.
    if (nieuwAccount(accountMaanden)) {
      const perMaand = perMaandMetKosten(blad, "account", "account", "0000-00", blad.focusMaand).perMaand;
      const convFeit = blad.feiten.find((f) => f.niveau === "account" && f.metriek === "conversies" && f.relatie === "waarde" && !f.basis && f.periode === blad.focusMaand) ?? null;
      const zelfdeNieuw = zelfdeActies(opts.conversieactieMaanden, opts.primaireActies ? [...opts.primaireActies] : null, "0000-00", blad.focusMaand);
      // Verduidelijking 3 (10 dec 2026): naar Max. conversies zodra het HELE account dertig per maand haalt op dezelfde
      // acties. Haalt het nieuwe account dat al, dan geen startadvies "handmatig tot dertig": de overstap naar Max.
      // conversies zonder doel keurt kiesActies (keurBiedOverstap: account >= 30, dezelfde acties, T groen). Een doel per
      // campagne blijft weg tot er vijf maanden zijn (het verbod hieronder; review beslisbomen, punt 3).
      if (perMaand !== null && perMaand >= DREMPELS.accountMaxZonderDoelMin) {
        return {
          regel: "B5b", detector: "bieden", uitkomst: "groen",
          label: "nieuw account dat al dertig conversies per maand haalt: Max. conversies zonder doel kan, een doel per campagne pas met vijf maanden data",
          toelichting: `Het account draait nog geen vijf volle maanden${convFeit ? `; conversies in ${maandTekst(blad.focusMaand)} ${v(convFeit)}` : ""}, maar haalt gemiddeld dertig of meer conversies per maand${zelfdeNieuw === true ? " uit dezelfde primaire acties" : zelfdeNieuw === false ? ", niet alle campagnes uit dezelfde acties" : "; of alle campagnes dezelfde acties gebruiken, is niet bekend"} (eigenaar, vraag 3).`,
          bewijs: ids(convFeit), zekerheid: "middel", accountPerMaand: perMaand, zelfdeActies: zelfdeNieuw,
          gevolgen: { ...geenGevolgen(), verboden: ["geen_slim_bieden_zonder_volume", "geen_handmatig_verouderd"], vragen: zelfdeNieuw === true ? [] : ["Gebruiken alle campagnes de conversiedoelen van het account (dezelfde acties)? Alleen dan telt de data van het hele account mee voor Max. conversies."] },
        };
      }
      return {
        regel: "B5b", detector: "bieden", uitkomst: "oranje",
        label: "nieuw account: starten met handmatige CPC of Max. klikken tot het account dertig conversies per maand haalt",
        toelichting: `Het account draait nog geen vijf volle maanden${convFeit ? `; conversies in ${maandTekst(blad.focusMaand)} ${v(convFeit)}` : ""}. Max. conversies pas als het hele account dertig per maand haalt op dezelfde acties (eigenaar, vraag 3).`,
        bewijs: ids(convFeit), zekerheid: "middel", accountPerMaand: perMaand ?? undefined, zelfdeActies: zelfdeNieuw,
        gevolgen: { ...geenGevolgen(), verboden: ["geen_slim_bieden_zonder_volume", "geen_handmatig_verouderd"], kandidaatActies: [startadvies({ accountPerMaand: perMaand, bewijs: ids(convFeit), wanneer: opts.wanneer ?? "deze maand" })] },
      };
    }
    return {
      regel: "A-06", detector: "bieden", uitkomst: "niet_beoordeeld", label: "conversiedata voor slim bieden niet te beoordelen",
      toelichting: "Geen vijf volle maanden campagnecijfers.", bewijs: [], zekerheid: "laag",
      redenNietBeoordeeld: "Geen vijf volle maanden campagnecijfers: het aantal conversies per campagne per maand is niet te tellen.", gevolgen: geenGevolgen(),
    };
  }
  // Dezelfde campagnes en dezelfde lat als de structuurdiagnose (vensterCampagnes, onderDeLat; 8b).
  const { venster, leden } = vensterCampagnes(blad, opts.strategieen);
  if (leden.length === 0) {
    return {
      regel: "A-06", detector: "bieden", uitkomst: "niet_beoordeeld", label: "conversiedata voor slim bieden niet te beoordelen",
      toelichting: "Geen campagne met een noemenswaardig deel van de kosten over het venster.", bewijs: [], zekerheid: "laag",
      redenNietBeoordeeld: "Geen campagne met een noemenswaardig deel van de kosten over het venster.", gevolgen: geenGevolgen(),
    };
  }
  // De banden (8c) met het gemiddelde over twaalf maanden als context (vraag 14), en de acties per campagne (vraag 4, 13).
  const acties = actiesPerCampagne(opts.conversieactieMaanden, van, blad.focusMaand);
  const zelfde = zelfdeActies(opts.conversieactieMaanden, opts.primaireActies ? [...opts.primaireActies] : null, van, blad.focusMaand);
  const strat = new Map((opts.strategieen ?? []).map((c) => [c.naam, c] as const));
  const banden: Biedband[] = leden.map((l) => ({
    campagne: l.naam, type: l.type, strategie: l.strategie, perMaand: l.perMaand,
    perMaand12: perMaandMetKosten(blad, "campagne", l.naam, maandPlus(blad.focusMaand, -11), blad.focusMaand).perMaand,
    band: biedband(l.perMaand), acties: acties.get(l.naam) ?? null,
  }));
  const onder = leden.filter(onderDeLat).sort((a, b) => a.perMaand - b.perMaand);
  const aandeelOnder = (onder.length / leden.length) * 100;
  const groot = onder.length > 0 && aandeelOnder >= DREMPELS.slimBiedenGrootDeelCampagnes;
  // Performance Max telt mee voor "te weinig data" (hij biedt altijd slim), maar apart: de structuurdiagnose laat
  // hem buiten (geen portfoliostrategie, B-06), dus "één campagne onder de lat" en "bundelen" gaan over de andere.
  // Zo noemen structuur en bieden dezelfde campagnes, met PMax er los bij (review C-d, punt 12).
  const isPmax = (l: { type: string }) => l.type === "PERFORMANCE_MAX";
  const pmaxOnder = onder.filter(isPmax);
  const bundelbaar = onder.filter((l) => !isPmax(l));
  const slim = bundelbaar.filter((l) => SLIM.has(l.strategie));
  const handmatig = bundelbaar.filter((l) => HANDMATIG.has(l.strategie));
  const grijs = banden.filter((b) => b.band === "grijs").map((b) => b.campagne);
  const lijst = (xs: typeof onder) => xs.slice(0, 8).map((l) => `${q(l.naam)} ${v(l.conv)}`).join(", ");
  // Aanvulling 8b van de specialist (bindend): bundelen is alleen een route als er MEERDERE campagnes onder
  // de lat zitten, en dan alleen als de structuurdiagnose er een bundel van maakt (zelfde type en strategie):
  // anders noemde deze tekst "bundelen" terwijl C1 geen bundel had. Met één is er niets om te bundelen; dan
  // alleen de vraag of slim bieden met dit volume haalbaar is.
  const een = bundelbaar.length < DREMPELS.structuurMinCampagnesOnder;
  const bundelen = !een && (opts.bundels ?? true);
  // L-03 (de specialist: "Max. klikken is niet altijd de way to go"): Shopping op Max. klikken stuurt op
  // klikken, niet op conversies. Een risico om te benoemen, geen fout; ook als de campagne genoeg conversies haalt.
  const shopping = new Set((opts.strategieen ?? []).filter((c) => c.type.toUpperCase() === "SHOPPING").map((c) => c.naam));
  const shoppingKlikken = leden.filter((l) => l.strategie === "max_klikken" && shopping.has(l.naam));
  // Vraag 19 (B): Google's aanbevelingen voor PMax en Demand Gen, een bijzaak (nooit een fout).
  const bijzaken = leden.map((l) => {
    const c = strat.get(l.naam);
    const kosten = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === l.naam && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && f.periode === blad.focusMaand)?.waarde ?? null;
    const conv = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === l.naam && f.metriek === "conversies" && f.relatie === "waarde" && !f.basis && f.periode === blad.focusMaand)?.waarde ?? null;
    return googleAanbeveling({ campagne: l.naam, type: l.type, dagbudget: c?.dagbudget ?? null, cpa: kosten !== null && conv ? kosten / conv : null, conversiesMaand: conv, dagenInMaand: DAGEN(blad.focusMaand), doel: c?.doel ?? null });
  }).filter((x): x is string => !!x);
  // Vraag 8 (A met het signaal uit C): bieden op waarde bij een kapotte waarde: risico, en bij onbenut budget een vraag.
  const opWaarde = (opts.strategieen ?? []).filter((c) => c.actief && (c.strategie === "doel_roas" || c.strategie === "max_conversiewaarde"));
  const waardeRisico = opWaarde.map((c) => waardebiedenBijKapotteMeting({
    campagne: c.naam, lichten, dagbudget: c.dagbudget, dagen: DAGEN(blad.focusMaand),
    kosten: blad.feiten.find((f) => f.niveau === "campagne" && f.naam === c.naam && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && f.periode === blad.focusMaand)?.waarde ?? null,
    budgetGewijzigd: opts.budgetGewijzigd ? opts.budgetGewijzigd.has(c.naam) : null,
  })).filter((x): x is NonNullable<typeof x> => !!x);
  // Vraag 4: een campagne die AL op Max. conversies zonder doel staat onder de lat, is geen fout; wel de vraag of het
  // account het volume haalt (alleen als het account of de acties het niet dragen).
  const accountDraagt = account.perMaand !== null && account.perMaand >= DREMPELS.accountMaxZonderDoelMin && zelfde === true;
  const maxZonderDoel = accountDraagt ? [] : banden.filter((b) => b.band !== "veilig" && b.strategie === "max_conversies" && (strat.get(b.campagne)?.doelBron === "geen" || strat.get(b.campagne)?.doel == null));
  const toelichting = [
    bundelbaar.length > 0 ? `Onder de dertig conversies per campagne per maand (conversies over ${venster}): ${lijst(bundelbaar)}` : pmaxOnder.length === 0 ? `Elke campagne met kosten haalde over ${venster} gemiddeld dertig conversies per maand of meer` : "",
    pmaxOnder.length > 0 ? `Performance Max onder de dertig per maand (biedt altijd slim; hoort niet in een bundel, B-06): ${lijst(pmaxOnder)}` : "",
    // Specialist 8c: de grijze zone is "mogelijk, met risico", nooit fout.
    grijs.length > 0 ? `in de grijze zone (vijftien tot dertig per maand: slim bieden met een doel mogelijk, met risico; dertig is veilig): ${grijs.slice(0, 6).map(q).join(", ")}` : "",
    slim.length > 0 ? `op slim bieden zonder genoeg data: ${slim.slice(0, 6).map((l) => q(l.naam)).join(", ")}` : "",
    handmatig.length > 0 ? `op handmatige CPC of Max. klikken: ${handmatig.slice(0, 6).map((l) => q(l.naam)).join(", ")}; de overstap naar slim bieden is daar pas haalbaar met meer conversies per campagne${bundelen ? " (bundelen, B-06)" : een ? ": met één campagne onder de lat is er niets te bundelen, de vraag is of het volume groeit" : ": geen bundel met hetzelfde type en dezelfde strategie, de vraag is of het volume per campagne groeit"}` : "",
    slim.length > 0 && een ? `met één campagne onder de lat is er niets te bundelen: of slim bieden met dit volume haalbaar is (een ruimer doel, of terug naar handmatig tot het volume er is), is een vraag, geen versnippering` : "",
    shoppingKlikken.length > 0 ? `Shopping op Max. klikken (${shoppingKlikken.slice(0, 6).map((l) => q(l.naam)).join(", ")}): die strategie stuurt op klikken, niet op conversies; een risico, geen fout (L-03)` : "",
    // Vraag 4: Max. conversies zonder doel mag onder de lat als het hele account dertig per maand haalt op dezelfde acties.
    account.perMaand !== null ? `het hele account haalde over ${venster} ${account.perMaand >= DREMPELS.accountMaxZonderDoelMin ? "dertig of meer" : "minder dan dertig"} conversies per maand${zelfde === true ? ", uit dezelfde primaire acties" : zelfde === false ? ", maar niet alle campagnes uit dezelfde acties" : "; of alle campagnes dezelfde acties gebruiken, is niet bekend"}` : "",
    // Vraag 14: twaalf maanden als context, de band hangt er niet van af.
    banden.some((b) => b.perMaand12 !== null && Math.abs((b.perMaand12 ?? 0) - b.perMaand) >= 1) ? "over twaalf maanden ligt het gemiddelde per campagne anders dan over het venster; de lat telt het venster" : "",
    ...waardeRisico.map((w) => w.risico),
    ...bijzaken,
    // Pakket 1 (migratie 135): wat Google zelf over het slim bieden meldt (leerfase, beperkt), gemeten.
    biedStatusDeel(opts.strategieen).tekst,
    opts.strategieen ? "" : "de biedstrategieën zijn niet geladen",
  ].filter(Boolean).join("; ");
  // Vraag 3 (verduidelijking 3): drijft Max. conversies de CPC te hard op? CPC over de laatste drie maanden tegen de drie
  // ervoor (cpcSignaal); met de CPA boven het doel een portfolio met max. CPA en max. CPC, zonder doel een vraag.
  const klantDoelCpa = blad.feiten.find((f) => f.niveau === "account" && f.basis === BASIS_DOEL && f.metriek === "cpa" && f.relatie === "waarde")?.waarde ?? null;
  const cpcActies: KandidaatActie[] = [];
  const cpcVragen: string[] = [];
  for (const l of leden.filter((x) => x.strategie === "max_conversies")) {
    const nu = somOver(blad, l.naam, maandPlus(blad.focusMaand, -2), blad.focusMaand);
    const eerder = somOver(blad, l.naam, maandPlus(blad.focusMaand, -5), maandPlus(blad.focusMaand, -3));
    if (!nu || !eerder) continue;
    const c = strat.get(l.naam);
    const doel = klantDoelCpa ?? (c && c.doelBron !== "geen" && c.doel != null && c.doel > 0 ? c.doel : null);
    const sig = cpcSignaal({ cpcVoor: eerder.klikken > 0 ? eerder.kosten / eerder.klikken : null, cpcNa: nu.klikken > 0 ? nu.kosten / nu.klikken : null, cpa: nu.conv > 0 ? nu.kosten / nu.conv : null, doelCpa: doel });
    if (sig === "kandidaat") cpcActies.push(cpcPortfolioActie({ campagne: l.naam, bewijs: [...nu.ids, ...eerder.ids].slice(0, 8), wanneer: wachtOpMeetfix("portfolio-biedstrategie", opts.metingRood ?? false) ?? opts.wanneer ?? "deze maand" }));
    else if (sig === "vraag") cpcVragen.push(`${q(l.naam)} staat op Max. conversies en de klikprijs steeg over de laatste drie maanden met meer dan een vijfde tegenover de drie ervoor: welk doel per conversie geldt? Ligt de CPA erboven, dan begrenst een portfolio-biedstrategie met max. CPA en max. CPC de klikprijs.`);
  }
  const extraVragen = [...waardeRisico.flatMap((w) => (w.vraag ? [w.vraag] : [])), ...maxZonderDoel.slice(0, 1).map((b) => vraagMaxZonderDoel(b.campagne)), ...cpcVragen.slice(0, 2)];
  // Vraag 13 (C): een portfolio-kandidaat, eerder dan samenvoegen; bij een rode meting na de meetfix (vraag 6).
  const cpa = new Map(leden.map((l) => {
    const r = perMaandMetKosten(blad, "campagne", l.naam, van, blad.focusMaand);
    return [l.naam, r.conv > 0 ? r.kosten / r.conv : NaN] as const;
  }).filter(([, c]) => Number.isFinite(c)));
  const groepen = portfolioGroepen(banden, cpa).map((g) => g.map((b) => b.campagne));
  const velden = { biedbanden: banden, accountPerMaand: account.perMaand ?? undefined, zelfdeActies: zelfde, portfolioGroepen: groepen, ...(bijzaken.length > 0 ? { bijzaken } : {}) };
  const portfolio = [...portfolioKandidaten(banden, cpa, {
    wanneer: wachtOpMeetfix("portfolio-biedstrategie", opts.metingRood ?? false) ?? opts.wanneer ?? "deze maand",
    bewijs: (namen) => ids(...leden.filter((l) => namen.includes(l.naam)).map((l) => l.conv)),
  }), ...cpcActies.slice(0, 1)];
  // Aanvulling 8b: bij één campagne onder de lat geen versnippering, maar WEL kritisch op de biedstrategie en het
  // volume. Niet alleen in de toelichting van een groene diagnose (review C-d, punt 8): de vraag gaat mee, en op slim
  // bieden is het oranje op die campagne (het algoritme stuurt daar nu op te weinig data).
  const enkele = !groot && een && bundelbaar.length === 1 ? bundelbaar[0] : null;
  if (enkele && (SLIM.has(enkele.strategie) || HANDMATIG.has(enkele.strategie))) {
    const opSlim = SLIM.has(enkele.strategie);
    return {
      regel: "A-06", detector: "bieden", uitkomst: opSlim ? "oranje" : "groen",
      label: opSlim
        ? "één campagne op slim bieden haalt geen dertig conversies per maand: is slim bieden met dat volume haalbaar?"
        : "genoeg conversiedata voor slim bieden in de meeste campagnes; één campagne op handmatig bieden zit eronder",
      toelichting: `${toelichting}.`, bewijs: ids(...onder.map((l) => l.conv)).slice(0, 8), zekerheid: "middel", campagnes: onder.map((l) => l.naam), ...velden,
      gevolgen: { ...geenGevolgen(), vragen: [opSlim ? vraagSlimHaalbaar(enkele.naam) : vraagOverstapHaalbaar(enkele.naam), ...extraVragen], kandidaatActies: portfolio },
    };
  }
  if (!groot) {
    return {
      regel: "A-06", detector: "bieden", uitkomst: maxZonderDoel.length > 0 || waardeRisico.length > 0 ? "oranje" : "groen",
      label: maxZonderDoel.length > 0 ? "genoeg conversiedata in de meeste campagnes; een campagne op Max. conversies zonder doel zit onder de lat: is het volume haalbaar?" : "genoeg conversiedata voor slim bieden in de meeste campagnes",
      toelichting: `${toelichting}.`, bewijs: ids(...onder.map((l) => l.conv)).slice(0, 8), zekerheid: "middel", campagnes: onder.map((l) => l.naam), ...velden,
      gevolgen: { ...geenGevolgen(), vragen: extraVragen, kandidaatActies: portfolio },
    };
  }
  // Het label zegt hoeveel het is, zonder getal (labels gaan door de cijferpoort): één campagne is niet "het
  // grootste deel", en precies de helft ook niet (review C-c, punt 9).
  // Jury maandrun 18 december 2026, punt 7: de toets telt alleen campagnes die het venster grotendeels draaiden (BASIS_STRUCTUUR).
  // Jonge campagnes met kosten in de focusmaand vallen daarbuiten; het label spreekt dan over de GETOETSTE campagnes, en weegt
  // de jonge set meer dan de helft van de kosten van de focusmaand, dan zegt het label dat erbij (het oordeel blijft over de
  // getoetste set; het verbod op slim bieden met een doel blijft staan, want ook de jonge campagnes hebben die data nog niet).
  // Review van 19 december 2026 (nit): eerder stond hier "geen label over het hele account", wat de code niet deed.
  const jong = jongeCampagnes(blad, new Set(blad.feiten.filter((f) => f.basis === BASIS_STRUCTUUR && f.niveau === "campagne").map((f) => f.naam)));
  const getoetst = jong.campagnes.length > 0;
  const wie = leden.length === 1 ? `de enige ${getoetst ? "getoetste " : ""}campagne met noemenswaardige kosten haalt geen` : aandeelOnder === 100 ? (getoetst ? "geen van de getoetste campagnes haalt" : "geen enkele campagne haalt") : aandeelOnder > 50 ? `het grootste deel van de ${getoetst ? "getoetste " : ""}campagnes haalt geen` : `de helft van de ${getoetst ? "getoetste " : ""}campagnes haalt geen`;
  const jongZin = getoetst ? `; jonge campagnes (nog geen drie van de vijf maanden in het venster, niet getoetst): ${jong.campagnes.slice(0, 4).map((c) => `${q(c.naam)}${c.conv ? ` ${v(c.conv)} in ${maandTekst(blad.focusMaand)}` : ""}`).join(", ")}` : "";
  return {
    regel: "A-06", detector: "bieden", uitkomst: "oranje",
    label: `te weinig conversiedata voor slim bieden: ${wie} dertig conversies per maand${grijs.length > 0 ? " (een deel in de grijze zone: mogelijk, met risico)" : ""}${jong.aandeel > 50 ? "; het grootste deel van de kosten zit in jonge campagnes die nog niet te toetsen zijn" : ""}`,
    toelichting: `${toelichting}${jongZin}.`,
    bewijs: ids(...onder.map((l) => l.conv)).slice(0, 8), zekerheid: opts.strategieen ? "hoog" : "middel", campagnes: onder.map((l) => l.naam), ...velden,
    // Niet geen_waardebieden_advies: dat verbod hoort bij de meting (A-01) en zijn tekst zegt "zolang de meting
    // niet klopt". Dit verbod geldt ook bij een groene meting, met een eigen reden (review C-c, punt 2). Sinds de
    // beslisbomen (8c, vraag 4) keurt kiesActies de overstap per campagne tegen haar band; dit verbod is de terugval
    // voor een campagne zonder band.
    gevolgen: { ...geenGevolgen(), verboden: ["geen_slim_bieden_zonder_volume", "geen_handmatig_verouderd"], vragen: extraVragen, kandidaatActies: portfolio },
  };
}

/**
 * De campagnes met kosten in de focusmaand die NIET in de getoetste set staan (jury maandrun 18 december 2026, punt 7), met hun
 * conversies in de focusmaand en hun aandeel in de kosten van de focusmaand samen (0..100). Puur.
 */
export function jongeCampagnes(blad: FeitenBlad, getoetst: ReadonlySet<string>): { campagnes: Array<{ naam: string; conv: BladFeit | null; kosten: number }>; aandeel: number } {
  const kaal = (f: BladFeit) => f.niveau === "campagne" && f.relatie === "waarde" && !f.basis && !f.campagne && f.periode === blad.focusMaand;
  const acc = blad.feiten.find((f) => f.niveau === "account" && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && f.periode === blad.focusMaand)?.waarde ?? 0;
  const campagnes = blad.feiten.filter((f) => kaal(f) && f.metriek === "kosten" && f.waarde > 0 && !getoetst.has(f.naam) && f.waarde >= (acc * DREMPELS.structuurMinAandeelKosten) / 100)
    .map((f) => ({ naam: f.naam, kosten: f.waarde, conv: blad.feiten.find((x) => kaal(x) && x.naam === f.naam && x.metriek === "conversies") ?? null }))
    .sort((a, b) => b.kosten - a.kosten);
  return { campagnes, aandeel: acc > 0 ? (campagnes.reduce((x, c) => x + c.kosten, 0) / acc) * 100 : 0 };
}

/** Vraag 4: een campagne die al op Max. conversies zonder doel staat onder de lat: geen fout, wel de vraag. */
export const vraagMaxZonderDoel = (naam: string): string =>
  `${q(naam)} staat op Max. conversies zonder doel en haalt de lat per campagne niet: haalt het hele account dertig conversies per maand op dezelfde acties? Dan kan het zo blijven; anders is handmatige CPC of Max. klikken tot het volume er is het overwegen waard.`;
