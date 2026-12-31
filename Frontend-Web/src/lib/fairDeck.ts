/**
 * Embaralhamento verificável (proprietário, 07/12/2026).
 *
 * O navegador refaz, com a semente revelada no fim da mão, a mesma conta do
 * servidor (`Motor-Rust/src/provably_fair.rs` e `API-Axum/src/fair_deal.rs`):
 * HMAC-SHA256 + Fisher-Yates, com amostragem por rejeição. Depois confere o
 * lacre, a própria semente, a ordem de distribuição e as cartas vistas.
 */
import type { FairReveal, FairState } from "@/api/types";

const SUITS = ["h", "d", "c", "s"] as const;
const RANKS = ["A", "K", "Q", "J", "T", "9", "8", "7", "6", "5", "4", "3", "2"] as const;
const SHORT_RANKS = RANKS.slice(0, 9);
/** Ordem das ruas na mesa: queima, flop, queima, turn, queima, river. */
const BOARD_PATTERN = ["b", "c", "c", "c", "b", "c", "b", "c"];
/** Semente mandada com essa folga antes da mão e ausente da mistura é falha. */
const SEED_GRACE_MS = 2_000;

/** Baralho antes de embaralhar, na ordem do motor (`create_deck`). */
export function initialDeck(kind: "full" | "short"): string[] {
  const ranks = kind === "short" ? SHORT_RANKS : RANKS;
  return SUITS.flatMap((suit) => ranks.map((rank) => `${rank}${suit}`));
}

export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/.test(hex)) throw new Error("hexadecimal inválido");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource)));
}

