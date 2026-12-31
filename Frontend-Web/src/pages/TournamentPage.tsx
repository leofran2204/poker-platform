import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import {
  buyTournamentChips,
  getTournament,
  registerTournament,
  unregisterTournament,
  fetchTournamentRegistration,
  type TournamentRegistration,
} from "@/api/client";
import type { TournamentInfoResponse } from "@/api/types";
import { RealPlayDialog } from "@/components/RealPlayDialog";
import { isAuthenticated } from "@/lib/auth";
import { formatStartLabel, liveTableIds, startMinPlayers } from "@/lib/countdown";
import { deckTypeLabel, gameNameLabel, tournamentStatusLabel } from "@/lib/gameLabels";
import { formatAmountForMode } from "@/lib/money";
import { diagnoseRealRefusal, type RealPlayBlock } from "@/lib/newPlayer";
import { getWalletMode } from "@/lib/walletMode";

/** Texto da regra de rebuy do evento (0 na quantidade = sem limite). */
export function rebuyRuleText(info: TournamentInfoResponse): string {
  if (!info.allow_rebuy) return "Não";
  const times = info.rebuy_max_count > 0 ? `${info.rebuy_max_count}×` : "Sem limite de vezes";
  const when =
    info.rebuy_stack_threshold > 0
      ? `após eliminação ou com stack até ${info.rebuy_stack_threshold.toLocaleString("pt-BR")}`
      : "após eliminação";
  return `${times}, até o nível ${info.rebuy_max_level}, ${when}: ${formatAmountForMode(info.rebuy_cost, info.money_mode)} → ${info.rebuy_chips.toLocaleString("pt-BR")} fichas, sem taxa`;
}

/** Texto da regra de add-on do evento (uma compra por jogador). */
export function addonRuleText(info: TournamentInfoResponse): string {
  if (!info.allow_addon) return "Não";
  return `1× por jogador, até o nível ${info.addon_max_level}: ${formatAmountForMode(info.addon_cost, info.money_mode)} → ${info.addon_chips.toLocaleString("pt-BR")} fichas, sem taxa`;
}

