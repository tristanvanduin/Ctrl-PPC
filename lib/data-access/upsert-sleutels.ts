// Elke upsert met onConflict in de code, en of de database er een passende unieke sleutel voor heeft.
//
// WAAROM DIT BESTAAT. Een upsert met `onConflict: "a,b"` wordt in Postgres `ON CONFLICT (a, b)`, en
// dat werkt alleen als er een unieke index of constraint is op PRECIES die kolommen, zonder WHERE en
// zonder expressies. Ontbreekt hij, dan faalt elke schrijfactie met 42P10. Bij de overzetting naar
// het huidige project zijn vijftien van die sleutels niet meegekomen (supabase-onderzoek van
// 5 december 2026, punt B1): dertien Google-datasets zouden bij de eerstvolgende sync falen, en de
// maandanalyse sloeg zijn voorbereide context al sinds april niet meer op, zonder dat iemand het zag.
// tsc, de tests en de build zien dit per definitie niet: de sleutel staat in de database, niet in de
// code. Deze module haalt de doelen uit de bron; scripts/check-upsert-sleutels.mjs legt ze tegen de
// live indexen.
//
// Een tweede val zit in NULL. Een gewone unieke index ziet twee rijen met NULL in een sleutelkolom
// als verschillend, dus ON CONFLICT botst nooit en elke sync voegt een nieuwe rij toe. Zo kwamen de
// 69 groepen dubbele rijen in google_ads_product_performance: campaign_id en ad_group_id zijn daar
// altijd NULL. Een sleutel met een kolom die NULL mag zijn, moet dus NULLS NOT DISTINCT hebben.
//
// ZUIVER, zonder imports: het poortscript laadt dit bestand rechtstreeks met node (die haalt de typen
// eraf), net als lib/eval/analyse-slagingen.ts.
//
// WAT HIER NIET IN ZIT: upserts zonder onConflict. Die botsen op de primaire sleutel, en PostgREST
// weigert een upsert op een tabel zonder primaire sleutel al bij de eerste aanroep, hardop.

/** Een upsertdoel: de tabel en de kolommen van zijn ON CONFLICT, in de volgorde van de code. */
export interface UpsertDoel {
  tabel: string;
  kolommen: string;
}

/** Een plek in de bron waar een upsert met onConflict staat. */
export interface UpsertVondst {
  bestand: string;
  regel: number;
  /** De tabel zoals hij in de code staat: een letterlijke naam, een constante, of een uitdrukking. */
  tabelExpr: string;
  kolommenExpr: string;
  /** Wat er uit de bron zelf af te leiden was. Leeg als een van beide pas at runtime bekend is. */
  doelen: UpsertDoel[];
}

/**
 * De plekken waarvan tabel of kolommen pas at runtime bekend zijn. Elke onherleidbare vondst moet
 * hier staan (de test eist dat, en ook dat elke regel hier nog een vondst heeft): zo kan er geen
 * upsert bijkomen die de poort niet ziet. `doelen` leest de bron waar dat kan, zodat een nieuwe
 * conflictTarget of dagtabel vanzelf meegaat; een vaste lijst alleen waar parsen meer kost dan het
 * oplevert, en dan met de reden erbij.
 */
export interface DynamischePlek {
  bestand: string;
  tabelExpr: string;
  kolommenExpr: string;
  reden: string;
  doelen: (bron: ReadonlyMap<string, string>) => UpsertDoel[];
}

