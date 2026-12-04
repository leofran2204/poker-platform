import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { fetchMyIntegrityHold } from "@/api/client";
import type { MyIntegrityHold } from "@/api/types";

function formatDue(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

/** Aviso fixo para quem está com a conta em análise de integridade (Jogo Real travado). */
export function IntegrityHoldBanner() {
  const location = useLocation();
  const [hold, setHold] = useState<MyIntegrityHold | null>(null);

  useEffect(() => {
    let alive = true;
    void fetchMyIntegrityHold()
      .then((data) => {
        if (alive) setHold(data);
      })
      .catch(() => {
        if (alive) setHold(null);
      });
    return () => {
      alive = false;
    };
  }, [location.pathname]);

  if (!hold?.on_hold) return null;

  return (
    <div
      role="status"
      className="border-b border-amber-700/60 bg-amber-950/60 px-4 py-2 text-center text-sm text-amber-100"
    >
      {hold.message ?? "Conta em análise de integridade."} Enquanto isso, o Jogo Real fica
      travado: mesas, torneios, depósitos e saques.
      {hold.review_due_at && ` Prazo da análise: ${formatDue(hold.review_due_at)}.`}
    </div>
  );
}
