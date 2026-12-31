import { useEffect, useState } from "react";
import { listAuditLogs } from "@/api/client";
import type { AuditLogItem } from "@/api/types";
import { auditActionLabel } from "@/lib/adminLabels";
import { Notice } from "@/components/Notice";

export function AdminAuditPage() {
  const [rows, setRows] = useState<AuditLogItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void listAuditLogs({ limit: 80 })
      .then(setRows)
      .catch((e) => setError(e instanceof Error ? e.message : "Erro"));
  }, []);

  if (error) return <Notice tone="error">{error}</Notice>;

  return (
    <div className="zt-panel overflow-hidden">
      <div className="zt-panel-title">Últimas 80 ações</div>
      <div className="zt-table-wrap">
        <table className="zt-lobby-table">
          <thead>
            <tr>
              <th>Quando</th>
              <th>Ação</th>
              <th>Conta</th>
              <th>Detalhes</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="cursor-default! align-top">
                <td className="whitespace-nowrap text-xs text-felt-300">
                  {new Date(r.created_at).toLocaleString("pt-BR")}
                </td>
                <td className="text-gold-soft">{auditActionLabel(r.action)}</td>
                <td className="font-mono text-[12px] text-felt-400">{r.user_id}</td>
                <td className="max-w-md break-words font-mono text-[12px] text-felt-200">
                  {JSON.stringify(r.metadata)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
