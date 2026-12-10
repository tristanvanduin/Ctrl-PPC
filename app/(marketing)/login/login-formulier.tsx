"use client";

// Inloggen met e-mail en wachtwoord, en sinds 10 december 2026 ook zelf een account aanmaken (besluit
// eigenaar: "Zorg dat je op de marketing pagina bij inlog ook een account kan aanmaken als je die nog niet
// hebt (en meteen alleen op uitnodiging weg)").
//
// Account aanmaken: supabase.auth.signUp met e-mail, wachtwoord en in user_metadata de naam van het
// bureau, zelf_aangemeld en de aanvaarde versie van de voorwaarden. Supabase stuurt een bevestigingsmail
// met een link naar /auth/bevestigd. Na de bevestiging, of bij de eerste login, richt
// POST /api/aanmelden/bureau een EIGEN bureau in met de gebruiker als admin (lib/tenancy/aanmelden.ts), en
// landt hij op Instellingen bij Google Ads. Uitgenodigde gebruikers merken daar niets van: wie al een rol
// heeft, krijgt geen bureau bij.
//
// "Account aanmaken" staat er alleen als de voorwaarden live staan (aanmeldenOpen, van page.tsx): zonder
// gepubliceerde voorwaarden is er niets te aanvaarden, en de server weigert het bureau dan ook
// (richtBureauIn). Na het inloggen vraagt de pagina alleen voor een zelf aangemeld account om het bureau
// in te richten; een uitgenodigde gebruiker gaat meteen door.
//
// Wachtwoord-vergeten stuurt de standaard Supabase-resetmail.

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { BUREAUNAAM_MAX, BUREAUNAAM_MIN, valideerBureaunaam } from "@/lib/tenancy/aanmelden";
import { naSessie, veiligVervolg } from "@/lib/tenancy/aanmelden-browser";
import { BEDRIJF, VOORWAARDEN } from "@/lib/juridisch/bedrijfsgegevens";

type Modus = "inloggen" | "aanmelden";

const INVOER =
  "w-full rounded-[6px] border border-off-white/15 bg-midnight-slate px-3 py-2 text-sm text-off-white focus:border-neon-indigo focus:outline-none";
const LABEL = "mb-1 block text-sm font-medium text-off-white/70";
const KNOP = "w-full rounded-[6px] px-3 py-2 text-sm font-medium text-midnight-slate disabled:opacity-60";

