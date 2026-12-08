import type { ReactNode } from "react";
import { Link } from "react-router";

// Pacote de confiança dos bots da casa, aprovado pelo proprietário em 07/12/2026.
// A regra jurídica fica nos Termos de Uso (cláusula 2.5); aqui vai a versão em linguagem simples.

function Block({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 space-y-2">
      <h2 className="border-b border-felt-800 pb-1 text-base font-bold text-gold-bright">{title}</h2>
      {children}
    </section>
  );
}

export function BotsPage() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 text-felt-100">
      <div className="border-b border-felt-800 pb-4">
        <Link to="/lobby" className="text-xs text-gold-soft hover:underline">
          ← Voltar ao lobby
        </Link>
        <h1 className="mt-2 text-2xl font-bold text-gold-bright">🤖 Como funcionam os bots da casa</h1>
        <p className="mt-1 text-sm text-felt-300">
          Os bots completam as mesas quando falta gente. Eles jogam pelas mesmas regras que você, sem nenhuma vantagem.
        </p>
      </div>

      <div className="zt-panel space-y-6 p-6 text-sm leading-relaxed">
        <Block title="Como reconhecer um bot">
          <ul className="list-disc space-y-1 pl-5">
            <li>O bot aparece com 🤖 no lugar da foto, e o nome dele começa com «bot_».</li>
            <li>Nenhum jogador pode criar conta com nome começando com «bot_».</li>
            <li>No lobby, a mesa mostra quantas pessoas e quantos bots estão sentados.</li>
            <li>Ao entrar numa mesa com bot, você recebe um aviso.</li>
          </ul>
        </Block>

        <Block title="O que o bot vê">
          <p>Exatamente o que você vê no lugar dele, e nada além:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>as próprias cartas;</li>
            <li>as cartas comunitárias, no mesmo momento em que abrem para todos;</li>
            <li>as apostas da mesa;</li>
            <li>o painel de estatísticas dos oponentes, o mesmo que você abre ao clicar num jogador.</li>
          </ul>
          <p>
            O bot <strong>não</strong> vê cartas fechadas de ninguém, <strong>não</strong> sabe a próxima carta e{" "}
            <strong>não</strong> troca informação com outro bot. A mesa entrega a ele a mesma mensagem que entrega a um
            jogador sentado, e um teste automático confere isso a cada mudança no sistema.
          </p>
        </Block>

        <Block title="Como ele decide">
          <p>
            Com o que sabe da modalidade e com os números do painel dos oponentes. Por exemplo: contra quem desiste muito
            diante de c-bet, ele blefa um pouco mais; contra quem quase nunca desiste, blefa menos.
          </p>
        </Block>

        <Block title="Como você confere">
          <ul className="list-disc space-y-1 pl-5">
            <li>No fim de cada mão, as cartas do bot abrem para a mesa, mesmo quando ele desiste.</li>
            <li>
              Clique no bot para ver o painel dele: o <strong>Lucro/Prejuízo</strong> no Jogo Real, em reais, e o total de mãos
              que ele jogou.
            </li>
            <li>Um bot que visse as cartas dos outros quase nunca perderia. O resultado dele fica à vista de todos.</li>
          </ul>
        </Block>

        <Block title="Baralho lacrado e conferido" id="conferir">
          <p>Cada mão tem um lacre: um código que a mesa mostra antes de dar as cartas.</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>
              <strong>Antes da mão:</strong> a mesa mostra o lacre (🔒) da semente que vai embaralhar. O lacre não revela
              as cartas.
            </li>
            <li>
              <strong>Sua parte:</strong> o seu navegador manda um número aleatório, que entra na mistura. Assim nem a casa
              escolhe o baralho sozinha.
            </li>
            <li>
              <strong>Fim da mão:</strong> a semente é revelada. O seu navegador refaz o embaralhamento e confere o lacre,
              a ordem de distribuição, as suas cartas, as da mesa e as mostradas.
            </li>
          </ol>
          <p>
            Deu certo, aparece <strong>✓ Baralho conferido</strong>. Em <strong>📥 Mãos</strong>, dá para conferir de novo
            qualquer mão guardada.
          </p>
          <p className="text-felt-300">
            A semente revelada permite refazer o baralho inteiro da mão, inclusive as cartas de quem desistiu. Isso vale
            igual para todos na mesa, bots inclusive.
          </p>
        </Block>

        <Block title="Regras de mesa">
          <ul className="list-disc space-y-1 pl-5">
            <li>No Jogo Real, há no máximo 1 bot por mesa e, por enquanto, 1 bot por torneio.</li>
            <li>Freeroll de Jogo Real não tem bot: o prêmio grátis fica só entre pessoas.</li>
            <li>O bot só completa a mesa: quando alguém entra na fila de espera, ele sai no fim da mão e libera o lugar.</li>
            <li>O bot não escolhe adversário.</li>
          </ul>
        </Block>

        <Block title="O dinheiro do bot">
          <ul className="list-disc space-y-1 pl-5">
            <li>Cada bot tem carteira própria, abastecida pela casa.</li>
            <li>O bot não deposita, não saca por PIX e não transfere dinheiro para jogador.</li>
            <li>Não recebe o cashback do Loss Deflator; quem perde para um bot continua recebendo.</li>
            <li>O bot não gera comissão para agente.</li>
          </ul>
        </Block>

        <Block title="Prefere jogar sem bot?">
          <p>
            No lobby, marque <strong>Mesas sem bot</strong>. A regra completa está nos{" "}
            <Link to="/termos" className="font-semibold text-gold-soft underline">
              Termos de Uso
            </Link>
            , cláusula 2.5.
          </p>
        </Block>
      </div>
    </div>
  );
}
