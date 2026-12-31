import { useCallback, useEffect, useState } from "react";
import { decideIntegrityHold, fetchAntifraudAlerts, fetchIntegrityHolds } from "@/api/client";
import type { AntifraudAlertSummary, IntegrityHold } from "@/api/types";
import { formatBrlFromCents } from "@/lib/money";
import { Notice } from "@/components/Notice";
import { Loading } from "@/components/Loading";
import { askNote } from "@/lib/confirm";

const HOLD_STATUS_LABEL: Record<IntegrityHold["status"], string> = {
  OPEN: "em análise",
  RELEASED: "liberada",
  BANNED: "banida",
};

function formatWhen(iso: string | null) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

function hoursLeft(iso: string) {
  const ms = new Date(iso).getTime() - Date.now();
  return Math.ceil(ms / 3_600_000);
}

/** Fila da trava preventiva: cada conta travada espera liberar ou banir (prazo de 48 h). */
function IntegrityHoldQueue() {
  const [holds, setHolds] = useState<IntegrityHold[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    void fetchIntegrityHolds()
      .then(setHolds)
      .catch((e) => setError(e instanceof Error ? e.message : "Erro"));
  }, []);

  useEffect(load, [load]);

  async function decide(hold: IntegrityHold, decision: "release" | "ban") {
    const verb = decision === "release" ? "Liberar" : "Banir";
    const note = await askNote({
      title: `${verb} ${hold.username || hold.user_id}?`,
      text:
        decision === "release"
          ? "A conta volta a jogar, depositar e sacar no Jogo Real."
          : "A conta é banida. Confira as mãos antes de decidir.",
      note: "Motivo (opcional)",
      action: `${verb} conta`,
      danger: decision === "ban",
    });
    if (note === null) return;
    setBusy(hold.id);
    setError(null);
    try {
      await decideIntegrityHold(hold.id, decision, note);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    } finally {
      setBusy(null);
    }
  }

  const open = holds?.filter((h) => h.status === "OPEN") ?? [];
  const decided = holds?.filter((h) => h.status !== "OPEN") ?? [];

  return (
    <div className="zt-panel overflow-hidden">
      <div className="zt-panel-title">Contas travadas para análise ({open.length})</div>
      <p className="px-4 pt-3 text-[12px] text-felt-400">
        Travadas na hora por cashback cruzado em 10 ou mais de cada 100 mãos jogadas juntos: sem
        mesa, torneio, depósito ou saque no Jogo Real
        até a sua decisão. Prazo prometido ao jogador: 48 horas. Passado o prazo, a trava continua.
      </p>
      {error && <p className="px-4 pt-2 text-xs text-red-200">{error}</p>}
      <ul className="divide-y divide-felt-700 text-sm">
        {holds === null ? (
          <li className="p-4 text-felt-400">Carregando…</li>
        ) : open.length === 0 ? (
          <li className="p-4 text-felt-400">Nenhuma conta em análise</li>
        ) : (
          open.map((h) => {
            const left = hoursLeft(h.review_due_at);
            return (
              <li key={h.id} className="px-4 py-3">
                <div className={`font-semibold ${h.overdue ? "text-red-200" : "text-amber-200"}`}>
                  {name(h.username, h.user_id)}
                  {h.partner_username || h.partner_user_id
                    ? ` · par com ${name(h.partner_username ?? "", h.partner_user_id ?? "")}`
                    : ""}
                  {" · "}
                  {h.overdue ? `prazo vencido há ${-left} h` : `faltam ${left} h`}
                </div>
                <div className="text-xs text-felt-300">
                  {h.evidence.deflator_hands ?? 0} mãos com cashback
                  {h.evidence.hands_together ? ` em ${h.evidence.hands_together} juntos` : ""} ·{" "}
                  {formatBrlFromCents(h.evidence.cashback_cents ?? 0)} de cashback · volume{" "}
                  {formatBrlFromCents(h.evidence.gross_cents ?? 0)} · travada em{" "}
                  {formatWhen(h.opened_at)}
                </div>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    disabled={busy === h.id}
                    onClick={() => void decide(h, "release")}
                    className="zt-btn-secondary"
                  >
                    Liberar
                  </button>
                  <button
                    type="button"
                    disabled={busy === h.id}
                    onClick={() => void decide(h, "ban")}
                    className="zt-btn-danger"
                  >
                    Banir
                  </button>
                </div>
              </li>
            );
          })
        )}
        {decided.map((h) => (
          <li key={h.id} className="px-4 py-2 text-xs text-felt-400">
            {name(h.username, h.user_id)} · {HOLD_STATUS_LABEL[h.status]} em {formatWhen(h.decided_at)}
            {h.decision_note && ` · ${h.decision_note}`}
          </li>
        ))}
      </ul>
    </div>
  );
}

