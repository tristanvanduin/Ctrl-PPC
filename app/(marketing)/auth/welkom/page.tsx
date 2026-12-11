"use client";

// Na het bevestigen van een zelf aangemaakt account, ALLEEN als er iets te vragen valt (besluit eigenaar 10 december
// 2026: "Alleen wanneer het logisch is om de vraag te stellen"). De server beslist (POST /api/aanmelden/bureau,
// lib/tenancy/aansluiten.ts); deze pagina stelt de vraag die hij teruggeeft:
//   keuze_domein     "Hoor je bij <bureau>? Vraag toegang aan" of "Nee, nieuw bureau". Nooit automatisch lid.
//   wacht_op_bureau  het verzoek wacht op de beheerder; intrekken kan (dan alsnog een eigen bureau).
//   naam_nodig       "Hoe heet je bureau?", voorgevuld uit het e-maildomein (leeg bij een gratis domein), één klik
//                    Verder; later aan te passen in Instellingen.
// Komt hij via een uitnodiging of staat er een open, dan stelt de server geen van deze vragen en gaat de browser
// door naar /auth/uitnodiging (accepteren met één klik). Kiest hij daar "eigen bureau maken", dan komt hij hier
// terug met ?nieuw=1. Publiek pad (/auth/); zonder sessie: naar inloggen.

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { BUREAUNAAM_MAX, BUREAUNAAM_MIN, valideerBureaunaam } from "@/lib/tenancy/aanmelden";
import { bestemmingVoor, vraagAanmelding, type AanmeldAntwoord } from "@/lib/tenancy/aanmelden-browser";

type Stand =
  | { soort: "bezig" }
  | { soort: "inloggen" }
  | { soort: "domein"; bureau: string }
  | { soort: "wacht"; bureau: string }
  | { soort: "naam"; voorstel: string }
  | { soort: "fout"; melding: string };

const KNOP = "w-full rounded-[6px] px-3 py-2 text-sm font-medium text-midnight-slate disabled:opacity-60";
const KNOP_RAND = "w-full rounded-[6px] border border-off-white/20 px-3 py-2 text-sm font-medium text-off-white hover:border-off-white/40 disabled:opacity-60";

function standUit(body: AanmeldAntwoord | null): Stand | null {
  switch (body?.uitkomst) {
    case "keuze_domein": return { soort: "domein", bureau: body.bureau ?? "" };
    case "wacht_op_bureau": return { soort: "wacht", bureau: body.bureau ?? "" };
    case "naam_nodig": return { soort: "naam", voorstel: body.voorstel ?? "" };
    default: return null;
  }
}

