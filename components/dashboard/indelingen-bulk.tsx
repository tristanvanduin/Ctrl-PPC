"use client";

// "Indelingen": het sjabloon voor alle klanten van een bureau in één lijst (fase 2 van de
// dashboard-indelingen). Per klant het voorstel met de reden, een keuzemenu om het te verbeteren en
// een vinkje; daarna een proefrun met de telling, en "Toepassen op N aangevinkte".
//
// ── WAAROM EEN LIJST ────────────────────────────────────────────────────────
//
// Veertig klanten één voor één openen om op "Gebruiken" te klikken is veertig paginabezoeken. Hier
// is het één scherm: de meeste voorstellen kloppen, en de afwijkers zie je in de kolom Reden.
//
// ── WAT ER STANDAARD AANGEVINKT STAAT ───────────────────────────────────────
//
// De klanten zonder keuze. Een klant met een keuze staat uit: die keuze is een besluit van iemand,
// en een bulkactie hoort dat niet ongemerkt te overschrijven. Wie hem toch wil vervangen, vinkt hem
// aan; de kolom Nu laat zien wat er dan verdwijnt.
//
// Opslaan gaat via POST /api/indeling/sjabloon, dezelfde route en dezelfde rechtentoets als de
// voorstelbalk op het Overzicht. De lijst zelf komt uit /api/indeling/bureau, alleen binnen de
// eigen bureaus.
//
// Boven de lijst de bureaustandaard als die er is (fase 5; opslaan gaat in de editor op het
// Overzicht), en voor een pakket onder Growth één regel dat eigen indelingen daar bij horen: geen
// uitgegrijsde knoppen op het Overzicht, wel hier waar het bureau zijn indelingen beheert.

import { useEffect, useMemo, useState } from "react";
import { SJABLOON_IDS, SJABLOON_LABEL, telPerSjabloon, type SjabloonId, type Voorstel } from "@/lib/benchmark/sjabloon-voorstel";
import { GEEN_EIGEN_INDELING_TEKST } from "@/lib/chat/toegang";
import { BLOK_CATALOGUS } from "@/lib/indeling/catalogus";
import { leesIndeling } from "@/lib/indeling/valideer";
import { voorKlantVan, type DashboardIndeling } from "@/lib/indeling/sjablonen";
import { Tabel, Kop, KolomKop, Body, Rij, NaamCel, Cel } from "./data-table";
import { Uitleg } from "@/components/ui/uitleg";

interface Rijdata {
  clientId: string;
  naam: string;
  gekozen: SjabloonId | null;
  voorstel: Voorstel;
  geldt: SjabloonId;
}

interface Proefuitslag { aantal: number; gewijzigd: number; telling: Array<{ sjabloon: SjabloonId; aantal: number }> }

/** De bureaustandaard in één regel, voor de test zuiver: het sjabloon, en de eigen blokken als die er zijn. */
export function bureaustandaardZin(st: DashboardIndeling): string {
  if (!st.blokken) return `${SJABLOON_LABEL[st.sjabloon]}, zoals het sjabloon`;
  const verborgen = st.blokken.filter((b) => !voorKlantVan(b)).length;
  return `${SJABLOON_LABEL[st.sjabloon]} met eigen blokken: ${st.blokken.map((b) => BLOK_CATALOGUS[b.id].naam).join(", ")}`
    + (verborgen > 0 ? ` (${verborgen} niet voor de klant)` : "");
}

/**
 * Zuiver, voor de test: wat er na het toepassen per klant geldt. Aangevinkt: de keuze uit het menu;
 * niet aangevinkt: wat er nu geldt. Zo telt de samenvatting altijd op tot het aantal klanten.
 */
export function naToepassen(rijen: readonly Rijdata[], menu: Readonly<Record<string, SjabloonId>>, aan: ReadonlySet<string>): SjabloonId[] {
  return rijen.map((r) => (aan.has(r.clientId) ? (menu[r.clientId] ?? r.voorstel.sjabloon) : r.geldt));
}

