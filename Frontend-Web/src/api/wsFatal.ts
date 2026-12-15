import { ApiError } from "./errors";

/**
 * Erros do ticket WS que não melhoram repetindo: 401 e 403 sempre.
 * Para quem só assiste, também 404 (mesa fechada) e 409 (mesa parada ou já com o teto de espectadores).
 */
export function isFatalWsTicketError(error: unknown, spectator = false): error is ApiError {
  if (!(error instanceof ApiError)) return false;
  if (error.status === 401 || error.status === 403) return true;
  return spectator && (error.status === 404 || error.status === 409);
}

export function fatalWsTicketMessage(error: ApiError, spectator = false): string {
  if (spectator) return error.message;
  return error.status === 403
    ? "Você não está mais nesta mesa (sem assento ativo) — volte ao lobby para entrar de novo."
    : error.message;
}
