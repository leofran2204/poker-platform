// Situação dos pedidos em português (chamados, pedidos de depósito e transações Pix).
// A API guarda os códigos em inglês; a tela mostra sempre o texto daqui.

const SUPPORT: Record<string, string> = {
  open: "Aberto",
  in_progress: "Em atendimento",
  resolved: "Respondido",
  closed: "Encerrado",
};

const DEPOSIT_REQUEST: Record<string, string> = {
  pending: "Em análise",
  approved: "Aprovado",
  rejected: "Recusado",
  cancelled: "Cancelado",
};

const WALLET_TX: Record<string, string> = {
  PENDING: "Em andamento",
  COMPLETED: "Concluído",
  REJECTED: "Recusado",
  CANCELLED: "Cancelado",
};

// Etapas do provedor Pix (DePix) e do envio de saque.
const PROVIDER: Record<string, string> = {
  AWAITING_PAYMENT: "Aguardando pagamento",
  PENDING: "Aguardando pagamento",
  CREATE_UNKNOWN: "Cobrança em verificação",
  CREATE_FAILED: "Falha ao criar a cobrança",
  QUEUED: "Na fila de envio",
  SENDING: "Enviando",
  PROCESSING: "Em processamento",
  PROCESSED: "Processado",
  SENT: "Enviado",
  DEPIX_SENT: "Pagamento recebido",
  UNDER_REVIEW: "Em análise",
  CONFIRMED: "Confirmado",
  COMPLETED: "Concluído",
  FAILED: "Falhou",
  ERROR: "Erro no provedor",
  CANCELED: "Cancelado",
  CANCELLED: "Cancelado",
  EXPIRED: "Expirado",
  REFUNDED: "Estornado",
};

export function supportStatusLabel(status: string): string {
  return SUPPORT[status] ?? "Em atendimento";
}

export function depositRequestStatusLabel(status: string): string {
  return DEPOSIT_REQUEST[status] ?? "Em análise";
}

export function walletTxStatusLabel(status: string): string {
  return WALLET_TX[status.toUpperCase()] ?? "Em andamento";
}

export function providerStatusLabel(status: string): string {
  const code = status.toUpperCase();
  if (code.endsWith("_REVIEW_REQUIRED")) return "Em revisão";
  return PROVIDER[code] ?? "Em processamento";
}

const KYC: Record<string, string> = {
  not_submitted: "KYC não enviado",
  pending: "KYC pendente",
  verified: "KYC aprovado",
  rejected: "KYC rejeitado",
};

export function kycStatusLabel(status: string): string {
  return KYC[status] ?? "KYC desconhecido";
}