export function LoginFormulier({ aanmeldenOpen }: { aanmeldenOpen: boolean }) {
  const [modus, setModus] = useState<Modus>("inloggen");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [bureau, setBureau] = useState("");
  const [akkoord, setAkkoord] = useState(false);
  const [melding, setMelding] = useState<string | null>(null);
  const [verstuurd, setVerstuurd] = useState(false);
  const [doorgaan, setDoorgaan] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);

  function wissel(m: Modus) {
    setModus(m);
    setMelding(null);
    setVerstuurd(false);
    setDoorgaan(null);
  }

  async function login(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) {
      setMelding("Supabase is niet geconfigureerd.");
      return;
    }
    setBezig(true);
    setMelding(null);
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setBezig(false);
      setMelding(/confirm/i.test(error.message)
        ? "Bevestig eerst je e-mailadres met de link uit de mail."
        : "Inloggen mislukt: controleer e-mail en wachtwoord.");
      return;
    }
    const vervolg = veiligVervolg(new URLSearchParams(window.location.search).get("next"));
    const { naar, melding: m } = await naSessie(vervolg, data.user?.user_metadata?.zelf_aangemeld === true);
    setBezig(false);
    if (m) {
      setMelding(m);
      setDoorgaan(naar);
      return;
    }
    window.location.href = naar;
  }

  async function aanmelden(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase) {
      setMelding("Supabase is niet geconfigureerd.");
      return;
    }
    const naam = valideerBureaunaam(bureau);
    if (!naam) {
      setMelding(`Geef je bureau een naam van ${BUREAUNAAM_MIN} tot ${BUREAUNAAM_MAX} tekens.`);
      return;
    }
    if (password.length < 8) {
      setMelding("Kies een wachtwoord van minimaal 8 tekens.");
      return;
    }
    if (!akkoord) {
      setMelding("Ga akkoord met de voorwaarden en het privacybeleid om een account aan te maken.");
      return;
    }
    setBezig(true);
    setMelding(null);
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/bevestigd`,
        data: {
          bureau_naam: naam,
          zelf_aangemeld: true,
          voorwaarden_versie: VOORWAARDEN.versie,
          voorwaarden_aanvaard_op: new Date().toISOString(),
        },
      },
    });
    setBezig(false);
    if (error) {
      setMelding(/rate|too many/i.test(error.message)
        ? "Er zijn net te veel aanmeldingen verstuurd. Probeer het over een uur opnieuw."
        : /signup.*disabled|not allowed/i.test(error.message)
          ? "Account aanmaken staat op dit moment uit. Mail ons voor toegang."
          : "Account aanmaken lukte niet. Controleer je e-mailadres en probeer het opnieuw.");
      return;
    }
    // Ook bij een adres dat al een account heeft geeft Supabase geen fout (zo is niet te raden welke
    // adressen bestaan); de tekst zegt daarom niet als zekerheid dat er een mail is verstuurd.
    setVerstuurd(true);
  }

  async function wachtwoordVergeten() {
    if (!supabase) {
      setMelding("Supabase is niet geconfigureerd.");
      return;
    }
    if (!email) {
      setMelding("Vul eerst je e-mailadres in.");
      return;
    }
    await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/reset`,
    });
    setMelding("Als het adres bekend is, is er een resetmail verstuurd.");
  }

  return (
    <div className="flex min-h-[calc(100vh-73px)] items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm rounded-[6px] border border-off-white/10 bg-midnight-slate-raised p-6" data-loginmodus={modus}>
        {modus === "inloggen" || !aanmeldenOpen ? (
          <>
            <h1 className="mb-5 text-lg font-semibold text-off-white">Inloggen</h1>
            <form onSubmit={login} className="space-y-4">
              <div>
                <label htmlFor="email" className={LABEL}>E-mail</label>
                <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={INVOER} />
              </div>
              <div>
                <label htmlFor="password" className={LABEL}>Wachtwoord</label>
                <input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className={INVOER} />
              </div>
              {melding && <p className="text-sm text-amber-waste">{melding}</p>}
              {doorgaan && (
                <a href={doorgaan} className="block text-sm text-off-white/70 underline hover:text-off-white">Toch doorgaan</a>
              )}
              <button type="submit" disabled={bezig} className={KNOP} style={{ backgroundColor: "#818cf8" }}>
                {bezig ? "Bezig..." : "Inloggen"}
              </button>
            </form>
            <button type="button" onClick={wachtwoordVergeten} className="mt-4 text-sm text-off-white/50 underline hover:text-off-white">
              Wachtwoord vergeten
            </button>
            <div className="mt-6 border-t border-off-white/10 pt-5">
              <p className="text-sm text-off-white/60">Nog geen account?</p>
              {aanmeldenOpen && (
                <button type="button" onClick={() => wissel("aanmelden")} className="mt-2 w-full rounded-[6px] border border-off-white/20 px-3 py-2 text-sm font-medium text-off-white hover:border-off-white/40">
                  Account aanmaken
                </button>
              )}
              {!aanmeldenOpen && (
                <p className="mt-1 text-sm text-off-white/60">
                  Mail ons op <a href={`mailto:${BEDRIJF.contactEmail}`} className="underline hover:text-off-white">{BEDRIJF.contactEmail}</a>.
                </p>
              )}
            </div>
          </>
        ) : verstuurd ? (
          <>
            <h1 className="mb-2 text-lg font-semibold text-off-white">Bevestig je e-mailadres</h1>
            <p className="text-sm text-off-white/60">
              Als {email} nog geen account heeft, staat er nu een mail met een bevestigingslink in je inbox. Open die
              link in deze browser; daarna richten we je bureau in en kun je Google Ads koppelen.
            </p>
            <button type="button" onClick={() => wissel("inloggen")} className="mt-5 text-sm text-off-white/70 underline hover:text-off-white">
              Naar inloggen
            </button>
          </>
        ) : (
          <>
            <h1 className="mb-1 text-lg font-semibold text-off-white">Account aanmaken</h1>
            <p className="mb-5 text-sm text-off-white/50">Een eigen omgeving voor je bureau. Daarna koppel je Google Ads.</p>
            <form onSubmit={aanmelden} className="space-y-4">
              <div>
                <label htmlFor="bureau" className={LABEL}>Naam van je bureau</label>
                <input id="bureau" type="text" autoComplete="organization" required maxLength={BUREAUNAAM_MAX} value={bureau} onChange={(e) => setBureau(e.target.value)} className={INVOER} />
              </div>
              <div>
                <label htmlFor="email" className={LABEL}>Zakelijk e-mailadres</label>
                <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={INVOER} />
              </div>
              <div>
                <label htmlFor="password" className={LABEL}>Wachtwoord (minimaal 8 tekens)</label>
                <input id="password" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} className={INVOER} />
              </div>
              <label className="flex items-start gap-2 text-sm text-off-white/70">
                <input type="checkbox" checked={akkoord} onChange={(e) => setAkkoord(e.target.checked)} className="mt-1" data-akkoord-voorwaarden />
                <span>
                  Ik maak dit account aan voor mijn bedrijf en ga akkoord met de{" "}
                  <a href="/voorwaarden" target="_blank" rel="noopener" className="underline hover:text-off-white">voorwaarden</a>, met de
                  verwerkersvoorwaarden in bijlage 1, en het{" "}
                  <a href="/privacy" target="_blank" rel="noopener" className="underline hover:text-off-white">privacybeleid</a>.
                </span>
              </label>
              {melding && <p className="text-sm text-amber-waste">{melding}</p>}
              <button type="submit" disabled={bezig} className={KNOP} style={{ backgroundColor: "#818cf8" }}>
                {bezig ? "Bezig..." : "Account aanmaken"}
              </button>
            </form>
            <button type="button" onClick={() => wissel("inloggen")} className="mt-4 text-sm text-off-white/50 underline hover:text-off-white">
              Ik heb al een account
            </button>
          </>
        )}
      </div>
    </div>
  );
}