const WINDOWS = [7, 30, 90] as const;

const FLAG_LABEL: Record<string, string> = {
  CHIP_PAIR_RECEIVER: "recebeu fichas de um par em alerta",
  DEFLATOR_PAIR: "está num par com cashback cruzado",
  SAME_NETWORK: "divide rede com outra conta",
};

const SEVERITY_LABEL: Record<string, string> = {
  HIGH: "alerta alto (mesma rede)",
  MEDIUM: "alerta",
};

function name(username: string, id: string) {
  return username || id.slice(0, 8);
}

export function AdminAntifraudPage() {
  const [days, setDays] = useState<number>(30);
  const [data, setData] = useState<AntifraudAlertSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    void fetchAntifraudAlerts(days)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Erro"));
  }, [days]);

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data) {
    return (
      <Loading />
    );
  }

  const review = data.system_status === "REVIEW";

  return (
    <div className="space-y-3">
      <IntegrityHoldQueue />

      <Notice tone="warn">
        Relatório para revisão humana. Só o cashback cruzado trava contas sozinho (fila acima);
        os outros alertas só apontam. Só Jogo Real.
        {!data.bot_detection_active && " A detecção de robô ainda não está ativa."} Histórico de
        rede guardado por {data.network_retention_days} dias, só como impressão cifrada da sub-rede.
      </Notice>

      <div className="flex flex-wrap items-center gap-2 text-xs text-felt-300">
        <span>Período:</span>
        {WINDOWS.map((w) => (
          <button
            key={w}
            type="button"
            onClick={() => setDays(w)}
            aria-pressed={days === w}
            className={`rounded-sm border px-2 py-1 ${
              days === w ? "border-gold-bright text-gold-bright" : "border-felt-700 text-felt-300"
            }`}
          >
            {w} dias
          </button>
        ))}
        <span className={`ml-auto ${review ? "text-amber-200" : "text-felt-300"}`}>
          {review ? "Há casos para revisar" : "Nenhum alerta"}
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="zt-card p-4">
          <div className="text-[12px] uppercase text-felt-400">Pares em alerta de fichas</div>
          <div className="font-mono text-xl text-gold-bright">{data.chip_alerts_count}</div>
        </div>
        <div className="zt-card p-4">
          <div className="text-[12px] uppercase text-felt-400">Pares com cashback cruzado</div>
          <div className="font-mono text-xl text-gold-bright">{data.deflator_alerts_count}</div>
        </div>
        <div className="zt-card p-4">
          <div className="text-[12px] uppercase text-felt-400">Pares na mesma rede</div>
          <div className="font-mono text-xl text-gold-bright">{data.same_network_pairs_count}</div>
        </div>
        <div className="zt-card p-4">
          <div className="text-[12px] uppercase text-felt-400">Saques em revisão com alerta</div>
          <div className="font-mono text-xl text-gold-bright">
            {data.flagged_held_withdrawals_count}
          </div>
        </div>
      </div>

      <div className="zt-panel overflow-hidden">
        <div className="zt-panel-title">Saques em revisão ({data.held_withdrawals.length})</div>
        <ul className="divide-y divide-felt-700 text-sm">
          {data.held_withdrawals.length === 0 ? (
            <li className="p-4 text-felt-400">Nenhum saque segurado para revisão</li>
          ) : (
            data.held_withdrawals.map((h) => (
              <li key={h.tx_id} className="px-4 py-3">
                <div className="font-semibold text-cream">
                  {name(h.username, h.user_id)} · {formatBrlFromCents(h.amount_cents)}
                </div>
                <div className={`text-xs ${h.flags.length ? "text-amber-200" : "text-felt-400"}`}>
                  {h.flags.length ? h.flags.map((f) => FLAG_LABEL[f] ?? f).join(" · ") : "sem alerta"}
                </div>
                <div className="text-[12px] text-felt-500">{h.created_at}</div>
              </li>
            ))
          )}
        </ul>
      </div>

      <div className="zt-panel overflow-hidden">
        <div className="zt-panel-title">Pares que mais trocam fichas ({data.window_days} dias)</div>
        <p className="px-4 pt-3 text-[12px] text-felt-400">
          Alerta: saldo de pelo menos R$ 50,00 num par e pelo menos 80% do volume num sentido só.
        </p>
        <ul className="divide-y divide-felt-700 text-sm">
          {data.chip_pairs.length === 0 ? (
            <li className="p-4 text-felt-400">Nenhuma troca de fichas no Jogo Real nesta janela</li>
          ) : (
            data.chip_pairs.map((p) => {
              const receiverIsA = p.receiver_id === p.player_a_id;
              const giver = receiverIsA ? name(p.player_b_name, p.player_b_id) : name(p.player_a_name, p.player_a_id);
              const receiver = receiverIsA ? name(p.player_a_name, p.player_a_id) : name(p.player_b_name, p.player_b_id);
              return (
                <li key={`${p.player_a_id}-${p.player_b_id}`} className="px-4 py-3">
                  <div className={`font-semibold ${p.alert ? "text-amber-200" : "text-cream"}`}>
                    {giver} → {receiver} · {formatBrlFromCents(p.net_cents)}
                    {p.alert && " · alerta"}
                  </div>
                  <div className="text-xs text-felt-300">
                    {p.hands_together} mãos juntos · volume {formatBrlFromCents(p.gross_cents)} ·{" "}
                    {p.one_way_percent}% num sentido
                  </div>
                </li>
              );
            })
          )}
        </ul>
      </div>

      <div className="zt-panel overflow-hidden">
        <div className="zt-panel-title">Cashback cruzado do Loss Deflator ({data.window_days} dias)</div>
        <p className="px-4 pt-3 text-[12px] text-felt-400">
          Alerta: 3 ou mais mãos com cashback entre os dois, cashback acima de R$ 20,00 e fichas
          que vão e voltam (saldo abaixo de 50% do volume). Mesma rede agrava o alerta. Se o par
          também tem cashback em 10 ou mais de cada 100 mãos juntos, é travado na hora e vai para
          a fila de análise.
        </p>
        <ul className="divide-y divide-felt-700 text-sm">
          {data.deflator_pairs.length === 0 ? (
            <li className="p-4 text-felt-400">Nenhum cashback entre pares no Jogo Real nesta janela</li>
          ) : (
            data.deflator_pairs.map((p) => (
              <li key={`${p.player_a_id}-${p.player_b_id}`} className="px-4 py-3">
                <div
                  className={`font-semibold ${
                    p.severity === "HIGH" ? "text-red-200" : p.alert ? "text-amber-200" : "text-cream"
                  }`}
                >
                  {name(p.player_a_name, p.player_a_id)} · {name(p.player_b_name, p.player_b_id)} ·{" "}
                  {formatBrlFromCents(p.cashback_cents)} de cashback
                  {SEVERITY_LABEL[p.severity] && ` · ${SEVERITY_LABEL[p.severity]}`}
                </div>
                <div className="text-xs text-felt-300">
                  {p.deflator_hands} mãos com cashback · volume {formatBrlFromCents(p.gross_cents)} ·{" "}
                  {p.one_way_percent}% num sentido{p.same_network && " · mesma rede"}
                </div>
              </li>
            ))
          )}
        </ul>
      </div>

      <div className="zt-panel overflow-hidden">
        <div className="zt-panel-title">Contas na mesma rede</div>
        <p className="px-4 pt-3 text-[12px] text-felt-400">
          Mesma casa ou mesmo Wi-Fi pode ser legítimo. Atenção maior quando o par jogou junto.
        </p>
        <ul className="divide-y divide-felt-700 text-sm">
          {data.network_pairs.length === 0 ? (
            <li className="p-4 text-felt-400">Nenhum par de contas na mesma rede</li>
          ) : (
            data.network_pairs.map((p) => (
              <li key={`${p.player_a_id}-${p.player_b_id}`} className="px-4 py-3">
                <div className={`font-semibold ${p.hands_together > 0 ? "text-amber-200" : "text-cream"}`}>
                  {name(p.player_a_name, p.player_a_id)} · {name(p.player_b_name, p.player_b_id)}
                </div>
                <div className="text-xs text-felt-300">
                  {p.hands_together} mãos juntos em {data.window_days} dias · {p.shared_networks}{" "}
                  {p.shared_networks === 1 ? "rede" : "redes"} em comum · visto em {p.last_seen_at}
                </div>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
