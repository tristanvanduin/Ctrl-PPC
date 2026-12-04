// Shared "Coming soon" badge. Was copied four times with small drift (margin, whitespace-nowrap,
// text-off-white/40 vs /50) across intelligence-store.tsx, pricing/page.tsx (twice) and vs/page.tsx
// -- the same class of duplication the hygiene gate flags for the app (median, safeDiv). One
// component, one place to change the treatment.
//
// NogNietLiveBadge (4 december 2026): voor wat WEL gebouwd is maar nog nooit tegen een echt account
// heeft gedraaid (Meta, LinkedIn en Microsoft Ads, zie ADVERTENTIEKANALEN in lib/marketing/tiers.ts).
// Zelfde vorm, zodat het naast "Coming soon" als dezelfde soort statusmelding leest.

export const BINNENKORT = "Coming soon";
export const NOG_NIET_LIVE = "Not yet tested live";

function StatusBadge({ tekst, className }: { tekst: string; className: string }) {
  return (
    <span
      className={`whitespace-nowrap rounded-[4px] border border-off-white/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-off-white/50 ${className}`}
    >
      {tekst}
    </span>
  );
}

export function ComingSoonBadge({ className = "" }: { className?: string }) {
  return <StatusBadge tekst={BINNENKORT} className={className} />;
}

export function NogNietLiveBadge({ className = "" }: { className?: string }) {
  return <StatusBadge tekst={NOG_NIET_LIVE} className={className} />;
}
