"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { UserCircle2, Settings, LogOut, Check } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAccess, vergeetToegang } from "@/lib/auth/use-access";
import { vergeetKlanten } from "@/lib/clients";

// Fase 5, Task 2: het gebruikersmenu in de bovenbalk. Het e-mailadres komt uit useAccess, het
// ene gedeelde /api/me-antwoord van de zijbalk en het logo -- een eigen fetch hier was het derde
// identieke verzoek bij elke paginalaad. Zonder sessie/enforcement: gewoon geen e-mail, geen
// foutmelding.
//
// De bureauwissel (besluit eigenaar 10 december 2026: "Iemand kan lid zijn van meerdere bureaus en wisselt
// bovenin"): staat er alleen bij meer dan één bureau. Kiezen zet het actieve bureau (POST /api/bureau/actief, die
// toetst dat het een eigen bureau is) en laadt Vandaag opnieuw: rol, klantenlijst en elke bureau-lezing volgen dan
// dat bureau (lib/auth/scope.ts). Volledig herladen, omdat /api/me en de klantenlijst in het geheugen staan.

export function UserMenu() {
  const { email, bureaus, agencyId } = useAccess();
  const [wisselFout, setWisselFout] = useState<string | null>(null);
  const actief = bureaus.find((b) => b.id === agencyId) ?? null;

  async function wissel(id: string) {
    if (id === agencyId) return;
    setWisselFout(null);
    const res = await fetch("/api/bureau/actief", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ agencyId: id }),
    }).catch(() => null);
    if (!res?.ok) {
      setWisselFout("Wisselen lukte niet. Probeer het opnieuw.");
      return;
    }
    vergeetToegang();
    vergeetKlanten();
    window.location.assign("/vandaag");
  }
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  async function logout() {
    if (supabase) await supabase.auth.signOut();
    // Het bewaarde /api/me-antwoord hoort bij de sessie die zojuist eindigde.
    vergeetToegang();
    // De klantenlijst ook: anders ziet de volgende gebruiker in dit tabblad kort die van de vorige,
    // en een verzoek dat nog onderweg was, landt daarna nergens meer (lib/clients.ts).
    vergeetKlanten();
    setOpen(false);
    router.push("/login");
  }

  return (
    <div className="relative" ref={panelRef}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 rounded-lg p-2 text-muted-foreground transition-colors hover:bg-gray-100"
        title={email ?? "Account"}
      >
        <UserCircle2 className="h-5 w-5" />
        {bureaus.length > 1 && actief && (
          <span data-actief-bureau className="hidden max-w-[10rem] truncate text-meta font-medium text-brand-gray md:inline">{actief.naam}</span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-12 z-50 w-56 overflow-hidden rounded-xl border border-border bg-card shadow-lg supports-[backdrop-filter]:bg-[var(--zweef-vlak)] supports-[backdrop-filter]:backdrop-blur-md">
          <div className="border-b border-border px-4 py-3">
            <p className="truncate text-meta font-medium text-brand-gray">{email ?? "Niet ingelogd"}</p>
          </div>
          {bureaus.length > 1 && (
            <div data-bureauwissel className="border-b border-border py-1">
              <p className="px-4 pb-1 pt-2 text-micro font-medium uppercase tracking-wide text-muted-foreground">Bureau</p>
              {bureaus.map((b) => (
                <button
                  key={b.id}
                  onClick={() => wissel(b.id)}
                  className="flex w-full items-center gap-2 px-4 py-2 text-left text-body text-brand-gray hover:bg-gray-50"
                >
                  <Check className={`h-3.5 w-3.5 shrink-0 ${b.id === agencyId ? "text-brand-blue-ink" : "invisible"}`} />
                  <span className="truncate">{b.naam || "Bureau"}</span>
                </button>
              ))}
              {wisselFout && <p className="px-4 py-1 text-meta text-red-600">{wisselFout}</p>}
            </div>
          )}
          <a
            href="/settings"
            className="flex items-center gap-2 px-4 py-2.5 text-body text-brand-gray hover:bg-gray-50"
            onClick={() => setOpen(false)}
          >
            <Settings className="h-3.5 w-3.5 text-muted-foreground" />
            Instellingen
          </a>
          <button
            onClick={logout}
            className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-body text-red-600 hover:bg-red-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Uitloggen
          </button>
        </div>
      )}
    </div>
  );
}
