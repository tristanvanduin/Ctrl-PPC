"use client";

// De naam van het actieve bureau, in Instellingen (GET/PATCH /api/agency/naam). Te wijzigen door de beheerder van
// het bureau; de rest ziet hem alleen. Besluit eigenaar (10 december 2026): de naam uit "Hoe heet je bureau?" is
// later hier aan te passen.

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { BUREAUNAAM_MAX } from "@/lib/tenancy/aanmelden";

export function BureaunaamSectie() {
  const [naam, setNaam] = useState<string | null>(null);
  const [invoer, setInvoer] = useState("");
  const [magWijzigen, setMagWijzigen] = useState(false);
  const [melding, setMelding] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);

  useEffect(() => {
    let weg = false;
    fetch("/api/agency/naam")
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { naam?: string | null; magWijzigen?: boolean } | null) => {
        if (weg || !b?.naam) return;
        setNaam(b.naam);
        setInvoer(b.naam);
        setMagWijzigen(Boolean(b.magWijzigen));
      })
      .catch(() => { /* geen naam: geen sectie */ });
    return () => { weg = true; };
  }, []);

  if (!naam) return null;

  async function opslaan(e: React.FormEvent) {
    e.preventDefault();
    setBezig(true);
    setMelding(null);
    const res = await fetch("/api/agency/naam", {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ naam: invoer }),
    }).catch(() => null);
    const b = (await res?.json().catch(() => null)) as { naam?: string; error?: string } | null;
    setBezig(false);
    if (res?.ok && b?.naam) {
      setNaam(b.naam);
      setMelding("Opgeslagen.");
    } else {
      setMelding(b?.error ?? "Opslaan lukte nu niet.");
    }
  }

  return (
    <section data-bureaunaam className="rounded-lg border border-border bg-card p-4">
      <h2 className="mb-2 text-lead font-semibold text-brand-gray">Bureau</h2>
      {magWijzigen ? (
        <form onSubmit={opslaan} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="min-w-0 flex-1">
            <span className="mb-1 block text-meta text-muted-foreground">Naam van je bureau</span>
            <input
              value={invoer}
              maxLength={BUREAUNAAM_MAX}
              onChange={(e) => setInvoer(e.target.value)}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-body"
            />
          </label>
          <Button type="submit" size="sm" disabled={bezig || invoer.trim() === naam}>{bezig ? "Bezig..." : "Opslaan"}</Button>
        </form>
      ) : (
        <p className="text-body text-brand-gray">{naam}</p>
      )}
      {melding && <p className="mt-2 text-meta text-muted-foreground">{melding}</p>}
    </section>
  );
}