export const DYNAMISCHE_PLEKKEN: readonly DynamischePlek[] = [
  // De doorgeefluiken: tabel en kolommen zijn parameters, de aanroepers worden apart gevonden.
  { bestand: "lib/sync/orchestrator.ts", tabelExpr: "table", kolommenExpr: "conflictColumns",
    reden: "upsertBatch/appendBatch: de aanroepen staan elders in dit bestand", doelen: () => [] },
  { bestand: "scripts/backfill-google-ads.ts", tabelExpr: "table", kolommenExpr: "conflictColumns",
    reden: "upsertBatch van de backfill: de aanroepen staan elders in dit bestand", doelen: () => [] },
  { bestand: "lib/microsoft/sync.ts", tabelExpr: "tabel", kolommenExpr: "onConflict",
    reden: "upsert() van de Microsoft-sync: de aanroepen staan elders in dit bestand", doelen: () => [] },
  {
    bestand: "lib/microsoft/sync.ts", tabelExpr: "spec.tabel", kolommenExpr: "\"client_id,date,entity_id\"",
    reden: "de drie dagtabellen uit DAG_SPECS",
    doelen: (bron) => {
      const tekst = bron.get("lib/microsoft/sync.ts") ?? "";
      const blok = /const DAG_SPECS = \[([\s\S]*?)\n\];/.exec(tekst)?.[1] ?? "";
      return [...blok.matchAll(/tabel:\s*"([a-z0-9_]+)"/g)].map((m) => ({ tabel: m[1], kolommen: "client_id,date,entity_id" }));
    },
  },
  {
    bestand: "lib/sync/kanaal-koppeling.ts", tabelExpr: "tabel", kolommenExpr: "\"client_id\"",
    reden: "koppelRij kiest per kanaal de koppeltabel",
    doelen: (bron) => {
      const tekst = bron.get("lib/sync/kanaal-koppeling.ts") ?? "";
      const blok = /export function koppelRij[\s\S]*?\n\}/.exec(tekst)?.[0] ?? "";
      return [...new Set([...blok.matchAll(/tabel:\s*"([a-z0-9_]+)"/g)].map((m) => m[1]))]
        .map((tabel) => ({ tabel, kolommen: "client_id" }));
    },
  },
  {
    bestand: "app/api/data/[table]/route.ts", tabelExpr: "table", kolommenExpr: "check.policy.conflictTarget",
    reden: "de generieke schrijfroute: tabel en conflictTarget komen uit lib/data-access/write-policy.ts",
    doelen: (bron) => {
      const tekst = bron.get("lib/data-access/write-policy.ts") ?? "";
      const doelen: UpsertDoel[] = [];
      // Elke tabel in de beleidskaart begint op een regel "  naam: {" (twee spaties); een
      // conflictTarget hoort bij de laatst geopende.
      let huidige: string | null = null;
      for (const regel of tekst.split("\n")) {
        const kop = /^ {2}([a-z0-9_]+): \{/.exec(regel);
        if (kop) huidige = kop[1];
        const ct = /conflictTarget:\s*"([^"]+)"/.exec(regel);
        if (ct && huidige) doelen.push({ tabel: huidige, kolommen: ct[1] });
      }
      return doelen;
    },
  },
];

/**
 * Tabellen waarvan de migratie klaarstaat maar nog niet gedraaid is (besluit eigenaar), en waarvan
 * de code het ontbreken opvangt. Zelfde begrip als KLAARGEZET in
 * scripts/check-datagrond.mjs. Bestaat de tabel eenmaal, dan geldt de sleutelregel gewoon weer.
 */
export const KLAARGEZETTE_TABELLEN: Readonly<Record<string, string>> = {
  meta_app_gebruikers: "migratie 112; de Meta-callback vangt een ontbrekende tabel op (lib/meta/gegevensverwijdering.ts)",
  ads_account_instellingen: "migratie 135 (GEDRAAID op 10 december 2026); zonder tabel schrijft de sync er niets in (lib/sync/pakket1.ts, bestaandeTabellen)",
  ads_auto_apply_abonnementen: "migratie 141 (NIET GEDRAAID); zonder tabel vraagt en schrijft de sync niets (lib/sync/pakket1.ts, bestaandeTabellen). Sleutel: de primaire sleutel client_id",
  meta_verwijderbevestigingen: "migratie 112; de verwijderroute antwoordt 503 zonder tabel (lib/meta/gegevensverwijdering.ts)",
  analyse_wachtrij: "migratie 145 (NIET GEDRAAID); zonder tabel draait trigger-sops het oude pad en claimt niemand (lib/scheduler/wachtrij-db.ts, beschikbaarheid). Sleutel: unique (client_id, channel, soort, cyclus) in 145",
};

// ── De bron lezen ───────────────────────────────────────────────────────────

/** Van `open` (de positie van een openingshaakje) naar de positie van het bijbehorende sluithaakje. */
function sluitend(tekst: string, open: number): number {
  const paren: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  const stapel: string[] = [];
  for (let i = open; i < tekst.length; i++) {
    const c = tekst[i];
    if (c === "\"" || c === "'" || c === "`") {
      // Strings overslaan; in een template literal tellen de haakjes van ${...} gewoon mee door
      // ze als string te zien: ze zijn in deze bestanden altijd gebalanceerd.
      for (i++; i < tekst.length && tekst[i] !== c; i++) if (tekst[i] === "\\") i++;
      continue;
    }
    if (c === "/" && tekst[i + 1] === "/") { i = tekst.indexOf("\n", i); if (i < 0) return -1; continue; }
    if (c === "/" && tekst[i + 1] === "*") { i = tekst.indexOf("*/", i); if (i < 0) return -1; i++; continue; }
    if (paren[c]) stapel.push(paren[c]);
    else if (c === ")" || c === "]" || c === "}") {
      if (stapel.pop() !== c) return -1;
      if (stapel.length === 0) return i;
    }
  }
  return -1;
}

