import { NextRequest } from "next/server";
import { today } from "@/lib/reporting-date";
import { addMonths, isValidMonth, monthIndex, type Month } from "@/lib/period/period-range";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { alleRijen } from "@/lib/analysis/db-veilig";
import { toegestaneKlanten } from "@/lib/auth/klanttoegang";
import { overzichtAccountUitDb } from "@/lib/google-db/overview-uit-db";
import type { DbMaandRij } from "@/lib/google-db/client-data-uit-db";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";
import { RUSTIGE_MELDING } from "@/lib/google-db/rustige-fout";

/** De periode uit de query, of het oude gedrag (dit jaar tot nu) als hij ontbreekt. */
function periodeUit(params: URLSearchParams): { start: Month; end: Month; cmpStart: Month; cmpEnd: Month } {
  const nu = today().slice(0, 7);
  const vorigeVolle = addMonths(nu, -1);
  const s = params.get("start"), e = params.get("end");
  const cs = params.get("compareStart"), ce = params.get("compareEnd");

  const start = isValidMonth(s) ? s : `${nu.slice(0, 4)}-01`;
  const end = isValidMonth(e) ? e : vorigeVolle;
  // Zonder expliciete vergelijking: dezelfde maanden een jaar terug.
  const cmpStart = isValidMonth(cs) ? cs : addMonths(start, -12);
  const cmpEnd = isValidMonth(ce) ? ce : addMonths(end, -12);

  // Omgedraaide grenzen rechtzetten in plaats van een lege periode teruggeven.
  return monthIndex(start) <= monthIndex(end)
    ? { start, end, cmpStart, cmpEnd }
    : { start: end, end: start, cmpStart: cmpEnd, cmpEnd: cmpStart };
}

/**
 * Overzichtscijfers van meerdere Google-klanten: ?clientIds=gads-123,gads-456-0a1b2c3d.
 *
 * UIT DE DATABASE (ads_account_monthly), nooit live, sinds 10 december 2026: deze route las 2 Google-operaties
 * per account voor alle klanten van de gebruiker, en de meldingenbel riep hem bij elke paginalaad aan (58 per keer).
 * Eén query voor alle accounts; de rekening staat in lib/google-db/overview-uit-db.ts. Een account zonder
 * gesynchroniseerde maanden staat erin met nullen, zonder melding.
 *
 * KLANT-ID'S, NIET KLANTNUMMERS (sinds 11 december 2026). Tot dan vroeg de browser ?customerIds= en leidde de route
 * gads-<nummer> af. Sinds de gedeelde accounts kan één nummer bij twee bureaus een eigen klant zijn
 * (docs/gedeelde-accounts.md): een platformbeheerder die beide ziet kon met een nummer niet zeggen welke klant hij
 * bedoelde, en het afgeleide id bestaat voor een nieuwe klant niet meer. Elk account in het antwoord draagt zijn
 * clientId; het klantnummer komt uit accounts.external_id.
 */
export async function GET(request: NextRequest) {
  // Een verzoek zonder clientIds is een fout van de aanroeper (400).
  const idsParam = request.nextUrl.searchParams.get("clientIds");
  if (!idsParam) {
    return Response.json({ error: "clientIds required" }, { status: 400 });
  }

  // De middleware toetst alleen client_id en clientId. Filteren, niet weigeren: één klant buiten de scope hoort het
  // overzicht van de rest niet leeg te maken.
  const toegestaan = await toegestaneKlanten("client:read", [...new Set(idsParam.split(",").map((x) => x.trim()).filter(Boolean))]);
  if (toegestaan instanceof Response) return toegestaan;
  const klantIds = toegestaan;
  const periode = periodeUit(request.nextUrl.searchParams);

  const sb = getSupabaseAdmin();
  if (!sb) return rustigFoutAntwoord("google-overview", new Error("Supabase niet geconfigureerd"), 500, { zin: RUSTIGE_MELDING });

  try {
    const perKlant = new Map<string, DbMaandRij[]>();
    const nummerVan = new Map<string, string>();
    if (klantIds.length > 0) {
      // Het klantnummer van elke klant, uit zijn eigen accounts-rij (nooit afgeleid uit het klant-id).
      const { data: accountRijen, error: accountFout } = await sb.from("accounts")
        .select("client_id, external_id").in("client_id", klantIds);
      if (accountFout) throw new Error(`accounts: ${accountFout.message}`);
      for (const r of (accountRijen ?? []) as { client_id: string; external_id: string | null }[]) {
        if (r.external_id) nummerVan.set(r.client_id, String(r.external_id));
      }
      const { rijen } = await alleRijen<DbMaandRij & { client_id: string }>(
        (van, tot) => sb.from("ads_account_monthly")
          .select("client_id, month, impressions, clicks, cost, conversions, conversions_value, ctr, avg_cpc, cost_per_conversion, conversion_rate")
          .in("client_id", klantIds)
          .lte("month", `${periode.end > periode.cmpEnd ? periode.end : periode.cmpEnd}-01`)
          .order("client_id").order("month")
          .range(van, tot),
        "ads_account_monthly (overzicht)",
        { max: 50_000 },
      );
      for (const r of rijen) {
        const lijst = perKlant.get(r.client_id) ?? [];
        lijst.push(r);
        perKlant.set(r.client_id, lijst);
      }
    }
    const accounts = klantIds.map((id) => ({
      ...overzichtAccountUitDb(nummerVan.get(id) ?? "", perKlant.get(id) ?? [], periode),
      clientId: id,
    }));
    return Response.json({ accounts, period: { start: periode.start, end: periode.end, compareStart: periode.cmpStart, compareEnd: periode.cmpEnd } });
  } catch (error) {
    return rustigFoutAntwoord("google-overview", error, 500, { zin: RUSTIGE_MELDING });
  }
}