export default function WelkomPage() {
  const [stand, setStand] = useState<Stand>({ soort: "bezig" });
  const [naam, setNaam] = useState("");
  const [bezig, setBezig] = useState(false);
  const [melding, setMelding] = useState<string | null>(null);

  async function volg(body: { bureaunaam?: string; nieuwBureau?: boolean } = {}) {
    const { ok, body: antwoord } = await vraagAanmelding(body);
    if (!ok) {
      setStand({ soort: "fout", melding: antwoord?.error ?? "Dat lukte nu niet. Probeer het over een paar minuten opnieuw." });
      return;
    }
    const volgende = standUit(antwoord);
    if (volgende) {
      if (volgende.soort === "naam") setNaam(volgende.voorstel);
      setStand(volgende);
      return;
    }
    window.location.href = bestemmingVoor(antwoord, "/vandaag");
  }

  useEffect(() => {
    let weg = false;
    (async () => {
      const sessie = supabase ? (await supabase.auth.getSession()).data.session : null;
      if (weg) return;
      if (!sessie) {
        setStand({ soort: "inloggen" });
        return;
      }
      // ?nieuw=1: van /auth/uitnodiging, "eigen bureau maken" in plaats van de uitnodiging.
      const nieuw = new URLSearchParams(window.location.search).get("nieuw") === "1";
      await volg(nieuw ? { nieuwBureau: true } : {});
    })();
    return () => { weg = true; };
  }, []);

  async function vraagToegang() {
    setBezig(true);
    setMelding(null);
    const res = await fetch("/api/aanmelden/aansluiten", { method: "POST" }).catch(() => null);
    const b = (await res?.json().catch(() => null)) as { bureau?: string; error?: string } | null;
    setBezig(false);
    if (res?.ok) setStand({ soort: "wacht", bureau: b?.bureau ?? "" });
    else setMelding(b?.error ?? "Je verzoek kon nu niet worden verstuurd.");
  }

  async function trekIn() {
    setBezig(true);
    await fetch("/api/aanmelden/aansluiten", { method: "DELETE" }).catch(() => null);
    await volg({ nieuwBureau: true });
    setBezig(false);
  }

  async function nieuwBureau() {
    setBezig(true);
    await volg({ nieuwBureau: true });
    setBezig(false);
  }

  async function verder(e: React.FormEvent) {
    e.preventDefault();
    if (!valideerBureaunaam(naam)) {
      setMelding(`Geef je bureau een naam van ${BUREAUNAAM_MIN} tot ${BUREAUNAAM_MAX} tekens.`);
      return;
    }
    setBezig(true);
    setMelding(null);
    await volg({ bureaunaam: naam, nieuwBureau: true });
    setBezig(false);
  }

  return (
    <div className="flex min-h-[calc(100vh-73px)] items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-[6px] border border-off-white/10 bg-midnight-slate-raised p-6" data-welkom={stand.soort}>
        {stand.soort === "bezig" && (
          <>
            <h1 className="mb-2 text-lg font-semibold text-off-white">Een moment</h1>
            <p className="text-sm text-off-white/50">We zetten je account klaar.</p>
          </>
        )}
        {stand.soort === "inloggen" && (
          <>
            <h1 className="mb-2 text-lg font-semibold text-off-white">Log eerst in</h1>
            {/* #91: een volle knop, zoals op de uitnodigingspagina; hier stond een kleine tekstlink. */}
            <a href="/login?next=/auth/welkom" className={`${KNOP} block text-center`} style={{ backgroundColor: "#818cf8" }}>Inloggen</a>
          </>
        )}
        {stand.soort === "domein" && (
          <>
            <h1 className="mb-2 text-lg font-semibold text-off-white">Hoor je bij {stand.bureau}?</h1>
            <p className="mb-5 text-sm text-off-white/60">
              {stand.bureau} gebruikt Ctrl PPC al. Vraag toegang aan; een beheerder van {stand.bureau} keurt het goed. Tot
              dan zie je niets van dat bureau.
            </p>
            <div className="space-y-2">
              <button type="button" onClick={vraagToegang} disabled={bezig} className={KNOP} style={{ backgroundColor: "#818cf8" }}>
                Vraag toegang aan
              </button>
              <button type="button" onClick={nieuwBureau} disabled={bezig} className={KNOP_RAND}>Nee, nieuw bureau</button>
            </div>
            {melding && <p className="mt-3 text-sm text-amber-waste">{melding}</p>}
          </>
        )}
        {stand.soort === "wacht" && (
          <>
            <h1 className="mb-2 text-lg font-semibold text-off-white">Je verzoek is verstuurd</h1>
            <p className="mb-5 text-sm text-off-white/60">
              Een beheerder van {stand.bureau || "het bureau"} beslist erover. Zodra je bent toegelaten, log je in en zie je
              het bureau.
            </p>
            <button type="button" onClick={trekIn} disabled={bezig} className={KNOP_RAND}>Verzoek intrekken, eigen bureau maken</button>
          </>
        )}
        {stand.soort === "naam" && (
          <>
            <h1 className="mb-1 text-lg font-semibold text-off-white">Hoe heet je bureau?</h1>
            <p className="mb-5 text-sm text-off-white/50">Later aan te passen in Instellingen.</p>
            <form onSubmit={verder} className="space-y-4">
              <input
                id="bureaunaam" aria-label="Naam van je bureau" type="text" autoComplete="organization" required
                maxLength={BUREAUNAAM_MAX} value={naam} onChange={(e) => setNaam(e.target.value)}
                className="w-full rounded-[6px] border border-off-white/15 bg-midnight-slate px-3 py-2 text-sm text-off-white focus:border-neon-indigo focus:outline-none"
              />
              {melding && <p className="text-sm text-amber-waste">{melding}</p>}
              <button type="submit" disabled={bezig} className={KNOP} style={{ backgroundColor: "#818cf8" }}>
                {bezig ? "Bezig..." : "Verder"}
              </button>
            </form>
          </>
        )}
        {stand.soort === "fout" && (
          <>
            <h1 className="mb-2 text-lg font-semibold text-off-white">Nog niet klaar</h1>
            <p className="mb-4 text-sm text-amber-waste">{stand.melding}</p>
            <a href="/vandaag" className="text-sm font-medium text-off-white underline hover:text-off-white/80">Toch doorgaan</a>
          </>
        )}
      </div>
    </div>
  );
}
