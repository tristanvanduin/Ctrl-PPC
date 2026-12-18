"use client";

// "Analysewachtrij" in Beheer, alleen voor de platformbeheerder: hoeveel analyses er lopen, wachten en waarom, de rem en
// het budget, en het plafond (0-32, 0 = pauze). Bron: GET /api/admin/analyse-wachtrij (lib/scheduler/wachtrij-stand.ts).
// Zonder migratie 145 zegt het blok dat de wachtrij er nog niet is; zonder de vlag ANALYSE_WACHTRIJ dat hij uit staat
// (de cron draait dan zoals vóór de wachtrij, één analyse per uur).

import { useEffect, useState } from "react";
import type { WachtrijStand } from "@/lib/scheduler/wachtrij-stand";
import type { WachtrijMelding } from "@/lib/scheduler/wachtrij-meldingen";

interface Antwoord { beschikbaar: boolean; vlag: boolean; stand: WachtrijStand | null; meldingen: WachtrijMelding[] }

const STATUS: Record<string, string> = {
  rij: "In de rij", loopt: "Loopt", wacht: "Wacht", uitgesteld: "Volgende nacht", afgerond: "Afgerond", vervallen: "Vervallen", opgegeven: "Opgegeven",
};
const REDEN: Record<string, string> = {
  buiten_venster: "buiten het venster", wacht_op_nachtsync: "wacht op de nachtsync", nachtsync_onvolledig: "nachtsync onvolledig",
  wacht_op_kanaalsync: "wacht op de kanaalsync", spreiding: "spreiding (vaste dag 1-3)", google_live: "geen live-ruimte bij Google",
  budget_bureau: "plafond van het bureau", budget_platform: "budget van het platform", overbelast_volgende_nacht: "overbelast, volgende nacht",
  mislukt_volgende_nacht: "mislukt, volgende nacht", data_niet_compleet: "data nog niet compleet",
};

function tijd(ms: number | null): string {
  if (!ms) return "nooit";
  return new Date(ms).toLocaleString("nl-NL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" });
}

/** De stand zelf, puur (alleen props). */
export function WachtrijStandWeergave({ stand, meldingen }: { stand: WachtrijStand; meldingen: readonly WachtrijMelding[] }) {
  return (
    <div className="space-y-3">
      {meldingen.map((m, i) => (
        <p key={i} data-wachtrij-melding={m.severity} className={`text-body ${m.severity === "critical" ? "font-semibold text-red-700" : "text-amber-700"}`}>{m.message}</p>
      ))}
      <p data-wachtrij-samenvatting className="text-body">
        {stand.lopend} lopend van {Math.min(stand.plafond, stand.effectief)} tegelijk (plafond {stand.plafond}{stand.effectief < stand.plafond ? `, rem op ${stand.effectief}` : ""})
        {stand.handmatig > 0 ? `, waarvan ${stand.handmatig} met de knop` : ""}; {stand.claimbaar} klaar om te starten.
      </p>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-meta text-muted-foreground">
        {Object.entries(stand.perStatus).map(([s, n]) => <span key={s}>{STATUS[s] ?? s}: {n}</span>)}
      </div>
      {Object.keys(stand.perReden).length > 0 && (
        <div className="text-meta text-muted-foreground">
          Waarom wachten: {Object.entries(stand.perReden).map(([r, n]) => `${REDEN[r] ?? r} (${n})`).join(", ")}
        </div>
      )}
      <div className="text-meta text-muted-foreground">
        Budgetstand gelezen: {tijd(stand.budget.gelezen_op)}
        {stand.budget.sleutelOverUsd !== null ? `; op de sleutel nog $${stand.budget.sleutelOverUsd.toFixed(2)}` : ""}
        {stand.budget.dicht_tot ? `; budgetstop tot ${tijd(stand.budget.dicht_tot)}` : ""}
      </div>
      {stand.belasting.filter((o) => o.uitkomst !== "niet_gemeten").map((o) => (
        <p key={o.nacht} data-wachtrij-belasting={o.uitkomst} className={`text-meta ${o.uitkomst === "rood" ? "font-semibold text-red-700" : "text-muted-foreground"}`}>
          Kwaliteit onder last {o.nacht}: {o.uitkomst === "rood" ? o.redenen.join("; ") : "gelijk aan 1-2 tegelijk"}
        </p>
      ))}
      {stand.lopendeRijen.length > 0 && (
        <ul className="text-meta">
          {stand.lopendeRijen.map((r) => <li key={`${r.client_id}|${r.soort}|${r.channel}`}>{r.client_id}: {r.soort} {r.channel} sinds {tijd(r.sinds)}</li>)}
        </ul>
      )}
    </div>
  );
}

