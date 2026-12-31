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
import { formatAmountForMode, formatBrlFromCents, parseBrlToCents } from "@/lib/money";
import { depositRequestStatusLabel, providerStatusLabel, walletTxStatusLabel } from "@/lib/requestStatus";
import {
  buildWithdrawPayload,
  normalizeWithdrawCode,
  PIX_KEY_TYPES,
  translateWithdrawError,
  translateWithdrawCodeError,
  type PixKeyType,
} from "@/lib/pixWithdraw";
import { ledgerForMode, ledgerReasonLabel } from "@/lib/walletLedger";
import { getWalletMode } from "@/lib/walletMode";
import { TrainingButton } from "@/components/TrainingButton";
import { Notice } from "@/components/Notice";

/** Mínimo da cobrança Pix automática, o mesmo do servidor. */
const MIN_PIX_DEPOSIT_CENTS = 500;
const STATEMENT_PAGE = 10;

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
  const [panel, setPanel] = useState<"deposit" | "withdraw" | null>(null);
  const [revealPix, setRevealPix] = useState(false);
  // Texto livre, sem valor pronto: quem decide quanto é o jogador (31/12/2026).
  const [amountText, setAmountText] = useState("");
  const amountCents = parseBrlToCents(amountText) ?? 0;
  const [proof, setProof] = useState("");
  const [note, setNote] = useState("");
  const [taxNumber, setTaxNumber] = useState("");
  const [pixCharge, setPixCharge] = useState<PixDepositResponse | null>(null);
  const [pixStatus, setPixStatus] = useState<PixDepositStatusResponse | null>(null);
  const [withdrawText, setWithdrawText] = useState("");
  const withdrawAmount = parseBrlToCents(withdrawText) ?? 0;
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
  const [shown, setShown] = useState(STATEMENT_PAGE);
  const mode = getWalletMode();
  const noticeRef = useRef<HTMLDivElement>(null);

  // O botão fica no fim do formulário: o aviso precisa vir para a tela.
  useEffect(() => {
    if (error || msg) noticeRef.current?.scrollIntoView({ block: "nearest" });
  }, [error, msg]);

  const maskedKey = useMemo(
    () => (info?.pix_key ? maskPixKey(info.pix_key) : ""),
    [info?.pix_key],
  );

  const statement = useMemo(() => {
    const manual = requests.map((r) => ({
      key: `manual-${r.id}`,
      date: r.created_at,
      settled: null as string | null,
      kind: "Pedido de depósito",
      amount: r.amount_cents,
      credited: null as number | null,
      status: depositRequestStatusLabel(r.status),
      // «approved» é a nota que o servidor grava sozinho; só interessa o texto escrito por alguém.
      info: r.admin_note && r.admin_note !== "approved" ? r.admin_note : "",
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
        kind: t.kind === "WITHDRAW" ? "Saque Pix" : "Depósito Pix",
        amount: t.amount_cents,
        credited: t.credited_amount_cents ?? null,
        status: walletTxStatusLabel(t.status),
        info:
          fee > 0 && t.credited_amount_cents != null
            ? `Creditado ${formatBrlFromCents(t.credited_amount_cents)} (taxa ${formatBrlFromCents(fee)})`
            : t.status === "PENDING" && t.credited_amount_cents != null
              ? "Creditado, ainda em confirmação"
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
              ? "Pagamento confirmado. O valor já está no seu saldo de Jogo Real."
              : "Pagamento de teste concluído. O valor já está no seu saldo de Jogo Real.",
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
    setError(null);
    setMsg(null);
    const min = info?.automated_available ? MIN_PIX_DEPOSIT_CENTS : 100;
    if (amountCents < min || (info?.automated_available && amountCents > info.max_cents)) {
      setError(
        info?.automated_available
          ? `Digite um valor entre ${formatBrlFromCents(min)} e ${formatBrlFromCents(info.max_cents)}.`
          : `Digite um valor de pelo menos ${formatBrlFromCents(min)}.`,
      );
      return;
    }
    setBusy(true);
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
            ? "Cobrança Pix criada. Copie o código e pague no app do seu banco."
            : "Cobrança de teste criada. Use o link ou simule o pagamento.",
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
        setPanel(null);
        setAmountText("");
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
    setMsg("Código Pix copiado.");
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
            ? "Pagamento confirmado. O valor já está no seu saldo de Jogo Real."
            : "Pagamento de teste concluído. O valor já está no seu saldo de Jogo Real.",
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
      setMsg(`Saque de ${formatBrlFromCents(withdrawAmount)} pedido. Você recebe em até 24 horas.`);
      setWithdrawText("");
      setPanel(null);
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
      setMsg("Chave Pix copiada.");
    } catch {
      setMsg(`Chave: ${info.pix_key}`);
    }
  }

  const movementRows = ledgerForMode(movements, mode);
  const needsKyc = kyc != null && kyc.status !== "verified";
  const kycStep = (
    <div className="space-y-3">
      <p className="text-sm">
        {kyc?.status === "pending"
          ? "Sua verificação de identidade está em análise. Depósito e saque abrem quando ela for aprovada."
          : "Antes de depositar ou sacar, verifique sua identidade. É uma vez só."}
      </p>
      <div className="flex flex-wrap gap-2">
        {kyc?.status !== "pending" && (
          <Link to="/verificacao" className="zt-btn-primary">
            Verificar identidade
          </Link>
        )}
        <TrainingButton className="zt-btn-secondary" />
      </div>
    </div>
  );

  function openPanel(next: "deposit" | "withdraw") {
    setPanel((current) => (current === next ? null : next));
    setRevealPix(false);
    setError(null);
    setMsg(null);
  }

  return (
    <div className="space-y-4">
      <NoIndex />
      <header>
        <h1 className="zt-page-title">Carteira</h1>
      </header>

      {mode === "real" ? (
        <div className="zt-balance-card real active">
          <span className="zt-balance-label">Saldo do Jogo Real</span>
          <strong className="zt-balance-value">{me ? formatAmountForMode(me.balance_real ?? 0, "real") : "…"}</strong>
          <span className="zt-balance-note">Usado só nas mesas e nos torneios de Jogo Real.</span>
          <div className="zt-balance-actions">
            <button
              type="button"
              className={panel === "withdraw" ? "zt-btn-secondary" : "zt-btn-primary"}
              aria-expanded={panel === "deposit"}
              disabled={!info}
              onClick={() => openPanel("deposit")}
            >
              Depositar
            </button>
            <button
              type="button"
              className={panel === "withdraw" ? "zt-btn-primary" : "zt-btn-secondary"}
              aria-expanded={panel === "withdraw"}
              onClick={() => openPanel("withdraw")}
            >
              Sacar
            </button>
          </div>
        </div>
      ) : (
        <div className="zt-balance-grid">
          {(
            [
              ["Mesas", me ? (me.balance_pm_cash ?? me.balance) : null, "Fichas para as mesas cash."],
              ["Torneios", me ? (me.balance_pm_mtt ?? 0) : null, "Freeroll é grátis. Reentrada até o nível 6."],
            ] as [string, number | null, string][]
          ).map(([label, value, hint]) => (
            <div key={label} className="zt-balance-card play active">
              <span className="zt-balance-label">Treino grátis · {label}</span>
              <strong className="zt-balance-value">{value === null ? "…" : formatAmountForMode(value, "play")}</strong>
              <span className="zt-balance-note">
                {value === 0 ? "Acabou. Volta a 150 fichas à meia-noite (Brasília)." : hint}
              </span>
            </div>
          ))}
        </div>
      )}

      <p className="zt-wallet-other">
        {mode === "real" ? (
          <>
            No Treino grátis você tem{" "}
            <strong>{me ? formatAmountForMode(me.balance_pm_cash ?? me.balance, "play") : "…"}</strong> fichas para mesas e{" "}
            <strong>{me ? formatAmountForMode(me.balance_pm_mtt ?? 0, "play") : "…"}</strong> para torneios.
          </>
        ) : (
          <>
            No Jogo Real você tem <strong>{me ? formatAmountForMode(me.balance_real ?? 0, "real") : "…"}</strong>. Para
            depositar ou sacar, escolha Jogo Real no topo da página. O Treino grátis (o «Play Money» das aulas e dos Termos)
            volta a 150 fichas em cada saldo todo dia, à meia-noite de Brasília.
          </>
        )}{" "}
        Os saldos nunca se misturam.
      </p>

      <div ref={noticeRef} className="scroll-mt-24 empty:hidden">
        {error && <Notice tone="error">{error}</Notice>}
        {msg && <Notice tone="ok">{msg}</Notice>}
      </div>

      {mode === "real" && panel === "deposit" && info && (
        <section className="zt-panel zt-wallet-card" aria-labelledby="deposit-title">
          <h2 id="deposit-title" className="zt-wallet-title">
            Depositar por Pix
          </h2>
          {info.automated_available && needsKyc ? (
            kycStep
          ) : !info.available && !info.automated_available ? (
            <p className="text-sm text-amber-100">{info.instructions}</p>
          ) : info.automated_available ? (
            !pixCharge ? (
              <form className="space-y-4" onSubmit={(e) => void onSubmit(e)}>
                <p className="text-sm font-semibold text-cream" data-testid="depix-purchase-notice">
                  Ao pagar o Pix, você compra DePix, um ativo digital que vale sempre 1 real. O DePix comprado vira saldo na
                  sua carteira Zero Tilt.
                </p>
                <div>
                  <label className="zt-label" htmlFor="deposit-amount">
                    Quanto depositar
                  </label>
                  <div className="mb-2 flex flex-wrap gap-2">
                    {info.presets_cents.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        aria-pressed={amountCents === preset}
                        className={amountCents === preset ? "zt-btn-primary" : "zt-btn-secondary"}
                        onClick={() => setAmountText(formatBrlFromCents(preset).replace("R$ ", ""))}
                      >
                        {formatBrlFromCents(preset)}
                      </button>
                    ))}
                  </div>
                  <input
                    id="deposit-amount"
                    inputMode="decimal"
                    placeholder="Outro valor, em reais"
                    className="zt-input max-w-xs"
                    value={amountText}
                    onChange={(e) => setAmountText(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="zt-label" htmlFor="payer-tax-number">
                    CPF ou CNPJ de quem paga
                  </label>
                  <input
                    id="payer-tax-number"
                    className="zt-input max-w-xs"
                    value={taxNumber}
                    onChange={(e) => setTaxNumber(e.target.value)}
                    autoComplete="off"
                    inputMode="text"
                    minLength={11}
                    maxLength={18}
                    required
                  />
                  <p className="mt-1 text-[13px] text-felt-300">
                    Vai só para a DePix, para gerar a cobrança. A plataforma não guarda.
                  </p>
                </div>
                <button type="submit" className="zt-btn-primary" disabled={busy}>
                  {busy
                    ? "Gerando…"
                    : `Gerar Pix${info.automated_mode === "production" ? "" : " de teste"}${amountCents > 0 ? ` de ${formatBrlFromCents(amountCents)}` : ""}`}
                </button>
                <p className="text-[13px] text-felt-300">
                  {info.automated_mode === "production"
                    ? "Até R$ 50 o saldo entra assim que o Pix é confirmado, e o saque desse valor espera a liquidação final. Acima disso, o saldo entra na liquidação. A taxa da DePix é descontada do valor."
                    : "Ambiente de teste: não movimenta dinheiro real."}{" "}
                  <Link to="/jogo-responsavel" className="font-semibold text-gold-soft underline">
                    Defina seus limites
                  </Link>
                  .
                </p>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <strong className="text-2xl text-cream">{formatBrlFromCents(pixCharge.amount)}</strong>
                  <span className="text-sm font-semibold text-gold-soft">
                    {providerStatusLabel(pixStatus?.provider_status ?? "PENDING")}
                  </span>
                </div>
                {pixStatus?.credited_amount_cents != null &&
                  (pixStatus.status === "PENDING" ? (
                    <p className="text-sm">
                      Creditado {formatBrlFromCents(pixStatus.credited_amount_cents)}, ainda em confirmação. O saque desse
                      valor abre quando o Pix for liquidado.
                    </p>
                  ) : pixStatus.status === "COMPLETED" && pixStatus.credited_amount_cents < pixCharge.amount ? (
                    <p className="text-sm">
                      Creditado {formatBrlFromCents(pixStatus.credited_amount_cents)} (taxa DePix de{" "}
                      {formatBrlFromCents(pixCharge.amount - pixStatus.credited_amount_cents)}).
                    </p>
                  ) : null)}
                <textarea
                  className="zt-input min-h-[90px] break-all font-mono text-[13px]"
                  value={pixCharge.pix_copy_paste}
                  readOnly
                  aria-label="Código Pix copia e cola"
                />
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="zt-btn-primary" onClick={() => void copyChargePix()}>
                    Copiar código Pix
                  </button>
                  {pixCharge.payment_url && (
                    <a className="zt-btn-secondary" href={pixCharge.payment_url} target="_blank" rel="noreferrer">
                      Abrir pagamento
                    </a>
                  )}
                  <button type="button" className="zt-btn-secondary" disabled={busy} onClick={() => void refreshChargeStatus(false)}>
                    Já paguei, conferir
                  </button>
                  {info.automated_mode === "sandbox" && pixStatus?.status !== "COMPLETED" && (
                    <button type="button" className="zt-btn-secondary" disabled={busy} onClick={() => void refreshChargeStatus(true)}>
                      Simular pagamento
                    </button>
                  )}
                </div>
                <p className="text-[13px] text-felt-300">
                  Vale até {formatDateTime(pixCharge.expires_at)}. A tela confere sozinha a cada 10 segundos.
                </p>
                <button type="button" className="text-sm text-gold-soft underline" onClick={resetPixCharge}>
                  Fazer outra cobrança
                </button>
              </div>
            )
          ) : (
            <>
              <p className="text-sm">{info.instructions}</p>
              <dl className="space-y-2 text-sm">
                <div>
                  <dt className="text-[13px] text-felt-300">Quem recebe</dt>
                  <dd className="font-semibold text-cream">{info.receiver_name}</dd>
                </div>
                <div>
                  <dt className="text-[13px] text-felt-300">Chave Pix</dt>
                  <dd className="break-all font-mono text-gold-soft">{revealPix ? info.pix_key : maskedKey}</dd>
                </div>
              </dl>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="zt-btn-primary" onClick={() => void copyPix()}>
                  Copiar chave
                </button>
                <button type="button" className="zt-btn-secondary" onClick={() => setRevealPix((value) => !value)}>
                  {revealPix ? "Ocultar chave" : "Mostrar chave"}
                </button>
              </div>
              <form className="space-y-4" onSubmit={(e) => void onSubmit(e)}>
                <div>
                  <label className="zt-label" htmlFor="deposit-amount">
                    Valor que você pagou
                  </label>
                  <input
                    id="deposit-amount"
                    inputMode="decimal"
                    placeholder="Em reais, ex.: 50,00"
                    className="zt-input max-w-xs"
                    value={amountText}
                    onChange={(e) => setAmountText(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="zt-label" htmlFor="proof">
                    Comprovante
                  </label>
                  <textarea
                    id="proof"
                    className="zt-input min-h-[100px]"
                    placeholder="Cole aqui o texto do comprovante Pix"
                    value={proof}
                    onChange={(e) => setProof(e.target.value)}
                    required
                    minLength={8}
                    maxLength={4000}
                  />
                </div>
                <div>
                  <label className="zt-label" htmlFor="note">
                    Observação (opcional)
                  </label>
                  <input id="note" className="zt-input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
                </div>
                <button type="submit" className="zt-btn-primary" disabled={busy}>
                  {busy ? "Enviando…" : "Enviar para conferência"}
                </button>
              </form>
            </>
          )}
        </section>
      )}

      {mode === "real" && panel === "withdraw" && (
        <section className="zt-panel zt-wallet-card" aria-labelledby="withdraw-title">
          <h2 id="withdraw-title" className="zt-wallet-title">
            Sacar por Pix
          </h2>
          {needsKyc ? (
            kycStep
          ) : (
            <form className="space-y-4" onSubmit={(e) => void onWithdraw(e)}>
              <p className="text-sm">
                Só para uma chave Pix <strong>do mesmo CPF do seu cadastro</strong>
                {kyc?.tax_id_last4 ? <> (final {kyc.tax_id_last4})</> : null}. Você recebe em até 24 horas.
              </p>
              <div>
                <label className="zt-label" htmlFor="withdraw-amount">
                  Quanto sacar
                </label>
                <input
                  id="withdraw-amount"
                  inputMode="decimal"
                  placeholder="Em reais, ex.: 50,00"
                  className="zt-input max-w-xs"
                  value={withdrawText}
                  onChange={(e) => setWithdrawText(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="zt-label" htmlFor="withdraw-pix-type">
                  Tipo da chave Pix
                </label>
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
                  {withdrawPixKeyType === "cpf" ? "Seu CPF (chave Pix)" : "Sua chave Pix"}
                </label>
                <input
                  id="withdraw-pix-key"
                  className="zt-input max-w-xs"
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
                  <label className="zt-label" htmlFor="withdraw-holder-cpf">
                    CPF do titular da chave
                  </label>
                  <input
                    id="withdraw-holder-cpf"
                    className="zt-input max-w-xs"
                    value={withdrawHolderCpf}
                    onChange={(e) => setWithdrawHolderCpf(e.target.value)}
                    placeholder="000.000.000-00"
                    inputMode="numeric"
                    required
                  />
                  <p className="mt-1 text-[13px] text-felt-300">
                    O mesmo do seu cadastro. Vai só para a DePix, para fazer o pagamento.
                  </p>
                </div>
              )}
              <div>
                <label className="zt-label" htmlFor="withdraw-code">
                  Código enviado ao seu e-mail
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="withdraw-code"
                    className="zt-input max-w-[9rem] font-mono tracking-[0.2em]"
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
                          : "Enviar código"}
                  </button>
                </div>
                <p className="mt-1 text-[13px] text-felt-300" aria-live="polite">
                  {codeHint ?? "Todo saque pede esse código. Nunca passe para ninguém."}
                </p>
              </div>
              <button type="submit" className="zt-btn-primary" disabled={busy}>
                {busy ? "Enviando…" : withdrawAmount > 0 ? `Sacar ${formatBrlFromCents(withdrawAmount)}` : "Sacar"}
              </button>
            </form>
          )}
        </section>
      )}

      {mode === "real" && statement.length > 0 && (
        <section className="zt-panel overflow-hidden">
          <h2 className="zt-panel-title">Depósitos e saques</h2>
          <ul className="zt-statement">
            {statement.slice(0, shown).map((r) => (
              <li key={r.key}>
                <div>
                  {r.kind}
                  <small>
                    {formatDateTime(r.date)}
                    {r.settled ? `, concluído em ${formatDateTime(r.settled)}` : ""}
                  </small>
                </div>
                <div>
                  <strong className="text-gold-soft">{formatBrlFromCents(r.amount)}</strong>
                  <small>{!r.info || r.info === r.status || r.info === "Liquidado" ? r.status : `${r.status} · ${r.info}`}</small>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="zt-panel overflow-hidden">
        <h2 className="zt-panel-title">Extrato {mode === "real" ? "do Jogo Real" : "do Treino grátis"}</h2>
        {movementRows.length === 0 ? (
          <p className="p-4 text-sm text-felt-300">Nenhuma movimentação ainda.</p>
        ) : (
          <ul className="zt-statement">
            {movementRows.slice(0, shown).map((row) => (
              <li key={row.id}>
                <div>
                  {ledgerReasonLabel(row.reason)}
                  <small>
                    {formatDateTime(row.created_at)}
                    {mode === "play" ? ` · ${row.wallet === "pm_mtt" ? "torneios" : "mesas"}` : ""}
                  </small>
                </div>
                <div>
                  <strong className={row.amount_cents < 0 ? "text-red-200" : "text-gold-soft"}>
                    {row.amount_cents < 0 ? "−" : "+"}
                    {formatAmountForMode(Math.abs(row.amount_cents), row.wallet)}
                  </strong>
                  <small>saldo {formatAmountForMode(row.balance_after_cents, row.wallet)}</small>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {Math.max(movementRows.length, mode === "real" ? statement.length : 0) > shown && (
        <button type="button" className="zt-btn-secondary" onClick={() => setShown((n) => n + 20)}>
          Mostrar mais
        </button>
      )}
    </div>
  );
}
