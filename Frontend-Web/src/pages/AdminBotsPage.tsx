import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  ensureBotsPool,
  fetchBotLedger,
  fetchBotsStatus,
  fetchBotWallets,
  listTables,
  listTournaments,
  startBots,
  startTournamentBots,
  stopBots,
  stopTournamentBots,
  transferBotMoney,
} from "@/api/client";
import type { BotLedgerEntry, BotTableStatus, BotTournamentDeploy, BotWalletView } from "@/api/client";
import type { TableResponse, TournamentInfoResponse } from "@/api/types";
import { formatBrlFromCents, formatTableAmount, parseBrlToCents } from "@/lib/money";
import { formatProfitLoss } from "@/components/PlayerProfilePanel";
import { BOT_MIX_PRESETS, BOT_STYLES, EMPTY_MIX, mixTotal } from "@/lib/botMix";
import type { BotMix } from "@/lib/botMix";
import { Notice } from "@/components/Notice";
import { tableNameLabel } from "@/lib/gameLabels";
import { askConfirm } from "@/lib/confirm";

/** Motivo do extrato em português. */
const LEDGER_REASON: Record<string, string> = {
  bot_fund: "Repasse do admin",
  bot_defund: "Recolhido pelo admin",
  cash_buy_in: "Entrada na mesa",
  cash_out: "Saída da mesa",
  boot_cash_out: "Saída na reinicialização",
  tournament_buy_in: "Inscrição de torneio",
  tournament_fee: "Taxa de torneio",
  tournament_prize: "Prêmio de torneio",
  tournament_unregister_refund: "Devolução de inscrição",
};


