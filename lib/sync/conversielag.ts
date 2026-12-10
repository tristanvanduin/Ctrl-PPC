// De conversielag als korte zin, voor de uitleg (i) bij de kerncijfers (besluit eigenaar 10 december 2026:
// de chip "Conversielag: 3 dagen" boven de tabbladen gaf onrust; wie het wil weten, klikt op de i).

export function conversielagZin(dagen: number): string {
  const d = `${dagen} ${dagen === 1 ? "dag" : "dagen"}`;
  return `Conversies komen tot ongeveer ${d} na de klik binnen, dus de laatste ${d} kunnen nog oplopen.`;
}
