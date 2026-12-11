/* "$1,250.00" — the same money format the documents use, safe to import anywhere */
export function money(n) {
  const v = Number(n) || 0;
  return (v < 0 ? "−$" : "$") + Math.abs(v).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
