import { lazy, Suspense, useState } from "react";
import { Navigate, Link } from "react-router";
import { motion } from "motion/react";
import { isAuthenticated } from "@/lib/auth";
import { PlayingCard } from "@/components/PlayingCard";
import films from "@/data/pineappleDrawFilms.json";
import { formatLessonDuration } from "@/lib/courseDuration";
import { LossDeflatorHero } from "@/components/home/LossDeflatorHero";
import "./home-premium.css";
import { NgrMark, NgrNote } from "@/components/NgrNote";

// Teaser do Brazilian Pineapple na home (decisão do dono em 20/12/2026), no formato do Loss Deflator:
// vídeo pronto com voz, trilha e legenda, aberto a quem não tem conta. A mão 3D sai da home.
const teaser = films["pineapple-draw-trailer"];
const teaserSrc = (ext: string) => `/videos/${teaser.filename}.${ext}?r=${teaser.mediaRevision}`;

const Games = lazy(() => import("@/components/home/GamesSection").then(m => ({default: m.GamesSection})));
const Deflator = lazy(() => import("@/components/home/LossDeflatorSection").then(m => ({default: m.LossDeflatorSection})));

/** Entrada ao rolar a página: sobe e aparece uma vez. Sem movimento para quem pediu menos animação. */
const reveal = {
  initial: { opacity: 0, y: 16 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: "-12% 0px" },
  transition: { duration: 0.45, ease: [0.16, 1, 0.3, 1] as [number, number, number, number] },
};
const VARIANTS = [
  ["pineapple","Brazilian Pineapple","Exclusivo ZT Poker","♥","Três cartas na mão. No flop e no turn, todos mantêm ou trocam uma antes das apostas. No turn, depois da troca, todos descartam uma, aberta para a mesa. O river é como no Hold’em.","3 cartas · 2 trocas · 1 descarte"],
  ["shortdeck","Short Deck","Outra dinâmica","♦","Do 6 ao Ás. Aqui, flush supera full house e trinca supera sequência.","36 cartas"],
  ["omaha","No Limit Omaha","Mais combinações","♣","Quatro cartas na mão. Use exatamente duas delas e três comunitárias.","2 + 3 no showdown"],
  ["holdem","Texas Hold’em","O clássico","♠","Duas cartas na mão, cinco na mesa. Forme a melhor combinação de cinco.","52 cartas"],
];

function DecisionChallenge() {
  const [answer, setAnswer] = useState<number | null>(null);
  return <section className="hp-section" id="desafio" aria-labelledby="decision-title">
    <motion.header className="hp-heading" {...reveal}><p className="hp-kicker">Experimente pensar o jogo</p><h2 id="decision-title">Uma mão. Uma boa pergunta.</h2><p>A decisão começa antes de clicar em pagar. Experimente um pouco da Academy.</p></motion.header>
    <motion.div className="hp-challenge" {...reveal}>
      <div className="hp-table" aria-label="Exemplo fictício de Texas Hold’em no river">
        <div className="hp-table-top"><span>Texas Hold’em</span><span>River · exemplo</span></div>
        <div className="hp-opponent"><PlayingCard faceDown size="sm" /><PlayingCard faceDown size="sm" /><span className="hp-who">Adversário · aposta 50</span></div>
        <div className="hp-pot"><span>Pote após a aposta</span><strong>150 <small>fichas</small></strong></div>
        <div className="hp-board">{["Qs","7h","2c","9d","Kh"].map(code => <PlayingCard key={code} code={code} />)}</div>
        <div className="hp-hand"><PlayingCard code="Ah" /><PlayingCard code="Qd" /><span className="hp-who">Sua mão</span></div>
        <p className="hp-caption">Cartas ilustrativas. As chances dependem das mãos possíveis do adversário.</p>
      </div>
      <div className="hp-challenge-copy"><p className="hp-kicker">O preço do call</p><h3>Você precisa pagar 50. Qual é a equidade mínima?</h3><p>Já há 150 fichas no pote, incluindo a aposta adversária. Considere a última decisão da mão, sem rake nem novas apostas.</p>
        <div className="hp-answers" aria-label="Escolha a equidade mínima para o equilíbrio">{[20,25,33].map(value => <button key={value} type="button" aria-pressed={answer===value} onClick={() => setAnswer(value)}>{value}%</button>)}</div>
        <div className="hp-answer" aria-live="polite" aria-atomic="true">{answer===null ? <p>Escolha uma resposta para ver o raciocínio.</p> : <><strong>{answer===25 ? "Isso: 25% para empatar em valor esperado." : "O ponto de equilíbrio é 25%. Veja por quê."}</strong><p>50 ÷ (150 + 50) = 25%. Seu call forma um pote final de 200. Acima desse limiar, o call tem EV positivo neste modelo. Isso não revela a sua equidade real nem garante o resultado da mão.</p></>}</div>
        <Link to="/curso/m0l4" className="hp-link">Começar pelos fundamentos na Academy</Link><p className="hp-source">Conceito: <a href="https://ocw.mit.edu/courses/15-s50-poker-theory-and-analytics-january-iap-2015/resources/mit15_s50iap15_l3_basic/" target="_blank" rel="noreferrer">MIT · Poker Theory and Analytics, aula 3</a>. Exemplo original ZT.</p>
      </div>
    </motion.div>
  </section>;
}

