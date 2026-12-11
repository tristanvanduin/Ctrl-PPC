"use client";

import { useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Loader2, Crown } from "lucide-react";
import { Counter } from "@/components/ui/counter";
import { formatBedrag } from "@/lib/format/bedrag";
import { formatConversies } from "@/lib/format/conversies";
import { formatRoas } from "@/lib/forecast-format";
import type { GodModeRow } from "@/app/api/platform/god-mode/route";
import { isDemoMode } from "@/lib/demo/demo-mode";
import { DEMO_GOD_MODE_DATA } from "@/lib/demo/god-view-demo";
import { GodViewPremium } from "./god-view-premium";

// Fase 5, Task 3: God Mode -- God View voor platform-brede scope, op /god-view (zie
// app/(app)/god-view/page.tsx voor de rolcheck; sinds 7 december 2026 niet meer de startpagina,
// besluit eigenaar; deze component doet zelf GEEN autorisatie, dat is /api/admin/god-mode's
// server-side taak). Ongefilterde top10/bottom10 en de volledige rauwe lijst, gevirtualiseerd
// zodat een groeiend platform (5000+ accounts) evengoed 60fps blijft scrollen.
//
// ── WAAROM DE KLANTNAMEN HIER NIET STAAN (feedbackronde 21 augustus) ────────────────────────
//
// Dit scherm is platform-breed en cross-agency: het toont klanten van ANDERE bureaus, niet
// alleen het eigen bureau. De enige die dit scherm ooit ziet is de platform-eigenaar zelf, en die
// kan de echte naam sowieso via elke klant-pagina vinden -- anonimiseren beschermt dus niet tegen
// de kijker zelf. Het beschermt tegen het MOMENT dat dit scherm gedeeld wordt: een schermdeling
// tijdens een sales-gesprek of demo met een concurrent-bureau's klantnaam zichtbaar in beeld is
// precies het lek waar dit tegen helpt. Het label is een stabiele, van clientId afgeleide
// pseudoniem -- geen doorlopend volgnummer dat bij elke herlaad/sortering verandert, want dan is
// "diezelfde klant staat weer bovenaan" niet meer te zien.

function pseudoniem(clientId: string): string {
  let h = 0;
  for (let i = 0; i < clientId.length; i++) h = (h * 31 + clientId.charCodeAt(i)) >>> 0;
  return `Account #${(h % 9000) + 1000}`;
}

interface GodModeData {
  month: string;
  accountCount: number;
  top10: GodModeRow[];
  bottom10: GodModeRow[];
  all: GodModeRow[];
}

function Ranglijst({ titel, rows }: { titel: string; rows: GodModeRow[] }) {
  return (
    <div className="terminal min-w-0 rounded-xl border border-border bg-card p-5">
      <h3 className="mb-3 text-title font-semibold text-brand-gray">{titel}</h3>
      <div className="space-y-1">
        {rows.map((r, i) => (
          <div key={r.clientId} className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-body hover:bg-[var(--terminal-accent-soft,rgba(0,0,0,0.03))]">
            <span className="w-6 shrink-0 text-meta tabular-nums text-muted-foreground">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate text-brand-gray">{pseudoniem(r.clientId)}</span>
            <span className="shrink-0 font-semibold tabular-nums" style={{ color: "var(--terminal-accent, var(--color-brand-blue-ink))" }}>
              {formatBedrag(r.spend, "EUR")}
            </span>
          </div>
        ))}
        {rows.length === 0 && <p className="text-meta text-muted-foreground">Geen data voor deze maand.</p>}
      </div>
    </div>
  );
}

/**
 * Onder deze kosten in de maand telt een account niet mee voor "Hoogste ROAS": een account met
 * € 40 kosten en één grote order haalt anders 50× en zegt niets over het platform.
 */
export const HOOGSTE_ROAS_MIN_KOSTEN = 1000;

/**
 * De hoogste ROAS over ALLE accounts met minstens HOOGSTE_ROAS_MIN_KOSTEN kosten; null als geen
 * enkel account daaraan voldoet. Hier stond `top10[0].roas`, de ROAS van het account met de meeste
 * kosten (top10 is op kosten gesorteerd): 2,40× naast 3,28× in de tabel eronder.
 */
