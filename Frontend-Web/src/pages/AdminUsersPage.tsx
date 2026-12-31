import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  addAgentAdjustment,
  adjustUserBalance,
  closeAgentCycle,
  configureAgent,
  executeEstruturaBackfill,
  listAdminUsers,
  patchAdminUser,
  previewEstruturaBackfill,
  previewAgentCycle,
} from "@/api/client";
import type { AdminUserResponse, AgentModeSummary, EstruturaBackfillPreview } from "@/api/types";
import { formatAmountForMode, formatBrlFromCents, formatTableAmount } from "@/lib/money";
import { askConfirm } from "@/lib/confirm";
import { agentStatusLabel, isBotAccount, roleLabel, userStatusLabel } from "@/lib/adminLabels";
import { Notice } from "@/components/Notice";

type AgentMoneyMode = "play" | "real";

function monthInput(offset = 0) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    timeZone: "America/Sao_Paulo",
  }).formatToParts(new Date());
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 7);
}

function previousMonthInput() {
  return monthInput(-1);
}

function agentAmount(amount: number, mode: AgentMoneyMode) {
  return mode === "real" ? formatBrlFromCents(amount) : `${amount.toLocaleString("pt-BR")} pts`;
}

function parseAgentAmount(value: FormDataEntryValue | null, mode: AgentMoneyMode) {
  const raw = String(value ?? "");
  if (!(mode === "real" ? /^\d+(\.\d{1,2})?$/ : /^\d+$/).test(raw)) return null;
  const [whole, fraction = ""] = raw.split(".");
  const amount = mode === "real" ? Number(whole) * 100 + Number(fraction.padEnd(2, "0")) : Number(whole);
  return Number.isSafeInteger(amount) ? amount : null;
}

const WALLET_NAME = { pm_cash: "Treino · mesas", pm_mtt: "Treino · torneios", real: "Jogo Real" } as const;

