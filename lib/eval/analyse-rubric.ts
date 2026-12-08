// De beoordelingsschaal voor een analyse van een ECHT account (fase 0 van "analysekwaliteit naar 8+").
//
// ── WAAROM DIT ER MOET ZIJN ─────────────────────────────────────────────────
//
// De eerste echte maandanalyse (gads-3905031513, november 2026, run van 8 december) kreeg van de
// jury 3,5 en van zichzelf 8,7 en 9,2 ("Red flags: Geen"). Bijna alle losse cijfers klopten tot op
// de cent, maar het hoofdverhaal ("acute breuk in november") bestond niet in de eigen dertien
// maanden data, de aanbevelingen gingen over "Account: Account", een datagat van onze sync werd de
// klant aangerekend als kapotte Merchant Center-koppeling, en "CPA 86,0% stijgt t.o.v. vorige maand"
// was in werkelijkheid de afstand tot het accountgemiddelde (de CPA daalde 31,4%).
//
// Een gewogen gemiddelde van onderdelen laat zo'n analyse op een 6 of 7 uitkomen: leesbaar, veel
// juiste cijfers, veel acties. Daarom eerst PLAFONDS: een fout van deze soort zet een harde
// bovengrens, hoe goed de rest ook is. Een analyse met een verkeerde hoofddiagnose is geen 7 omdat
// hij netjes geschreven is.
//
// ── DE SCHAAL ───────────────────────────────────────────────────────────────
//
// Vijf onderdelen, elk 0-10, gewogen (som 1):
//   diagnose      0,30  klopt het hoofdverhaal met de data over de hele reeks, niet alleen de maand?
//   volledigheid  0,20  dekt hij de checklist van een senior (SENIOR_CHECKLIST hieronder)?
//   acties        0,25  juist en concreet: campagne, ingreep, onderbouwing, verwacht effect
//   prioritering  0,15  staat het belangrijkste bovenaan, en spreekt de top de stappen niet tegen?
//   leesbaarheid  0,10  kan de klant het lezen: kort, een taal, een getalnotatie, geen interne velden
//
// Plafonds (het laagste dat geldt, wint):
//   getalfout          5  een fout of verkeerd gelabeld getal (ander label, andere periode, andere richting)
//   hoofddiagnose_fout 4  de hoofddiagnose is fout
//   actie_onvolledig   6  een actie zonder campagne, onderbouwing of verwacht effect
//   datagat_als_feit   5  een gat in ONZE data gepresenteerd als feit over het account
//
// Een plafond geldt alleen met bewijs (een citaat of een verwijzing naar de data): een plafond
// zonder bewijs is over een maand niet meer van een vergissing te onderscheiden. Een getalfout kan
// ook uit de cijfercontrole komen (lib/eval/cijfercontrole.ts): "verkeerd gelabeld" daar is een
// KANDIDAAT, die de beoordelaar bevestigt; de detector raadt labels en kan zich vergissen.
//
// Zuiver en zonder IO. Getest in lib/eval/__analyse_rubric_test.ts.

export type RubricOnderdeel = "diagnose" | "volledigheid" | "acties" | "prioritering" | "leesbaarheid";

export const RUBRIC_GEWICHTEN: Readonly<Record<RubricOnderdeel, number>> = {
  diagnose: 0.3,
  volledigheid: 0.2,
  acties: 0.25,
  prioritering: 0.15,
  leesbaarheid: 0.1,
};

export const RUBRIC_ONDERDELEN = Object.keys(RUBRIC_GEWICHTEN) as RubricOnderdeel[];

export type PlafondSoort = "getalfout" | "hoofddiagnose_fout" | "actie_onvolledig" | "datagat_als_feit";

export const PLAFONDS: Readonly<Record<PlafondSoort, { max: number; omschrijving: string }>> = {
  getalfout: { max: 5, omschrijving: "een fout of verkeerd gelabeld getal" },
  hoofddiagnose_fout: { max: 4, omschrijving: "een verkeerde hoofddiagnose" },
  actie_onvolledig: { max: 6, omschrijving: "een actie zonder campagne, onderbouwing of verwacht effect" },
  datagat_als_feit: { max: 5, omschrijving: "een datagat gepresenteerd als feit over het account" },
};

/**
 * Wat een senior PPC'er in een maandanalyse van een echt Google Ads-account verwacht. Opgesteld uit
 * de jury van 8 december (punt 4, "wat mist"); algemeen geformuleerd, niet voor een klant. Een item
 * dat voor een account niet van toepassing is (geen Shopping, geen showroom), telt niet mee.
 */
