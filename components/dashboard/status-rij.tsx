"use client";

// De statusrij boven (vertrouwde weergave) of onder (nieuwe weergave) de tabbladen van een klant: bron
// (live of demo), conversielag, de datastand en de syncbadge met de knop.
//
// ALLEEN VOOR EEN PLATFORMBEHEERDER (besluit eigenaar 10 december 2026). "Live data uit Google Ads",
// "Conversielag: 3 dagen" en "Cijfers actueel, laatste sync onvolledig ... Sync" voelden voor gebruikers
// overbodig en gaven onrust ("als je ziet staan al 2 dagen niet gesynced gaan ze bellen"), en gebruikers
// syncen niet zelf (POST /api/sync weigert hen, lib/sync/sync-recht.ts). Een gebruiker ziet dus GEEN rij,
// ook niet bij een mislukte sync; de conversielag staat voor wie klikt in de uitleg bij de kerncijfers
// (ConversielagUitleg). De platformbeheerder ziet de rij compact, en daarnaast de melding in de bel en het
// blok "Datastand per klant" in Beheer.
//
// Zolang /api/me nog niet geantwoord heeft (toegang laadt) staat er niets: een gebruiker mag de rij niet
// even zien verschijnen. Voor de platformbeheerder komt hij dan een tel later; dat verspringen kost alleen
// hem iets. Zonder sessie (lokaal, O1_AUTH_ENFORCED=false) is isPlatform false: dan ook niets, zodat de
// rookproef de gebruikersweergave toetst.

import { AlertTriangle, Clock, Database, FlaskConical, Wifi } from "lucide-react";
import { SyncStatusBadge } from "./sync-status-badge";
import { STAND_VAN_NU } from "@/components/ui/vensterlabel";

/** Ziet deze lezer de statusrij? Alleen een bevestigde platformbeheerder. */
export function statusrijZichtbaar(toegang: { isPlatform: boolean; loading: boolean }): boolean {
  return !toegang.loading && toegang.isPlatform;
}

const CHIP = "flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-micro";

export function StatusRij({ zichtbaar, laden, fout, demo, kanalenTekst, lagDays, stand, kanaalLabel, clientId, kanalen, onSyncComplete, eerlijkeTijd }: {
  /** statusrijZichtbaar(useAccess()). */
  zichtbaar: boolean;
  /** De Google-route laadt nog (de rij reserveert dan zijn plaats). */
  laden: boolean;
  /** De Google-route gaf een fout: dan staat de foutmelding er al, en geen rij. */
  fout: boolean;
  demo: boolean;
  /** kanalenOpsomming(kanalen): null zolang de kanalen onbekend zijn of er geen zijn. */
  kanalenTekst: string | null;
  lagDays: number;
  /** De datastand in woorden (nieuwe weergave), of null. */
  stand: { tekst: string; alarm: boolean } | null;
  /** Voor de schermlezer: "van alle kanalen samen" of leeg. */
  kanaalLabel: string;
  clientId: string;
  kanalen: readonly string[] | null;
  onSyncComplete: () => void;
  eerlijkeTijd: boolean;
}) {
  if (!zichtbaar || fout) return null;
  if (laden) {
    return (
      <div data-statusrij="laden" className="flex flex-wrap items-center gap-1.5" aria-hidden>
        <span className={`${CHIP} border-border bg-muted/50 text-transparent select-none`}>Live data uit Google Ads, Meta en LinkedIn</span>
        <span className={`${CHIP} border-border bg-muted/50 text-transparent select-none`}>Conversielag: 3 dagen</span>
      </div>
    );
  }
  return (
    <div data-statusrij className="flex flex-wrap items-center gap-1.5">
      {/* "Live" alleen als het live IS: in de demo komen de cijfers uit de seed en niet uit een koppeling. */}
      {kanalenTekst !== null && (
        demo ? (
          <div {...STAND_VAN_NU} className={`${CHIP} border-brand-blue/20 bg-brand-blue/10 text-brand-blue-ink`}>
            <FlaskConical className="h-3 w-3" aria-hidden />
            Demodata: {kanalenTekst}, geen live koppeling
          </div>
        ) : (
          <div {...STAND_VAN_NU} className={`${CHIP} border-green-200 bg-green-50 text-green-700`}>
            <Wifi className="h-3 w-3" aria-hidden />
            Live data uit {kanalenTekst}
          </div>
        )
      )}
      <div {...STAND_VAN_NU} className={`${CHIP} border-border bg-muted/60 text-muted-foreground`}>
        <Clock className="h-3 w-3" aria-hidden />
        Conversielag: {lagDays} {lagDays === 1 ? "dag" : "dagen"}
      </div>
      {stand && (
        <div {...STAND_VAN_NU} data-datastand={stand.alarm ? "alarm" : "ok"}
          className={`${CHIP} ${stand.alarm ? "border-red-200 bg-red-50 font-semibold text-red-700" : "border-border bg-muted/60 text-muted-foreground"}`}>
          {stand.alarm ? <AlertTriangle className="h-3 w-3" aria-hidden /> : <Database className="h-3 w-3" aria-hidden />}
          <span>
            <span className="sr-only">Datastand{kanaalLabel}: </span>
            {stand.tekst.charAt(0).toUpperCase() + stand.tekst.slice(1)}
          </span>
        </div>
      )}
      {/* Geen synchronisatieknop in de demo: de route praat met de echte Google-API. */}
      {!demo && <SyncStatusBadge clientId={clientId} kanalen={kanalen} onSyncComplete={onSyncComplete} eerlijkeTijd={eerlijkeTijd} />}
    </div>
  );
}
