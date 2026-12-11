"use client";

import { useState, useEffect, useCallback } from "react";
import { Loader2, Radar, Calendar, AlertCircle, AlertTriangle, CheckCircle2, ChevronDown, ChevronUp } from "lucide-react";
import { Uitleg } from "@/components/ui/uitleg";
import { toonAnalyseTekst, toonDatum } from "@/lib/weergave/analysetekst";
import { dekkingUitPeriode, waarschuwingenUitDekking, voorbehoudenUitDekking, type DekkingRegel } from "@/lib/analysis/dekking-tekst";

// Gedeelde kaart voor de deterministische signaal-analyses (Meta, LinkedIn, cross-channel).
// Zelfde contract als de losse analyses: GET ?client_id= voor de laatste opgeslagen sectie,
// POST { client_id } om te draaien. Geen LLM in de route, dus draaien is goedkoop; de kaart
// toont de laatste output uitklapbaar zodat de bevindingen zichtbaar blijven zonder klik.

export function SignalAnalysisCard({ clientId, endpoint, title, description, extra, runLabel }: {
  clientId: string;
  endpoint: string;
  title: string;
  description: string;
  /** Extra parameters die mee moeten in de GET-query en de POST-body (bijv. geo_clone). */
  extra?: Record<string, string>;
  runLabel?: string;
}) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [lastDate, setLastDate] = useState<string | null>(null);
  const [output, setOutput] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  // De dataperiode van de laatst opgeslagen run (GET) en wat de route over zijn dekking zei
  // bij de laatste POST. "Laatst:" is de datum van de RUN; dit is de datum van de DATA.
  const [dekking, setDekking] = useState<DekkingRegel | null>(null);
  const [waarschuwingen, setWaarschuwingen] = useState<string[]>([]);
  // Vaste voorbehouden van de analyse (geen uurdata, beëindigde campagnes): neutraal, los van het
  // amberen vlak -- anders staat dat vlak na elke run en leer je het negeren (82cde2d).
  const [voorbehouden, setVoorbehouden] = useState<string[]>([]);

  const extraKey = JSON.stringify(extra ?? {});

  const fetchLatest = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ client_id: clientId, ...(JSON.parse(extraKey) as Record<string, string>) });
      const res = await fetch(`${endpoint}?${qs.toString()}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data?.analysis) {
        setLastDate(data.analysis.analysis_date ?? null);
        setOutput(data.analysis.output ?? null);
        setDekking(dekkingUitPeriode(data.analysis.period_start, data.analysis.period_end));
      }
    } catch { /* geen laatste run is geen fout */ }
  }, [clientId, endpoint, extraKey]);

  useEffect(() => {
    setLastDate(null); setOutput(null); setError(null); setSuccess(null); setExpanded(false);
    setDekking(null); setWaarschuwingen([]); setVoorbehouden([]);
    fetchLatest();
  }, [fetchLatest]);

  async function run() {
    setRunning(true); setError(null); setSuccess(null); setWaarschuwingen([]); setVoorbehouden([]);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: clientId, ...(extra ?? {}) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Analyse mislukt");
      setSuccess(
        data.signals != null
          ? `${data.signals} signa${data.signals === 1 ? "al" : "len"} getriggerd (${data.checked ?? 0} gecontroleerd)`
          : data.actionNeeded != null
          ? data.actionNeeded ? "Analyse klaar: bijsturing nodig (voorstel in de wachtrij)" : "Analyse klaar: op koers"
          : "Analyse uitgevoerd en opgeslagen"
      );
      setWaarschuwingen(waarschuwingenUitDekking(data.dekking));
      setVoorbehouden(voorbehoudenUitDekking(data.dekking));
      await fetchLatest();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Onbekende fout");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
      <div className="px-5 py-3 border-b border-border flex items-center gap-2">
        <Radar className="w-4.5 h-4.5 text-brand-blue-ink" />
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <h3 className="text-title font-semibold text-brand-gray">{title}</h3>
          {/* Wat de analyse doet, achter de i (besluit eigenaar, 7 december 2026): de titel en de
              knop zeggen genoeg om hem te draaien. */}
          <Uitleg label={`Uitleg bij ${title}`}>{description}</Uitleg>
        </div>
        <button
          onClick={run}
          disabled={running}
          className="px-3 py-1.5 rounded-md bg-brand-blue text-white text-meta font-medium hover:bg-brand-blue/90 disabled:opacity-50 flex items-center gap-1.5 transition-all"
        >
          {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
          {running ? "Bezig..." : runLabel ?? "Detecteer signalen"}
        </button>
      </div>
      <div className="px-5 py-3 space-y-2">
        <div className="flex items-center gap-3 text-meta">
          {lastDate && (
            <span className="flex items-center gap-1 text-muted-foreground"><Calendar className="w-3 h-3" /> Laatst: {toonDatum(lastDate)}</span>
          )}
          {success && <span className="flex items-center gap-1 text-emerald-600"><CheckCircle2 className="w-3.5 h-3.5" /> {success}</span>}
          {error && <span className="flex items-center gap-1 text-red-500"><AlertCircle className="w-3.5 h-3.5" /> {error}</span>}
          {!lastDate && !success && !error && <span className="text-muted-foreground">Nog niet gedraaid.</span>}
        </div>
        {dekking && (
          <div className={`flex items-center gap-1 text-micro ${dekking.verouderd ? "text-amber-700" : "text-muted-foreground"}`}>
            {dekking.verouderd && <AlertTriangle className="w-3 h-3 shrink-0" />}
            <span>{dekking.tekst}</span>
          </div>
        )}
        {waarschuwingen.length > 0 && (
          <ul className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-micro text-amber-800 space-y-0.5">
            {waarschuwingen.map((w) => (
              <li key={w} className="flex items-start gap-1"><AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />{w}</li>
            ))}
          </ul>
        )}
        {voorbehouden.length > 0 && (
          <ul className="text-micro text-muted-foreground space-y-0.5">
            {voorbehouden.map((v) => <li key={v}>{v}</li>)}
          </ul>
        )}
        {output && (
          <>
            <button
              onClick={() => setExpanded((e) => !e)}
              className="flex items-center gap-1 text-meta text-brand-blue-ink hover:underline"
            >
              {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              {expanded ? "Verberg bevindingen" : "Bekijk bevindingen"}
            </button>
            {expanded && (
              <div className="rounded-md border border-border bg-gray-50 px-3 py-2 text-meta text-brand-gray whitespace-pre-wrap max-h-72 overflow-y-auto">
                {toonAnalyseTekst(output)}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
