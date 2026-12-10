"use client";

import { useState, useEffect, useCallback } from "react";
import { RefreshCw, CheckCircle2, AlertTriangle, XCircle, Clock, Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { dbSelectOne } from "@/lib/data-access/client-read";
import { vergeetBronnen } from "@/lib/data-access/bron-cache";
import { geledenLabel } from "@/lib/overzicht/logboek";
import { useMinuutklok } from "@/lib/overzicht/use-minuutklok";
import { badgeToestand, herrekendeFreshness, isGeenGoogleKanaal } from "@/lib/sync/badge-toestand";
import { syncKnopUitkomst, syncKnopVoorLezer, SYNC_KNOP_RUSTIG_MISLUKT } from "@/lib/sync/sync-knop";
import { useAccess } from "@/lib/auth/use-access";

// "niet_gekoppeld": de nachtsync slaat dit account over omdat het bureau geen actieve Google
// Ads-koppeling heeft (lib/sync/cron-koppeling.ts). Letterlijk hier en niet geimporteerd: dat
// bestand is servercode. "toegang_verlopen": de laatste sync liep stuk op een verlopen of
// ingetrokken token (lib/sync/toegangsfout.ts, kettingtest december 2026).
type FreshnessStatus = "fresh" | "stale" | "missing" | "partial" | "unknown" | "niet_gekoppeld" | "toegang_verlopen";

interface SyncStatus {
  freshnessStatus: FreshnessStatus;
  /** client_sync_status.last_sync_status: success, partial, failed, toegang_verlopen, ... */
  lastSyncStatus: string | null;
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
  toegang_verlopen: {
    label: "Opnieuw koppelen",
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
    lastSyncStatus: null,
    lastSyncAt: null,
    hoursSinceSync: null,
    datasetsAvailable: null,
    datasetsTotal: null,
  });
  const [syncing, setSyncing] = useState(false);
  const { isPlatform } = useAccess();
  const [syncResult, setSyncResult] = useState<"success" | "deels" | "error" | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  // De datastand uit de data zelf (/api/sync GET): tot welke maand er rijen staan en wanneer de
  // laatste sync slaagde. De uren-teller hierboven zegt hoe oud de laatste RUN is; dit zegt hoe
  // oud de DATA is -- op 3 september 2026 stond de eerste op "fresh" en de tweede op april.
  const [datastand, setDatastand] = useState<{ toestand: string; tekst: string; bron?: string; syncDraait?: boolean } | null>(null);

  const loadStatus = useCallback(async () => {
    if (!supabase) return;

    const { data } = await dbSelectOne<{
      last_sync_at: string | null;
      last_sync_status: string | null;
      freshness_status: string | null;
      datasets_available: number | null;
      datasets_total: number | null;
    }>("client_sync_status", {
      select: "last_sync_at, last_sync_status, freshness_status, datasets_available, datasets_total",
      clientId,
    });

    if (data) {
      const lastSyncAt = data.last_sync_at as string | null;
      const lastSyncStatus = (data.last_sync_status as string | null) ?? null;
      let hoursSinceSync: number | null = null;
      let freshnessStatus = (data.freshness_status as FreshnessStatus) || "unknown";

      if (lastSyncAt) {
        hoursSinceSync = (Date.now() - new Date(lastSyncAt).getTime()) / (1000 * 60 * 60);
        // Recalculate freshness based on actual hours. Niet bij 'niet_gekoppeld' en
        // 'toegang_verlopen', en niet na een mislukte run: een last_sync_at van gisteren las hier
        // anders als "fresh" (lib/sync/badge-toestand.ts).
        freshnessStatus = herrekendeFreshness({ opgeslagen: freshnessStatus, lastSyncStatus, urenSindsSync: hoursSinceSync });
      }

      setStatus({
        freshnessStatus,
        lastSyncStatus,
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

  // Alleen voor een platformbeheerder (besluit eigenaar 10 december 2026, components/dashboard/status-rij.tsx):
  // ook de lezingen niet, en zonder bevestigde rol niets (lib/sync/sync-recht.ts weigert de knop toch).
  useEffect(() => {
    if (isPlatform) loadStatus();
  }, [loadStatus, isPlatform]);

  async function triggerSync() {
    setSyncing(true);
    setSyncResult(null);
    setSyncMessage(null);

    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // alles: ook wat de wekelijkse laag en de maandlaag 's nachts overslaan (lib/sync/wekelijkse-laag.ts). Wie op
        // de knop drukt, heeft meestal net iets gewijzigd (bv. een conversieactie, die change_status niet meldt) en
        // verwacht de stand van nu. Kost ~6 verzoeken meer per klik, binnen OVERDAG_SYNCS_PER_DAG (de quotasom rekent
        // elke sync overdag al als een volle eerste sync, OPERATIES_PER_SYNC).
        body: JSON.stringify({ client_id: clientId, alles: true }),
      });

      const data = await res.json();

      // Mislukt (502, of een body met status failed) is rood; een onvolledige sync amber, niet
      // groen (lib/sync/sync-knop.ts, kettingtest december 2026).
      // Een gebruiker ziet geen ruwe Google-tekst en geen quotumzin; de platformbeheerder één korte regel (review 444566d, punt 5).
      const uitkomst = syncKnopVoorLezer(syncKnopUitkomst(res.ok, data), isPlatform);
      if (uitkomst.soort === "mislukt") throw new Error(uitkomst.tekst);

      setSyncResult(uitkomst.soort === "gelukt" ? "success" : "deels");
      setSyncMessage(uitkomst.tekst);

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
      setSyncMessage(isPlatform && err instanceof Error ? err.message : SYNC_KNOP_RUSTIG_MISLUKT);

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
  const geenGoogleKanaal = isGeenGoogleKanaal(datastand, kanalen);

  // De badge volgt de DATA, niet de klok van de laatste run. Hij stond groen op "Data actueel
  // (3u geleden)" naast een datastand die zei dat de data tot april liep: de run was vers, de
  // cijfers vier maanden oud. En hij pulseerde zodra een sync nodig was: de enige permanente
  // beweging op de pagina betekende "er is iets mis", en een pagina die altijd knippert wijst
  // niets meer aan (bouwplan fase 0). Nu: kleur en woord uit beoordeelDatastand (actueel, achter,
  // stil, geen), altijd icoon plus woord, de run-tijd als bijzin, en geen pulse. Zonder datastand
  // (de lezing faalde) de oude run-badge.
  //
  // De keuze staat in lib/sync/badge-toestand.ts (puur, getoetst in __kettingtest_weergave_test.ts):
  // niet gekoppeld en toegang verlopen gaan vóór de datastand, en een mislukte of onvolledige laatste
  // sync naast actuele cijfers is amber, niet groen.
  const keuze = badgeToestand({ freshnessStatus: status.freshnessStatus, lastSyncStatus: status.lastSyncStatus, datastand, kanalen });
  const config = {
    ...STATUS_CONFIG[keuze.basis],
    ...(keuze.label ? { label: keuze.label } : {}),
    ...(keuze.icoonCheck ? { icon: <CheckCircle2 className="w-3.5 h-3.5" /> } : {}),
  };

  if (!isPlatform) return null;
  return (
    <div data-syncbadge className="flex flex-wrap items-center gap-1.5">
      <div data-venster="stand" className={`flex items-center gap-1.5 text-micro ${config.color} ${config.bg} border ${config.border} rounded-md px-2 py-0.5`}>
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
        className={`flex items-center gap-1.5 text-micro rounded-md px-2 py-0.5 border transition-all ${
          syncing
            ? "bg-brand-blue/5 border-brand-blue/20 text-brand-blue-ink cursor-wait"
            : syncResult === "success"
            ? "bg-green-50 border-green-200 text-green-600"
            : syncResult === "deels"
            ? "bg-amber-50 border-amber-200 text-amber-700"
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
        ) : syncResult === "deels" ? (
          <AlertTriangle className="w-3.5 h-3.5" />
        ) : (
          <RefreshCw className="w-3.5 h-3.5" />
        )}
        {syncing ? "Synchroniseren..." : syncResult === "success" ? "Gesynchroniseerd" : syncResult === "deels" ? "Deels gesynchroniseerd" : "Sync"}
      </button>

      {/* Result message */}
      {syncMessage && (
        <span
          className={`text-micro ${
            syncResult === "success" ? "text-green-600" : syncResult === "deels" ? "text-amber-700" : "text-red-500"
          }`}
        >
          {syncMessage}
        </span>
      )}
    </div>
  );
}
