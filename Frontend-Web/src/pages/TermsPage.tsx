import type { ReactNode } from "react";
import { Link } from "react-router";

// Texto espelhado de Documentacao/TERMOS_DE_USO_E_SERVICO.md (dono do texto legal).
// TermsPage.test.ts confere data e cláusulas contra o documento: altere os dois juntos.

/** Índice para chegar à cláusula sem rolar tudo: número e assunto curto. */
const INDEX = ["Quem pode jogar", "Conduta e bots", "Academy", "Agente ZT", "Privacidade", "Dinheiro e saldos", "Baralho", "Foro e aceite", "Torneios e quedas"];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section id={`item-${parseInt(title, 10)}`} className="scroll-mt-20 space-y-2">
      <h2 className="text-base font-bold text-gold-bright border-b border-felt-800 pb-1">{title}</h2>
      {children}
    </section>
  );
}

export function TermsPage() {
  return (
    <div className="zt-reading mx-auto w-full max-w-4xl space-y-6 text-felt-100">
      <div className="border-b border-felt-800 pb-4">
        <Link to="/" className="zt-back">
          ← Voltar à página inicial
        </Link>
        <h1 className="zt-page-title">
          Termos de Uso e Condições do Serviço
        </h1>
        <p className="text-xs text-felt-400">
          Última atualização: 31 de dezembro de 2026 • Zero Tilt Poker & Zero Tilt Academy
        </p>
      </div>

      <div className="zt-panel space-y-6 p-6 leading-relaxed text-sm">
        {/* Sumário — não substitui as cláusulas abaixo */}
        <div className="rounded-lg border border-gold-soft/30 bg-felt-950/70 p-4 text-xs text-felt-200 space-y-2">
          <p className="font-bold text-gold-bright uppercase tracking-wider">
            📌 Em linguagem clara (resumo em 1 minuto):
          </p>
          <ul className="list-disc pl-4 space-y-1">
            <li><strong>Esporte da mente:</strong> habilidade, matemática e controle emocional pesam mais que a sorte no longo prazo — sem promessa de ganho.</li>
            <li><strong>Maioridade:</strong> apenas maiores de 18 anos, uma conta por pessoa.</li>
            <li><strong>Jogo Real:</strong> depósito, entrada e saque exigem verificação de identidade aprovada; o saque só vai para chave PIX do mesmo CPF verificado.</li>
            <li><strong>Mesma rede, mesas diferentes:</strong> duas contas do mesmo IP ou da mesma sub-rede (por exemplo, o mesmo Wi-Fi) não sentam na mesma mesa cash; nos torneios, ficam em mesas diferentes até a mesa final.</li>
            <li><strong>Loss Deflator:</strong> vale em todas as modalidades, no cash e nos torneios, no Treino grátis e no Jogo Real, e sai do próprio pote.</li>
            <li><strong>Baralho:</strong> embaralhado por gerador criptográfico e mão assinada; no fim de cada mão, o seu navegador confere automaticamente o lacre e as cartas que você viu (Provably Fair, item 7.3).</li>
            <li><strong>Agente ZT Poker:</strong> um nível direto, sem taxa de adesão e sem comissão por cadastro.</li>
            <li><strong>Tolerância zero com trapaça:</strong> robôs, assistência em tempo real, conluio ou contas múltiplas levam à suspensão.</li>
          </ul>
        </div>

        <nav aria-label="Índice dos Termos" className="flex flex-wrap gap-x-5">
          {INDEX.map((label, i) => (
            <a key={label} href={`#item-${i + 1}`} className="inline-flex min-h-11 items-center text-gold-soft underline underline-offset-4">
              {i + 1}. {label}
            </a>
          ))}
        </nav>

        <p>
          Este contrato de Termos de Uso ("Contrato") rege o uso da plataforma de poker online ("Plataforma") por qualquer usuário cadastrado ("Jogador"). Ao criar uma conta ou utilizar os serviços da Plataforma, o Jogador aceita integralmente os termos aqui descritos.
        </p>

        <Section title="1. Elegibilidade, Maioridade e Reconhecimento Legal do Poker">
          <p>1.1. O acesso à Plataforma é restrito a indivíduos maiores de 18 (dezoito) anos de idade com plena capacidade civil. Ao cadastrar-se, o Jogador declara sob as penas da lei a veracidade de suas informações.</p>
          <p>1.2. A Plataforma trata o poker como esporte da mente, em que habilidade, matemática e controle emocional preponderam sobre a aleatoriedade no longo prazo, sem qualquer promessa de ganho. O Jogador deve observar a legislação aplicável à sua jurisdição.</p>
          <p>1.3. É estritamente proibida a criação de múltiplas contas por um mesmo indivíduo (<em>multi-accounting</em>).</p>
          <p>1.4. O uso do Treino grátis (“Play Money”: fichas virtuais, sem valor em dinheiro) pode permanecer disponível durante a análise da conta. Depósitos, novas entradas e ações com saldo de Jogo Real dependem de verificação de identidade aprovada e dos controles de proteção aplicáveis.</p>
        </Section>

        <Section title="2. Regras de Conduta, Antifraude e Proibição de RTA">
          <p>2.1. <strong>Proibição de Assistência em Tempo Real (RTA) e Bots:</strong> É expressamente vedado o uso de robôs (<em>bots</em>), inteligência artificial em tempo real (RTA), softwares de automação ou assistência ilícita durante o jogo ao vivo em mesas com outros jogadores humanos. Ferramentas de estudo restringem-se à área de treino da Zero Tilt Academy (quiz e exercícios), nunca durante mãos ao vivo. Esta vedação vale para os Jogadores; os bots da casa, operados pela Plataforma, seguem o item 2.5.</p>
          <p>2.2. <strong>Proibição de Conluio (<em>Collusion</em>):</strong> É proibida qualquer combinação prévia, compartilhamento de informações de cartas ou cooperação ilícita entre Jogadores na mesma mesa para obter vantagem indevida sobre terceiros.</p>
          <p>2.3. <strong>Restrição de IP e Sub-Rede:</strong> Nas mesas cash, o sistema antifraude da Plataforma recusa automaticamente a entrada de um Jogador na mesa em que outra conta já tenha assento ativo a partir do mesmo endereço IP público ou da mesma sub-rede (/24 em IPv4; /64 em IPv6). Nos torneios, a rede considerada é a da inscrição: contas da mesma rede são sentadas em mesas diferentes enquanto o torneio tiver mais de uma mesa, e a inscrição é recusada quando já houver uma conta da mesma rede em cada mesa. Quando os jogadores restantes cabem numa mesa só (a mesa final, ou desde o início em torneios pequenos), essas contas podem jogar na mesma mesa, e a Plataforma registra o fato para revisão. Jogadores que compartilham a mesma rede, como o mesmo Wi-Fi, devem escolher mesas diferentes. A Plataforma guarda apenas impressões criptográficas desses endereços, nunca o endereço em si. Para essa restrição, as impressões ficam guardadas só enquanto o assento estiver ativo ou o torneio estiver em andamento. No Jogo Real, a impressão da sub-rede também fica guardada por até 90 dias desde o último uso, para a revisão antifraude de contas que compartilham a mesma rede.</p>
          <p>2.4. <strong>Análise preventiva de integridade:</strong> Quando o sistema antifraude identificar padrão compatível com conluio entre contas, inclusive a troca combinada de cashback do Loss Deflator, as contas envolvidas terão o acesso ao Jogo Real suspenso de forma preventiva até a conclusão de análise humana. Durante a análise, o Jogador não poderá entrar em mesas ou torneios, depositar ou sacar, e o saldo permanece integralmente preservado na carteira. Torneio já iniciado segue normalmente, e eventual prêmio é creditado na carteira em análise. A Plataforma se compromete a concluir a análise em até 48 (quarenta e oito) horas. Concluída a análise, a conta é liberada sem penalidade ou, constatada a infração, aplicam-se as penalidades do item 2.6. A suspensão preventiva não constitui acusação nem penalidade.</p>
          <p>2.5. <strong>Bots da casa:</strong> A Plataforma pode colocar bots próprios ("bots da casa") nas mesas e nos torneios, inclusive de Jogo Real, para completar mesas. O bot da casa aparece identificado com o símbolo 🤖 e com nome iniciado por «bot_», reservado à Plataforma; a mesa com bot é sinalizada no lobby e na entrada. O bot da casa recebe da mesa exatamente as informações que um Jogador recebe no mesmo assento: as próprias cartas, as cartas comunitárias quando abertas a todos, as apostas e o painel de estatísticas do item 5.6. Ele não tem acesso a cartas fechadas de outros Jogadores, à ordem do baralho nem a qualquer informação privilegiada, e não troca informações com outros bots. O bot também não usa as cartas que a semente revelada no fim da mão permite reconstruir (item 7.3). No fim de cada mão, as cartas do bot da casa são mostradas a todos os Jogadores da mesa, mesmo quando ele desiste. No Jogo Real há no máximo 1 (um) bot da casa por mesa, inclusive nas mesas de torneio, e o bot deixa a mesa cash ao fim da mão quando um Jogador aguarda lugar na fila de espera. O bot da casa não participa de torneios gratuitos (freerolls) de Jogo Real. O bot joga com saldo próprio, formado por recursos da Plataforma e registrado separado dos saldos dos Jogadores; o saldo de Jogadores nunca financia bots. O bot não deposita nem saca por PIX e não transfere dinheiro a Jogadores. O que um bot ganha é receita da Plataforma, e o que ele perde é custo dela. O bot da casa não recebe o cashback do Loss Deflator; o Jogador que perde para um bot continua recebendo o cashback, descontado do que o bot ganhou no pote. O bot não gera comissão no Programa Agente ZT. O resultado em reais de cada bot no Jogo Real (Lucro/Prejuízo, em inglês Profit/Loss) e o total de mãos jogadas ficam visíveis no painel do bot para os Jogadores sentados na mesa. O Jogador que não quiser jogar com bots pode escolher, no lobby, só as mesas sem bot. Veja também <Link to="/bots" className="font-semibold text-gold-soft underline">Como funcionam os bots</Link>.</p>
          <p>2.6. <strong>Penalidades:</strong> O descumprimento destas regras resultará na suspensão imediata da conta, perda do saldo de prêmios obtidos ilicitamente e congelamento dos fundos no Ledger imutável para investigação.</p>
        </Section>

        <Section title="3. Zero Tilt Academy, Ferramentas de Estudo e Isenção de Ganhos">
          <p>3.1. A Zero Tilt Academy, suas mesas de estudo com bots didáticos e eventuais ferramentas de coach virtual, quando disponibilizadas, têm fins estritamente pedagógicos e analíticos. O coach limita-se à revisão de mãos já encerradas.</p>
          <p>3.2. A conclusão de módulos ou aprovação em testes de fixação não assegura garantia, promessa de rentabilidade ou ganhos financeiros em mesas reais. O poker é um esporte de habilidade cujo resultado depende de cada decisão individual.</p>
          <p>3.3. <strong>Certificado da Zero Tilt Academy:</strong> é emitido somente pelo servidor da Plataforma, depois que o aluno conclui todas as aulas obrigatórias (vídeo assistido em pelo menos 90%, com as perguntas surpresa respondidas, e quiz aprovado com nota mínima de 70%) e é aprovado na prova final (20 perguntas sorteadas, 30 minutos contados pelo servidor, nota mínima de 70% e uma tentativa a cada 24 horas). A trilha de história do poker é opcional. O certificado traz o nome do aluno, a nota, a data e um código de verificação; qualquer pessoa com o código pode confirmar esses dados na página pública de verificação. Sem verificação de identidade aprovada, vale o nome informado pelo aluno, e o certificado indica isso. A Plataforma pode revogar o certificado obtido por fraude, por terceiros ou por automação, e a revogação aparece na verificação. O certificado atesta o estudo na Plataforma: não é diploma nem curso reconhecido pelo MEC e não garante ganhos (cláusula 3.2).</p>
        </Section>

        <Section title="4. Programa Agente ZT Poker">
          <p>4.1. Quando ativado pela Plataforma, o programa opera em <strong>um único nível</strong>. O Agente ZT recebe 30% da receita líquida atribuível aos jogadores ligados diretamente ao seu código e mais 5 (cinco) pontos percentuais no mês em que atingir a meta de desempenho informada antes do início do ciclo.</p>
          <p>4.2. <strong>Cumprimento à Lei nº 1.521/1951:</strong> Não há cobrança de taxa de adesão ou compra de kits obrigatórios. Nenhuma bonificação é gerada pelo simples recrutamento ou cadastro de novos membros.</p>
          <p>4.3. A base de cálculo é o NGR direto: rake e fees atribuíveis, descontados os benefícios concedidos aos jogadores, estornos, chargebacks, tributos e custos de pagamento diretamente atribuíveis. Não há remuneração sobre cadastro, depósito, saldo, buy-in, prêmio ou perda do jogador.</p>
          <p>4.4. Indicações feitas pelos jogadores do agente não geram comissão. Autoindicação, fraude e movimentação artificial são excluídas da apuração e submetidas à auditoria.</p>
          <p>4.5. <strong>Fechamento:</strong> a apuração usa o mês civil em <code>America/Sao_Paulo</code> e pode ser consolidada pelo administrador a partir do dia 25 do mês seguinte, após a conciliação do ciclo anterior. No Treino grátis, qualquer benefício permanece virtual e sem conversão em dinheiro ou PIX.</p>
        </Section>

        <Section title="5. Privacidade e Proteção de Dados (LGPD — Lei nº 13.709/2018)">
          <p>5.1. A Plataforma processa dados pessoais exclusivamente para execução de contrato, segurança e combate a fraudes.</p>
          <p>5.2. <strong>Garantia de Pseudonimização:</strong> Patrocinadores na rede não têm acesso a dados pessoais sensíveis, CPF, e-mail, telefone ou dados bancários de seus indicados.</p>
          <p>5.3. <strong>Dados nas ferramentas de estudo:</strong> O servidor de treino processa o cenário, a distribuição, as ações e as respostas aos exercícios. As anotações do caderno são salvas neste navegador e podem ser exportadas pelo aluno. A mesa de estudo não envia esses dados a serviços externos de inteligência artificial. Quando disponibilizado, o coach virtual deve analisar somente mãos encerradas do próprio Jogador, sem assistência em tempo real e sem revelar cartas privadas de terceiros. Qualquer uso futuro de provedor externo exige atualização prévia desta política e informação ao titular.</p>
          <p>5.4. Em cumprimento à legislação antifraude, o histórico de partidas (Hand History) é retido por 5 anos (Art. 16 da LGPD).</p>
          <p>5.5. No KYC básico/manual, a Plataforma guarda nome legal, data de nascimento, estado da análise e somente HMAC do CPF com os quatro últimos dígitos; o CPF integral não é persistido nesse fluxo. O acesso administrativo deve ser limitado à análise e segurança da conta.</p>
          <p>5.6. <strong>Estatísticas de estilo de jogo:</strong> A Plataforma calcula estatísticas de estilo de cada Jogador a partir das ações de cada mão: apostas, aumentos, pagamentos, desistências, trocas do Brazilian Pineapple e cartas mostradas no showdown. O cálculo nunca usa cartas fechadas, cartas trocadas ou descartadas nem cartas que não foram mostradas na mesa. Com essas ações, a Plataforma mostra um selo de estilo, até três características e os números VPIP, PFR, 3-bet, c-bet, desistência diante de c-bet e 3-barril, junto com o total de mãos. Os números usam as últimas 1.000 mãos do Jogador, separadas por modalidade, por cash ou torneio e por Treino grátis ou Jogo Real; Treino grátis e Jogo Real nunca se somam. O painel mostra também o total geral de mãos do Jogador no modo da mesa, somando cash e torneio. O selo Tubarão considera também o resultado do Jogador nessas mãos (lucro mínimo de 5 big blinds a cada 100 mãos), mas o valor do resultado de um Jogador nunca é exibido; só o dos bots da casa aparece, conforme o item 2.5. Só os Jogadores sentados na mesma mesa veem essas informações, e apenas enquanto estiverem sentados; não há consulta pública nem ranking. O selo e as características descrevem apenas o estilo de jogo, mudam conforme o Jogador joga e não constituem acusação nem avaliação de conduta. Por serem calculadas e exibidas pela própria Plataforma, igualmente para todos os Jogadores da mesa, essas estatísticas não são assistência proibida pelo item 2.1. As marcas de cada mão ficam guardadas junto com o histórico de partidas, pelo prazo do item 5.4. O Jogador pode pedir informações sobre esses dados pelo suporte, nos termos do art. 18 da LGPD. Como o selo e as características são definidos por tratamento automatizado, o Jogador também pode pedir, pelo suporte, a revisão deles, nos termos do art. 20 da LGPD.</p>
        </Section>

        <Section title="6. Transações Financeiras e Saldos">
          <p>6.1. Todos os saldos e apostas são registrados de forma atômica no Ledger Financeiro Imutável em centavos de moeda corrente.</p>
          <p>6.2. Os depósitos e saques só serão processados após a verificação de segurança da conta.</p>
          <p>6.3. <strong>Movimentação automática via DePix:</strong> depósitos de até R$ 50 são creditados quando o provedor confirma o PIX (<code>processing</code>); o saque permanece bloqueado até a liquidação final (<code>completed</code>). Acima de R$ 50 o saldo só entra no <code>completed</code>. O crédito final corresponde ao <strong>valor líquido recebido do provedor, deduzidas as taxas dele</strong> (visível no extrato da carteira). Se o PIX for cancelado ou expirar depois do crédito provisório, a Plataforma estorna o que ainda estiver na carteira (sem saldo negativo). Saques exigem verificação de identidade aprovada e vão exclusivamente para chave PIX do mesmo CPF informado nessa verificação; chaves de terceiros e de CNPJ são recusadas sem reservar saldo. Saques automáticos seguem até o teto publicado; acima dele, o saque aguarda revisão manual em até 24h. Falhas do provedor de saque recreditam o saldo reservado, sem estorno PIX.</p>
          <p>6.4. <strong>Cashback e Loss Deflator:</strong> O benefício vale em todas as modalidades (Texas Hold’em, Texas Hold’em Short Deck, No Limit Omaha e Brazilian Pineapple), nas mesas cash e nos torneios, tanto no Treino grátis quanto no Jogo Real. Após a retirada do rake do main pot e de cada side pot (torneios não cobram rake por mão), a Plataforma devolve ao perdedor all-in parte dos potes líquidos em que era elegível: 7% para equity de 56,0% a 65,9%; 15% de 66,0% a 75,9%; 25% de 76,0% a 85,9%; e 35% de 86,0% a 99,9% (abaixo de 56,0% não há devolução; 100% não tem perdedor possível). A equity considerada é a do instante em que o all-in é pago, contra os oponentes que ainda estavam na mão ao fim daquela rodada de apostas (quem desiste ainda nessa rodada não entra no cálculo; quem desiste numa rodada seguinte continua contando); no Omaha 4 ela respeita a regra de exatamente 2 cartas privadas e 3 comunitárias; no Brazilian Pineapple, usa as cartas privadas que cada jogador tinha naquele instante (3 antes do descarte, 2 depois dele), conta no máximo 2 delas na melhor mão e não considera trocas futuras (quem está all-in não troca mais); nas mesas em que o descarte é no turn, quem ainda tem 3 cartas fica com as 2 que o descarte automático escolhe, sem conhecer o river. Quando o número de desfechos possíveis é grande demais para contagem exata, a equity é estimada por simulação reproduzível: a mesma mão sempre produz o mesmo resultado. O valor devolvido sai do próprio pote, descontado de quem o venceu; nos torneios, é pago em fichas do torneio.</p>
          <p>6.5. O Jogador pode definir limites voluntários de depósito, perda e tempo diário. Reduções entram em vigor imediatamente; aumento ou remoção aguarda período de resfriamento de 24 horas.</p>
          <p>6.6. A autoexclusão temporária ou permanente bloqueia imediatamente depósitos, novas entradas e ações de Jogo Real. Não existe cancelamento antecipado pelo fluxo normal da Plataforma.</p>
        </Section>

        <Section title="7. Transparência e Integridade do Baralho">
          <p>7.1. Cada mão é embaralhada com o algoritmo Fisher-Yates guiado por HMAC-SHA256. A semente da Plataforma (32 bytes) vem do gerador de números aleatórios criptograficamente seguro do sistema operacional do servidor e é misturada às sementes enviadas pelos navegadores dos Jogadores que recebem cartas. A ordem das cartas fica definida no início da mão por essa mistura; nem a Plataforma nem os Jogadores conseguem escolhê-la.</p>
          <p>7.2. Ao término de cada mão, o histórico e a liquidação (potes, rake, eventual Loss Deflator e pagamentos) são gravados e assinados com HMAC-SHA256, para auditoria e resolução de disputas.</p>
          <p>7.3. <strong>Verificação pelo Jogador (<em>Provably Fair</em>):</strong> antes de cada mão, a mesa publica o lacre, que é o hash SHA-256 da semente da Plataforma. No fim da mão, a Plataforma revela a semente, a mistura de sementes e a ordem em que as cartas saíram do baralho, também gravadas no registro assinado do item 7.2. O navegador do Jogador confere automaticamente o lacre, a própria semente, a ordem de distribuição e as cartas vistas na mão. A semente revelada permite reconstruir o baralho inteiro da mão, inclusive as cartas de quem desistiu, igualmente para todos os Jogadores da mesa. O resultado de cada conferência fica guardado somente no navegador do Jogador. Veja também <Link to="/bots#conferir" className="font-semibold text-gold-soft underline">Baralho lacrado e conferido</Link>.</p>
        </Section>

        <Section title="8. Foro e Validade do Aceite Eletrônico">
          <p>8.1. O aceite digital manifestado no cadastro vincula as partes nos termos da MP nº 2.200-2/2001 e Código Civil, elegendo-se o Foro da Comarca de São Paulo/SP.</p>
        </Section>

        <Section title="9. Torneios, Desconexões e Alterações">
          <p>9.1. Torneios seguem blinds progressivos e regras de rebuy publicadas; a Plataforma pode rebalancear mesas para igualdade de condições.</p>
          <p>9.2. Desconexão individual durante a mão: a jogada segue o temporizador da mesa (check/fold); a Plataforma não se responsabiliza pela conexão do Jogador.</p>
          <p>9.3. A Plataforma pode alterar este Contrato mediante publicação da versão atualizada com aviso prévio; o uso continuado implica aceite.</p>
        </Section>

        <div className="pt-4 border-t border-felt-800 text-center">
          <Link to="/register" className="zt-btn-primary min-h-11 px-6!">
            Entendido, ir para o Cadastro →
          </Link>
        </div>
      </div>
    </div>
  );
}
