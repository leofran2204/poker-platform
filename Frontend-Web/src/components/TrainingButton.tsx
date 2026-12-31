import { useState } from "react";
import { useNavigate } from "react-router";
import type { TableResponse } from "@/api/types";
import { enterTraining } from "@/lib/newPlayer";

/** Liga o Treino grátis e já senta numa mesa com gente. */
export function TrainingButton({
  className = "zt-btn-primary",
  children = "Jogar no Treino grátis",
  like,
}: {
  className?: string;
  children?: string;
  like?: Pick<TableResponse, "poker_variant" | "big_blind">;
}) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const { to, notice } = await enterTraining(like);
      navigate(to, { state: notice ? { notice } : { joined: true } });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível abrir o treino. Tente de novo.");
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={className} disabled={busy} onClick={() => void start()}>
        {busy ? "Abrindo a mesa…" : children}
      </button>
      {error && (
        <p className="text-sm text-red-200" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