function VisitorHome() {
  const [gamesOpen,setGamesOpen]=useState(false);
  const [deflatorOpen,setDeflatorOpen]=useState(false);
  return <div className="hp">
    <LossDeflatorHero />
    <section className="hp-hero" aria-labelledby="home-title">
      <div className="hp-hero-inner"><div className="hp-hero-copy"><p className="hp-badge"><span className="hp-badge-tag">Exclusivo</span> Nova modalidade brasileira</p><h2 id="home-title" className="hp-hero-title">Brazilian Pineapple</h2><p className="hp-lead">Três cartas. Duas trocas. Um descarte.</p><p className="hp-description">No flop e no turn, antes das apostas, cada um decide na sua vez: manter ou trocar uma carta. No turn, depois da troca, todos descartam uma, aberta para todos. O river é jogado com duas, como no Hold’em.</p>
        <div className="hp-actions"><Link to="/curso#trilha-pineapple" className="hp-button">Aprenda as regras</Link></div><p className="hp-note">Regra nova em todas as mesas, do Treino grátis ao Jogo Real · 18+</p></div>
        <figure className="hp-deflator-film"><video controls playsInline preload="none" poster={teaserSrc("webp")} src={teaserSrc("mp4")} aria-label={`${teaser.title}, ${formatLessonDuration(teaser.durationSeconds)}`}><track kind="captions" srcLang="pt-BR" label="Português" src={teaserSrc("vtt")} /></video><figcaption><strong>Uma mão inteira, do começo ao fim.</strong> As trocas, o descarte aberto e o showdown, com as fichas conferidas no motor do jogo. Quem está all-in não troca. O resto da regra está na Academy.</figcaption></figure>
      </div>
    </section>
    <ol className="hp-path" aria-label="Como começar">{[["Descubra o jogo","História, regras e possibilidades."],["Entenda a decisão","Aulas, exemplos e perguntas."],["Pratique no seu ritmo","Mesas de Treino grátis, sem depósito."]].map(([title,body],i)=><li key={title}><span aria-hidden="true">{i+1}</span><p><strong>{title}</strong>{body}</p></li>)}</ol>
    <DecisionChallenge />
    <section className="hp-section hp-academy" aria-labelledby="academy-title"><div><p className="hp-kicker">Zero Tilt Academy</p><h2 id="academy-title">Muito além da próxima carta.</h2><p className="hp-body">De um baralho do século XV à matemática de uma aposta. Explore o jogo com contexto, exemplos visuais e referências que você pode consultar.</p><Link to="/curso" className="hp-link">Explorar a Academy</Link><ul className="hp-topics" aria-label="Temas"><li>História</li><li>Estratégia</li><li>Matemática</li><li>Autocontrole</li></ul></div>
      <Link to="/curso/m0l1" className="hp-lesson"><div className="hp-lesson-image"><img src="/videos/zt-intro-m0l1-v4.webp" width="1280" height="720" loading="lazy" alt="As cartas antes do poker — nova aula de história" /><span aria-hidden="true">▶</span></div><div className="hp-lesson-info"><p className="hp-kicker">História · aula 1</p><h3>As cartas antes do poker</h3><p>Um objeto de museu. Muitas perguntas. Veja o que a história realmente documenta.</p><span className="hp-link">Assistir à aula</span></div></Link>
    </section>
    <section className="hp-section hp-games" id="modalidades" aria-labelledby="games-title"><motion.header className="hp-heading" {...reveal}><p className="hp-kicker">Encontre a sua mesa</p><h2 id="games-title">Quatro jogos. Novas maneiras de pensar.</h2><p>Uma conta, diferentes desafios. Conheça as regras antes de entrar.</p></motion.header>
      <div className="hp-variants">{VARIANTS.map(([tone,name,detail,symbol,body,tag],i)=><motion.article className={`hp-variant ${tone}`} key={name} {...reveal} transition={{ ...reveal.transition, delay: i * 0.06 }}><div className="hp-variant-top"><p>{detail}</p><span aria-hidden="true">{symbol}</span></div><h3>{name}</h3><p>{body}</p><span className="hp-tag">{tag}</span></motion.article>)}</div>
      <button type="button" className="hp-disclosure" aria-expanded={gamesOpen} aria-controls="home-replays" onClick={()=>setGamesOpen(!gamesOpen)}>{gamesOpen ? "Fechar demonstrações" : "Ver uma mão de cada modalidade"}<span aria-hidden="true">{gamesOpen ? "−" : "+"}</span></button>
      <div id="home-replays" hidden={!gamesOpen}>{gamesOpen && <div className="hp-expanded"><Suspense fallback={<p role="status">Carregando demonstrações…</p>}><Games /></Suspense></div>}</div>
    </section>
    <section className="hp-section hp-control" aria-labelledby="control-title"><div><p className="hp-kicker">Clareza para jogar</p><h2 id="control-title">O controle também faz parte do jogo.</h2></div><div className="hp-control-list">
      <article><h3>Treino grátis</h3><p>Fichas virtuais, sem valor, para experimentar. O saldo de treino é separado do saldo de Jogo Real.</p></article>
      <article><h3>Conheça o Loss Deflator</h3><p>Entenda quando se aplica a redistribuição de parte do pote líquido e acompanhe os exemplos. O mecanismo não elimina perdas.</p><button type="button" className="hp-link" aria-expanded={deflatorOpen} aria-controls="home-deflator-details" onClick={()=>setDeflatorOpen(!deflatorOpen)}>{deflatorOpen ? "Fechar explicação" : "Ver regras e simulação"}</button></article>
      <article><h3>Respeite seu limite</h3><p>Defina tempo e orçamento. Faça uma pausa quando a vontade de recuperar perdas começar a guiar suas decisões.</p><Link to="/jogo-responsavel" className="hp-link">Jogo responsável</Link></article>
    </div><div id="home-deflator-details" className="hp-full" hidden={!deflatorOpen}>{deflatorOpen && <div className="hp-expanded"><Suspense fallback={<p role="status">Carregando explicação…</p>}><Deflator /></Suspense></div>}</div></section>
    <section className="hp-band" aria-labelledby="agent-title"><div className="hp-section hp-agent"><div><p className="hp-kicker">Agente ZT Poker</p><h2 id="agent-title">Uma comunidade. Um único nível.</h2><p className="hp-body">Traga jogadores diretamente, acompanhe sua operação e desenvolva sua comunidade.</p><Link to="/rede" className="hp-link">Conhecer o programa</Link></div><div className="hp-agent-numbers"><div><strong>30%</strong><span>do NGR<NgrMark className="hp-footnote-mark" /> dos jogadores diretos</span></div><div><strong>35%</strong><span>ao atingir a meta mensal</span></div><NgrNote className="hp-footnote" /><p>Sujeito à aprovação, às regras do programa e ao fechamento mensal conciliado.</p></div></div></section>
    <section className="hp-section hp-final" aria-labelledby="final-title"><h2 id="final-title">Sua próxima decisão? Começar a aprender.</h2><Link to="/register" className="hp-button">Criar conta grátis</Link><p>18+ · Poker envolve risco de perda. Jogue com responsabilidade.</p></section>
  </div>;
}
export function HomePage() { return isAuthenticated() ? <Navigate to="/curso" replace /> : <VisitorHome />; }