export function AdminBotsPage() {
  const [tables, setTables] = useState<TableResponse[]>([]);
  const [tournaments, setTournaments] = useState<TournamentInfoResponse[]>([]);
  const [status, setStatus] = useState<{ pool_total: number; pool_free: number; strategies: string[]; tables: BotTableStatus[]; tournaments: BotTournamentDeploy[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Erro do formulário «Ligar bots», mostrado ao lado do botão (achado de 15/12/2026). */
  const [startError, setStartError] = useState<string | null>(null);
  /** Carteira de Jogo Real de cada bot (proprietário, 07/12/2026). */
  const [wallets, setWallets] = useState<BotWalletView[]>([]);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [ledger, setLedger] = useState<{ botId: string; entries: BotLedgerEntry[] } | null>(null);

  const load = useCallback(async () => {
    try {
      const [playTables, realTables, playMtts, realMtts, st, botWallets] = await Promise.all([
        listTables("play"),
        listTables("real"),
        listTournaments("play"),
        listTournaments("real"),
        fetchBotsStatus(),
        fetchBotWallets(),
      ]);
      setTables([...realTables, ...playTables].filter((t) => t.game_type === "cash"));
      setTournaments([...realMtts, ...playMtts]);
      setStatus(st);
      setWallets(botWallets);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    }
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 5_000);
    return () => window.clearInterval(t);
  }, [load]);

  async function onTransfer(bot: BotWalletView, direction: "fund" | "defund") {
    const cents = parseBrlToCents(amounts[bot.id] ?? "");
    if (!cents || cents <= 0) {
      setError("Digite o valor em reais, por exemplo 50,00.");
      return;
    }
    const verb = direction === "fund" ? "Repassar" : "Recolher";
    const path = direction === "fund" ? `do seu saldo real para ${bot.username}` : `de ${bot.username} para o seu saldo real`;
    const ok = await askConfirm({
      title: `${verb} ${formatBrlFromCents(cents)}?`,
      text: `O dinheiro vai ${path}.`,
      action: verb,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const r = await transferBotMoney(bot.id, direction, cents);
      setMsg(
        `${verb === "Repassar" ? "Repassado" : "Recolhido"}: ${formatBrlFromCents(cents)}. ` +
          `${bot.username} tem ${formatBrlFromCents(r.bot_balance_real_cents)}; você tem ${formatBrlFromCents(r.admin_balance_real_cents)}.`,
      );
      setAmounts((prev) => ({ ...prev, [bot.id]: "" }));
      await load();
      if (ledger?.botId === bot.id) setLedger({ botId: bot.id, entries: await fetchBotLedger(bot.id) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    } finally {
      setBusy(false);
    }
  }

  async function onLedger(botId: string) {
    if (ledger?.botId === botId) {
      setLedger(null);
      return;
    }
    try {
      setLedger({ botId, entries: await fetchBotLedger(botId) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    }
  }

  async function onEnsurePool() {
    setBusy(true);
    setError(null);
    try {
      const r = await ensureBotsPool();
      setMsg(`Elenco pronto: ${r.total}/${r.pool_size} bots (novos: ${r.created})`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    } finally {
      setBusy(false);
    }
  }

  function readMix(fd: FormData, total: number): { personality: string; count: number }[] | undefined {
    const parts = BOT_STYLES.map(({ id }) => ({
      personality: id as string,
      count: Number(fd.get(`mix_${id}`) || 0),
    }));
    const sum = parts.reduce((s, g) => s + g.count, 0);
    if (sum === 0) return undefined; // tudo Lag (compatível)
    if (sum !== total) throw new Error(`Mix soma ${sum}, esperado ${total}`);
    return parts.filter((g) => g.count > 0);
  }

  function fillMix(form: HTMLFormElement | null, values: BotMix) {
    if (!form) return;
    for (const [k, v] of Object.entries(values)) {
      const input = form.querySelector(`input[name="mix_${k}"]`) as HTMLInputElement | null;
      if (input) input.value = String(v);
    }
    // O atalho já diz quantos bots: «Quantos» acompanha a soma do mix.
    const total = mixTotal(values);
    const count = form.querySelector('input[name="count"]') as HTMLInputElement | null;
    if (count && total > 0) count.value = String(total);
    setStartError(null);
  }

  /** Atalhos do mix, iguais no formulário do cash e no do torneio. */
  const mixShortcuts = (
    <>
      {BOT_MIX_PRESETS.map(({ label, mix }) => (
        <button
          key={label}
          type="button"
          className="zt-btn-secondary px-2! py-0.5! text-[12px]!"
          onClick={(e) => fillMix(e.currentTarget.closest("form"), mix)}
        >
          {label}
        </button>
      ))}
      <button
        type="button"
        className="zt-btn-secondary px-2! py-0.5! text-[12px]!"
        onClick={(e) => fillMix(e.currentTarget.closest("form"), EMPTY_MIX)}
      >
        Limpar
      </button>
    </>
  );

  async function onStart(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const tableId = String(fd.get("table") || "");
    const count = Number(fd.get("count") || 6);
    const strategy = String(fd.get("strategy") || "lag_v2");
    if (!tableId) {
      setStartError("Escolha a mesa.");
      return;
    }
    let groups: { personality: string; count: number }[] | undefined;
    try {
      groups = readMix(fd, count);
    } catch (err) {
      setStartError(err instanceof Error ? err.message : "Mix inválido");
      return;
    }
    setBusy(true);
    setError(null);
    setStartError(null);
    try {
      const r = await startBots(tableId, count, strategy, groups);
      setMsg(`${r.bots.length} bots ligados em ${tableNameLabel(r.table_name)}`);
      await load();
    } catch (err) {
      setStartError(err instanceof Error ? err.message : "Erro ao ligar");
    } finally {
      setBusy(false);
    }
  }

  async function onStop(tableId: string, tableName: string) {
    const ok = await askConfirm({
      title: "Desligar os bots da mesa?",
      text: `${tableNameLabel(tableName)}: os bots saem e as fichas voltam para a carteira deles.`,
      action: "Desligar bots",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const r = await stopBots(tableId);
      setMsg(`Bots desligados (${formatTableAmount(r.refunded_chips)} devolvidos)`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    } finally {
      setBusy(false);
    }
  }

  async function onStartTournament(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const tournamentId = String(fd.get("tournament") || "");
    const count = Number(fd.get("count") || 6);
    if (!tournamentId) return;
    let groups: { personality: string; count: number }[] | undefined;
    try {
      groups = readMix(fd, count);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Mix inválido");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await startTournamentBots(tournamentId, count, "lag_v2", groups);
      setMsg(`${r.bots.length} bots inscritos em ${tableNameLabel(r.tournament_name)}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao ligar no torneio");
    } finally {
      setBusy(false);
    }
  }

  async function onStopTournament(tournamentId: string, tournamentName: string) {
    const ok = await askConfirm({
      title: "Desligar os bots do torneio?",
      text: `${tableNameLabel(tournamentName)}: os bots param de agir, e as fichas deles seguem no torneio.`,
      action: "Desligar bots",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const r = await stopTournamentBots(tournamentId);
      setMsg(`${r.bots_stopped} bots desligados. As fichas deles seguem no torneio.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <h2 className="text-lg font-bold text-gold-bright">Bots da casa</h2>
      <p className="text-sm text-felt-300">
        Elenco de 72 bots da casa. Eles não prestam coaching. No Treino grátis, ligue quantos quiser por mesa. No Jogo
        Real, é 1 bot por mesa (e 1 por torneio pago; freeroll não aceita bot), pago pela carteira real dele: repasse
        saldo antes, na seção abaixo.
      </p>
      {error ? (
        <Notice tone="error">{error}</Notice>
      ) : null}
      {msg ? (
        <Notice tone="info">{msg}</Notice>
      ) : null}

      <section className="zt-panel space-y-3 p-4 text-sm" aria-label="Carteira dos bots">
        <div className="zt-panel-title">Carteira de Jogo Real dos bots</div>
        <p className="text-felt-300">
          O dinheiro sai do seu saldo real e volta para ele. Só o admin repassa ou recolhe; o bot não deposita, não saca e
          não transfere a jogador. Cada repasse vai até R$ 10.000,00 e fica no extrato.
        </p>
        {wallets.length === 0 ? (
          <p className="text-felt-400">Nenhum bot no elenco. Prepare o elenco primeiro.</p>
        ) : (
          <details className="zt-admin-fold">
          <summary className="zt-btn-secondary">Ver os {wallets.length} bots e repassar saldo</summary>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-felt-400">
                <tr>
                  <th className="px-2 py-1">Bot</th>
                  <th className="px-2 py-1">Saldo real</th>
                  <th className="px-2 py-1">Repassado</th>
                  <th className="px-2 py-1">Lucro/Prejuízo</th>
                  <th className="px-2 py-1">Valor (R$)</th>
                  <th className="px-2 py-1" />
                </tr>
              </thead>
              <tbody>
                {wallets.map((w) => (
                  <tr key={w.id} className="border-t border-felt-800">
                    <td className="px-2 py-1 font-mono">🤖 {w.username}</td>
                    <td className="px-2 py-1 font-mono">{formatBrlFromCents(w.balance_real_cents)}</td>
                    <td className="px-2 py-1 font-mono">{formatBrlFromCents(w.net_funded_cents)}</td>
                    <td
                      className={`px-2 py-1 font-mono ${
                        w.profit_loss_cents < 0 ? "text-red-300" : w.profit_loss_cents > 0 ? "text-emerald-300" : ""
                      }`}
                    >
                      {formatProfitLoss(w.profit_loss_cents)}
                    </td>
                    <td className="px-2 py-1">
                      <input
                        className="zt-input w-24"
                        inputMode="decimal"
                        placeholder="50,00"
                        aria-label={`Valor para ${w.username}`}
                        value={amounts[w.id] ?? ""}
                        onChange={(e) => setAmounts((prev) => ({ ...prev, [w.id]: e.target.value }))}
                      />
                    </td>
                    <td className="flex flex-wrap gap-1 px-2 py-1">
                      <button type="button" className="zt-btn-secondary" disabled={busy} onClick={() => void onTransfer(w, "fund")}>
                        Repassar
                      </button>
                      <button type="button" className="zt-btn-secondary" disabled={busy} onClick={() => void onTransfer(w, "defund")}>
                        Recolher
                      </button>
                      <button type="button" className="zt-btn-secondary" onClick={() => void onLedger(w.id)}>
                        {ledger?.botId === w.id ? "Fechar extrato" : "Extrato"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </details>
        )}
        {ledger && (
          <div className="rounded-sm border border-felt-700 p-2">
            <p className="mb-1 font-bold text-gold-bright">
              Extrato de {wallets.find((w) => w.id === ledger.botId)?.username ?? "bot"} (Jogo Real, últimos 50)
            </p>
            {ledger.entries.length === 0 ? (
              <p className="text-felt-400">Sem movimentos.</p>
            ) : (
              <ul className="space-y-0.5 font-mono text-xs">
                {ledger.entries.map((entry, index) => (
                  <li key={`${entry.created_at}-${index}`}>
                    {entry.created_at} · {LEDGER_REASON[entry.reason] ?? entry.reason} ·{" "}
                    {formatProfitLoss(entry.amount_cents)} · saldo {formatBrlFromCents(entry.balance_after_cents)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <div className="zt-panel p-4 text-sm">
        <p>
          Elenco: <span className="font-mono text-gold-bright">{status?.pool_total ?? "…"}/72</span>{" "}
          · livres: <span className="font-mono">{status?.pool_free ?? "…"}</span>
        </p>
        <button className="zt-btn-secondary mt-2" disabled={busy} onClick={onEnsurePool}>
          Preparar elenco (criar os 72)
        </button>
      </div>

      <form onSubmit={onStart} className="zt-panel space-y-3 p-4">
        <div className="zt-panel-title">Ligar bots</div>
        <div className="flex flex-wrap gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Mesa
            <select name="table" className="zt-input" defaultValue="">
              <option value="" disabled>Escolha…</option>
              {tables.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.money_mode === "real" ? "[Jogo Real] " : "[Treino] "}
                  {tableNameLabel(t.name)} ({t.players}/{t.max_players})
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Quantos
            <input name="count" type="number" min={1} max={9} defaultValue={6} className="zt-input w-20" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Estratégia
            <select name="strategy" className="zt-input" defaultValue="lag_v2">
              {(status?.strategies ?? ["lag_v2"]).map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-end gap-2 text-sm">
          <span className="text-felt-300">Estilos (vazio = todos LAG):</span>
          {BOT_STYLES.map(({ id, label }) => (
            <label key={id} className="flex flex-col gap-1 text-xs">
              {label}
              <input name={`mix_${id}`} type="number" min={0} max={9} defaultValue={0} className="zt-input w-14" />
            </label>
          ))}
          {mixShortcuts}
        </div>
        <button type="submit" className="zt-btn-primary" disabled={busy}>
          Ligar bots
        </button>
        {startError ? (
          <p className="text-sm text-red-300" role="alert">
            {startError}
          </p>
        ) : null}
      </form>

      {(status?.tables ?? []).map((t) => (
        <div key={t.table_id} className="zt-panel overflow-hidden">
          <div className="zt-panel-title flex flex-wrap items-center justify-between gap-2">
            <span>
              {tableNameLabel(t.table_name)} · {t.variant} · {t.bots_alive} de {t.bots_total} jogando · {t.hands_played} mãos
              {t.leader ? ` · líder ${t.leader.username} (${formatTableAmount(t.leader.chips)})` : ""}
            </span>
            <button className="zt-btn-secondary text-xs!" disabled={busy} onClick={() => onStop(t.table_id, t.table_name)}>
              Desligar
            </button>
          </div>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs uppercase text-felt-400">
                <th className="px-3 py-2">Bot</th>
                <th className="px-3 py-2">Fichas</th>
                <th className="px-3 py-2">Estado</th>
                <th className="px-3 py-2">Perfil</th>
              </tr>
            </thead>
            <tbody>
              {t.seats.map((s) => (
                <tr key={s.username} className="border-t border-felt-700">
                  <td className="px-3 py-2 font-mono" title="Bot da casa">🤖 {s.username}</td>
                  <td className="px-3 py-2 font-mono">{formatTableAmount(s.chips)}</td>
                  <td className="px-3 py-2">{s.chips > 0 ? "jogando" : "sem fichas"}</td>
                  <td className="px-3 py-2 font-mono text-xs text-gold-soft">{s.personality ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {(status?.tables.length ?? 0) === 0 ? (
        <p className="text-sm text-felt-400">Nenhum bot ligado em mesa.</p>
      ) : null}

      <form onSubmit={onStartTournament} className="zt-panel space-y-3 p-4">
        <div className="zt-panel-title">Ligar bots em torneio</div>
        <div className="flex flex-wrap gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Torneio
            <select name="tournament" className="zt-input" defaultValue="">
              <option value="" disabled>Escolha…</option>
              {tournaments.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.money_mode === "real" ? "[Jogo Real] " : "[Treino] "}
                  {tableNameLabel(t.name)} ({t.registered_players}/{t.max_players})
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Quantos
            <input name="count" type="number" min={1} max={72} defaultValue={6} className="zt-input w-20" />
          </label>
        </div>
        <div className="flex flex-wrap items-end gap-2 text-sm">
          <span className="text-felt-300">Estilos (vazio = todos LAG):</span>
          {BOT_STYLES.map(({ id, label }) => (
            <label key={id} className="flex flex-col gap-1 text-xs">
              {label}
              <input name={`mix_${id}`} type="number" min={0} max={72} defaultValue={0} className="zt-input w-14" />
            </label>
          ))}
          {mixShortcuts}
        </div>
        <button type="submit" className="zt-btn-primary" disabled={busy}>
          Inscrever bots
        </button>
      </form>

      {(status?.tournaments ?? []).map((t) => (
        <div key={t.tournament_id} className="zt-panel overflow-hidden">
          <div className="zt-panel-title flex flex-wrap items-center justify-between gap-2">
            <span>
              {tableNameLabel(t.tournament_name)} · {t.strategy} · {t.bots_total} bots
            </span>
            <button className="zt-btn-secondary text-xs!" disabled={busy} onClick={() => onStopTournament(t.tournament_id, t.tournament_name)}>
              Desligar
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5 p-3">
            {t.players.map((p) => (
              <span
                key={p.username}
                className="rounded-sm border border-felt-600 bg-felt-900 px-2 py-0.5 font-mono text-[12px] text-cream"
                title={`Bot da casa${p.personality ? ` · perfil ${p.personality}` : ""}`}
              >
                🤖 {p.username}{p.personality ? ` · ${p.personality}` : ""}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
