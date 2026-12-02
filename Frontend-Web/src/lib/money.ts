/** Valores da API são centavos inteiros (u64 no backend). */

export function formatBrlFromCents(cents: number | bigint): string {
  const n = typeof cents === "bigint" ? Number(cents) : cents;
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(n));
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  return `${sign}R$ ${whole.toLocaleString("pt-BR")},${frac.toString().padStart(2, "0")}`;
}

/** Valor na mesa de jogo, sem «R$» (02/12/2026): ex. 1.196,00. Carteira e caixa seguem com a moeda. */
export function formatTableAmount(cents: number | bigint): string {
  return formatBrlFromCents(cents).replace("R$ ", "");
}

export function formatChips(cents: number): string {
  return formatBrlFromCents(cents);
}

export function parseBrlToCents(input: string): number | null {
  const cleaned = input.replace(/\s/g, "").replace(/R\$/gi, "").trim();
  if (!cleaned) return null;
  const hasComma = cleaned.includes(",");
  const normalized = hasComma
    ? cleaned.replace(/\./g, "").replace(",", ".")
    : cleaned;
  const value = Number(normalized);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}
