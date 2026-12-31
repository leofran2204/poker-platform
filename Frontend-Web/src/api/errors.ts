export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Respostas do servidor que ainda vêm em inglês ou com sigla, no texto que o jogador lê. */
export const SERVER_ERROR_MESSAGE = "Algo deu errado no servidor. Tente de novo em instantes.";

const PLAYER_MESSAGES: Record<string, string> = {
  "Internal server error": SERVER_ERROR_MESSAGE,
  "Invalid credentials": "E-mail ou senha incorretos.",
  "Invalid MFA credentials": "Código do autenticador incorreto. Confira o aplicativo e tente de novo.",
  "Account suspended": "Esta conta está suspensa. Fale com o suporte.",
  "Account banned": "Esta conta foi bloqueada. Fale com o suporte.",
  "Username already exists": "Este nome de usuário já existe. Escolha outro.",
  "Email already exists": "Este e-mail já tem conta. Entre ou recupere a senha.",
  "Invalid email": "Confira o e-mail digitado.",
  "No active verification code": "Este código não vale mais. Peça um novo.",
  "Table is full": "A mesa lotou. Escolha outra ou entre na fila.",
  "Table not found": "Mesa não encontrada. Volte ao lobby e escolha outra.",
  "Table is not open": "Esta mesa está fechada agora. Escolha outra no lobby.",
  "This table is not accepting new players": "Esta mesa não aceita novos jogadores agora. Escolha outra no lobby.",
  "Insufficient wallet balance": "Seu saldo não cobre esta entrada.",
  "Conclua a verificação KYC antes de jogar com dinheiro real.":
    "Conclua a verificação de identidade antes de jogar com dinheiro real.",
};

export function playerMessage(message: string): string {
  return PLAYER_MESSAGES[message] ?? message;
}
