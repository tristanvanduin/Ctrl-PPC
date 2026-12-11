"use client";

// Bij de klant: alleen welke kanalen er hangen, met een link naar het scherm Koppelingen (besluit eigenaar
// 10 december 2026, punt 5). Koppelen zelf gebeurt op bureauniveau (Instellingen > Koppelingen).

import { useEffect, useState } from "react";
import Link from "next/link";
import type { KlantKanaal } from "@/lib/kanaal-koppelen/klant";
import type { Kanaal } from "@/lib/kanalen/beschikbaar";
import { isDemoClientId } from "@/lib/demo/demo-mode";
import { kanalenRegelTekst } from "@/lib/weergave/kanalen-regel";

const LABEL: Record<KlantKanaal["platform"], string> = { meta: "Meta", linkedin: "LinkedIn", microsoft: "Microsoft Advertising" };

export function KlantKanalenRegel({ clientId, kanalenMetData = null }: {
  clientId: string;
  /** De kanalen waarvan de klant cijfers heeft (client-dashboard): de regel noemt die ook zonder koppeling (C6). */
  kanalenMetData?: readonly Kanaal[] | null;
}) {
  const [kanalen, setKanalen] = useState<KlantKanaal[] | null>(null);
  useEffect(() => {
    let weg = false;
    fetch(`/api/kanalen-klant?client_id=${encodeURIComponent(clientId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { kanalen?: KlantKanaal[] } | null) => { if (!weg) setKanalen(d?.kanalen ?? null); })
      .catch(() => { if (!weg) setKanalen(null); });
    return () => { weg = true; };
  }, [clientId]);
  if (!kanalen) return null;
  const aan = kanalen.filter((k) => k.gekoppeld);
  const verlopen = aan.filter((k) => k.opnieuwKoppelen);
  return (
    <div className="bg-card rounded-xl border border-border px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-2 text-sm" data-klant-kanalen>
      <span className="min-w-0">
        {kanalenRegelTekst(aan.map((k) => k.platform), kanalenMetData, isDemoClientId(clientId))}
        {verlopen.length > 0 && <span className="text-amber-700"> ({verlopen.map((k) => LABEL[k.platform]).join(", ")}: toegang verlopen)</span>}
      </span>
      <Link href="/settings/koppelingen" className="text-xs font-semibold text-brand-blue-ink underline">Koppelingen</Link>
    </div>
  );
}
