"use client";

import { useState, useEffect } from "react";
import { CalendarClock, Info } from "lucide-react";
import { Laadvlak } from "@/components/ui/laadvlak";
import { Kerncijfer } from "@/components/ui/kerncijfer";

// Fase 4: de generieke T-minus-pacing-widget, het niet-beurs-gebonden zusje van
// components/dashboard/event-pacing.tsx. Zelfde idee -- "dag X van het jaar" zegt niets voor
// een event, "hoe sta ik ervoor t.o.v. hetzelfde punt vóór de vorige editie" wel -- maar dan
// account-breed (alle kanalen samen) in plaats van gefilterd op één geo-clone/aftakking. Werkt
// voor elk event uit client_settings.rai_events, dus ook Black Friday of een sale-periode.

export interface Pacing {
  eventId: string;
  eventName: string;
  daysToFair: number | null;
  currentEditionId: string | null;
  previousEditionId: string | null;
  comparable: boolean;
  currentCumulative: number | null;
  previousCumulative: number | null;
  deltaPct: number | null;
  costDeltaPct: number | null;
  projectedFinal: number | null;
  target: number | null;
  projectedVsTargetPct: number | null;
  willHitTarget: boolean | null;
  actionNeeded: boolean;
  degradations: string[];
}

const fmt = (n: number | null): string => (n == null || !Number.isFinite(n) ? "—" : new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 0 }).format(n));
const pct = (r: number | null): string => (r == null || !Number.isFinite(r) ? "—" : `${r >= 0 ? "+" : ""}${Math.round(r * 100)}%`);

export function AccountEventPacing({ clientId, eventId, refreshKey }: { clientId: string; eventId: string; refreshKey?: number }) {
  const [data, setData] = useState<Pacing | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setData(null); setError(null);
    fetch(`/api/analysis/event-pacing?client_id=${encodeURIComponent(clientId)}&event_id=${encodeURIComponent(eventId)}`)
      .then((r) => r.json())
      .then((d) => { if (cancelled) return; if (d?.pacing) setData(d.pacing as Pacing); else setError(d?.error ?? "Geen pacing beschikbaar"); })
      .catch((e) => { if (!cancelled) setError(String(e)); });
    return () => { cancelled = true; };
  }, [clientId, eventId, refreshKey]);

  // Zoals event-pacing.tsx: kan de pacing niet berekend worden (nog geen edities opgeslagen,
  // geen data), toon dan niets in plaats van een storende foutmelding in het instellingenscherm.
  if (error) return null;
  if (!data) return <Laadvlak vorm="kaartjes" regels={3} />;
  return <AccountEventPacingWeergave data={data} />;
}

/**
 * De kop rechts: "T-12 tot <beurs>", "Vandaag: <beurs>" of "<beurs> is voorbij (87 dagen geleden)".
 * Hier stond `T-{daysToFair}`, en bij een afgelopen editie zonder volgende werd dat "T--87".
 */
export function tMinusKop(daysToFair: number | null, eventName: string): string | null {
  if (daysToFair == null || !Number.isFinite(daysToFair)) return null;
  if (daysToFair > 0) return `T-${daysToFair} tot ${eventName}`;
  if (daysToFair === 0) return `Vandaag: ${eventName}`;
  const n = -daysToFair;
  return `${eventName} is voorbij (${n} ${n === 1 ? "dag" : "dagen"} geleden)`;
}

/**
 * De weergave, los van het ophalen. Is de editie voorbij (daysToFair < 0; de route kiest de laatste
 * afgelopen editie als "huidige" als er geen volgende is ingevoerd), dan geen pacing tegen de vorige
 * editie: "op ditzelfde punt" bestaat na de beurs niet meer, en "+77% loopt voor" las alsof de beurs
 * nog moest komen. Wel de opbouw van die editie, en wat er nodig is om weer te volgen: de volgende editie.
 */
export function AccountEventPacingWeergave({ data }: { data: Pacing }) {
  const kop = tMinusKop(data.daysToFair, data.eventName);
  const afgelopen = data.daysToFair != null && data.daysToFair < 0;
  const behind = data.comparable && data.deltaPct != null && data.deltaPct < -0.02;
  const ahead = data.comparable && data.deltaPct != null && data.deltaPct > 0.02;
  const effectivenessNote = behind && data.costDeltaPct != null && data.deltaPct != null && data.costDeltaPct >= data.deltaPct;

  return (
    <div className="rounded-lg border border-border bg-gray-50/60 overflow-hidden">
      <div className="px-4 py-2.5 border-b border-border flex items-center gap-2">
        <CalendarClock className="w-4 h-4 text-brand-blue-ink" />
        <h4 className="text-meta font-semibold text-brand-gray uppercase tracking-wide">T-minus pacing</h4>
        {kop && (
          <span className={`ml-auto text-meta font-medium ${afgelopen ? "text-muted-foreground" : "text-brand-blue-ink"}`} data-tminus-kop>
            {kop}
          </span>
        )}
      </div>

      <div className="px-4 py-3">
        {afgelopen ? (
          <div className="text-meta text-muted-foreground flex items-start gap-2" data-editie-afgelopen>
            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              De laatste ingevoerde editie{data.currentEditionId ? ` (${data.currentEditionId})` : ""} is voorbij; er is geen
              aanloop meer om tegen de vorige editie te leggen. Opbouw van die editie: <strong>{fmt(data.currentCumulative)}</strong> conversies.
              {" "}Voer de volgende editie in om de aanloop daarnaartoe te volgen.
            </span>
          </div>
        ) : !data.comparable ? (
          <div className="text-meta text-muted-foreground flex items-start gap-2">
            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              Nog niet vergelijkbaar met de vorige editie{data.previousEditionId ? ` (${data.previousEditionId})` : ""}:
              {data.degradations[0] ? ` ${data.degradations[0]}` : " te weinig vergelijkbare data op gelijke afstand tot de event-datum."}
              {" "}Opbouw tot nu: <strong>{fmt(data.currentCumulative)}</strong> conversies.
            </span>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Kerncijfer label="Opbouw tot nu" waarde={fmt(data.currentCumulative)} formaat="compact" onderschrift="conversies, alle kanalen" />
            <Kerncijfer
              label="Vorige editie op ditzelfde punt"
              waarde={fmt(data.previousCumulative)}
              formaat="compact"
              onderschrift={`${data.previousEditionId ?? "vorige editie"}, gelijke afstand`}
            />
            <Kerncijfer
              label="Pacing vs vorige editie"
              waarde={pct(data.deltaPct)}
              formaat="compact"
              toon={behind ? "waarschuwing" : ahead ? "goed" : undefined}
              onderschrift={behind ? "loopt achter" : ahead ? "loopt voor" : "op koers"}
            />
          </div>
        )}

        {data.target != null && !afgelopen && (
          <p className="mt-2 text-meta text-muted-foreground">
            Projectie: <strong>{fmt(data.projectedFinal)}</strong> vs doel <strong>{fmt(data.target)}</strong>
            {data.projectedVsTargetPct != null && ` (${Math.round(data.projectedVsTargetPct * 100)}%, ${data.willHitTarget ? "haalt het doel" : "mist het doel"})`}.
          </p>
        )}

        {effectivenessNote && !afgelopen && (
          <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-meta text-amber-800">
            De aanloop ligt achter terwijl de spend gelijk of hoger is ({pct(data.costDeltaPct)}): een effectiviteitsvraag, geen budgetkwestie.
          </div>
        )}
      </div>
    </div>
  );
}
