"use client";

// De landing van de bevestigingsmail na "Account aanmaken" (emailRedirectTo in app/(marketing)/login/login-formulier.tsx).
// Publiek pad (isPublicPath dekt /auth/). De browserclient wisselt de code uit de link zelf om voor een sessie
// (PKCE, detectSessionInUrl van @supabase/ssr); getSession wacht daarop. Dat lukt alleen in de browser waarin
// het account is aangemaakt. Met sessie: de route laten beslissen (naSessie: een open uitnodiging aannemen, de
// vragen op /auth/welkom, of het eigen bureau inrichten en door naar Instellingen bij Google Ads). Zonder sessie (andere browser, verlopen link): het adres kan wel bevestigd zijn; inloggen doet
// dan hetzelfde.

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { naSessie } from "@/lib/tenancy/aanmelden-browser";

type Stand = { soort: "bezig" } | { soort: "inloggen" } | { soort: "fout"; melding: string; naar: string };

export default function BevestigdPage() {
  const [stand, setStand] = useState<Stand>({ soort: "bezig" });

  useEffect(() => {
    let weg = false;
    (async () => {
      const sessie = supabase ? (await supabase.auth.getSession()).data.session : null;
      if (weg) return;
      if (!sessie) {
        setStand({ soort: "inloggen" });
        return;
      }
      const { naar, melding } = await naSessie("/vandaag");
      if (weg) return;
      if (melding) setStand({ soort: "fout", melding, naar });
      else window.location.href = naar;
    })();
    return () => { weg = true; };
  }, []);

  return (
    <div className="flex min-h-[calc(100vh-73px)] items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-[6px] border border-off-white/10 bg-midnight-slate-raised p-6">
        {stand.soort === "bezig" && (
          <>
            <h1 className="mb-2 text-lg font-semibold text-off-white">Je account wordt ingericht</h1>
            <p className="text-sm text-off-white/50">Een moment.</p>
          </>
        )}
        {stand.soort === "inloggen" && (
          <>
            <h1 className="mb-2 text-lg font-semibold text-off-white">Bijna klaar</h1>
            <p className="mb-4 text-sm text-off-white/60">
              Is je e-mailadres bevestigd, log dan in met je e-mailadres en wachtwoord. We zetten je account daarna klaar.
            </p>
            <a href="/login" className="text-sm font-medium text-off-white underline hover:text-off-white/80">Naar inloggen</a>
          </>
        )}
        {stand.soort === "fout" && (
          <>
            <h1 className="mb-2 text-lg font-semibold text-off-white">Nog niet ingericht</h1>
            <p className="mb-4 text-sm text-amber-waste">{stand.melding}</p>
            <a href={stand.naar} className="text-sm font-medium text-off-white underline hover:text-off-white/80">Toch doorgaan</a>
          </>
        )}
      </div>
    </div>
  );
}