/**
 * De tekst met commentaar vervangen door spaties (regeleinden blijven staan, dus de regelnummers
 * kloppen nog). Anders telt een voorbeeld in een kopcommentaar als upsert.
 */
export function zonderCommentaar(tekst: string): string {
  let uit = "";
  for (let i = 0; i < tekst.length; i++) {
    const c = tekst[i];
    if (c === "\"" || c === "'" || c === "`") {
      const eind = sluitendeString(tekst, i);
      if (eind < 0) return uit + tekst.slice(i);
      uit += tekst.slice(i, eind + 1);
      i = eind;
    } else if (c === "/" && tekst[i + 1] === "/") {
      const eind = tekst.indexOf("\n", i);
      const stop = eind < 0 ? tekst.length : eind;
      uit += " ".repeat(stop - i);
      i = stop - 1;
    } else if (c === "/" && tekst[i + 1] === "*") {
      const eind = tekst.indexOf("*/", i + 2);
      const stop = eind < 0 ? tekst.length : eind + 2;
      uit += tekst.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop - 1;
    } else uit += c;
  }
  return uit;
}

/** De argumenten van een aanroep, gesplitst op komma's op het bovenste niveau. */
function argumenten(binnen: string): string[] {
  const uit: string[] = [];
  let begin = 0;
  for (let i = 0; i < binnen.length; i++) {
    const c = binnen[i];
    if ("([{\"'`".includes(c)) {
      const eind = c === "(" || c === "[" || c === "{" ? sluitend(binnen, i) : sluitendeString(binnen, i);
      if (eind < 0) break;
      i = eind;
    } else if (c === ",") {
      uit.push(binnen.slice(begin, i).trim());
      begin = i + 1;
    }
  }
  const rest = binnen.slice(begin).trim();
  if (rest) uit.push(rest);
  return uit;
}

function sluitendeString(tekst: string, open: number): number {
  const q = tekst[open];
  for (let i = open + 1; i < tekst.length; i++) {
    if (tekst[i] === "\\") { i++; continue; }
    if (tekst[i] === q) return i;
  }
  return -1;
}

/** `const NAAM = "waarde"` (ook geëxporteerd), per naam. */
export function stringConstanten(tekst: string): Map<string, string> {
  const uit = new Map<string, string>();
  for (const m of tekst.matchAll(/\bconst\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*string\s*)?=\s*["']([^"'\n]*)["']/g)) uit.set(m[1], m[2]);
  return uit;
}

/** Alleen de geëxporteerde stringconstanten: die mogen in een ander bestand gebruikt worden. */
export function geexporteerdeConstanten(tekst: string): Map<string, string> {
  const uit = new Map<string, string>();
  for (const m of tekst.matchAll(/\bexport\s+const\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*string\s*)?=\s*["']([^"'\n]*)["']/g)) uit.set(m[1], m[2]);
  return uit;
}

/**
 * Een objectconstante met letterlijke waarden, als sleutel → waarde. Een waarde `schrijftabel("x")`
 * wordt via `feitentabellen` naar de fysieke tabel vertaald, zoals de code zelf doet.
 */
export function objectConstante(tekst: string, naam: string, feitentabellen: Readonly<Record<string, string>>): Map<string, string> | null {
  const m = new RegExp(`\\bconst\\s+${naam}\\b[^=]*=\\s*\\{`).exec(tekst);
  if (!m) return null;
  const open = m.index + m[0].length - 1;
  const eind = sluitend(tekst, open);
  if (eind < 0) return null;
  const uit = new Map<string, string>();
  for (const e of tekst.slice(open + 1, eind).matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(?:"([^"]+)"|schrijftabel\(\s*"([^"]+)"\s*\))/g)) {
    uit.set(e[1], e[2] ?? feitentabellen[e[3]] ?? e[3]);
  }
  return uit;
}

