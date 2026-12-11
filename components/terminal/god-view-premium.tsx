"use client";

import { useEffect, useState } from "react";
import { Gem, ShieldAlert, TrendingUp, AlertTriangle, Loader2, Filter } from "lucide-react";
import { Tabel, Kop, KolomKop, Body, Rij, NaamCel, Cel, GetalCel } from "@/components/dashboard/data-table";
import { CHURN_KLEUR } from "@/lib/branding/chart-colors";
import { isDemoMode } from "@/lib/demo/demo-mode";
import { DEMO_GOD_VIEW_CELLEN, DEMO_GOD_VIEW_CHURN_CELLEN } from "@/lib/demo/god-view-demo";
import { BEDRIJFSMODELLEN, nichesPerGroep } from "@/lib/benchmark/segment";
import { Uitleg } from "@/components/ui/uitleg";
import { formatRoas } from "@/lib/forecast-format";

// ============================================================================
// GOD VIEW PREMIUM: cross-agency benchmark + churn-concentratie
// ============================================================================
//
// Dit is het gemarkete "God View" (lib/marketing/modules.ts, tot nu toe gebouwd:false) --
// NIET te verwarren met God Mode hierboven (eigen platform, ongeanonimiseerd, alle klantnamen
// zichtbaar) of Agency God View (eigen bureau, ook ongeanonimiseerd). Dit hier is het stuk waarbij
// de identiteit van individuele bureaus/accounts NOOIT zichtbaar mag zijn -- alleen mediane
// cijfers en tellingen per segment, en alleen als het segment k-anoniem genoeg is
// (lib/benchmark/cel.ts).
//
// Met 2 echte bureaus in productie haalt geen enkele cel de echte drempel (4 bureaus) -- dat is
// geen bug, dat is precies waar de regel voor bestaat. Om dit tijdens de bouw- en stijlfase toch
// zichtbaar te maken is er GEEN fictieve bureau-data in de database gezet (dat zou de
// vertrouwensdoctrine van dit dashboard breken -- nergens gefabriceerde cijfers als echt
// presenteren). In plaats daarvan: de testdrempel die al bestond (lib/benchmark/cel.ts's
// TEST_DREMPELS, expliciet goedgekeurd door de eigenaar op 17 augustus 2026: "anonimiteit in de
// testfase boeit me niet") -- ECHTE data, verlaagde drempel, altijd zichtbaar gelabeld als
// TESTMODUS zodat niemand dit ooit voor een echte, k-anonieme uitkomst aanziet.

interface RatioCel {
  model: string | null;
  niche: string | null;
  nicheLabel: string | null;
  accounts: number;
  bureaus: number;
  metrics: { medianCpa: number | null; medianRoas: number | null; accountsMetCpa: number; accountsMetRoas: number } | null;
}

interface ChurnCel {
  model: string | null;
  niche: string | null;
  nicheLabel: string | null;
  accounts: number;
  bureaus: number;
  churn: { rood: number; amber: number; groen: number; onbekend: number } | null;
}

interface Stand {
  bureausMetKwalificerendeData: number;
  bureausNodigVoorEersteCel: number;
  accountsNodigVoorEersteCel: number;
  accountsMetAfbakening: number;
  cellenTotaal: number;
  cellenDeelbaar: number;
}

interface Antwoord<C> {
  testMode: boolean;
  testModeWaarschuwing: string | null;
  stand: Stand;
  cellen: C[];
}

function segmentTekst(model: string | null, niche: string | null, nicheLabel: string | null): string {
  const modelLabel = model === "b2b" ? "B2B" : model === "b2c" ? "B2C" : null;
  if (modelLabel && niche) return `${modelLabel} · ${nicheLabel ?? niche}`;
  if (modelLabel) return modelLabel;
  return nicheLabel ?? niche ?? "—";
}

