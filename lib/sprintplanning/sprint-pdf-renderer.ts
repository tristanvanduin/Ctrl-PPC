// De sprintplanning als PDF (react-pdf). Tekent alleen wat sprintPdfOpbouw (./sprint-pdf-opbouw.ts)
// heeft samengesteld; hier zit geen keuze over welke taak erin hoort.
//
// Huisstijl zoals het klantrapport (lib/client-reports/pdf-renderer.ts): navy en het oranje accent,
// Helvetica, een voet met paginanummer. Het logo komt van de route: het bureaulogo met white label,
// anders het merklogo als dat bestand er is (lib/client-reports/rapport-merk.ts). Geen merktekst,
// net als het klantrapport. Liggend A4: zes kolommen met een taaktekst van een volle zin passen er
// staand niet naast elkaar zonder dat de taak in drie regels breekt.

import React from "react";
import { Document, Page, Text, View, Image, Font, renderToBuffer } from "@react-pdf/renderer";
import type { SprintPdfGroep, SprintPdfOpbouw, SprintPdfRij, SprintPdfSectie } from "./sprint-pdf-opbouw";

Font.registerHyphenationCallback((woord: string) => [woord]);

const E = React.createElement;

const k = {
  oranje: "#E87722",
  navy: "#0F1D2F",
  inkt: "#0A1628",
  g700: "#374151", g500: "#6b7280", g400: "#9ca3af", g200: "#e5e7eb", g100: "#f3f4f6", g50: "#f9fafb",
  rood: "#dc2626", groen: "#059669", wit: "#ffffff",
};

/** Dezelfde kleuren als de kolommen van het bord (sprint-planning.tsx, BOARD_BORDER). */
const STATUS_KLEUR: Record<string, string> = {
  ongoing: "#7c3aed",
  in_planning: "#ca8a04",
  todo: "#2563eb",
  backlog: "#9ca3af",
  done: "#059669",
  expired: "#dc2626",
};

const RAND = 40;
/** Bovenmarge van elke pagina: ruimte voor de vervolgkop (zie VervolgKop). */
const BOVEN = 60;
/** De voorpagina begint waar hij zonder vervolgkop begon. */
const VOORKOP_OMHOOG = 26;

/** Kolommen van de takentabel: breedte in punten, of flex voor de taak. */
const KOLOMMEN: ReadonlyArray<{ kop: string; breedte?: number; sleutel: keyof SprintPdfRij }> = [
  { kop: "Week", breedte: 42, sleutel: "week" },
  { kop: "Taak", sleutel: "taak" },
  { kop: "Kanaal", breedte: 72, sleutel: "kanaal" },
  { kop: "Verantwoordelijke", breedte: 118, sleutel: "verantwoordelijke" },
  { kop: "Looptijd", breedte: 82, sleutel: "looptijd" },
  { kop: "Metrics", breedte: 104, sleutel: "metrics" },
];

export interface SprintPdfProps {
  klantNaam: string;
  /** YYYY-MM-DD, de dag van het document. */
  datum: string;
  huidigeWeek: number;
  opbouw: SprintPdfOpbouw;
  logoUrl?: string;
  klantLogoUrl?: string;
}

