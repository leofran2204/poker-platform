import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { PlayerWsData, PotWsData, ShowdownEntry, TableProfilesResponse } from "@/api/types";
import { buzz, playTableSound, setSoundEnabled, soundEnabled } from "@/lib/tableSounds";
import { parseCard, seatPosition, suitSymbol } from "@/lib/cards";
import { handNamePt, streetLabel } from "@/lib/gameLabels";
import { formatTableAmount } from "@/lib/money";
import { placeOnRay, type Box, type Obstacle } from "@/lib/betPlacement";
import { railShape, seatRing, type RingPoint } from "@/lib/tableRail";
import { DISCARD_MUCK_MS, DISCARD_OPEN_MS, freshRiverDiscards } from "@/lib/riverDiscard";
import { EXTRA_SECONDS, TURN_SECONDS, turnClock, turnTabTitle } from "@/lib/turnClock";
import { PlayerProfilePanel, SELO_SHORT } from "./PlayerProfilePanel";
import { PlayingCard } from "./PlayingCard";
import { TableRail } from "./TableRail";

export { HAND_NAME_PT, handNamePt } from "@/lib/gameLabels";

interface Props {
  players: PlayerWsData[];
  communityCards: string[];
  stage: string;
  pots: PotWsData[];
  localPlayerId?: string | null;
  /** Já reservou o lugar e espera a próxima mão. */
  joining?: boolean;
  availableActions: string[];
  onAction: (action: string, amount?: number) => void;
  bettingStructure?: string | null;
  /** Brazilian Pineapple: o jogador da vez troca ou mantém (flop, turn e river) antes de apostar. */
  drawing?: boolean;
  /** Brazilian Pineapple: descarte obrigatório do river em andamento. */
  discarding?: boolean;
  /** Vitrine (home): só a mesa, sem cabeçalho, barra de ações nem som. */
  showcase?: boolean;
  /** Como escrever valores na mesa (padrão: reais a partir de centavos). */
  formatAmount?: (value: number) => string;
  ante?: number;
  antePaid?: number;
  antePlayerId?: string | null;
  raiseAmount: number;
  onRaiseChange: (v: number) => void;
  callAmount: number;
  minimumWager: number;
  maximumWager: number;
  winners?: string[];
  turnLeft?: number | null;
  /** Tempo extra do jogador (5 s por jogada), usado depois do tempo normal. */
  reserveLeft?: number;
  /** Relógio de quem está na vez (qualquer assento): vira o anel em volta do avatar. */
  seatClock?: { left: number; reserve: number } | null;
  /** Tempo normal de cada jogada, em segundos (BUSINESS_RULES 10.2). */
  turnSeconds?: number;
  showdown?: ShowdownEntry[];
  /** Ritual do crupiê: embaralhando + distribuindo carta por carta. */
  dealing?: boolean;
  maxPlayers?: number;
  /** Índice a partir do qual o board anima (flop 0; turn/river só a carta nova). */
  boardStaggerFrom?: number;
  /** Perfis de quem está sentado: selo embaixo do assento e painel com os números ao clicar. */
  profiles?: TableProfilesResponse | null;
}

/** Espera antes de fechar o painel do perfil quando o mouse sai, para dar tempo de chegar nele. */
const PROFILE_CLOSE_MS = 300;

const winnersKeyEarly = (winners: string[]) => winners.join("+");

