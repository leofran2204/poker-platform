import { Link } from "react-router";
import type { FairResult } from "@/lib/fairDeck";

/** Título curto do resultado da conferência do baralho. */
export function fairStatusLabel(status: FairResult["status"]): string {
  if (status === "ok") return "✓ Baralho conferido";
  if (status === "partial") return "✓ Baralho conferido em parte";
  return "⚠ O baralho não confere";
}

/** Lista o que o navegador conferiu na mão (embaralhamento verificável). */
export function FairCheckList({ result }: { result: FairResult }) {
  return (
    <div className="zt-fair-checks text-xs">
      <p className={`font-bold ${result.status === "fail" ? "text-red-300" : "text-emerald-300"}`}>
        {fairStatusLabel(result.status)}
      </p>
      <ul className="mt-1 space-y-0.5">
        {result.checks.map((check) => (
          <li key={check.label} className={check.ok ? "text-felt-200" : "text-red-300"}>
            {check.ok ? "✓" : "✗"} {check.label}
          </li>
        ))}
      </ul>
      {result.status === "partial" ? (
        <p className="mt-1 text-felt-300">
          Parte da conferência ficou de fora: você entrou depois do lacre ou a sua semente chegou depois de a mão
          começar.
        </p>
      ) : null}
      {result.status === "fail" ? (
        <p className="mt-1 text-red-200">Avise o suporte com o horário da mão. A mão fica gravada com a assinatura.</p>
      ) : null}
      <p className="mt-1 break-all font-mono text-[10px] text-felt-400">Lacre: {result.hash}</p>
      <Link to="/bots#conferir" className="mt-1 inline-block text-gold-soft underline">
        Como funciona
      </Link>
    </div>
  );
}
