"use client";

import { Loader2, AlertCircle, CheckCircle2, ArrowRight } from "lucide-react";
import { Uitleg } from "@/components/ui/uitleg";

// Gedeelde kanaal-header voor de kanaaltabs (Meta, LinkedIn) zodat ze dezelfde opbouw als de
// Google-weergave hebben: een getitelde kaart met kanaalnaam + koppelstatus, de context-regel
// achter een i naast de titel en de "dit kanaal levert"-lijst ingeklapt —
// zodat de weergave met data leidt, niet met een feature-lijst. De drie kanalen ogen zo gelijk.

type Status =
  | { kind: "loading" }
  | { kind: "connected"; label?: string }
  | { kind: "warning"; label: string };

function StatusBadge({ status }: { status: Status }) {
  if (status.kind === "loading") return <Loader2 className="w-4 h-4 text-muted-foreground animate-spin ml-auto" />;
  if (status.kind === "connected")
    return (
      <span className="ml-auto flex items-center gap-1 text-meta text-emerald-600">
        <CheckCircle2 className="w-3.5 h-3.5" /> {status.label ?? "Gekoppeld"}
      </span>
    );
  return (
    <span className="ml-auto flex items-center gap-1 text-meta text-amber-600">
      <AlertCircle className="w-3.5 h-3.5" /> {status.label}
    </span>
  );
}

export function ChannelViewHeader({
  icon,
  title,
  geoClone,
  status,
  blurb,
  delivers,
  analysesHint,
  warning,
}: {
  icon: React.ReactNode;
  title: string;
  geoClone?: string | null;
  status: Status;
  blurb: React.ReactNode;
  delivers: string[];
  analysesHint: React.ReactNode;
  warning?: React.ReactNode;
}) {
  return (
    <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-border flex items-center gap-2">
        {icon}
        <h3 className="text-title font-semibold text-brand-gray">{title}</h3>
        {/* Wat dit tabblad toont en hoe de cijfers tot stand komen, achter de i naast de titel
            (besluit eigenaar, 7 december 2026). Dat de cijfers over een beurs gaan, zegt de regel
            "— beurs ..." ernaast; de waarschuwing hieronder blijft zichtbaar. */}
        <Uitleg label={`Uitleg bij ${title}`}>{blurb}</Uitleg>
        {geoClone && <span className="text-meta text-muted-foreground">— beurs {geoClone}</span>}
        <StatusBadge status={status} />
      </div>
      <div className="px-5 py-4 space-y-3">
        {warning}
        <details className="group">
          <summary className="cursor-pointer text-meta text-muted-foreground hover:text-brand-gray select-none">
            Wat dit kanaal levert
          </summary>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 mt-2">
            {delivers.map((s) => (
              <li key={s} className="text-body text-brand-gray flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-brand-blue/40" /> {s}
              </li>
            ))}
          </ul>
        </details>
        <p className="text-meta text-muted-foreground flex items-center gap-1.5">
          <ArrowRight className="w-3.5 h-3.5" />
          {analysesHint}
        </p>
      </div>
    </div>
  );
}
