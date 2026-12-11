"use client";

// De popup met open uitnodigingen na het inloggen (besluit eigenaar 11 december 2026: "Als je inlogt een popup met
// de uitnodiging om te accepteren"). Voor wie al lid is van een bureau: die landt gewoon in de app in plaats van op
// /auth/uitnodiging. Wie nog geen bureau heeft, gaat daar nog wel heen (lib/tenancy/aanmelden-browser.ts).
//
// Wanneer: alleen als het adres het merkteken ?uitnodigingen=1 draagt, dat naSessie na het inloggen of bevestigen
// zet als de route open uitnodigingen telde. Dus niet per pagina (geen extra lezing bij elke paginaweergave). Het
// merkteken gaat meteen uit het adres (history.replaceState), zodat verversen of een gedeelde link de popup niet
// opnieuw opent.
//
// "Later" (of Escape, of buiten de popup klikken) sluit hem voor deze sessie: bij de volgende login komt hij terug
// zolang de uitnodiging open is. Er wordt NIETS bewaard, ook niet in sessionStorage (privacy 10, browseropslag;
// lib/juridisch/__juridisch_test.ts G1d): het merkteken is weg, dus er is niets om te onthouden. De uitnodigingen
// blijven ook bereikbaar op /auth/uitnodiging.
//
// Per uitnodiging: bureau, rol, geldig tot, wie uitnodigde (adres) en dezelfde waarschuwing als op /auth/uitnodiging.
// Accepteren via POST /api/uitnodiging { id }. Het actieve bureau verandert NIET (zoals op de pagina): de melding
// zegt dat hij nu lid is en bovenin kan wisselen. Sluiten na een acceptatie laadt de pagina opnieuw, zodat de
// bureauwissel in het gebruikersmenu het nieuwe bureau kent (/api/me). Een weigering (403 bureau niet vrijgegeven,
// 409, verlopen) staat rustig onder die uitnodiging, met de tekst van de server.
//
// Toegankelijk: de Dialog van Base UI (focus in de popup en terug, Escape, titel en beschrijving gekoppeld).
// Mobiel: volle breedte min 16 px marge en scrollt binnen het scherm; op een laptop compact (max 28rem).

import { useEffect, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Button } from "@/components/ui/button";
import { vergeetToegang } from "@/lib/auth/use-access";
import { POPUP_MERKTEKEN } from "@/lib/tenancy/aanmelden-browser";

type Open = { id: string; bureau: string; rol: string; uitgenodigdDoor: string | null; verlooptOp: string };
type Uitkomst = { soort: "lid"; tekst: string } | { soort: "geweigerd"; tekst: string };

const DATUM = new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "long" });

/** Haalt het merkteken uit het adres; true als het er stond. */
function neemMerkteken(): boolean {
  if (typeof window === "undefined") return false;
  const url = new URL(window.location.href);
  if (url.searchParams.get(POPUP_MERKTEKEN) !== "1") return false;
  url.searchParams.delete(POPUP_MERKTEKEN);
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  return true;
}

export function UitnodigingPopup() {
  const [open, setOpen] = useState(false);
  const [lijst, setLijst] = useState<Open[]>([]);
  const [uitkomst, setUitkomst] = useState<Record<string, Uitkomst>>({});
  const [bezig, setBezig] = useState<string | null>(null);

  useEffect(() => {
    if (!neemMerkteken()) return;
    let weg = false;
    (async () => {
      const res = await fetch("/api/uitnodiging", { cache: "no-store" }).catch(() => null);
      const b = (await res?.json().catch(() => null)) as { uitnodigingen?: Open[] } | null;
      if (weg || !res?.ok || !b?.uitnodigingen?.length) return;
      setLijst(b.uitnodigingen);
      setOpen(true);
    })();
    return () => { weg = true; };
  }, []);

  const iemandAangenomen = Object.values(uitkomst).some((u) => u.soort === "lid");

  function sluit() {
    setOpen(false);
    if (iemandAangenomen) {
      vergeetToegang();
      window.location.reload();
    }
  }

  async function accepteer(u: Open) {
    setBezig(u.id);
    const res = await fetch("/api/uitnodiging", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: u.id }),
    }).catch(() => null);
    const b = (await res?.json().catch(() => null)) as { bureau?: string; rol?: string; andereBureaus?: boolean; error?: string } | null;
    setBezig(null);
    const bureau = b?.bureau || u.bureau;
    const tekst = res?.ok
      ? `Je bent nu lid van ${bureau} als ${b?.rol || u.rol}.${b?.andereBureaus !== false ? ` Je werkt nog in je huidige bureau; wissel bovenin naar ${bureau} om daar te werken.` : ""}`
      : (typeof b?.error === "string" && b.error) || "Accepteren lukte nu niet. Probeer het later opnieuw.";
    setUitkomst((oud) => ({ ...oud, [u.id]: { soort: res?.ok ? "lid" : "geweigerd", tekst } }));
  }

  if (lijst.length === 0) return null;
  const alles = lijst.every((u) => uitkomst[u.id]?.soort === "lid");

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) sluit(); }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[100] bg-black/40" />
        <Dialog.Popup
          data-uitnodiging-popup
          className="fixed left-1/2 top-1/2 z-[101] flex max-h-[calc(100dvh-32px)] w-[calc(100vw-32px)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border border-border bg-card shadow-2xl outline-none"
        >
          <div className="border-b border-border px-4 py-3">
            <Dialog.Title className="text-title font-semibold text-brand-gray">
              {lijst.length === 1 ? "Je bent uitgenodigd" : `Je bent uitgenodigd door ${lijst.length} bureaus`}
            </Dialog.Title>
            <Dialog.Description className="mt-0.5 text-meta text-muted-foreground">
              Accepteren maakt je lid; je blijft werken in het bureau waar je nu bent.
            </Dialog.Description>
          </div>
          <ul className="space-y-3 overflow-y-auto px-4 py-3">
            {lijst.map((u) => {
              const uit = uitkomst[u.id];
              return (
                <li key={u.id} className="rounded-lg border border-border p-3" data-uitnodiging-item={u.id}>
                  <p className="text-sm font-medium text-brand-gray">{u.bureau || "Een bureau"}</p>
                  <p className="text-xs text-muted-foreground">als {u.rol}, geldig tot {DATUM.format(new Date(u.verlooptOp))}</p>
                  <p className="mt-1 text-xs text-muted-foreground" data-uitnodiger>Uitgenodigd door {u.uitgenodigdDoor ?? "een onbekend adres"}</p>
                  <p className="mt-1 text-xs text-amber-700 dark:text-amber-200" data-uitnodiging-waarschuwing>
                    Accepteer alleen als je dit bureau en deze persoon kent. Wat je in dit bureau koppelt (zoals Google Ads), zien de
                    beheerders van dit bureau.
                  </p>
                  {uit ? (
                    <p role="status" className={`mt-2 text-sm ${uit.soort === "lid" ? "text-brand-gray" : "text-muted-foreground"}`} data-uitnodiging-uitkomst={uit.soort}>
                      {uit.tekst}
                    </p>
                  ) : (
                    <Button className="mt-2 w-full sm:w-auto" disabled={bezig !== null} onClick={() => accepteer(u)}>
                      {bezig === u.id ? "Bezig..." : "Accepteren"}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="flex justify-end border-t border-border px-4 py-3">
            <Dialog.Close render={<Button variant="outline" />}>{alles ? "Sluiten" : "Later"}</Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