export function hoogsteRoas(rows: readonly GodModeRow[], minKosten = HOOGSTE_ROAS_MIN_KOSTEN): number | null {
  let max: number | null = null;
  for (const r of rows) {
    if (!(r.spend >= minKosten) || r.roas == null || !Number.isFinite(r.roas)) continue;
    if (max === null || r.roas > max) max = r.roas;
  }
  return max;
}

/**
 * Top en Bottom, of één lijst (visuele ronde 11 december 2026, B12, #57/#71). Bij negen accounts
 * toonden "Top 9" en "Bottom 9" dezelfde negen klanten, de tweede in omgekeerde volgorde: twee
 * kaarten voor één lijst. Overlappen de twee (samen minstens zoveel als er accounts zijn), dan één
 * ranglijst op spend.
 */
export function ranglijstIndeling(top: readonly GodModeRow[], bottom: readonly GodModeRow[], accountCount: number):
  { soort: "een"; rows: GodModeRow[] } | { soort: "twee" } {
  if (top.length + bottom.length >= accountCount) {
    const gezien = new Set<string>();
    const rows: GodModeRow[] = [];
    for (const r of [...top, ...[...bottom].reverse()]) if (!gezien.has(r.clientId)) { gezien.add(r.clientId); rows.push(r); }
    return { soort: "een", rows: rows.sort((a, b) => b.spend - a.spend) };
  }
  return { soort: "twee" };
}

/** De kolommen van de lijst met alle accounts: vaste breedtes, zodat de getallen naast de naam staan
 *  en niet 800 px verderop tegen de rechterrand (B12, #71). */
const RAUW_KOLOMMEN = "grid grid-cols-[minmax(0,1fr)_6.5rem_6rem_4.5rem] sm:grid-cols-[minmax(0,18rem)_8rem_8rem_6rem]";

