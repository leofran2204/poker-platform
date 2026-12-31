import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { getTable, getTableProfiles, leaveTable, sendPlayHeartbeat } from "@/api/client";
import type {
  PlayerWsData,
  PotWsData,
  ServerMessage,
  ShowdownEntry,
  TableProfilesResponse,
  TableResponse,
} from "@/api/types";
import { ACTION_NOT_SENT, TableSocket, type WsStatus } from "@/api/ws";
import { PokerTable, handNamePt, pineappleRuleNote } from "@/components/PokerTable";
import { BrandMark } from "@/components/BrandMark";
import { PlayingCard } from "@/components/PlayingCard";
import { HandJournal } from "@/components/HandJournal";
import { FairCheckList, fairStatusLabel } from "@/components/FairCheckList";
import {
  appendHand,
  loadHands,
  pushSnapshot,
  updateHandFair,
  type HandSnapshot,
  type JournalHand,
} from "@/lib/handJournal";
import { FairTracker, type FairResult } from "@/lib/fairDeck";
import { isAuthenticated } from "@/lib/auth";
import { houseBotNotice, tableNameLabel } from "@/lib/gameLabels";
import { formatTableAmount } from "@/lib/money";
import { TURN_SECONDS } from "@/lib/turnClock";
import { INTEGRITY_REPLY_HOURS, integrityReportHref } from "@/lib/integrityReport";
import { heartbeatSitOutNotice } from "@/lib/playHeartbeat";
import { Notice } from "@/components/Notice";
import { askConfirm } from "@/lib/confirm";

function connectionLabel(status: string): string {
  if (status === "connected") return "estável";
  if (status === "connecting") return "conectando";
  if (status === "reconnecting") return "reconectando";
  if (status === "error") return "com problema";
  if (status === "disconnected") return "desconectada";
  return status;
}

/** O selo muda devagar (janela de 1.000 mãos): 2 minutos bastam e poupam o limite da API. */
const PROFILE_REFRESH_MS = 120_000;