export function datumLang(datum: string): string {
  const d = new Date(`${datum}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return datum;
  return new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(d);
}

function kolomStijl(breedte?: number) {
  return breedte ? { width: breedte, paddingRight: 8 } : { flex: 1, paddingRight: 12 };
}

function Kop({ p }: { p: SprintPdfProps }) {
  const selectie = [p.opbouw.filterLabel, p.opbouw.kanaalLabel ? `kanaal ${p.opbouw.kanaalLabel}` : null].filter(Boolean).join(", ");
  return E(View, { style: { marginBottom: 18, marginTop: -VOORKOP_OMHOOG } },
    E(View, { style: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" } },
      E(View, { style: { flex: 1 } },
        E(Text, { style: { fontSize: 7.5, fontWeight: "bold", color: k.oranje, letterSpacing: 1.2, textTransform: "uppercase", marginBottom: 6 } }, "Sprintplanning"),
        E(Text, { style: { fontSize: 22, fontWeight: "bold", color: k.navy, marginBottom: 4 } }, p.klantNaam),
        E(Text, { style: { fontSize: 9, color: k.g500 } }, `Week ${p.huidigeWeek} · ${datumLang(p.datum)} · ${selectie}`),
      ),
      E(View, { style: { flexDirection: "row", alignItems: "center", gap: 12 } },
        p.klantLogoUrl ? E(Image, { src: p.klantLogoUrl, style: { height: 40, maxWidth: 120, objectFit: "contain" as const } }) : null,
        p.logoUrl ? E(Image, { src: p.logoUrl, style: { height: 40, maxWidth: 120, objectFit: "contain" as const } }) : null,
      ),
    ),
    E(View, { style: { width: 32, height: 3, backgroundColor: k.oranje, borderRadius: 1.5, marginTop: 12, marginBottom: 12 } }),
    // Telling per status: in één oogopslag waar het werk staat.
    E(View, { style: { flexDirection: "row", flexWrap: "wrap", gap: 8 } },
      E(Tegel, { label: "Taken", waarde: String(p.opbouw.totaal), kleur: k.navy }),
      ...p.opbouw.secties.map((s) => E(Tegel, { key: s.status, label: s.label, waarde: String(s.aantal), kleur: STATUS_KLEUR[s.status] ?? k.g400 })),
    ),
  );
}

function Tegel({ label, waarde, kleur }: { label: string; waarde: string; kleur: string }) {
  return E(View, { style: { width: 92, paddingVertical: 7, paddingHorizontal: 10, backgroundColor: k.g50, borderRadius: 4, borderLeftWidth: 3, borderLeftColor: kleur } },
    E(Text, { style: { fontSize: 16, fontWeight: "bold", color: k.inkt } }, waarde),
    E(Text, { style: { fontSize: 7.5, color: k.g500, marginTop: 1 } }, label),
  );
}

function Kolomkop() {
  return E(View, { style: { flexDirection: "row", paddingVertical: 5, paddingHorizontal: 8, borderBottomWidth: 0.75, borderBottomColor: k.g200 } },
    ...KOLOMMEN.map((kol) => E(Text, { key: kol.kop, style: { ...kolomStijl(kol.breedte), fontSize: 6.5, fontWeight: "bold", color: k.g500, textTransform: "uppercase", letterSpacing: 0.6 } }, kol.kop)),
  );
}

// ── Vervolgkop ──────────────────────────────────────────────────────────────
//
// Review 16 december 2026: een sectie die over een pagina doorliep (Verlopen), begon op de volgende
// pagina zonder sectiekop en zonder kolomkoppen. react-pdf kent geen kop die per blok herhaalt (een
// `fixed` kind binnen een sectie-View tekende hij op pagina's waar de sectie niet stond, en de
// sectie-View brak minPresenceAhead van de koppen), dus in twee rondes:
//   1. opmaken met onzichtbare merktekens die per sectiekop en per taak de pagina noteren;
//   2. opnieuw opmaken, nu met per pagina de kop van de sectie die er doorloopt.
// De vervolgkop staat absoluut in de bovenmarge, die op elke pagina even groot is: ronde 2 breekt
// dus op precies dezelfde plekken als ronde 1.

type Opname = (sleutel: string, status: string, pagina: number) => void;

function Merkteken({ sleutel, status, opname }: { sleutel: string; status: string; opname?: Opname }) {
  if (!opname) return null;
  return E(Text, {
    style: { position: "absolute", top: 0, left: 0, fontSize: 1, color: k.wit },
    render: ({ pageNumber }: { pageNumber: number }) => { opname(sleutel, status, pageNumber); return ""; },
  });
}

/** Per pagina de status van de sectie die bovenaan doorloopt, uit de merktekens van ronde 1. Puur. */
export function vervolgPerPagina(
  koppen: ReadonlyMap<string, number>,
  taken: ReadonlyArray<{ status: string; pagina: number }>,
  volgorde: readonly string[],
): Map<number, string> {
  const uit = new Map<number, string>();
  for (const { status, pagina } of taken) {
    const kop = koppen.get(status);
    if (kop === undefined || kop >= pagina) continue;
    const huidig = uit.get(pagina);
    // Op één pagina kan maar één sectie doorlopen: de eerste in de volgorde.
    if (huidig === undefined || volgorde.indexOf(status) < volgorde.indexOf(huidig)) uit.set(pagina, status);
  }
  return uit;
}

function VervolgKop({ p, vervolg }: { p: SprintPdfProps; vervolg?: ReadonlyMap<number, string> }) {
  return E(View, {
    fixed: true,
    style: { position: "absolute", top: 22, left: RAND, right: RAND },
    render: ({ pageNumber }: { pageNumber: number }) => {
      const status = vervolg?.get(pageNumber);
      const s = status ? p.opbouw.secties.find((x) => x.status === status) : undefined;
      return s ? E(View, null, ...sectiekopInhoud(s, true)) : null;
    },
  });
}

function Rij({ r, status, opname }: { r: SprintPdfRij; status: string; opname?: Opname }) {
  return E(View, { wrap: false, style: { flexDirection: "row", paddingVertical: 5, paddingHorizontal: 8, borderBottomWidth: 0.5, borderBottomColor: k.g100 } },
    E(Merkteken, { sleutel: `taak:${r.id}`, status, opname }),
    ...KOLOMMEN.map((kol) => {
      const tekst = String(r[kol.sleutel]);
      if (kol.sleutel === "week") {
        const kleur = r.achter ? k.rood : r.dezeWeek ? k.groen : k.g700;
        return E(Text, { key: kol.kop, style: { ...kolomStijl(kol.breedte), fontSize: 8.5, color: kleur, fontWeight: r.achter || r.dezeWeek ? "bold" : "normal" } }, r.achter ? `${tekst} !` : tekst);
      }
      const isTaak = kol.sleutel === "taak";
      return E(Text, { key: kol.kop, style: { ...kolomStijl(kol.breedte), fontSize: isTaak ? 8.5 : 8, color: isTaak ? k.inkt : k.g700, lineHeight: 1.35 } }, tekst);
    }),
  );
}

function Groepskop({ g }: { g: SprintPdfGroep }) {
  const meta = [g.kanaal, g.ice ? `ICE ${g.ice}` : null, `${g.rijen.length} ${g.rijen.length === 1 ? "taak" : "taken"}`].filter(Boolean).join("  ·  ");
  // minPresenceAhead: een groepskop onderaan een pagina zonder taak eronder leest als een fout; dan
  // gaat hij mee naar de volgende pagina.
  return E(View, { wrap: false, minPresenceAhead: 34, style: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", backgroundColor: g.hypotheseId ? "#f5f3ff" : k.g50, paddingVertical: 6, paddingHorizontal: 8, borderRadius: 3, marginTop: 6 } },
    E(View, { style: { flex: 1, paddingRight: 16 } },
      E(Text, { style: { fontSize: 8.5, fontWeight: "bold", color: g.hypotheseId ? "#5b21b6" : k.g700, lineHeight: 1.35 } }, g.titel),
      g.verwachtResultaat
        ? E(Text, { style: { fontSize: 7.5, color: k.g500, marginTop: 2, lineHeight: 1.35 } }, `Verwacht resultaat: ${g.verwachtResultaat}`)
        : null,
    ),
    E(Text, { style: { fontSize: 7.5, color: k.g500, textAlign: "right" } }, meta),
  );
}

function sectiekopInhoud(s: SprintPdfSectie, vervolg: boolean): React.ReactElement[] {
  const kleur = STATUS_KLEUR[s.status] ?? k.g400;
  return [
    E(View, { key: "kop", style: { flexDirection: "row", alignItems: "center", marginBottom: 4 } },
      E(View, { style: { width: 4, height: 14, backgroundColor: kleur, borderRadius: 1, marginRight: 8 } }),
      E(Text, { style: { fontSize: 11, fontWeight: "bold", color: k.navy } }, vervolg ? `${s.label} (vervolg)` : s.label),
      E(Text, { style: { fontSize: 9, color: k.g500, marginLeft: 6 } }, `${s.aantal} ${s.aantal === 1 ? "taak" : "taken"}`),
    ),
    E(Kolomkop, { key: "kolommen" }),
  ];
}

function Sectiekop({ s, opname }: { s: SprintPdfSectie; opname?: Opname }) {
  // Sectiekop en kolomkoppen samen, en alleen met ruimte voor een groepskop en een taak eronder.
  return E(View, { wrap: false, minPresenceAhead: 80, style: { marginTop: 14 } },
    E(Merkteken, { sleutel: `kop:${s.status}`, status: s.status, opname }),
    ...sectiekopInhoud(s, false),
  );
}

/**
 * Een sectie als platte rij elementen direct onder de pagina. Geneste onbreekbare blokken (kop plus
 * eerste rij in één wrap=false) legde react-pdf onderaan een pagina over elkaar heen in plaats van ze
 * door te schuiven (gezien bij de eerste render); minPresenceAhead op de koppen doet hetzelfde werk.
 */
function sectieElementen(s: SprintPdfSectie, opname?: Opname): React.ReactElement[] {
  const uit: React.ReactElement[] = [E(Sectiekop, { key: `kop-${s.status}`, s, opname })];
  for (const g of s.groepen) {
    const sleutel = `${s.status}-${g.hypotheseId ?? "los"}`;
    uit.push(E(Groepskop, { key: `g-${sleutel}`, g }));
    for (const r of g.rijen) uit.push(E(Rij, { key: `r-${sleutel}-${r.id}`, r, status: s.status, opname }));
  }
  return uit;
}

function Voet({ p }: { p: SprintPdfProps }) {
  return E(View, { fixed: true, style: { position: "absolute", bottom: 18, left: RAND, right: RAND, flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderTopWidth: 0.5, borderTopColor: k.g200, paddingTop: 6 } },
    E(Text, { style: { fontSize: 7, color: k.g400 } }, `Sprintplanning · ${p.klantNaam} · ${datumLang(p.datum)}`),
    E(View, { style: { flexDirection: "row", alignItems: "center", gap: 8 } },
      E(Text, { style: { fontSize: 7, color: k.g400 }, render: ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) => `Pagina ${pageNumber} van ${totalPages}` }),
      p.logoUrl ? E(Image, { src: p.logoUrl, style: { height: 14, maxWidth: 60, objectFit: "contain" as const } }) : null,
    ),
  );
}

/** Het document als React-element (de test leest de boom, de route rendert hem). */
export function SprintPdfDocument(p: SprintPdfProps, ronde: { opname?: Opname; vervolg?: ReadonlyMap<number, string> } = {}) {
  return E(Document, { title: `Sprintplanning ${p.klantNaam}`, author: "", creator: "", producer: "" },
    E(Page, { size: "A4", orientation: "landscape", wrap: true, style: { paddingTop: BOVEN, paddingBottom: 52, paddingHorizontal: RAND, fontFamily: "Helvetica", color: k.inkt } },
      E(VervolgKop, { p, vervolg: ronde.vervolg }),
      E(Kop, { p }),
      p.opbouw.secties.length === 0
        ? E(Text, { style: { fontSize: 10, color: k.g500, marginTop: 12 } }, "Geen taken voor deze selectie.")
        : null,
      ...p.opbouw.secties.flatMap((s) => sectieElementen(s, ronde.opname)),
      E(Voet, { p }),
    ),
  );
}

type RenderInvoer = Parameters<typeof renderToBuffer>[0];

/** Ronde 1: op welke pagina staat elke sectiekop en elke taak. */
export async function meetPaginas(p: SprintPdfProps): Promise<Map<number, string>> {
  // react-pdf vraagt een render-prop soms eerst op een pagina waar het blok daarna niet blijft
  // (minPresenceAhead schuift een kop door): de LAATSTE pagina per merkteken is de echte.
  const laatste = new Map<string, { status: string; pagina: number }>();
  const opname: Opname = (sleutel, status, pagina) => { laatste.set(sleutel, { status, pagina }); };
  await renderToBuffer(SprintPdfDocument(p, { opname }) as unknown as RenderInvoer);
  const koppen = new Map<string, number>();
  const taken: Array<{ status: string; pagina: number }> = [];
  for (const [sleutel, waarde] of laatste) {
    if (sleutel.startsWith("kop:")) koppen.set(waarde.status, waarde.pagina);
    else taken.push(waarde);
  }
  return vervolgPerPagina(koppen, taken, p.opbouw.secties.map((s) => s.status));
}

export async function renderSprintPdf(p: SprintPdfProps): Promise<Buffer> {
  const vervolg = p.opbouw.secties.length > 0 ? await meetPaginas(p) : new Map<number, string>();
  // react-pdf verwacht een Document-element; de cast is dezelfde als in de andere renderers.
  return renderToBuffer(SprintPdfDocument(p, { vervolg }) as unknown as RenderInvoer);
}
