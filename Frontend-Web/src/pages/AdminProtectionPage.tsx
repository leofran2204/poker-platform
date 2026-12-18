import { useCallback, useEffect, useState } from "react";
import {
  listAdminKyc,
  listAdminKycDuplicateAttempts,
  listAdminSupportTickets,
  replyAdminSupportTicket,
  reviewAdminKyc,
} from "@/api/client";
import type {
  AdminKycDuplicateAttempt,
  AdminKycItem,
  SupportTicketResponse,
} from "@/api/types";
import { INTEGRITY_REPLY_HOURS, integrityHoursLeft } from "@/lib/integrityReport";
import { kycStatusLabel, supportCategoryLabel, supportStatusLabel } from "@/lib/requestStatus";

// Prazo da denúncia de trapaça, prometido na página «Integridade».
function integrityDeadline(createdAt: string): string {
  const hours = integrityHoursLeft(createdAt);
  if (hours < 0) return `prazo de ${INTEGRITY_REPLY_HOURS} h vencido`;
  return hours === 0 ? "menos de 1 h para o prazo" : `${hours} h para o prazo`;
}

export default function AdminProtectionPage() {
  const [kyc, setKyc] = useState<AdminKycItem[]>([]);
  const [duplicates, setDuplicates] = useState<AdminKycDuplicateAttempt[]>([]);
  const [tickets, setTickets] = useState<SupportTicketResponse[]>([]);
  const [responses, setResponses] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [kycRows, duplicateRows, ticketRows] = await Promise.all([
        listAdminKyc("pending"),
        listAdminKycDuplicateAttempts(),
        listAdminSupportTickets("open"),
      ]);
      setKyc(kycRows);
      setDuplicates(duplicateRows);
      setTickets(ticketRows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao carregar proteção");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function review(userId: string, status: "verified" | "rejected") {
    try { await reviewAdminKyc(userId, status); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : "Falha na análise KYC"); }
  }

  async function answer(ticket: SupportTicketResponse) {
    const text = responses[ticket.id]?.trim();
    if (!text) { setError("Escreva uma resposta antes de concluir o chamado."); return; }
    try { await replyAdminSupportTicket(ticket.id, "resolved", text); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : "Falha ao responder chamado"); }
  }

  return (
    <div className="space-y-6">
      {error && <p className="rounded-sm border border-red-800 bg-red-950/50 p-3 text-sm text-red-200" role="alert">{error}</p>}
      <section><h2 className="text-lg font-bold text-gold-bright">KYC pendente ({kyc.length})</h2><div className="zt-table-wrap mt-3"><table className="w-full min-w-3xl text-left text-sm"><thead><tr className="text-xs uppercase text-felt-300"><th className="p-3">Conta</th><th className="p-3">Nome civil</th><th className="p-3">Nascimento</th><th className="p-3">CPF</th><th className="p-3">Ações</th></tr></thead><tbody>{kyc.map((item) => <tr key={item.user_id} className="border-t border-felt-700"><td className="p-3"><strong className="text-cream">{item.username}</strong><br/><span className="text-xs text-felt-300">{item.email}</span></td><td className="p-3">{item.legal_name}</td><td className="p-3">{item.date_of_birth}</td><td className="p-3">final {item.tax_id_last4}</td><td className="p-3"><div className="flex gap-2"><button type="button" className="zt-btn-primary py-1! text-xs!" onClick={() => void review(item.user_id,"verified")}>Aprovar</button><button type="button" className="zt-btn-secondary py-1! text-xs!" onClick={() => void review(item.user_id,"rejected")}>Rejeitar</button></div></td></tr>)}</tbody></table>{kyc.length === 0 && <p className="p-4 text-sm text-felt-300">Nenhuma análise pendente.</p>}</div></section>
      <section>
        <h2 className="text-lg font-bold text-gold-bright">Tentativas com CPF de outra conta ({duplicates.length})</h2>
        <p className="mt-1 text-sm text-felt-300">O cadastro recusou o CPF porque ele já pertence a outra conta. Pode ser multiconta. Últimos 90 dias.</p>
        <div className="zt-table-wrap mt-3">
          <table className="w-full min-w-3xl text-left text-sm">
            <thead><tr className="text-xs uppercase text-felt-300"><th className="p-3">Quem tentou</th><th className="p-3">Conta dona do CPF</th><th className="p-3">CPF</th><th className="p-3">Tentativas</th><th className="p-3">Última</th></tr></thead>
            <tbody>
              {duplicates.map((item) => (
                <tr key={`${item.user_id}-${item.owner_user_id}`} className="border-t border-felt-700">
                  <td className="p-3"><strong className="text-cream">{item.username ?? "conta apagada"}</strong><br/><span className="text-xs text-felt-300">{item.email}</span></td>
                  <td className="p-3"><strong className="text-cream">{item.owner_username ?? "conta apagada"}</strong><br/><span className="text-xs text-felt-300">{item.owner_email}{item.owner_kyc_status ? ` · ${kycStatusLabel(item.owner_kyc_status)}` : ""}</span></td>
                  <td className="p-3">{item.tax_id_last4 ? `final ${item.tax_id_last4}` : "—"}</td>
                  <td className="p-3">{item.attempts}</td>
                  <td className="p-3">{new Date(item.last_attempt_at).toLocaleString("pt-BR")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {duplicates.length === 0 && <p className="p-4 text-sm text-felt-300">Nenhuma tentativa registrada.</p>}
        </div>
      </section>
      <section><h2 className="text-lg font-bold text-gold-bright">Chamados abertos ({tickets.length})</h2><div className="mt-3 space-y-3">{tickets.map((ticket) => <article key={ticket.id} className={`zt-panel p-4 ${ticket.category === "integrity" ? "border-2 border-red-800" : ""}`}><div className="flex flex-wrap justify-between gap-2"><div><span className="text-xs text-gold-soft">{supportCategoryLabel(ticket.category)} · {ticket.username}{ticket.category === "integrity" ? <strong className="ml-2 text-red-300">{integrityDeadline(ticket.created_at)}</strong> : null}</span><h3 className="font-bold text-cream">{ticket.subject}</h3></div><span className="zt-chip self-start">{supportStatusLabel(ticket.status)}</span></div><p className="mt-2 whitespace-pre-wrap text-sm text-felt-200">{ticket.message}</p><div className="mt-3 flex flex-col gap-2 sm:flex-row"><textarea className="zt-input min-h-20 flex-1" placeholder="Resposta ao jogador" value={responses[ticket.id] ?? ""} onChange={(e) => setResponses((old) => ({...old,[ticket.id]:e.target.value}))}/><button type="button" className="zt-btn-primary self-end" onClick={() => void answer(ticket)}>Responder e resolver</button></div></article>)}{tickets.length === 0 && <p className="zt-panel p-4 text-sm text-felt-300">Nenhum chamado aberto.</p>}</div></section>
    </div>
  );
}
