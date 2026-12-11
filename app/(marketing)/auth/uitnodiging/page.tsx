"use client";

// De landing van een uitnodiging (besluit eigenaar 10 december 2026, punt 1). Twee ingangen:
//   /auth/uitnodiging?t=<token>  de link uit Beheer of uit de uitnodigingsmail van Supabase;
//   /auth/uitnodiging            de open uitnodigingen van het ingelogde adres: na het inloggen voor wie nog GEEN
//                                bureau heeft. Wie al lid is, krijgt sinds 11 december 2026 (besluit eigenaar) in de
//                                app een popup (components/layout/uitnodiging-popup.tsx); deze pagina blijft werken.
// Accepteren gaat via POST /api/uitnodiging; de server eist dat het BEVESTIGDE adres van de sessie dat van de
// uitnodiging is, en dat hij open is (niet verlopen, ingetrokken of gebruikt). Een ander ingelogd adres krijgt
// "voor een ander e-mailadres", ook met het token.
//
// Zonder sessie zegt de pagina alleen dat er een uitnodiging is: geen bureau, geen adres (die staan achter de
// sessie). Voor een nieuw adres heeft de uitnodiging al een account gemaakt (inviteUserByEmail: uitgenodigd, nog
// zonder wachtwoord). "Account aanmaken" zou dan vastlopen (een signUp op een bestaand adres stuurt vaak geen mail,
// maar zegt wel dat er een mail is; review 10 december 2026). Dus: de link uit de uitnodigingsmail gebruiken, of
// inloggen, of "Wachtwoord vergeten" met het uitgenodigde adres. LIVE-ONGETEST: of de redirect /auth/uitnodiging?t=...
// door de allowlist van Supabase komt en of de browserclient de sessie uit de uitnodigingslink oppakt (zelfde
// onzekerheid als /auth/reset).
//
// Met sessie: de open uitnodigingen met bureau, rol en WIE uitnodigde (zijn adres), en een waarschuwing, elk met
// Accepteren (tweede controle 10 december 2026: een bureaunaam kiest iedereen zelf, ook "Ctrl PPC Ondersteuning").
// Bij de link ook die gegevens (de server zegt via metToken welke uitnodiging bij het token hoort; het token gaat
// in een kop mee, niet in een query). Een vers, zelf aangemaakt account (magEigenBureau) kan ook "Eigen bureau
// maken": de server neemt een open uitnodiging nooit stil aan. Na accepteren blijft het actieve bureau wat het was.
//
// Een account dat via de uitnodigingsmail van Supabase ontstond, heeft nog geen wachtwoord: dan staan de
// wachtwoordvelden erbij, en het wachtwoord wordt vóór het accepteren gezet.

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

type Open = { id: string; bureau: string; rol: string; uitgenodigdDoor: string | null; verlooptOp: string };
type Stand =
  | { soort: "bezig" }
  | { soort: "zonder_sessie" }
  | { soort: "met_sessie"; email: string; open: Open[]; metToken: string | null; nieuwAccount: boolean; magEigenBureau: boolean }
  | { soort: "klaar"; bureau: string; rol: string; andereBureaus: boolean };

const KNOP = "w-full rounded-[6px] px-3 py-2 text-sm font-medium text-midnight-slate disabled:opacity-60";
const INVOER = "w-full rounded-[6px] border border-off-white/15 bg-midnight-slate px-3 py-2 text-sm text-off-white focus:border-neon-indigo focus:outline-none";
const DATUM = new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "long" });

/** Wie uitnodigde, en een waarschuwing: accepteren geeft dat bureau zicht op wat je er koppelt. */
function Herkomst({ u }: { u: Open }) {
  return (
    <>
      <p className="mb-1 text-xs text-off-white/50">als {u.rol}, geldig tot {DATUM.format(new Date(u.verlooptOp))}</p>
      <p className="mb-1 text-xs text-off-white/70" data-uitnodiger>Uitgenodigd door {u.uitgenodigdDoor ?? "een onbekend adres"}</p>
      <p className="mb-2 text-xs text-amber-waste" data-uitnodiging-waarschuwing>
        Accepteer alleen als je dit bureau en deze persoon kent. Wat je in dit bureau koppelt (zoals Google Ads), zien de
        beheerders van dit bureau.
      </p>
    </>
  );
}

