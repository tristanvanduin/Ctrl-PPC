"use client";

// "Datastand per klant" in Beheer, alleen voor de platformbeheerder (besluit eigenaar 10 december 2026).
// Gebruikers zien geen syncstatus meer (components/dashboard/status-rij.tsx); hier staat per klant en
// kanaal de laatste sync, de status en de foutregel, met de problemen bovenaan. De bron is
// GET /api/admin/datastand (lib/sync/platform-datastand.ts).

import { useEffect, useState } from "react";
import Link from "next/link";
import type { KlantSyncRegel } from "@/lib/sync/platform-datastand";
import { aiBudgetMelding } from "@/lib/google-db/ai-budget-melding";

const KANAAL: Record<KlantSyncRegel["kanaal"], string> = { google: "Google Ads", meta: "Meta", linkedin: "LinkedIn", microsoft: "Microsoft Ads" };

function wanneer(iso: string | null): string {
  if (!iso) return "nooit";
  const d = new Date(iso);
  return Number.isFinite(d.getTime())
    ? d.toLocaleString("nl-NL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" })
    : iso;
}

/** De tabel zelf, puur (alleen props): te toetsen zonder browser. */
export function DatastandTabel({ regels }: { regels: readonly KlantSyncRegel[] }) {
  if (regels.length === 0) return <p className="text-body text-muted-foreground">Geen klanten met een sync.</p>;
  const problemen = regels.filter((r) => r.probleem).length;
  return (
    <div className="space-y-2">
      <p data-datastand-samenvatting className={`text-body ${problemen > 0 ? "font-semibold text-red-700" : "text-muted-foreground"}`}>
        {problemen > 0 ? `${problemen} van ${regels.length} syncs met een probleem.` : `Alle ${regels.length} syncs in orde.`}
      </p>
      <div className="max-w-full overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-meta">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 pr-3 font-medium">Klant</th>
              <th className="py-1 pr-3 font-medium">Kanaal</th>
              <th className="py-1 pr-3 font-medium">Laatste sync</th>
              <th className="py-1 pr-3 font-medium">Laatst geslaagd</th>
              <th className="py-1 pr-3 font-medium">Status</th>
              <th className="py-1 font-medium">Fout</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {regels.map((r) => (
              <tr key={`${r.clientId}|${r.kanaal}`} data-datastand-regel={r.probleem ? "probleem" : "ok"} className={r.probleem ? "bg-red-50" : ""}>
                <td className="py-1 pr-3"><Link href={`/client/${encodeURIComponent(r.clientId)}`} className="underline">{r.naam}</Link></td>
                <td className="py-1 pr-3">{KANAAL[r.kanaal]}</td>
                <td className="py-1 pr-3 whitespace-nowrap">{wanneer(r.laatsteSync)}</td>
                <td className="py-1 pr-3 whitespace-nowrap">{wanneer(r.laatsteGeslaagd)}</td>
                <td className={`py-1 pr-3 ${r.probleem ? "font-semibold text-red-700" : ""}`}>{r.probleem ?? r.status ?? "in orde"}</td>
                <td className="py-1 break-words text-muted-foreground">{r.fout ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function DatastandPerKlant() {
  const [regels, setRegels] = useState<KlantSyncRegel[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [aiBudget, setAiBudget] = useState<string | null>(null);
  useEffect(() => {
    let actief = true;
    fetch("/api/admin/datastand")
      .then(async (r) => ({ ok: r.ok, status: r.status, body: await r.json().catch(() => null) }))
      .then(({ ok, status, body }) => {
        if (!actief) return;
        if (ok) { setRegels((body?.regels ?? []) as KlantSyncRegel[]); setAiBudget(typeof body?.aiBudget === "string" ? body.aiBudget : null); }
        else setFout(typeof body?.error === "string" ? body.error : `HTTP ${status}`);
      })
      .catch((e) => { if (actief) setFout(e instanceof Error ? e.message : "Geen verbinding"); });
    return () => { actief = false; };
  }, []);
  return (
    <section data-datastand-per-klant className="mb-8 rounded-lg border border-border bg-card p-4">
      <h2 className="text-lead font-semibold text-brand-gray">Datastand per klant</h2>
      <p className="mt-1 mb-3 text-body text-muted-foreground">
        Per klant en kanaal de laatste sync, de status en de foutregel. Een probleem is een mislukte of onvolledige
        Google-sync, meer dan 36 uur geen geslaagde sync, of een kanaalkoppeling waarvan de advertenties volgens de
        wekelijkse domeincontrole naar een ander domein gaan dan dat van de klant. Gebruikers zien dit niet.
      </p>
      {(() => {
        const budget = aiBudgetMelding(aiBudget);
        return budget ? <p data-ai-budget className="mb-3 text-body font-semibold text-destructive">{budget.message}</p> : null;
      })()}
      {fout ? <p className="text-body text-red-700">Niet te lezen: {fout}</p>
        : regels === null ? <p className="text-body text-muted-foreground">Laden...</p>
        : <DatastandTabel regels={regels} />}
    </section>
  );
}
