"use client";

// De klantenlijst.
//
// ── WAAROM DIT ER NU STAAT ──────────────────────────────────────────────────
//
// Hier stond "Klantenlijst wordt gebouwd in fase 4" in een leeg vlak van 384 pixels hoog. Dat is
// het eerste scherm dat iemand ziet die de app opent, en het zegt dus als eerste dat het product
// nog niet af is -- terwijl de klanten er wel degelijk zijn en de dashboards eronder werken.
//
// Dit is niet de volledige fase 4 (geen prestatiecijfers per klant, geen sortering, geen groepen).
// Het is de ontbrekende SCHAKEL: de klanten die de zijbalk al kent, als klikbare kaarten. Zonder
// dit is een klantdashboard alleen bereikbaar door de URL in te typen.

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Search } from "lucide-react";
import { useKlanten } from "@/lib/clients";
import { useAccess } from "@/lib/auth/use-access";
import { Uitleg } from "@/components/ui/uitleg";

export default function ClientsPage() {
  // De lijst komt uit GET /api/klanten (lib/clients.ts): de klanten van het eigen bureau, uit
  // `accounts`. Tijdens het laden skeletten (null), behalve als er al iets te tonen is (een eerdere
  // lading). De demoklant komt er in demo-modus pas bij na de lading, als vaststaat dat er geen sessie
  // is (lib/clients.ts, DE DEMOKLANT). Tot de mount is de lijst leeg, zoals op de server.
  const { stand, zichtbaar, herlaad } = useKlanten();
  const access = useAccess();
  const klanten = stand.status === "laden" && zichtbaar.length === 0 ? null : zichtbaar;
  // Puur cliëntzijdig filter op de al-geladen lijst -- geen nieuwe databron, dus geen risico op
  // een tweede, afwijkende telling naast wat de zijbalk al toont.
  const [zoekterm, setZoekterm] = useState("");
  const gefilterd = useMemo(() => {
    if (!klanten) return klanten;
    const q = zoekterm.trim().toLowerCase();
    if (!q) return klanten;
    return klanten.filter((c) => c.name.toLowerCase().includes(q));
  }, [klanten, zoekterm]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex flex-wrap items-center gap-x-2 text-page font-bold text-brand-blue-ink">
            Klanten{klanten && klanten.length > 0 && (
              <span className="align-middle text-title font-semibold text-muted-foreground">({klanten.length})</span>
            )}
            {/* Hier stond "Overzicht van alle klantaccounts en hun prestaties." De prestaties staan
                er niet: een kaart toont een naam, initialen en of het demodata is. Een ondertitel die
                iets belooft wat het scherm eronder niet levert, is de goedkoopste manier om een
                product minder te vertrouwen. Wie de cijfers per klant wil, leest achter de i waar ze
                wél staan (besluit eigenaar, 7 december 2026: uitleg achter een i). Zonder link: een
                tooltip is geen plek om te klikken, en Portfolio staat in de zijbalk. */}
            <Uitleg label="Uitleg bij Klanten" side="bottom">
              Kies een account om het dashboard te openen. Cijfers naast elkaar per klant staan onder Portfolio.
            </Uitleg>
          </h1>
        </div>
        {klanten && klanten.length > 5 && (
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={zoekterm}
              onChange={(e) => setZoekterm(e.target.value)}
              placeholder="Zoek een klant..."
              className="w-full rounded-lg border border-border bg-card py-2 pl-9 pr-3 text-body text-brand-gray shadow-sm outline-none focus:border-brand-blue"
            />
          </div>
        )}
      </div>

      {stand.status === "fout" && (
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <p className="text-body text-brand-gray">De klantenlijst kon niet worden geladen ({stand.fout}).</p>
          <button type="button" onClick={() => { void herlaad(); }} className="mt-2 text-meta font-medium text-brand-blue-ink underline">
            Opnieuw
          </button>
        </div>
      )}

      {klanten === null ? (
        // Skeletten en geen spinner: de vorm van wat er komt, zodat het scherm niet verspringt.
        <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,18rem),1fr))]">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-[4.5rem] animate-pulse rounded-xl border border-border bg-card" />
          ))}
        </div>
      ) : klanten.length === 0 ? (
        stand.status === "fout" ? null : stand.zonderBureau ? (
          // Lid van geen bureau: de lijst is leeg, ook als hem klanten zijn toegewezen (de regel van
          // klantenlijstVoor). "Aan geen klant gekoppeld" zou dan niet kloppen.
          <div className="rounded-xl border border-border bg-card p-6 shadow-sm" data-zonder-bureau>
            <p className="text-body text-brand-gray">Je account hangt nog aan geen bureau.</p>
            <p className="text-meta text-muted-foreground mt-1">Vraag de beheerder om je aan een bureau te koppelen; daarna staan je klanten hier.</p>
          </div>
        ) : access.unrestricted || access.can("connection:manage") ? (
          <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
            <p className="text-body text-brand-gray">Er zijn nog geen klantaccounts gekoppeld.</p>
            <p className="text-meta text-muted-foreground mt-1">
              Koppel een account via Instellingen, of open de demo met{" "}
              <code className="rounded bg-muted px-1 py-0.5">?demo=1</code> in de URL.
            </p>
          </div>
        ) : (
          // Een meekijker kan in Instellingen niets koppelen; een verwijzing daarheen helpt hem niet.
          <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
            <p className="text-body text-brand-gray">Je bent nog aan geen klant gekoppeld.</p>
            <p className="text-meta text-muted-foreground mt-1">Vraag een beheerder van je bureau om je toegang te geven.</p>
          </div>
        )
      ) : gefilterd && gefilterd.length === 0 ? (
        <p className="text-body text-muted-foreground">Geen klant gevonden voor &quot;{zoekterm}&quot;.</p>
      ) : (
        <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,18rem),1fr))]">
          {(gefilterd ?? klanten).map((c) => (
            <Link
              key={c.id}
              href={`/client/${c.id}`}
              className="group flex items-center gap-3 rounded-xl border border-border bg-card p-4 shadow-sm transition-all hover:-translate-y-0.5 hover:border-brand-blue hover:shadow-md"
            >
              {/* Initialen in plaats van een logo: elke klant heeft een naam, niet elke klant een
                  merkbestand. Zo is de rij visueel gelijk zonder gaten. */}
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-blue/10 text-meta font-semibold text-brand-blue-ink">
                {c.name.slice(0, 2).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-medium text-brand-gray">{c.name}</span>
                {/* "demodata" staat er expliciet bij. Een demoklant die eruitziet als een echte is
                    precies het soort verwarring dat je in een demonstratie niet wilt. */}
                {c.source === "demo" ? (
                  <span className="block text-micro text-muted-foreground">demodata</span>
                ) : c.status === "zonder_account" ? (
                  <span className="block text-micro text-muted-foreground">geen account gekoppeld</span>
                ) : null}
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
