// Voor tests die een onderdeel renderen dat de browser-Supabase nodig heeft: lib/supabase.ts leest
// NEXT_PUBLIC_SUPABASE_URL/_ANON_KEY bij het LADEN en exporteert anders null (en zo'n onderdeel
// rendert dan niets). Importeer dit bestand als EERSTE import van de test: imports draaien in
// volgorde, dus de waarden staan er voor lib/supabase.ts laadt. Zonder dit slaagt zo'n test alleen
// op een machine met .env.local; in CI faalde lib/__visueel_spoor_b_test.ts erop (11 december 2026).
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://localhost:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test-anon";
export {};
