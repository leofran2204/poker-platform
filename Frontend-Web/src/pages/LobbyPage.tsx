import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { motion } from "motion/react";
import {
  fetchKyc,
  fetchTournamentRegistration,
  joinTable,
  joinWaitlist,
  listTables,
  listTournaments,
  registerTournament,
  unregisterTournament,
} from "@/api/client";
import type { KycStatusResponse, TableResponse, TournamentInfoResponse } from "@/api/types";
import { RealPlayDialog } from "@/components/RealPlayDialog";
import { TrainingButton } from "@/components/TrainingButton";
import { isAuthenticated } from "@/lib/auth";
import { layoutForCap } from "@/lib/cards";
import { formatCountdown, formatStartLabel, liveTableIds, nextStartEpoch } from "@/lib/countdown";
import { deckTypeLabel, gameNameLabel } from "@/lib/gameLabels";
import { formatAmountForMode, formatTableAmount } from "@/lib/money";
import { diagnoseRealRefusal, type RealPlayBlock } from "@/lib/newPlayer";
import { getWalletMode, WALLET_MODE_EVENT } from "@/lib/walletMode";
import { Notice } from "@/components/Notice";
import { Loading } from "@/components/Loading";
import { askConfirm } from "@/lib/confirm";

type LobbyTab = "cash" | "tournaments";
type StakeFilter = "all" | "nl025" | "nl075150" | "shortdeck050" | "omaha050" | "pineapple050";

const STAKE_OPTIONS: { id: StakeFilter; label: string }[] = [
  { id: "all", label: "Todos os jogos" },
  { id: "nl025", label: "Hold'em 0,25/0,25" },
  { id: "nl075150", label: "Hold'em 0,75/1,50" },
  { id: "shortdeck050", label: "Short Deck" },
  { id: "omaha050", label: "No Limit Omaha" },
  { id: "pineapple050", label: "Brazilian Pineapple" },
];

// «R$» só na entrada, no buy-in e no garantido do Jogo Real (02/12/2026).
// O Play Money e os blinds ficam só com o número, como na mesa.
function formatBuyInRange(min: number, max: number, mode: string): string {
  const range = min === max ? formatTableAmount(min) : `${formatTableAmount(min)}–${formatTableAmount(max)}`;
  return mode === "real" ? `R$ ${range}` : range;
}

function occupancyPct(players: number, max: number): number {
  if (max <= 0) return 0;
  return Math.min(100, Math.round((players / max) * 100));
}

function buyInLabel(t: TournamentInfoResponse): string {
  if (t.is_freeroll) return "Grátis";
  if ((t.fee_cents ?? 0) > 0) {
    return `${formatAmountForMode(t.buy_in, t.money_mode)} + ${formatTableAmount(t.fee_cents)}`;
  }
  return formatAmountForMode(t.buy_in, t.money_mode);
}

/** Identidade visual de cada modalidade no lobby. */
function variantTheme(variant?: string | null): { tone: string; suit: string; tag: string } {
  if (variant === "pineapple_draw") return { tone: "pineapple", suit: "♥", tag: "Criado no Brasil" };
  if (variant === "omaha" || variant === "short_deck_omaha") return { tone: "omaha", suit: "♣", tag: "4 cartas" };
  if (variant === "short_deck") return { tone: "shortdeck", suit: "♦", tag: "36 cartas" };
  return { tone: "holdem", suit: "♠", tag: "Clássico" };
}

/** Quem está na mesa; o bot da casa aparece sempre identificado. */
function whoIsSeated(t: TableResponse): string {
  if (t.players === 0) return "Ninguém sentado ainda";
  const bots = t.bots ?? 0;
  const people = t.players - bots;
  const peopleText = `${people} ${people === 1 ? "pessoa" : "pessoas"}`;
  return bots > 0 ? `🤖 ${peopleText} + ${bots} ${bots === 1 ? "bot" : "bots"}` : peopleText;
}

