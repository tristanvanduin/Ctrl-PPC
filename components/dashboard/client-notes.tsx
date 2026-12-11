"use client";

import { KAART_KOP_BAND, KAART_KOP_ICOON, KAART_KOP_TITEL } from "@/components/ui/kaart-kop";
import { STAND_VAN_NU } from "@/components/ui/vensterlabel";
import { useState, useEffect, useCallback, useRef } from "react";
import { StickyNote, ListChecks, Plus, Pencil, Trash2, Save } from "lucide-react";
import { supabase, type ClientNote } from "@/lib/supabase";
import { dbDelete, dbInsert, dbUpdate } from "@/lib/data-access/client-write";
import { dbSelect } from "@/lib/data-access/client-read";

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "zojuist";
  if (mins < 60) return `${mins}min geleden`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}u geleden`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "gisteren";
  if (days < 30) return `${days}d geleden`;
  return new Date(dateStr).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });
}

const MAX_LINES = 4;

function NoteCard({
  note,
  isEditing,
  onEdit,
  onDelete,
  onToggleDone,
}: {
  note: ClientNote;
  isEditing: boolean;
  onEdit: () => void;
  onDelete: () => void;
  /** Alleen aanwezig voor to-do's (note.is_todo). */
  onToggleDone?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const lines = note.content.split("\n");
  const isLong = lines.length > MAX_LINES || note.content.length > 200;
  const displayContent = !expanded && isLong
    ? lines.slice(0, MAX_LINES).join("\n") + (lines.length > MAX_LINES ? "..." : "")
    : note.content;

  return (
    <div
      className={`group relative rounded-lg transition-all ${
        isEditing
          ? "border border-brand-blue/20 bg-brand-blue/5"
          : "border border-border/50 hover:border-gray-300 bg-card"
      }`}
    >
      <div className="flex items-start gap-3 p-3.5">
        {/* Voor een to-do: het afvinkvakje zelf. Voor een vrije notitie: dezelfde accent-stip
            als voorheen, puur decoratief. */}
        {note.is_todo ? (
          <button
            onClick={onToggleDone}
            aria-label={note.done ? "Markeer als niet afgerond" : "Markeer als afgerond"}
            className={`mt-0.5 w-4 h-4 rounded border shrink-0 flex items-center justify-center transition-colors ${
              note.done ? "bg-brand-blue border-brand-blue" : "border-border hover:border-brand-blue"
            }`}
          >
            {note.done && <ListChecks className="w-3 h-3 text-white" strokeWidth={3} />}
          </button>
        ) : (
          <div className="w-1.5 h-1.5 rounded-full bg-brand-blue/40 mt-1.5 shrink-0" />
        )}

        <div className="min-w-0 flex-1">
          {/* Titel + tijd op een eigen regel -- maar alleen als er een titel is. Zonder titel stond
              hier altijd toch een regel (alleen de tijd, rechts uitgelijnd), en de checkbox lijnt uit
              op de EERSTE regel van dit blok (zie mt-0.5 hierboven). Bij een to-do zonder titel ("test
              1") betekende dat: checkbox tegen die lege titelregel, de eigenlijke tekst een hele regel
              lager -- de checkbox stond dus zichtbaar los van waar hij bij hoorde. Nu is de eerste
              regel altijd de regel waar ook echt iets op staat. */}
          {note.title && (
            <div className="flex items-baseline gap-2 mb-1">
              <span className={`text-xs font-semibold ${note.done ? "text-muted-foreground line-through" : "text-brand-gray"}`}>{note.title}</span>
              <span className="text-micro text-muted-foreground ml-auto shrink-0">{timeAgo(note.created_at)}</span>
            </div>
          )}

          {/* Content */}
          <div className="flex items-baseline gap-2">
            <p className={`text-meta whitespace-pre-wrap leading-relaxed flex-1 ${note.done ? "text-muted-foreground line-through" : "text-brand-gray/80"}`}>{displayContent}</p>
            {!note.title && <span className="text-micro text-muted-foreground shrink-0">{timeAgo(note.created_at)}</span>}
          </div>

          {isLong && (
            <button
              onClick={() => setExpanded(!expanded)}
              className="text-micro text-brand-blue-ink hover:underline mt-1"
            >
              {expanded ? "Minder tonen" : "Meer tonen"}
            </button>
          )}
        </div>

        {/* Actions */}
        <div className="flex gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
          <button onClick={onEdit} className="p-1 rounded hover:bg-gray-100" title="Bewerken">
            <Pencil className="w-3 h-3 text-muted-foreground" />
          </button>
          <button onClick={onDelete} className="p-1 rounded hover:bg-red-50" title="Verwijderen">
            <Trash2 className="w-3 h-3 text-red-400" />
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Waarom twee losse kaarten en niet één kaart met een interne 50/50-grid ─────────────────────
//
// Stond eerder als één kaart met gedeelde "Notitie"/"To-do"-knoppen bovenaan die allebei hetzelfde
// formulier openden (alleen het type-toggle verschilde). Feedback: "ik wil 2 losse secties die
// allebei 50/50 zijn en elk blok zijn eigen toevoegoptie" — dus geen gedeeld formulier met een
// keuzeknop, maar twee zelfstandige kaarten die er ook zo uitzien. De onderliggende data (fetch,
// opslaan, verwijderen) blijft gedeeld: één tabel, één client_id-scope, dus de twee kaarten zijn
// altijd gesynchroniseerd met elkaar en met elke andere plek die dezelfde klant leest (o.a.
// lib/feed/use-today-feed.ts's open-to-do-teller).
export type NotitieStand = "wacht" | "leest" | "klaar" | "fout";

/** Wat er staat zolang de notities niet gelezen zijn: een skelet zonder tekst, of de fout met Opnieuw. */
export function NotitiesNietGelezen({ stand, onOpnieuw }: { stand: NotitieStand; onOpnieuw: () => void }) {
  if (stand === "fout") {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-gray-50 px-3 py-2 text-meta text-muted-foreground" data-notities="fout">
        <span>De notities konden niet gelezen worden.</span>
        <button type="button" onClick={onOpnieuw} className="font-medium text-brand-blue-ink hover:underline">Opnieuw</button>
      </div>
    );
  }
  return (
    <div aria-busy="true" aria-label="Notities worden gelezen" className="space-y-2 py-1" data-notities="wacht">
      <div className="h-9 rounded-lg bg-gray-100 animate-pulse" />
      <div className="h-9 w-4/5 rounded-lg bg-gray-100 animate-pulse" />
    </div>
  );
}

/**
 * Uiterlijk na zoveel ms lezen, ook als de kaarten niet in beeld komen (review visueel #9): een
 * volledige-paginaopname of een kaart ver onder de vouw bleef anders eeuwig op het skelet staan.
 */
export const NOTITIES_UITERLIJK_MS = 4000;

const GEEN_NOTITIES: ClientNote[] = [];

export function ClientNotes({ clientId }: { clientId: string }) {
  const [notesRuw, setNotes] = useState<ClientNote[]>([]);
  // Voor welke klant de lezing hierboven is (review visueel #9): bij een klantwissel stonden de
  // notities van de vorige klant er even. Tot de lezing van DEZE klant binnen is: het skelet.
  const [gelezenVoor, setGelezenVoor] = useState<string | null>(null);
  const actueel = !supabase || gelezenVoor === clientId;
  const notes = actueel ? notesRuw : GEEN_NOTITIES;
  // B4 (visuele ronde, 11 december 2026): hier stond één `loading` die op true begon, en de
  // lezing vertrok pas als een IntersectionObserver de kaarten in beeld zag. Een pagina die niet
  // scrolt (een volledige-paginaopname, een groot scherm met de kaarten net onder de rand) bleef
  // dus eeuwig op "Laden..." staan, met "(0)" ernaast alsof er al geteld was. Nu vier standen:
  // nog niet gelezen (een rustig skelet, geen teller), aan het lezen (idem), gelezen (lijst en
  // teller) en mislukt (melding met Opnieuw).
  // Zonder Supabase valt er niets te lezen: dan meteen "klaar" (een lege lijst), zoals voorheen.
  const [standRuw, setStand] = useState<NotitieStand>(() => (supabase ? "wacht" : "klaar"));
  const stand: NotitieStand = actueel ? standRuw : standRuw === "leest" ? "leest" : "wacht";
  const loading = stand !== "klaar";
  const [editingId, setEditingId] = useState<string | null>(null);
  // Welke kaart een open toevoeg-formulier toont -- null als geen van beide.
  const [newOpen, setNewOpen] = useState<null | "note" | "todo">(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);

  // De lezing zelf geeft de nieuwe stand terug in plaats van hem te zetten: zo zet het effect
  // hieronder de stand pas in de `.then` (na de lezing), nooit synchroon in het effect.
  const leesNotities = useCallback(async (): Promise<{ stand: NotitieStand; notes?: ClientNote[]; voor: string }> => {
    const voor = clientId;
    if (!supabase) return { stand: "klaar", notes: [], voor };
    // try/catch om de laadtoestand: zonder dit blijft de spinner bij een afwijzing voor altijd
    // staan, en dan is niet te zien of het traag is, leeg, of stuk. Ditzelfde patroon liet de
    // sprintpagina oneindig laden.
    try {
      const { data, error } = await dbSelect<ClientNote>("client_notes", {
        select: "*", clientId, order: { column: "created_at", ascending: false },
      });
      if (error) return { stand: "fout", voor };
      return { stand: "klaar", notes: data, voor };
    } catch {
      return { stand: "fout", voor };
    }
  }, [clientId]);
  const verwerk = useCallback((r: { stand: NotitieStand; notes?: ClientNote[]; voor: string }) => {
    setNotes(r.notes ?? []);
    setGelezenVoor(r.voor);
    setStand(r.stand);
  }, []);
  // Na opslaan of verwijderen opnieuw lezen.
  const fetchNotes = useCallback(async () => { verwerk(await leesNotities()); }, [leesNotities, verwerk]);

  // Pas lezen als de kaarten in de buurt komen. Ze staan onderaan een pagina van ruim 5.000 px, en
  // bij het laden van het Overzicht las dit al een verzoek dat de meeste bezoeken nooit te zien
  // kregen. De voorsprong is een hele schermhoogte (was 200 px), zodat wie scrolt geen skelet ziet.
  // Zonder observer (oude browser, test zonder DOM) meteen lezen, en met observer uiterlijk na
  // NOTITIES_UITERLIJK_MS (review visueel #9). Tot de lezing staat er een rustig skelet zonder
  // teller (zie `stand` hierboven), nooit "(0)".
  const wortel = useRef<HTMLDivElement>(null);
  const [inBeeld, setInBeeld] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const el = wortel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => { if (entries[0]?.isIntersecting) { setInBeeld(true); observer.disconnect(); } },
      { rootMargin: "100% 0px" }
    );
    observer.observe(el);
    const uiterlijk = window.setTimeout(() => { setInBeeld(true); observer.disconnect(); }, NOTITIES_UITERLIJK_MS);
    return () => { observer.disconnect(); window.clearTimeout(uiterlijk); };
  }, []);
  // Opnieuw na een fout: eerst terug naar het skelet (in de klik, niet in een effect), dan lezen.
  const opnieuw = useCallback(() => { setStand("leest"); void fetchNotes(); }, [fetchNotes]);
  // Eenmaal in beeld blijft hij lezen bij elke klantwissel (leesNotities wisselt mee met clientId).
  useEffect(() => {
    if (!inBeeld) return;
    let weg = false;
    void leesNotities().then((r) => { if (!weg) verwerk(r); });
    return () => { weg = true; };
  }, [inBeeld, leesNotities, verwerk]);

  const editingNote = editingId ? notes.find((n) => n.id === editingId) ?? null : null;
  const noteToDelete = deleteConfirm ? notes.find((n) => n.id === deleteConfirm) ?? null : null;

  function startEdit(note: ClientNote) {
    setEditingId(note.id);
    setTitle(note.title ?? "");
    setContent(note.content);
    setNewOpen(null);
  }

  function startNew(section: "note" | "todo") {
    setNewOpen(section);
    setEditingId(null);
    setTitle("");
    setContent("");
  }

  function cancelEdit() {
    setNewOpen(null);
    setEditingId(null);
    setTitle("");
    setContent("");
  }

  async function handleSave(isTodo: boolean) {
    if (!supabase || !content.trim()) return;
    setSaving(true);

    if (editingId) {
      await dbUpdate("client_notes", clientId, {
        title: title.trim() || null,
        content: content.trim(),
        updated_at: new Date().toISOString(),
      }, { id: editingId });
    } else {
      // client_id gaat niet meer mee in de rij: de server vult hem in vanuit de scope.
      await dbInsert("client_notes", clientId, {
        title: title.trim() || null,
        content: content.trim(),
        is_todo: isTodo,
        done: false,
      });
    }

    setSaving(false);
    cancelEdit();
    fetchNotes();
  }

  async function handleToggleDone(note: ClientNote) {
    if (!supabase) return;
    // Optimistisch: de lijst voelt anders traag aan voor iets dat zo vaak wordt aangeklikt.
    setNotes((prev) => prev.map((n) => (n.id === note.id ? { ...n, done: !n.done } : n)));
    await dbUpdate("client_notes", clientId, { done: !note.done }, { id: note.id });
  }

  async function handleDelete(id: string) {
    if (!supabase) return;
    await dbDelete("client_notes", clientId, { id });
    setDeleteConfirm(null);
    fetchNotes();
  }

  if (!supabase) return null;

  const vrijeNotities = notes.filter((n) => !n.is_todo);
  const todos = notes.filter((n) => n.is_todo);
  const openTodos = todos.filter((n) => !n.done);
  const gedaneTodos = todos.filter((n) => n.done);

  const todoFormOpen = newOpen === "todo" || (editingNote?.is_todo === true);
  const noteFormOpen = newOpen === "note" || (editingNote?.is_todo === false);

  function renderForm(isTodo: boolean, onSave: () => void) {
    return (
      <div className="mb-3 bg-brand-blue/5 rounded-lg p-3.5 border border-brand-blue/10">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Titel (optioneel)"
          className="w-full text-sm font-medium border-0 bg-transparent focus:outline-none placeholder:text-muted-foreground mb-2"
        />
        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder={isTodo ? "Wat moet er gebeuren..." : "Notitie schrijven... (afspraken, strategie, gedachtes)"}
          rows={3}
          className="w-full text-sm border border-border rounded-lg px-3 py-2 focus:outline-none focus:border-brand-blue resize-y"
          autoFocus
        />
        <div className="flex justify-end gap-2 mt-2">
          <button onClick={cancelEdit} className="px-3 py-1.5 text-meta text-muted-foreground hover:text-brand-gray">
            Annuleren
          </button>
          <button
            onClick={onSave}
            disabled={saving || !content.trim()}
            className="flex items-center gap-1.5 px-3 py-1.5 text-meta font-medium rounded-md bg-brand-blue text-white hover:bg-brand-blue/90 disabled:opacity-50"
          >
            <Save className="w-3 h-3" /> {saving ? "Opslaan..." : "Opslaan"}
          </button>
        </div>
      </div>
    );
  }

  function renderDeleteConfirm() {
    if (!deleteConfirm) return null;
    return (
      <div className="mb-3 bg-red-50 border border-red-200 rounded-lg p-3 flex items-center justify-between">
        <p className="text-meta text-red-700">Verwijderen?</p>
        <div className="flex gap-2">
          <button onClick={() => setDeleteConfirm(null)} className="text-meta text-muted-foreground">Annuleren</button>
          <button onClick={() => handleDelete(deleteConfirm)} className="text-meta text-red-600 font-medium">Verwijder</button>
        </div>
      </div>
    );
  }

  return (
    <div ref={wortel} className="grid grid-cols-1 md:grid-cols-2 gap-5">
      {/* Sectie 1: to-do's -- eigen kaart, eigen toevoegknop. */}
      <div {...STAND_VAN_NU} className="overflow-hidden bg-card rounded-xl border border-border shadow-sm">
        {/* De kopband van een inhoudskaart (components/ui/kaart-kop.ts). */}
        <div className={`${KAART_KOP_BAND} justify-between`}>
          <div className="flex items-center gap-2">
            <ListChecks className={KAART_KOP_ICOON} aria-hidden />
            <h3 className={KAART_KOP_TITEL}>To-do&apos;s</h3>
            {!loading && openTodos.length > 0 && (
              <span className="text-micro font-semibold text-brand-blue-ink bg-brand-blue/10 rounded-full px-2 py-0.5">
                {openTodos.length} open
              </span>
            )}
          </div>
          {!todoFormOpen && (
            <button
              onClick={() => startNew("todo")}
              className="flex items-center gap-1.5 px-3 py-1.5 text-meta font-medium rounded-lg bg-brand-blue/10 text-brand-blue-ink hover:bg-brand-blue/20 transition-colors"
            >
              <Plus className="w-3 h-3" /> To-do
            </button>
          )}
        </div>

        <div className="p-5">
        {todoFormOpen && renderForm(true, () => handleSave(true))}
        {noteToDelete?.is_todo === true && renderDeleteConfirm()}

        {loading ? (
          <NotitiesNietGelezen stand={stand} onOpnieuw={opnieuw} />
        ) : (
          <div className="space-y-2 max-h-[480px] overflow-y-auto">
            {todos.length === 0 ? (
              <p className="text-micro text-muted-foreground/60 py-2">Nog geen to-do&apos;s.</p>
            ) : (
              // Open boven gedaan, zodat afvinken een taak niet meteen laat verdwijnen uit het zicht.
              [...openTodos, ...gedaneTodos].map((note) => (
                <NoteCard
                  key={note.id}
                  note={note}
                  isEditing={editingId === note.id}
                  onEdit={() => startEdit(note)}
                  onDelete={() => setDeleteConfirm(note.id)}
                  onToggleDone={() => handleToggleDone(note)}
                />
              ))
            )}
          </div>
        )}
        </div>
      </div>

      {/* Sectie 2: vrije notities -- eigen kaart, eigen toevoegknop. */}
      <div {...STAND_VAN_NU} className="overflow-hidden bg-card rounded-xl border border-border shadow-sm">
        {/* De kopband van een inhoudskaart (components/ui/kaart-kop.ts). */}
        <div className={`${KAART_KOP_BAND} justify-between`}>
          <div className="flex items-center gap-2">
            <StickyNote className={KAART_KOP_ICOON} aria-hidden />
            <h3 className={KAART_KOP_TITEL}>Notities</h3>
            {!loading && <span className="text-micro text-muted-foreground">({vrijeNotities.length})</span>}
          </div>
          {!noteFormOpen && (
            <button
              onClick={() => startNew("note")}
              className="flex items-center gap-1.5 px-3 py-1.5 text-meta font-medium rounded-lg bg-brand-blue/10 text-brand-blue-ink hover:bg-brand-blue/20 transition-colors"
            >
              <Plus className="w-3 h-3" /> Notitie
            </button>
          )}
        </div>

        <div className="p-5">
        {noteFormOpen && renderForm(false, () => handleSave(false))}
        {noteToDelete?.is_todo === false && renderDeleteConfirm()}

        {loading ? (
          <NotitiesNietGelezen stand={stand} onOpnieuw={opnieuw} />
        ) : (
          <div className="space-y-2 max-h-[480px] overflow-y-auto">
            {vrijeNotities.length === 0 ? (
              <p className="text-micro text-muted-foreground/60 py-2">Nog geen notities.</p>
            ) : (
              vrijeNotities.map((note) => (
                <NoteCard
                  key={note.id}
                  note={note}
                  isEditing={editingId === note.id}
                  onEdit={() => startEdit(note)}
                  onDelete={() => setDeleteConfirm(note.id)}
                />
              ))
            )}
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
