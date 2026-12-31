type GameDescriptor = {
  poker_variant?: string;
  game_type?: string;
  final_table_variant?: string | null;
  final_table_max_players?: number | null;
};

function isOmaha(game: GameDescriptor): boolean {
  const variant = game.poker_variant ?? "";
  if (variant === "omaha" || variant === "short_deck_omaha") return true;
  return (game.game_type ?? "").toLowerCase().includes("omaha");
}

function isPineappleDraw(game: GameDescriptor): boolean {
  if (game.poker_variant === "pineapple_draw") return true;
  return (game.game_type ?? "").toLowerCase() === "pineappledraw";
}

export function gameNameLabel(
  game: GameDescriptor,
  format: "cash" | "tournament",
): string {
  const formatName = format === "cash" ? "Cash Game" : "Torneio";
  if (isPineappleDraw(game)) return `Brazilian Pineapple — ${formatName}`;
  if (isOmaha(game)) return `No Limit Omaha — ${formatName}`;
  if (game.poker_variant === "short_deck") return `Texas Hold’em Short Deck — ${formatName}`;
  return `Texas Hold’em — ${formatName}`;
}

/** Nome da mesa ou do torneio sem a sigla do cadastro: «PM · NL 0,25» vira «Treino · NL 0,25». */
export function tableNameLabel(name: string): string {
  return name.replace(/^PM · /, "Treino · ").replace(/^Real · /, "Jogo Real · ");
}

export function streetLabel(stage: string): string {
  const key = (stage || "").toLowerCase();
  const map: Record<string, string> = {
    waiting: "Aguardando",
    preflop: "Pré-flop",
    flop: "Flop",
    turn: "Turn",
    river: "River",
    showdown: "Showdown",
    finished: "Fim da mão",
  };
  return map[key] ?? stage ?? "—";
}

export function tournamentStatusLabel(status: string): string {
  const key = (status || "").toLowerCase();
  const map: Record<string, string> = {
    registering: "Inscrições abertas",
    running: "Em andamento",
    paused: "Pausado",
    finished: "Encerrado",
    cancelled: "Cancelado",
    canceled: "Cancelado",
  };
  return map[key] ?? status;
}

/** Dica curta da variante para a mesa ao vivo. */
export const HAND_NAME_PT: Record<string, string> = {
  "High Card": "Carta Alta",
  "One Pair": "Um Par",
  "Two Pair": "Dois Pares",
  "Three of a Kind": "Trinca",
  Straight: "Sequência",
  Flush: "Flush",
  "Full House": "Full House",
  "Four of a Kind": "Quadra",
  "Straight Flush": "Straight Flush",
  "Royal Flush": "Royal Flush",
};

export function handNamePt(name: string | null | undefined): string {
  if (!name) return "a melhor mão";
  return HAND_NAME_PT[name] ?? name;
}

export function deckTypeLabel(game: GameDescriptor): string {
  const variant = game.poker_variant ?? "";
  const gameType = (game.game_type ?? "").toLowerCase();
  return variant === "short_deck" || gameType.includes("short deck")
    ? "Short Deck"
    : "Tradicional";
}

/** Aviso da mesa com bot da casa, no singular ou no plural (no Play Money a mesa pode ter vários). */
export function houseBotNotice(count: number): { title: string; body: string } {
  if (count === 1) {
    return {
      title: "🤖 Esta mesa tem 1 bot da casa.",
      body: "Ele vê só as próprias cartas e as mesmas estatísticas que você, e as cartas dele abrem no fim de cada mão.",
    };
  }
  return {
    title: `🤖 Esta mesa tem ${count} bots da casa.`,
    body: "Cada um vê só as próprias cartas e as mesmas estatísticas que você, e as cartas deles abrem no fim de cada mão.",
  };
}