/** Een objectconstante uit dit bestand, of anders een geëxporteerde uit een ander bestand. */
export type ObjectZoeker = (naam: string, tekst: string) => Map<string, string> | null;

/** Een uitdrukking voor een tabel of een kolomlijst herleiden tot zijn mogelijke waarden. */
function herleid(
  expr: string, tekst: string, constanten: ReadonlyMap<string, string>, feitentabellen: Readonly<Record<string, string>>,
  objecten: ObjectZoeker,
): string[] | null {
  const e = expr.trim();
  const lit = /^["']([^"']*)["']$/.exec(e);
  if (lit) return [lit[1]];
  const st = /^schrijftabel\(\s*["']([^"']+)["']\s*\)$/.exec(e);
  if (st) return [feitentabellen[st[1]] ?? st[1]];
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(e)) {
    const eigen = stringConstanten(tekst).get(e);
    if (eigen !== undefined) return [eigen];
    const elders = constanten.get(e);
    return elders !== undefined ? [elders] : null;
  }
  const idx = /^([A-Za-z_][A-Za-z0-9_]*)\[\s*[A-Za-z_][A-Za-z0-9_.]*\s*\]$/.exec(e);
  if (idx) {
    const obj = objecten(idx[1], tekst);
    return obj ? [...new Set(obj.values())] : null;
  }
  return null;
}

/** Hulpfuncties die een upsert doorgeven: naam → [positie tabel, positie kolommen] in hun argumenten. */
const DOORGEEF_HULPJES: Record<string, [number, number]> = {
  upsertBatch: [1, 3],
  appendBatch: [1, 3],
  // De upsert van lib/microsoft/sync.ts: upsert(ctx, tabel, rijen, onConflict, bron).
  upsert: [1, 3],
};

/**
 * Alle upserts met onConflict in één bronbestand: `.from(T).upsert(rijen, { onConflict: K })` en de
 * aanroepen van de doorgeefhulpjes hierboven. `constanten` zijn de geëxporteerde stringconstanten
 * van de hele codebase (META_DAILY_CONFLICT en zo), `feitentabellen` is FEITENTABELLEN uit
 * lib/data-access/feitentabellen.ts.
 */
