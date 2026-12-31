import { FormEvent, Fragment, useCallback, useEffect, useState } from "react";
import {
  createAdminCashTable,
  listAdminTables,
  patchAdminTableStatus,
} from "@/api/client";
import type { AdminTableListItem, AdminTableSeat } from "@/api/types";
import { formatTableAmount } from "@/lib/money";
import { tableNameLabel } from "@/lib/gameLabels";
import { askConfirm } from "@/lib/confirm";
import { tableStatusLabel } from "@/lib/adminLabels";
import { Notice } from "@/components/Notice";
// Valores sem «R$» (02/12/2026): a lista do admin não traz o modo da mesa, e o Play Money fica só com o número.

export function AdminTablesPage() {
  const [tables, setTables] = useState<AdminTableListItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  // Mesas CLOSED (ex.: Demo #1/#2 antigas) ficam ocultas por padrão para
  // não poluir a visão do admin; o toggle abaixo reexibe quando preciso.
  const [showClosed, setShowClosed] = useState(false);
  const visibleTables = showClosed ? tables : tables.filter((t) => t.status !== "CLOSED");

  const load = useCallback(async () => {
    setError(null);
    try {
      setTables(await listAdminTables());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    }
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 8_000);
    return () => window.clearInterval(t);
  }, [load]);

  async function setStatus(table: AdminTableListItem, status: "OPEN" | "PAUSED" | "CLOSED") {
    const verb = { OPEN: "Abrir", PAUSED: "Pausar", CLOSED: "Encerrar" }[status];
    const name = tableNameLabel(table.name);
    const ok = await askConfirm({
      title: `${verb} a mesa ${name}?`,
      text: table.current_players > 0 ? `Há ${table.current_players} sentado(s) agora.` : "Ninguém está sentado agora.",
      action: `${verb} mesa`,
      danger: status === "CLOSED",
    });
    if (!ok) return;
    setError(null);
    setMsg(null);
    try {
      await patchAdminTableStatus(table.id, status);
      setMsg(`${name}: ${tableStatusLabel(status).toLowerCase()}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    }
  }

  async function onCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const name = String(fd.get("name") || "").trim();
    const sb = Math.round(Number(fd.get("sb")) * 100);
    const bb = Math.round(Number(fd.get("bb")) * 100);
    const min = Math.round(Number(fd.get("min")) * 100);
    const max = Math.round(Number(fd.get("max")) * 100);
    const maxPlayers = Number(fd.get("max_players") || 9);
    try {
      await createAdminCashTable({
        name,
        small_blind: sb,
        big_blind: bb,
        min_buy_in: min,
        max_buy_in: max,
        max_players: maxPlayers,
        rake_basis_points: 500,
        rake_cap: Math.max(bb * 5, 100),
      });
      setMsg(`Mesa criada: ${name}`);
      form.reset();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao criar");
    }
  }

  return (
    <div className="space-y-4">
      {error && <Notice tone="error">{error}</Notice>}
      {msg && <Notice tone="ok">{msg}</Notice>}

      <details className="zt-admin-fold">
        <summary className="zt-btn-secondary">Criar mesa</summary>
      <form className="zt-panel grid gap-2 p-4 sm:grid-cols-3 lg:grid-cols-6" onSubmit={(e) => void onCreate(e)}>
        <div className="sm:col-span-2">
          <label className="zt-label">Nome</label>
          <input name="name" className="zt-input" required maxLength={100} />
        </div>
        <div>
          <label className="zt-label">Small blind</label>
          <input name="sb" type="number" step="0.01" className="zt-input" required defaultValue={0.25} />
        </div>
        <div>
          <label className="zt-label">Big blind</label>
          <input name="bb" type="number" step="0.01" className="zt-input" required defaultValue={0.5} />
        </div>
        <div>
          <label className="zt-label">Entrada mínima</label>
          <input name="min" type="number" step="0.01" className="zt-input" required defaultValue={25} />
        </div>
        <div>
          <label className="zt-label">Entrada máxima</label>
          <input name="max" type="number" step="0.01" className="zt-input" required defaultValue={50} />
        </div>
        <div>
          <label className="zt-label">Lugares</label>
          <input name="max_players" type="number" min={2} max={9} className="zt-input" defaultValue={9} />
        </div>
        <div className="flex items-end sm:col-span-2">
          <button type="submit" className="zt-btn-primary">
            Criar mesa cash
          </button>
        </div>
      </form>
      </details>

      <div className="zt-table-wrap zt-panel overflow-hidden">
        <div className="flex items-center justify-between px-4 pt-3 text-[12px] text-felt-300">
          <span>
            {visibleTables.length} de {tables.length} mesas
          </span>
          <label className="flex cursor-pointer items-center gap-1">
            <input
              type="checkbox"
              checked={showClosed}
              onChange={(e) => setShowClosed(e.target.checked)}
            />
            Mostrar encerradas
          </label>
        </div>
        <table className="zt-lobby-table">
          <thead>
            <tr>
              <th>Nome</th>
              <th>Situação</th>
              <th>Blinds</th>
              <th>Entrada</th>
              <th>Sentados</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>
            {visibleTables.map((t) => (
              <Fragment key={t.id}>
                <tr className="cursor-default!">
                  <td className="font-semibold text-cream">
                    {tableNameLabel(t.name)}
                    {t.visibility === "private" && <div className="text-[12px] text-felt-400">Mesa privada</div>}
                  </td>
                  <td className="text-gold-soft">{tableStatusLabel(t.status)}</td>
                  <td className="font-mono text-felt-200">
                    {formatTableAmount(t.small_blind)}/{formatTableAmount(t.big_blind)}
                  </td>
                  <td className="font-mono text-felt-200">
                    {formatTableAmount(t.min_buy_in)}–{formatTableAmount(t.max_buy_in)}
                  </td>
                  <td className="font-mono">
                    {t.current_players}/{t.max_players}
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-2">
                      {t.status !== "OPEN" && (
                        <button type="button" className="zt-btn-secondary" onClick={() => void setStatus(t, "OPEN")}>
                          Abrir
                        </button>
                      )}
                      {t.status === "OPEN" && (
                        <button type="button" className="zt-btn-secondary" onClick={() => void setStatus(t, "PAUSED")}>
                          Pausar
                        </button>
                      )}
                      {t.status !== "CLOSED" && (
                        <button type="button" className="zt-btn-danger" onClick={() => void setStatus(t, "CLOSED")}>
                          Encerrar
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                <tr className="cursor-default!">
                  <td colSpan={6} className="bg-felt-950/70 py-2">
                    {!(t.seats ?? []).length ? (
                      <p className="text-[12px] text-felt-400">Ninguém sentado</p>
                    ) : (
                      <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                        {(t.seats as AdminTableSeat[]).map((s) => (
                          <li key={`${t.id}-${s.seat}`} className="rounded-sm border border-felt-700 px-2 py-1 text-[12px]">
                            <span className="font-mono text-gold-soft">#{s.seat}</span>{" "}
                            <span className="font-semibold text-cream">{s.username}</span>
                            <div className="truncate text-felt-300">{s.email}</div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
