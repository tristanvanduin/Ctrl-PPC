// De Data Deletion Request Callback van Meta. In het App Dashboard van Meta in te vullen als
// https://<domein>/api/public/meta-gegevensverwijdering (Instellingen > Basis > Gegevensverwijdering).
//
// Publiek (lib/auth/roles.ts, isPublicPath): Meta stuurt geen sessie mee. De beveiliging is de
// handtekening van de signed_request met het app-geheim; zonder geldige handtekening gebeurt er
// niets. De logica en de tests staan bij lib/meta/gegevensverwijdering.ts.
//
// POST  signed_request (formulier) → { url, confirmation_code }
// GET   ?code=...                  → de statuspagina waar `url` naar wijst

import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { beantwoordVerwijderverzoek, verwijderStatus } from "@/lib/meta/gegevensverwijdering";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return beantwoordVerwijderverzoek(req, {
    // Hetzelfde geheim als de OAuth-client van Meta (lib/tenancy/oauth-providers.ts).
    appSecret: process.env.META_ADS_APP_SECRET ?? "",
    supabase: getSupabaseAdmin(),
    // Een handmatig token in de omgeving is niet te wissen en van onbekende herkomst; zolang het
    // er staat, geeft de route geen bevestigingscode (zie beantwoordVerwijderverzoek).
    handmatigToken: !!process.env.META_ADS_ACCESS_TOKEN?.trim(),
  });
}

export async function GET(req: Request) {
  return verwijderStatus(req, getSupabaseAdmin());
}