/** Mesmo embaralhamento do motor: igual item por item para a mesma semente. */
export async function fairShuffle<T>(items: T[], seed: Uint8Array, clientSeed: string, nonce: number): Promise<T[]> {
  const key = await crypto.subtle.importKey("raw", seed as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const encoder = new TextEncoder();
  const out = items.slice();
  let round = 0;
  for (let i = out.length - 1; i >= 1; i -= 1, round += 1) {
    const bound = i + 1;
    const limit = 2 ** 32 - (2 ** 32 % bound);
    let pick = -1;
    for (let attempt = 0; attempt < 64 && pick < 0; attempt += 1) {
      const message = attempt === 0 ? `${clientSeed}:${nonce}:${round}` : `${clientSeed}:${nonce}:${round}:${attempt}`;
      const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
      const raw = mac[0] * 2 ** 24 + mac[1] * 2 ** 16 + mac[2] * 2 ** 8 + mac[3];
      if (raw < limit) pick = raw % bound;
    }
    if (pick < 0) throw new Error("sorteio sem valor válido");
    [out[i], out[pick]] = [out[pick], out[i]];
  }
  return out;
}

export interface FairCheck {
  label: string;
  ok: boolean;
}

export interface FairResult {
  /** `ok`: tudo conferido. `partial`: conferido o que deu. `fail`: algo não bate. */
  status: "ok" | "partial" | "fail";
  hash: string;
  checks: FairCheck[];
  /** Dados para conferir de novo depois, em «Minhas mãos». */
  input: FairHandInput;
}

export interface FairHandInput {
  hash: string;
  reveal: FairReveal;
  /** O lacre apareceu como «próxima mão» antes de a mão começar? */
  seenBefore: boolean;
  myId: string | null;
  /** Semente que este navegador mandou para o lacre e há quantos ms antes da mão. */
  mySeed: { seed: string; leadMs: number } | null;
  /** Quem recebeu cartas, com o assento, no começo da mão. */
  dealt: { id: string; seat: number }[];
  /** `false`: abri a mesa com a mão já encerrada, e quem saiu não aparece em `dealt`. */
  dealtComplete?: boolean;
  /** Minhas cartas no primeiro estado da mão (antes de qualquer troca). */
  myInitial: string[] | null;
  /** Todas as cartas que passaram pela minha mão. */
  myHeld: string[];
  board: string[];
  /** Cartas de outros jogadores mostradas no fim da mão. */
  shown: { id: string; cards: string[] }[];
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((card) => b.includes(card));

/** Confere uma mão encerrada. Não usa nada do servidor além do que foi revelado. */
export async function verifyFairHand(input: FairHandInput): Promise<FairResult> {
  const checks: FairCheck[] = [];
  const { reveal } = input;
  let partial = false;

  let hashOk = false;
  try {
    hashOk = (await sha256Hex(hexToBytes(reveal.seed))) === input.hash;
  } catch {
    hashOk = false;
  }
  checks.push({ label: "A semente revelada bate com o lacre", ok: hashOk });
  if (input.seenBefore) checks.push({ label: "O lacre apareceu antes da mão começar", ok: true });
  else partial = true;

  const mix = reveal.client_seed === "" ? [] : reveal.client_seed.split("|");
  // Sem a lista inteira, vale a ordem da primeira volta do registro, conferida com os assentos que vi.
  if (input.dealtComplete === false) partial = true;
  const dealt = input.dealtComplete === false ? dealtFromLog(reveal.deal_log, input.dealt) : input.dealt;
  const dealtIds = dealt.map((p) => p.id);
  checks.push({
    label: "A mistura só tem sementes de quem recebeu cartas",
    ok: mix.every((entry) => dealtIds.includes(entry.split(":")[0] ?? "")),
  });
  // Quem não recebeu cartas não entra na mistura, mesmo tendo mandado a semente.
  if (input.mySeed && input.myId && dealtIds.includes(input.myId)) {
    const included = mix.includes(`${input.myId}:${input.mySeed.seed}`);
    if (included) checks.push({ label: "A sua semente entrou na mistura", ok: true });
    else if (input.mySeed.leadMs >= SEED_GRACE_MS) checks.push({ label: "A sua semente entrou na mistura", ok: false });
    else partial = true;
  } else {
    partial = true;
  }

  let deck: string[] = [];
  try {
    deck = await fairShuffle(initialDeck(reveal.deck), hexToBytes(reveal.seed), reveal.client_seed, reveal.nonce);
  } catch {
    deck = [];
  }
  const log = reveal.deal_log;
  const orderOk = deck.length > 0 && log.length <= deck.length && checkDealOrder(log, dealt);
  checks.push({ label: "As cartas saíram do topo do baralho, na ordem da regra", ok: orderOk });

  const cardsOf = (id: string, kinds: string[]) =>
    log.flatMap((code, k) => (kinds.some((kind) => code === `${kind}:${id}`) ? [deck[k]] : []));
  if (input.myId && input.myHeld.length > 0) {
    const mine = cardsOf(input.myId, ["h", "d"]);
    const initialOk = input.myInitial ? sameSet(input.myInitial, cardsOf(input.myId, ["h"])) : true;
    checks.push({
      label: "As suas cartas são as do baralho",
      ok: initialOk && input.myHeld.every((card) => mine.includes(card)),
    });
  }
  const board = log.flatMap((code, k) => (code === "c" ? [deck[k]] : []));
  checks.push({
    label: "As cartas da mesa são as do baralho",
    ok: board.length === input.board.length && board.every((card, i) => card === input.board[i]),
  });
  if (input.shown.length > 0) {
    checks.push({
      label: "As cartas mostradas são as do baralho",
      ok: input.shown.every((p) => p.cards.every((card) => cardsOf(p.id, ["h", "d"]).includes(card))),
    });
  }

  const status = checks.some((c) => !c.ok) ? "fail" : partial ? "partial" : "ok";
  return { status, hash: input.hash, checks, input };
}

/**
 * Quem recebeu cartas segundo o registro, na ordem dele. Se dois assentos que
 * vi aparecem fora da ordem, devolve vazio, e a conferência da ordem falha.
 */
function dealtFromLog(log: string[], known: { id: string; seat: number }[]): { id: string; seat: number }[] {
  const ids = [...new Set(log.filter((code) => code.startsWith("h:")).map((code) => code.slice(2)))];
  const seats = ids.flatMap((id) => known.find((p) => p.id === id)?.seat ?? []);
  if (seats.some((seat, i) => i > 0 && seat < seats[i - 1])) return [];
  return ids.map((id, seat) => ({ id, seat }));
}

/**
 * Regra do motor: as fechadas saem uma por vez, do menor assento ao maior,
 * em voltas completas; depois só queima, mesa e trocas, com uma queima antes
 * de cada rua.
 */
export function checkDealOrder(log: string[], dealt: { id: string; seat: number }[]): boolean {
  const order = [...dealt].sort((a, b) => a.seat - b.seat).map((p) => p.id);
  if (order.length < 2) return false;
  let k = 0;
  while (k < log.length && log[k].startsWith("h:")) {
    if (log[k] !== `h:${order[k % order.length]}`) return false;
    k += 1;
  }
  if (k === 0 || k % order.length !== 0) return false;
  const streets: string[] = [];
  for (; k < log.length; k += 1) {
    const code = log[k];
    if (code === "b" || code === "c") streets.push(code);
    else if (!(code.startsWith("d:") && order.includes(code.slice(2)))) return false;
  }
  return [0, 4, 6, 8].includes(streets.length) && streets.every((code, i) => code === BOARD_PATTERN[i]);
}

interface StatePlayer {
  id: string;
  seat: number;
  cards?: string[];
}

interface HandWatch {
  hash: string;
  startedAt: number;
  seenBefore: boolean;
  dealt: { id: string; seat: number }[];
  dealtComplete: boolean;
  myInitial: string[] | null;
  myHeld: Set<string>;
}

const MAX_REMEMBERED = 24;

type SeedStore = Pick<Storage, "getItem" | "setItem">;
const SEED_STORE_KEY = "zt_fair_seeds";

function browserStore(): SeedStore | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null; // Navegador sem armazenamento: vale só a memória da página.
  }
}

