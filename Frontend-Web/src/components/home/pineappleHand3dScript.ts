/**
 * Roteiro da mão em 3D da home (decisão do dono em 13/12/2026): a mesma mão do teaser
 * do Brazilian Pineapple, conferida no motor (`Motor-Rust/tests/pineapple_draw_film_examples.rs`,
 * roteiro `ZeroTiltCurso/editorial/motion/src/data/pineapple-draw-trailer.json`).
 * Regra v6 (14/12/2026): no flop e no turn, primeiro a rodada de troca (um por vez); no turn,
 * depois dela, a rodada de descarte aberto; só então as apostas. River como no Hold'em.
 * Sem dinheiro: as placas mostram só fichas, as mesmas do teaser (14/12/2026).
 * Este arquivo não importa o three.js, para o teste e a página carregarem leve.
 */

export type Seat = "ana" | "beto" | "caio" | "duda";

export const SEATS: Seat[] = ["ana", "beto", "caio", "duda"];

/** Ana é o herói (a placa dourada com «· você»); Duda está no botão do dealer. */
export const HERO: Seat = "ana";
export const DEALER: Seat = "duda";

export const SEAT_NAMES: Record<Seat, string> = {
  ana: "Ana",
  beto: "Beto",
  caio: "Caio",
  duda: "Duda",
};

export const BOARD = ["As", "Qd", "6h", "Kh", "6s"];

/** O que cada jogador faz, na ordem da mesa (14/12/2026: as fichas andam e a placa mostra a ação). */
export type ActionKind = "post" | "swap" | "keep" | "discard" | "check" | "bet" | "call" | "fold" | "collect" | "award";
export interface Action {
  kind: ActionKind;
  seat?: Seat;
  /** Fichas que saem da pilha do jogador nesta ação. */
  amount?: number;
}

export interface HandStep {
  caption: string;
  street: "preflop" | "flop" | "turn" | "river" | "showdown";
  /** Cartas da mesa já abertas (0, 3, 4 ou 5). */
  board: number;
  /** Cartas na mão de cada jogador; quem desistiu fica sem cartas. */
  hands: Record<Seat, string[]>;
  folded: Seat[];
  /** Carta descartada no turn, aberta para todos. */
  discards: Partial<Record<Seat, string>>;
  /** Cartas em destaque (a decisão do passo ou a mão vencedora). */
  focus: string[];
  /** Jogador da vez. */
  active?: Seat;
  /** Mãos abertas no showdown. */
  reveal: Seat[];
  winner?: Seat;
  /** Fichas de cada jogador no fim do passo. */
  stacks: Record<Seat, number>;
  /** Fichas no pote (com as apostas da rodada); no showdown, o que o vencedor leva. */
  pot: number;
  /** Ações deste passo, uma por vez. */
  actions: Action[];
}

type Patch = Partial<Omit<HandStep, "hands" | "stacks" | "actions">> & {
  actions?: Action[];
  hands?: Partial<Record<Seat, string[]>>;
  stacks?: Partial<Record<Seat, number>>;
};

function next(prev: HandStep, patch: Patch): HandStep {
  return {
    ...prev,
    focus: [],
    active: undefined,
    ...patch,
    hands: { ...prev.hands, ...patch.hands },
    stacks: { ...prev.stacks, ...patch.stacks },
    actions: patch.actions ?? [],
    discards: { ...prev.discards, ...patch.discards },
    folded: patch.folded ?? prev.folded,
    reveal: patch.reveal ?? prev.reveal,
  };
}

const start: HandStep = {
  caption: "Três cartas para cada jogador, e todos pagam para ver o flop. Ana é você: só as suas aparecem.",
  street: "preflop",
  board: 0,
  hands: { ana: ["Ah", "Kd", "7c"], beto: ["9s", "9d", "4h"], caio: ["Qh", "Jh", "5s"], duda: ["Tc", "8c", "2d"] },
  folded: [],
  discards: {},
  focus: [],
  reveal: [],
  stacks: { ana: 9100, beto: 9100, caio: 9100, duda: 9100 },
  pot: 3600,
  actions: [...SEATS.map((seat): Action => ({ kind: "post", seat, amount: 900 })), { kind: "collect" }],
};

const flop = next(start, {
  caption: "Flop. Primeiro vem a rodada de troca: cada um, na sua vez, mantém as três ou troca uma.",
  street: "flop",
  board: 3,
  focus: ["7c"],
  active: "ana",
});

