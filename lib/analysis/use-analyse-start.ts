"use client";

// Mag een klik hier een analyse met een modelaanroep starten? Dezelfde regel als de SOP-knoppen
// (sopStartBeleid in lib/sop-start.ts): op een demo-klant alleen met een ingelogde sessie, en
// NEXT_PUBLIC_SOP_DEMO_BLOKKADE=1 sluit de demo helemaal. De losse analyses en de AI-
// zoektermanalyse startten op de demo zonder sessie met één klik een betaalde aanroep (bevinding
// 11 december 2026). De server weigert hetzelfde (weigerDemoAnalyseZonderSessie).

import { useEffect, useState } from "react";
import { useAccess } from "@/lib/auth/use-access";
import { isDemoClient } from "@/lib/demo/demo-mode";
import { sopStartBeleid, type SopStartBeleid } from "@/lib/sop-start";

export function useAnalyseStartBeleid(clientId: string): SopStartBeleid {
  const toegang = useAccess();
  // isDemoClient leest window.location: in een effect, niet in de eerste render (hydratie).
  const [demoKlant, setDemoKlant] = useState(false);
  useEffect(() => { setDemoKlant(isDemoClient(clientId)); }, [clientId]);
  return sopStartBeleid({
    demoKlant,
    ingelogd: toegang.ingelogd,
    laden: toegang.loading,
    blokkadeVlag: process.env.NEXT_PUBLIC_SOP_DEMO_BLOKKADE === "1",
  });
}