function tokenUitUrl(): string | null {
  if (typeof window === "undefined") return null;
  const t = new URLSearchParams(window.location.search).get("t");
  return t && /^[A-Za-z0-9_-]{43}$/.test(t) ? t : null;
}

export default function UitnodigingPage() {
  const [stand, setStand] = useState<Stand>({ soort: "bezig" });
  const [token] = useState(tokenUitUrl);
  const [password, setPassword] = useState("");
  const [melding, setMelding] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);

  useEffect(() => {
    let weg = false;
    (async () => {
      const sessie = supabase ? (await supabase.auth.getSession()).data.session : null;
      if (weg) return;
      if (!sessie) {
        setStand({ soort: "zonder_sessie" });
        return;
      }
      const res = await fetch("/api/uitnodiging", { cache: "no-store", headers: token ? { "x-uitnodiging-token": token } : {} }).catch(() => null);
      const b = (await res?.json().catch(() => null)) as { uitnodigingen?: Open[]; metToken?: string | null; magEigenBureau?: boolean } | null;
      if (weg) return;
      const meta = sessie.user.user_metadata ?? {};
      setStand({
        soort: "met_sessie",
        email: sessie.user.email ?? "",
        open: b?.uitnodigingen ?? [],
        metToken: typeof b?.metToken === "string" ? b.metToken : null,
        nieuwAccount: meta.uitgenodigd === true && meta.wachtwoord_gezet !== true,
        magEigenBureau: b?.magEigenBureau === true,
      });
    })();
    return () => { weg = true; };
  }, [token]);

  async function accepteer(sleutel: { token: string } | { id: string }, nieuwAccount: boolean) {
    setMelding(null);
    if (nieuwAccount && password.length < 8) {
      setMelding("Kies een wachtwoord van minimaal 8 tekens.");
      return;
    }
    setBezig(true);
    if (nieuwAccount && supabase) {
      const { error } = await supabase.auth.updateUser({ password, data: { wachtwoord_gezet: true } });
      if (error) {
        setBezig(false);
        setMelding("Je wachtwoord kon niet worden opgeslagen. Open de link uit de mail opnieuw.");
        return;
      }
    }
    const res = await fetch("/api/uitnodiging", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sleutel),
    }).catch(() => null);
    const b = (await res?.json().catch(() => null)) as { bureau?: string; rol?: string; andereBureaus?: boolean; error?: string } | null;
    setBezig(false);
    if (res?.ok) setStand({ soort: "klaar", bureau: b?.bureau ?? "", rol: b?.rol ?? "", andereBureaus: b?.andereBureaus === true });
    else setMelding(b?.error ?? "Accepteren lukte nu niet. Probeer het opnieuw.");
  }

  const vervolg = encodeURIComponent(token ? `/auth/uitnodiging?t=${token}` : "/auth/uitnodiging");

  return (
    <div className="flex min-h-[calc(100vh-73px)] items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-[6px] border border-off-white/10 bg-midnight-slate-raised p-6" data-uitnodiging={stand.soort}>
        {stand.soort === "bezig" && <p className="text-sm text-off-white/50">Een moment.</p>}

        {stand.soort === "zonder_sessie" && (
          <>
            <h1 className="mb-2 text-lg font-semibold text-off-white">Je bent uitgenodigd</h1>
            <p className="mb-3 text-sm text-off-white/60">
              Gebruik de link uit de uitnodigingsmail: daarmee kies je een wachtwoord en accepteer je meteen.
            </p>
            <p className="mb-5 text-sm text-off-white/60">
              Heb je al een account met het adres waarop je de uitnodiging kreeg, log dan in. Werkt de mail niet, kies
              dan bij inloggen &quot;Wachtwoord vergeten&quot; met dat adres.
            </p>
            <a href={`/login?next=${vervolg}`} className={`${KNOP} block text-center`} style={{ backgroundColor: "#818cf8" }}>Inloggen</a>
          </>
        )}

        {stand.soort === "met_sessie" && (() => {
          const s = stand;
          const passwordVeld = s.nieuwAccount && (
            <div className="mb-4">
              <label htmlFor="password" className="mb-1 block text-sm font-medium text-off-white/70">Kies een wachtwoord (minimaal 8 tekens)</label>
              <input id="password" type="password" autoComplete="new-password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} className={INVOER} />
            </div>
          );
          if (token) {
            const bij = s.open.find((u) => u.id === s.metToken) ?? null;
            return (
              <>
                <h1 className="mb-2 text-lg font-semibold text-off-white">Uitnodiging accepteren</h1>
                <p className="mb-3 text-sm text-off-white/60">Je bent ingelogd als {s.email}. De uitnodiging geldt alleen voor het adres waarop hij is verstuurd.</p>
                {bij && (
                  <div className="mb-4 rounded-[6px] border border-off-white/10 p-3">
                    <p className="text-sm font-medium text-off-white">{bij.bureau}</p>
                    <Herkomst u={bij} />
                  </div>
                )}
                {passwordVeld}
                <button type="button" disabled={bezig} onClick={() => accepteer({ token }, s.nieuwAccount)} className={KNOP} style={{ backgroundColor: "#818cf8" }}>
                  {bezig ? "Bezig..." : "Accepteren"}
                </button>
              </>
            );
          }
          if (s.open.length === 0) {
            return (
              <>
                <h1 className="mb-2 text-lg font-semibold text-off-white">Geen open uitnodigingen</h1>
                <p className="mb-4 text-sm text-off-white/60">Voor {s.email} staat er geen uitnodiging open.</p>
                <a href="/vandaag" className="text-sm font-medium text-off-white underline hover:text-off-white/80">Naar Vandaag</a>
              </>
            );
          }
          return (
            <>
              <h1 className="mb-4 text-lg font-semibold text-off-white">Je bent uitgenodigd</h1>
              {passwordVeld}
              <ul className="space-y-3">
                {s.open.map((u) => (
                  <li key={u.id} className="rounded-[6px] border border-off-white/10 p-3">
                    <p className="text-sm font-medium text-off-white">{u.bureau}</p>
                    <Herkomst u={u} />
                    <button type="button" disabled={bezig} onClick={() => accepteer({ id: u.id }, s.nieuwAccount)} className={KNOP} style={{ backgroundColor: "#818cf8" }}>
                      Accepteren
                    </button>
                  </li>
                ))}
              </ul>
              {s.magEigenBureau ? (
                <a href="/auth/welkom?nieuw=1" className="mt-4 block text-sm text-off-white/60 underline hover:text-off-white">
                  Ik ken dit bureau niet: eigen bureau maken
                </a>
              ) : (
                <a href="/vandaag" className="mt-4 block text-sm text-off-white/60 underline hover:text-off-white">Later</a>
              )}
            </>
          );
        })()}

        {stand.soort === "klaar" && (
          <>
            <h1 className="mb-2 text-lg font-semibold text-off-white">Welkom bij {stand.bureau}</h1>
            <p className="mb-4 text-sm text-off-white/60">
              Je bent lid als {stand.rol}.
              {stand.andereBureaus && ` Je werkt nog in je huidige bureau; wissel bovenin naar ${stand.bureau} om daar te werken.`}
            </p>
            <a href="/vandaag" className={`${KNOP} block text-center`} style={{ backgroundColor: "#818cf8" }}>Naar Vandaag</a>
          </>
        )}

        {melding && <p className="mt-3 text-sm text-amber-waste">{melding}</p>}
      </div>
    </div>
  );
}
