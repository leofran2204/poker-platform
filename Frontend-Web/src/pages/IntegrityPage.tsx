import { Link } from "react-router";
import { INTEGRITY_REPLY_HOURS } from "@/lib/integrityReport";

// Página «Integridade» (17/12/2026). Só descreve o que o código já faz; cada item cita o
// item dos Termos que o garante. Mudou a regra nos Termos ou no código, mude aqui também.
const GUARDS: { title: string; text: string; terms?: string }[] = [
  {
    title: "Conluio entre contas",
    text: "O antifraude procura padrões de jogo combinado entre contas, inclusive a troca combinada do cashback do Loss Deflator. As contas suspeitas ficam com o Jogo Real suspenso até uma pessoa da equipe analisar.",
    terms: "2.4",
  },
  {
    title: "Mesma rede, mesas diferentes",
    text: "Nas mesas cash, duas contas da mesma rede de internet não sentam na mesma mesa. Nos torneios, elas ficam em mesas diferentes enquanto houver mais de uma mesa.",
    terms: "2.3",
  },
  {
    title: "Uma conta por pessoa",
    text: "O CPF da verificação de identidade só pode estar em uma conta. A tentativa com o CPF de outra conta é recusada e fica registrada para análise.",
  },
  {
    title: "Baralho que você confere",
    text: "Antes de cada mão a mesa mostra o lacre 🔒. No fim da mão a semente abre, e o seu próprio navegador confere que o baralho não mudou.",
    terms: "7.3",
  },
  {
    title: "Bots da casa à vista",
    text: "Todo bot da casa tem o símbolo 🤖 e nome começando com «bot_». Ele não vê cartas fechadas de ninguém, e as cartas dele são mostradas a todos no fim de cada mão.",
    terms: "2.5",
  },
];

export function IntegrityPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header>
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-gold-soft">Jogo limpo</p>
        <h1 className="mt-2 text-3xl font-bold text-gold-bright">Integridade</h1>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-felt-200">
          Trapaça estraga o jogo de todos. Veja o que a Zero Tilt faz para impedir, o que acontece com quem
          trapaceia e como denunciar.
        </p>
      </header>

      <section aria-labelledby="integrity-guards">
        <h2 id="integrity-guards" className="text-xl font-bold text-gold-bright">O que vigiamos</h2>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          {GUARDS.map((guard) => (
            <div key={guard.title} className="zt-panel p-5">
              <h3 className="font-bold text-gold-bright">{guard.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-felt-200">{guard.text}</p>
              {guard.terms ? <p className="mt-2 text-xs text-felt-300">Termos, item {guard.terms}</p> : null}
            </div>
          ))}
        </div>
      </section>

      <section className="zt-panel p-5" aria-labelledby="integrity-rules">
        <h2 id="integrity-rules" className="text-xl font-bold text-gold-bright">O que é proibido</h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-felt-200">
          <li>Usar bot, programa de ajuda em tempo real ou inteligência artificial durante a mão (Termos, item 2.1).</li>
          <li>Combinar jogadas ou trocar informação de cartas com outro jogador (Termos, item 2.2).</li>
        </ul>
        <p className="mt-3 text-sm leading-relaxed text-felt-200">
          Quem trapaceia tem a conta suspensa na hora, perde os prêmios ganhos com a trapaça e tem o saldo
          congelado durante a investigação (Termos, item 2.6).
        </p>
      </section>

      <section className="zt-panel p-5" aria-labelledby="integrity-report">
        <h2 id="integrity-report" className="text-xl font-bold text-gold-bright">Como denunciar</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-felt-200">
          <li>Na mesa, toque em <strong className="text-cream">⚑ Denunciar</strong>. A denúncia já leva a mesa e o lacre da mão.</li>
          <li>Diga o assento do jogador e o que você viu.</li>
          <li>Respondemos em até <strong className="text-cream">{INTEGRITY_REPLY_HOURS} horas</strong>, na página do suporte.</li>
        </ol>
        <p className="mt-3 text-sm text-felt-200">O jogador denunciado não vê a sua denúncia.</p>
        <Link to="/suporte?categoria=integrity" className="zt-btn-primary mt-4 inline-flex">
          Fazer uma denúncia
        </Link>
      </section>
    </div>
  );
}