export const SENIOR_CHECKLIST = [
  { id: "meting", vraag: "Conversieaudit: wat telt als primaire conversie, vaste of dynamische waarde, waarde per conversie over de reeks" },
  { id: "reeks", vraag: "De maand in de reeks van 12-13 maanden en jaar op jaar, met de spreiding, voordat iets 'acuut' heet" },
  { id: "verklaring_mix", vraag: "Een verschuiving verklaard per campagnetype of eigen keuze voordat 'de markt' de schuld krijgt" },
  { id: "biedstrategie", vraag: "Biedstrategie per campagne naast de conversiekwaliteit (bieden op leads, op waarde, handmatig)" },
  { id: "shopping_feed", vraag: "Shopping en feed: afkeuringen, productprestaties, bieden" },
  { id: "dode_campagnes", vraag: "Campagnes die aan staan maar niet of nauwelijks uitgeven" },
  { id: "recente_wijzigingen", vraag: "Recente wijzigingen van de klant geevalueerd in plaats van opnieuw geadviseerd" },
  { id: "geo", vraag: "Geo en locatie-intentie (plaatsnamen, 'near me', showroomgebied)" },
  { id: "seizoen", vraag: "Seizoen en piekperiodes expliciet afgewogen" },
  { id: "segmenten_volume", vraag: "Apparaat- en uuradvies alleen over meerdere maanden, op waarde en met genoeg orders" },
  { id: "valuta", vraag: "Bedragen in de valuta van het account, zonder benchmarks in een andere valuta" },
  { id: "samenvatting", vraag: "Een korte samenvatting bovenaan met hooguit 5 acties: campagne, ingreep, eigenaar, datum, verwacht effect" },
] as const;

export type ChecklistId = (typeof SENIOR_CHECKLIST)[number]["id"];
export type ChecklistDekking = "ja" | "half" | "nee" | "nvt";

/**
 * Het cijfer voor volledigheid uit de checklist: ja telt 1, half 0,5, nee 0, nvt telt niet mee.
 * Een ontbrekend item telt als nee: wat niet beoordeeld is, is niet gedekt. Null als alles nvt is.
 */
export function volledigheidsCijfer(dekking: Partial<Record<ChecklistId, ChecklistDekking>>): number | null {
  let teller = 0;
  let noemer = 0;
  for (const item of SENIOR_CHECKLIST) {
    const d = dekking[item.id] ?? "nee";
    if (d === "nvt") continue;
    noemer += 1;
    teller += d === "ja" ? 1 : d === "half" ? 0.5 : 0;
  }
  return noemer === 0 ? null : (10 * teller) / noemer;
}

export interface PlafondOverschrijding {
  soort: PlafondSoort;
  /** Citaat of verwijzing naar de data. Verplicht: een plafond zonder bewijs wordt geweigerd. */
  bewijs: string;
}

export interface RubricBeoordeling {
  onderdelen: Record<RubricOnderdeel, number>;
  overschrijdingen: PlafondOverschrijding[];
}

export interface RubricUitslag {
  /** Het gewogen gemiddelde van de onderdelen, zonder plafond. */
  gewogen: number;
  /** Het laagste plafond dat geldt, of null zonder overschrijdingen. */
  plafond: number | null;
  /** De plafondsoorten die dat laagste plafond zetten (er kunnen er meer even laag zijn). */
  bindend: PlafondSoort[];
  /** Het eindcijfer: het minimum van gewogen en plafond, op een decimaal. */
  eind: number;
  /** Per plafondsoort hoe vaak hij is vastgesteld. */
  perSoort: Partial<Record<PlafondSoort, number>>;
}

function rond1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Het eindcijfer van een analyse. Gooit bij een onderdeel dat ontbreekt of buiten 0-10 valt, en bij
 * een overschrijding zonder bewijs: een stil ontbrekend onderdeel zou als 0 of als "niet meegewogen"
 * gelezen kunnen worden, en beide veranderen de uitslag zonder dat iemand het ziet.
 */
export function beoordeelAnalyse(b: RubricBeoordeling): RubricUitslag {
  let gewogen = 0;
  for (const o of RUBRIC_ONDERDELEN) {
    const c = b.onderdelen[o];
    if (typeof c !== "number" || !Number.isFinite(c) || c < 0 || c > 10) {
      throw new Error(`analyse-rubric: onderdeel ${o} moet een cijfer van 0 tot 10 zijn, kreeg ${String(c)}`);
    }
    gewogen += c * RUBRIC_GEWICHTEN[o];
  }
  const perSoort: Partial<Record<PlafondSoort, number>> = {};
  for (const o of b.overschrijdingen) {
    if (!(o.soort in PLAFONDS)) throw new Error(`analyse-rubric: onbekende plafondsoort ${String(o.soort)}`);
    if (!o.bewijs || !o.bewijs.trim()) throw new Error(`analyse-rubric: plafond ${o.soort} zonder bewijs`);
    perSoort[o.soort] = (perSoort[o.soort] ?? 0) + 1;
  }
  const soorten = Object.keys(perSoort) as PlafondSoort[];
  const plafond = soorten.length ? Math.min(...soorten.map((s) => PLAFONDS[s].max)) : null;
  const bindend = plafond === null ? [] : soorten.filter((s) => PLAFONDS[s].max === plafond);
  const eind = rond1(plafond === null ? gewogen : Math.min(gewogen, plafond));
  return { gewogen: rond1(gewogen), plafond, bindend, eind, perSoort };
}

/** Een regel tekst voor een rapport: "3,1 (plafond 4: hoofddiagnose_fout; gewogen 5,2)". */
export function rubricRegel(u: RubricUitslag): string {
  const nl = (n: number) => n.toFixed(1).replace(".", ",");
  if (u.plafond === null) return `${nl(u.eind)} (geen plafond; gewogen ${nl(u.gewogen)})`;
  return `${nl(u.eind)} (plafond ${u.plafond}: ${u.bindend.join(", ")}; gewogen ${nl(u.gewogen)})`;
}
