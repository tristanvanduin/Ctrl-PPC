"use client";

// Instellingen > Koppelingen: welk Meta-, LinkedIn- en Microsoft-account bij welke klant hoort, voor het hele bureau
// tegelijk (besluit eigenaar 10 december 2026). Het scherm zelf: components/settings/koppelingen-matrix.tsx.
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { KoppelingenMatrix } from "@/components/settings/koppelingen-matrix";

export default function KoppelingenPage() {
  return (
    <div className="space-y-6">
      <div>
        <Link href="/settings" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-brand-blue-ink">
          <ArrowLeft className="w-3.5 h-3.5" />Instellingen
        </Link>
        <h1 className="text-page font-bold text-brand-blue-ink mt-1">Koppelingen</h1>
      </div>
      <KoppelingenMatrix />
    </div>
  );
}