/** Mesa em miniatura: o oval com um ponto por lugar, aceso quando ocupado. */
function MiniTable({ players, max }: { players: number; max: number }) {
  const seats = layoutForCap(max).slice(0, max);
  return (
    <div className="zt-mini-table" role="img" aria-label={`${players} de ${max} lugares ocupados`}>
      {seats.map((seat, index) => (
        <span
          key={index}
          className={index < players ? "zt-mini-seat on" : "zt-mini-seat"}
          style={{ top: `${seat.top}%`, left: `${seat.left}%` }}
        />
      ))}
      <span className="zt-mini-count">
        {players}/{max}
      </span>
    </div>
  );
}

const cardMotion = {
  initial: { opacity: 0, y: 14 },
  animate: { opacity: 1, y: 0 },
  whileHover: { y: -4 },
};

export function LobbyPage() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<LobbyTab>("cash");
  const [tables, setTables] = useState<TableResponse[]>([]);
  const [tournaments, setTournaments] = useState<TournamentInfoResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const arrival = useLocation();
  const [registeredIds, setRegisteredIds] = useState<Set<string>>(new Set());
  const [hideFull, setHideFull] = useState(false);
  /** «Mesas sem bot»: quem não quer jogar contra bot não encontra bot (07/12/2026). */
  const [noBots, setNoBots] = useState(false);
  const [stake, setStake] = useState<StakeFilter>("all");
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [registeringId, setRegisteringId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  /** Jogo Real recusado: o que falta e a mesa pedida, para sugerir o treino igual (31/12/2026). */
  const [gate, setGate] = useState<{ block: RealPlayBlock; like?: TableResponse } | null>(null);
  const [kyc, setKyc] = useState<KycStatusResponse["status"] | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const walletMode = getWalletMode();
  const walletModeLabel = walletMode === "real" ? "Jogo Real" : "Treino grátis";

  const load = useCallback(async () => {
    if (!isAuthenticated()) {
      setError("Faça login para ver o lobby.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const mode = getWalletMode();
      const [t, tourneys] = await Promise.all([listTables(mode), listTournaments(mode)]);
      setTables(t);
      setTournaments(tourneys);
      const flags = await Promise.all(
        tourneys.map(async (tourney) => {
          try {
            const r = await fetchTournamentRegistration(tourney.id);
            return r.registered ? tourney.id : null;
          } catch {
            return null;
          }
        }),
      );
      setRegisteredIds(new Set(flags.filter((id): id is string => id != null)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao carregar lobby");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 15_000);
    const onMode = () => void load();
    window.addEventListener(WALLET_MODE_EVENT, onMode);
    return () => {
      window.clearInterval(t);
      window.removeEventListener(WALLET_MODE_EVENT, onMode);
    };
  }, [load]);

  useEffect(() => {
    if (walletMode !== "real" || !isAuthenticated()) return;
    fetchKyc()
      .then((r) => setKyc(r.status))
      .catch(() => setKyc(null));
  }, [walletMode]);

  // Recado de quem chegou pelo botão do treino; fecha também o aviso do Jogo Real.
  useEffect(() => {
    const notice = (arrival.state as { notice?: string } | null)?.notice;
    if (!notice) return;
    setInfo(notice);
    setGate(null);
  }, [arrival]);

  // No celular o botão fica longe do topo: o aviso precisa vir para a tela.
  useEffect(() => {
    if (error || info) noticeRef.current?.scrollIntoView({ block: "nearest" });
  }, [error, info]);

  const filtered = useMemo(() => {
    return tables.filter((t) => {
      if (hideFull && t.players >= t.max_players) return false;
      if (noBots && (t.bots ?? 0) > 0) return false;
      const isOmaha = t.poker_variant === "omaha" || t.poker_variant === "short_deck_omaha";
      const isPineapple = t.poker_variant === "pineapple_draw";
      const isHoldem = !t.poker_variant || t.poker_variant === "holdem";
      if (stake === "nl025")
        return isHoldem && t.small_blind === 25 && t.big_blind === 25;
      if (stake === "nl075150")
        return isHoldem && t.small_blind === 75 && t.big_blind === 150;
      if (stake === "shortdeck050")
        return t.poker_variant === "short_deck" && t.small_blind === 50 && t.big_blind === 50;
      if (stake === "omaha050")
        return isOmaha && t.small_blind === 50 && t.big_blind === 50;
      if (stake === "pineapple050")
        return isPineapple && t.small_blind === 50 && t.big_blind === 50;
      return true;
    });
  }, [tables, hideFull, noBots, stake]);

  const soonestStart = useMemo(() => nextStartEpoch(tournaments), [tournaments]);

  useEffect(() => {
    if (selectedId && !filtered.some((t) => t.id === selectedId)) {
      setSelectedId(null);
    }
  }, [filtered, selectedId]);

  async function handleWaitlist(table: TableResponse) {
    setJoiningId(table.id);
    setError(null);
    setInfo(null);
    try {
      const wait = await joinWaitlist(table.id);
      setInfo(
        `Fila da mesa: você é o ${wait.position}º de ${wait.length}. Quando abrir vaga, clique em Entrar.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível entrar na fila");
    } finally {
      setJoiningId(null);
    }
  }

  async function handleJoin(table: TableResponse) {
    if (table.players >= table.max_players) return;
    setJoiningId(table.id);
    setError(null);
    setInfo(null);
    try {
      await joinTable(table.id, table.min_buy_in, getWalletMode());
      navigate(`/table/${table.id}`, { state: { joined: true } });
    } catch (e) {
      const block = await diagnoseRealRefusal(e, table.money_mode, table.min_buy_in);
      if (block) setGate({ block, like: table });
      else setError(e instanceof Error ? e.message : "Não foi possível entrar na mesa");
    } finally {
      setJoiningId(null);
    }
  }

  async function handleRegister(t: TournamentInfoResponse) {
    setRegisteringId(t.id);
    setError(null);
    setInfo(null);
    try {
      await registerTournament(t.id, getWalletMode());
      setInfo("Inscrição confirmada. Abra o torneio para ver a mesa quando começar.");
      await load();
    } catch (e) {
      const block = await diagnoseRealRefusal(e, t.money_mode, t.buy_in + (t.fee_cents ?? 0));
      if (block) setGate({ block });
      else setError(e instanceof Error ? e.message : "Falha na inscrição");
    } finally {
      setRegisteringId(null);
    }
  }

  async function handleUnregister(t: TournamentInfoResponse) {
    const ok = await askConfirm({
      title: "Cancelar a inscrição?",
      text: "O buy-in e a taxa voltam para o seu saldo. Só vale antes de o torneio começar.",
      action: "Cancelar inscrição",
      cancel: "Manter inscrição",
      danger: true,
    });
    if (!ok) return;
    setRegisteringId(t.id);
    setError(null);
    setInfo(null);
    try {
      const res = await unregisterTournament(t.id);
      setInfo(
        res.refunded_buy_in_cents + res.refunded_fee_cents > 0
          ? `Inscrição cancelada. Devolvidos ${formatAmountForMode(res.refunded_buy_in_cents + res.refunded_fee_cents, t.money_mode)}.`
          : "Inscrição cancelada.",
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao cancelar");
    } finally {
      setRegisteringId(null);
    }
  }

  if (!isAuthenticated()) {
    return (
      <div className="zt-panel p-8 text-center">
        <h1 className="text-xl font-bold text-gold-bright">Lobby</h1>
        <p className="mt-2 text-felt-300">Entre na sua conta para listar mesas e torneios.</p>
        <Link to="/login" className="zt-btn-primary mt-6 inline-flex">
          Entrar
        </Link>
      </div>
    );
  }

  const seated = tables.reduce((sum, t) => sum + t.players, 0);

  return (
    <div className="zt-lobby">
      <header className="zt-lobby-head">
        <div>
          <p className="zt-lobby-eyebrow">
            <span className={walletMode === "real" ? "zt-mode-dot real" : "zt-mode-dot"} aria-hidden />
            {walletModeLabel}
          </p>
          <h1>Lobby</h1>
          <p className="zt-lobby-sub">
            {walletMode === "real" && kyc && kyc !== "verified" ? (
              kyc === "pending" ? (
                <>Sua verificação está em análise. O Jogo Real abre quando ela for aprovada.</>
              ) : (
                <>Para jogar aqui, primeiro verifique sua identidade. O Treino grátis já está liberado.</>
              )
            ) : walletMode === "real" ? (
              <>
                Só saldo real nestas mesas. Sem saldo? Vá em{" "}
                <Link to="/wallet" className="underline text-gold-soft">
                  Carteira
                </Link>
                .
              </>
            ) : (
              <>Fichas de diversão, renovadas todo dia. Não têm valor real e não entram no Jogo Real.</>
            )}
          </p>
          {walletMode === "real" && kyc && kyc !== "verified" && (
            <div className="mt-3 flex flex-wrap gap-2">
              {kyc !== "pending" && (
                <Link to="/verificacao" className="zt-btn-primary">
                  Verificar identidade
                </Link>
              )}
              <TrainingButton className={kyc === "pending" ? "zt-btn-primary" : "zt-btn-secondary"}>Treino grátis</TrainingButton>
            </div>
          )}
          {walletMode === "play" && !loading && !error && seated === 0 && (
            <p className="zt-lobby-sub">
              Ninguém nas mesas de treino agora. Sente e espere companhia, ou{" "}
              <Link to="/curso/mesa/fundamentos" className="underline text-gold-soft">
                pratique contra bots na Academy
              </Link>
              .
            </p>
          )}
        </div>
        <p className="zt-lobby-now">
          <strong>{seated}</strong> jogando agora
        </p>
      </header>

      <div className="zt-lobby-tabs" role="tablist" aria-label="Tipo de jogo">
        {([["cash", "Mesas cash", tables.length], ["tournaments", "Torneios", tournaments.length]] as [LobbyTab, string, number][]).map(([id, label, count]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "zt-lobby-tab on" : "zt-lobby-tab"}
            onClick={() => setTab(id)}
          >
            {label} <span className="zt-lobby-tab-count">{count}</span>
            {tab === id && <motion.span layoutId="lobby-tab-line" className="zt-lobby-tab-line" />}
          </button>
        ))}
        <button type="button" className="zt-lobby-refresh" onClick={() => void load()} disabled={loading}>
          {loading ? "Atualizando…" : "Atualizar"}
        </button>
      </div>

      <RealPlayDialog block={gate?.block ?? null} like={gate?.like} onClose={() => setGate(null)} />

      <div ref={noticeRef} className="scroll-mt-24 empty:hidden">
      {error && (
        <Notice tone="error">
          {error}
        </Notice>
      )}
      {info && (
        <Notice tone="ok">
          {info}
        </Notice>
      )}
      </div>

      {tab === "cash" ? (
        <section aria-label="Mesas cash">
          <div className="zt-lobby-filters">
            <select
              className="zt-input zt-lobby-select"
              aria-label="Filtro de jogo"
              value={stake}
              onChange={(e) => setStake(e.target.value as StakeFilter)}
            >
              {STAKE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
            <div className="zt-lobby-chips zt-lobby-chips-game" role="group" aria-label="Filtro de jogo">
              {STAKE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={stake === opt.id}
                  className={stake === opt.id ? "zt-filter-chip on" : "zt-filter-chip"}
                  onClick={() => setStake(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="zt-lobby-chips" role="group" aria-label="Mostrar só">
              <button
                type="button"
                className={hideFull ? "zt-filter-chip on" : "zt-filter-chip"}
                aria-pressed={hideFull}
                onClick={() => setHideFull((v) => !v)}
              >
                Com vaga
              </button>
              <button
                type="button"
                className={noBots ? "zt-filter-chip on" : "zt-filter-chip"}
                aria-pressed={noBots}
                onClick={() => setNoBots((v) => !v)}
              >
                Sem bot
              </button>
            </div>
          </div>

          {loading && tables.length === 0 ? (
            <Loading>Carregando mesas…</Loading>
          ) : filtered.length === 0 ? (
            <div className="p-8 text-center text-sm text-felt-300">
              <p>Nenhuma mesa com esses filtros.</p>
              <button
                type="button"
                className="zt-btn-secondary mt-3"
                onClick={() => {
                  setStake("all");
                  setHideFull(false);
                  setNoBots(false);
                }}
              >
                Limpar filtros
              </button>
            </div>
          ) : (
            <div className="zt-lobby-grid">
              {filtered.map((t, index) => {
                const full = t.players >= t.max_players;
                const theme = variantTheme(t.poker_variant);
                return (
                  <motion.article
                    key={t.id}
                    {...cardMotion}
                    transition={{ duration: 0.3, delay: Math.min(index, 8) * 0.04 }}
                    className={`zt-table-card ${theme.tone} ${full ? "full" : ""} ${selectedId === t.id ? "selected" : ""}`}
                    tabIndex={0}
                    onClick={() => setSelectedId(t.id)}
                    onDoubleClick={() => {
                      if (!full) void handleJoin(t);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !full) void handleJoin(t);
                    }}
                  >
                    <div className="zt-table-card-top">
                      <span className="zt-variant-badge">
                        <span aria-hidden>{theme.suit}</span> {theme.tag}
                      </span>
                      {t.players > 0 && !full && <span className="zt-live-dot">ao vivo</span>}
                      {full && <span className="zt-full-tag">cheia</span>}
                    </div>
                    <h2>{gameNameLabel(t, "cash")}</h2>
                    <p className="zt-card-who" title={(t.bots ?? 0) > 0 ? "Bot da casa: vê só as próprias cartas, como você" : undefined}>
                      {whoIsSeated(t)}
                    </p>
                    <div className="zt-table-card-body">
                    <MiniTable players={t.players} max={t.max_players} />
                    <dl className="zt-table-card-facts">
                      <div>
                        <dt>Blinds</dt>
                        <dd>
                          {formatTableAmount(t.small_blind)}/{formatTableAmount(t.big_blind)}
                        </dd>
                      </div>
                      <div>
                        <dt>Entrada</dt>
                        <dd>{formatBuyInRange(t.min_buy_in, t.max_buy_in, t.money_mode)}</dd>
                      </div>
                      <div>
                        <dt>Baralho</dt>
                        <dd>{deckTypeLabel(t)}</dd>
                      </div>
                    </dl>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className={`${full ? "zt-btn-secondary" : "zt-btn-primary"} min-w-0 flex-1 whitespace-nowrap px-3`}
                        disabled={joiningId === t.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (full) void handleWaitlist(t);
                          else void handleJoin(t);
                        }}
                      >
                        {joiningId === t.id ? "Entrando…" : full ? "Entrar na fila" : "Sentar na mesa"}
                      </button>
                      {/* Espiar uma mesa em andamento sem sentar (15/12/2026): cartas fechadas não aparecem. */}
                      {t.players > 0 && (
                        <Link
                          to={`/table/${t.id}?assistir=1`}
                          className="zt-btn-secondary shrink-0 whitespace-nowrap px-3"
                          title="Ver a mesa sem sentar. As cartas fechadas não aparecem."
                          onClick={(e) => e.stopPropagation()}
                        >
                          👁 Assistir
                        </Link>
                      )}
                    </div>
                  </motion.article>
                );
              })}
            </div>
          )}
          <p className="mt-3 text-[12px] text-felt-400">
            A mão começa com 2 jogadores na mesa. Você tem 15 segundos por jogada; depois disso, a mesa age por você.
          </p>
        </section>
      ) : (
        <section aria-label="Torneios">
          <div className="zt-next-tourney">
            <span>Próximo torneio</span>
            <strong>{soonestStart ? formatCountdown(soonestStart, now) : "sem horário marcado"}</strong>
            <small>Começa sozinho com 5 ou mais inscritos. Nos pagos, a taxa é de 15% por cima do buy-in.</small>
          </div>

          {loading && tournaments.length === 0 ? (
            <Loading>Carregando torneios…</Loading>
          ) : tournaments.length === 0 ? (
            <p className="p-8 text-center text-sm text-felt-300">Nenhum torneio aberto.</p>
          ) : (
            <div className="zt-lobby-grid">
              {tournaments.map((t, index) => {
                const liveTables = liveTableIds(t);
                const registered = registeredIds.has(t.id);
                const live = t.status === "running" || t.gameplay_ready;
                const theme = variantTheme(t.poker_variant);
                const pct = occupancyPct(t.registered_players, t.max_players);
                return (
                  <motion.article
                    key={t.id}
                    {...cardMotion}
                    transition={{ duration: 0.3, delay: Math.min(index, 8) * 0.04 }}
                    className={`zt-table-card tourney ${theme.tone} ${registered ? "selected" : ""}`}
                  >
                    <div className="zt-table-card-top">
                      <span className="zt-variant-badge">
                        <span aria-hidden>{theme.suit}</span> {theme.tag}
                      </span>
                      {live ? <span className="zt-live-dot">ao vivo</span> : registered ? <span className="zt-full-tag ok">inscrito</span> : null}
                    </div>
                    <h2>
                      <Link to={`/tournament/${t.id}`}>{gameNameLabel(t, "tournament")}</Link>
                    </h2>
                    <p className="zt-tourney-when">
                      {t.scheduled_start_at
                        ? formatStartLabel(t.scheduled_start_at, t.status, t.auto_start_min_players, now)
                        : "Aguardando horário"}
                    </p>
                    <div className="zt-tourney-prize">
                      <span>{t.guaranteed_prize > 0 ? "Garantido" : "Buy-in"}</span>
                      <strong>{t.guaranteed_prize > 0 ? formatAmountForMode(t.guaranteed_prize, t.money_mode) : buyInLabel(t)}</strong>
                    </div>
                    <dl className="zt-table-card-facts">
                      <div>
                        <dt>Buy-in</dt>
                        <dd>{buyInLabel(t)}</dd>
                      </div>
                      <div>
                        <dt>Mesa</dt>
                        <dd>{t.table_max_players} lugares</dd>
                      </div>
                      <div>
                        <dt>Rebuy</dt>
                        <dd>{t.allow_rebuy ? `até o nível ${t.rebuy_max_level}` : "não tem"}</dd>
                      </div>
                      <div>
                        <dt>Add-on</dt>
                        <dd>{t.allow_addon ? `até o nível ${t.addon_max_level}` : "não tem"}</dd>
                      </div>
                    </dl>
                    <div className="zt-tourney-fill" aria-label={`${t.registered_players} de ${t.max_players} inscritos`}>
                      <div className="zt-tourney-fill-track">
                        <motion.div className="zt-tourney-fill-bar" initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.6 }} />
                      </div>
                      <span>
                        {t.registered_players}/{t.max_players} inscritos
                      </span>
                    </div>
                    <div className="mt-auto flex gap-2">
                      {live && liveTables.length > 0 && registered ? (
                        <Link to={`/table/${liveTables[0]}`} className="zt-btn-primary flex-1 text-center">
                          Ir para a mesa
                        </Link>
                      ) : registered && t.status === "registering" ? (
                        <button type="button" className="zt-btn-secondary flex-1" disabled={registeringId === t.id} onClick={() => void handleUnregister(t)}>
                          {registeringId === t.id ? "Cancelando…" : "Cancelar inscrição"}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="zt-btn-primary flex-1"
                          disabled={registeringId === t.id || registered || t.status === "finished" || t.status === "cancelled"}
                          onClick={() => void handleRegister(t)}
                        >
                          {registeringId === t.id ? "Inscrevendo…" : registered ? "Inscrito" : "Inscrever"}
                        </button>
                      )}
                      <Link to={`/tournament/${t.id}`} className="zt-btn-secondary">
                        Detalhes
                      </Link>
                    </div>
                  </motion.article>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
