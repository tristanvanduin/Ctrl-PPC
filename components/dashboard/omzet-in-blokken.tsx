"use client";

// Of de blokken van dit tabblad omzet en ROAS tonen (het sjabloon E-commerce bij één kanaal; regels in
// lib/indeling/omzet-beeld.ts). De dashboardpagina zet hem om het kanaaltabblad; zonder provider false,
// dus overal elders blijven het verloop en de campagnetabellen zoals ze waren.

import { createContext, useContext } from "react";

export const OmzetInBlokken = createContext(false);

export function useOmzetInBlokken(): boolean {
  return useContext(OmzetInBlokken);
}
