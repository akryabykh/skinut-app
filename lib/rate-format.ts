/** Editable rates preserve significant zeroes and round-trip precision. */
export function formatRate(rate: number, editable = false): string {
  if (!Number.isFinite(rate) || rate <= 0) return "";
  return editable ? String(rate) : String(Number(rate.toPrecision(4)));
}
export function rateToDisplayForm(secondaryToPrimary: number): string {
  return formatRate(1 / secondaryToPrimary, true);
}
