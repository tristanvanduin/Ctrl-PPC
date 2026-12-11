"use client";

// Het scherm Koppelingen (Instellingen > Koppelingen): klanten x kanalen voor het eigen bureau (besluit eigenaar
// 10 december 2026). Per vakje: gekoppeld (met bewijs en "Ongedaan maken"), voorstel (bevestigen of afwijzen, met
// bewijs) of open (handmatig kiezen uit een zoekbare lijst). Bovenaan "Alle voorstellen bevestigen". Alles via
// /api/connections/kanalen; de regels staan in lib/kanaal-koppelen/matrix.ts. Zolang er niets te tonen is (migratie
// 137 niet gedraaid, of nog geen platform gekoppeld) staat er een gemarkeerd voorbeeld met verzonnen klanten.

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, CircleDashed, HelpCircle, Loader2, RefreshCw, Search, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Uitleg } from "@/components/ui/uitleg";
import type { Matrix, MatrixCel, MatrixRij, KiesbaarAccount } from "@/lib/kanaal-koppelen/matrix";
import type { Platform } from "@/lib/kanaal-koppelen/matcher";

const PLATFORMEN: Platform[] = ["meta", "linkedin", "microsoft"];
const LABEL: Record<Platform, string> = { meta: "Meta", linkedin: "LinkedIn", microsoft: "Microsoft Advertising" };

interface Antwoord {
  beschikbaar: boolean;
  reden?: string;
  matrix?: Matrix;
  kanalen?: Platform[];
  catalogusStand?: Record<Platform, { aantal: number; opgehaaldAt: string | null }>;
  signalenAfgekapt?: boolean;
  /** KANAAL_AUTOMATISCH: koppelt een zoekronde zelf wat zeker is? Standaard nee. */
  automatischAan?: boolean;
  voorbeeld: Matrix | null;
  error?: string;
}

const procent = (k: number | null) => (k == null ? "" : `${Math.round(k * 100)}%`);

