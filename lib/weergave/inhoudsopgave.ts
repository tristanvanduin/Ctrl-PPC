/**
 * Een inhoudsopgave uit de koppen van een markdowndocument (visuele ronde 11 december 2026, #92):
 * privacy en voorwaarden waren 17.000 px lang zonder één ankerlink. De .md's blijven ongewijzigd;
 * de opgave en de ankers komen uit de koppen zelf.
 */
export interface Kop {
  tekst: string;
  anker: string;
}

/** "1.3 Uitnodigingen en verzoeken" -> "1-3-uitnodigingen-en-verzoeken". */
export function anker(tekst: string): string {
  return tekst
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "kop";
}

/** De koppen van niveau 2 (## ...), zonder opmaak, buiten codeblokken. */
export function koppenUitMarkdown(md: string): Kop[] {
  const uit: Kop[] = [];
  let inCode = false;
  for (const regel of md.split("\n")) {
    if (/^\s*```/.test(regel)) { inCode = !inCode; continue; }
    if (inCode) continue;
    const m = regel.match(/^##\s+(.+?)\s*#*\s*$/);
    if (!m) continue;
    const tekst = m[1].replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, "").trim();
    if (tekst) uit.push({ tekst, anker: anker(tekst) });
  }
  return uit;
}

/** De tekst van React-kinderen, voor het anker van een gerenderde kop. */
export function platteTekst(kinderen: unknown): string {
  if (kinderen == null || typeof kinderen === "boolean") return "";
  if (typeof kinderen === "string" || typeof kinderen === "number") return String(kinderen);
  if (Array.isArray(kinderen)) return kinderen.map(platteTekst).join("");
  if (typeof kinderen === "object" && "props" in (kinderen as object)) {
    return platteTekst((kinderen as { props?: { children?: unknown } }).props?.children);
  }
  return "";
}