export function AdminUsersPage() {
  const [users, setUsers] = useState<AdminUserResponse[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  /** Só a conta aberta mostra ações: menos toque errado e lista leve (31/12/2026). */
  const [openId, setOpenId] = useState<string | null>(null);
  const [showBots, setShowBots] = useState(false);
  const visible = showBots ? users : users.filter((u) => !isBotAccount(u.email));
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [backfill, setBackfill] = useState<EstruturaBackfillPreview | null>(null);
  const [backfillBusy, setBackfillBusy] = useState(false);
  const [agentBusy, setAgentBusy] = useState(false);
  const agentPending = useRef(false);
  const [closing, setClosing] = useState<{
    id: string; month: string; mode: AgentMoneyMode; summary: AgentModeSummary;
  } | null>(null);
  const [reconciled, setReconciled] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await listAdminUsers({
        q: q || undefined,
        status: status || undefined,
        limit: 200,
      });
      setUsers(res.users);
      setTotal(res.total);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    }
  }, [q, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadBackfill = useCallback(async () => {
    try {
      setBackfill(await previewEstruturaBackfill());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao carregar prévia da rede");
    }
  }, []);

  useEffect(() => {
    void loadBackfill();
  }, [loadBackfill]);

  async function onBackfill() {
    if (!backfill || backfill.unlinked_accounts === 0 || backfill.root_has_sponsor) return;
    const ok = await askConfirm({
      title: "Vincular contas antigas?",
      text: `${backfill.unlinked_accounts} conta(s) sem patrocinador passam para a rede de ${backfill.root_username}.`,
      action: "Vincular",
    });
    if (!ok) return;
    setBackfillBusy(true);
    setError(null);
    setMsg(null);
    try {
      const result = await executeEstruturaBackfill(backfill.root_user_id);
      setMsg(`${result.updated_accounts} conta(s) vinculada(s) a ${result.root_username}.`);
      await Promise.all([load(), loadBackfill()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao vincular as contas");
    } finally {
      setBackfillBusy(false);
    }
  }

  async function onStatus(user: AdminUserResponse, next: "active" | "suspended" | "banned") {
    const verb = { active: "Ativar", suspended: "Suspender", banned: "Banir" }[next];
    const ok = await askConfirm({
      title: `${verb} a conta de ${user.username}?`,
      text: `Situação hoje: ${userStatusLabel(user.status)}. Depois: ${userStatusLabel(next)}.`,
      action: `${verb} conta`,
      danger: next !== "active",
    });
    if (!ok) return;
    setError(null);
    setMsg(null);
    try {
      await patchAdminUser(user.id, { status: next });
      setMsg(`${user.username}: conta ${userStatusLabel(next).toLowerCase()}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    }
  }

  async function onRole(user: AdminUserResponse, next: string) {
    const ok = await askConfirm({
      title: `Mudar o papel de ${user.username}?`,
      text: `De ${roleLabel(user.role)} para ${roleLabel(next)}.${next === "admin" ? " Administrador mexe em saldo, contas e mesas." : ""}`,
      action: "Mudar papel",
      danger: next === "admin",
    });
    if (!ok) return;
    setError(null);
    setMsg(null);
    try {
      await patchAdminUser(user.id, { role: next });
      setMsg(`${user.username} agora é ${roleLabel(next).toLowerCase()}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    }
  }

  async function onAdjust(e: FormEvent<HTMLFormElement>, user: AdminUserResponse) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const reais = Number(fd.get("reais"));
    const reason = String(fd.get("reason") || "");
    const wallet = String(fd.get("wallet") || "") as "pm_cash" | "pm_mtt" | "real";
    if (!Number.isFinite(reais) || reais === 0) return;
    if (wallet !== "pm_cash" && wallet !== "pm_mtt" && wallet !== "real") {
      setError("Escolha a carteira (Treino · mesas, Treino · torneios ou Jogo Real).");
      return;
    }
    const cents = Math.round(reais * 100);
    const ok = await askConfirm({
      title: `${cents > 0 ? "Colocar" : "Tirar"} ${formatAmountForMode(Math.abs(cents), wallet)}?`,
      text: `Conta: ${user.username}. Carteira: ${WALLET_NAME[wallet]}. Motivo: ${reason}.`,
      action: cents > 0 ? "Colocar saldo" : "Tirar saldo",
      danger: cents < 0,
    });
    if (!ok) return;
    setError(null);
    setMsg(null);
    try {
      const res = await adjustUserBalance(user.id, cents, reason, wallet);
      setMsg(`${user.username}: ${WALLET_NAME[wallet]} agora tem ${formatAmountForMode(res.balance, res.wallet)}.`);
      form.reset();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro");
    }
  }

  async function onAgentStatus(user: AdminUserResponse, next: "inactive" | "active" | "suspended") {
    const ok = await askConfirm({
      title: `Mudar o Agente ZT de ${user.username}?`,
      text: `De «${agentStatusLabel(user.agent_status)}» para «${agentStatusLabel(next)}».`,
      action: "Mudar",
      danger: next === "suspended",
    });
    if (!ok) return;
    setError(null);
    setMsg(null);
    try {
      await configureAgent(user.id, { status: next });
      setMsg(`${user.username}: ${agentStatusLabel(next).toLowerCase()}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao alterar agente");
    }
  }

  async function onAgentTarget(e: FormEvent<HTMLFormElement>, id: string) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const mode = String(fd.get("agent_mode")) as AgentMoneyMode;
    const month = String(fd.get("agent_month"));
    const amount = parseAgentAmount(fd.get("agent_target"), mode);
    if ((mode !== "play" && mode !== "real") || !/^\d{4}-\d{2}$/.test(month)) return;
    if (amount === null || amount < 0) {
      setError("Informe pontos inteiros no Treino ou reais com até duas casas decimais.");
      return;
    }
    setError(null);
    setMsg(null);
    try {
      await configureAgent(id, {
        cycle_start: `${month}-01`,
        money_mode: mode,
        target_ngr_cents: amount,
      });
      setMsg(`Meta do ${mode === "real" ? "Jogo Real" : "Treino"} atualizada.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao definir meta");
    }
  }

  async function onAgentAdjustment(e: FormEvent<HTMLFormElement>, id: string) {
    e.preventDefault();
    if (agentPending.current) return;
    const form = e.currentTarget;
    const fd = new FormData(form);
    const mode = String(fd.get("adjustment_mode")) as AgentMoneyMode;
    const month = String(fd.get("adjustment_month"));
    const category = String(fd.get("adjustment_category")) as
      | "reward"
      | "refund"
      | "chargeback"
      | "tax"
      | "payment_cost"
      | "other";
    const amount = parseAgentAmount(fd.get("adjustment_amount"), mode);
    const note = String(fd.get("adjustment_note") || "");
    if ((mode !== "play" && mode !== "real") || !/^\d{4}-\d{2}$/.test(month)) return;
    if (amount === null || amount <= 0 || !note.trim()) {
      setError("Informe uma dedução positiva e seu motivo: pontos inteiros no Treino ou reais com até duas casas decimais.");
      return;
    }
    setError(null);
    setMsg(null);
    agentPending.current = true;
    setAgentBusy(true);
    try {
      const payload = {
        cycle_start: `${month}-01`,
        money_mode: mode,
        category,
        amount_cents: amount,
        note,
      };
      if (payload.amount_cents <= 0 || !Number.isSafeInteger(payload.amount_cents)) {
        throw new Error("Informe um valor válido: pontos inteiros no Treino ou reais com até duas casas decimais.");
      }
      const storageKey = `zt-agent-adjustment-${id}`;
      const fingerprint = JSON.stringify(payload);
      const saved = sessionStorage.getItem(storageKey);
      const pending = saved ? JSON.parse(saved) as { fingerprint: string; key: string } : null;
      const requestId = pending?.fingerprint === fingerprint ? pending.key : crypto.randomUUID();
      sessionStorage.setItem(storageKey, JSON.stringify({ fingerprint, key: requestId }));
      await addAgentAdjustment(id, { ...payload, request_id: requestId });
      sessionStorage.removeItem(storageKey);
      setMsg("Dedução de NGR registrada.");
      setClosing(null);
      form.reset();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao registrar dedução");
    } finally {
      agentPending.current = false;
      setAgentBusy(false);
    }
  }

  async function onAgentClose(e: FormEvent<HTMLFormElement>, id: string) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const mode = String(fd.get("close_mode")) as AgentMoneyMode;
    const month = String(fd.get("close_month"));
    if ((mode !== "play" && mode !== "real") || !/^\d{4}-\d{2}$/.test(month)) return;
    if (agentPending.current) return;
    setError(null);
    setMsg(null);
    agentPending.current = true;
    setAgentBusy(true);
    try {
      const summary = await previewAgentCycle(id, `${month}-01`, mode);
      setClosing({ id, month, mode, summary });
      setReconciled(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao consultar ciclo");
    } finally {
      agentPending.current = false;
      setAgentBusy(false);
    }
  }

  async function confirmAgentClose() {
    if (!closing || !reconciled || agentPending.current) return;
    agentPending.current = true;
    setAgentBusy(true);
    setError(null);
    try {
      const { id, month, mode, summary } = closing;
      const result = await closeAgentCycle(id, `${month}-01`, mode, summary);
      setMsg(
        `${result.already_closed ? "Ciclo já fechado" : "Ciclo fechado"}: ${result.commission_percent}% = ${agentAmount(result.commission_cents, mode)}.`,
      );
      setClosing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao fechar ciclo");
    } finally {
      agentPending.current = false;
      setAgentBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {closing && (
        <section className="zt-panel space-y-3 p-4" aria-label="Conferência do fechamento">
          <h2 className="font-semibold text-gold-bright">
            Conferência · {users.find((u) => u.id === closing.id)?.username ?? closing.id} · {closing.month} · {closing.mode === "play" ? "Treino grátis" : "Jogo Real"}
          </h2>
          <div className="grid gap-3 text-sm sm:grid-cols-4">
            <p>Receita: <strong>{agentAmount(closing.summary.gross_revenue_cents, closing.mode)}</strong></p>
            <p>Deduções: <strong>{agentAmount(closing.summary.deductions_cents, closing.mode)}</strong></p>
            <p>Receita líquida (NGR): <strong>{agentAmount(closing.summary.ngr_cents, closing.mode)}</strong></p>
            <p>Comissão ({closing.summary.commission_percent}%): <strong>{agentAmount(closing.summary.projected_commission_cents, closing.mode)}</strong></p>
          </div>
          <p className="text-xs text-felt-300">Meta: {agentAmount(closing.summary.target_ngr_cents, closing.mode)}. Fechamento a partir do dia 25 do mês seguinte, em ordem cronológica.</p>
          <ul className="max-h-52 space-y-1 overflow-y-auto text-xs text-felt-200">
            {closing.summary.adjustments.map((item) => <li key={item.id}>{item.note} · {agentAmount(item.amount_cents, closing.mode)}</li>)}
          </ul>
          <p className="text-xs text-felt-400">Exibidas até 100 deduções recentes. O total inclui todos os lançamentos.</p>
          {closing.summary.deductions_cents > closing.summary.gross_revenue_cents && (
            <p className="text-sm text-amber-200">Comissão zero. O déficit de {agentAmount(closing.summary.deductions_cents - closing.summary.gross_revenue_cents, closing.mode)} será descontado no próximo ciclo.</p>
          )}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={reconciled} onChange={(e) => setReconciled(e.target.checked)} />
            Conferi receitas, recompensas, estornos, tributos e custos atribuíveis deste ciclo.
          </label>
          <div className="flex gap-2">
            <button className="zt-btn-primary" disabled={!reconciled || agentBusy} onClick={() => void confirmAgentClose()}>Confirmar fechamento</button>
            <button className="zt-btn-secondary" disabled={agentBusy} onClick={() => setClosing(null)}>Cancelar</button>
          </div>
        </section>
      )}
      {backfill && backfill.unlinked_accounts > 0 && (
        <div className="zt-panel p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold text-gold-bright">Contas antigas sem patrocinador</p>
              <p className="mt-1 text-xs text-felt-300">
                {backfill.unlinked_accounts} conta(s) podem entrar na rede de {backfill.root_username}.
              </p>
              {backfill.root_has_sponsor && (
                <p className="mt-1 text-xs text-red-200">
                  A raiz já possui patrocinador. Revise a rede antes de executar.
                </p>
              )}
            </div>
            <button
              type="button"
              className="zt-btn-primary"
              disabled={
                backfillBusy || backfill.unlinked_accounts === 0 || backfill.root_has_sponsor
              }
              onClick={() => void onBackfill()}
            >
              {backfillBusy ? "Vinculando…" : "Vincular contas antigas"}
            </button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-[14rem] flex-1 text-sm sm:max-w-xs">
          Buscar por nome ou e-mail
          <input className="zt-input mt-1" type="search" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <label className="text-sm">
          Situação
          <select className="zt-input mt-1" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Todas</option>
            {["active", "suspended", "banned", "pending_email_verification"].map((s) => (
              <option key={s} value={s}>
                {userStatusLabel(s)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-h-[44px] items-center gap-2 text-sm">
          <input type="checkbox" checked={showBots} onChange={(e) => setShowBots(e.target.checked)} />
          Mostrar bots da casa
        </label>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {msg && <Notice tone="ok">{msg}</Notice>}
      <p className="text-sm text-felt-300">
        {visible.length} {visible.length === 1 ? "conta" : "contas"} na lista
        {users.length > visible.length ? `, ${users.length - visible.length} de bot escondidas` : ""}
        {total > users.length ? `. Só as ${users.length} primeiras de ${total}: use a busca para achar as outras` : ""}.
      </p>
      <ul className="space-y-2">
        {visible.map((u) => {
          const open = openId === u.id;
          return (
            <li key={u.id} className="zt-panel p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-cream">{u.username}</p>
                  <p className="break-all text-[13px] text-felt-300">{u.email}</p>
                  <p className="mt-1 flex flex-wrap gap-1">
                    <span className={u.status === "active" ? "zt-chip" : "zt-chip zt-chip-accent"}>{userStatusLabel(u.status)}</span>
                    {u.role !== "player" && <span className="zt-chip">{roleLabel(u.role)}</span>}
                    {u.agent_status !== "inactive" && <span className="zt-chip">{agentStatusLabel(u.agent_status)}</span>}
                    {!u.email_verified && <span className="zt-chip">E-mail não confirmado</span>}
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <span className="text-right text-[13px] text-felt-300">
                    Treino, mesas
                    <strong className="block text-base text-gold-soft">{formatTableAmount(u.balance)}</strong>
                  </span>
                  <button
                    type="button"
                    className="zt-btn-secondary"
                    aria-expanded={open}
                    aria-label={open ? `Fechar ${u.username}` : `Gerenciar ${u.username}`}
                    onClick={() => setOpenId(open ? null : u.id)}
                  >
                    {open ? "Fechar" : "Gerenciar"}
                  </button>
                </div>
              </div>

              {open && (
                <div className="mt-4 grid gap-5 border-t border-felt-700 pt-4 lg:grid-cols-2">
                  <section className="space-y-3">
                    <h3 className="font-semibold text-gold-bright">Acesso</h3>
                    <div className="flex flex-wrap gap-2">
                      {u.status !== "active" && (
                        <button type="button" className="zt-btn-primary" onClick={() => void onStatus(u, "active")}>
                          Ativar conta
                        </button>
                      )}
                      {u.status !== "suspended" && (
                        <button type="button" className="zt-btn-secondary" onClick={() => void onStatus(u, "suspended")}>
                          Suspender
                        </button>
                      )}
                      {u.status !== "banned" && (
                        <button type="button" className="zt-btn-danger" onClick={() => void onStatus(u, "banned")}>
                          Banir
                        </button>
                      )}
                    </div>
                    <label className="block max-w-xs text-sm">
                      Papel
                      <select className="zt-input mt-1" value={u.role} onChange={(e) => void onRole(u, e.target.value)}>
                        {["player", "moderator", "admin"].map((role) => (
                          <option key={role} value={role}>
                            {roleLabel(role)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </section>

                  <section className="space-y-3">
                    <h3 className="font-semibold text-gold-bright">Ajustar saldo</h3>
                    <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => void onAdjust(e, u)}>
                      <label className="text-sm">
                        Carteira
                        <select name="wallet" className="zt-input mt-1" defaultValue="pm_cash" required>
                          <option value="pm_cash">Treino · mesas</option>
                          <option value="pm_mtt">Treino · torneios</option>
                          <option value="real">Jogo Real</option>
                        </select>
                      </label>
                      <label className="text-sm">
                        Valor (use − para tirar)
                        <input name="reais" type="number" step="0.01" className="zt-input mt-1" required />
                      </label>
                      <label className="text-sm sm:col-span-2">
                        Motivo
                        <input name="reason" className="zt-input mt-1" required maxLength={200} />
                      </label>
                      <button type="submit" className="zt-btn-primary justify-self-start">
                        Ajustar saldo
                      </button>
                    </form>
                  </section>

                  <section className="space-y-3 lg:col-span-2">
                    <h3 className="font-semibold text-gold-bright">Agente ZT</h3>
                    <div className="flex flex-wrap items-end gap-4">
                      <label className="text-sm">
                        Situação
                        <select
                          className="zt-input mt-1"
                          value={u.agent_status}
                          onChange={(e) => void onAgentStatus(u, e.target.value as "inactive" | "active" | "suspended")}
                        >
                          {["inactive", "active", "suspended"].map((s) => (
                            <option key={s} value={s}>
                              {agentStatusLabel(s)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <p className="text-sm text-felt-300">
                        Meta atual: {agentAmount(u.agent_play_target_cents, "play")} no Treino e{" "}
                        {formatBrlFromCents(u.agent_real_target_cents)} no Jogo Real. Comissão a receber:{" "}
                        {formatBrlFromCents(u.agent_commission_balance_cents)}.
                      </p>
                    </div>
                    {u.agent_status !== "inactive" && (
                      <div className="grid gap-5 lg:grid-cols-3">
                        <form className="space-y-3" onSubmit={(e) => void onAgentTarget(e, u.id)}>
                          <h4 className="text-sm font-semibold text-cream">Definir meta de um mês futuro</h4>
                          <label className="block text-sm">
                            Modo
                            <select name="agent_mode" className="zt-input mt-1" defaultValue="play" onChange={(e) => {
                              const input = e.currentTarget.form?.elements.namedItem("agent_target");
                              if (input instanceof HTMLInputElement) input.step = e.target.value === "play" ? "1" : "0.01";
                            }}>
                              <option value="play">Treino (pontos inteiros)</option>
                              <option value="real">Jogo Real (reais)</option>
                            </select>
                          </label>
                          <label className="block text-sm">
                            Mês
                            <input name="agent_month" type="month" className="zt-input mt-1" defaultValue={monthInput(1)} min={monthInput(1)} required />
                          </label>
                          <label className="block text-sm">
                            Meta
                            <input name="agent_target" type="number" min="0" step="1" className="zt-input mt-1" required />
                          </label>
                          <button type="submit" className="zt-btn-secondary">
                            Definir meta
                          </button>
                        </form>
                        <form className="space-y-3" onSubmit={(e) => void onAgentAdjustment(e, u.id)}>
                          <h4 className="text-sm font-semibold text-cream">Lançar dedução do mês</h4>
                          <label className="block text-sm">
                            Modo
                            <select name="adjustment_mode" className="zt-input mt-1" defaultValue="play" onChange={(e) => {
                              const input = e.currentTarget.form?.elements.namedItem("adjustment_amount");
                              if (input instanceof HTMLInputElement) {
                                input.step = e.target.value === "play" ? "1" : "0.01";
                                input.min = e.target.value === "play" ? "1" : "0.01";
                              }
                            }}>
                              <option value="play">Treino (pontos inteiros)</option>
                              <option value="real">Jogo Real (reais)</option>
                            </select>
                          </label>
                          <label className="block text-sm">
                            Mês
                            <input name="adjustment_month" type="month" className="zt-input mt-1" defaultValue={previousMonthInput()} required />
                          </label>
                          <label className="block text-sm">
                            Tipo
                            <select name="adjustment_category" className="zt-input mt-1" defaultValue="reward">
                              <option value="reward">Recompensa</option>
                              <option value="refund">Estorno</option>
                              <option value="chargeback">Contestação de pagamento</option>
                              <option value="tax">Tributo</option>
                              <option value="payment_cost">Custo de pagamento</option>
                              <option value="other">Outro</option>
                            </select>
                          </label>
                          <label className="block text-sm">
                            Valor
                            <input name="adjustment_amount" type="number" min="1" step="1" className="zt-input mt-1" required />
                          </label>
                          <label className="block text-sm">
                            Motivo
                            <input name="adjustment_note" maxLength={240} className="zt-input mt-1" required />
                          </label>
                          <button type="submit" disabled={agentBusy} className="zt-btn-secondary">
                            Lançar dedução
                          </button>
                        </form>
                        <form className="space-y-3" onSubmit={(e) => void onAgentClose(e, u.id)}>
                          <h4 className="text-sm font-semibold text-cream">Fechar um mês</h4>
                          <label className="block text-sm">
                            Modo
                            <select name="close_mode" className="zt-input mt-1" defaultValue="play">
                              <option value="play">Treino</option>
                              <option value="real">Jogo Real</option>
                            </select>
                          </label>
                          <label className="block text-sm">
                            Mês
                            <input name="close_month" type="month" className="zt-input mt-1" defaultValue={previousMonthInput()} required />
                          </label>
                          <button type="submit" disabled={agentBusy} className="zt-btn-primary">
                            Conferir mês
                          </button>
                        </form>
                      </div>
                    )}
                  </section>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {visible.length === 0 && !error && <p className="text-sm text-felt-300">Nenhuma conta com essa busca.</p>}
    </div>
  );
}