export function KoppelingenMatrix() {
  const [data, setData] = useState<Antwoord | null>(null);
  const [laden, setLaden] = useState(true);
  const [bezig, setBezig] = useState<string | null>(null);
  const [melding, setMelding] = useState<{ soort: "ok" | "fout"; tekst: string } | null>(null);
  // C34 (#86): zonder sessie stond er alleen een rode balk "Niet ingelogd" onder twee knoppen die
  // niets konden. Nu een lege toestand met de weg naar Inloggen, zonder actieknoppen.
  const [sessieVerlopen, setSessieVerlopen] = useState(false);

  const laad = useCallback(async () => {
    setLaden(true);
    try {
      const res = await fetch("/api/connections/kanalen");
      if (res.status === 401) { setSessieVerlopen(true); setData(null); return; }
      setSessieVerlopen(false);
      const body = (await res.json()) as Antwoord;
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setData(body);
    } catch (e) {
      setData(null);
      setMelding({ soort: "fout", tekst: e instanceof Error ? e.message : "Laden mislukt" });
    } finally {
      setLaden(false);
    }
  }, []);

  useEffect(() => { void laad(); }, [laad]);

  const doe = useCallback(async (sleutel: string, body: Record<string, unknown>, okTekst: string) => {
    setBezig(sleutel);
    setMelding(null);
    try {
      const res = await fetch("/api/connections/kanalen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const uit = (await res.json()) as { error?: string; uitkomst?: { ok?: boolean; reden?: string }; uitkomsten?: { ok: boolean }[] };
      if (!res.ok) throw new Error(uit.error ?? `HTTP ${res.status}`);
      if (uit.uitkomst && uit.uitkomst.ok === false) throw new Error(`Niet gelukt (${uit.uitkomst.reden ?? "onbekend"}).`);
      if (uit.uitkomsten) {
        const goed = uit.uitkomsten.filter((u) => u.ok).length;
        setMelding({ soort: goed === uit.uitkomsten.length ? "ok" : "fout", tekst: `${goed} van ${uit.uitkomsten.length} bevestigd.` });
      } else setMelding({ soort: "ok", tekst: okTekst });
      await laad();
    } catch (e) {
      setMelding({ soort: "fout", tekst: e instanceof Error ? e.message : "Mislukt" });
    } finally {
      setBezig(null);
    }
  }, [laad]);

  const echt = data?.beschikbaar && data.matrix && data.voorbeeld === null ? data.matrix : null;
  const getoond = echt ?? data?.voorbeeld ?? null;
  const isVoorbeeld = !echt && !!data?.voorbeeld;

  if (sessieVerlopen) {
    return (
      <div className="bg-card rounded-xl border border-border p-6 shadow-sm text-center" data-koppelingen-sessie-verlopen>
        <h2 className="font-semibold text-brand-blue-ink text-title">Je sessie is verlopen</h2>
        <p className="mt-1 text-sm text-muted-foreground">Log opnieuw in om de koppelingen per klant te zien.</p>
        <a href="/login?next=/settings/koppelingen" className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground sm:min-h-9">
          Inloggen
        </a>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="bg-card rounded-xl border border-border p-4 sm:p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-semibold text-brand-blue-ink text-title">
              Kanalen per klant
              <Uitleg label="Uitleg bij Kanalen per klant" className="ml-1.5 align-middle">
                Koppel Meta, LinkedIn en Microsoft Advertising één keer voor het hele bureau (Instellingen). Daarna zoekt
                Ctrl PPC per klant het bijpassende advertentieaccount: op het domein waar de advertenties naartoe gaan, de
                accountnaam, de merknaam, en valuta en tijdzone. Alleen als het domein gelijk is, een tweede signaal klopt
                en er geen andere kandidaat in de buurt zit, koppelt hij zelf. De rest is een voorstel dat je met één klik
                bevestigt, of je kiest het account zelf uit de lijst. Elke koppeling kun je met één klik ongedaan maken.
              </Uitleg>
            </h2>
            {echt && (
              <p className="text-xs text-muted-foreground mt-1">
                {echt.telling.gekoppeld} gekoppeld, {echt.telling.voorstel} voorstel{echt.telling.voorstel === 1 ? "" : "len"}, {echt.telling.open} open.
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={laden || !!bezig || !data?.beschikbaar}
              onClick={() => void doe("vernieuwen", { actie: "vernieuwen" }, "Accountlijst vernieuwd.")}>
              {bezig === "vernieuwen" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              Accounts opnieuw zoeken
            </Button>
            <Button size="sm" disabled={!echt || echt.telling.voorstel === 0 || !!bezig}
              onClick={() => void doe("alle", { actie: "bevestig_alle" }, "Voorstellen bevestigd.")}>
              {bezig === "alle" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
              Alle voorstellen bevestigen
            </Button>
          </div>
        </div>

        {melding && (
          <div className={`mt-3 px-3 py-2 rounded-lg border text-xs ${melding.soort === "ok" ? "border-green-200 bg-green-50 text-green-800" : "border-red-200 bg-red-50 text-red-700"}`}>
            {melding.tekst}
          </div>
        )}
        {laden && !data && <p className="text-sm text-muted-foreground mt-3">Laden...</p>}
        {data && !data.beschikbaar && (
          <p className="text-sm text-muted-foreground mt-3">{data.reden}</p>
        )}
        {data?.beschikbaar && (data.kanalen?.length ?? 0) === 0 && (
          <p className="text-sm text-muted-foreground mt-3">
            Het bureau heeft Meta, LinkedIn en Microsoft Advertising nog niet gekoppeld. Verbind ze bij Instellingen; daarna verschijnen hier de accounts.
          </p>
        )}
        {data?.signalenAfgekapt && (
          <p className="text-xs text-amber-700 mt-2">Niet alle advertenties van de klanten zijn meegenomen (te veel); de voorstellen kunnen onvolledig zijn.</p>
        )}
      </div>

      {getoond && (
        <div className="space-y-3">
          {isVoorbeeld && (
            <p className="text-xs font-semibold uppercase tracking-wide text-brand-gray">Voorbeeld met verzonnen klanten: zo ziet het eruit zodra er accounts zijn</p>
          )}
          {getoond.rijen.length === 0 && <p className="text-sm text-muted-foreground">Nog geen klanten.</p>}
          {getoond.rijen.map((rij) => (
            <KlantRij key={rij.clientId} rij={rij} vrij={getoond.vrij} voorbeeld={isVoorbeeld} bezig={bezig} doe={doe} automatischAan={data?.automatischAan === true} />
          ))}
        </div>
      )}
    </div>
  );
}

type Doe = (sleutel: string, body: Record<string, unknown>, okTekst: string) => Promise<void>;

function KlantRij({ rij, vrij, voorbeeld, bezig, doe, automatischAan }: { rij: MatrixRij; vrij: Record<Platform, KiesbaarAccount[]>; voorbeeld: boolean; bezig: string | null; doe: Doe; automatischAan: boolean }) {
  return (
    <div className={`bg-card rounded-xl border p-4 shadow-sm ${voorbeeld ? "border-dashed border-border" : "border-border"}`}>
      <h3 className="font-semibold text-brand-blue-ink text-sm mb-3 break-words">{rij.naam}</h3>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {PLATFORMEN.map((p) => (
          <Vakje key={p} clientId={rij.clientId} cel={rij.cellen[p]} vrij={vrij[p]} voorbeeld={voorbeeld} bezig={bezig} doe={doe} automatischAan={automatischAan} />
        ))}
      </div>
    </div>
  );
}

function Bewijslijst({ cel }: { cel: MatrixCel }) {
  if (cel.bewijs.length === 0 && cel.nietAutomatisch.length === 0) return null;
  return (
    <details className="mt-2 text-xs">
      <summary className="cursor-pointer text-muted-foreground">Bewijs</summary>
      <ul className="mt-1 space-y-0.5">
        {cel.bewijs.map((b, i) => (
          <li key={i} className={b.richting === "voor" ? "text-green-800" : "text-red-700"}>{b.richting === "voor" ? "+" : "-"} {b.tekst}</li>
        ))}
      </ul>
      {cel.toestand === "voorstel" && cel.nietAutomatisch.length > 0 && (
        <p className="mt-1 text-muted-foreground">Niet automatisch: {cel.nietAutomatisch.join(" ")}</p>
      )}
      {cel.controle?.afwijking && cel.controle.afwijking.length > 0 && (
        <p className="mt-1 text-red-700">Controle ({cel.controle.at?.slice(0, 10)}): {cel.controle.afwijking.join("; ")}</p>
      )}
    </details>
  );
}

function Vakje({ clientId, cel, vrij, voorbeeld, bezig, doe, automatischAan }: { clientId: string; cel: MatrixCel; vrij: KiesbaarAccount[]; voorbeeld: boolean; bezig: string | null; doe: Doe; automatischAan: boolean }) {
  const sleutel = `${clientId}|${cel.platform}`;
  const accountTekst = cel.accountNaam ? `${cel.accountNaam} (${cel.accountId})` : cel.accountId;
  return (
    <div className="rounded-lg border border-border p-3 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-brand-gray">{LABEL[cel.platform]}</span>
        {cel.toestand === "gekoppeld" && <span className="inline-flex items-center gap-1 text-xs text-green-700"><CheckCircle2 className="w-3.5 h-3.5" />{cel.bron === "automatisch" ? "Automatisch" : "Gekoppeld"}</span>}
        {cel.toestand === "voorstel" && <span className="inline-flex items-center gap-1 text-xs text-amber-700"><HelpCircle className="w-3.5 h-3.5" />Voorstel {procent(cel.kans)}</span>}
        {cel.toestand === "open" && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><CircleDashed className="w-3.5 h-3.5" />Open</span>}
      </div>
      {cel.accountId && <p className="text-xs mt-1 break-all">{accountTekst}</p>}
      {cel.toestand === "voorstel" && cel.zeker && <p className="text-xs text-muted-foreground mt-1">{automatischAan
        ? "Alle regels kloppen: wordt bij de volgende zoekronde automatisch gekoppeld."
        : "Alle regels kloppen. Automatisch koppelen staat nog uit: bevestig het voorstel zelf."}</p>}
      {cel.uitDePas && <p className="text-xs text-red-700 mt-1">{cel.uitDePas}</p>}
      {cel.bron === "buiten" && <p className="text-xs text-muted-foreground mt-1">Buiten dit scherm gekoppeld (per klant in Instellingen).</p>}
      <Bewijslijst cel={cel} />
      {!voorbeeld && (
        <div className="mt-2 flex flex-wrap gap-2">
          {cel.toestand === "voorstel" && cel.accountId && (
            <>
              <Button size="sm" disabled={!!bezig} onClick={() => void doe(sleutel, { actie: "bevestig", paren: [{ client_id: clientId, platform: cel.platform, account_id: cel.accountId }] }, "Gekoppeld.")}>
                {bezig === sleutel ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}Bevestigen
              </Button>
              <Button variant="outline" size="sm" disabled={!!bezig} onClick={() => void doe(`${sleutel}|af`, { actie: "afwijzen", client_id: clientId, platform: cel.platform, account_id: cel.accountId }, "Voorstel afgewezen.")}>
                <X className="w-3.5 h-3.5" />Afwijzen
              </Button>
            </>
          )}
          {cel.toestand === "gekoppeld" && cel.koppelingId && (
            <Button variant="outline" size="sm" disabled={!!bezig} onClick={() => void doe(`${sleutel}|terug`, { actie: "ongedaan", koppeling_id: cel.koppelingId }, "Ongedaan gemaakt.")}>
              <Undo2 className="w-3.5 h-3.5" />Ongedaan maken
            </Button>
          )}
        </div>
      )}
      {!voorbeeld && cel.afgewezen.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground break-words">
          Afgewezen:{" "}
          {cel.afgewezen.map((a, i) => (
            <span key={a.koppelingId}>
              {i > 0 ? ", " : ""}{a.accountNaam ?? a.accountId}{" "}
              <button type="button" disabled={!!bezig} className="underline" onClick={() => void doe(`${sleutel}|${a.koppelingId}`, { actie: "ongedaan", koppeling_id: a.koppelingId }, "Voorstel teruggezet.")}>terugzetten</button>
            </span>
          ))}
        </p>
      )}
      {!voorbeeld && cel.toestand !== "gekoppeld" && vrij.length > 0 && (
        <Kiezer clientId={clientId} platform={cel.platform} vrij={vrij} bezig={bezig} doe={doe} />
      )}
    </div>
  );
}

function Kiezer({ clientId, platform, vrij, bezig, doe }: { clientId: string; platform: Platform; vrij: KiesbaarAccount[]; bezig: string | null; doe: Doe }) {
  const [open, setOpen] = useState(false);
  const [zoek, setZoek] = useState("");
  const gevonden = useMemo(() => {
    const z = zoek.trim().toLowerCase();
    return (z ? vrij.filter((a) => `${a.naam ?? ""} ${a.accountId}`.toLowerCase().includes(z)) : vrij).slice(0, 30);
  }, [vrij, zoek]);
  if (!open) {
    return <button type="button" className="mt-2 text-xs text-brand-blue-ink underline" onClick={() => setOpen(true)}>Zelf kiezen</button>;
  }
  return (
    <div className="mt-2">
      <label className="flex items-center gap-1 rounded-md border border-border px-2 py-1">
        <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        <input className="w-full min-w-0 bg-transparent text-xs outline-none" placeholder="Zoek op naam of id" value={zoek} onChange={(e) => setZoek(e.target.value)} />
      </label>
      <ul className="mt-1 max-h-48 overflow-y-auto space-y-0.5">
        {gevonden.map((a) => (
          <li key={a.accountId}>
            <button type="button" disabled={!!bezig} className="w-full text-left text-xs px-2 py-1 rounded hover:bg-muted break-all"
              onClick={() => void doe(`${clientId}|${platform}|hand`, { actie: "handmatig", client_id: clientId, platform, account_id: a.accountId }, "Gekoppeld.")}>
              {a.naam ?? a.accountId} <span className="text-muted-foreground">({a.accountId}{a.valuta ? `, ${a.valuta}` : ""})</span>
            </button>
          </li>
        ))}
        {gevonden.length === 0 && <li className="text-xs text-muted-foreground px-2">Niets gevonden.</li>}
      </ul>
    </div>
  );
}