const flopSwaps = next(flop, {
  caption: "Rodada de troca: Ana troca o sete e recebe outro Ás. Beto e Caio trocam uma; Duda mantém.",
  hands: { ana: ["Ah", "Kd", "Ac"], beto: ["9s", "9d", "3c"], caio: ["Qh", "Jh", "Th"] },
  focus: ["Ac"],
  actions: [
    { kind: "swap", seat: "ana" },
    { kind: "swap", seat: "beto" },
    { kind: "swap", seat: "caio" },
    { kind: "keep", seat: "duda" },
  ],
});

const flopBets = next(flopSwaps, {
  caption: "Todos decidiram: agora as apostas. Ana aposta, Beto e Caio pagam, Duda desiste.",
  hands: { duda: [] },
  folded: ["duda"],
  active: "ana",
  stacks: { ana: 7900, beto: 7900, caio: 7900 },
  pot: 7200,
  actions: [
    { kind: "bet", seat: "ana", amount: 1200 },
    { kind: "call", seat: "beto", amount: 1200 },
    { kind: "call", seat: "caio", amount: 1200 },
    { kind: "fold", seat: "duda" },
    { kind: "collect" },
  ],
});

const turnSwaps = next(flopBets, {
  caption: "Turn. Rodada de troca: Ana ia descartar o rei, então troca o rei antes. Beto mantém; Caio troca a dama.",
  street: "turn",
  board: 4,
  hands: { ana: ["Ah", "2c", "Ac"], caio: ["4s", "Jh", "Th"] },
  focus: ["2c"],
  active: "ana",
  actions: [
    { kind: "swap", seat: "ana" },
    { kind: "keep", seat: "beto" },
    { kind: "swap", seat: "caio" },
  ],
});

const turnDiscards = next(turnSwaps, {
  caption: "Rodada de descarte aberto, um por vez: Ana descarta o dois, Beto o três e Caio o quatro. Todos veem.",
  hands: { ana: ["Ah", "Ac"], beto: ["9s", "9d"], caio: ["Jh", "Th"] },
  discards: { ana: "2c", beto: "3c", caio: "4s" },
  focus: ["2c", "3c", "4s"],
  active: "ana",
  actions: [
    { kind: "discard", seat: "ana" },
    { kind: "discard", seat: "beto" },
    { kind: "discard", seat: "caio" },
  ],
});

const turnBets = next(turnDiscards, {
  caption: "Só então as apostas: Ana e Beto dão check, Caio aposta, Ana paga e Beto desiste.",
  hands: { beto: [] },
  folded: ["duda", "beto"],
  active: "caio",
  stacks: { ana: 4900, caio: 4900 },
  pot: 13200,
  actions: [
    { kind: "check", seat: "ana" },
    { kind: "check", seat: "beto" },
    { kind: "bet", seat: "caio", amount: 3000 },
    { kind: "call", seat: "ana", amount: 3000 },
    { kind: "fold", seat: "beto" },
    { kind: "collect" },
  ],
});

const river = next(turnBets, {
  caption: "River, como no Hold'em: sem troca e sem descarte. Ana aposta e Caio paga.",
  street: "river",
  board: 5,
  stacks: { ana: 1400, caio: 1400 },
  pot: 20200,
  actions: [{ kind: "bet", seat: "ana", amount: 3500 }, { kind: "call", seat: "caio", amount: 3500 }, { kind: "collect" }],
});

const showdown = next(river, {
  caption: "Showdown: o full house de Ases com seis vence a sequência de Caio. O pote vai para Ana.",
  street: "showdown",
  reveal: ["caio"],
  winner: "ana",
  focus: ["Ah", "Ac", "As", "6h", "6s"],
  stacks: { ana: 21600 },
  actions: [{ kind: "award", seat: "ana" }],
});

export const STEPS: HandStep[] = [start, flop, flopSwaps, flopBets, turnSwaps, turnDiscards, turnBets, river, showdown];

/** O descarte fica aberto ao lado da placa por uns 2 s e depois vai fechado para o monte (regra de 21/11). */
export const DISCARD_OPEN_MS = 2000;
/**
 * Quem descarta neste passo, na ordem da mesa. Um descarte por vez (decisão do dono, 14/12/2026):
 * o próximo jogador só age depois que o descarte anterior foi para o monte. Na v6, os três
 * descartes do turn formam uma rodada só, antes das apostas.
 */
export function freshDiscards(index: number): Seat[] {
  const step = STEPS[index];
  const before = STEPS[index - 1];
  if (!step) return [];
  return SEATS.filter(seat => step.discards[seat] && step.discards[seat] !== before?.discards[seat]);
}

