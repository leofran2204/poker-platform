// Denúncia de trapaça (17/12/2026): o botão «Denunciar» da mesa abre o suporte já preenchido.
// O rascunho traz a mesa, o lacre da mão e a hora, nunca o nome de outro jogador.

/** Prazo prometido na página «Integridade» para responder a uma denúncia. */
export const INTEGRITY_REPLY_HOURS = 48;

const HOUR_MS = 3_600_000;
const SUBJECT_MAX = 120;

export interface IntegrityReportContext {
  tableId: string;
  tableName?: string | null;
  seal?: string | null;
}

/** Endereço do suporte com a denúncia pronta para esta mesa. */
export function integrityReportHref({ tableId, tableName, seal }: IntegrityReportContext): string {
  const params = new URLSearchParams({ denuncia: "1", mesa: tableId });
  if (tableName && tableName !== tableId) params.set("nome", tableName);
  if (seal) params.set("lacre", seal);
  return `/suporte?${params.toString()}`;
}

/** Lê o contexto da denúncia no endereço do suporte; `null` quando não é denúncia. */
export function readIntegrityReport(search: URLSearchParams): IntegrityReportContext | null {
  if (search.get("denuncia") !== "1") return null;
  return {
    tableId: (search.get("mesa") ?? "").slice(0, 80),
    tableName: search.get("nome")?.slice(0, 80) ?? null,
    seal: search.get("lacre")?.replace(/[^0-9a-f]/gi, "").slice(0, 64) || null,
  };
}

/** Assunto e texto iniciais; o jogador completa com o assento e o que viu. */
export function integrityReportDraft(
  context: IntegrityReportContext,
  now: Date = new Date(),
): { subject: string; message: string } {
  const table = context.tableName || context.tableId || "sem nome";
  const when = now.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
  const lines = [`Mesa: ${table}${context.tableId && context.tableId !== table ? ` (${context.tableId})` : ""}`];
  if (context.seal) lines.push(`Lacre da mão: ${context.seal}`);
  lines.push(`Quando: ${when}`, "", "Diga o assento do jogador (por exemplo, assento 3) e o que você viu:", "");
  return {
    subject: `Denúncia na mesa ${table}`.slice(0, SUBJECT_MAX),
    message: lines.join("\n"),
  };
}

/** Horas inteiras que faltam para o prazo da denúncia; negativo quando já passou. */
export function integrityHoursLeft(createdAt: string, now: Date = new Date()): number {
  const deadline = new Date(createdAt).getTime() + INTEGRITY_REPLY_HOURS * HOUR_MS;
  return Math.floor((deadline - now.getTime()) / HOUR_MS);
}