function currency(v: number): string {
  return v.toLocaleString("nl-NL", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
}

export function GodViewPremium() {
  const [ratio, setRatio] = useState<Antwoord<RatioCel> | null | undefined>(undefined);
  const [churn, setChurn] = useState<Antwoord<ChurnCel> | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  // Filter op wat er al binnen is: elke cel die de server teruggeeft heeft de k-anonimiteitsdrempel
  // al gehaald (of staat als testmodus gelabeld) -- filteren hier laat dus nooit iets nieuws zien
  // dat de server niet al vrijgaf, het toont alleen een subset van wat al mocht. Land/regio staat
  // hier bewust niet bij: die dimensie zit nog niet in GodViewInvoerRij (lib/benchmark/god-view.ts),
  // dus filteren erop zou een dimensie voorspiegelen die de aggregatie nog niet meet.
  const [modelFilter, setModelFilter] = useState<string>("");
  const [nicheFilter, setNicheFilter] = useState<string>("");

  useEffect(() => {
    if (isDemoMode()) {
      setRatio(DEMO_GOD_VIEW_CELLEN);
      setChurn(DEMO_GOD_VIEW_CHURN_CELLEN);
      return;
    }
    let cancelled = false;
    Promise.all([
      fetch("/api/platform/god-view?testdrempel=true").then((r) => r.json()),
      fetch("/api/platform/god-view-churn?testdrempel=true").then((r) => r.json()),
    ])
      .then(([r, c]) => {
        if (cancelled) return;
        if (r?.error || c?.error) { setError(r?.error ?? c?.error); return; }
        setRatio(r as Antwoord<RatioCel>);
        setChurn(c as Antwoord<ChurnCel>);
      })
      .catch((e) => { if (!cancelled) setError(String(e)); });
    return () => { cancelled = true; };
  }, []);

  if (error) {
    return <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-body text-amber-800">{error}</div>;
  }
  if (ratio === undefined || churn === undefined) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-brand-blue-ink" />
      </div>
    );
  }
  if (!ratio || !churn) return null;

  const matchtFilter = (c: { model: string | null; niche: string | null }) =>
    (!modelFilter || c.model === modelFilter) && (!nicheFilter || c.niche === nicheFilter);

  const deelbareRatioCellen = ratio.cellen.filter((c) => c.metrics !== null && matchtFilter(c)).sort((a, b) => b.accounts - a.accounts);
  const deelbareChurnCellen = churn.cellen.filter((c) => c.churn !== null && (c.churn.rood + c.churn.amber) > 0 && matchtFilter(c));
  const nietDeelbaar = ratio.stand.cellenTotaal === 0;

  return (
    // Geen eigen max-w meer (B13): de pagina heeft één container, zie god-mode.tsx. De twee
    // tabellen staan pas vanaf xl naast elkaar (B11), daaronder onder elkaar op volle breedte.
    <div data-padding-eigen="de premiumkaart van God View: een eigen kaartsoort met dubbele rand en meer ruimte" className="min-w-0 space-y-5 rounded-2xl border-2 border-indigo-300/50 bg-card p-6 shadow-md relative overflow-hidden">
      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-indigo-500 via-violet-500 to-indigo-500" />
      <div className="flex flex-wrap items-center gap-2">
        <Gem className="h-5 w-5 text-indigo-600" />
        <h2 className="text-title font-bold text-brand-gray">God View</h2>
        <Uitleg label="Uitleg bij God View">
          Hoe presteert een account t.o.v. vergelijkbare accounts bij ANDERE bureaus, en waar in het
          platform is churnrisico geconcentreerd? Altijd geaggregeerd en anoniem — nooit een
          individueel bureau of account herleidbaar, gewaarborgd door {ratio.stand.bureausNodigVoorEersteCel === 1 ? "de testdrempel hieronder" : "een harde k-anonimiteitsdrempel"}.
        </Uitleg>
        <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-micro font-bold uppercase tracking-wide text-white">Premium</span>
        <span className="ml-auto text-meta text-muted-foreground">Voor C-level &amp; sales — niet alleen marketing</span>
      </div>
      {/* De privacybelofte blijft in één zin zichtbaar: wie andermans cijfers ziet, moet zonder te
          tikken weten dat niemand herleidbaar is. Het hoe staat achter de i bij de titel. */}
      <p className="text-meta text-muted-foreground">Altijd geaggregeerd en anoniem.</p>

      {!nietDeelbaar && (
        // B14 (#73): op 390 liep de nichekeuze over de rand. Elk label krijgt de volle breedte op
        // een telefoon en het select krimpt mee (min-w-0), vanaf sm weer naast elkaar.
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-indigo-200 bg-indigo-50/60 px-3 py-2.5" data-godview-filter="">
          <span className="flex items-center gap-1.5 text-meta font-medium text-indigo-700">
            <Filter className="h-3.5 w-3.5" /> Filter
          </span>
          <label className="flex w-full min-w-0 items-center gap-1.5 text-meta text-muted-foreground sm:w-auto">
            Bedrijfsmodel
            <select
              value={modelFilter}
              onChange={(e) => setModelFilter(e.target.value)}
              className="min-w-0 flex-1 rounded-md border border-border bg-card px-2 py-1 text-body font-medium text-brand-gray focus:outline-none focus:ring-1 focus:ring-indigo-400 sm:max-w-xs sm:flex-none"
            >
              <option value="">Alle</option>
              {BEDRIJFSMODELLEN.map((b) => <option key={b.waarde} value={b.waarde}>{b.label}</option>)}
            </select>
          </label>
          <label className="flex w-full min-w-0 items-center gap-1.5 text-meta text-muted-foreground sm:w-auto">
            Branche/niche
            <select
              value={nicheFilter}
              onChange={(e) => setNicheFilter(e.target.value)}
              className="min-w-0 flex-1 rounded-md border border-border bg-card px-2 py-1 text-body font-medium text-brand-gray focus:outline-none focus:ring-1 focus:ring-indigo-400 sm:max-w-xs sm:flex-none"
            >
              <option value="">Alle</option>
              {nichesPerGroep().map((g) => (
                <optgroup key={g.groep} label={g.groep}>
                  {g.opties.map((n) => <option key={n.waarde} value={n.waarde}>{n.label}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          {(modelFilter || nicheFilter) && (
            <button
              onClick={() => { setModelFilter(""); setNicheFilter(""); }}
              className="text-meta text-indigo-600 hover:underline"
            >
              Filter wissen
            </button>
          )}
        </div>
      )}

      {(ratio.testMode || churn.testMode) && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div className="text-meta text-amber-900">
            <p className="font-semibold">{ratio.testModeWaarschuwing ?? churn.testModeWaarschuwing}</p>
            <p className="mt-0.5 text-amber-800">
              {ratio.stand.bureausMetKwalificerendeData} bureau{ratio.stand.bureausMetKwalificerendeData === 1 ? "" : "s"} met kwalificerende data ·
              {" "}nodig voor een echte cel: {ratio.stand.bureausNodigVoorEersteCel === 1 ? "MIN_BUREAUS uit cel.ts" : `${ratio.stand.bureausNodigVoorEersteCel} bureaus`}.
              {" "}Zodra dat aantal groeit, verschijnen dezelfde cellen ook zonder testdrempel.
            </p>
          </div>
        </div>
      )}

      {nietDeelbaar ? (
        <p className="rounded-lg border border-border bg-gray-50/70 px-3 py-2 text-body text-muted-foreground">
          Nog geen enkele cel — geen enkel account (van een opt-in-bureau) heeft zowel een
          bedrijfsmodel/niche als spend deze maand.
        </p>
      ) : (
        // B11 (#33, #68): op lg stonden de twee tabellen naast elkaar in een kaart met
        // overflow-hidden, en Mediane ROAS viel eraf. Naast elkaar pas vanaf xl, elke cel min-w-0
        // (anders rekt de tabel de rastercel op in plaats van zelf te scrollen), en de tabel
        // scrolt binnen zijn rand met de scrollhint van Tabel.
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2" data-godview-benchmark="">
          <section className="min-w-0">
            <div className="mb-2 flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-indigo-600" />
              <h3 className="text-body font-semibold text-brand-gray">Hoe verhoud je je tot andere bureaus</h3>
            </div>
            <div className="overflow-hidden rounded-lg border border-border">
              <Tabel>
                <Kop>
                  <KolomKop>Segment</KolomKop>
                  <KolomKop getal>Accounts</KolomKop>
                  <KolomKop getal>Bureaus</KolomKop>
                  <KolomKop getal>Mediane CPA</KolomKop>
                  <KolomKop getal>Mediane ROAS</KolomKop>
                </Kop>
                <Body>
                  {deelbareRatioCellen.slice(0, 12).map((c, i) => (
                    <Rij key={i}>
                      <NaamCel>{segmentTekst(c.model, c.niche, c.nicheLabel)}</NaamCel>
                      <GetalCel>{c.accounts}</GetalCel>
                      <GetalCel>{c.bureaus}</GetalCel>
                      <GetalCel>{c.metrics?.medianCpa != null ? currency(c.metrics.medianCpa) : "—"}</GetalCel>
                      <GetalCel>{c.metrics?.medianRoas != null ? formatRoas(c.metrics.medianRoas) : "—"}</GetalCel>
                    </Rij>
                  ))}
                  {deelbareRatioCellen.length === 0 && (
                    <Rij><Cel>Nog geen deelbare cel — te weinig accounts/bureaus per segment, ook in testmodus.</Cel></Rij>
                  )}
                </Body>
              </Tabel>
            </div>
          </section>

          <section className="min-w-0">
            <div className="mb-2 flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-red-500" />
              <h3 className="text-body font-semibold text-brand-gray">Churn-concentratie per branche</h3>
              {churn.cellen.some((c) => c.churn === null) && (
                <Uitleg label="Uitleg bij Churn-concentratie per branche">
                  Segmenten onder de drempel tonen bewust geen telling.
                </Uitleg>
              )}
            </div>
            <div className="overflow-hidden rounded-lg border border-border">
              <Tabel>
                <Kop>
                  <KolomKop>Segment</KolomKop>
                  <KolomKop getal>Accounts</KolomKop>
                  <KolomKop getal>Rood</KolomKop>
                  <KolomKop getal>Amber</KolomKop>
                  <KolomKop getal>Groen</KolomKop>
                </Kop>
                <Body>
                  {deelbareChurnCellen.slice(0, 12).map((c, i) => (
                    <Rij key={i}>
                      <NaamCel>{segmentTekst(c.model, c.niche, c.nicheLabel)}</NaamCel>
                      <GetalCel>{c.accounts}</GetalCel>
                      <GetalCel><span className={c.churn!.rood > 0 ? `font-semibold ${CHURN_KLEUR.donker.rood}` : ""}>{c.churn!.rood}</span></GetalCel>
                      <GetalCel><span className={c.churn!.amber > 0 ? `font-semibold ${CHURN_KLEUR.donker.amber}` : ""}>{c.churn!.amber}</span></GetalCel>
                      <GetalCel>{c.churn!.groen}</GetalCel>
                    </Rij>
                  ))}
                  {deelbareChurnCellen.length === 0 && (
                    <Rij><Cel>Geen segment met rood/amber-concentratie — of nog geen deelbare cel.</Cel></Rij>
                  )}
                </Body>
              </Tabel>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