export function TablePage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  // Só assistir (`/table/:id?assistir=1`, 15/12/2026): sem lugar, sem ação, cartas fechadas escondidas.
  const [searchParams] = useSearchParams();
  const watching = searchParams.get("assistir") === "1";
  /** Acabou de sentar e a mão já corria: o servidor só o põe na mesa na próxima (31/12/2026). */
  const arrival = useLocation();
  const [joining, setJoining] = useState((arrival.state as { joined?: boolean } | null)?.joined === true);
  /** Quantas pessoas assistem à mesa agora (jogadores também veem). */
  const [spectators, setSpectators] = useState(0);
  const socketRef = useRef<TableSocket | null>(null);

  const [status, setStatus] = useState<WsStatus>("disconnected");
  const [statusDetail, setStatusDetail] = useState<string | null>(null);
  // A conexão só aparece quando cai (02/12/2026). Antes da primeira conexão o estado inicial
  // é "disconnected", e mostrar isso piscaria um aviso falso ao abrir a mesa.
  const [wasConnected, setWasConnected] = useState(false);
  const [localPlayerId, setLocalPlayerId] = useState<string | null>(null);
  const [players, setPlayers] = useState<PlayerWsData[]>([]);
  const [community, setCommunity] = useState<string[]>([]);
  const [stage, setStage] = useState("waiting");
  const [pots, setPots] = useState<PotWsData[]>([]);
  const [actions, setActions] = useState<string[]>([]);
  const [raiseAmount, setRaiseAmount] = useState(200);
  const [bettingStructure, setBettingStructure] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [ante, setAnte] = useState({ nominal: 0, paid: 0, playerId: null as string | null });
  const [callAmount, setCallAmount] = useState(0);
  const [minimumWager, setMinimumWager] = useState(0);
  const [maximumWager, setMaximumWager] = useState(0);
  const [deflatorMsg, setDeflatorMsg] = useState<string | null>(null);
  const [tableName, setTableName] = useState(id);
  /** Aviso «esta mesa tem bot da casa», uma vez por mesa na sessão (07/12/2026). */
  const [botNoticeClosed, setBotNoticeClosed] = useState(
    () => sessionStorage.getItem(`zt_bot_notice_${id}`) === "1",
  );
  const [moneyMode, setMoneyMode] = useState<string | null>(null);
  const [tournamentId, setTournamentId] = useState<string | null>(null);
  const [tableMeta, setTableMeta] = useState<TableResponse | null>(null);
  // Perfis de quem está sentado (07/12/2026): busca ao mudar quem senta e a cada 2 minutos.
  const [profiles, setProfiles] = useState<TableProfilesResponse | null>(null);
  const seatedKey = players
    .map((p) => p.id)
    .sort()
    .join(",");
  const botCount = players.filter((p) => p.is_bot).length;
  useEffect(() => {
    if (!id || !seatedKey) return;
    let alive = true;
    const load = () =>
      getTableProfiles(id)
        .then((response) => {
          if (alive) setProfiles(response);
        })
        .catch(() => {
          // Sem perfil (ainda não sentou, ou a API caiu): a mesa segue sem os selos.
        });
    load();
    const timer = window.setInterval(load, PROFILE_REFRESH_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [id, seatedKey]);
  const [playLimitNotice, setPlayLimitNotice] = useState<string | null>(null);
  const [sittingOut, setSittingOut] = useState(false);
  const [winners, setWinners] = useState<string[]>([]);
  const [showdown, setShowdown] = useState<ShowdownEntry[]>([]);
  // Resultado fixo até o jogador dispensar ou chegar o próximo showdown.
  const [lastResult, setLastResult] = useState<{
    key: number;
    names: string[];
    hand: string | null;
    entries: { name: string; hand: string | null; cards: string[] }[];
  } | null>(null);
  const [resultOpen, setResultOpen] = useState(false);
  const winnersRef = useRef<string[]>([]);
  // Suspense do showdown no painel: acende as 5 ~1s após o resultado fixar.
  const [panelStrong, setPanelStrong] = useState(false);
  useEffect(() => {
    setPanelStrong(false);
    if (!lastResult || !resultOpen) return;
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      setPanelStrong(true);
      return;
    }
    const id = window.setTimeout(() => setPanelStrong(true), 2000);
    return () => window.clearTimeout(id);
  }, [lastResult, resultOpen]);
  // Diário de mãos: snapshots da mão atual + modal de replay/download.
  const localIdRef = useRef<string | null>(null);
  const tableNameRef = useRef<string>(id);
  const snapsRef = useRef<HandSnapshot[]>([]);
  const handStartRef = useRef<number>(Date.now());
  const [journalOpen, setJournalOpen] = useState(false);
  const [replayHand, setReplayHand] = useState<JournalHand | null>(null);
  const [lastJournal, setLastJournal] = useState<JournalHand | null>(null);
  const [journalCount, setJournalCount] = useState(0);
  /** Embaralhamento verificável: lacre da mão e conferência feita neste navegador. */
  const fairRef = useRef<FairTracker | null>(null);
  const [fairView, setFairView] = useState<{ hash: string | null; result: FairResult | null }>({
    hash: null,
    result: null,
  });
  const [fairOpen, setFairOpen] = useState(false);
  /** Celular: menu «Mais», com o que não é preciso ver na hora de decidir (31/12/2026). */
  const [moreOpen, setMoreOpen] = useState(false);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMoreOpen(false);
      moreButtonRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [moreOpen]);
  const [turnLeft, setTurnLeft] = useState<number | null>(null);
  /** Tempo extra (5 s por jogada) que corre depois do tempo normal do turno. */
  const [reserveLeft, setReserveLeft] = useState(0);
  /** Relógio de quem está na vez (qualquer jogador), para a barra sob a placa. */
  const [seatClock, setSeatClock] = useState<{ left: number; reserve: number } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [boardStaggerFrom, setBoardStaggerFrom] = useState(0);
  const prevBoardLen = useRef(0);
  const turnActiveRef = useRef(false);
  // Ritual do crupiê: detecta mão nova (era finished, agora preflop sem board)
  // e mostra "embaralhando + distribuindo" com as cartas entrando por assento.
  const [dealing, setDealing] = useState(false);
  const finishedRef = useRef(false);
  const dealTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!id || !isAuthenticated()) return;

    const sock = new TableSocket(id, {
      onStatus: (s, detail) => {
        setStatus(s);
        setStatusDetail(detail ?? null);
        if (s === "connected") setWasConnected(true);
      },
      onMessage: (msg: ServerMessage) => {
        switch (msg.type) {
          case "welcome":
            setLocalPlayerId(msg.player_id);
            localIdRef.current = msg.player_id;
            setSpectators(msg.spectators ?? 0);
            {
              const stored = loadHands(id);
              setJournalCount(stored.length);
              if (stored[0]) setLastJournal(stored[0]);
            }
            break;
          case "table_state":
            {
              // Manda a semente para cada lacre novo e confere o baralho no fim da mão.
              // Quem assiste confere o baralho também, mas não manda semente (não tem lugar).
              fairRef.current ??= new FairTracker((commit, seed) => {
                if (!watching) socketRef.current?.send({ type: "fair_seed", commit, seed });
              });
              const pending = fairRef.current.onState(msg, localIdRef.current);
              const lacre = msg.fair?.hash ?? null;
              setFairView((prev) => (prev.hash === lacre ? prev : { hash: lacre, result: null }));
              if (pending) {
                void pending.then((result) => {
                  setFairView((prev) => (prev.hash === result.hash ? { ...prev, result } : prev));
                  updateHandFair(id, result);
                });
              }
            }
            setPlayers(msg.players ?? []);
            if ((msg.players ?? []).some((p: { id: string }) => p.id === localIdRef.current)) {
              setJoining(false);
              // Recarregar a página depois não pode repetir o recado.
              if (window.history.state?.usr?.joined) window.history.replaceState({ ...window.history.state, usr: null }, "");
            }
            setTournamentId(msg.tournament_id ?? null);
            {
              const board = msg.community_cards ?? [];
              const prev = prevBoardLen.current;
              if (board.length === 3 && prev < 3) setBoardStaggerFrom(0);
              else if (board.length === 4 && prev === 3) setBoardStaggerFrom(3);
              else if (board.length === 5 && prev === 4) setBoardStaggerFrom(4);
              else if (board.length === 0) setBoardStaggerFrom(0);
              prevBoardLen.current = board.length;
              setCommunity(board);
            }
            setStage(msg.stage ?? "waiting");
            // Mão nova = estava finished e agora voltou ao preflop sem board.
            {
              const fin = msg.is_finished ?? false;
              const freshDeal =
                finishedRef.current &&
                !fin &&
                (msg.community_cards ?? []).length === 0 &&
                (msg.stage ?? "") === "preflop";
              finishedRef.current = fin;
              if (freshDeal) {
                setDealing(true);
                if (dealTimer.current !== null) window.clearTimeout(dealTimer.current);
                dealTimer.current = window.setTimeout(() => setDealing(false), 2200);
                // Nova mão no diário: zera snapshots e marca o início.
                snapsRef.current = [];
                handStartRef.current = Date.now();
              }
            }
            setPots(msg.pots ?? []);
            setActions(msg.available_actions ?? []);
            setBettingStructure(msg.betting_structure ?? null);
            setDrawing(msg.drawing === true);
            setDiscarding(msg.discarding === true);
            setAnte({ nominal: msg.ante ?? 0, paid: msg.ante_paid ?? 0, playerId: msg.ante_player_id ?? null });
            setWinners(msg.winners ?? []);
            setShowdown(msg.showdown ?? []);
            // Fixou o resultado: chegou vencedor novo, abre o painel de leitura.
            {
              const w = msg.winners ?? [];
              const prev = winnersRef.current;
              winnersRef.current = w;
              if (w.length > 0 && prev.length === 0) {
                const sd = msg.showdown ?? [];
                const nameOf = (pid: string) =>
                  sd.find((e) => e.player_id === pid)?.player_name ??
                  (msg.players ?? []).find((p) => p.id === pid)?.name ??
                  pid;
                const winnerNames = w.map(nameOf);
                const winningHand =
                  sd.find((e) => w.includes(e.player_id))?.hand_name ??
                  sd[0]?.hand_name ??
                  null;
                const entries = sd.map((e) => ({
                  name: e.player_name ?? nameOf(e.player_id),
                  hand: e.hand_name ?? null,
                  cards: e.cards ?? [],
                }));
                setLastResult({
                  key: Date.now(),
                  names: winnerNames,
                  hand: winningHand,
                  entries,
                });
                setResultOpen(true);
                // Grava a mão no diário com os snapshots acumulados (só de quem joga).
                if (snapsRef.current.length > 0 && !watching) {
                  const me = (msg.players ?? []).find((p) => p.id === localIdRef.current);
                  const journal: JournalHand = {
                    key: Date.now(),
                    tableId: id,
                    tableName: tableNameRef.current,
                    startedAt: handStartRef.current,
                    endedAt: Date.now(),
                    heroName: me?.name ?? "você",
                    winners: winnerNames,
                    winningHand,
                    snapshots: snapsRef.current,
                    showdown: entries,
                    fairHash: msg.fair?.hash ?? undefined,
                  };
                  appendHand(journal);
                  setLastJournal(journal);
                  setJournalCount(loadHands(id).length);
                }
              }
            }
            setCallAmount(msg.call_amount ?? 0);
            setMinimumWager(msg.minimum_wager ?? 0);
            setMaximumWager(msg.maximum_wager ?? 0);
            // Snapshot para o diário/replay (só com minhas cartas na mesa).
            {
              const me = (msg.players ?? []).find((p) => p.id === localIdRef.current);
              const heroCards = me?.cards ?? [];
              const board = msg.community_cards ?? [];
              if (me && (heroCards.length > 0 || board.length > 0)) {
                const pot = (msg.pots ?? []).reduce((s, p) => s + (p.amount ?? 0), 0);
                snapsRef.current = pushSnapshot(snapsRef.current, {
                  street: msg.stage ?? "waiting",
                  board,
                  heroCards,
                  pot,
                  bets: (msg.players ?? []).map((p) => ({
                    name: p.name,
                    bet: p.bet ?? 0,
                    folded: p.folded ?? false,
                    chips: p.chips ?? 0,
                  })),
                  winners: msg.winners ?? [],
                });
              }
            }
            // Relógio do servidor: reconectar não ganha 15 s novos.
            setSeatClock(
              !msg.is_finished && (msg.players ?? []).some((p) => p.is_active) && typeof msg.time_bank === "number"
                ? { left: msg.time_bank, reserve: typeof msg.time_bank_reserve === "number" ? msg.time_bank_reserve : 0 }
                : null,
            );
            if ((msg.available_actions ?? []).length > 0) {
              turnActiveRef.current = true;
              const bank = typeof msg.time_bank === "number" ? msg.time_bank : TURN_SECONDS;
              setTurnLeft(bank);
              setReserveLeft(typeof msg.time_bank_reserve === "number" ? msg.time_bank_reserve : 0);
            } else if (turnActiveRef.current) {
              turnActiveRef.current = false;
              setTurnLeft(null);
              setReserveLeft(0);
            }
            setRaiseAmount((current) =>
              (msg.minimum_wager ?? 0) > 0
                ? Math.min(
                    msg.maximum_wager || Number.MAX_SAFE_INTEGER,
                    Math.max(current, msg.minimum_wager),
                  )
                : current,
            );
            {
              const meId = localIdRef.current;
              if (meId) {
                const me = (msg.players ?? []).find((p) => p.id === meId);
                if (me && typeof me.is_sitting === "boolean") {
                  setSittingOut(!me.is_sitting);
                }
              }
            }
            break;
          case "spectators":
            setSpectators(msg.count);
            break;
          case "table_info":
            setTableName(msg.name ? tableNameLabel(msg.name) : id);
            tableNameRef.current = msg.name || id;
            break;
          case "deflator_triggered":
            setDeflatorMsg(
              `Loss Deflator: ${msg.loser_name} recebeu ${formatTableAmount(msg.cashback_amount)} de volta.`,
            );
            break;
          case "error":
            setActionError(msg.message);
            setStatusDetail(msg.message);
            break;
          default:
            break;
        }
      },
    }, watching);
    socketRef.current = sock;
    void sock.connect();

    return () => {
      sock.disconnect();
      socketRef.current = null;
      if (dealTimer.current !== null) window.clearTimeout(dealTimer.current);
    };
  }, [id, watching]);

  useEffect(() => {
    // Assistir não conta tempo de jogo.
    if (moneyMode !== "real" || !isAuthenticated() || watching) return;
    let cancelled = false;
    let failures = 0;
    const heartbeat = async () => {
      try {
        const result = await sendPlayHeartbeat();
        failures = 0;
        if (!cancelled && result.limit_reached) {
          socketRef.current?.sendSitOut();
          setSittingOut(true);
          setPlayLimitNotice("Seu limite diário de tempo foi atingido. Você foi colocado em Sit-out; finalize a mão atual e saia da mesa.");
        }
      } catch (err) {
        failures += 1;
        const notice = heartbeatSitOutNotice(err, failures);
        if (!cancelled && notice) {
          socketRef.current?.sendSitOut();
          setSittingOut(true);
          setPlayLimitNotice(notice);
        }
      }
    };
    void heartbeat();
    const timer = window.setInterval(() => void heartbeat(), 30_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [moneyMode, watching]);

  useEffect(() => {
    if (!id || !isAuthenticated()) return;
    void getTable(id)
      .then((table) => {
        setMoneyMode(table.money_mode ?? null);
        setTableMeta(table);
      })
      .catch(() => setMoneyMode(null));
  }, [id]);

  // Regressiva de 1s: primeiro o tempo normal do turno, depois o tempo extra.
  // O servidor age pelo jogador quando os dois acabam.
  useEffect(() => {
    if (turnLeft === null) return;
    if (turnLeft <= 0 && reserveLeft <= 0) return;
    const t = window.setTimeout(() => {
      if (turnLeft > 0) setTurnLeft((v) => (v === null ? v : v - 1));
      else setReserveLeft((v) => Math.max(0, v - 1));
    }, 1000);
    return () => window.clearTimeout(t);
  }, [turnLeft, reserveLeft]);
  useEffect(() => {
    if (!seatClock || (seatClock.left <= 0 && seatClock.reserve <= 0)) return;
    const t = window.setTimeout(() => {
      setSeatClock((c) =>
        c && (c.left > 0 ? { ...c, left: c.left - 1 } : { ...c, reserve: Math.max(0, c.reserve - 1) }),
      );
    }, 1000);
    return () => window.clearTimeout(t);
  }, [seatClock]);

  function onAction(action: string, amount = 0) {
    setActionError(null);
    if (!socketRef.current?.sendAction(action, amount)) {
      setActionError(ACTION_NOT_SENT);
    }
  }

  async function handleLeave() {
    if (watching) {
      socketRef.current?.disconnect();
      navigate("/lobby");
      return;
    }
    const inHand = stage !== "waiting" && stage !== "finished";
    if (inHand) {
      const ok = await askConfirm({
        title: "Sair no meio da mão?",
        text: "Se você ainda estiver na mão, desiste dela agora, e o que já apostou fica no pote.",
        action: "Sair da mesa",
        cancel: "Continuar jogando",
        danger: true,
      });
      if (!ok) return;
    }
    try {
      await leaveTable(id);
    } catch {
      /* still leave UI */
    }
    socketRef.current?.disconnect();
    navigate("/lobby");
  }

  if (!isAuthenticated()) {
    return (
      <div className="zt-panel p-8 text-center">
        <p className="text-felt-300">Login necessário para {watching ? "assistir" : "jogar"}.</p>
        <Link to="/login" className="zt-btn-primary mt-4 inline-flex">
          Entrar
        </Link>
      </div>
    );
  }

  function toggleSitOut() {
    setMoreOpen(false);
    if (sittingOut) {
      socketRef.current?.sendSitIn();
      setSittingOut(false);
    } else {
      socketRef.current?.sendSitOut();
      setSittingOut(true);
    }
  }

  // As mesmas peças no cabeçalho do computador e no menu «Mais» do celular.
  const metaChips = (
    <>
      {moneyMode === "play" ? (
        <span className="zt-chip">Treino grátis</span>
      ) : moneyMode === "real" ? (
        <span className="zt-chip">Jogo Real</span>
      ) : null}
      {tableMeta?.max_players ? (
        <span className="zt-chip">{tableMeta.max_players}-max</span>
      ) : null}
      {spectators > 0 ? (
        <span className="zt-chip" title="Pessoas vendo a mesa sem jogar. Elas não veem as cartas fechadas.">
          👁 {spectators} assistindo
        </span>
      ) : null}
      {tableMeta?.small_blind != null && tableMeta?.big_blind != null ? (
        <span className="zt-chip tabular-nums">
          {formatTableAmount(tableMeta.small_blind)}/{formatTableAmount(tableMeta.big_blind)}
        </span>
      ) : null}
      {fairView.hash ? (
        fairView.result ? (
          <button
            type="button"
            className={`zt-chip zt-fair-chip is-${fairView.result.status}`}
            aria-expanded={fairOpen}
            onClick={() => setFairOpen((open) => !open)}
          >
            {fairStatusLabel(fairView.result.status)}
          </button>
        ) : (
          <span
            className="zt-chip zt-fair-chip"
            title={`Lacre desta mão: ${fairView.hash}. A semente abre no fim da mão, e o seu navegador confere.`}
          >
            🔒 Lacre {fairView.hash.slice(0, 8)}
          </span>
        )
      ) : null}
      {/* Denúncia de trapaça (17/12/2026): um chip, e não um quinto botão, para as
          ferramentas continuarem numa linha no celular. Leva a mesa e o lacre da mão. */}
      <Link
        to={integrityReportHref({ tableId: id, tableName, seal: fairView.hash })}
        className="zt-chip hover:underline"
        title={`Viu algo errado nesta mesa? Abra uma denúncia. Respondemos em até ${INTEGRITY_REPLY_HOURS} horas.`}
      >
        ⚑ Denunciar
      </Link>
    </>
  );
  const connectionChip = (
    <span aria-live="polite">
      {(status === "error" || (wasConnected && status !== "connected")) && (
        <span className={`zt-chip zt-conn ${status === "error" || status === "disconnected" ? "bad" : "warn"}`}>
          Conexão: {connectionLabel(status)}
          {statusDetail ? ` — ${statusDetail}` : ""}
        </span>
      )}
    </span>
  );
  const fairPanel = fairOpen && fairView.result ? (
    <div className="zt-panel mt-2 max-w-md p-3">
      <FairCheckList result={fairView.result} />
    </div>
  ) : null;
  const playTools = !watching && (
    <>
      <button
        type="button"
        className="zt-btn-secondary"
        onClick={() => {
          setReplayHand(lastJournal);
          setMoreOpen(false);
          setJournalOpen(true);
        }}
        disabled={!lastJournal}
        title={lastJournal ? "Rever a última mão" : "Jogue uma mão até o fim"}
      >
        ↺ Replay
      </button>
      <button
        type="button"
        className="zt-btn-secondary"
        onClick={() => {
          setReplayHand(null);
          setMoreOpen(false);
          setJournalOpen(true);
        }}
      >
        📥 Mãos{journalCount > 0 ? ` (${journalCount})` : ""}
      </button>
      <button
        type="button"
        className="zt-btn-secondary"
        onClick={toggleSitOut}
      >
        {sittingOut ? "Voltar a jogar" : "Sit-out"}
      </button>
    </>
  );
  const leaveButton = (
    <button
      type="button"
      className="zt-btn-secondary"
      aria-label={watching ? "Parar de assistir" : "Sair da mesa"}
      onClick={() => void handleLeave()}
    >
      {/* No celular fica só «Sair», para os quatro botões caberem numa linha. Um span só por
          fora: o botão é flex, e dois pedaços soltos ganhariam o espaço do gap entre eles. */}
      <span>
        Sair<span className="zt-tool-long"> da mesa</span>
      </span>
    </button>
  );
  const modeLabel = moneyMode === "play" ? "Treino grátis" : moneyMode === "real" ? "Jogo Real" : null;
  const blindsLabel =
    tableMeta?.small_blind != null && tableMeta?.big_blind != null
      ? `${formatTableAmount(tableMeta.small_blind)}/${formatTableAmount(tableMeta.big_blind)}`
      : null;
  const ruleNote = pineappleRuleNote(bettingStructure);

  return (
    <div className="zt-play space-y-4">
      {/* Computador: cabeçalho completo. */}
      <div className="flex flex-wrap items-center justify-between gap-3 max-sm:hidden">
        <div>
          <h1 className="text-2xl font-extrabold text-cream">{tableName}</h1>
          {/* Topo enxuto (02/12/2026): sem a linha da modalidade (o jogador escolheu a mesa no
              lobby) e sem «Conexão: estável». A conexão só aparece quando cai, numa etiqueta. */}
          <div className="zt-table-meta mt-1 flex flex-wrap gap-1">
            {metaChips}
            {connectionChip}
          </div>
          {fairPanel}
        </div>
        <div className="zt-table-tools flex flex-wrap gap-2">
          {playTools}
          {leaveButton}
        </div>
      </div>

      {/* Celular (31/12/2026): uma linha só, para a mesa inteira e os botões caberem na tela. */}
      <div className="zt-play-bar sm:hidden">
        <BrandMark size={32} />
        <div className="min-w-0 flex-1">
          <h1 className="zt-play-title">{tableName}</h1>
          <p className="zt-play-sub">{[modeLabel, blindsLabel].filter(Boolean).join(" · ")}</p>
        </div>
        {sittingOut && !watching && (
          <button type="button" className="zt-btn-primary" onClick={toggleSitOut}>
            Voltar
          </button>
        )}
        <button
          ref={moreButtonRef}
          type="button"
          className="zt-btn-secondary"
          aria-expanded={moreOpen}
          aria-controls="zt-play-more"
          onClick={() => setMoreOpen((open) => !open)}
        >
          Mais
        </button>
        {leaveButton}
        {moreOpen && (
          <>
            <button
              type="button"
              className="zt-play-backdrop"
              aria-label="Fechar o menu da mesa"
              tabIndex={-1}
              onClick={() => setMoreOpen(false)}
            />
            <div id="zt-play-more" className="zt-play-more">
              {playTools && <div className="zt-table-tools">{playTools}</div>}
              <div className="zt-table-meta flex flex-wrap gap-2">{metaChips}</div>
              {fairPanel}
              {ruleNote && <p className="text-xs leading-relaxed text-felt-200">{ruleNote}</p>}
            </div>
          </>
        )}
      </div>
      <div className="zt-table-meta zt-play-conn sm:hidden">
        {fairView.result?.status === "fail" && (
          <button type="button" className="zt-chip zt-fair-chip is-fail" onClick={() => { setFairOpen(true); setMoreOpen(true); }}>
            {fairStatusLabel("fail")}
          </button>
        )}
        {connectionChip}
      </div>

      {watching && (
        <div className="rounded-sm border-2 border-gold/60 bg-felt-850 px-4 py-3 text-sm text-cream" role="status">
          <strong>👁 Você está assistindo.</strong> As cartas fechadas só aparecem no showdown, de quem foi até o fim
          da mão.{" "}
          <Link to="/lobby" className="font-semibold underline">
            Sentar numa mesa
          </Link>
        </div>
      )}

      {actionError && (
        <Notice tone="error">
          {actionError}
          <button type="button" className="ml-3 text-xs underline" onClick={() => setActionError(null)}>
            fechar
          </button>
        </Notice>
      )}

      {tournamentId ? (
        <div className="rounded-sm border border-felt-700 bg-felt-950/60 px-3 py-2 text-xs text-felt-200">
          Mesa de torneio.{" "}
          <Link to={`/tournament/${tournamentId}`} className="font-semibold text-gold-soft underline">
            Rebuy, add-on e premiação na página do torneio
          </Link>
        </div>
      ) : null}

      {playLimitNotice && (
        <Notice tone="warn">
          {playLimitNotice} <Link to="/jogo-responsavel" className="font-semibold underline">Ver meus limites</Link>
        </Notice>
      )}

      {!botNoticeClosed && botCount > 0 && (
        <div className="rounded-sm border-2 border-gold/60 bg-felt-850 px-4 py-3 text-sm text-cream" role="status">
          <strong>{houseBotNotice(botCount).title}</strong>{" "}
          <span className="max-sm:hidden">{houseBotNotice(botCount).body} </span>
          <a href="/bots" target="_blank" rel="noopener" className="font-semibold underline">
            <span className="max-sm:hidden">Como funcionam os bots</span>
            <span className="sm:hidden">Saiba mais</span>
          </a>
          <button
            type="button"
            className="ml-3 text-xs underline max-sm:ml-1.5"
            onClick={() => {
              sessionStorage.setItem(`zt_bot_notice_${id}`, "1");
              setBotNoticeClosed(true);
            }}
          >
            entendi
          </button>
        </div>
      )}

      {deflatorMsg && (
        <div className="rounded-sm border-2 border-gold bg-felt-850 px-4 py-3 text-sm text-gold-soft">
          {deflatorMsg}
          <button
            type="button"
            className="ml-3 text-xs underline"
            onClick={() => setDeflatorMsg(null)}
          >
            fechar
          </button>
        </div>
      )}

      {lastResult && resultOpen && (
        <div
          key={lastResult.key}
          className="max-sm:hidden rounded-sm border-2 border-gold-bright bg-gold/15 px-4 py-3 text-sm"
          role="status"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-gold-bright">
              {lastResult.names.join(" + ")} {lastResult.names.length > 1 ? "venceram" : "venceu"}
              {lastResult.hand ? <> com {handNamePt(lastResult.hand)}</> : null}
            </span>
            <button
              type="button"
              className="text-xs underline text-gold-soft"
              onClick={() => setResultOpen(false)}
            >
              fechar
            </button>
          </div>
          {lastResult.entries.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-3">
              {lastResult.entries.map((entry) => (
                <div key={entry.name} className="flex items-center gap-1.5">
                  <span className="text-xs text-cream">
                    {entry.name}
                    {entry.hand ? ` (${handNamePt(entry.hand)})` : ""}
                  </span>
                  <span className="flex gap-0.5">
                    {entry.cards.map((c, i) => {
                      const isWin = lastResult.names.includes(entry.name);
                      const cls = !panelStrong
                        ? (isWin ? "zt-win-pop" : undefined)
                        : (isWin ? "zt-win-pop zt-win-card" : "zt-dim");
                      return (
                        <span key={`${entry.name}-${i}`} className={cls}>
                          <PlayingCard key={`${entry.name}-${i}`} code={c} size="sm" highlight={isWin} />
                        </span>
                      );
                    })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <PokerTable
        players={players}
        communityCards={community}
        stage={stage}
        pots={pots}
        localPlayerId={localPlayerId}
        joining={joining}
        availableActions={actions}
        onAction={onAction}
        bettingStructure={bettingStructure}
        drawing={drawing}
        discarding={discarding}
        ante={ante.nominal}
        antePaid={ante.paid}
        antePlayerId={ante.playerId}
        raiseAmount={raiseAmount}
        onRaiseChange={setRaiseAmount}
        callAmount={callAmount}
        minimumWager={minimumWager}
        maximumWager={maximumWager}
        winners={winners}
        showdown={showdown}
        turnLeft={turnLeft}
        reserveLeft={reserveLeft}
        seatClock={seatClock}
        dealing={dealing}
        maxPlayers={tableMeta?.max_players ?? 9}
        boardStaggerFrom={boardStaggerFrom}
        profiles={profiles}
      />
      {journalOpen && (
        <HandJournal
          tableId={id}
          tableName={tableName}
          initialHand={replayHand}
          onClose={() => {
            setJournalOpen(false);
            setReplayHand(null);
            setJournalCount(loadHands(id).length);
          }}
        />
      )}
    </div>
  );
}
