import { motion } from "motion/react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import {
  createDepositRequest,
  createPixDeposit,
  createPixWithdraw,
  requestPixWithdrawCode,
  fetchDepositInfo,
  fetchKyc,
  fetchMe,
  fetchWalletLedger,
  getPixDepositStatus,
  listMyDepositRequests,
  listMyWalletTransactions,
  simulatePixDeposit,
} from "@/api/client";
import type {
  DepositInfoResponse,
  DepositRequestResponse,
  KycStatusResponse,
  MeResponse,
  PixDepositResponse,
  PixDepositStatusResponse,
  WalletLedgerEntry,
  WalletTransactionItem,
} from "@/api/types";
import { NoIndex } from "@/components/NoIndex";
import { isAuthenticated } from "@/lib/auth";
import { clearMeCache } from "@/lib/me";
import { formatAmountForMode, formatBrlFromCents } from "@/lib/money";
import { depositRequestStatusLabel, providerStatusLabel, walletTxStatusLabel } from "@/lib/requestStatus";
import {
  buildWithdrawPayload,
  normalizeWithdrawCode,
  PIX_KEY_TYPES,
  translateWithdrawError,
  translateWithdrawCodeError,
  type PixKeyType,
} from "@/lib/pixWithdraw";
import { ledgerForMode, ledgerReasonLabel, ledgerWalletLabel } from "@/lib/walletLedger";
import { getWalletMode } from "@/lib/walletMode";

function maskPixKey(key: string): string {
  const k = key.trim();
  if (k.length <= 10) return "••••••••";
  return `${k.slice(0, 4)}••••••••${k.slice(-4)}`;
}