/**
 * Fichas de torneio no padrão das grandes plataformas (decisão do dono, 14/12/2026):
 * verde 25, preta 100, roxa 500, amarela 1.000 e laranja 5.000, com o valor escrito.
 */
export const CHIP_VALUES = [
  { value: 5000, color: "#e2772c", ink: "#ffffff", label: "5K" },
  { value: 1000, color: "#f2c94c", ink: "#1b1b1b", label: "1K" },
  { value: 500, color: "#6f45a8", ink: "#ffffff", label: "500" },
  { value: 100, color: "#1f1f1f", ink: "#ffffff", label: "100" },
  { value: 25, color: "#2f8f5b", ink: "#ffffff", label: "25" },
] as const;

/** As fichas de um valor, das maiores para as menores, como o dealer monta a pilha. */
export function chipBreakdown(amount: number): number[] {
  const out: number[] = [];
  let left = amount;
  for (const { value } of CHIP_VALUES) {
    while (left >= value) {
      out.push(value);
      left -= value;
    }
  }
  return out;
}

/** Fichas de cada um antes de pagar para ver o flop. */
export const START_STACK = 10000;

const fmt = (n: number) => n.toLocaleString("pt-BR");

/** Rótulo da ação na placa do jogador, como na mesa real. */
export function actionLabel(action: Action): string {
  switch (action.kind) {
    case "post":
    case "call":
      return `Paga ${fmt(action.amount ?? 0)}`;
    case "bet":
      return `Aposta ${fmt(action.amount ?? 0)}`;
    case "swap":
      return "Troca 1";
    case "keep":
      return "Mantém";
    case "discard":
      return "Descarta";
    case "check":
      return "Check";
    case "fold":
      return "Desiste";
    default:
      return "";
  }
}

export interface TableState {
  stacks: Record<Seat, number>;
  /** Apostas na frente de cada jogador, ainda fora do pote. */
  bets: Record<Seat, number>;
  /** Fichas já recolhidas ao pote. */
  pot: number;
  folded: Seat[];
  winner?: Seat;
  /** Última ação de cada jogador neste passo. */
  labels: Partial<Record<Seat, string>>;
}

/** A mesa depois das `applied` primeiras ações do passo `index` (todas, se omitido). */
export function tableAt(index: number, applied = Infinity): TableState {
  const zero = { ana: 0, beto: 0, caio: 0, duda: 0 };
  const t: TableState = { stacks: { ana: START_STACK, beto: START_STACK, caio: START_STACK, duda: START_STACK }, bets: { ...zero }, pot: 0, folded: [], labels: {} };
  STEPS.slice(0, index + 1).forEach((step, i) => {
    t.labels = {};
    step.actions.slice(0, i === index ? applied : Infinity).forEach(a => {
      const seat = a.seat;
      if (seat && a.amount) {
        t.stacks[seat] -= a.amount;
        t.bets[seat] += a.amount;
      }
      if (a.kind === "fold" && seat) t.folded = [...t.folded, seat];
      if (a.kind === "collect") {
        t.pot += SEATS.reduce((sum, s) => sum + t.bets[s], 0);
        t.bets = { ...zero };
      }
      if (a.kind === "award" && seat) {
        t.stacks[seat] += t.pot;
        t.labels[seat] = `Ganha ${fmt(t.pot)}`;
        t.pot = 0;
        t.winner = seat;
      } else if (seat) {
        t.labels[seat] = actionLabel(a);
      }
    });
  });
  return t;
}

export interface Beat {
  action: Action;
  /**
   * Em ms desde o início do passo: a vez começa (`start`, a barra mostra os botões), o jogador
   * decide (`act`, o botão acende e a carta ou as fichas andam) e a ação acaba (`end`).
   */
  start: number;
  act: number;
  end: number;
}

/** Instante de decisão: a barra da vez aparece antes de o botão acender (14/12/2026). */
const THINK_MS = 650;

export type ButtonTone = "fold" | "call" | "raise" | "draw";
export interface ActionBar {
  who: string;
  options: { label: string; tone: ButtonTone }[];
  pressed: string;
}

/**
 * Os botões da vez, com os nomes da mesa real (`PokerTable`): o jogador vê o que podia fazer
 * e qual botão apertou. Sem barra no recolhimento das apostas e no prêmio.
 */
