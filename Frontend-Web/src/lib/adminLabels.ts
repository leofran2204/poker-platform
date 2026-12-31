/** Nomes em português dos estados que o servidor manda em inglês para o painel. */
const USER_STATUS: Record<string, string> = {
  active: "Ativa",
  suspended: "Suspensa",
  banned: "Banida",
  pending_email_verification: "Falta confirmar o e-mail",
};

const ROLES: Record<string, string> = {
  player: "Jogador",
  moderator: "Moderador",
  admin: "Administrador",
};

const AGENT_STATUS: Record<string, string> = {
  inactive: "Não é agente",
  active: "Agente ativo",
  suspended: "Agente suspenso",
};

const TABLE_STATUS: Record<string, string> = {
  OPEN: "Aberta",
  PAUSED: "Pausada",
  CLOSED: "Encerrada",
};

const AUDIT_ACTION: Record<string, string> = {
  BALANCE_ADJUST: "Ajuste de saldo",
  DEPOSIT_REQUEST_CREATED: "Pedido de depósito",
  DEPOSIT_REQUEST_APPROVED: "Depósito aprovado",
  DEPOSIT_REQUEST_REJECTED: "Depósito recusado",
  PIX_DEPOSIT_CREATED: "Cobrança Pix criada",
  PIX_WITHDRAWAL_RESERVED: "Saque Pix pedido",
  TOURNAMENT_CREATED: "Torneio criado",
  TOURNAMENT_REBUY_ADDON: "Rebuy e add-on alterados",
  TOURNAMENT_SCHEDULE: "Horário do torneio alterado",
  TOURNAMENT_STATUS: "Estado do torneio alterado",
  USER_PATCH: "Conta alterada",
};

export const userStatusLabel = (status: string) => USER_STATUS[status] ?? status;
export const roleLabel = (role: string) => ROLES[role] ?? role;
export const agentStatusLabel = (status: string) => AGENT_STATUS[status] ?? status;
export const tableStatusLabel = (status: string) => TABLE_STATUS[status.toUpperCase()] ?? status;
/** Ação sem tradução aparece com o código do servidor, para nada sumir da auditoria. */
export const auditActionLabel = (action: string) => AUDIT_ACTION[action] ?? action;

const BOT_EMAIL_DOMAIN = "@bots.local";
/** Conta de bot da casa: o servidor reserva esse domínio (`API-Axum/src/bots.rs`). */
export const isBotAccount = (email: string) => email.toLowerCase().endsWith(BOT_EMAIL_DOMAIN);
