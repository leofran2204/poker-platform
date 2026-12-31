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
import { Notice } from "@/components/Notice";
import { Loading } from "@/components/Loading";
import { askConfirm } from "@/lib/confirm";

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
        `Inscrito com ${res.stack.toLocaleString("pt-BR")} fichas. O torneio começa sozinho com ${startMinPlayers(info?.auto_start_min_players)} inscritos. Boa sorte!`,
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
    const ok = await askConfirm({
      title: "Cancelar a inscrição?",
      text: "O buy-in e a taxa voltam para o seu saldo. Só vale antes de o torneio começar.",
      action: "Cancelar inscrição",
      cancel: "Manter inscrição",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    setRegisteredMsg(null);
    try {
      const res = await unregisterTournament(id);
      setRegisteredMsg(
        res.refunded_buy_in_cents + res.refunded_fee_cents > 0
          ? `Inscrição cancelada. Devolvidos ${formatAmountForMode(res.refunded_buy_in_cents + res.refunded_fee_cents, info?.money_mode)}.`
          : "Inscrição cancelada.",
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
    const ok = await askConfirm({
      title: `Comprar ${label}?`,
      text: `${formatAmountForMode(cost, info.money_mode)} por ${chips.toLocaleString("pt-BR")} fichas, sem taxa. O valor vai inteiro para a premiação.`,
      action: `Comprar ${label}`,
    });
    if (!ok) return;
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
      <Loading>Carregando torneio…</Loading>
    );
  }

  if (!info) {
    return (
      <div className="zt-panel p-6">
        <p className="text-red-200">{error ?? "Torneio não encontrado"}</p>
        <Link to="/lobby" className="zt-btn-secondary mt-4 inline-flex">
          Voltar ao lobby
        </Link>
      </div>
    );
  }

  const tables = liveTableIds(info);
  const live = info.status === "running" || info.gameplay_ready;
  const closed = info.status === "finished" || info.status === "cancelled";
  const startMin = startMinPlayers(info.auto_start_min_players);
  const missing = Math.max(0, startMin - info.registered_players);
  const startsLater = info.scheduled_start_at != null && info.scheduled_start_at * 1000 > now;

  return (
    <div className="space-y-3">
      <RealPlayDialog block={gate} onClose={() => setGate(null)} />
      <section className="zt-panel space-y-4 p-4 sm:p-5">
        <div>
          <Link to="/lobby" className="zt-tourney-back">
            ← Lobby
          </Link>
          <h1 className="zt-page-title">{gameNameLabel(info, "tournament")}</h1>
          <p className="mt-2 flex flex-wrap gap-1">
            <span className={deckTypeLabel(info) === "Short Deck" ? "zt-chip zt-chip-accent" : "zt-chip"}>
              {deckTypeLabel(info)}
            </span>
            <span className="zt-chip">Mesas de {info.table_max_players} lugares</span>
            <span className="zt-chip">{tournamentStatusLabel(info.status)}</span>
          </p>
        </div>

        {!closed && (
          <div>
            <p className="zt-tourney-clock">
              {live
                ? "Torneio em andamento"
                : info.scheduled_start_at
                  ? formatStartLabel(info.scheduled_start_at, info.status, info.auto_start_min_players, now)
                  : "Aguardando horário"}
            </p>
            {!live && (
              <p className="mt-1 text-sm text-felt-300">
                {startsLater
                  ? `${new Date(info.scheduled_start_at! * 1000).toLocaleString("pt-BR", {
                      timeZone: "America/Sao_Paulo",
                      dateStyle: "short",
                      timeStyle: "short",
                    })}, horário de Brasília. `
                  : ""}
                {info.status === "registering"
                  ? missing > 0
                    ? `${startsLater ? `Precisa de ${startMin} inscritos. ` : ""}${missing === 1 ? "Falta 1 inscrito" : `Faltam ${missing} inscritos`}.`
                    : "Já tem inscritos suficientes para começar."
                  : ""}
              </p>
            )}
          </div>
        )}

        {live && !info.gameplay_ready && !closed && (
          <Notice tone="warn">A mesa não respondeu agora. Recarregue a página em alguns segundos.</Notice>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        {registeredMsg && <Notice tone="ok">{registeredMsg}</Notice>}

        <div className="zt-tourney-actions">
          {tables.length > 0 && live ? (
            tables.map((tableId, index) => (
              <Link key={tableId} to={`/table/${tableId}`} className={index === 0 ? "zt-btn-primary" : "zt-btn-secondary"}>
                {tables.length > 1 ? `Ir para a mesa ${index + 1}` : "Ir para a mesa"}
              </Link>
            ))
          ) : registered && info.status === "registering" ? (
            <button type="button" className="zt-btn-secondary" disabled={busy} onClick={() => void handleUnregister()}>
              Cancelar inscrição
            </button>
          ) : (
            <button
              type="button"
              className="zt-btn-primary"
              disabled={busy || closed || registered}
              onClick={() => void handleRegister()}
            >
              {busy
                ? "Aguarde…"
                : registered
                  ? "Inscrito"
                  : closed
                    ? "Inscrições encerradas"
                    : info.is_freeroll
                      ? "Inscrever grátis"
                      : `Inscrever por ${formatAmountForMode(info.buy_in + (info.fee_cents ?? 0), info.money_mode)}`}
            </button>
          )}
          {registration?.can_rebuy ? (
            <button type="button" className="zt-btn-primary" disabled={busy} onClick={() => void handleBuy("rebuy")}>
              {`Rebuy: ${info.rebuy_chips.toLocaleString("pt-BR")} fichas por ${formatAmountForMode(info.rebuy_cost, info.money_mode)}`}
            </button>
          ) : null}
          {registration?.can_addon ? (
            <button type="button" className="zt-btn-secondary" disabled={busy} onClick={() => void handleBuy("addon")}>
              {`Add-on: ${info.addon_chips.toLocaleString("pt-BR")} fichas por ${formatAmountForMode(info.addon_cost, info.money_mode)}`}
            </button>
          ) : null}
        </div>
      </section>

      <div className="zt-panel overflow-hidden">
        <div className="zt-panel-title">Resumo</div>
        <dl className="grid gap-2 p-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-[13px] text-felt-300">Buy-in</dt>
            <dd className="tabular-nums text-gold-soft">
              {info.is_freeroll ? "Freeroll" : formatAmountForMode(info.buy_in, info.money_mode)}
            </dd>
          </div>
          {!info.is_freeroll && (info.fee_cents ?? 0) > 0 ? (
            <div>
              <dt className="text-[13px] text-felt-300">Taxa (15%, por cima do buy-in)</dt>
              <dd className="tabular-nums text-cream">{formatAmountForMode(info.fee_cents ?? 0, info.money_mode)}</dd>
            </div>
          ) : null}
          <div>
            <dt className="text-[13px] text-felt-300">Premiação garantida</dt>
            <dd className="tabular-nums text-cream">{formatAmountForMode(info.guaranteed_prize, info.money_mode)}</dd>
          </div>
          <div>
            <dt className="text-[13px] text-felt-300">Premiação acumulada até agora</dt>
            <dd className="tabular-nums text-cream">{formatAmountForMode(info.prize_pool, info.money_mode)}</dd>
          </div>
          <div>
            <dt className="text-[13px] text-felt-300">Fichas iniciais</dt>
            <dd className="tabular-nums text-cream">{info.starting_stack.toLocaleString("pt-BR")}</dd>
          </div>
          <div>
            <dt className="text-[13px] text-felt-300">Inscritos</dt>
            <dd className="tabular-nums text-cream">
              {info.registered_players} de {info.max_players}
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
        <div className="zt-panel-title">Níveis de blinds</div>
        <div className="zt-table-wrap">
          <table className="zt-lobby-table">
            <thead>
              <tr>
                <th>Nível</th>
                <th>Blinds</th>
                <th>Big Blind Ante</th>
                <th>Minutos</th>
              </tr>
            </thead>
            <tbody>
              {info.blind_levels.map((b) => (
                <tr
                  key={b.level}
                  className={`cursor-default! ${info.status === "running" && b.level === info.current_level ? "zt-lobby-row-selected" : ""}`}
                  aria-current={info.status === "running" && b.level === info.current_level ? "true" : undefined}
                >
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
