"use client";

// Het invoerveld voor het website-adres en de concurrenten van een klant (besluit eigenaar 17 december 2026). Staat op
// het tabblad Second Opinion, boven de auditknoppen: daar wordt het gebruikt (punt 7 vergelijkt de USP's met 2-3
// concurrenten), en een klant heeft geen eigen instellingenpagina. #7 verwijst ernaartoe met het anker
// CONCURRENT_INVOER_ANKER.
//
// Wij stellen voor, het bureau bevestigt: een voorstel vult alleen een vakje, en pas Opslaan bewaart het. Een meekijker
// krijgt van de route een 403 en ziet het blok niet; wie niet mag opslaan (zonder settings:write) ziet het alleen lezend.

import { useCallback, useEffect, useState } from "react";
import { Globe, Loader2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Uitleg } from "@/components/ui/uitleg";
import { CONCURRENT_INVOER_ANKER } from "@/lib/second-opinion/concurrent-verwijzing";

interface Voorstel { naam: string; domein: string | null; reden: string }
interface Stand {
  website: string | null;
  concurrenten: Array<string | null>;
  voorstellen: { website: { url: string; domein: string; reden: string } | null; concurrenten: Voorstel[]; geenVoorstellen: string | null };
  magSchrijven: boolean;
  nietOpslaan: string | null;
}
interface Fout { veld: "website" | "concurrent"; vak?: number; reden: string }

const VAKKEN = [0, 1, 2] as const;

/**
 * `onSchrijfrecht` meldt of deze gebruiker hier kan opslaan: de verwijzing "Concurrenten opgeven" bij #7 staat er alleen
 * dan (review 17 december 2026: wie niet mag opslaan, kon daar niets invullen).
 */