function formatDateTime(value: string): string {
  return new Date(value).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function WalletPage() {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [info, setInfo] = useState<DepositInfoResponse | null>(null);
  const [requests, setRequests] = useState<DepositRequestResponse[]>([]);
  const [ledger, setLedger] = useState<WalletTransactionItem[]>([]);
  const [movements, setMovements] = useState<WalletLedgerEntry[]>([]);
  const [openForm, setOpenForm] = useState(false);
  const [revealPix, setRevealPix] = useState(false);
  const [amountCents, setAmountCents] = useState(100_000);
  const [proof, setProof] = useState("");
  const [note, setNote] = useState("");
  const [taxNumber, setTaxNumber] = useState("");
  const [pixCharge, setPixCharge] = useState<PixDepositResponse | null>(null);
  const [pixStatus, setPixStatus] = useState<PixDepositStatusResponse | null>(null);
  const [withdrawAmount, setWithdrawAmount] = useState(100_000);
  const [withdrawPixKey, setWithdrawPixKey] = useState("");
  const [withdrawPixKeyType, setWithdrawPixKeyType] = useState<PixKeyType>("cpf");
  const [withdrawHolderCpf, setWithdrawHolderCpf] = useState("");
  const [withdrawCode, setWithdrawCode] = useState("");
  const [codeHint, setCodeHint] = useState<string | null>(null);
  const [codeWait, setCodeWait] = useState(0);
  const [sendingCode, setSendingCode] = useState(false);
  const [kyc, setKyc] = useState<KycStatusResponse | null>(null);
  const idempotencyKey = useRef(crypto.randomUUID());
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mode = getWalletMode();

  const maskedKey = useMemo(
    () => (info?.pix_key ? maskPixKey(info.pix_key) : ""),
    [info?.pix_key],
  );

  const statement = useMemo(() => {
    const manual = requests.map((r) => ({
      key: `manual-${r.id}`,
      date: r.created_at,
      settled: null as string | null,
      kind: "Pedido manual",
      amount: r.amount_cents,
      credited: null as number | null,
      status: depositRequestStatusLabel(r.status),
      info: r.admin_note || "Aguardando revisão",
    }));
    const auto = ledger.map((t) => {
      const fee =
        t.credited_amount_cents != null && t.credited_amount_cents < t.amount_cents
          ? t.amount_cents - t.credited_amount_cents
          : 0;
      return {
        key: `auto-${t.tx_id}`,
        date: t.created_at,
        settled: t.settled_at ?? null,
        kind: t.kind === "WITHDRAW" ? "Saque DePix" : "Depósito DePix",
        amount: t.amount_cents,
        credited: t.credited_amount_cents ?? null,
        status: walletTxStatusLabel(t.status),
        info:
          fee > 0 && t.credited_amount_cents != null
            ? `Creditado ${formatBrlFromCents(t.credited_amount_cents)} (taxa ${formatBrlFromCents(fee)})`
            : t.status === "PENDING" && t.credited_amount_cents != null
              ? "Creditado (provisório)"
            : t.status === "COMPLETED"
              ? "Liquidado"
              : providerStatusLabel(t.provider_status ?? t.status),
      };
    });
    return [...manual, ...auto].sort((a, b) => (a.date < b.date ? 1 : -1));
  }, [requests, ledger]);

  const load = useCallback(async () => {
    if (!isAuthenticated()) return;
    setError(null);
    try {
      clearMeCache();
      const [m, i, r, t] = await Promise.all([
        fetchMe(),
        fetchDepositInfo(),
        listMyDepositRequests(),
        listMyWalletTransactions(),
      ]);
      setMe(m);
      setInfo(i);
      setRequests(r);
      setLedger(t);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao carregar carteira");
    }
    // KYC só orienta o saque (status e final do CPF); falha aqui não bloqueia a carteira.
    fetchKyc()
      .then(setKyc)
      .catch(() => setKyc(null));
    // Extrato completo (livro único): falha aqui não bloqueia a carteira.
    fetchWalletLedger()
      .then(setMovements)
      .catch(() => setMovements([]));
  }, []);

  useEffect(() => {
    void load();
    const onMode = () => void load();
    window.addEventListener("wallet-mode-changed", onMode);
    return () => window.removeEventListener("wallet-mode-changed", onMode);
  }, [load]);

  useEffect(() => {
    if (!pixCharge || pixStatus?.status === "COMPLETED" || !info?.automated_available) return;
    let stopped = false;
    const poll = async () => {
      try {
        const status = await getPixDepositStatus(pixCharge.tx_id);
        if (stopped) return;
        setPixStatus(status);
        if (status.status === "COMPLETED") {
          setMsg(
            info.automated_mode === "production"
              ? "Pagamento liquidado pela DePix e saldo de Jogo Real creditado uma única vez."
              : "Pagamento de teste concluído e saldo de Jogo Real creditado uma única vez.",
          );
          await load();
        }
      } catch {
        // Falhas transitórias de polling não apagam a cobrança nem duplicam crédito.
      }
    };
    const timer = window.setInterval(() => void poll(), 10_000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [info?.automated_available, info?.automated_mode, load, pixCharge, pixStatus?.status]);

  // E-05: contagem até poder pedir outro código (a API espera 60 s).
  useEffect(() => {
    if (codeWait <= 0) return;
    const timer = window.setTimeout(() => setCodeWait((left) => left - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [codeWait]);

  if (!isAuthenticated()) {
    return (
      <div className="zt-panel p-8 text-center">
        <h1 className="text-xl font-bold text-gold-bright">Carteira</h1>
        <p className="mt-2 text-felt-300">Faça login para consultar saldos, depósitos e saques.</p>
        <Link to="/login" className="zt-btn-primary mt-4 inline-flex">
          Entrar
        </Link>
      </div>
    );
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      if (info?.automated_available) {
        const charge = await createPixDeposit(
          { amount: amountCents, payer_tax_number: taxNumber },
          idempotencyKey.current,
        );
        setPixCharge(charge);
        setPixStatus({
          tx_id: charge.tx_id,
          amount: charge.amount,
          status: "PENDING",
          provider_status: "PENDING",
          credited_amount_cents: null,
        });
        setTaxNumber("");
        setMsg(
          info.automated_mode === "production"
            ? "Cobrança PIX criada. Até R$ 50 o saldo entra ao confirmar o pagamento; o saque fica travado até liquidar."
            : "Cobrança de teste criada. Use o link ou simule o pagamento no sandbox.",
        );
      } else {
        await createDepositRequest({
          amount_cents: amountCents,
          proof_text: proof,
          player_note: note || undefined,
        });
        setMsg("Pedido enviado. Aguarde a verificação do comprovante.");
        setProof("");
        setNote("");
        setOpenForm(false);
        await load();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao enviar pedido");
    } finally {
      setBusy(false);
    }
  }

  async function copyChargePix() {
    if (!pixCharge?.pix_copy_paste) return;
    await navigator.clipboard.writeText(pixCharge.pix_copy_paste);
    setMsg("PIX copia e cola copiado.");
  }

  async function refreshChargeStatus(simulate = false) {
    if (!pixCharge) return;
    setBusy(true);
    setError(null);
    try {
      const status = simulate
        ? await simulatePixDeposit(pixCharge.tx_id)
        : await getPixDepositStatus(pixCharge.tx_id);
      setPixStatus(status);
      if (status.status === "COMPLETED") {
        setMsg(
          info?.automated_mode === "production"
            ? "Pagamento liquidado pela DePix e saldo de Jogo Real creditado uma única vez."
            : "Pagamento de teste concluído e saldo de Jogo Real creditado uma única vez.",
        );
        await load();
      } else {
        setMsg(`Situação atualizada: ${providerStatusLabel(status.provider_status ?? status.status)}.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao consultar cobrança");
    } finally {
      setBusy(false);
    }
  }

  function resetPixCharge() {
    setPixCharge(null);
    setPixStatus(null);
    idempotencyKey.current = crypto.randomUUID();
    setMsg(null);
    setError(null);
  }

  async function onSendWithdrawCode() {
    setSendingCode(true);
    setError(null);
    setMsg(null);
    try {
      const sent = await requestPixWithdrawCode();
      setCodeHint(`Enviamos o código para ${sent.email_hint}. Ele vale por ${Math.round(sent.expires_in / 60)} minutos.`);
      setCodeWait(60);
    } catch (err) {
      setError(err instanceof Error ? translateWithdrawCodeError(err.message) : "Falha ao enviar o código");
    } finally {
      setSendingCode(false);
    }
  }

  async function onWithdraw(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMsg(null);
    const built = buildWithdrawPayload({
      amountCents: withdrawAmount,
      keyType: withdrawPixKeyType,
      key: withdrawPixKey,
      holderCpf: withdrawHolderCpf,
      code: withdrawCode,
    });
    if (!built.ok) {
      setError(built.error);
      setBusy(false);
      return;
    }
    try {
      await createPixWithdraw(built.payload);
      setMsg(`Recebimento em até 24h.`);
      setWithdrawPixKey("");
      setWithdrawHolderCpf("");
      setWithdrawCode("");
      setCodeHint(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? translateWithdrawError(err.message) : "Falha no saque");
    } finally {
      setBusy(false);
    }
  }

  async function copyPix() {
    if (!info?.pix_key) return;
    try {
      await navigator.clipboard.writeText(info.pix_key);
      setMsg("Chave PIX copiada.");
    } catch {
      setMsg(`Chave: ${info.pix_key}`);
    }
  }

  return (
    <div className="space-y-4">
      <NoIndex />
      <header className="zt-lobby-head">
        <div>
          <p className="zt-lobby-eyebrow">
            <span className={mode === "real" ? "zt-mode-dot real" : "zt-mode-dot"} aria-hidden />
            {mode === "real" ? "Jogo Real" : "Treino grátis"}
          </p>
          <h1>Carteira</h1>
          <p className="zt-lobby-sub">
            Play Money e Jogo Real são saldos separados e nunca se misturam. O modo ativo é escolhido no topo da página.
          </p>
        </div>
      </header>

      {error && (
        <p className="rounded-sm border border-red-800 bg-red-950/40 px-3 py-2 text-sm text-red-200">{error}</p>
      )}
      {msg && (
        <p className="rounded-sm border border-emerald-800 bg-emerald-950/30 px-3 py-2 text-sm text-emerald-100">{msg}</p>
      )}

      <div className="zt-balance-grid">
        {(
          [
            ["play", "Treino grátis · Mesas", me ? (me.balance_pm_cash ?? me.balance) : null, "Fichas de diversão para as mesas cash."],
            ["play", "Treino grátis · Torneios", me ? (me.balance_pm_mtt ?? 0) : null, "Freerolls são grátis. Reentradas ilimitadas com saldo até o nível 6."],
            ["real", "Jogo Real", me ? (me.balance_real ?? 0) : null, "Saldo em reais, usado só nas mesas e torneios de Jogo Real."],
          ] as [string, string, number | null, string][]
        ).map(([kind, label, value, note], index) => (
          <motion.div
            key={label}
            className={`zt-balance-card ${kind} ${kind === mode ? "active" : ""}`}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: index * 0.06 }}
          >
            <span className="zt-balance-label">{label}</span>
            {/* «R$» só no saldo do Jogo Real; o Play Money mostra só o número (02/12/2026). */}
            <strong className="zt-balance-value">{value === null ? "…" : formatAmountForMode(value, kind)}</strong>
            <span className="zt-balance-note">
              {kind === "play" && value === 0 ? "Zerou. Aguarde a renovação diária à 00:00 (Brasília) para 150 fichas." : note}
            </span>
          </motion.div>
        ))}
      </div>

      <p className="text-[11px] text-felt-500">
        Play Money renova todo dia à meia-noite (Brasília): 150 fichas para cash e 150 para torneio.
        Sem rebuy — zerou, espera virar o dia. Entradas e reentradas são ilimitadas enquanto houver
        saldo (freerolls grátis; rebuy de torneio até o nível 6).
      </p>

      {mode === "real" ? (
        <div className="zt-wallet-real">
          <section className="zt-panel zt-wallet-card">
          <div>
            <p className="zt-wallet-step">Entrada</p>
            <h2 className="zt-wallet-title">Depositar via Pix</h2>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-felt-200">
              O depósito entra no saldo de Jogo Real. A cobrança informa o status e o valor
              efetivamente creditado; quando houver taxa do provedor, ela aparece no extrato.{" "}
              <Link to="/jogo-responsavel" className="font-semibold text-gold-soft underline">
                Jogue com limites definidos
              </Link>
              . Para depositar ou jogar com saldo real, conclua antes a{" "}
              <Link to="/verificacao" className="font-semibold text-gold-soft underline">
                verificação da conta
              </Link>
              ; o Play Money continua disponível enquanto a análise estiver pendente.
            </p>
          </div>
          <button
            type="button"
            className="zt-btn-primary"
            disabled={!info}
            onClick={() => {
              setOpenForm((v) => !v);
              setRevealPix(false);
            }}
          >
            {openForm ? "Fechar depósito" : "Iniciar depósito Pix"}
          </button>

          {openForm && info && (
            <div className="space-y-3 border-t border-felt-600 pt-3">
              {!info.available && !info.automated_available ? (
                <p className="text-sm text-amber-100">{info.instructions}</p>
              ) : info.automated_available ? (
                <>
                  <div className="rounded-sm border border-sky-800 bg-sky-950/30 p-3">
                    <div className="text-xs font-semibold uppercase text-sky-200">
                      {info.automated_mode === "production" ? "DePix · Pagamento real" : "DePix Sandbox"}
                    </div>
                    <p className="mt-1 text-xs text-felt-300">{info.instructions}</p>
                    <p className="mt-2 text-sm font-semibold text-cream" data-testid="depix-purchase-notice">
                      Ao pagar o Pix, você compra DePix, um ativo digital que vale sempre 1 real. O DePix comprado
                      vira saldo na sua carteira Zero Tilt.
                    </p>
                    <p className="mt-1 text-[11px] text-felt-400">
                      O CPF/CNPJ é enviado somente à DePix para gerar a cobrança e não é salvo pela plataforma.
                    </p>
                  </div>

                  {!pixCharge ? (
                    <form className="space-y-3" onSubmit={(e) => void onSubmit(e)}>
                      <div>
                        <div className="zt-label">Valor</div>
                        <div className="mb-2 flex flex-wrap gap-1">
                          {info.presets_cents.map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              className={amountCents === preset ? "zt-tab zt-tab-active flex-none!" : "zt-tab flex-none!"}
                              onClick={() => setAmountCents(preset)}
                            >
                              {formatBrlFromCents(preset)}
                            </button>
                          ))}
                        </div>
                        <input
                          type="number"
                          min={5}
                          max={info.max_cents / 100}
                          step={0.01}
                          className="zt-input max-w-xs"
                          value={(amountCents / 100).toFixed(2)}
                          onChange={(e) => setAmountCents(Math.round(Number(e.target.value || 0) * 100))}
                        />
                      </div>
                      <div>
                        <label className="zt-label" htmlFor="payer-tax-number">CPF ou CNPJ do pagador</label>
                        <input
                          id="payer-tax-number"
                          className="zt-input max-w-sm"
                          value={taxNumber}
                          onChange={(e) => setTaxNumber(e.target.value)}
                          autoComplete="off"
                          inputMode="text"
                          minLength={11}
                          maxLength={18}
                          required
                          placeholder="Somente para gerar a cobrança PIX"
                        />
                      </div>
                      <button type="submit" className="zt-btn-primary" disabled={busy}>
                        {busy
                          ? "Gerando…"
                          : info.automated_mode === "production"
                            ? "Gerar cobrança PIX"
                            : "Gerar cobrança PIX de teste"}
                      </button>
                    </form>
                  ) : (
                    <div className="space-y-3 rounded-sm border border-rail/60 bg-felt-950 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-[10px] uppercase text-felt-400">Cobrança</div>
                          <div className="font-mono text-sm text-gold-soft">{formatBrlFromCents(pixCharge.amount)}</div>
                          {pixStatus?.status === "PENDING" && pixStatus.credited_amount_cents != null && (
                            <div className="font-mono text-xs text-felt-300">
                              Creditado {formatBrlFromCents(pixStatus.credited_amount_cents)} (provisório; saque
                              travado até liquidar)
                            </div>
                          )}
                          {pixStatus?.status === "COMPLETED" &&
                            pixStatus.credited_amount_cents != null &&
                            pixStatus.credited_amount_cents < pixCharge.amount && (
                              <div className="font-mono text-xs text-felt-300">
                                Creditado {formatBrlFromCents(pixStatus.credited_amount_cents)} (taxa DePix{" "}
                                {formatBrlFromCents(pixCharge.amount - pixStatus.credited_amount_cents)})
                              </div>
                            )}
                        </div>
                        <div className="font-mono text-xs text-sky-200">
                          {pixStatus?.provider_status ?? "PENDING"}
                        </div>
                      </div>
                      <textarea
                        className="zt-input min-h-[90px] break-all font-mono text-xs"
                        value={pixCharge.pix_copy_paste}
                        readOnly
                        aria-label="PIX copia e cola"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className="zt-btn-secondary py-1! text-xs!" onClick={() => void copyChargePix()}>
                          Copiar PIX
                        </button>
                        {pixCharge.payment_url && (
                          <a className="zt-btn-secondary py-1! text-xs!" href={pixCharge.payment_url} target="_blank" rel="noreferrer">
                            Abrir pagamento
                          </a>
                        )}
                        <button type="button" className="zt-btn-secondary py-1! text-xs!" disabled={busy} onClick={() => void refreshChargeStatus(false)}>
                          Atualizar status
                        </button>
                        {info.automated_mode === "sandbox" && pixStatus?.status !== "COMPLETED" && (
                          <button type="button" className="zt-btn-primary py-1! text-xs!" disabled={busy} onClick={() => void refreshChargeStatus(true)}>
                            Simular pagamento
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] text-felt-400">
                        Expira em {formatDateTime(pixCharge.expires_at)}.
                        {info.automated_mode === "production"
                          ? " Até R$ 50 as fichas entram ao confirmar o PIX; o saque fica travado até a liquidação final. Acima disso o crédito espera a liquidação. Valor creditado é o líquido (descontada a taxa DePix)."
                          : " A simulação não movimenta dinheiro real."}
                      </p>
                      <button type="button" className="text-xs text-gold-soft underline" onClick={resetPixCharge}>
                        Criar nova cobrança
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <p className="text-xs text-felt-300">{info.instructions}</p>
                  <div className="rounded-sm border border-rail/60 bg-felt-950 p-3">
                    <div className="text-[10px] uppercase text-felt-400">Recebedor</div>
                    <div className="font-semibold text-cream">{info.receiver_name}</div>
                    <div className="mt-2 text-[10px] uppercase text-felt-400">Chave PIX</div>
                    <div className="break-all font-mono text-sm text-gold-soft">
                      {revealPix ? info.pix_key : maskedKey}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      <button type="button" className="zt-btn-secondary py-1! text-xs!" onClick={() => setRevealPix((value) => !value)}>
                        {revealPix ? "Ocultar" : "Mostrar chave"}
                      </button>
                      <button type="button" className="zt-btn-secondary py-1! text-xs!" onClick={() => void copyPix()}>
                        Copiar chave
                      </button>
                    </div>
                  </div>
                  <form className="space-y-3" onSubmit={(e) => void onSubmit(e)}>
                    <div>
                      <div className="zt-label">Valor</div>
                      <input
                        type="number"
                        min={1}
                        step={1}
                        className="zt-input max-w-xs"
                        value={(amountCents / 100).toFixed(2)}
                        onChange={(e) => setAmountCents(Math.round(Number(e.target.value || 0) * 100))}
                      />
                    </div>
                    <div>
                      <label className="zt-label" htmlFor="proof">Comprovante (obrigatório)</label>
                      <textarea
                        id="proof"
                        className="zt-input min-h-[100px]"
                        placeholder="Cole protocolo E2E / texto do comprovante PIX"
                        value={proof}
                        onChange={(e) => setProof(e.target.value)}
                        required
                        minLength={8}
                        maxLength={4000}
                      />
                    </div>
                    <div>
                      <label className="zt-label" htmlFor="note">Observação (opcional)</label>
                      <input id="note" className="zt-input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
                    </div>
                    <button type="submit" className="zt-btn-primary" disabled={busy}>
                      {busy ? "Enviando…" : "Enviar pedido para verificação"}
                    </button>
                  </form>
                </>
              )}
            </div>
          )}
          </section>
          {mode === "real" && (
            <section className="zt-panel zt-wallet-card">
              <div>
                <p className="zt-wallet-step">Saída</p>
                <h2 className="zt-wallet-title">Saque Pix</h2>
              </div>
              <p className="text-xs text-amber-100 rounded-sm border border-amber-700/60 bg-amber-950/30 px-3 py-2">
                O saque só pode ir para uma chave Pix <strong>do mesmo CPF do seu cadastro</strong>
                {kyc?.tax_id_last4 ? <> (final {kyc.tax_id_last4})</> : null}. Chaves de outra pessoa ou de
                CNPJ são recusadas. Recebimento em até 24h.
              </p>
              {kyc && kyc.status !== "verified" && (
                <p className="text-xs text-red-200 rounded-sm border border-red-700/60 bg-red-950/30 px-3 py-2">
                  Para sacar, conclua a verificação de identidade.{" "}
                  <Link to="/verificacao" className="underline">
                    Ir para a verificação
                  </Link>
                </p>
              )}
              <form className="space-y-3" onSubmit={(e) => void onWithdraw(e)}>
                <div>
                  <label className="zt-label" htmlFor="withdraw-amount">Valor do saque</label>
                  <input
                    id="withdraw-amount"
                    type="number"
                    min={1}
                    step={1}
                    className="zt-input max-w-xs"
                    value={(withdrawAmount / 100).toFixed(2)}
                    onChange={(e) => setWithdrawAmount(Math.round(Number(e.target.value || 0) * 100))}
                    required
                  />
                </div>
                <div>
                  <label className="zt-label" htmlFor="withdraw-pix-type">Tipo da chave Pix</label>
                  <select
                    id="withdraw-pix-type"
                    className="zt-input max-w-xs"
                    value={withdrawPixKeyType}
                    onChange={(e) => setWithdrawPixKeyType(e.target.value as PixKeyType)}
                  >
                    {PIX_KEY_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="zt-label" htmlFor="withdraw-pix-key">
                    {withdrawPixKeyType === "cpf" ? "Seu CPF (chave Pix)" : "Sua chave Pix (para receber)"}
                  </label>
                  <input
                    id="withdraw-pix-key"
                    className="zt-input max-w-sm"
                    value={withdrawPixKey}
                    onChange={(e) => setWithdrawPixKey(e.target.value)}
                    placeholder={withdrawPixKeyType === "cpf" ? "000.000.000-00" : "Cole sua chave Pix"}
                    inputMode={withdrawPixKeyType === "cpf" ? "numeric" : undefined}
                    required
                    minLength={5}
                  />
                </div>
                {withdrawPixKeyType !== "cpf" && (
                  <div>
                    <label className="zt-label" htmlFor="withdraw-holder-cpf">CPF do titular da chave</label>
                    <input
                      id="withdraw-holder-cpf"
                      className="zt-input max-w-xs"
                      value={withdrawHolderCpf}
                      onChange={(e) => setWithdrawHolderCpf(e.target.value)}
                      placeholder="000.000.000-00"
                      inputMode="numeric"
                      required
                    />
                    <p className="mt-1 text-xs text-felt-300">
                      Precisa ser o CPF do seu cadastro; é enviado somente à DePix para o pagamento.
                    </p>
                  </div>
                )}
                <div>
                  <label className="zt-label" htmlFor="withdraw-code">Código de confirmação (e-mail)</label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      id="withdraw-code"
                      className="zt-input max-w-[10rem] font-mono tracking-[0.3em]"
                      value={withdrawCode}
                      onChange={(e) => setWithdrawCode(normalizeWithdrawCode(e.target.value))}
                      placeholder="000000"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      required
                    />
                    <button
                      type="button"
                      className="zt-btn-secondary"
                      onClick={() => void onSendWithdrawCode()}
                      disabled={sendingCode || codeWait > 0}
                    >
                      {sendingCode
                        ? "Enviando…"
                        : codeWait > 0
                          ? `Reenviar em ${codeWait} s`
                          : codeHint
                            ? "Reenviar código"
                            : "Enviar código para o e-mail"}
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-felt-300" aria-live="polite">
                    {codeHint ??
                      "Por segurança, todo saque pede um código enviado ao e-mail da sua conta. Nunca passe esse código a ninguém."}
                  </p>
                </div>
                <button type="submit" className="zt-btn-primary" disabled={busy}>
                  {busy ? "Enviando…" : "Solicitar saque"}
                </button>
              </form>
            </section>
          )}

          <div className="zt-panel zt-wallet-statement overflow-hidden">
            <div className="zt-panel-title">Extrato (Jogo Real)</div>
            <div className="zt-table-wrap">
              <table className="zt-lobby-table">
                <thead>
                  <tr>
                    <th>Pedido em</th>
                    <th>Tipo</th>
                    <th>Valor</th>
                    <th>Situação</th>
                    <th>Creditado em</th>
                    <th>Detalhes</th>
                  </tr>
                </thead>
                <tbody>
                  {statement.length === 0 ? (
                    <tr className="cursor-default!">
                      <td colSpan={6} className="text-felt-400">Nenhuma movimentação ainda</td>
                    </tr>
                  ) : (
                    statement.map((r) => (
                      <tr key={r.key} className="cursor-default!">
                        <td className="text-xs text-felt-300">{formatDateTime(r.date)}</td>
                        <td className="text-xs">{r.kind}</td>
                        <td className="font-mono text-gold-soft">{formatBrlFromCents(r.amount)}</td>
                        <td className="text-xs">{r.status}</td>
                        <td className="text-xs text-felt-300">
                          {r.settled ? formatDateTime(r.settled) : "—"}
                        </td>
                        <td className="text-xs text-felt-400">{r.info}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <div className="zt-panel p-4 text-sm text-felt-300">
          Em <strong className="text-cream">Play Money</strong> não há compra. As fichas renovam diariamente.
          Para depositar via PIX, mude o header para <strong className="text-cream">Jogo Real</strong>.
        </div>
      )}

      <div className="zt-panel zt-wallet-statement overflow-hidden">
        <div className="zt-panel-title">Extrato completo</div>
        <p className="px-4 pt-2 text-xs text-felt-400">
          Toda mudança de saldo, com o saldo depois de cada uma: mesa, torneio, PIX, depósitos,
          ajustes e a renovação diária do Play Money.
        </p>
        <div className="zt-table-wrap">
          <table className="zt-lobby-table">
            <thead>
              <tr>
                <th>Data</th>
                <th>Carteira</th>
                <th>Movimento</th>
                <th>Valor</th>
                <th>Saldo depois</th>
              </tr>
            </thead>
            <tbody>
              {ledgerForMode(movements, mode).length === 0 ? (
                <tr className="cursor-default!">
                  <td colSpan={5} className="text-felt-400">Nenhuma movimentação ainda</td>
                </tr>
              ) : (
                ledgerForMode(movements, mode).map((row) => (
                  <tr key={row.id} className="cursor-default!">
                    <td className="text-xs text-felt-300">{formatDateTime(row.created_at)}</td>
                    <td className="text-xs">{ledgerWalletLabel(row.wallet)}</td>
                    <td className="text-xs">{ledgerReasonLabel(row.reason)}</td>
                    <td className={`font-mono ${row.amount_cents < 0 ? "text-red-300" : "text-gold-soft"}`}>
                      {row.amount_cents > 0 ? "+" : "−"}
                      {formatAmountForMode(Math.abs(row.amount_cents), row.wallet)}
                    </td>
                    <td className="font-mono text-xs text-felt-300">
                      {formatAmountForMode(row.balance_after_cents, row.wallet)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
