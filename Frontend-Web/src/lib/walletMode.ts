import type { WalletMode } from "@/api/types";

const KEY = "poker_wallet_mode";

export function getWalletMode(): WalletMode {
  const v = localStorage.getItem(KEY);
  // Jogo Real em evidência (proprietário, 07/12/2026): o treino é a exceção.
  return v === "play" ? "play" : "real";
}

export function setWalletModeLocal(mode: WalletMode): void {
  localStorage.setItem(KEY, mode);
}