// Rauwe, ongefilterde tabel van ALLE accounts. Gevirtualiseerd: alleen de zichtbare rijen (plus
// een kleine marge) staan in de DOM, dus dit blijft even snel bij 71 accounts als bij 5000+.
// Daarom geen <table> maar een raster met rolnamen (een virtuele lijst plaatst elke regel absoluut).
function RaweTabel({ rows }: { rows: GodModeRow[] }) {
  const parentRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 36,
    overscan: 12,
  });

  return (
    <div className="terminal rounded-xl border border-border bg-card p-5" role="table" aria-label={`Alle accounts (${rows.length})`}>
      <h3 className="mb-3 text-title font-semibold text-brand-gray">Alle accounts ({rows.length}), ongefilterd</h3>
      <div role="row" className={`${RAUW_KOLOMMEN} mb-1.5 gap-3 px-2 text-micro font-semibold uppercase tracking-wide text-muted-foreground`}>
        <span role="columnheader">Account</span>
        <span role="columnheader" className="text-right">Kosten</span>
        <span role="columnheader" className="text-right">Conversies</span>
        <span role="columnheader" className="text-right">ROAS</span>
      </div>
      <div ref={parentRef} className="max-h-[420px] overflow-y-auto border-t border-border">
        <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
          {virtualizer.getVirtualItems().map((item) => {
            const r = rows[item.index];
            return (
              <div
                key={r.clientId}
                role="row"
                className={`${RAUW_KOLOMMEN} items-center gap-3 px-2 text-body`}
                style={{ position: "absolute", top: 0, left: 0, width: "100%", height: item.size, transform: `translateY(${item.start}px)` }}
              >
                <span role="cell" className="truncate text-brand-gray">{pseudoniem(r.clientId)}</span>
                <span role="cell" className="text-right tabular-nums">{formatBedrag(r.spend, "EUR")}</span>
                <span role="cell" className="text-right tabular-nums">{formatConversies(r.conversions)}</span>
                <span role="cell" className="text-right tabular-nums">{r.roas != null ? formatRoas(r.roas) : "—"}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function GodMode() {
  const [data, setData] = useState<GodModeData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Demo-modus: geen echte sessie, dus /api/platform/god-mode zou altijd 401/403 geven (die
    // route leest echte Supabase-auth-cookies, geen ?demo=1). Statische, veilige demo-data
    // i.p.v. de fetch -- zie lib/demo/god-view-demo.ts voor de reden.
    if (isDemoMode()) { setData(DEMO_GOD_MODE_DATA); return; }
    let cancelled = false;
    fetch("/api/platform/god-mode")
      .then((r) => r.json())
      .then((d) => { if (cancelled) return; if (d?.error) setError(d.error); else setData(d as GodModeData); })
      .catch((e) => { if (!cancelled) setError(String(e)); });
    return () => { cancelled = true; };
  }, []);

  if (error) {
    return <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-body text-amber-800">{error}</div>;
  }
  if (!data) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-6 w-6 animate-spin text-brand-blue-ink" />
      </div>
    );
  }

  const totalSpend = data.all.reduce((s, r) => s + r.spend, 0);
  const totalConversions = data.all.reduce((s, r) => s + r.conversions, 0);

  return (
    <div className="terminal space-y-6">
      {isDemoMode() && (
        <div className="flex items-center gap-2 text-xs text-brand-blue-ink bg-brand-blue/10 border border-brand-blue/20 rounded-lg px-3 py-1.5">
          Demodata — fictieve accounts, geen live koppeling
        </div>
      )}
      <div className="flex items-center gap-2">
        <Crown className="h-5 w-5" style={{ color: "var(--terminal-accent, var(--color-brand-blue-ink))" }} />
        <h1 className="text-page font-bold text-brand-blue-ink">God View</h1>
        <span className="text-meta text-muted-foreground">platform-breed · {data.month.slice(0, 7)}</span>
      </div>

      {/* Eén paginacontainer (visuele ronde 11 december 2026, B13, #70): hier stonden drie
          breedtes onder elkaar (max-w-3xl voor de telwaarden, max-w-5xl voor God View, vol voor
          de lijsten), een rafelige rechterrand. Nu volgt elk blok de breedte van de pagina, zoals
          op de andere pagina's; de telwaarden verdelen die breedte in vier. */}
      <div className="grid grid-cols-2 gap-4 rounded-xl border border-border bg-card p-5 sm:grid-cols-4">
        <Counter value={totalSpend} label="Totale kosten" format="bedrag" isLive />
        <Counter value={totalConversions} label="Conversies" format="aantal" isLive />
        <Counter value={data.accountCount} label="Actieve accounts" format="aantal" isLive />
        {(() => {
          const label = `Hoogste ROAS (vanaf ${formatBedrag(HOOGSTE_ROAS_MIN_KOSTEN, "EUR")} kosten)`;
          const roas = hoogsteRoas(data.all);
          return roas === null
            ? <div data-hoogste-roas="niet-gemeten"><span className="block text-3xl font-bold tabular-nums text-muted-foreground">—</span><span className="mt-1 block text-meta font-medium uppercase tracking-wide text-muted-foreground">{label}</span></div>
            : <Counter value={roas} label={label} format="roas" isLive />;
        })()}
      </div>

      <GodViewPremium />

      {/* "Top 10"/"Bottom 10" was een vast label, ook toen er minder dan 10 accounts waren --
          bij 9 accounts (zoals hier in demo-modus) tonen beide lijsten dan dezelfde 9 klanten in
          omgekeerde volgorde onder een kop die "10" beweert. Het aantal in de kop volgt nu de
          werkelijke lengte van de rij. */}
      {(() => {
        const indeling = ranglijstIndeling(data.top10, data.bottom10, data.accountCount);
        if (indeling.soort === "een") return <Ranglijst titel={`Ranglijst op spend (${indeling.rows.length})`} rows={indeling.rows} />;
        return (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Ranglijst titel={`Top ${data.top10.length} · spend`} rows={data.top10} />
            <Ranglijst titel={`Bottom ${data.bottom10.length} · spend`} rows={data.bottom10} />
          </div>
        );
      })()}

      <RaweTabel rows={data.all} />
    </div>
  );
}