export function WebsiteConcurrentenInvoer({ clientId, onSchrijfrecht }: { clientId: string; onSchrijfrecht?: (mag: boolean) => void }) {
  const [stand, setStand] = useState<Stand | null>(null);
  const [verborgen, setVerborgen] = useState(false);
  const [website, setWebsite] = useState("");
  const [concurrenten, setConcurrenten] = useState<string[]>(["", "", ""]);
  const [hints, setHints] = useState<string[]>(["", "", ""]);
  const [fouten, setFouten] = useState<Fout[]>([]);
  const [melding, setMelding] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);

  const laad = useCallback(async () => {
    const res = await fetch(`/api/klant/website-concurrenten?client_id=${encodeURIComponent(clientId)}`).catch(() => null);
    if (!res) { setMelding("De website en concurrenten zijn nu niet te laden."); return; }
    if (res.status === 401 || res.status === 403) { setVerborgen(true); onSchrijfrecht?.(false); return; }
    if (!res.ok) { setMelding("De website en concurrenten zijn nu niet te laden."); return; }
    const data = (await res.json()) as Stand;
    setStand(data);
    onSchrijfrecht?.(!!data.magSchrijven);
    setWebsite(data.website ?? "");
    setConcurrenten(VAKKEN.map((i) => data.concurrenten[i] ?? ""));
    setHints(["", "", ""]);
  }, [clientId, onSchrijfrecht]);

  useEffect(() => { void laad(); }, [laad]);

  if (verborgen) return null;
  const alleenLezen = !stand?.magSchrijven;
  const ingevuld = new Set(concurrenten.map((c) => c.trim().toLowerCase()).filter(Boolean));

  function gebruik(v: Voorstel) {
    const vrij = concurrenten.findIndex((c) => !c.trim());
    if (vrij < 0) { setMelding("Alle drie de vakjes zijn gevuld; maak er eerst een leeg."); return; }
    setMelding(null);
    setConcurrenten((oud) => oud.map((c, i) => (i === vrij ? (v.domein ?? "") : c)));
    if (!v.domein) {
      setHints((oud) => oud.map((h, i) => (i === vrij ? `Adres van ${v.naam}` : h)));
      requestAnimationFrame(() => document.getElementById(`concurrent-${vrij + 1}`)?.focus());
    }
  }

  async function opslaan() {
    setBezig(true); setFouten([]); setMelding(null);
    try {
      const res = await fetch("/api/klant/website-concurrenten", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: clientId, website: website.trim() || null, concurrenten: concurrenten.map((c) => c.trim() || null) }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; fouten?: Fout[]; ongewijzigd?: boolean };
      if (!res.ok) { setFouten(data.fouten ?? []); setMelding(data.error ?? "Opslaan mislukt."); return; }
      await laad();
      // Waar: een Second Opinion meet de website opnieuw zodra de opgegeven website of concurrenten afwijken van wat de
      // laatste meting gebruikte (invoerGewijzigd in lib/website/opslag.ts), ook binnen de 30 dagen.
      setMelding(data.ongewijzigd ? "Er was niets veranderd." : "Opgeslagen. De volgende Second Opinion meet de website opnieuw en vergelijkt met deze concurrenten.");
    } catch {
      setMelding("Opslaan mislukt (geen verbinding).");
    } finally {
      setBezig(false);
    }
  }

  const foutBij = (veld: Fout["veld"], vak?: number) => fouten.filter((f) => f.veld === veld && (veld === "website" || f.vak === vak || f.vak === undefined)).map((f) => f.reden).join("; ");
  const voorstellen = (stand?.voorstellen.concurrenten ?? []).filter((v) => !(v.domein && ingevuld.has(v.domein)));
  const websiteVoorstel = stand?.voorstellen.website && ![stand.voorstellen.website.domein, stand.voorstellen.website.url].includes(website.trim().toLowerCase()) ? stand.voorstellen.website : null;

  return (
    <div id={CONCURRENT_INVOER_ANKER} className="bg-card rounded-lg border border-border px-4 py-4 sm:px-5 space-y-4 mb-4 scroll-mt-20" data-website-concurrenten>
      <div className="flex items-center gap-2">
        <Globe className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden />
        <h3 className="text-lead font-semibold text-gray-900">Website en concurrenten</h3>
        <Uitleg label="Waarom dit nodig is">
          Punt 7 van de Second Opinion vergelijkt de USP&apos;s van de klant met die van twee of drie concurrenten. Alleen de
          adressen die hier opgeslagen staan tellen. De voorstellen komen uit de eigen data van het account (zoekwoorden,
          uitsluitingen, zoektermen); ze worden pas gebruikt als je ze overneemt en opslaat. Van een concurrent opent de
          website-analyse alleen de homepage.
        </Uitleg>
      </div>

      {!stand && !melding && <div className="flex justify-center py-3"><Loader2 className="w-4 h-4 animate-spin text-muted-foreground" /></div>}

      {stand && (
        <>
          {stand.nietOpslaan && <p className="text-micro text-muted-foreground">{stand.nietOpslaan}</p>}
          <div className="space-y-1">
            <label htmlFor="website-adres" className="text-meta font-medium text-gray-700">Website van de klant</label>
            <Input id="website-adres" value={website} disabled={alleenLezen} placeholder="https://www.voorbeeld.nl"
              onChange={(e) => setWebsite(e.target.value)} aria-invalid={!!foutBij("website") || undefined} inputMode="url" />
            {foutBij("website") && <p className="text-micro text-red-700">{foutBij("website")}</p>}
            {!alleenLezen && websiteVoorstel && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-micro text-muted-foreground">
                <span className="min-w-0 break-words">Voorstel: <strong className="text-gray-800">{websiteVoorstel.domein}</strong> ({websiteVoorstel.reden})</span>
                <button type="button" className="font-semibold text-brand-blue-ink underline" onClick={() => setWebsite(websiteVoorstel.url)}>Gebruik</button>
              </div>
            )}
          </div>

          <div className="space-y-1">
            <span className="text-meta font-medium text-gray-700">Concurrenten (twee of drie)</span>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
              {VAKKEN.map((i) => (
                <div key={i} className="min-w-0 space-y-1">
                  <Input id={`concurrent-${i + 1}`} aria-label={`Concurrent ${i + 1}`} value={concurrenten[i]} disabled={alleenLezen}
                    placeholder={hints[i] || `Concurrent ${i + 1}, bijv. concurrent.nl`} inputMode="url"
                    aria-invalid={!!foutBij("concurrent", i + 1) || undefined}
                    onChange={(e) => setConcurrenten((oud) => oud.map((c, j) => (j === i ? e.target.value : c)))} />
                  {foutBij("concurrent", i + 1) && <p className="text-micro text-red-700">{foutBij("concurrent", i + 1)}</p>}
                </div>
              ))}
            </div>
          </div>

          {!alleenLezen && (
            <div className="space-y-2">
              <span className="text-meta font-medium text-gray-700">Voorstellen uit de eigen data</span>
              {voorstellen.length === 0 ? (
                <p className="text-micro text-muted-foreground">{stand.voorstellen.geenVoorstellen ?? "Geen nieuwe voorstellen."}</p>
              ) : (
                <ul className="divide-y divide-border/60 rounded-md border border-border/60">
                  {voorstellen.map((v) => (
                    <li key={`${v.naam}|${v.domein ?? ""}`} className="flex items-start justify-between gap-3 px-3 py-2">
                      <div className="min-w-0">
                        <p className="text-sm text-gray-900 break-words">
                          <strong>{v.naam}</strong>{" "}
                          <span className="text-muted-foreground">{v.domein ?? "(adres onbekend: vul het zelf in)"}</span>
                        </p>
                        <p className="text-micro text-muted-foreground break-words">{v.reden}</p>
                      </div>
                      <Button type="button" variant="outline" size="sm" className="h-7 shrink-0 text-xs" onClick={() => gebruik(v)}>Gebruik</Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {!alleenLezen && (
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" size="sm" className="gap-1.5" disabled={bezig} onClick={() => { void opslaan(); }}>
                {bezig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}Opslaan
              </Button>
            </div>
          )}
        </>
      )}
      {melding && <p className="text-micro text-muted-foreground" role="status">{melding}</p>}
    </div>
  );
}