export function AnalyseWachtrij() {
  const [data, setData] = useState<Antwoord | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [plafond, setPlafond] = useState<string>("");
  const [bezig, setBezig] = useState(false);
  const [melding, setMelding] = useState<string | null>(null);
  const [versie, setVersie] = useState(0);

  useEffect(() => {
    let actief = true;
    fetch("/api/admin/analyse-wachtrij")
      .then(async (r) => ({ ok: r.ok, status: r.status, body: await r.json().catch(() => null) }))
      .then(({ ok, status, body }) => {
        if (!actief) return;
        if (ok) { setData(body as Antwoord); setPlafond(String((body as Antwoord).stand?.plafond ?? "")); }
        else setFout(typeof body?.error === "string" ? body.error : `HTTP ${status}`);
      })
      .catch((e) => { if (actief) setFout(e instanceof Error ? e.message : "Geen verbinding"); });
    return () => { actief = false; };
  }, [versie]);

  const bewaar = async () => {
    setBezig(true);
    setMelding(null);
    try {
      const r = await fetch("/api/admin/analyse-wachtrij", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plafond: Number(plafond) }) });
      const b = await r.json().catch(() => null);
      setMelding(r.ok ? `Plafond op ${b?.plafond}.` : (typeof b?.error === "string" ? b.error : `HTTP ${r.status}`));
      if (r.ok) setVersie((v) => v + 1);
    } finally {
      setBezig(false);
    }
  };

  return (
    <section data-analyse-wachtrij className="mb-8 rounded-lg border border-border bg-card p-4">
      <h2 className="text-lead font-semibold text-brand-gray">Analysewachtrij</h2>
      <p className="mt-1 mb-3 text-body text-muted-foreground">
        Hoeveel automatische analyses er tegelijk lopen, wat er wacht en waarom. Het plafond bepaalt hoeveel er tegelijk
        AI-budget uitgeven (0 = pauze); bij overbelasting schakelt de rem vanzelf terug.
      </p>
      {fout ? <p className="text-body text-red-700">Niet te lezen: {fout}</p>
        : data === null ? <p className="text-body text-muted-foreground">Laden...</p>
        : !data.beschikbaar ? <p className="text-body text-muted-foreground">De wachtrij staat er nog niet (migratie 145 is niet gedraaid). De analyses lopen zoals vóór de wachtrij: één per uur.</p>
        : (
          <>
            {!data.vlag && <p className="mb-2 text-body text-muted-foreground">De wachtrij staat uit (ANALYSE_WACHTRIJ is niet &quot;aan&quot;); de cron draait één analyse per uur.</p>}
            {data.stand && <WachtrijStandWeergave stand={data.stand} meldingen={data.meldingen} />}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label className="text-body" htmlFor="wachtrij-plafond">Plafond (0-32)</label>
              <input id="wachtrij-plafond" type="number" min={0} max={32} value={plafond} onChange={(e) => setPlafond(e.target.value)} className="w-20 rounded border border-border px-2 py-1 text-body" />
              <button type="button" disabled={bezig} onClick={bewaar} className="rounded border border-border px-3 py-1 text-body disabled:opacity-50">Bewaren</button>
              {melding && <span className="text-meta text-muted-foreground">{melding}</span>}
            </div>
          </>
        )}
    </section>
  );
}