export function actionBar(index: number, beat: number): ActionBar | null {
  const action = STEPS[index]?.actions[beat];
  if (!action?.seat || action.kind === "collect" || action.kind === "award") return null;
  const seat = action.seat;
  const who = seat === HERO ? "Sua vez" : `Vez de ${SEAT_NAMES[seat]}`;
  if (action.kind === "swap" || action.kind === "keep") {
    const options = [
      { label: "Manter", tone: "draw" as const },
      { label: "Trocar carta", tone: "draw" as const },
    ];
    return { who, options, pressed: action.kind === "swap" ? "Trocar carta" : "Manter" };
  }
  if (action.kind === "discard") {
    return { who, options: [{ label: "Descartar carta", tone: "draw" }], pressed: "Descartar carta" };
  }
  const table = tableAt(index, beat);
  const owed = action.kind === "post" ? action.amount ?? 0 : Math.max(...SEATS.map(s => table.bets[s])) - table.bets[seat];
  const options: ActionBar["options"] = owed > 0
    ? [
        { label: "Desistir", tone: "fold" },
        { label: `Pagar ${fmt(owed)}`, tone: "call" },
        { label: "Aumentar", tone: "raise" },
      ]
    : [
        { label: "Desistir", tone: "fold" },
        { label: "Check", tone: "call" },
        { label: action.kind === "bet" ? `Apostar ${fmt(action.amount ?? 0)}` : "Apostar", tone: "raise" },
      ];
  const pressed = action.kind === "fold" ? "Desistir"
    : action.kind === "check" ? "Check"
    : action.kind === "bet" ? `Apostar ${fmt(action.amount ?? 0)}`
    : `Pagar ${fmt(owed)}`;
  return { who, options, pressed };
}

/**
 * Os tempos de cada ação do passo, uma por vez. Antes delas, as cartas novas chegam à mesa.
 * O descarte vai aberto para o lado, fica à vista uns 2 s e vai fechado para o monte;
 * só então a mesa segue. `reduced`: quem pede menos movimento vê tudo sem deslocamento.
 */
export function timeline(index: number, reduced = false): { beats: Beat[]; duration: number } {
  const step = STEPS[index];
  const before = STEPS[index - 1];
  const move = reduced ? 1 : 750;
  const chip = reduced ? 1 : 650;
  let t = 300;
  if (index === 0) t = reduced ? 300 : 12 * 70 + move + 250;
  else if (step.board > before.board) t = reduced ? 300 : 320 + (step.board - before.board) * 110 + move + 250;
  else if (step.reveal.length > before.reveal.length) t = move + 900;
  const length: Record<ActionKind, number> = {
    post: chip + 250,
    swap: move + 300,
    keep: 700,
    discard: move + DISCARD_OPEN_MS + move,
    check: 700,
    bet: chip + 350,
    call: chip + 350,
    fold: move + 250,
    collect: chip + 300,
    award: chip + 900,
  };
  const beats = step.actions.map(action => {
    const think = action.kind === "collect" || action.kind === "award" ? 0 : reduced ? 1 : THINK_MS;
    const beat = { action, start: t, act: t + think, end: t + think + length[action.kind] };
    t = beat.end;
    return beat;
  });
  return { beats, duration: t + 1200 };
}

/** Toda carta que aparece na mão, na ordem em que sai do baralho (para a distribuição). */
export function cardsInPlay(): string[] {
  const seen: string[] = [];
  const add = (card: string) => { if (!seen.includes(card)) seen.push(card); };
  for (let round = 0; round < 3; round++) for (const seat of SEATS) add(start.hands[seat][round]);
  for (const step of STEPS) {
    BOARD.slice(0, step.board).forEach(add);
    for (const seat of SEATS) step.hands[seat].forEach(add);
    Object.values(step.discards).forEach(card => card && add(card));
  }
  return seen;
}

/**
 * Voz do Macerio para o botão «Ouvir» (pedido do dono em 19/12/2026): uma fala por passo,
 * com o texto da legenda; no flop e no turn, a fala ganha palavras em português para a voz
 * não pegar sotaque. Roteiro `ZeroTiltCurso/editorial/motion/src/data/home-pineapple-hand3d.json`,
 * gravado com `narrate.py` (Azure) e convertido em MP3 de 64 kbps, com o mesmo ganho em todas.
 * O nome não começa com `zt-pineapple-`, para não cair na regra de vídeo só para alunos do Caddy.
 */
export const VOICE_REVISION = "63a02635";
export const VOICE_CLIPS = ["h01", "h02", "h03", "h04", "h05", "h06", "h07", "h08", "h09"];

export function voicePath(step: number): string {
  return `/videos/zt-home-pineapple-hand3d-${VOICE_CLIPS[step]}.mp3`;
}

export function voiceUrl(step: number): string {
  return `${voicePath(step)}?r=${VOICE_REVISION}`;
}