function randomSeedHex(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

/**
 * Acompanha os estados da mesa: manda a semente para cada lacre novo, guarda o
 * que este navegador viu na mão e confere quando a semente é revelada.
 */
export class FairTracker {
  private seeds = new Map<string, { seed: string; sentAt: number }>();
  private seen = new Set<string>();
  private verified = new Set<string>();
  private hand: HandWatch | null = null;
  private readonly sendSeed: (commit: string, seed: string) => void;
  private readonly store: SeedStore | null;

  constructor(sendSeed: (commit: string, seed: string) => void, store: SeedStore | null = browserStore()) {
    this.sendSeed = sendSeed;
    this.store = store;
  }

  /**
   * Semente deste navegador para o lacre. O servidor só aceita a primeira de
   * cada jogador: página recarregada e outra aba precisam repetir a mesma.
   */
  private seedFor(commit: string, playerId: string, now: number): { seed: string; sentAt: number } {
    const key = `${playerId}:${commit}`;
    try {
      const saved = JSON.parse(this.store?.getItem(SEED_STORE_KEY) ?? "[]") as [string, string, number][];
      const mine = saved.find(([k]) => k === key);
      if (mine) return { seed: mine[1], sentAt: mine[2] };
      const seed = randomSeedHex();
      this.store?.setItem(SEED_STORE_KEY, JSON.stringify([...saved, [key, seed, now]].slice(-MAX_REMEMBERED)));
      return { seed, sentAt: now };
    } catch {
      return { seed: randomSeedHex(), sentAt: now };
    }
  }

  onState(
    msg: { fair?: FairState; players?: StatePlayer[]; community_cards?: string[]; is_finished?: boolean; stage?: string },
    myId: string | null,
  ): Promise<FairResult> | null {
    const fair = msg.fair;
    if (!fair) return null;
    const players = msg.players ?? [];
    const me = myId ? players.find((p) => p.id === myId) : undefined;
    const now = Date.now();

    if (fair.next_hash) {
      this.remember(this.seen, fair.next_hash);
      if (me && !this.seeds.has(fair.next_hash)) {
        const mine = this.seedFor(fair.next_hash, me.id, now);
        this.seeds.set(fair.next_hash, mine);
        if (this.seeds.size > MAX_REMEMBERED) this.seeds.delete(this.seeds.keys().next().value as string);
        this.sendSeed(fair.next_hash, mine.seed);
      }
    }

    const hash = fair.hash;
    if (!hash) return null;
    const myCards = me?.cards ?? [];
    if (!this.hand || this.hand.hash !== hash) {
      const atStart = !msg.is_finished && (msg.stage ?? "") === "preflop" && (msg.community_cards ?? []).length === 0;
      this.hand = {
        hash,
        startedAt: now,
        seenBefore: this.seen.has(hash) && atStart,
        dealt: players.map((p) => ({ id: p.id, seat: p.seat })),
        // Durante a mão, ninguém sai da lista; no fim, quem saiu some dela.
        dealtComplete: !msg.is_finished,
        myInitial: atStart && myCards.length > 0 ? [...myCards] : null,
        myHeld: new Set(myCards),
      };
    } else {
      myCards.forEach((card) => this.hand?.myHeld.add(card));
    }

    const reveal = fair.reveal;
    if (!msg.is_finished || !reveal || this.verified.has(hash)) return null;
    this.remember(this.verified, hash);
    const hand = this.hand;
    const sent = this.seeds.get(hash);
    return verifyFairHand({
      hash,
      reveal,
      seenBefore: hand.seenBefore,
      myId,
      mySeed: sent ? { seed: sent.seed, leadMs: hand.startedAt - sent.sentAt } : null,
      dealt: hand.dealt,
      dealtComplete: hand.dealtComplete,
      myInitial: hand.myInitial,
      myHeld: [...hand.myHeld],
      board: msg.community_cards ?? [],
      shown: players
        .filter((p) => p.id !== myId && (p.cards ?? []).length > 0)
        .map((p) => ({ id: p.id, cards: p.cards ?? [] })),
    });
  }

  private remember(set: Set<string>, value: string): void {
    set.add(value);
    if (set.size > MAX_REMEMBERED) set.delete(set.values().next().value as string);
  }
}