export function IndelingenBulk({ eigenBureau }: { eigenBureau: string | null }) {
  const [bureaus, setBureaus] = useState<Array<{ id: string; naam: string }> | null>(null);
  const [bureau, setBureau] = useState<string | null>(null);
  const [rijen, setRijen] = useState<Rijdata[] | null>(null);
  const [menu, setMenu] = useState<Record<string, SjabloonId>>({});
  const [aan, setAan] = useState<Set<string>>(new Set());
  const [proef, setProef] = useState<Proefuitslag | null>(null);
  const [bezig, setBezig] = useState(false);
  const [melding, setMelding] = useState<string | null>(null);
  const [verborgen, setVerborgen] = useState(false);
  const [standaard, setStandaard] = useState<DashboardIndeling | null>(null);
  const [eigenIndeling, setEigenIndeling] = useState<boolean | null>(null);

  useEffect(() => {
    let af = false;
    fetch("/api/indeling/bureau")
      .then(async (res) => {
        if (af) return;
        // Geen recht of geen opslag: dan niets, net als de andere secties van het beheer.
        if (!res.ok) { setVerborgen(true); return; }
        const data = (await res.json()) as { bureaus: Array<{ id: string; naam: string }> };
        setBureaus(data.bureaus);
        const begin = data.bureaus.find((b) => b.id === eigenBureau)?.id ?? data.bureaus[0]?.id ?? null;
        setBureau(begin);
      })
      .catch(() => { if (!af) setVerborgen(true); });
    return () => { af = true; };
  }, [eigenBureau]);

  useEffect(() => {
    if (!bureau) return;
    let af = false;
    setRijen(null);
    setProef(null);
    setMelding(null);
    fetch(`/api/indeling/bureau?agency_id=${encodeURIComponent(bureau)}`)
      .then(async (res) => {
        if (af) return;
        const data = (await res.json().catch(() => null)) as {
          rijen?: Rijdata[]; error?: string; bureaustandaard?: { sjabloon?: unknown; blokken?: unknown } | null; eigenIndeling?: boolean;
        } | null;
        if (!res.ok || !data?.rijen) { setMelding(data?.error ?? `Laden mislukt (${res.status})`); setRijen([]); return; }
        setStandaard(data.bureaustandaard ? leesIndeling(data.bureaustandaard.sjabloon, data.bureaustandaard.blokken) : null);
        setEigenIndeling(data.eigenIndeling ?? null);
        setRijen(data.rijen);
        setMenu(Object.fromEntries(data.rijen.map((r) => [r.clientId, r.gekozen ?? r.voorstel.sjabloon])));
        setAan(new Set(data.rijen.filter((r) => !r.gekozen).map((r) => r.clientId)));
      })
      .catch(() => { if (!af) { setMelding("Laden mislukt."); setRijen([]); } });
    return () => { af = true; };
  }, [bureau]);

  const telling = useMemo(() => telPerSjabloon(naToepassen(rijen ?? [], menu, aan)), [rijen, menu, aan]);
  const aangevinkt = (rijen ?? []).filter((r) => aan.has(r.clientId));

  const zetMenu = (clientId: string, s: SjabloonId) => { setMenu((m) => ({ ...m, [clientId]: s })); setProef(null); };
  const zetAan = (clientId: string, v: boolean) => {
    setAan((oud) => { const n = new Set(oud); if (v) n.add(clientId); else n.delete(clientId); return n; });
    setProef(null);
  };

  async function verstuur(alsProef: boolean) {
    if (aangevinkt.length === 0) return;
    setBezig(true);
    setMelding(null);
    try {
      const res = await fetch("/api/indeling/sjabloon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proef: alsProef, keuzes: aangevinkt.map((r) => ({ clientId: r.clientId, sjabloon: menu[r.clientId] ?? r.voorstel.sjabloon })) }),
      });
      const data = (await res.json().catch(() => null)) as (Proefuitslag & { opgeslagen?: number; error?: string }) | null;
      if (!res.ok) { setMelding(data?.error ?? `Mislukt (${res.status})`); return; }
      if (alsProef) { setProef(data); return; }
      // Lokaal bijwerken: de keuze is nu wat er gekozen is, en die rijen gaan uit.
      setRijen((oud) => (oud ?? []).map((r) => (aan.has(r.clientId) ? { ...r, gekozen: menu[r.clientId] ?? r.voorstel.sjabloon, geldt: menu[r.clientId] ?? r.voorstel.sjabloon } : r)));
      setAan(new Set());
      setProef(null);
      setMelding(`${data?.opgeslagen ?? 0} klant${data?.opgeslagen === 1 ? "" : "en"} opgeslagen.`);
    } finally {
      setBezig(false);
    }
  }

  if (verborgen) return null;

  return (
    <section className="mb-8">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="text-title font-semibold text-brand-gray">
          Indelingen
          <Uitleg label="Uitleg bij Indelingen" className="ml-1.5 align-middle">
            Het dashboardsjabloon per klant. Het voorstel volgt uit omzet, beurzen, bedrijfsmodel en niche; verbeter
            de afwijkers in het menu. Klanten met een eigen keuze staan uit en worden alleen overschreven als je ze
            aanvinkt. Het sjabloon bepaalt de blokken op het Overzicht en de woorden van de kerncijfers (leads of conversies).
          </Uitleg>
        </h2>
        {bureaus && bureaus.length > 1 && (
          <select value={bureau ?? ""} onChange={(e) => setBureau(e.target.value)} aria-label="Bureau"
            className="rounded border border-border bg-card px-2 py-1 text-meta focus:border-brand-blue focus:outline-none">
            {bureaus.map((b) => <option key={b.id} value={b.id}>{b.naam}</option>)}
          </select>
        )}
      </div>
      {standaard && (
        <p data-bureaustandaard className="mb-2 text-meta text-brand-gray">
          Bureaustandaard: {bureaustandaardZin(standaard)}. Klanten zonder eigen keuze volgen hem; aanpassen kan in de editor op het Overzicht.
        </p>
      )}
      {eigenIndeling === false && <p className="mb-2 text-meta text-muted-foreground">{GEEN_EIGEN_INDELING_TEKST} Ook de bureaustandaard hoort bij Growth.</p>}

      {rijen === null ? (
        bureau ? <p className="text-meta text-muted-foreground">Laden…</p> : bureaus && <p className="text-meta text-muted-foreground">Geen bureau om in te delen.</p>
      ) : (
        <>
          <p data-indeling-telling className="mb-2 text-meta text-brand-gray">
            Na toepassen: {telling.filter((t) => t.aantal > 0).map((t) => `${t.aantal} ${SJABLOON_LABEL[t.sjabloon]}`).join(" · ") || "geen klanten"} = {rijen.length}
          </p>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-meta text-brand-gray">
              <input type="checkbox" checked={rijen.length > 0 && aangevinkt.length === rijen.length}
                onChange={(e) => { setAan(e.target.checked ? new Set(rijen.map((r) => r.clientId)) : new Set()); setProef(null); }} />
              Alles
            </label>
            <button type="button" onClick={() => verstuur(true)} disabled={bezig || aangevinkt.length === 0}
              className="ml-auto rounded-lg border border-border bg-card px-3 py-1.5 text-meta font-medium text-brand-gray disabled:opacity-40">
              Proefrun
            </button>
            <button type="button" onClick={() => verstuur(false)} disabled={bezig || aangevinkt.length === 0}
              className="rounded-lg bg-brand-blue-ink px-3 py-1.5 text-meta font-medium text-white disabled:opacity-40">
              {bezig ? "Bezig…" : `Toepassen op ${aangevinkt.length} aangevinkte`}
            </button>
          </div>
          {proef && (
            <p className="mb-3 rounded-lg border border-border bg-gray-50/70 px-3 py-2 text-meta text-brand-gray">
              Proefrun, nog niets opgeslagen: {proef.aantal} klant{proef.aantal === 1 ? "" : "en"}, waarvan {proef.gewijzigd} een ander sjabloon krijg{proef.gewijzigd === 1 ? "t" : "en"} dan
              er nu is opgeslagen. Verdeling: {proef.telling.filter((t) => t.aantal > 0).map((t) => `${t.aantal} ${SJABLOON_LABEL[t.sjabloon]}`).join(" · ")}.
            </p>
          )}
          {melding && <p className="mb-3 text-meta text-brand-gray">{melding}</p>}
          {rijen.length > 0 && (
            <Tabel>
              <Kop>
                <KolomKop><span className="sr-only">Aanvinken</span></KolomKop>
                <KolomKop>Klant</KolomKop>
                <KolomKop>Nu</KolomKop>
                <KolomKop>Sjabloon</KolomKop>
                <KolomKop breed>Reden van het voorstel</KolomKop>
              </Kop>
              <Body>
                {rijen.map((r) => (
                  <Rij key={r.clientId}>
                    <Cel>
                      <input type="checkbox" aria-label={`${r.naam} aanvinken`} checked={aan.has(r.clientId)} onChange={(e) => zetAan(r.clientId, e.target.checked)} />
                    </Cel>
                    <NaamCel>{r.naam}</NaamCel>
                    <Cel nowrap zacht>{r.gekozen ? SJABLOON_LABEL[r.gekozen] : "—"}</Cel>
                    <Cel nowrap>
                      <select value={menu[r.clientId] ?? r.voorstel.sjabloon} aria-label={`Sjabloon voor ${r.naam}`}
                        onChange={(e) => zetMenu(r.clientId, e.target.value as SjabloonId)}
                        className="rounded border border-border bg-card px-2 py-1 text-meta focus:border-brand-blue focus:outline-none">
                        {SJABLOON_IDS.map((s) => (
                          <option key={s} value={s}>{SJABLOON_LABEL[s]}{s === r.voorstel.sjabloon ? " (voorstel)" : ""}</option>
                        ))}
                      </select>
                    </Cel>
                    <Cel zacht>{r.voorstel.reden}</Cel>
                  </Rij>
                ))}
              </Body>
            </Tabel>
          )}
        </>
      )}
    </section>
  );
}