// Cor do avatar pelo nome (02/12/2026): a mesma pessoa tem sempre a mesma cor na mesa.
const AVATAR_COLORS = ["#4f8a6a", "#2f7d74", "#8a3d4c", "#3f5f8f", "#6f4b8a", "#a3762f", "#56646e", "#a2583d"];
function avatarColor(name: string): string {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

// Pote como numa mesa ao vivo (03/12/2026): três pilhas de cores diferentes. A altura cresce com o
// pote em relação às fichas de cada jogador na mão, então vale igual para cash, torneio e curso.
const POT_CHIP_COLORS = ["red", "blue", "black"] as const;
function potStackHeights(amount: number, chipsPerPlayer: number): number[] {
  const ratio = chipsPerPlayer > 0 ? amount / chipsPerPlayer : 0;
  const tallest = Math.min(7, Math.max(2, 2 + Math.round(1.5 * Math.log2(1 + 8 * ratio))));
  return [tallest - 1, tallest, Math.max(1, tallest - 2)];
}

/** Regra da modalidade desta mesa. No computador fica embaixo da mesa; no celular, no menu «Mais». */
export function pineappleRuleNote(bettingStructure: string | null | undefined): string | null {
  if (!bettingStructure?.startsWith("pineapple_draw")) return null;
  // v5 (08/12/2026): descarte aberto no turn e river sem troca; v4: descarte no river.
  const cardRounds = bettingStructure === "pineapple_draw_v6" || bettingStructure === "pineapple_draw_v7";
  const betLimitText = bettingStructure === "pineapple_draw_v7" ? "No Limit: aposte até todas as suas fichas" : "Todas as rodadas: aumento limitado ao pote antes do call";
  if (cardRounds) return `Sem ante · Flop: primeiro todos trocam uma carta ou mantêm as três, um por vez; depois as apostas · Turn: todos trocam ou mantêm, depois todos descartam uma, aberta, e só então as apostas · River como no Hold'em, sem troca · ${betLimitText}`;
  return bettingStructure === "pineapple_draw_v5"
    ? `Sem ante · Na sua vez no flop e no turn, troque uma carta ou mantenha as três · No turn, depois da troca, descarte uma · Só então aposte · River como no Hold'em, sem troca · Dá para desistir sem trocar · ${betLimitText}`
    : `Sem ante · Na sua vez no flop, no turn e no river, troque uma carta ou mantenha as três · No river, depois da troca, descarte uma · Só então aposte · Dá para desistir sem trocar · ${betLimitText}`;
}

export function PokerTable({
  players,
  communityCards,
  stage,
  pots,
  localPlayerId,
  joining = false,
  availableActions,
  onAction,
  bettingStructure,
  drawing = false,
  discarding = false,
  showcase = false,
  formatAmount,
  ante = 0,
  antePaid = 0,
  antePlayerId,
  raiseAmount,
  onRaiseChange,
  callAmount,
  minimumWager,
  maximumWager,
  winners = [],
  turnLeft = null,
  reserveLeft = 0,
  seatClock = null,
  turnSeconds = TURN_SECONDS,
  showdown = [],
  dealing = false,
  maxPlayers = 9,
  boardStaggerFrom = 0,
  profiles = null,
}: Props) {
  // Na mesa os valores aparecem sem «R$» (02/12/2026): mais fáceis de ler e sem repetir a moeda.
  const money = formatAmount ?? formatTableAmount;
  const pineapple = bettingStructure?.startsWith("pineapple_draw") ?? false;
  // v5 (08/12/2026): descarte aberto no turn e river sem troca; v4: descarte no river.
  // v6 (14/12/2026): troca e descarte em rodadas completas, um por vez, antes das apostas.
  // v6 e v7: rodadas de troca e de descarte antes das apostas. A v7 (20/12/2026) é No Limit; até a v6, aumento limitado ao pote.
  const cardRounds = bettingStructure === "pineapple_draw_v6" || bettingStructure === "pineapple_draw_v7";
  const discardStreet = cardRounds || bettingStructure === "pineapple_draw_v5" ? "turn" : "river";
  const wager = raiseAmount;
  const streetBase = pineapple ? (players.find(p => p.id === localPlayerId)?.bet ?? 0) + callAmount : 0;
  const potTotal = pots.reduce((s, p) => s + p.amount, 0);

  // Painel do perfil (07/12/2026): abre com um clique no oponente; fecha quando o mouse
  // sai do assento e do painel, com toque fora, com Esc ou quando chega a vez do herói.
  const [profileOpen, setProfileOpen] = useState<{ id: string; anchor: DOMRect } | null>(null);
  const profileCloseTimer = useRef<number | null>(null);
  const cancelProfileClose = () => {
    if (profileCloseTimer.current !== null) window.clearTimeout(profileCloseTimer.current);
    profileCloseTimer.current = null;
  };
  const scheduleProfileClose = (event: React.PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    cancelProfileClose();
    profileCloseTimer.current = window.setTimeout(() => setProfileOpen(null), PROFILE_CLOSE_MS);
  };
  const toggleProfile = (id: string, seat: HTMLElement) => {
    cancelProfileClose();
    // O painel abre embaixo do selo, que fica fora da caixa do assento.
    const box = seat.getBoundingClientRect();
    const below = seat.querySelector(".zt-seat-below")?.getBoundingClientRect();
    const anchor = below
      ? new DOMRect(box.left, box.top, box.width, Math.max(box.bottom, below.bottom) - box.top)
      : box;
    setProfileOpen((open) => (open?.id === id ? null : { id, anchor }));
  };
  const myTurn = availableActions.length > 0;
  const [profileTurnSeen, setProfileTurnSeen] = useState(myTurn);
  if (profileTurnSeen !== myTurn) {
    setProfileTurnSeen(myTurn);
    if (myTurn) setProfileOpen(null);
  }
  useEffect(() => {
    if (!profileOpen) return;
    const close = () => setProfileOpen(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest(".zt-profile-panel") || target?.closest(`[data-profile-id="${profileOpen.id}"]`)) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [profileOpen]);
  useEffect(() => () => cancelProfileClose(), []);
  const openProfile = profileOpen ? profiles?.players[profileOpen.id] : undefined;
  const openProfilePlayer = profileOpen ? players.find((p) => p.id === profileOpen.id) : undefined;
  const shownPots = pots.map((p) => p.amount).filter((amount) => amount > 0);
  // Fichas de cada jogador na mão, em média (pilha + aposta + parte do pote): régua das pilhas do pote.
  const chipsPerPlayer = players.length ? (players.reduce((s, p) => s + p.chips + p.bet, 0) + potTotal) / players.length : 0;
  const clampWager = (amount: number) => {
    const withMinimum = Math.max(minimumWager || 0, amount);
    return maximumWager > 0 ? Math.min(maximumWager, withMinimum) : withMinimum;
  };
  const wagerPresets = [
    { label: "½ pote", amount: clampWager(streetBase + Math.round(potTotal / 2)) },
    { label: "⅔ pote", amount: clampWager(streetBase + Math.round((potTotal * 2) / 3)) },
    { label: pineapple ? "Máximo" : "Pote", amount: pineapple ? maximumWager : clampWager(potTotal) },
  ].filter((preset, index, all) => all.findIndex((item) => item.amount === preset.amount) === index);
  const showdownCards = new Set(showdown.flatMap((entry) => entry.cards));
  // Só as cartas do jogo vencedor saltam: cartas dos entries de quem ganhou.
  // (Antes brilhava toda carta revelada, o que diluía o vencedor.)
  const winnerEntries = showdown.filter((entry) => winners.includes(entry.player_id));
  const winningCards = new Set(winnerEntries.flatMap((entry) => entry.cards));
  const glowCards = winningCards.size > 0 ? winningCards : showdownCards;
  // Suspense do showdown: mostra tudo normal e após ~1s acende as 5 do jogo
  // vencedor com glow forte, escurecendo o resto. Vale p/ cash/MTT, PM/Real.
  const showdownKey =
    winners.length > 0 && winningCards.size > 0
      ? `${winners.join("+")}:${[...winningCards].sort().join(",")}`
      : "";
  const [revealStrong, setRevealStrong] = useState(false);
  useEffect(() => {
    if (!showdownKey) {
      setRevealStrong(false);
      return;
    }
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      setRevealStrong(true);
      return;
    }
    const id = window.setTimeout(() => setRevealStrong(true), 2000);
    return () => window.clearTimeout(id);
  }, [showdownKey]);
  const strongWin = revealStrong && winningCards.size > 0;
  const winWrap = (c: string) => {
    if (!glowCards.has(c)) return strongWin ? "zt-dim" : undefined;
    if (!strongWin) return "zt-win-pop";
    return "zt-win-pop zt-win-card";
  };
  const winnerNames = winners.map(
    (id) =>
      showdown.find((entry) => entry.player_id === id)?.player_name ??
      players.find((p) => p.id === id)?.name ??
      id,
  );
  const winningHand = showdown.find((entry) => winners.includes(entry.player_id))?.hand_name
    ?? showdown[0]?.hand_name
    ?? null;
  const normalizedActions = availableActions.map((action) => action.toLowerCase());
  // Brazilian Pineapple: na minha vez, antes de apostar, escolho manter ou
  // trocar uma carta (flop, turn e river) e, no river, depois disso, a carta
  // que descarto; também posso desistir sem trocar.
  const canDraw = normalizedActions.includes("keep");
  const canDiscard = normalizedActions.includes("discard");
  const myCards = players.find((p) => p.id === localPlayerId)?.cards ?? [];
  const [swapPick, setSwapPick] = useState<number | null>(null);
  // A escolha da troca não passa para o descarte do river: cada passo começa vazio.
  useEffect(() => {
    setSwapPick(null);
  }, [canDraw, canDiscard]);
  const wagerAction = normalizedActions.includes("bet")
    ? "bet"
    : normalizedActions.includes("raise")
      ? "raise"
      : null;
  const canAllIn = normalizedActions.some(
    (action) => action === "allin" || action === "all-in",
  );
  // Ordem de distribuição a partir do dealer (SB primeiro, como no ao vivo).
  const orderFromDealer = (() => {
    const seated = [...players].sort((a, b) => a.seat - b.seat);
    const dealerIdx = Math.max(
      0,
      seated.findIndex((p) => p.is_dealer),
    );
    const order = new Map<string, number>();
    seated.forEach((p, i) => {
      // SB recebe primeiro: distância à frente do dealer (dealer = último).
      order.set(p.id, (i - dealerIdx - 1 + seated.length * 2) % seated.length);
    });
    return order;
  })();
  // Quantidade de cartas por jogador (espelha a minha mão p/ os versos).
  const holeCount =
    players.find((p) => p.id === localPlayerId)?.cards.length ??
    Math.max(0, ...players.map((p) => p.cards.length));
  const heroSeat = players.find((p) => p.id === localPlayerId)?.seat ?? null;
  const cap = Math.max(maxPlayers, ...players.map((p) => p.seat + 1), 2);
  // Mesa de clube (02/12/2026): o jogador fica apoiado na borda, como os braços de quem joga
  // ao vivo, e o feltro fica para as apostas, as cartas comunitárias e os potes. Os lugares
  // são espaçados por igual na borda medida (lib/tableRail.ts), com o herói embaixo.
  const tableRef = useRef<HTMLDivElement>(null);
  const [geom, setGeom] = useState<{ width: number; height: number; rail: number; mobile: boolean; ring: RingPoint[] } | null>(null);
  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!table) return;
    const read = () => {
      const style = getComputedStyle(table);
      const rail = parseFloat(style.borderTopWidth) || 0;
      const width = table.offsetWidth;
      const height = table.offsetHeight;
      if (!width || !height) return;
      const mobile = typeof window.matchMedia === "function" && window.matchMedia("(max-width: 639px)").matches;
      const ring = seatRing(railShape(width, height, rail, style.borderTopLeftRadius || "0"), cap);
      setGeom((current) =>
        current && current.width === width && current.height === height && current.rail === rail && current.mobile === mobile && current.ring.length === ring.length
          ? current
          : { width, height, rail, mobile, ring },
      );
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(table);
    return () => observer.disconnect();
  }, [cap]);
  /** Centro do avatar do jogador (em % da área do feltro) e o ponto da borda onde ele se apoia. */
  const seatAt = (seat: number): { top: number; left: number; rail: { x: number; y: number; nx: number; ny: number } | null } => {
    if (!geom || !geom.ring.length) return { ...seatPosition(seat, heroSeat, cap), rail: null };
    const v = (((seat - (heroSeat ?? 0)) % cap) + cap) % cap;
    const p = geom.ring[v] ?? geom.ring[0];
    const fw = geom.width - 2 * geom.rail;
    const fh = geom.height - 2 * geom.rail;
    // O avatar fica na linha do meio da borda e a placa pende para baixo (02/12/2026). No celular,
    // os das laterais saem um pouco, para as cartas comunitárias caberem entre eles, e os de baixo
    // entram um pouco, para a placa não passar da margem da mesa.
    const out = geom.mobile ? (p.ny > 0.6 ? -4 : 4) + 8 * Math.abs(p.nx) : 2;
    const x = p.x - geom.rail;
    const y = p.y - geom.rail;
    return {
      top: Math.round(((y + p.ny * out) / fh) * 10000) / 100,
      left: Math.round(((x + p.nx * out) / fw) * 10000) / 100,
      rail: { x, y, nx: p.nx, ny: p.ny },
    };
  };
  const dealerPos = (() => {
    const dealer = players.find((p) => p.is_dealer);
    if (!dealer) return { top: 12, left: 50 };
    return seatAt(dealer.seat);
  })();
  const blindIds = (() => {
    const seated = [...players].sort((a, b) => a.seat - b.seat);
    const dealerIdx = seated.findIndex((p) => p.is_dealer);
    if (dealerIdx < 0 || seated.length < 2) return { sb: null as string | null, bb: null as string | null };
    if (seated.length === 2) {
      return { sb: seated[dealerIdx].id, bb: seated[(dealerIdx + 1) % 2].id };
    }
    return {
      sb: seated[(dealerIdx + 1) % seated.length].id,
      bb: seated[(dealerIdx + 2) % seated.length].id,
    };
  })();
  const holeSize = holeCount >= 3 ? "sm" : "md";
  // Brazilian Pineapple: no river cada um descarta na sua vez; até lá, as
  // cartas fechadas de quem ainda não descartou continuam sendo três.
  const hiddenCount = (p: PlayerWsData) => (pineapple ? (p.river_discard ? 2 : 3) : holeCount);

  /* ── Ação antecipada: o jogador escolhe antes da vez e a mesa executa quando ela chega ── */
  type PreAction = "check_fold" | "check" | "call";
  const [preAction, setPreAction] = useState<{ kind: PreAction; call: number } | null>(null);
  const me = players.find((p) => p.id === localPlayerId);
  // A troca (ou o descarte) vem antes da aposta na mesma vez: a ação
  // antecipada só é aplicada quando chegam as opções de aposta.
  const betting = !canDraw && !canDiscard
    && normalizedActions.some((a) => a === "fold" || a === "check" || a === "call");
  const waitingInHand =
    availableActions.length === 0 && !!me && !me.folded && me.cards.length > 0
    && ["preflop", "flop", "turn", "river"].includes(stage) && winners.length === 0;
  // Quanto falta para o jogador igualar a maior aposta da rodada (estimativa enquanto espera).
  const pendingCall = Math.max(0, Math.max(0, ...players.map((p) => p.bet)) - (me?.bet ?? 0));
  useEffect(() => {
    if (!preAction) return;
    // A escolha vale só para esta rodada de apostas e só enquanto o jogador segue na mão.
    if (!me || me.folded || winners.length > 0) {
      setPreAction(null);
      return;
    }
    if (!betting) return;
    const canCheck = normalizedActions.includes("check");
    if (preAction.kind === "check_fold") onAction(canCheck ? "check" : "fold");
    else if (preAction.kind === "check" && canCheck) onAction("check");
    // "Pagar" só vale pelo valor que o jogador viu; se alguém aumentou, ele decide de novo.
    else if (preAction.kind === "call" && normalizedActions.includes("call") && callAmount === preAction.call) onAction("call");
    setPreAction(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [betting, winnersKeyEarly(winners), me?.folded]);
  useEffect(() => {
    // Nova street ou nova mão: a ação antecipada não passa adiante.
    setPreAction(null);
  }, [stage, communityCards.length]);

  /* ── Atalhos de teclado na vez do jogador ── */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (availableActions.length === 0) return;
      const key = event.key.toLowerCase();
      if (canDraw || canDiscard) {
        if (["1", "2", "3"].includes(key) && Number(key) <= myCards.length) setSwapPick(Number(key) - 1);
        else if (key === "m" && canDraw) onAction("keep", 0);
        else if (key === "f" && normalizedActions.includes("fold")) onAction("fold");
        else if (key === "enter" && swapPick !== null) onAction(canDiscard ? "discard" : "swap", swapPick);
        else return;
        event.preventDefault();
        return;
      }
      if (key === "f" && normalizedActions.includes("fold")) onAction("fold");
      else if (key === "c" && normalizedActions.includes("check")) onAction("check");
      else if (key === "c" && normalizedActions.includes("call")) onAction("call");
      else if (key === "a" && wagerAction && Number.isInteger(wager) && wager >= minimumWager && wager <= maximumWager) onAction(wagerAction, wager);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /* ── Mesa viva: fichas em movimento e sons, deduzidos da mudança de estado ── */
  type Flight = { id: string; from: { top: number; left: number }; to: { top: number; left: number }; gold?: boolean };
  const [flights, setFlights] = useState<Flight[]>([]);
  const [sound, setSound] = useState(soundEnabled);
  const previous = useRef<{ bets: Map<string, number>; pot: number; board: number; myTurn: boolean; winners: string; cards: number } | null>(null);
  const POT_SPOT = { top: 41, left: 44 };
  const betSpot = (layout: { top: number; left: number }) => ({
    top: layout.top + (50 - layout.top) * 0.42,
    // Assentos do meio (em cima e embaixo): as fichas ficam ao lado das cartas.
    left: Math.abs(layout.left - 50) < 5 ? (layout.top < 45 ? 62 : 38) : layout.left + (50 - layout.left) * 0.36,
  });
  // As fichas ficam logo depois da linha dourada, na frente do dono (lib/betPlacement.ts).
  const [measuredBets, setMeasuredBets] = useState<Record<string, { top: number; left: number }>>({});
  const measuredRef = useRef(measuredBets);
  const measuredPotRef = useRef<{ top: number; left: number } | null>(null);
  measuredRef.current = measuredBets;
  const betLayoutKey = players.map((p) => `${p.id}:${p.seat}:${p.bet}:${p.folded ? 1 : 0}:${p.cards.length}`).join("|")
    + `#${profiles ? 1 : 0}#${communityCards.length}#${pots.length}#${potTotal > 0 ? 1 : 0}#${heroSeat ?? ""}#${cap}#${geom ? `${geom.width}x${geom.height}` : "-"}`;
  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!table || !geom) return;
    const measure = () => {
      const frame = table.getBoundingClientRect();
      // Nas vitrines a mesa vem reduzida por escala (ShowcaseFrame): as medidas da tela voltam
      // para o tamanho de projeto antes de virar porcentagem.
      const scale = table.offsetWidth ? frame.width / table.offsetWidth : 1;
      const ox = frame.left + table.clientLeft * scale;
      const oy = frame.top + table.clientTop * scale;
      const width = table.clientWidth;
      const height = table.clientHeight;
      if (!width || !height || !scale) return;
      const boxOf = (el: Element): Box => {
        const r = el.getBoundingClientRect();
        return { x: (r.left - ox) / scale, y: (r.top - oy) / scale, w: r.width / scale, h: r.height / scale };
      };
      // Peso: encostar num nome custa mais que encostar nas cartas, no pote ou em outra ficha.
      const weighted = (selector: string, weight: number): Obstacle[] =>
        [...table.querySelectorAll(selector)]
          .map(boxOf)
          .filter((b) => b.w > 0 && b.h > 0)
          .map((b) => ({ ...b, weight }));
      const obstacles = [
        ...weighted(".zt-seat-plate", 4),
        ...weighted(".zt-seat-cards, .zt-seat-below", 2),
        ...weighted(".zt-pots, .zt-board", 2),
      ];
      const pot = table.querySelector(".zt-pots");
      const potBox = pot ? boxOf(pot) : null;
      const target = potBox && potBox.w > 0 ? { x: potBox.x + potBox.w / 2, y: potBox.y + potBox.h / 2 } : { x: width / 2, y: height / 2 };
      measuredPotRef.current = { top: Math.round((target.y / height) * 1000) / 10, left: Math.round((target.x / width) * 1000) / 10 };
      // A borda de fora da ficha encosta logo depois da linha dourada de dentro (::after da mesa).
      const start = geom.rail / 2 + (geom.mobile ? 16 : 22);
      const next: Record<string, { top: number; left: number }> = {};
      for (const p of players) {
        if (p.bet <= 0) continue;
        const rail = seatAt(p.seat).rail;
        if (!rail) continue;
        const el = table.querySelector<HTMLElement>(`[data-bet-id="${CSS.escape(p.id)}"]`);
        const size = { w: el?.offsetWidth || 72, h: el?.offsetHeight || 24 };
        const spot = placeOnRay({ x: rail.x, y: rail.y }, { x: -rail.nx, y: -rail.ny }, size, obstacles, start, Math.min(width, height) / 2);
        obstacles.push({ x: spot.x - size.w / 2, y: spot.y - size.h / 2, w: size.w, h: size.h });
        next[p.id] = { top: Math.round((spot.y / height) * 1000) / 10, left: Math.round((spot.x / width) * 1000) / 10 };
      }
      setMeasuredBets((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
    };
    measure();
    const again = window.setTimeout(measure, 450);
    // Quadro que muda de tamanho (fichas, status, cartas abertas) também pede nova medida.
    let pending = 0;
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            window.clearTimeout(pending);
            pending = window.setTimeout(measure, 120);
          });
    table.querySelectorAll(".zt-seat, .zt-seat-plate, .zt-pots, .zt-board").forEach((el) => observer?.observe(el));
    return () => {
      window.clearTimeout(again);
      window.clearTimeout(pending);
      observer?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a chave resume o que muda a posição das fichas
  }, [betLayoutKey]);
  const potSpotOf = () => measuredPotRef.current ?? POT_SPOT;
  const spotOf = (p: { id: string; seat: number }) => measuredRef.current[p.id] ?? betSpot(seatAt(p.seat));
  // Descarte aberto (river na v4, turn na v5): a carta fica virada para cima na frente do
  // jogador por 2 s e depois vai fechada para o muck, ao lado do pote.
  const MUCK_SPOT = { top: 44, left: 57 };
  const discardSpot = (layout: { top: number; left: number }) => {
    const bet = betSpot(layout);
    // Assentos do meio: do lado oposto às fichas; laterais: logo acima delas.
    return Math.abs(layout.left - 50) < 5
      ? { top: bet.top + (layout.top > 50 ? 4 : 0), left: 100 - bet.left }
      : { top: bet.top - 8, left: bet.left };
  };
  type DiscardShow = { id: string; playerId: string; code: string; muck: boolean };
  const [discardShows, setDiscardShows] = useState<DiscardShow[]>([]);
  const seenDiscards = useRef(new Map<string, string>());
  const discardKey = players.map((p) => `${p.id}:${p.river_discard ?? ""}`).join("|");
  useEffect(() => {
    const fresh = freshRiverDiscards(seenDiscards.current, players).map((d) => ({
      ...d,
      id: `d-${d.playerId}-${d.code}-${Date.now()}`,
      muck: false,
    }));
    if (fresh.length === 0) return;
    if (!showcase) playTableSound("flip");
    setDiscardShows((current) => [...current, ...fresh]);
    const ids = new Set(fresh.map((d) => d.id));
    window.setTimeout(
      () => setDiscardShows((current) => current.map((d) => (ids.has(d.id) ? { ...d, muck: true } : d))),
      DISCARD_OPEN_MS,
    );
    window.setTimeout(
      () => setDiscardShows((current) => current.filter((d) => !ids.has(d.id))),
      DISCARD_OPEN_MS + DISCARD_MUCK_MS,
    );
    // A chave resume os descartes de todos: o efeito roda quando um muda de fato.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [discardKey]);
  const betsKey = players.map((p) => `${p.id}:${p.bet}`).join("|");
  const winnersKey = winners.join("+");
  const myCardCount = myCards.length;
  useEffect(() => {
    const now = {
      bets: new Map(players.map((p) => [p.id, p.bet])),
      pot: potTotal,
      board: communityCards.length,
      myTurn,
      winners: winnersKey,
      cards: myCardCount,
    };
    const before = previous.current;
    previous.current = now;
    if (!before) return;
    const launched: Flight[] = [];
    const stamp = Date.now();
    for (const p of players) {
      const was = before.bets.get(p.id) ?? 0;
      const layout = seatAt(p.seat);
      if (p.bet > was) {
        // Aposta: as fichas saem do jogador e param na frente dele.
        launched.push({ id: `b-${p.id}-${stamp}`, from: layout, to: spotOf(p) });
      } else if (was > 0 && p.bet === 0 && now.pot >= before.pot) {
        // Rodada fechada: as apostas são recolhidas para o pote.
        launched.push({ id: `c-${p.id}-${stamp}`, from: spotOf(p), to: potSpotOf() });
      }
    }
    if (winnersKey && winnersKey !== before.winners) {
      for (const id of winners) {
        const winner = players.find((p) => p.id === id);
        if (winner) launched.push({ id: `w-${id}-${stamp}`, from: potSpotOf(), to: seatAt(winner.seat), gold: true });
      }
    }
    if (launched.length > 0) {
      setFlights((current) => [...current, ...launched]);
      if (!showcase) playTableSound(launched.length > 1 || launched[0].gold ? "chips" : "chip");
      const ids = new Set(launched.map((flight) => flight.id));
      window.setTimeout(() => setFlights((current) => current.filter((flight) => !ids.has(flight.id))), 750);
    }
    if (showcase) return;
    if (now.board > before.board) playTableSound("flip");
    if (now.cards > before.cards && before.cards === 0) playTableSound("deal");
    if (now.myTurn && !before.myTurn) {
      playTableSound("pop");
      buzz();
    }
    // As dependências são chaves de valor: o efeito roda quando o estado muda de fato.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [betsKey, potTotal, communityCards.length, myTurn, winnersKey, myCardCount]);
  // Mão em andamento: adversários que não desistiram aparecem com as cartas fechadas.
  const inHand = ["preflop", "flop", "turn", "river"].includes(stage) && winners.length === 0;

  const clock =
    turnLeft === null ? null : turnClock(turnLeft, reserveLeft, drawing ? "draw" : discarding ? "discard" : "bet");

  // Tempo extra: som curto e vibração quando os 5 s começam a correr.
  const extraTime = !showcase && clock?.extraTime === true;
  useEffect(() => {
    if (!extraTime) return;
    playTableSound("alert");
    buzz();
  }, [extraTime]);

  // Na vez do jogador, o título da aba pisca "Sua vez!" (volta ao original fora da vez).
  const heroTurn = myTurn && !showcase;
  useEffect(() => {
    if (!heroTurn || typeof document === "undefined") return;
    const original = document.title;
    let tick = 0;
    document.title = turnTabTitle(original, true, tick);
    const blink = window.setInterval(() => {
      tick += 1;
      document.title = turnTabTitle(original, true, tick);
    }, 1000);
    return () => {
      window.clearInterval(blink);
      document.title = original;
    };
  }, [heroTurn]);

  const activeName = players.find((p) => p.is_active)?.name;
  const cardRoundNote = drawing && !canDraw
    ? (cardRounds ? `Rodada de troca: vez de ${activeName ?? "o jogador da vez"}.` : `${activeName ?? "O jogador da vez"} decide a troca antes de apostar.`)
    : discarding && !canDiscard
      ? (cardRounds ? `Rodada de descarte aberto: vez de ${activeName ?? "o jogador da vez"}.` : `${activeName ?? "O jogador da vez"} descarta uma carta antes de apostar.`)
      : null;
  const anteNote = ante > 0
    ? `Ante do BB ${money(ante)} · pago ${money(antePaid)} por ${players.find((p) => p.id === antePlayerId)?.name ?? "big blind"}`
    : null;
  const winnerNote = winners.length > 0
    ? `${winnerNames.join(" + ")} ${winners.length > 1 ? "venceram" : "venceu"} ${showdown.length > 0 ? `com ${handNamePt(winningHand)}` : "(todos foldaram)"}`
    : null;
  // Celular (31/12/2026): os avisos da mão dividem uma linha de altura fixa em cima da mesa.
  // Em caixas separadas, cada um empurrava a mesa e escondia as cartas do jogador atrás da barra.
  const liveNote = dealing ? "Embaralhando e distribuindo…" : winnerNote ?? cardRoundNote ?? anteNote;

  return (
    <div className={showcase ? undefined : "zt-live"}>
      {!showcase && dealing && (
        <div
          className="zt-deal-banner max-sm:hidden mb-3 rounded-sm border-2 border-gold-bright bg-gold/15 px-4 py-2 text-center text-sm font-bold text-gold-bright"
          role="status"
        >
          Embaralhando o baralho e distribuindo as cartas…
        </div>
      )}
      {!showcase && winners.length > 0 && (
        <div
          className="zt-winner-banner max-sm:hidden mb-3 rounded-sm border-2 border-gold-bright bg-gold/15 px-4 py-2 text-center text-sm font-bold text-gold-bright"
          role="status"
        >
          {winnerNote}
        </div>
      )}
      <div className={showcase ? "hidden" : "zt-live-status mb-3 flex items-center justify-between text-sm"}>
        {/* Sem «Mesa ao vivo» (02/12/2026): o jogador sabe que está jogando. */}
        <span className="flex items-center gap-2 font-semibold text-gold-bright">
          <button
            type="button"
            className="zt-sound-toggle"
            aria-pressed={sound}
            aria-label={sound ? "Desligar o som da mesa" : "Ligar o som da mesa"}
            title={sound ? "Som ligado" : "Som desligado"}
            onClick={() => {
              setSoundEnabled(!sound);
              setSound(!sound);
              if (!sound) playTableSound("pop");
            }}
          >
            {sound ? "🔊" : "🔇"}
          </button>
        </span>
        {/* A street não aparece (02/12/2026): o jogador vê pelas cartas na mesa, e o rótulo só
            tomava espaço. Fica escrita só para leitor de tela. */}
        <span className="sr-only">Street: {streetLabel(stage)}</span>
        <span className="zt-live-note sm:hidden" role="status">{liveNote}</span>
        {clock && (
          <span
            className={`shrink-0 text-base font-bold tabular-nums ${clock.urgent ? "text-red-300" : "text-gold-soft"}`}
            aria-label={clock.aria}
          >
            {clock.text}
          </span>
        )}
      </div>

      <div className="zt-felt-table" ref={tableRef}>
        <TableRail />
        <span className="zt-felt-logo" aria-hidden="true" />
        {/* Center: pot + board */}
        <div className="zt-table-center">
          {/* Pote (03/12/2026): três pilhas de fichas com o valor logo acima, sem texto. Com side pot,
              cada pote vira um monte igual, lado a lado, o principal primeiro. Sem pote, o lugar fica
              reservado e invisível, para as cartas comunitárias não pularem. */}
          <div className={potTotal === 0 ? "invisible zt-pots" : "zt-pots"}>
            {(shownPots.length > 0 ? shownPots : [0]).map((amount, i) => (
              <div key={`pot-${i}`} className="zt-pot">
                <span className="sr-only">{shownPots.length > 1 ? (i === 0 ? "Pote principal" : `Side pot ${i}`) : "Pote"}</span>
                <motion.span
                  key={amount}
                  className="zt-pot-value"
                  initial={{ scale: 1.22, color: "#fff3c4" }}
                  animate={{ scale: 1, color: "#ecd99a" }}
                  transition={{ duration: 0.35 }}
                >
                  {money(amount)}
                </motion.span>
                <span className="zt-pot-chips" aria-hidden="true">
                  {potStackHeights(amount, chipsPerPlayer).map((height, k) => (
                    <span key={k} className={`zt-pot-stack ${POT_CHIP_COLORS[k]}`} style={{ ["--n" as string]: height }}>
                      {Array.from({ length: height }, (_, j) => (
                        <i key={j} style={{ ["--k" as string]: j }} />
                      ))}
                    </span>
                  ))}
                </span>
              </div>
            ))}
          </div>
          <div className="zt-board flex gap-1.5">
            {/* Sem cartas na mesa, o feltro fica limpo (02/12/2026): só avisa quando falta jogador. */}
            {communityCards.length === 0 ? (
              players.filter((p) => p.is_sitting !== false).length < 2 ? (
                <span className="text-[13px] font-semibold text-white">Precisa de 2 na mesa</span>
              ) : null
            ) : (
              communityCards.map((c, i) => (
                <motion.span
                  key={`${c}-${i}`}
                  initial={{ opacity: 0, y: -26, rotateY: 90, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, rotateY: 0, scale: 1 }}
                  transition={{ delay: Math.max(0, i - boardStaggerFrom) * 0.18, duration: 0.38, ease: [0.16, 1, 0.3, 1] }}
                  style={{ display: "inline-block", transformPerspective: 600 }}
                >
                  <span className={winWrap(c)}>
                    <PlayingCard code={c} size="lg" highlight={glowCards.has(c)} />
                  </span>
                </motion.span>
              ))
            )}
          </div>
        </div>

        {/* Fichas apostadas na rodada: sobre o feltro, entre o jogador e o pote */}
        <AnimatePresence>
          {players.map((p) => {
            if (p.bet <= 0) return null;
            const spot = measuredBets[p.id] ?? betSpot(seatAt(p.seat));
            return (
              <motion.div
                key={`bet-${p.id}`}
                data-bet-id={p.id}
                className="zt-bet-spot"
                style={{ top: `${spot.top}%`, left: `${spot.left}%` }}
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.7 }}
                transition={{ duration: 0.22, delay: 0.25 }}
                aria-label={`Aposta de ${p.name}: ${money(p.bet)}`}
              >
                <span className="zt-chip-stack" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <motion.span key={p.bet} className="zt-bet-amount" initial={{ scale: 1.2 }} animate={{ scale: 1 }}>
                  {money(p.bet)}
                </motion.span>
              </motion.div>
            );
          })}
        </AnimatePresence>

        {/* Descarte do river: aberto por 2 s na frente do jogador, depois fechado para o muck */}
        <AnimatePresence>
          {discardShows.map((d) => {
            const owner = players.find((p) => p.id === d.playerId);
            if (!owner) return null;
            const layout = seatAt(owner.seat);
            const spot = d.muck ? MUCK_SPOT : discardSpot(layout);
            const parsed = parseCard(d.code);
            const label = parsed ? `${parsed.rank}${suitSymbol(parsed.suit)}` : d.code;
            return (
              <motion.div
                key={d.id}
                className={`zt-discard-reveal${d.muck ? " muck" : ""}`}
                role="status"
                aria-label={`${owner.name} descartou ${label}`}
                initial={{ x: "-50%", y: "-50%", top: `${layout.top}%`, left: `${layout.left}%`, opacity: 0, scale: 0.7 }}
                animate={{ x: "-50%", y: "-50%", top: `${spot.top}%`, left: `${spot.left}%`, opacity: d.muck ? 0.75 : 1, scale: d.muck ? 0.6 : 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: d.muck ? DISCARD_MUCK_MS / 1000 : 0.4, ease: [0.16, 1, 0.3, 1] }}
              >
                <PlayingCard code={d.code} faceDown={d.muck} size="sm" />
                {!d.muck && <span className="zt-discard-reveal-label">Descarte</span>}
              </motion.div>
            );
          })}
        </AnimatePresence>

        {/* Fichas em movimento: aposta, recolhimento para o pote e pote para o vencedor */}
        {flights.map((flight) => (
          <motion.span
            key={flight.id}
            className={`zt-chip-flight ${flight.gold ? "gold" : ""}`}
            aria-hidden="true"
            initial={{ top: `${flight.from.top}%`, left: `${flight.from.left}%`, opacity: 0.2, scale: 0.8 }}
            animate={{ top: `${flight.to.top}%`, left: `${flight.to.left}%`, opacity: 1, scale: 1 }}
            transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
          >
            <i />
            <i />
            <i />
          </motion.span>
        ))}

        {/* Lugar vazio (02/12/2026): um círculo claro do tamanho do avatar mantém a roda inteira. */}
        {!showcase &&
          Array.from({ length: cap }, (_, seat) => seat)
            .filter((seat) => !players.some((p) => p.seat === seat))
            .map((seat) => {
              const layout = seatAt(seat);
              return (
                <div
                  key={`empty-${seat}`}
                  className="zt-seat zt-seat-ft"
                  style={{ top: `${layout.top}%`, left: `${layout.left}%` }}
                >
                  <div className="zt-seat-plate empty">Vazio</div>
                </div>
              );
            })}

        {/* Seats */}
        {players.map((p) => {
          const layout = seatAt(p.seat);
          const isLocal = p.id === localPlayerId;
          // Marca do servidor (conta `is_bot`); o nome só vale com servidor antigo.
          const isHouseBot = p.is_bot ?? /^bot_\d{3}$/.test(p.name);
          const isWinner = winners.includes(p.id);
          const sittingOut = p.is_sitting === false;
          const profile = isLocal ? undefined : profiles?.players[p.id];
          const selo = profile?.selo ?? null;
          const classes = [
            "zt-seat-plate",
            p.is_active ? "active" : "",
            p.folded === true ? "folded" : "",
            sittingOut ? "folded" : "",
            isWinner ? "winner" : "",
            isLocal ? "local" : "",
          ]
            .filter(Boolean)
            .join(" ");
          const dealDx = `${((dealerPos.left - layout.left) * 6).toFixed(0)}px`;
          const dealDy = `${((dealerPos.top - layout.top) * 4).toFixed(0)}px`;
          const blindTag = blindIds.sb === p.id ? "SB" : blindIds.bb === p.id ? "BB" : null;
          // Layout das mesas (20/11/2026): as cartas saem de trás do avatar, em cima dele;
          // as do herói em leque, mostrando o canto; as dos adversários, pequenas e sobrepostas.
          const fanAngle = (i: number) => (isLocal ? (i - (p.cards.length - 1) / 2) * 6 : 0);
          const status = sittingOut
            ? "Sit-out"
            : isWinner
              ? "Vencedor"
              : typeof p.draw_count === "number" && ["flop", "turn", "river"].includes(stage)
                ? p.draw_count === 0
                  ? "Manteve"
                  : `Trocou ${p.draw_count}`
                : null;
          // Relógio de quem está na vez, no anel do avatar: tempo normal e, depois, o tempo
          // extra (anel vermelho, com "TEMPO EXTRA" e a contagem dos 5 s embaixo da placa).
          const timer =
            p.is_active && seatClock && inHand
              ? seatClock.left > 0
                ? { pct: Math.min(100, (seatClock.left / turnSeconds) * 100), extra: false, secs: seatClock.left }
                : { pct: Math.min(100, (seatClock.reserve / EXTRA_SECONDS) * 100), extra: true, secs: seatClock.reserve }
              : null;
          const cards = (
            <>
              {p.cards.length > 0 && (
                <div className={`zt-seat-cards ${isLocal ? "hero-fan" : "open-hand"}`}>
                  <AnimatePresence mode="popLayout" initial={false}>
                    {p.cards.map((c, i) => (
                      // A chave é a própria carta: na troca a antiga sai e a nova entra
                      // virando; no descarte a carta sai e as outras duas se aproximam.
                      <motion.span
                        key={`${p.id}-${c}`}
                        layout
                        initial={{ opacity: 0, y: 22, rotateY: 90 }}
                        animate={{ opacity: 1, y: Math.abs(fanAngle(i)) / 2, rotateY: 0, rotate: fanAngle(i) }}
                        exit={{ opacity: 0, y: -26, scale: 0.7, rotate: 12 }}
                        transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
                        style={{ display: "inline-block", transformPerspective: 600 }}
                      >
                        <span className={winWrap(c)}>
                          <PlayingCard code={c} size={isLocal ? "lg" : holeSize} highlight={glowCards.has(c)} />
                        </span>
                      </motion.span>
                    ))}
                  </AnimatePresence>
                </div>
              )}
              {!dealing && !isLocal && p.cards.length === 0 && inHand && !p.folded && p.is_sitting !== false && holeCount > 0 && (
                <div className="zt-seat-cards hidden-hand" aria-label={`${p.name} tem ${hiddenCount(p)} cartas fechadas`}>
                  <AnimatePresence mode="popLayout" initial={false}>
                    {Array.from({ length: hiddenCount(p) }).map((_, i) => (
                      <motion.span
                        key={`${p.id}-hidden-${i}`}
                        layout
                        exit={{ opacity: 0, y: -22, scale: 0.7 }}
                        transition={{ duration: 0.3 }}
                        style={{ display: "inline-block" }}
                      >
                        <PlayingCard faceDown size="sm" />
                      </motion.span>
                    ))}
                  </AnimatePresence>
                </div>
              )}
              {dealing && p.cards.length === 0 && !p.folded && p.is_sitting !== false && holeCount > 0 && (
                <div className="zt-seat-cards dealing" aria-label="Cartas sendo distribuídas">
                  {Array.from({ length: holeCount }).map((_, i) => (
                    <span
                      key={`${p.id}-back-${i}`}
                      className="zt-deal"
                      style={{
                        animationDelay: `${(orderFromDealer.get(p.id) ?? 0) * 140 + i * 90}ms`,
                        ["--deal-dx" as string]: dealDx,
                        ["--deal-dy" as string]: dealDy,
                      }}
                    >
                      <PlayingCard faceDown size={holeSize} />
                    </span>
                  ))}
                </div>
              )}
            </>
          );

          return (
            <div
              key={p.id}
              className={`zt-seat zt-seat-ft${profile ? " has-profile" : ""}`}
              style={{ top: `${layout.top}%`, left: `${layout.left}%` }}
              {...(profile && {
                "data-profile-id": p.id,
                role: "button",
                tabIndex: 0,
                "aria-label": `Ver o perfil de ${p.name}`,
                "aria-expanded": profileOpen?.id === p.id,
                onClick: (event: React.MouseEvent<HTMLDivElement>) => toggleProfile(p.id, event.currentTarget),
                onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
                  if (event.key !== "Enter" && event.key !== " ") return;
                  event.preventDefault();
                  toggleProfile(p.id, event.currentTarget);
                },
                onPointerEnter: cancelProfileClose,
                onPointerLeave: (event: React.PointerEvent) => {
                  if (profileOpen?.id === p.id) scheduleProfileClose(event);
                },
              })}
            >
              {cards}
              <div className={classes}>
                <span className="zt-avatar-wrap">
                  <span
                    className="zt-avatar"
                    aria-hidden="true"
                    style={isLocal ? undefined : { ["--zt-av" as string]: avatarColor(p.name) }}
                  >
                    {isHouseBot ? "🤖" : p.name.slice(0, 1).toUpperCase()}
                  </span>
                  {timer && (
                    <span
                      className={`zt-seat-timer${timer.extra ? " extra" : ""}${!timer.extra && timer.secs <= 5 ? " urgent" : ""}`}
                      role="timer"
                      aria-label={`${p.name}: ${timer.secs} segundos${timer.extra ? " de tempo extra" : " para agir"}`}
                    >
                      <svg viewBox="0 0 40 40" aria-hidden="true">
                        <circle className="track" cx="20" cy="20" r="18" />
                        <circle
                          className="left"
                          cx="20"
                          cy="20"
                          r="18"
                          pathLength={100}
                          style={{ strokeDashoffset: Math.round((100 - timer.pct) * 10) / 10 }}
                        />
                      </svg>
                    </span>
                  )}
                  {p.is_dealer && (
                    <span className="zt-dealer-button" title="Botão do dealer" aria-label="Dealer">
                      D
                    </span>
                  )}
                  {blindTag && <span className="zt-blind-tag">{blindTag}</span>}
                </span>
                <span className="zt-seat-info">
                  <span className="zt-seat-name" title={isHouseBot ? "Bot da casa — garante ação na mesa" : p.name}>
                    {p.name}
                    {isLocal && !/^você(\s|$)/i.test(p.name) && <span className="zt-seat-you"> · você</span>}
                  </span>
                  <span className="zt-seat-chips">{money(p.chips)}</span>
                </span>
              </div>
              {(timer?.extra || status || selo) && (
                <div className="zt-seat-below">
                  {selo && (
                    <span
                      className={`zt-seat-selo${profile?.selo_provisional ? " provisional" : ""}`}
                      title={profile?.selo_provisional ? `${selo.label} (provisório)` : selo.label}
                    >
                      <span className="full">{selo.label}</span>
                      <span className="short">{SELO_SHORT[selo.id]}</span>
                    </span>
                  )}
                  {timer?.extra && <span className="zt-seat-extra">TEMPO EXTRA {timer.secs}s</span>}
                  {status && <span className={`zt-seat-status ${isWinner ? "winner" : ""}`}>{status}</span>}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {profileOpen && openProfile && openProfilePlayer && (
        <PlayerProfilePanel
          name={openProfilePlayer.name}
          profile={openProfile}
          tournament={profiles?.game_type === "tournament"}
          anchor={profileOpen.anchor}
          onPointerEnter={cancelProfileClose}
          onPointerLeave={scheduleProfileClose}
        />
      )}

      {!showcase && pineapple && <p className="text-center text-xs text-felt-200 mt-3 max-sm:hidden">{pineappleRuleNote(bettingStructure)}</p>}
      {!showcase && cardRoundNote && <p className="text-center text-xs font-semibold text-gold-soft max-sm:hidden" role="status">{cardRoundNote}</p>}
      {!showcase && anteNote && <p className="text-center text-xs text-felt-200 max-sm:hidden">{anteNote}</p>}
      <div className={showcase ? "hidden" : `zt-action-bar${pineapple ? " zt-action-bar--draw" : ""}`}>
        {canDraw || canDiscard ? (
          <div className="zt-draw flex flex-wrap items-end gap-3" aria-label={canDiscard ? `Descarte do ${discardStreet}` : "Troca antes da aposta"}>
            <div>
              <p className="text-xs font-semibold text-felt-200 sm:hidden">
                {canDiscard ? "Descarte: escolha a carta que sai, aberta." : "Troque uma carta ou mantenha as três."}
                {callAmount > 0 && ` A pagar: ${money(callAmount)}.`}
              </p>
              <p className="text-xs font-semibold text-felt-200 max-sm:hidden">
                {cardRounds
                  ? canDiscard
                    ? "Rodada de descarte aberto: escolha a carta que sai, aberta para a mesa. As apostas abrem quando todos descartarem."
                    : stage === discardStreet
                      ? "Rodada de troca do turn: troque uma carta ou mantenha as três. Depois vem a rodada de descarte aberto e só então as apostas."
                      : "Rodada de troca: troque uma carta ou mantenha as três. As apostas abrem quando todos decidirem."
                  : canDiscard
                  ? `Agora o descarte do ${discardStreet}: escolha a carta que sai; depois você aposta com duas.`
                  : stage === discardStreet
                    ? `Sua vez no ${discardStreet}: troque uma carta ou mantenha as três; depois você descarta uma e aposta.`
                    : "Sua vez: escolha uma carta para trocar ou mantenha as três; depois você aposta."}
                {callAmount > 0 && ` A pagar: ${money(callAmount)}.`}
              </p>
              <div className="mt-1 flex gap-1.5">
                {myCards.map((code, index) => (
                  <button
                    key={`${code}-${index}`}
                    type="button"
                    className={`rounded-sm p-0.5 ${swapPick === index ? "ring-2 ring-gold-bright" : "ring-1 ring-transparent"}`}
                    aria-pressed={swapPick === index}
                    aria-label={`Selecionar carta ${index + 1} para ${canDiscard ? "descartar" : "trocar"}`}
                    onClick={() => setSwapPick(swapPick === index ? null : index)}
                  >
                    <PlayingCard code={code} size="md" />
                  </button>
                ))}
              </div>
            </div>
            {canDraw && (
              <button type="button" className="zt-btn-secondary" onClick={() => onAction("keep", 0)}>
                Manter as três
              </button>
            )}
            <button
              type="button"
              className="zt-btn-primary"
              disabled={swapPick === null}
              onClick={() => swapPick !== null && onAction(canDiscard ? "discard" : "swap", swapPick)}
            >
              {canDiscard ? "Descartar carta" : "Trocar carta"}
            </button>
            {normalizedActions.includes("fold") && (
              <button type="button" className="zt-btn-secondary" onClick={() => onAction("fold")}>
                Desistir
              </button>
            )}
          </div>
        ) : availableActions.length === 0 ? (
          waitingInHand ? (
            <div className="zt-preactions" role="group" aria-label="Ação antecipada">
              <span className="text-xs text-felt-300">
                Vez de {players.find((p) => p.is_active)?.name ?? "outro jogador"}. Deixe sua ação marcada:
              </span>
              {([
                ["check_fold", pendingCall > 0 ? "Desistir" : "Check ou desistir"],
                ...(pendingCall === 0 ? [["check", "Check"]] : []),
                ...(pendingCall > 0 ? [["call", `Pagar ${money(pendingCall)}`]] : []),
              ] as [PreAction, string][]).map(([kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  className={`zt-preaction ${preAction?.kind === kind ? "on" : ""}`}
                  aria-pressed={preAction?.kind === kind}
                  onClick={() => setPreAction(preAction?.kind === kind ? null : { kind, call: pendingCall })}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : (
          <span className="text-sm text-felt-400">
            {players.filter((p) => p.is_sitting !== false).length < 2
              ? "Aguardando ≥2 jogadores na mesa para começar a mão."
              : joining
                ? "Você já tem lugar e entra na próxima mão."
                : stage === "waiting" || stage === "finished" || winners.length > 0
                ? "Entre mãos."
                : players.find((p) => p.is_active)
                  ? `Vez de ${players.find((p) => p.is_active)?.name ?? "outro jogador"}.`
                  : communityCards.length === 0 && stage === "preflop"
                    ? "Distribuindo…"
                    : "Aguardando sua vez…"}
          </span>
          )
        ) : (
          <>
            {availableActions.map((raw) => {
              const a = raw.toLowerCase();
              if (a === "bet" || a === "raise" || a === "allin" || a === "all-in") return null;
              const label =
                a === "fold"
                  ? "Desistir"
                  : a === "check"
                    ? "Check"
                    : a === "call"
                      ? `Pagar ${money(callAmount)}`
                      : raw;
              const hint = a === "fold" ? "F" : a === "check" || a === "call" ? "C" : null;
              const danger = a === "fold";
              return (
                <button
                  key={raw}
                  type="button"
                  className={`zt-act ${danger ? "zt-btn-danger" : "zt-btn-secondary"}`}
                  onClick={() => onAction(a)}
                >
                  {label}
                  {hint && <kbd className="zt-key">{hint}</kbd>}
                </button>
              );
            })}
            {wagerAction && (
              <div className="zt-wager flex flex-wrap items-end gap-2">
                {/* Celular (02/12/2026): valor e atalhos numa linha, botões na outra (ver .zt-wager no CSS). */}
                <div className="zt-wager-size flex flex-wrap items-end gap-2">
                <label className="text-xs font-semibold text-felt-200">
                  <span className="zt-wager-label">Total na rodada</span>
                  <input
                    type="number"
                    min={(minimumWager || 0) / 100}
                    max={maximumWager ? maximumWager / 100 : undefined}
                    step={0.01}
                    className="zt-input mt-1 w-28"
                    value={(raiseAmount / 100).toFixed(2)}
                    onChange={(e) => {
                      const reais = Number(e.target.value);
                      onRaiseChange(Number.isFinite(reais) ? Math.round(reais * 100) : 0);
                    }}
                    aria-label="Valor da aposta em reais"
                  />
                </label>
                <div className="flex gap-1" aria-label="Atalhos de tamanho da aposta">
                  {wagerPresets.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      className="zt-tab flex-none whitespace-nowrap px-2! py-1! text-xs!"
                      onClick={() => onRaiseChange(preset.amount)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                </div>
                <button
                  type="button"
                  disabled={!Number.isInteger(wager) || wager < minimumWager || wager > maximumWager}
                  className="zt-act zt-btn-primary"
                  onClick={() => onAction(wagerAction, wager)}
                >
                  {wagerAction === "bet" ? `Apostar ${money(wager)}` : `Aumentar para ${money(wager)}`}
                  <kbd className="zt-key">A</kbd>
                </button>
              </div>
            )}
            {canAllIn && (
              <button
                type="button"
                className="zt-act zt-btn-secondary"
                onClick={() => onAction("allin", 0)}
              >
                All-in
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
