import { setWalletMode as apiSetWalletMode } from "@/api/client";
import type { WalletMode } from "@/api/types";
import { clearMeCache } from "@/lib/me";

const KEY = "poker_wallet_mode";
export const WALLET_MODE_EVENT = "wallet-mode-changed";

export function getWalletMode(): WalletMode {
  const v = localStorage.getItem(KEY);
  // Jogo Real em evidência (proprietário, 07/12/2026): o treino é a exceção.
  return v === "play" ? "play" : "real";
}

/** Grava o modo neste navegador e avisa as telas abertas (topo, lobby, Carteira). */
export function applyWalletMode(mode: WalletMode): void {
  localStorage.setItem(KEY, mode);
  window.dispatchEvent(new CustomEvent(WALLET_MODE_EVENT, { detail: mode }));
}

/** Troca o modo aqui e na conta; se o servidor recusar, volta ao anterior e repassa o erro. */
export async function switchWalletMode(next: WalletMode): Promise<void> {
  const previous = getWalletMode();
  applyWalletMode(next);
  try {
    await apiSetWalletMode(next);
    clearMeCache();
  } catch (error) {
    applyWalletMode(previous);
    throw error;
  }
}
