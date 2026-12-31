// Caminho do jogador novo (31/12/2026): do cadastro à primeira mão sem beco sem saída.
import { fetchKyc, joinTable, listTables } from "@/api/client";
import { ApiError } from "@/api/errors";
import type { KycStatusResponse, TableResponse } from "@/api/types";
import { getMe } from "@/lib/me";
import { switchWalletMode } from "@/lib/walletMode";

/** O que falta para jogar no Jogo Real. */
export type RealPlayBlock =
  | { reason: "not_submitted" | "pending" | "rejected" }
  | { reason: "balance"; balance: number; cost: number };

/**
 * Traduz a recusa do servidor no passo que falta; `null` = mostrar o erro como veio.
 * O servidor decide sozinho quem entra: aqui só se explica a recusa.
 * 403 é regra da conta (verificação, limite, autoexclusão); 400 é pedido inválido, como falta de saldo.
 */
export function explainRealRefusal(
  status: number,
  kyc: KycStatusResponse["status"],
  balance: number,
  cost: number,
): RealPlayBlock | null {
  if (status === 403 && kyc !== "verified") return { reason: kyc };
  if (status === 400 && kyc === "verified" && balance < cost) return { reason: "balance", balance, cost };
  return null;
}

/** Consulta a conta depois de uma recusa numa mesa ou torneio de Jogo Real. */
export async function diagnoseRealRefusal(error: unknown, moneyMode: string, cost: number): Promise<RealPlayBlock | null> {
  if (moneyMode !== "real" || !(error instanceof ApiError)) return null;
  try {
    const [kyc, me] = await Promise.all([fetchKyc(), getMe(true)]);
    return explainRealRefusal(error.status, kyc.status, me?.balance_real ?? 0, cost);
  } catch {
    return null;
  }
}

/** Mesas de treino com vaga e alguém jogando, da mesma modalidade: blinds iguais primeiro, depois a mais barata. */
export function trainingCandidates(
  tables: TableResponse[],
  like: Pick<TableResponse, "poker_variant" | "big_blind"> = { poker_variant: "holdem", big_blind: 0 },
): TableResponse[] {
  const sameBlind = (t: TableResponse) => (t.big_blind === like.big_blind ? 0 : 1);
  return tables
    .filter(
      (t) =>
        t.money_mode !== "real" &&
        (t.poker_variant || "holdem") === (like.poker_variant || "holdem") &&
        t.players > 0 &&
        t.players < t.max_players,
    )
    .sort((a, b) => sameBlind(a) - sameBlind(b) || a.min_buy_in - b.min_buy_in || b.players - a.players);
}

/** Liga o Treino grátis e senta numa mesa com gente. Sem vaga, leva ao lobby do treino e diz por quê. */
export async function enterTraining(like?: Pick<TableResponse, "poker_variant" | "big_blind">): Promise<{ to: string; notice?: string }> {
  await switchWalletMode("play");
  const candidates = trainingCandidates(await listTables("play"), like);
  for (const table of candidates.slice(0, 3)) {
    try {
      await joinTable(table.id, table.min_buy_in, "play");
      return { to: `/table/${table.id}` };
    } catch (error) {
      // Lotou agora ou há alguém da mesma rede sentado: tenta a próxima.
      if (!(error instanceof ApiError)) throw error;
    }
  }
  return {
    to: "/lobby",
    notice: "O Treino grátis está ligado, mas nenhuma mesa em andamento tem vaga para você agora. Escolha uma mesa abaixo ou entre na fila.",
  };
}
