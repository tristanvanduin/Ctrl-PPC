// De tegels van de pacingkaarten (channel-pacing.tsx, pacing-monitor.tsx, blended-pacing.tsx).

/**
 * Een tegel in het pacingraster (tempo, eindstand, vergelijking): label, kerncijfer en regel eronder
 * in drie rijen van het RASTER zelf (subgrid). Zo staan de kerncijfers van tegels naast elkaar op één
 * lijn, ook als het ene label over twee of drie regels breekt ("Tempo lead-formulieren +
 * website-conversies") en het andere niet, en ook als de regel eronder verschilt. Met
 * `justify-center` stond het kerncijfer van zo'n tegel 8 tot 23 px lager dan dat ernaast
 * (uitlijningsmeting, 11 december 2026). Elk ander kind van het raster (de ringcel) beslaat dezelfde
 * drie rijen: `PACING_RIJEN`.
 */
export const PACING_RIJEN = "row-span-3";
export const PACINGTEGEL_RASTER = `${PACING_RIJEN} grid grid-rows-subgrid gap-y-1`;
export const PACINGTEGEL = `${PACINGTEGEL_RASTER} border-l border-border pl-4`;
