/** Valores da API são centavos inteiros (u64 no backend). */

export function formatBrlFromCents(cents: number | bigint): string {
  const n = typeof cents === "bigint" ? Number(cents) : cents;
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(n));
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  return `${sign}R$ ${whole.toLocaleString("pt-BR")},${frac.toString().padStart(2, "0")}`;
}

/** Valor sem «R$» (02/12/2026): ex. 1.196,00. Vale na mesa e em todo o Play Money. */
export function formatTableAmount(cents: number | bigint): string {
  return formatBrlFromCents(cents).replace("R$ ", "");
}

/**
 * Regra do «R$» (02/12/2026): ele só aparece no dinheiro de verdade fora da mesa
 * (saldo, extrato e entrada do Jogo Real, e o PIX). No Play Money fica só o número.
 */
export function formatAmountForMode(cents: number | bigint, mode: string | null | undefined): string {
  return mode === "real" ? formatBrlFromCents(cents) : formatTableAmount(cents);
}

/** Lê valor digitado em português: «1.000» é mil, «1.000,50» e «10.50» têm centavos. */
export function parseBrlToCents(input: string): number | null {
  const cleaned = input.replace(/\s/g, "").replace(/R\$/gi, "").trim();
  if (!cleaned) return null;
  const hasComma = cleaned.includes(",");
  const normalized = hasComma || /^\d{1,3}(\.\d{3})+$/.test(cleaned)
    ? cleaned.replace(/\./g, "").replace(",", ".")
    : cleaned;
  const value = Number(normalized);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}
