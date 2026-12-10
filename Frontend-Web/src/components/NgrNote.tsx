/**
 * Asterisco e nota do NGR (decisão do dono em 10/12/2026).
 * Onde a sigla aparece para jogador ou agente, o asterisco vai na primeira menção e a nota logo abaixo.
 * O texto segue `Documentacao/BUSINESS_RULES.md` (Agente ZT Poker) e o item 4.3 dos Termos.
 */
export function NgrMark({ className = "" }: { className?: string }) {
  return <sup aria-hidden="true" className={className}>*</sup>;
}

export function NgrNote({ className = "" }: { className?: string }) {
  return (
    <p className={className}>
      <span aria-hidden="true">* </span>
      <strong>NGR</strong> (Net Gaming Revenue) é a receita líquida de jogo: o rake das mesas e as
      taxas dos torneios pagos pelos seus jogadores diretos, menos as deduções do mês. Não é o valor
      que eles depositam nem o que perdem.
    </p>
  );
}