export function vindUpserts(
  bestand: string, bronTekst: string, constanten: ReadonlyMap<string, string>, feitentabellen: Readonly<Record<string, string>>,
  objecten: ObjectZoeker = (naam, t) => objectConstante(t, naam, feitentabellen),
): UpsertVondst[] {
  const tekst = zonderCommentaar(bronTekst);
  const uit: UpsertVondst[] = [];
  const regelVan = (pos: number) => tekst.slice(0, pos).split("\n").length;

  const voegToe = (pos: number, tabelExpr: string, kolommenExpr: string) => {
    let doelen: UpsertDoel[] = [];
    // Het paar `tabel` + `OBJ[tabel]`: de sleutels van het object zijn de tabellen, de waarden de
    // kolommen (DAG_SLEUTELS in de orchestrator).
    const paar = new RegExp(`^([A-Za-z_][A-Za-z0-9_]*)\\[\\s*${tabelExpr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\]$`).exec(kolommenExpr.trim());
    const obj = paar ? objecten(paar[1], tekst) : null;
    if (obj) {
      doelen = [...obj].map(([tabel, kolommen]) => ({ tabel, kolommen }));
    } else {
      const tabellen = herleid(tabelExpr, tekst, constanten, feitentabellen, objecten);
      const kolommen = herleid(kolommenExpr, tekst, constanten, feitentabellen, objecten);
      if (tabellen && kolommen) for (const t of tabellen) for (const k of kolommen) doelen.push({ tabel: t, kolommen: k });
    }
    uit.push({ bestand, regel: regelVan(pos), tabelExpr: tabelExpr.trim(), kolommenExpr: kolommenExpr.trim(), doelen });
  };

  // 1. De methode .upsert(...) op een .from(...)-keten, of op een variabele die er een vasthoudt.
  for (const m of tekst.matchAll(/\.upsert\s*\(/g)) {
    const open = m.index! + m[0].length - 1;
    const eind = sluitend(tekst, open);
    if (eind < 0) continue;
    const args = argumenten(tekst.slice(open + 1, eind));
    if (args.length < 2) continue;
    const kolommenExpr = onConflictUit(args[1]);
    if (kolommenExpr === null) continue;
    voegToe(m.index!, tabelVan(tekst, m.index!), kolommenExpr);
  }

  // 2. De doorgeefhulpjes, als losse aanroep (niet hun definitie, niet als methode).
  for (const m of tekst.matchAll(/(^|[^.\w])(upsertBatch|appendBatch|upsert)\s*\(/gm)) {
    const voor = tekst.slice(Math.max(0, m.index! - 20), m.index! + m[1].length);
    if (/function\s*$/.test(voor)) continue;
    const [ti, ki] = DOORGEEF_HULPJES[m[2]];
    const open = m.index! + m[0].length - 1;
    const eind = sluitend(tekst, open);
    if (eind < 0) continue;
    const args = argumenten(tekst.slice(open + 1, eind));
    // De Microsoft-upsert neemt de context als eerste argument; een andere losse upsert( is iets anders.
    if (m[2] === "upsert" && args[0] !== "ctx") continue;
    if (args.length <= ki) continue;
    // `null` als kolommen: de upsert botst op de primaire sleutel (de entiteiten van de Microsoft-sync).
    if (args[ki].trim() === "null") continue;
    voegToe(m.index! + m[1].length, args[ti], args[ki]);
  }

  return uit.sort((a, b) => a.regel - b.regel);
}

/**
 * De onConflict-uitdrukking uit het optie-argument van een .upsert(, of null als er met zekerheid
 * GEEN onConflict is (dan botst de upsert op de primaire sleutel en hoort hij hier niet).
 *
 * Alleen een letterlijk object zonder spread en zonder onConflict is met zekerheid zonder. Al het
 * andere (opties in een variabele, `{ ...OPTS }`, een onConflict die een template met ${...} of een
 * aanroep is) wordt een vondst met een uitdrukking die `herleid` niet kent: hij komt dan in
 * `onverklaard` en de poort faalt hardop. Stil overslaan zou precies de upsert verbergen die met
 * 42P10 faalt, en de belofte van DYNAMISCHE_PLEKKEN breken.
 */
function onConflictUit(optieArg: string): string | null {
  const a = optieArg.trim();
  if (a === "undefined" || a === "null") return null;
  // `p ? { onConflict: ... } : undefined` (de generieke schrijfroute): elke tak apart.
  const tak = ternair(a);
  if (tak) {
    const [ja, nee] = tak.map(onConflictUit);
    if (ja !== null && nee !== null && ja !== nee) return `<opties ${a}>`;
    return ja ?? nee;
  }
  if (!a.startsWith("{")) return `<opties ${a}>`;
  const eind = sluitend(a, 0);
  if (eind !== a.length - 1) return `<opties ${a}>`;
  let spread = false;
  for (const eigenschap of argumenten(a.slice(1, -1))) {
    if (eigenschap.startsWith("...")) { spread = true; continue; }
    if (eigenschap === "onConflict") return "onConflict";
    const m = /^(?:onConflict|"onConflict"|'onConflict')\s*:\s*([\s\S]+)$/.exec(eigenschap);
    if (m) {
      const waarde = m[1].trim();
      // Een template zonder ${...} is gewoon een letterlijke string.
      const tpl = /^`([^`$]*)`$/.exec(waarde);
      return tpl ? `"${tpl[1]}"` : waarde;
    }
  }
  return spread ? `<opties ${a}>` : null;
}

/** `c ? x : y` op het bovenste niveau als [x, y], anders null. `?.` en `??` zijn geen ternair. */
function ternair(a: string): [string, string] | null {
  let vraag = -1, diepte = 0;
  for (let i = 0; i < a.length; i++) {
    const c = a[i];
    if (c === "(" || c === "[" || c === "{") { const e = sluitend(a, i); if (e < 0) return null; i = e; continue; }
    if (c === "\"" || c === "'" || c === "`") { const e = sluitendeString(a, i); if (e < 0) return null; i = e; continue; }
    if (c === "?") {
      if (a[i + 1] === "." || a[i + 1] === "?") { i++; continue; }
      if (vraag < 0) vraag = i; else diepte++;
    } else if (c === ":" && vraag >= 0) {
      if (diepte === 0) return [a.slice(vraag + 1, i).trim(), a.slice(i + 1).trim()];
      diepte--;
    }
  }
  return null;
}

/**
 * De tabeluitdrukking voor een .upsert( op positie `pos`: de dichtstbijzijnde .from( in dezelfde
 * opdracht, of anders de .from( waaraan de ontvanger (`const from = admin.from(table)`) is gebonden.
 * Lukt geen van beide, dan "<onbekend>": de vondst telt dan toch, en moet in DYNAMISCHE_PLEKKEN.
 */
function tabelVan(tekst: string, pos: number): string {
  const ervoor = tekst.slice(0, pos);
  const van = ervoor.lastIndexOf(".from(");
  if (van >= 0 && !/;/.test(ervoor.slice(van))) {
    const eind = sluitend(tekst, van + ".from".length);
    if (eind > 0) return tekst.slice(van + ".from(".length, eind);
  }
  const ontvanger = /([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(ervoor)?.[1];
  if (ontvanger) {
    const binding = new RegExp(`\\bconst\\s+${ontvanger}\\s*=\\s*[^;]*?\\.from\\(`).exec(ervoor);
    if (binding) {
      const open = binding.index + binding[0].length - 1;
      const eind = sluitend(tekst, open);
      if (eind > 0) return tekst.slice(open + 1, eind);
    }
  }
  return "<onbekend>";
}

/** De dynamische plek die bij een onherleidbare vondst hoort, of null. */
export function dynamischePlekVoor(v: UpsertVondst, plekken: readonly DynamischePlek[] = DYNAMISCHE_PLEKKEN): DynamischePlek | null {
  return plekken.find((p) => p.bestand === v.bestand && p.tabelExpr === v.tabelExpr && p.kolommenExpr === v.kolommenExpr) ?? null;
}

// ── Tegen de database leggen ────────────────────────────────────────────────

/** Een unieke index zoals pg_index hem beschrijft (de poort vraagt hem live op). */
export interface UniekeIndex {
  tabel: string;
  naam: string;
  /** Leeg bij een expressie-index: die kan geen arbiter zijn voor een kolomlijst. */
  kolommen: string[];
  heeftExpressie: boolean;
  predicaat: string | null;
  /** false bij een uitgestelde (deferrable) constraint: ON CONFLICT weigert die als arbiter. */
  direct: boolean;
  nullsNotDistinct: boolean;
}

export interface Tabelinfo {
  /** r (tabel), p (gepartitioneerd), v (view), m (materialized view), ... */
  soort: string;
  /** Kolommen die NULL mogen zijn. */
  nullbaar: ReadonlySet<string>;
}

export function kolomLijst(kolommen: string): string[] {
  return kolommen.split(",").map((k) => k.trim()).filter(Boolean);
}

/**
 * De index die Postgres als arbiter kiest voor ON CONFLICT (kolommen): uniek, dezelfde kolomVERZAMELING
 * (de volgorde maakt niet uit), geen WHERE, geen expressie, niet uitgesteld. PostgREST geeft geen
 * WHERE mee, dus een gedeeltelijke unieke index past nooit.
 */
export function passendeIndex(tabel: string, kolommen: string[], indexen: readonly UniekeIndex[]): UniekeIndex | null {
  const gezocht = [...new Set(kolommen)].sort().join(",");
  return indexen.find((i) =>
    i.tabel === tabel && !i.heeftExpressie && i.predicaat === null && i.direct &&
    [...new Set(i.kolommen)].sort().join(",") === gezocht
  ) ?? null;
}

export type Oordeel =
  | { soort: "ok"; index: string }
  | { soort: "klaargezet"; reden: string }
  | { soort: "fout"; reden: string };

export function beoordeelDoel(
  doel: UpsertDoel, indexen: readonly UniekeIndex[], tabellen: ReadonlyMap<string, Tabelinfo>,
  klaargezet: Readonly<Record<string, string>> = KLAARGEZETTE_TABELLEN,
): Oordeel {
  const info = tabellen.get(doel.tabel);
  if (!info) {
    if (klaargezet[doel.tabel]) return { soort: "klaargezet", reden: klaargezet[doel.tabel] };
    return { soort: "fout", reden: `tabel ${doel.tabel} bestaat niet` };
  }
  if (info.soort !== "r" && info.soort !== "p") {
    return { soort: "fout", reden: `${doel.tabel} is geen tabel (relkind ${info.soort}); schrijf naar de fysieke tabel (lib/data-access/feitentabellen.ts)` };
  }
  const kolommen = kolomLijst(doel.kolommen);
  const index = passendeIndex(doel.tabel, kolommen, indexen);
  if (!index) {
    const bijna = indexen.filter((i) => i.tabel === doel.tabel && [...i.kolommen].sort().join(",") === [...kolommen].sort().join(","));
    const waarom = bijna.length > 0
      ? ` (wel ${bijna.map((i) => i.naam).join(", ")}, maar met WHERE, expressie of uitgesteld)`
      : "";
    return { soort: "fout", reden: `geen unieke sleutel op (${kolommen.join(", ")})${waarom}: elke upsert faalt met 42P10` };
  }
  const nullbaar = kolommen.filter((k) => info.nullbaar.has(k));
  if (nullbaar.length > 0 && !index.nullsNotDistinct) {
    return {
      soort: "fout",
      reden: `${index.naam} past, maar ${nullbaar.join(", ")} mag NULL zijn en de index is niet NULLS NOT DISTINCT: ` +
        "een rij met NULL daarin botst nooit, en elke sync voegt hem opnieuw toe",
    };
  }
  return { soort: "ok", index: index.naam };
}

// ── De hele codebase ────────────────────────────────────────────────────────

/** Een doel met de plekken waar het vandaan komt. */
export interface DoelMetHerkomst extends UpsertDoel {
  plekken: string[];
}

export interface Inventaris {
  vondsten: UpsertVondst[];
  /** Elk (tabel, kolommen)-paar een keer, gesorteerd. */
  doelen: DoelMetHerkomst[];
  /** Vondsten die niet uit de bron te herleiden zijn en ook niet in DYNAMISCHE_PLEKKEN staan. */
  onverklaard: UpsertVondst[];
  /** Regels in DYNAMISCHE_PLEKKEN zonder vondst meer: weg ermee, anders zegt de lijst niets. */
  verweesd: DynamischePlek[];
}

/**
 * De inventaris over alle bronbestanden (pad relatief aan de repo → inhoud, zonder tests).
 * FEITENTABELLEN wordt uit lib/data-access/feitentabellen.ts gelezen, zodat een schrijftabel("x")
 * de fysieke tabel oplevert, net als in de code.
 */
export function inventaris(bron: ReadonlyMap<string, string>, plekken: readonly DynamischePlek[] = DYNAMISCHE_PLEKKEN): Inventaris {
  const feitentabellen = Object.fromEntries(objectConstante(bron.get("lib/data-access/feitentabellen.ts") ?? "", "FEITENTABELLEN", {}) ?? []);
  const constanten = new Map<string, string>();
  for (const tekst of bron.values()) for (const [k, v] of geexporteerdeConstanten(tekst)) constanten.set(k, v);

  const objecten: ObjectZoeker = (naam, tekst) => {
    const eigen = objectConstante(tekst, naam, feitentabellen);
    if (eigen) return eigen;
    const huis = [...bron.values()].find((t) => new RegExp(`\\bexport\\s+const\\s+${naam}\\b`).test(t));
    return huis ? objectConstante(huis, naam, feitentabellen) : null;
  };
  const vondsten = [...bron].flatMap(([bestand, tekst]) => vindUpserts(bestand, tekst, constanten, feitentabellen, objecten));
  const perSleutel = new Map<string, DoelMetHerkomst>();
  const voeg = (d: UpsertDoel, plek: string) => {
    const sleutel = `${d.tabel}|${kolomLijst(d.kolommen).join(",")}`;
    const bestaand = perSleutel.get(sleutel) ?? { tabel: d.tabel, kolommen: kolomLijst(d.kolommen).join(","), plekken: [] };
    if (!bestaand.plekken.includes(plek)) bestaand.plekken.push(plek);
    perSleutel.set(sleutel, bestaand);
  };

  const onverklaard: UpsertVondst[] = [];
  const gebruikt = new Set<DynamischePlek>();
  for (const v of vondsten) {
    if (v.doelen.length > 0) { for (const d of v.doelen) voeg(d, `${v.bestand}:${v.regel}`); continue; }
    const plek = dynamischePlekVoor(v, plekken);
    if (!plek) { onverklaard.push(v); continue; }
    gebruikt.add(plek);
    for (const d of plek.doelen(bron)) voeg(d, `${v.bestand}:${v.regel}`);
  }
  const doelen = [...perSleutel.values()].sort((a, b) => a.tabel.localeCompare(b.tabel) || a.kolommen.localeCompare(b.kolommen));
  return { vondsten, doelen, onverklaard, verweesd: plekken.filter((p) => !gebruikt.has(p)) };
}