export function TournamentPage() {
  const { id = "" } = useParams();
  const [info, setInfo] = useState<TournamentInfoResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [gate, setGate] = useState<RealPlayBlock | null>(null);
  const [registeredMsg, setRegisteredMsg] = useState<string | null>(null);
  const [registered, setRegistered] = useState(false);
  const [registration, setRegistration] = useState<TournamentRegistration | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    if (!id) return;
    setError(null);
    try {
      setInfo(await getTournament(id));
      if (isAuthenticated()) {
        try {
          const reg = await fetchTournamentRegistration(id);
          setRegistration(reg);
          setRegistered(reg.registered);
        } catch {
          setRegistration(null);
          setRegistered(false);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao carregar torneio");
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(tick);
  }, []);

  // O relógio é local, mas o estado do evento vem do servidor: reconsulta a
  // cada 15s e ao voltar o foco, para o início aparecer sem recarregar a página.
  useEffect(() => {
    const poll = window.setInterval(() => {
      void load();
    }, 15_000);
    const onFocus = () => {
      void load();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [load]);

  async function handleRegister() {
    if (!isAuthenticated()) {
      setError("Faça login para se inscrever.");
      return;
    }
    setBusy(true);
    setError(null);
    setRegisteredMsg(null);
    try {
      const res = await registerTournament(id, getWalletMode());
      setRegisteredMsg(
        `Inscrito com ${res.stack.toLocaleString("pt-BR")} fichas. As 3 mesas ligam sozinhas com ≥${startMinPlayers(info?.auto_start_min_players)} inscritos — boa sorte!`,
      );
      setRegistered(true);
      await load();
    } catch (e) {
      const block = info ? await diagnoseRealRefusal(e, info.money_mode, info.buy_in + (info.fee_cents ?? 0)) : null;
      if (block) setGate(block);
      else setError(e instanceof Error ? e.message : "Falha na inscrição");
    } finally {
      setBusy(false);
    }
  }

  async function handleUnregister() {
    if (!window.confirm("Cancelar inscrição? Devolve buy-in + taxa de 15%. Só vale antes de começar.")) return;
    setBusy(true);
    setError(null);
    setRegisteredMsg(null);
    try {
      const res = await unregisterTournament(id);
      setRegisteredMsg(
        `Inscrição cancelada. Devolvidos ${formatAmountForMode(res.refunded_buy_in_cents + res.refunded_fee_cents, info?.money_mode)}.`,
      );
      setRegistered(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao cancelar");
    } finally {
      setBusy(false);
    }
  }

  async function handleBuy(kind: "rebuy" | "addon") {
    if (!info) return;
    const cost = kind === "rebuy" ? info.rebuy_cost : info.addon_cost;
    const chips = kind === "rebuy" ? info.rebuy_chips : info.addon_chips;
    const label = kind === "rebuy" ? "Rebuy" : "Add-on";
    if (
      !window.confirm(
        `${label}: ${formatAmountForMode(cost, info.money_mode)} por ${chips.toLocaleString("pt-BR")} fichas, sem taxa. O valor vai inteiro para a premiação. Confirmar?`,
      )
    )
      return;
    setBusy(true);
    setError(null);
    setRegisteredMsg(null);
    try {
      const res = await buyTournamentChips(id, kind);
      setRegisteredMsg(
        res.delivery === "seated"
          ? `${label} feito: você voltou ao torneio com ${res.chips.toLocaleString("pt-BR")} fichas. Abra a mesa para jogar.`
          : `${label} feito: ${res.chips.toLocaleString("pt-BR")} fichas entram no começo da sua próxima mão.`,
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : `Falha no ${label.toLowerCase()}`);
    } finally {
      setBusy(false);
    }
  }

  if (!info && !error) {
    return (
      <div className="flex items-center gap-3 p-8 text-sm text-felt-300">
        <span className="zt-spinner" aria-hidden />
        Carregando torneio…
      </div>
    );
  }

  if (!info) {
    return (
      <div className="zt-panel p-6">
        <p className="text-red-200">{error ?? "Torneio não encontrado"}</p>
        <Link to="/lobby" className="zt-btn-secondary mt-4 inline-flex text-xs!">
          Voltar ao lobby
        </Link>
      </div>
    );
  }

  const tables = liveTableIds(info);

  return (
    <div className="space-y-3">
      <RealPlayDialog block={gate} onClose={() => setGate(null)} />
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-sm text-felt-300">
            <Link to="/lobby" className="hover:text-gold-soft">
              Lobby
            </Link>{" "}
            / Torneio
          </p>
          <h1 className="text-2xl font-extrabold text-cream">
            {gameNameLabel(info, "tournament")}
          </h1>
          <p className="mt-1">
            <span
              className={
                deckTypeLabel(info) === "Short Deck"
                  ? "zt-chip zt-chip-accent"
                  : "zt-chip"
              }
            >
              {deckTypeLabel(info)}
            </span>
            <span className="zt-chip ml-1">{info.table_max_players}-max</span>
          </p>
        </div>
        {tables.length > 0 && (info.status === "running" || info.gameplay_ready) ? (
          <Link
            to={`/table/${tables[0]}`}
            className="zt-btn-primary px-3! py-1.5! text-xs!"
          >
            Sentar na mesa
          </Link>
        ) : (
          <button
            type="button"
            className="zt-btn-primary px-3! py-1.5! text-xs!"
            disabled={busy || info.status === "finished" || info.status === "cancelled" || registered}
            onClick={() => void handleRegister()}
          >
            {busy
              ? "…"
              : registered
                ? "Inscrito"
                : info.is_freeroll
                  ? "Inscrever (grátis)"
                  : `Inscrever (${formatAmountForMode(info.buy_in + (info.fee_cents ?? 0), info.money_mode)})`}
          </button>
        )}
        {registration?.can_rebuy ? (
          <button
            type="button"
            className="zt-btn-primary px-3! py-1.5! text-xs!"
            disabled={busy}
            onClick={() => void handleBuy("rebuy")}
          >
            {`Rebuy (${formatAmountForMode(info.rebuy_cost, info.money_mode)} → ${info.rebuy_chips.toLocaleString("pt-BR")} fichas)`}
          </button>
        ) : null}
        {registration?.can_addon ? (
          <button
            type="button"
            className="zt-btn-secondary px-3! py-1.5! text-xs!"
            disabled={busy}
            onClick={() => void handleBuy("addon")}
          >
            {`Add-on (${formatAmountForMode(info.addon_cost, info.money_mode)} → ${info.addon_chips.toLocaleString("pt-BR")} fichas)`}
          </button>
        ) : null}
        {registered && info.status === "registering" ? (
          <button
            type="button"
            className="zt-btn-secondary px-3! py-1.5! text-xs!"
            disabled={busy}
            onClick={() => void handleUnregister()}
          >
            Cancelar inscrição
          </button>
        ) : null}
      </div>

      {info.scheduled_start_at ? (
        <div className="rounded-sm border border-gold/40 bg-felt-950/70 px-4 py-3">
          <p className="text-sm font-bold text-cream">Relógio</p>
          <p className="mt-1 text-lg font-semibold text-cream">
            {formatStartLabel(info.scheduled_start_at, info.status, info.auto_start_min_players, now)}
          </p>
          <p className="mt-1 text-xs text-felt-300">
            {info.scheduled_start_at * 1000 > now
              ? `${new Date(info.scheduled_start_at * 1000).toLocaleString("pt-BR", {
                  timeZone: "America/Sao_Paulo",
                })} America/Sao_Paulo · `
              : ""}
            auto-start com ≥{startMinPlayers(info.auto_start_min_players)}
            {info.status === "registering" && info.registered_players < startMinPlayers(info.auto_start_min_players)
              ? ` · faltam ${startMinPlayers(info.auto_start_min_players) - info.registered_players}`
              : ""}
          </p>
        </div>
      ) : null}

      {!info.gameplay_ready ? (
        <div className="rounded-sm border border-amber-700/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-100">
          {info.status === "registering"
            ? `Aguardando início — as 3 mesas ligam sozinhas com ≥${startMinPlayers(info.auto_start_min_players)} inscritos.`
            : "Mesa ao vivo indisponível no momento — tente recarregar."}
        </div>
      ) : (
        <div className="rounded-sm border border-emerald-800/60 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-100">
          Mãos ao vivo nas mesas do torneio (mesmo WebSocket do cash). Rebalance, mesa final e
          premiação seguem o coordenador.
          {(info.live_table_ids?.length ? info.live_table_ids : info.live_table_id ? [info.live_table_id] : []).length >
          0 ? (
            <span className="mt-1 block space-x-2">
              {(info.live_table_ids?.length
                ? info.live_table_ids
                : info.live_table_id
                  ? [info.live_table_id]
                  : []
              ).map((tableId, index, all) => (
                <Link key={tableId} to={`/table/${tableId}`} className="font-semibold underline">
                  {all.length > 1 ? `Mesa ${index + 1}` : "Ir para a mesa"}
                </Link>
              ))}
            </span>
          ) : null}
        </div>
      )}

      {error && (
        <p className="rounded-sm border border-red-800 bg-red-950/40 px-3 py-2 text-sm text-red-200">
          {error}
        </p>
      )}
      {registeredMsg && (
        <p className="rounded-sm border border-emerald-800 bg-emerald-950/30 px-3 py-2 text-sm text-emerald-100">
          {registeredMsg}
        </p>
      )}

      <div className="zt-panel overflow-hidden">
        <div className="zt-panel-title">Resumo</div>
        <dl className="grid gap-2 p-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-[13px] text-felt-300">Status</dt>
            <dd className="text-cream">{tournamentStatusLabel(info.status)}</dd>
          </div>
          <div>
            <dt className="text-[13px] text-felt-300">Buy-in</dt>
            <dd className="tabular-nums text-gold-soft">
              {info.is_freeroll ? "Freeroll" : formatAmountForMode(info.buy_in, info.money_mode)}
            </dd>
          </div>
          {!info.is_freeroll && (info.fee_cents ?? 0) > 0 ? (
            <div>
              <dt className="text-[13px] text-felt-300">Taxa (15% p/ a rede)</dt>
              <dd className="tabular-nums text-cream">{formatAmountForMode(info.fee_cents ?? 0, info.money_mode)}</dd>
            </div>
          ) : null}
          <div>
            <dt className="text-[13px] text-felt-300">Premiação garantida / premiação atual</dt>
            <dd className="tabular-nums text-cream">
              {formatAmountForMode(info.guaranteed_prize, info.money_mode)} / {formatAmountForMode(info.prize_pool, info.money_mode)}
            </dd>
          </div>
          <div>
            <dt className="text-[13px] text-felt-300">Stack inicial</dt>
            <dd className="tabular-nums text-cream">{info.starting_stack.toLocaleString("pt-BR")}</dd>
          </div>
          <div>
            <dt className="text-[13px] text-felt-300">Inscritos</dt>
            <dd className="tabular-nums text-cream">
              {info.registered_players}/{info.max_players}
            </dd>
          </div>
          <div>
            <dt className="text-[13px] text-felt-300">Formato das mesas</dt>
            <dd className="tabular-nums text-cream">
              {info.table_max_players}-max
            </dd>
          </div>
          <div>
            <dt className="text-[13px] text-felt-300">Rebuy</dt>
            <dd className="text-felt-200">{rebuyRuleText(info)}</dd>
          </div>
          <div>
            <dt className="text-[13px] text-felt-300">Add-on</dt>
            <dd className="text-felt-200">{addonRuleText(info)}</dd>
          </div>
          {info.status === "running" && (info.allow_rebuy || info.allow_addon) ? (
            <div>
              <dt className="text-[13px] text-felt-300">Nível atual</dt>
              <dd className="tabular-nums text-cream">
                {info.current_level}
                {registration?.registered
                  ? ` · seus rebuys: ${registration.rebuys ?? 0}${registration.addon_done ? " · add-on feito" : ""}`
                  : ""}
              </dd>
            </div>
          ) : null}
        </dl>
      </div>

      <div className="zt-panel overflow-hidden">
        <div className="zt-panel-title">Estrutura de blinds com Big Blind Ante (5 min)</div>
        <div className="zt-table-wrap">
          <table className="zt-lobby-table">
            <thead>
              <tr>
                <th>Nível</th>
                <th>Blinds</th>
                <th>Big Blind Ante</th>
                <th>Min</th>
              </tr>
            </thead>
            <tbody>
              {info.blind_levels.map((b) => (
                <tr key={b.level} className="cursor-default!">
                  <td className="tabular-nums text-cream">{b.level}</td>
                  <td className="tabular-nums text-gold-soft">
                    {b.small_blind}/{b.big_blind}
                  </td>
                  <td className="tabular-nums text-felt-200">{b.ante || "—"}</td>
                  <td className="tabular-nums text-felt-200">{b.duration_minutes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
