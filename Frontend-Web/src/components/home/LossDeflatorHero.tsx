import { Link } from "react-router";
import films from "@/data/pineappleDrawFilms.json";
import { formatLessonDuration } from "@/lib/courseDuration";

/**
 * Topo da home (decisão do dono em 08/12/2026): o Loss Deflator é a primeira coisa que o visitante vê.
 * O teaser mostra uma mão de Texas Hold'em conferida no motor
 * (`Motor-Rust/tests/loss_deflator_film_example.rs`): Ana perde o all-in com 81% de chance,
 * e 25% do pote líquido, 75,00 fichas, voltam para ela.
 */
const film = films["loss-deflator-teaser"];
const src = (path: string) => `/videos/${film.filename}.${path}?r=${film.mediaRevision}`;

export function LossDeflatorHero() {
  return <section className="hp-hero hp-hero-deflator" aria-labelledby="deflator-title">
    <div className="hp-hero-inner">
      <div className="hp-hero-copy">
        <p className="hp-badge"><span className="hp-badge-tag">Exclusivo</span> Loss Deflator em todas as mesas</p>
        <h1 id="deflator-title">Perdeu o all-in sendo favorito? Uma parte volta.</h1>
        <p className="hp-lead">Com 56% ou mais de chance no all-in, se a sorte virar, de 7% a 35% do pote líquido voltam para você, na hora.</p>
        <p className="hp-description">Vale no Texas Hold’em, no Short Deck, no No Limit Omaha e no Brazilian Pineapple, no cash e nos torneios, no Treino grátis e no Jogo Real. A devolução sai do próprio pote, descontada de quem venceu.</p>
        <div className="hp-actions"><Link to="/register" className="hp-button">Criar conta e jogar grátis</Link></div>
        <p className="hp-note">Diminui a perda, mas não a elimina · 18+</p>
      </div>
      <figure className="hp-deflator-film">
        <video controls playsInline preload="none" poster={src("webp")} src={src("mp4")}
          aria-label={`${film.title}, ${formatLessonDuration(film.durationSeconds)}`}>
          <track kind="captions" srcLang="pt-BR" label="Português" src={src("vtt")} />
        </video>
        <figcaption><strong>Uma mão de Hold’em, conta por conta.</strong> Par de Ases contra Par de Reis, com os valores conferidos no motor do jogo.</figcaption>
      </figure>
    </div>
  </section>;
}
