import { useCallback, useEffect, useState } from "react";
import {
  approveDepositRequest,
  approveHeldPayout,
  listAdminDepositRequests,
  listHeldPayouts,
  rejectDepositRequest,
  rejectHeldPayout,
} from "@/api/client";
import type { DepositRequestResponse, HeldPayout } from "@/api/types";
import { formatBrlFromCents } from "@/lib/money";
import { depositRequestStatusLabel } from "@/lib/requestStatus";
import { askConfirm, askNote } from "@/lib/confirm";
import { Notice } from "@/components/Notice";

/** Saques PIX retidos: acima do teto automático ou com o envio falhando (E-04). */
function HeldPayoutsSection() {
  const [rows, setRows] = useState<HeldPayout[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setRows(await listHeldPayouts());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function onApprove(row: HeldPayout) {
    const ok = await askConfirm({
      title: `${row.send_failed ? "Reenviar" : "Liberar"} o saque de ${formatBrlFromCents(row.amount_cents)}?`,
      text: `Conta: ${row.username}. ${
        row.send_failed
          ? "O envio falhou várias vezes. Antes, confira no painel do DePix que este saque NÃO saiu."
          : "O valor vai para o envio automático."
      }`,
      action: row.send_failed ? "Reenviar saque" : "Liberar saque",
    });
    if (!ok) return;
    setError(null);
    setMsg(null);
    try {
      await approveHeldPayout(row.tx_id);
      setMsg("Saque liberado para envio.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao liberar");
    }
  }

  async function onReject(row: HeldPayout) {
    const ok = await askConfirm({
      title: `Recusar o saque de ${formatBrlFromCents(row.amount_cents)}?`,
      text: `O valor volta para o saldo de ${row.username}.${
        row.send_failed ? " Antes, confira no painel do DePix que este saque NÃO saiu." : ""
      }`,
      action: "Recusar e devolver",
      danger: true,
    });
    if (!ok) return;
    setError(null);
    setMsg(null);
    try {
      await rejectHeldPayout(row.tx_id);
      setMsg("Saque recusado e saldo devolvido.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao recusar");
    }
  }

  return (
    <section className="space-y-2">
      <div className="zt-lobby-toolbar">
        <h2 className="font-semibold text-cream">Saques retidos ({rows.length})</h2>
        <button type="button" className="zt-btn-secondary" onClick={() => void load()}>
          Atualizar
        </button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {msg && <Notice tone="ok">{msg}</Notice>}
      {rows.length === 0 ? (
        <p className="text-sm text-felt-400">Nenhum saque retido.</p>
      ) : (
        rows.map((r) => (
          <div key={r.tx_id} className="zt-panel p-4 flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="font-semibold text-cream">
                {r.username} · {formatBrlFromCents(r.amount_cents)}
              </div>
              <div className="text-xs text-felt-400">
                {new Date(r.created_at).toLocaleString("pt-BR")} ·{" "}
                <span className={r.send_failed ? "text-red-200" : "text-gold-soft"}>
                  {r.send_failed
                    ? "Envio falhou: confira no DePix antes de decidir"
                    : "Acima do teto automático"}
                </span>
              </div>
            </div>
            <div className="flex gap-1">
              <button
                type="button"
                className="zt-btn-primary"
                onClick={() => void onApprove(r)}
              >
                {r.send_failed ? "Reenviar" : "Liberar"}
              </button>
              <button
                type="button"
                className="zt-btn-danger"
                onClick={() => void onReject(r)}
              >
                Recusar e devolver
              </button>
            </div>
          </div>
        ))
      )}
    </section>
  );
}

export function AdminDepositsPage() {
  const [rows, setRows] = useState<DepositRequestResponse[]>([]);
  const [status, setStatus] = useState("pending");
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setRows(
        await listAdminDepositRequests({
          status: status || undefined,
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onApprove(row: DepositRequestResponse) {
    const ok = await askConfirm({
      title: `Creditar ${formatBrlFromCents(row.amount_cents)}?`,
      text: `Conta: ${row.username ?? row.user_id}. Antes, confira no extrato do banco que o Pix entrou.`,
      action: "Creditar depósito",
    });
    if (!ok) return;
    setError(null);
    setMsg(null);
    try {
      await approveDepositRequest(row.id);
      setMsg("Pedido aprovado e saldo creditado.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao aprovar");
    }
  }

  async function onReject(row: DepositRequestResponse) {
    const note = await askNote({
      title: `Recusar o depósito de ${formatBrlFromCents(row.amount_cents)}?`,
      text: `Conta: ${row.username ?? row.user_id}. Nada é creditado.`,
      note: "Motivo (opcional, o jogador lê)",
      action: "Recusar depósito",
      danger: true,
    });
    if (note === null) return;
    setError(null);
    setMsg(null);
    try {
      await rejectDepositRequest(row.id, note);
      setMsg("Pedido recusado.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao recusar");
    }
  }

  return (
    <div className="space-y-3">
      <HeldPayoutsSection />
      <h2 className="font-semibold text-cream pt-2">Pedidos de depósito</h2>
      <div className="zt-lobby-toolbar">
        <select
          className="zt-input w-44"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="pending">Em análise</option>
          <option value="approved">Aprovados</option>
          <option value="rejected">Recusados</option>
          <option value="">Todos</option>
        </select>
        <button type="button" className="zt-btn-secondary" onClick={() => void load()}>
          Atualizar
        </button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {msg && <Notice tone="ok">{msg}</Notice>}

      <div className="space-y-3">
        {rows.length === 0 ? (
          <p className="text-sm text-felt-400">Nenhum pedido.</p>
        ) : (
          rows.map((r) => (
            <div key={r.id} className="zt-panel p-4 space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-cream">
                    {r.username ?? r.user_id} · {formatBrlFromCents(r.amount_cents)}
                  </div>
                  <div className="text-xs text-felt-400">
                    {new Date(r.created_at).toLocaleString("pt-BR")} ·{" "}
                    <span className="text-gold-soft">{depositRequestStatusLabel(r.status)}</span>
                  </div>
                </div>
                {r.status === "pending" && (
                  <div className="flex gap-1">
                    <button
                      type="button"
                      className="zt-btn-primary"
                      onClick={() => void onApprove(r)}
                    >
                      Aprovar
                    </button>
                    <button
                      type="button"
                      className="zt-btn-danger"
                      onClick={() => void onReject(r)}
                    >
                      Recusar
                    </button>
                  </div>
                )}
              </div>
              {r.player_note && (
                <p className="text-xs text-felt-300">Nota: {r.player_note}</p>
              )}
              <div>
                <div className="text-[12px] uppercase text-felt-500">Comprovante</div>
                <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap wrap-break-word rounded-sm border border-felt-600 bg-felt-950 p-2 text-xs text-felt-200">
                  {r.proof_text}
                </pre>
              </div>
              {r.admin_note && (
                <p className="text-xs text-felt-400">Admin: {r.admin_note}</p>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
