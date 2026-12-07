"use client";

import { useState, useEffect, useCallback } from "react";
import { RefreshCw, CheckCircle2, AlertTriangle, XCircle, Clock, Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { dbSelectOne } from "@/lib/data-access/client-read";
import { vergeetBronnen } from "@/lib/data-access/bron-cache";
import { geledenLabel } from "@/lib/overzicht/logboek";
import { useMinuutklok } from "@/lib/overzicht/use-minuutklok";

// "niet_gekoppeld": de nachtsync slaat dit account over omdat het bureau geen actieve Google
// Ads-koppeling heeft (lib/sync/cron-koppeling.ts). Letterlijk hier en niet geimporteerd: dat
// bestand is servercode.
type FreshnessStatus = "fresh" | "stale" | "missing" | "partial" | "unknown" | "niet_gekoppeld";

interface SyncStatus {
  freshnessStatus: FreshnessStatus;
  lastSyncAt: string | null;
  hoursSinceSync: number | null;
  datasetsAvailable: number | null;
  datasetsTotal: number | null;
}

const STATUS_CONFIG: Record<
  FreshnessStatus,
  { label: string; color: string; bg: string; border: string; icon: React.ReactNode }
> = {
  fresh: {
    label: "Data actueel",
    color: "text-green-700",
    bg: "bg-green-50",
    border: "border-green-200",
    icon: <CheckCircle2 className="w-3.5 h-3.5" />,
  },
  stale: {
    label: "Data verouderd",
    color: "text-amber-700",
    bg: "bg-amber-50",
    border: "border-amber-200",
    icon: <Clock className="w-3.5 h-3.5" />,
  },
  partial: {
    label: "Data onvolledig",
    color: "text-amber-700",
    bg: "bg-amber-50",
    border: "border-amber-200",
    icon: <AlertTriangle className="w-3.5 h-3.5" />,
  },
  missing: {
    label: "Geen data",
    color: "text-red-600",
    bg: "bg-red-50",
    border: "border-red-200",
    icon: <XCircle className="w-3.5 h-3.5" />,
  },
  niet_gekoppeld: {
    label: "Niet gekoppeld",
    color: "text-red-600",
    bg: "bg-red-50",
    border: "border-red-200",
    icon: <XCircle className="w-3.5 h-3.5" />,
  },
  unknown: {
    label: "Status onbekend",
    color: "text-gray-500",
    bg: "bg-gray-50",
    border: "border-gray-200",
    icon: <Clock className="w-3.5 h-3.5" />,
  },
};

function formatTimeAgo(hours: number): string {
  if (hours < 1) return "zojuist";
  if (hours < 24) return `${Math.round(hours)}u geleden`;
  const days = Math.floor(hours / 24);
  return `${days}d geleden`;
}

interface Props {
  clientId: string;
  /** Called after a successful sync so the dashboard can refresh its data */
  onSyncComplete?: () => void;
  /** De kanalen met data (lib/kanalen/beschikbaar.ts); null = nog onbekend. */
  kanalen?: readonly string[] | null;
  /**
   * De leeftijd van de laatste run met een echte maat (nieuwe weergave, bouwplan fase 4). De badge
   * zei "zojuist" over alles van het laatste uur: een run van vijftig minuten oud is niet zojuist.
   * Aan: "zojuist" alleen binnen vijf minuten, daarna minuten, uren, dagen (geledenLabel). Uit: de
   * tekst zoals hij in de vertrouwde weergave altijd was.
   */
  eerlijkeTijd?: boolean;
}

export function SyncStatusBadge({ clientId, onSyncComplete, kanalen = null, eerlijkeTijd = false }: Props) {
  // De tijd op de badge loopt mee: zonder nieuwe render bleef "zojuist" een uur staan.
  useMinuutklok(eerlijkeTijd);
  const [status, setStatus] = useState<SyncStatus>({
    freshnessStatus: "unknown",
    lastSyncAt: null,
    hoursSinceSync: null,
    datasetsAvailable: null,
    datasetsTotal: null,
  });
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<"success" | "error" | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  // De datastand uit de data zelf (/api/sync GET): tot welke maand er rijen staan en wanneer de
  // laatste sync slaagde. De uren-teller hierboven zegt hoe oud de laatste RUN is; dit zegt hoe
  // oud de DATA is -- op 3 september 2026 stond de eerste op "fresh" en de tweede op april.
  const [datastand, setDatastand] = useState<{ toestand: string; tekst: string; bron?: string; syncDraait?: boolean } | null>(null);

  const loadStatus = useCallback(async () => {
    if (!supabase) return;

    const { data } = await dbSelectOne<{
      last_sync_at: string | null;
      freshness_status: string | null;
      datasets_available: number | null;
      datasets_total: number | null;
    }>("client_sync_status", {
      select: "last_sync_at, freshness_status, datasets_available, datasets_total",
      clientId,
    });

    if (data) {
      const lastSyncAt = data.last_sync_at as string | null;
      let hoursSinceSync: number | null = null;
      let freshnessStatus = (data.freshness_status as FreshnessStatus) || "unknown";

      if (lastSyncAt) {
        hoursSinceSync = (Date.now() - new Date(lastSyncAt).getTime()) / (1000 * 60 * 60);
        // Recalculate freshness based on actual hours. Niet bij 'niet_gekoppeld': daar draait geen
        // run meer, en een last_sync_at van gisteren (het oude failed-spoor) las hier als "fresh".
        if (freshnessStatus !== "niet_gekoppeld") freshnessStatus = hoursSinceSync <= 24 ? "fresh" : "stale";
      }

      setStatus({
        freshnessStatus,
        lastSyncAt,
        hoursSinceSync,
        datasetsAvailable: data.datasets_available as number | null,
        datasetsTotal: data.datasets_total as number | null,
      });
    } else {
      setStatus((prev) => ({ ...prev, freshnessStatus: "missing" }));
    }

    try {
      const res = await fetch(`/api/sync?client_id=${encodeURIComponent(clientId)}`);
      if (res.ok) {
        const body = await res.json();
        setDatastand(body?.datastand ?? (body?.datastandFout ? { toestand: "geen", tekst: `Datastand niet leesbaar: ${body.datastandFout}` } : null));
      }
    } catch {
      // Geen datastand is geen fout van de badge zelf; de uren-teller blijft staan.
    }
  }, [clientId]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  async function triggerSync() {
    setSyncing(true);
    setSyncResult(null);
    setSyncMessage(null);

    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: clientId }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Sync mislukt");
      }

      const succeeded = data.datasetsSucceeded ?? data.datasets_succeeded ?? 0;
      const failed = data.datasetsFailed ?? data.datasets_failed ?? 0;
      const rows = data.totalRowsWritten ?? data.total_rows_written ?? 0;

      setSyncResult("success");
      setSyncMessage(`${succeeded} datasets, ${rows.toLocaleString("nl-NL")} rijen${failed > 0 ? `, ${failed} mislukt` : ""}`);

      // Refresh status
      await loadStatus();
      // De wereldkaart, de uitsplitsingen en de videokaart bewaren hun rijen vijf minuten
      // (lib/data-access/bron-cache.ts), en een sync is het enige dat die rijen verandert. Hier
      // en niet in onSyncComplete: de badge weet dát er gesynct is, wie hem ook mount.
      vergeetBronnen(`${clientId}|`);
      onSyncComplete?.();

      // Clear success message after 8 seconds
      setTimeout(() => {
        setSyncResult(null);
        setSyncMessage(null);
      }, 8000);
    } catch (err) {
      setSyncResult("error");
      setSyncMessage(err instanceof Error ? err.message : "Sync mislukt");

      setTimeout(() => {
        setSyncResult(null);
        setSyncMessage(null);
      }, 8000);
    } finally {
      setSyncing(false);
    }
  }

  const needsSync = status.freshnessStatus === "stale" || status.freshnessStatus === "missing" || status.freshnessStatus === "partial";
  // Een klant die alleen Meta/LinkedIn/Microsoft draait heeft nooit Google-rijen: "geen Google-data"
  // is daar een eigenschap van het account, geen storing (zelfde regel als de conversielag-chip).
  // Alleen bij een echte lezing -- de leesfout-variant hierboven heeft geen `bron` -- en alleen als
  // de kanalen bekend zijn. "dood" en "achter" houden hun kleur: dan stáán er Google-rijen.
  const geenGoogleKanaal =
    datastand?.toestand === "geen" && datastand.bron === "Google" &&
    !!kanalen && kanalen.length > 0 && !kanalen.includes("google");

  // De badge volgt de DATA, niet de klok van de laatste run. Hij stond groen op "Data actueel
  // (3u geleden)" naast een datastand die zei dat de data tot april liep: de run was vers, de
  // cijfers vier maanden oud. En hij pulseerde zodra een sync nodig was: de enige permanente
  // beweging op de pagina betekende "er is iets mis", en een pagina die altijd knippert wijst
  // niets meer aan (bouwplan fase 0). Nu: kleur en woord uit beoordeelDatastand (actueel, achter,
  // stil, geen), altijd icoon plus woord, de run-tijd als bijzin, en geen pulse. Zonder datastand
  // (de lezing faalde) de oude run-badge.
  const config = (() => {
    // Niet gekoppeld gaat vóór de datastand: die beoordeelt de rijen die er staan, maar er komen
    // er geen meer bij. Alleen een klant zonder Google-kanaal heeft hier niets te herstellen.
    if (status.freshnessStatus === "niet_gekoppeld" && !geenGoogleKanaal) return STATUS_CONFIG.niet_gekoppeld;
    if (!datastand) return STATUS_CONFIG[status.freshnessStatus];
    if (geenGoogleKanaal || (datastand.syncDraait && datastand.toestand !== "actueel")) {
      // Gepauzeerd account met een gezonde sync, of een klant zonder Google-kanaal: niets te
      // herstellen, dus geen kleur (lib/sync/datastand.ts, SYNC_DRAAIT_BINNEN_DAGEN).
      return { ...STATUS_CONFIG.unknown, label: geenGoogleKanaal ? "Geen Google-kanaal" : "Sync draait, geen nieuwe data", icon: <CheckCircle2 className="w-3.5 h-3.5" /> };
    }
    switch (datastand.toestand) {
      case "actueel": return { ...STATUS_CONFIG.fresh, label: "Cijfers actueel" };
      case "achter": return { ...STATUS_CONFIG.stale, label: "Cijfers lopen achter" };
      case "dood": return { ...STATUS_CONFIG.missing, label: "Sync staat stil" };
      default: return { ...STATUS_CONFIG.missing, label: "Geen data" };
    }
  })();

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div data-venster="stand" className={`flex items-center gap-1.5 text-xs ${config.color} ${config.bg} border ${config.border} rounded-lg px-3 py-1.5`}>
        {config.icon}
        <span className="font-medium">{config.label}</span>
        {status.hoursSinceSync != null && (
          <span className="opacity-70">· laatste run {(eerlijkeTijd ? geledenLabel(status.lastSyncAt) : null) ?? formatTimeAgo(status.hoursSinceSync)}</span>
        )}
        {status.datasetsAvailable != null && status.datasetsTotal != null && (
          <span className="opacity-70">
            {status.datasetsAvailable}/{status.datasetsTotal}
          </span>
        )}
      </div>

      {datastand && (
        <span
          // De zin uit de datastand zelf ("Data t/m juli; laatste sync 26 augustus"). Gedempt als de
          // sync slaagt en er alleen geen nieuwe data is, en bij een klant zonder Google-kanaal.
          className={`text-micro ${datastand.syncDraait || geenGoogleKanaal ? "text-muted-foreground" : datastand.toestand === "dood" || datastand.toestand === "geen" ? "text-red-700 font-semibold" : datastand.toestand === "achter" ? "text-amber-700" : "text-muted-foreground"}`}
          title={datastand.tekst}
        >
          {datastand.tekst}
        </span>
      )}

      {/* Sync button */}
      <button
        onClick={triggerSync}
        disabled={syncing}
        className={`flex items-center gap-1.5 text-xs rounded-lg px-3 py-1.5 border transition-all ${
          syncing
            ? "bg-brand-blue/5 border-brand-blue/20 text-brand-blue-ink cursor-wait"
            : syncResult === "success"
            ? "bg-green-50 border-green-200 text-green-600"
            : syncResult === "error"
            ? "bg-red-50 border-red-200 text-red-600"
            : needsSync
            ? "bg-brand-orange/10 border-brand-orange/40 text-brand-orange-ink font-semibold hover:bg-brand-orange/20 cursor-pointer"
            : "bg-card border-border text-muted-foreground hover:text-brand-gray hover:border-brand-blue/40 cursor-pointer"
        }`}
        title={syncing ? "Synchroniseren..." : "Data synchroniseren met Google Ads"}
      >
        {syncing ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : syncResult === "success" ? (
          <CheckCircle2 className="w-3.5 h-3.5" />
        ) : (
          <RefreshCw className="w-3.5 h-3.5" />
        )}
        {syncing ? "Synchroniseren..." : syncResult === "success" ? "Gesynchroniseerd" : "Sync"}
      </button>

      {/* Result message */}
      {syncMessage && (
        <span
          className={`text-micro ${
            syncResult === "success" ? "text-green-600" : "text-red-500"
          }`}
        >
          {syncMessage}
        </span>
      )}
    </div>
  );
}
