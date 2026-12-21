import { ApiError } from "@/api/errors";

/** Falhas passageiras seguidas (uma a cada 30 s) até o Sit-out. */
export const MAX_HEARTBEAT_FAILURES = 3;

export const HEARTBEAT_OFFLINE_NOTICE =
  "Não conseguimos conferir seu limite de tempo por falha de conexão. Você foi colocado em Sit-out; quando a conexão voltar, use «Voltar a jogar».";

/** Falha de rede ou do servidor, que não diz nada sobre o limite do jogador. */
function isTransient(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true;
  return err.status === 0 || err.status === 408 || err.status === 429 || err.status >= 500;
}

/**
 * Decide o que fazer quando a conferência do limite de tempo falha.
 * Recusa do servidor (limite, autoexclusão, KYC, sessão) age na hora; falha
 * passageira só age na terceira seguida, para a proteção não ficar desligada.
 * `failures` já conta a falha atual.
 */
export function heartbeatSitOutNotice(err: unknown, failures: number): string | null {
  if (!isTransient(err)) return (err as ApiError).message;
  return failures >= MAX_HEARTBEAT_FAILURES ? HEARTBEAT_OFFLINE_NOTICE : null;
}
