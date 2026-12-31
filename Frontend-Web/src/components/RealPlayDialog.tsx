import { useEffect, useRef } from "react";
import { Link } from "react-router";
import type { TableResponse } from "@/api/types";
import { TrainingButton } from "@/components/TrainingButton";
import { formatBrlFromCents } from "@/lib/money";
import type { RealPlayBlock } from "@/lib/newPlayer";

function copyFor(block: RealPlayBlock): { title: string; text: string; action: string; to: string } {
  switch (block.reason) {
    case "balance":
      return {
        title: "Falta saldo para esta entrada",
        text: `A entrada custa ${formatBrlFromCents(block.cost)} e você tem ${formatBrlFromCents(block.balance)} no Jogo Real.`,
        action: "Ir para a Carteira",
        to: "/wallet",
      };
    case "pending":
      return {
        title: "Sua verificação está em análise",
        text: "O Jogo Real abre quando ela for aprovada. Enquanto isso, o Treino grátis está liberado.",
        action: "Ver a verificação",
        to: "/verificacao",
      };
    case "rejected":
      return {
        title: "Sua verificação precisa ser reenviada",
        text: "Confira nome, CPF e data de nascimento e envie de novo para jogar no Jogo Real.",
        action: "Reenviar verificação",
        to: "/verificacao",
      };
    default:
      return {
        title: "Falta verificar sua identidade",
        text: "O Jogo Real pede nome completo, CPF e data de nascimento. O Treino grátis não pede nada disso.",
        action: "Verificar identidade",
        to: "/verificacao",
      };
  }
}

/** Passo que falta para jogar no Jogo Real, com a saída para o treino. */
export function RealPlayDialog({
  block,
  like,
  onClose,
}: {
  block: RealPlayBlock | null;
  like?: Pick<TableResponse, "poker_variant" | "big_blind">;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (block) ref.current?.showModal();
  }, [block]);
  if (!block) return null;
  const copy = copyFor(block);
  return (
    <dialog
      ref={ref}
      className="zt-gate"
      aria-labelledby="zt-gate-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
    >
      <div className="zt-gate-body">
        <h2 id="zt-gate-title">{copy.title}</h2>
        <p>{copy.text}</p>
        <Link to={copy.to} className="zt-btn-primary w-full">
          {copy.action}
        </Link>
        <TrainingButton className="zt-btn-secondary w-full" like={like} />
        <button type="button" className="zt-gate-close" onClick={() => ref.current?.close()}>
          Agora não
        </button>
      </div>
    </dialog>
  );
}
