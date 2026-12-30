# Painel de Controle — Zero Tilt Poker

**Dono** de sprint, backlog, DoD e fases.
Fatos (catálogo, PIX, ciclo): [`STATUS_OPERACIONAL.md`](STATUS_OPERACIONAL.md).
Contrato de agentes: [`../AGENTS.md`](../AGENTS.md).
Gates: [`QUALITY.md`](QUALITY.md).
História: [`DEVELOPMENT_LOG.md`](DEVELOPMENT_LOG.md).

Demo: [zerotiltpoker.net](https://zerotiltpoker.net) — staging, **sem** certificação de produção.

---

## S28 — Brazilian Pineapple novo, site reconstruído e vídeos novos (09–14/11/2026)

- [x] Brazilian Pineapple com as regras de 11/11 (troca só depois do flop e do turn,
  descarte obrigatório no river), site reconstruído e vídeos novos publicados em 14/11 (`073d73aa`, migrations 061 e 062).
  [Evidências](QUALITY.md#publicação-brazilian-pineapple-site-reconstruído-e-vídeos-novos--14112026).
- [x] Carteira em Jogo Real com depósito e saque em cartões separados e extrato embaixo, publicada em 14/11 (`9dd61f7c`); só a aparência mudou.
  [Evidências](QUALITY.md#publicação-carteira-com-depósito-e-saque-em-cartões--14112026).
- [x] Scripts e2e que jogam Brazilian Pineapple respondem ao descarte do river (sintaxe conferida; bateria não rodada).
- [x] CI verde de novo: versão do catálogo da Academy no teste de contrato, `quinn-proto`,
  `quinn-udp` e `rustix` atualizados;
  RUSTSEC-2026-0459 (`libsqlite3-sys`, pacote que a API não compila) como exceção aprovada pelo proprietário em 14/11.
- [x] (24/11: `sqlx` 0.9.1, exceções retiradas;
  [registro](DEVELOPMENT_LOG.md#2026-11-24--troca-do-sqlx-para-091)) Retirar a exceção RUSTSEC-2026-0459 de `API-Axum/.cargo/audit.toml`.
  A API foi para o `sqlx` 0.9.1, que aceita `libsqlite3-sys` 0.40;
  o `rsa` (RUSTSEC-2023-0071) saiu do `Cargo.lock`, então o `audit.toml` foi apagado e o `cargo audit` passa sem nenhuma exceção.
- [x] (24/11: corrigido no teste) Teste instável no motor:
  no CI do `02f9ec29` (run 45505802536) falhou `motor_tests::csprng_tests::prop_bytes_preenche_buffer`,
  que sorteava buffers a partir de 1 byte e exigia um byte não zero; com 1 byte, `0` sai 1 vez em 256 (cerca de 0,2% das rodadas).
  Agora começa em 16 bytes (chance de tudo zero 2^-128).
  A função `secure_random_bytes` estava certa.
- [x] Caddy da imagem web compilado com Go 1.26.11 (19/11):
  o Go 1.26.10 trazia a CVE-2026-97054 (HIGH, `net/http`), que reprovou a varredura da imagem no CI do `75c08475`.
  Varredura local do Trivy limpa (vulnerabilidades, configuração e segredos).
- [x] (23/11, etapa 3: `time` no lugar, exceção retirada;
  [registro](DEVELOPMENT_LOG.md#2026-11-23--troca-do-chrono-e-destino-dos-dumps-etapa-3)) Trocar o `chrono` da API por `time` ou `jiff` e retirar a exceção RUSTSEC-2026-0543 de `API-Axum/.cargo/audit.toml`.
  O aviso (`chrono` sem manutenção; sem falha de segurança conhecida nem versão corrigida) reprovou o CI do `75c08475`;
  a exceção temporária foi aprovada pelo proprietário em 19/11.
  São 13 arquivos da API mais a feature `chrono` do `sqlx`; conferir o formato das datas no JSON e no banco.
- [x] Brazilian Pineapple v4 (troca no flop, turn e river; descarte aberto), relógio de 15 + 5 s,
  vídeos e m6l3 publicados em 22/11 (`195ae908`, sem migration nova), por ordem do proprietário,
  depois da suíte massiva e da campanha aprovadas.
  [Evidências](QUALITY.md#publicação-brazilian-pineapple-v4-relógio-de-15--5-s-e-suíte-massiva--22112026).
- [ ] Proprietário jogar mãos de Brazilian Pineapple no site publicado (Play Money, computador e celular),
  ouvir som e vibração e assistir aos vídeos novos.
  Nenhuma mão foi jogada em produção; o teste completo foi numa cópia local do banco.
- [ ] Abrir a carteira em Jogo Real com sessão no site publicado.
  Em 15/11 o login da conta do proprietário foi recusado três vezes (senha incorreta);
  falta ele redefinir a senha ou autorizar uma sessão temporária gerada no servidor.
- [x] Campanha `full-validation -Phase pineapple` com o descarte do river e o banco de tempo (16/11, local,
  autorizada pelo proprietário): aprovada nos sete estágios, incluindo rede com 5 e 20 mesas.
  Os validadores estavam desatualizados e foram corrigidos.
  [Resultado](FULL_VALIDATION.md#campanha-do-brazilian-pineapple-atual-com-banco-de-tempo--16112026).
- [x] Segurança do login, item 1 (16/11, publicado em 19/11): refresh token de uso único.
  Cada renovação troca o token; um token já trocado que reaparece depois de 30 segundos derruba aquela sessão e fica registrado em `audit_logs`;
  sair da conta (`POST /api/auth/logout`) encerra a sessão no servidor.
  Sessões abertas antes da mudança continuam valendo.
  Migration 063.
  [Registro](DEVELOPMENT_LOG.md#2026-11-16--refresh-token-de-uso-único-local).
- [x] Migration 063 publicada com a API e o frontend novos em 19/11 (`17211d39`, 21:01 em São Paulo),
  por ordem do proprietário; a VPS estava na 062 antes da troca.
  [Evidências](QUALITY.md#publicação-refresh-token-de-uso-único-banco-de-tempo-e-mesas-da-home--19112026).
- [x] Segurança do login, item 2 (23/11, etapa 4):
  sessão por cookie `HttpOnly; Secure; SameSite=Strict` no lugar do JWT em `localStorage`,
  com `X-ZT-CSRF` nas escritas e migração de quem estava logado.
  [Registro](DEVELOPMENT_LOG.md#2026-11-23--login-por-cookie-etapa-4).
- [x] `credit_wallet` confere as linhas afetadas (16/11, publicado em 19/11):
  crédito que não alcança conta nenhuma vira erro e desfaz a transação de quem chamou;
  o recrédito do saque recusado (`payout_worker`) passa pela mesma função.
  [Registro](DEVELOPMENT_LOG.md#2026-11-16--crédito-na-carteira-confere-a-conta-local).
- [x] Livro único do dinheiro avaliado (16/11): recomendado.
  Hoje o extrato do jogador só mostra PIX; mesa, torneio, Loss Deflator,
  depósito manual e ajuste do admin ficam em outros três registros, e o saldo é alterado em 13 pontos de 4 arquivos.
  [Avaliação](DEVELOPMENT_LOG.md#2026-11-16--avaliação-do-livro-único-do-dinheiro).
- [x] (24/11, etapa 6, campanha aprovada;
  [registro](DEVELOPMENT_LOG.md#2026-11-24--livro-único-do-dinheiro-etapa-6)) Implementar o livro único (decisão do proprietário):
  tabela só de inclusão com valor, saldo resultante e motivo de cada movimento;
  `credit_wallet`/`debit_wallet` como única porta; conferência automática saldo = soma do livro; extrato completo na carteira.
  Projeto próprio, com campanha de validação, depois de publicar as entregas de 16/11.
- [x] Mesas de demonstração da home (jogos e Loss Deflator) com a mesa do jogo:
  oval, placas com avatar, nome e fichas, troca e descarte do Brazilian Pineapple e pagamento do pote (16/11, publicado em 19/11).
  Conferido em capturas no computador (1280) e no celular (390).
  [Registro](DEVELOPMENT_LOG.md#2026-11-16--mesas-de-demonstração-da-home-com-a-mesa-do-jogo-local).
- [x] Banco de tempo na mesa (16/11, publicado em 19/11), no padrão das salas online, por decisão do proprietário:
  30 s de reserva por jogador, usada sozinha depois do tempo normal do turno; +5 s a cada 10 mãos, teto de 60 s; desconectado não usa.
  Vale em cash e torneio.
  Regra em BUSINESS_RULES 10.2.
  Simulado numa API local com três bots da casa e um jogador lento.
  [Registro](DEVELOPMENT_LOG.md#2026-11-16--banco-de-tempo-local).
- [x] (24/11, etapa 5; [registro](DEVELOPMENT_LOG.md#2026-11-24--os-24-vídeos-de-voz-antiga-regravados-etapa-5)) Regravar os 24 vídeos que seguem com a voz antiga (21 aulas e 3 episódios;
  cerca de 100 mil caracteres da Azure).
  Exceção temporária aprovada pelo proprietário em 22/11 para publicar a `pineapple_draw_v4` com o CI verde:
  lista explícita `LEGACY_VOICE_LESSONS` em `Frontend-Web/src/lib/courseAudit.test.ts` e `ZeroTiltCurso/editorial/render.py`,
  que só pode diminuir (o teste falha se um vídeo da lista já estiver na voz nova).
  Cada vídeo regravado sai da lista.
- [x] Brazilian Pineapple, etapa 1 das regras de 20/11 (local, sem commit): sem ante;
  troca na vez do jogador no flop e no turn e descarte na vez dele no river, antes da aposta;
  desistir sem trocar; tempo esgotado mantém as cartas e dá check, ou desiste se houver aposta.
  Motor, API (cash, torneio, Academy v6), mesa do site e mesa de treino, regra `pineapple_draw_v2`.
  [Registro](DEVELOPMENT_LOG.md#2026-11-20--brazilian-pineapple-sem-ante-e-troca-na-vez-do-jogador-etapa-1).
- [x] Etapa 2 (20–21/11, local, sem commit):
  layout novo das mesas (referência GGPoker, sem copiar marca) no site e nos vídeos;
  roteiros sem ante e com troca e descarte na vez do jogador;
  os 5 vídeos do Brazilian Pineapple regravados (regras 9 min 23 s, vídeo prático 5 min 18 s, aulas m5l3–m5l5);
  textos das aulas, da home e mão automática da home na regra nova.
  [Registro](DEVELOPMENT_LOG.md#2026-11-21--brazilian-pineapple-layout-novo-e-vídeos-na-regra-nova-etapa-2).
- [x] Decisões do proprietário em 21/11 (substituem a etapa 3 antiga), uma sessão por etapa (local, sem commit):
  - [x] A) River com troca (21/11, local, sem commit): na sua vez, troca (ou mantém), descarta e só então age;
    regra `pineapple_draw_v3`, catálogo da Academy v7; motor,
    API (tempo esgotado no river: manter, descarte automático e check), mesa do site e de treino,
    barra de tempo sob a placa de quem está na vez; testes e docs.
    O teste que confere a mão dos vídeos com o motor ficou marcado como pendente até a etapa B.
  - [x] B) Vídeos: barra de botões (Trocar/Manter, Descartar, Check, Aposta, Call, Raise, Fold) e barra de tempo;
    pronúncia "séte"; trailer e regras viram um vídeo só, "Regras na prática"; teaser de ~60 s;
    aula 1 focada nas decisões, sem repetir a mão-modelo; regravação.
  - [x] C) Site: ordem final (Regras na prática → aulas 1, 2 e 3), teaser na home, trailer retirado (21/11, local, sem commit).
    [Registro](DEVELOPMENT_LOG.md#2026-11-21--brazilian-pineapple-ordem-dos-vídeos-no-site-etapa-c).
- [ ] Decisões do proprietário no fim de 21/11 (substituem o banco de tempo de 19/11), uma sessão por etapa (local, sem commit):
  - [x] 1) Regras (21/11, local, sem commit):
    descarte do river aberto para a mesa (regra `pineapple_draw_v4`, campo `river_discard`;
    a troca segue oculta), inclusive o automático;
    relógio de 15 s + 5 s de tempo extra por jogada em todos os jogos, sem reserva acumulada;
    avisos na mesa (som e vibração na vez, aba piscando "Sua vez!", barra vermelha "TEMPO EXTRA" com contagem e som curto).
    Motor, API, mesa do site e de treino, testes e docs.
    [Registro](DEVELOPMENT_LOG.md#2026-11-21--descarte-aberto-relógio-de-15--5-s-e-avisos-de-vez).
  - [x] 2) Vídeos (21/11, local, sem commit):
    os 5 vídeos do Pineapple na `pineapple_draw_v4` (descarte aberto, 15 + 5 s), mão automática da home,
    texto e quiz de m5l3/m5l4; corrigida a carta descartada que saía como mancha preta na mesa do site (etapa 1).
    [Registro](DEVELOPMENT_LOG.md#2026-11-21--brazilian-pineapple-vídeos-na-regra-v4-etapa-2).
  - [x] m6l3 (22/11, decisão do proprietário):
    texto corrigido (troca na vez, antes de agir, no flop,
    no turn e no river) e vídeo regravado com a voz padrão (348,3 s); saiu da exclusão do teste `pineappleRuleText`.
  - [x] Validadores de campanha (22/11, autorizado pelo proprietário):
    `scripts/full-validation.py`, `scripts/full-validation-network.mjs`,
    `scripts/live-e2e-ten-users.mjs` e `scripts/live-sim-full-ritual.mjs` na `pineapple_draw_v4` e no relógio de 15 + 5 s;
    o ritual cobre troca da carta sorteada, desistência na troca e no descarte.
    Corrigido também o envio da carta da troca e do descarte, que ia em `card` (a API lê `amount`) e por isso mexia sempre na primeira carta.
    Campanha do Pineapple aprovada em 22/11: sete estágios, 356 de 356 pares, fold automático aos 20 s na rede.
    [Resultado](FULL_VALIDATION.md#campanha-do-brazilian-pineapple-v4-com-relógio-de-15--5-s--22112026).
  - [x] Suíte massiva do Brazilian Pineapple (22/11):
    `Motor-Rust/tests/pineapple_draw_massive.rs` (feature `massive-tests`, rodar em release),
    com o Loss Deflator **ligado** por decisão do proprietário. 100 mil avaliações iguais à força bruta (melhor mão de 5 com no máximo 2 privadas,
    com 3 e 2 privadas, e o descarte automático) e 100 mil mãos cash 6-max da mesa do catálogo (rake 5%),
    1% em modo pressão: troca na vez no flop, turn e river, descarte aberto, cartas únicas, potes paralelos,
    vencedores, rake e fichas ao centavo;
    Loss Deflator refeito por fora (foto do all-in, equity exata no flop e no turn,
    Monte Carlo independente no pré-flop, faixa, teto, rateio e débito).
    Passou: 140 devoluções em 140 mãos (0,14% das mãos), faixas 7/15/25/35% = 54/50/23/13,
    8,25% do pote líquido nessas mãos e 0,25% de todo o pote de showdown.
    [Registro](DEVELOPMENT_LOG.md#2026-11-22--suíte-massiva-do-brazilian-pineapple-com-loss-deflator).
  - [x] Desempenho do Loss Deflator no fechamento da mão (achado de 22/11;
    opção escolhida pelo proprietário em 23/11: cálculo único por foto e fora das threads assíncronas; publicado na VPS em 23/11, `3f1ac115`).
    [Registro](DEVELOPMENT_LOG.md#2026-11-23--loss-deflator-um-cálculo-por-foto-do-all-in).
    Achado original: no Omaha e no Brazilian Pineapple,
    o all-in pré-flop usa Monte Carlo de 120 mil amostras por perdedor, dentro do ator da mesa.
    Na suíte massiva, a mão mais lenta levou 12,2 s para fechar (all-in pré-flop de muitos jogadores,
    modo pressão); com jogo comum, até cerca de 2 s.
    Opções: calcular fora do ator (`spawn_blocking`),
    reaproveitar o cálculo entre perdedores da mesma foto ou reduzir amostras no multiway, sempre mantendo a equity auditável.
  - [ ] Acompanhar no Play Money quantas mãos acabam por tempo esgotado, sobretudo no river do Pineapple.
    Consulta de 01/12 (só leitura): nenhuma mão desde 23/11, às 20:42 (7.073 mãos no total).
    O tempo esgotado só fica no `docker logs` (`Player action timed out`), que zera a cada publicação.
    Desde 01/12 (publicado em `5b0ce38a`), cada ação automática é gravada em `turn_timeouts` (migration 073).
    Consulta pronta no [registro](DEVELOPMENT_LOG.md#2026-12-01--tempo-esgotado-gravado-no-banco-migration-073).
    Começa a contar com o próximo jogo.
- [x] (23/11, etapa 3: cifrados com DPAPI em `C:\Users\leofr\Backups\ZeroTilt`, fora do repositório;
  originais apagados depois da conferência) Proprietário indicar para onde mover os dumps de banco em `backups/` no notebook.
- [x] Plano do proprietário de 23/11 ("pode fazer tudo você mesmo"), uma sessão por etapa;
  cada etapa publica na VPS depois dos testes e do CI verde (livro único só depois da campanha):
  - [x] 1) Rebuy e add-on nos torneios (23/11; publicado na VPS em 23/11, `73d0ab99`).
    [Registro](DEVELOPMENT_LOG.md#2026-11-23--rebuy-e-add-on-nos-torneios).
    Pedido original: O motor tem `process_rebuy`/`process_addon` (`tournament_engine.rs`),
    mas a API não os chama e o catálogo tem `allow_addon: false`.
    A plataforma (admin) decide por evento: ligar ou não, preço, fichas, quantidade e até qual nível.
    Rotas, ator do torneio, carteira, prêmio e taxa, tela, testes, BUSINESS_RULES.
  - [x] 2) Bots no site publicado (23/11; correção da entrada na mesa de torneio publicada em `42551d90`).
    [Registro](DEVELOPMENT_LOG.md#2026-11-23--bots-no-site-publicado-etapa-2).
    Pedido original: Bots no site publicado (Play Money): nas 4 modalidades,
    mesa cheia (Hold'em 9, Short Deck 8, Omaha 6, Pineapple 6),
    um torneio com 1 rebuy e 1 add-on por bot e uma sessão de cash com a compra atual do catálogo (500 BB descartado pelo proprietário).
    Máximo de situações distintas por mão (all-in multiway, potes paralelos, aumento e reaumento, check-raise,
    empate, tempo esgotado e tempo extra, Loss Deflator; no Pineapple, troca, manutenção e descarte).
    Contas de teste com e-mail temporário; IP do notebook em `SEAT_IP_GUARD_EXEMPT_IPS` só durante a janela.
    Conferir pagamentos e relatório de cobertura.
    Junto: carteira em Jogo Real com conta de teste, sem dinheiro.
    - [x] (decidido pela delegação de 24/11; feito na etapa 2 do plano de 24/11,
      `809bc84a`) Proprietário decidir o Loss Deflator em mesa cheia:
      hoje a equity do all-in conta como oponentes todos os que ainda estão na mão no pagamento,
      inclusive quem ainda não agiu e depois desiste (BUSINESS_RULES, "Equity multiway");
      com isso o all-in pré-flop quase não dispara o Deflator (1 em 60 heads-up no NL).
      Recomendação: contar só quem já tinha pago ou ainda estava na mão no fim da rodada de apostas do all-in.
    - [x] Tempo esgotado sem aposta fora do Pineapple:
      decidido pela delegação de 24/11 (check em todas as modalidades); feito na etapa 1 do plano de 24/11.
    - [x] Registro do fee de inscrição em `tournaments.total_fees` (painel do admin mostrava zero): `cf28cf8e`, publicado junto da etapa 3.
  - [x] 3) (23/11) Troca do `chrono` (item acima) e destino dos dumps de `backups/`., publicada em `f6e91d9d`.
    [Registro](DEVELOPMENT_LOG.md#2026-11-23--troca-do-chrono-e-destino-dos-dumps-etapa-3).
  - [x] 4) (23/11) Login por cookie (item 2 de segurança).
    [Registro](DEVELOPMENT_LOG.md#2026-11-23--login-por-cookie-etapa-4).
  - [x] 5) (24/11) Regravar os 24 vídeos de voz antiga (amostra m1l1 de 60 s em `artifacts/voz-pronuncia/2026-11-23/`).
    [Registro](DEVELOPMENT_LOG.md#2026-11-24--os-24-vídeos-de-voz-antiga-regravados-etapa-5).
  - [x] 6) (24/11) Livro único do dinheiro, com campanha de validação aprovada.
    [Registro](DEVELOPMENT_LOG.md#2026-11-24--livro-único-do-dinheiro-etapa-6).
- [x] Plano de 24/11 (concluído em 25/11; o proprietário delegou:
  "pode executar conforme julgar que seja o ideal para a plataforma e a jogabilidade/diversão dos jogadores"),
  uma sessão por etapa, na ordem do que mais pesa para o jogador:
  - [x] 1) Tempo esgotado sem aposta a pagar = check em todas as modalidades (hoje só o Pineapple faz isso; nas outras é fold).
    Decisão tomada pela delegação: é o padrão das salas, e quem cai da conexão não perde a mão de graça.
    Com aposta a pagar continua fold.
    Feito em 24/11 (API `automatic_timeout_action`, cash e torneio; saída voluntária da mesa cash passa a desistir também no Pineapple).
    [Registro](DEVELOPMENT_LOG.md#2026-11-24--tempo-esgotado-sem-aposta-vira-check-em-todas-as-modalidades-etapa-1).
  - [x] 2) Loss Deflator em mesa cheia: contar como oponentes do all-in só quem ainda estava na mão no fim da rodada de apostas do all-in (hoje entra quem ainda não agiu e depois desiste,
    e o all-in pré-flop quase nunca dispara: 1 em 60 heads-up no NL).
    Decisão tomada pela delegação.
    Medir antes e depois, em simulação, quantas devoluções e quanto custam; BUSINESS_RULES "Equity multiway" e LOSS_DEFLATOR_EXEMPLOS.
    Feito em 24/11: em 2.000 mãos simuladas na mesa de 9, devoluções 35 → 87 e fechamento mais rápido (pior mão 22,2 s → 15,2 s).
    [Registro](DEVELOPMENT_LOG.md#2026-11-24--loss-deflator-em-mesa-cheia-oponentes-no-fim-da-rodada-do-all-in-etapa-2).
  - [x] 3) Guarda de rede nos torneios: contas da mesma rede em mesas diferentes (a recusa da inscrição fica como alternativa se o torneio tiver uma mesa só).
    Feito em 25/11 (migration 067): separação na distribuição inicial, no rebalanceamento e no rebuy;
    inscrição recusada quando já há uma conta da rede em cada uma das 3 mesas;
    mesa final e torneio pequeno (cabe numa mesa) ficam registrados em `audit_logs` para revisão, sem recusa.
    [Registro](DEVELOPMENT_LOG.md#2026-11-25--guarda-de-rede-nos-torneios-etapa-3).
  - [x] 4) Nota do quiz das aulas corrigida no servidor.
    Feito em 25/11: a API corrige as respostas pelo gabarito de `courseContent.json` (embutido na compilação) e confere o pré-requisito (403 em aula bloqueada);
    nota pronta do navegador é recusada.
    [Registro](DEVELOPMENT_LOG.md#2026-11-25--nota-do-quiz-das-aulas-corrigida-no-servidor-etapa-4).
  - [x] Achado na etapa 3 (25/11, pela leitura do código, não testado no site),
    corrigido em 25/11 a pedido do proprietário ([registro](DEVELOPMENT_LOG.md#2026-11-25--inscrição-tardia-passa-a-dar-assento)):
    a inscrição tardia aceita entrada com o torneio em andamento (os 20 torneios do catálogo têm `late_registration` até o nível 4) e cobra buy-in e fee,
    mas nenhum ponto do coordenador dá assento a quem entra depois do início (assentos só nascem na distribuição inicial,
    no rebuy e na mesa final).
    O lobby mostra "Inscrever" nesses torneios.
    Corrigir antes das etapas 4 e 5: sentar o inscrito tardio na mesa com menos jogadores (respeitando a guarda de rede) ou fechar a inscrição no início.
  - [x] 5) Auditoria das mãos antigas de Short Deck (wheel e equity): relatório, sem mexer em saldo.
    Feito em 25/11: impacto zero em dinheiro real e no Loss Deflator;
    em Play Money, até 84 mãos com vencedor possivelmente errado (1 certa); nada a devolver.
    [Registro](QUALITY.md#auditoria-mãos-antigas-com-o-wheel-e-a-equity-de-short-deck--25112026).
  - [x] 6) Aula cumprida de verdade e certificado merecido (pedido do proprietário em 25/11:
    impedir que o aluno deixe a aula rodando sozinha ou passe no chute para ganhar certificado; aprovado: "pode seguir o q vc recomenda").
    Hoje não há certificado; a conclusão é só o quiz ≥ 70, e o furo é o quiz mostrar a alternativa certa e liberar nova tentativa na hora.
    Duas sessões:
    - [x] 6a) Quiz e vídeo: (1) na reprovação, só a nota e o tema a revisar, sem gabarito;
      espera de 15 min para nova tentativa, contada no servidor;
      alternativas embaralhadas (banco maior de perguntas fica para depois, como conteúdo);
      (2) tempo de vídeo contado pelo servidor só com vídeo tocando, aba visível e velocidade ≤ 2x,
      trecho pulado não conta; quiz abre com ≥ 90% assistido (aulas sem vídeo seguem pela leitura);
      (3) 2 ou 3 perguntas surpresa em momentos aleatórios do vídeo, sobre o trecho recém-passado;
      sem resposta em 60 s, o vídeo pausa e o trecho não conta.
      Progresso já concluído antes da mudança fica preservado.
      Feito em 25/11 (migration 068): rotas `/api/course/lesson`, `/watch` e `/check`;
      perguntas surpresa geradas dos capítulos do vídeo (qual tema acabou de passar),
      errar ou deixar sem resposta apaga o trecho desde a anterior;
      o site publicado recebe as aulas sem o gabarito, que aparece comentado só depois da aprovação.
      [Registro](DEVELOPMENT_LOG.md#2026-11-25--aula-cumprida-de-verdade-quiz-e-vídeo-etapa-6a).
      Depois, a pedido do proprietário ("visitante pode apenas ver os vídeos de apresentação e não dos cursos"):
      vídeo e texto das aulas só com conta (Caddy, API e pacote do site).
      [Registro](DEVELOPMENT_LOG.md#2026-11-25--vídeos-e-texto-das-aulas-só-com-conta).
    - [x] 6b) Certificado emitido só pelo servidor:
      todas as aulas cumpridas pelas regras da 6a e prova final com tempo,
      perguntas sorteadas e uma tentativa por dia;
      certificado com nome do aluno e código de verificação público (página no site que confirma se é verdadeiro).
      Termos de Uso com a regra.
      Feito em 25/11 (migration 069): 25 aulas obrigatórias (história opcional), prova de 20 perguntas em 30 min,
      mínimo 70%, uma tentativa a cada 24 h; código `ZT-XXXX-XXXX-XXXX` conferido em `/certificado/<código>`;
      nome do KYC aprovado ou declarado pelo aluno (o certificado diz qual); Termos 3.3.
      Banco próprio da prova feito em seguida, a pedido do proprietário ("então faça antes do próximo assunto"): 77 perguntas novas, fora do site.
      Decisão do proprietário, se quiser: o repositório no GitHub é público,
      então o banco e o gabarito dos quizzes podem ser lidos lá (fechar o repositório exige conferir o acesso da VPS às imagens do GHCR).
      [Registro](DEVELOPMENT_LOG.md#2026-11-25--certificado-e-prova-final-etapa-6b).
  - Fora do plano, com o proprietário:
    assinatura da Azure (a avaliação acaba por volta de 08/12;
    recomendado passar para pagamento por uso mantendo o recurso F0 gratuito e o teto do `narrate.py`),
    jogar mãos no site e abrir a carteira em Jogo Real.
- [x] (26/11, publicado em `ca64a535`; [Publicação](QUALITY.md#publicação-28-aulas-em-remotion-legenda-opcional-e-brazilian-pineapple-no-jogo-real--26112026)) Plano de 25/11:
  todas as aulas da Academy no formato Remotion (decisão do proprietário em 25/11: "todas as aulas de uma vez").
  Hoje só m5l3–m5l5 e os dois filmes do Pineapple estão nele; as outras 25 aulas usam o renderizador antigo (cartazes de texto).
  Uma sessão por etapa, tudo local até a publicação única no fim:
  - [x] 1) (25/11, local) Base e Módulo 1: mesa animada do Texas,
    Short Deck e Omaha (2 ou 4 cartas, mesa de 4 ou 6, valores em big blinds), cenas novas de grade de mãos,
    posições e comparação, gerador `motion/tools/build_academy.py` (contas da mesa e vencedor do showdown conferidos),
    m1l1–m1l3 narradas e renderizadas.
    O exercício do vídeo é diferente do quiz e da prova final, porque o vídeo é público.
    Feito: m1l1 5min02s, m1l2 3min16s, m1l3 3min27s.
    [Registro](DEVELOPMENT_LOG.md#2026-11-25--aulas-de-estratégia-em-remotion-base-e-módulo-1-etapa-1-do-plano-de-2511).
  - [x] 2) (26/11, local) Módulos 2 e 3 (m2l1–m2l3, m3l1–m3l3; a m2l2 do piloto de 09/11 é refeita no padrão atual).
    [Registro](DEVELOPMENT_LOG.md#2026-11-26--todas-as-aulas-da-academy-em-remotion-etapas-2-a-5-do-plano-de-2511)
  - [x] 3) (26/11, local) Módulos 4 e 6 (m4l1–m4l3, m6l1–m6l3).
    [Registro](DEVELOPMENT_LOG.md#2026-11-26--todas-as-aulas-da-academy-em-remotion-etapas-2-a-5-do-plano-de-2511)
  - [x] 4) (26/11, local; m0l1–m0l3 publicadas como `zt-intro-*`,
    abertas ao visitante) Módulo 0 técnico e Módulo 5 (m0l4–m0l8, m5l1 Short Deck, m5l2 Omaha) e os três vídeos de história (m0l1–m0l3).
    [Registro](DEVELOPMENT_LOG.md#2026-11-26--todas-as-aulas-da-academy-em-remotion-etapas-2-a-5-do-plano-de-2511)
  - [x] 5) (26/11, publicado em `ca64a535`, migration 070) Publicação:
    a API passa a zerar o progresso de vídeo (`course_watch`) quando o vídeo da aula muda,
    porque as perguntas surpresa ficam marcadas em segundos do vídeo antigo e podem cair depois do fim do novo (o aluno no meio da aula ficaria travado);
    `render.py --check`, Vitest, CI e uma publicação só, com ordem do proprietário.
- [ ] Raio-X da Academy (26–30/11; relatório em [`historico/RAIO_X_ACADEMY_2026-11.md`](historico/RAIO_X_ACADEMY_2026-11.md),
  pasta de trabalho apagada em 30/11).
  Corrigidos e publicados em 29/11 (`1254487b`): caderno separado por conta,
  aviso de certificado revogado na impressão, contraste do aviso e link da aula.
  Corrigidos local em 30/11, sem commit: a pergunta surpresa pausa o vídeo em vez de apagar o trecho;
  contagem de 68 questões; consulta pública do certificado sem a nota; chave PIX fora dos arquivos do repositório (só no `.env` do servidor).
  [Registro](DEVELOPMENT_LOG.md#2026-11-30--raio-x-da-academy-fechado-e-correções-restantes-local-sem-commit).
  Seguem abertos:
  - [x] E-04 e robô de saque (01/12, publicado em `5b0ce38a`):
    saque com 10 falhas vai para `HELD` em vez de devolver o saldo;
    a leitura de `retry_count` que travava o robô na primeira falha foi corrigida; «Saques retidos» em Admin → Depósitos.
    [Registro](DEVELOPMENT_LOG.md#2026-12-01--saque-retido-depois-de-10-falhas-e-04-e-robô-de-saque-destravado).
  - [x] E-05 (01/12, publicado em `475abc92`; migration 074):
    código por e-mail em todo saque. `POST /api/payments/pix/withdraw/code` manda o código (10 min, 5 tentativas,
    uso único, 60 s entre envios) e o saque exige o campo `code`.
    Na carteira do site: botão «Enviar código para o e-mail» e o campo do código.
    [Registro](DEVELOPMENT_LOG.md#2026-12-01--código-por-e-mail-no-saque-e-05).
    [Publicação](QUALITY.md#publicação-código-por-e-mail-no-saque-e-05--01122026).
  - [x] Ensaio de restauração (01/12, `scripts/vps-restore-drill.sh` na VPS,
    logo depois da publicação de `5b0ce38a`): `ENSAIO_OK` em 4 s;
    restaurado igual ao vivo em usuários, saldos, livro (0 divergências), saques, Academy, certificados e mãos.
    [Evidências](QUALITY.md#publicação-saque-retido-após-10-falhas-e-04-robô-de-saque-destravado-e-tempo-esgotado-gravado--01122026).
    Repetir depois de cada mudança grande no banco.
  - [x] Nome da modalidade (03/12, pedido do proprietário): sempre «Brazilian Pineapple», nunca só «Pineapple».
    Corrigido nas aulas m0l4 e m6l3 (texto na tela) e m5l1 (texto na tela e narração, regravada na voz Macerio).
    «Pineapple» sozinho fica para a família clássica (Crazy, Lazy, Ultimate) e para nomes no código.
    Os nomes das mesas no lobby já estavam certos desde a migration 057.
    Publicado em `97ab217b` (03/12, 11:26 BRT).
  - [x] Trava preventiva do cashback cruzado (04/12, pedido do proprietário): o par suspeito fica sem Jogo Real até um admin liberar ou banir.
    Regra em `BUSINESS_RULES.md` § 11.2 e Termos 2.4; simulação em `FULL_VALIDATION.md`.
    Publicado em `ed7e6347` (04/12, 16:42 BRT).
  - [x] Nome «No Limit Omaha» no lugar de «Omaha 4» no site e no item 6.4 dos Termos (04/12, pedido do proprietário).
    As aulas da Academy ficam como estão, porque a narração fala «Omaha de quatro cartas».
    Publicado em `c2578d3c` (04/12, 18:30 BRT).
  - [x] Janela «Minhas mãos» da mesa com `<dialog>` nativo (06/12, pedido do proprietário): Esc, foco e fundo travado pelo navegador.
    Achado do `legacy-scan` do Modern Web Guidance; o resto do site já usa os padrões novos.
    Publicado em `ce5e9993` (06/12, 17:10 BRT).
  - [x] Exame curto de dinheiro e segurança antes de crescer o Jogo Real:
    feito em 01/12 ([resultado](historico/RAIO_X_ACADEMY_2026-11.md#exame-curto-de-dinheiro-e-segurança-em-01122026)).
    Carteira, webhook, saque e queda do servidor estão certos.
    Duas correções foram feitas local, sem commit: a corrida entre o saque e o crédito provisório do PIX,
    e o PIX de teste (mock) desligado em produção.
  - [x] E-01 do exame de 01/12 (local, sem commit; o dono escolheu o relatório real e 90 dias de histórico de rede):
    o painel antifraude do admin deixou de mostrar dados fictícios. `GET /api/admin/antifraud/alerts` agora traz os pares que mais trocam fichas no Jogo Real,
    as contas que dividem a mesma sub-rede (migration 072, só a impressão cifrada, 90 dias) e os saques `HELD` marcados.
    O relatório não bloqueia nada sozinho, e a detecção de robô aparece como inativa.
    Os Termos 2.3 citam a retenção.
    Contrato em [ARQUITETURA_E_APIS § 5](ARQUITETURA_E_APIS.md).
    Publicar espera ordem escrita.
  - [ ] Proprietário, se quiser: trocar a chave PIX aleatória no app do banco (a antiga segue no histórico público do GitHub) e pôr a nova só no `.env` da VPS.
  - [ ] Alertas de pacotes do site (30/11): 7 moderados,
    todos em ferramentas de desenvolvimento (`typescript-eslint` e `minimatch`); zero no que vai para o navegador.
    Atualizar quando o Dependabot abrir o pedido.
    Rodar `npm audit fix` com o npm 11 local reescreve o lockfile, então foi desfeito.
  - [ ] Quando houver alunos: escolher o que medir de aprendizagem (pergunta, conta e prazo de guarda dos dados).

---

## S27 — integridade da mesa, saque por titularidade e publicação assinada (19/10–08/11/2026)

- [x] Recuperar a demo após o reinício da VPS de 17/10 e fixar `restart: unless-stopped` nos quatro serviços do Compose (19/10).
  [Registro](DEVELOPMENT_LOG.md#2026-10-19--recuperação-da-demo-após-reinício-da-vps).
- [x] Corrigir advisories de dependências (TLS em 19/10; rustls-webpki, tokio, vite, zod,
  Go/Caddy e pacotes Alpine em 07/11) sem remover gates; API corrigida publicada em 07/11.
- [x] Vitória por fold não revela as cartas do vencedor; `table_state`/`table_info` projetam jogadores por allowlist de campos públicos.
- [x] Contas de bot recusadas no Jogo Real em qualquer caminho; ajuste de saldo do admin grava auditoria na mesma transação.
- [x] Saque Real só com KYC aprovado e para chave PIX do mesmo CPF do KYC; a carteira envia o CPF do titular e avisa a regra.
- [x] `GET /api/admin/liabilities` e painel de passivo com jogadores na visão geral do admin.
- [x] Publicação padrão com imagens do CI assinadas (`scripts/vps-release-attested.sh`, `cosign verify` antes da troca).
  Publicados `ecc79b81`, `182e13bd` e `4088a5f6` em 08/11.
  [Evidências](QUALITY.md#publicação-painel-de-passivo-no-admin--08112026).
- [x] Varredura documental de 08/11: STATUS revisado (S27),
  Termos alinhados ao código (saque só para o CPF do KYC, sem CNPJ),
  página `/termos` espelhando o documento legal com teste de divergência, relatórios e guias sem afirmações desatualizadas.
  Local, sem commit.
  [Registro](DEVELOPMENT_LOG.md#2026-11-08--varredura-documental-guarda-de-rede-e-loss-deflator-em-todos-os-jogos-local).
- [x] Guarda de rede na mesa cash (Termos 2.3):
  entrada recusada quando outra conta ativa na mesma mesa usa o mesmo IP público ou a mesma sub-rede;
  só impressões HMAC, apagadas ao sair (migration 061).
  Contrato PostgreSQL aprovado localmente.
- [x] Loss Deflator em todas as modalidades e nos torneios,
  em Play Money e Jogo Real (decisão do proprietário em 08/11):
  equity 2 + 3 para Omaha 4 e Brazilian Pineapple, incluindo as extras futuras do Pineapple; Termos 6.4, home e filme do Pineapple ajustados.
- [x] Piloto de vídeos profissionais em Remotion (local, sem publicação):
  trailer do Brazilian Pineapple (83 s) e aula M2L2 refeita (≈3 min), 1080p60,
  voz gratuita Thalita Multilingual, trilha e efeitos originais, −16 LUFS, legendas e capítulos.
  Comparação em `artifacts/video-pilot/index.html`.
  [Registro](DEVELOPMENT_LOG.md#2026-11-08--piloto-de-vídeos-em-remotion-local).
- [x] Pineapple Draw substitui o Brazilian Pineapple (decisão do proprietário em 09/11):
  3 cartas, troca opcional de uma antes das apostas do flop, do turn e do river, all-in não troca,
  showdown 2 + 3, mesmas regras de aposta e ante.
  Motor, Loss Deflator (cartas do instante do all-in, sem trocas futuras), API/WebSocket, bots,
  laboratório (catálogo v4), mesa, home, aulas m5l3–m5l5 (sem vídeo até o novo), Termos 6.4 e migration 062 (catálogo só no Play Money).
  Mídia do jogo antigo retirada; m0l4, m5l1 e m6l3 renderizadas de novo.
  Local, sem commit.
  [Registro](DEVELOPMENT_LOG.md#2026-11-09--pineapple-draw-substitui-o-brazilian-pineapple-local).
- [x] Filme completo das regras do Brazilian Pineapple (30 cenas, 7min41s,
  mesmos exemplos e contas do filme atual) e aula M2L2 completa (16 cenas, 4min58s:
  exercício do K♦9♦ com pausa, laboratório e fechamento) no novo renderizador; trailer refeito.
  Voz Antonio (Azure Speech F0) com guias aproximadas, “street” e “oponente”.
  Local, sem publicação.
  [Registro](DEVELOPMENT_LOG.md#2026-11-09--filme-completo-do-pineapple-e-aula-m2l2-completa-em-remotion-local).
- [x] (Decidido em 25/11: todas as aulas,
  ver o plano de 25/11 na S28.) Decidir a escala do formato Remotion para os demais vídeos (referências:
  aula M2L2 do piloto e os cinco vídeos do Pineapple Draw).
  Player, manifesto, `render.py --check` e `courseAudit.test.ts` já aceitam `renderer: "remotion"`.
- [x] Vídeos do Pineapple Draw no renderizador novo (10/11):
  filme completo das regras (37 cenas, 9min47s, 10 capítulos),
  trailer (1min14s) e aulas m5l3–m5l5 (4min05s, 3min12s, 3min14s, com exercício, pausa e resposta comentada).
  Mãos e contas conferidas no motor (`pineapple_draw_film_examples`, agora no CI);
  home com trailer e regras num player com abas; Academy com o filme em destaque.
  Fontes locais (sem rede no render).
  Local, sem commit.
  [Registro](DEVELOPMENT_LOG.md#2026-11-10--vídeos-do-pineapple-draw-em-remotion-local).
- [x] Escuta dos vídeos do Pineapple Draw pelo proprietário (11/11):
  pronúncia reprovada (“small blind”, “turn”, “cash”), visual pouco didático e regras a corrigir.
  Os cinco vídeos serão refeitos.
- [x] Brazilian Pineapple nas regras de 11/11 (decisão do proprietário):
  o jogo volta a se chamar Brazilian Pineapple (identificador `pineapple_draw`);
  troca depois das apostas do flop e do turn;
  descarte obrigatório de uma carta no river antes da última rodada; showdown com 2 privadas, como no Hold’em.
  Motor, Loss Deflator, API (`discard`, `auto_discard`, `discarding`), bots, mesa,
  Academy (catálogo v5, aulas m5l3–m5l5), home, Termos 6.4 e migration 062 (nomes) atualizados localmente.
  Simulação de referência refeita (73,0% sequência ou melhor).
- [x] Proprietário confirmou (11/11): no Brazilian Pineapple a mesa sozinha vale como mão, como no Hold’em.
- [x] Proprietário escolheu a pronúncia (11/11): amostra 6, voz Antonio lendo os termos em inglês dentro de `<lang xml:lang="en-US">`.
- [x] Vídeos do Brazilian Pineapple refeitos (12/11):
  filme de regras (6min05s, 13 capítulos, abre com as cinco comunitárias),
  trailer (2min29s) e aulas m5l3–m5l5 (4min16s, 2min51s, 2min43s), com mesa oval, quatro jogadores,
  fichas em movimento (aposta → pote → vencedor), trocas e descarte animados e a pronúncia aprovada.
  Roteiros gerados por `motion/tools/build_scripts.py`;
  mão-modelo jogada no motor (`pineapple_draw_film_examples`). m0l4, m5l1 e m6l3 regravadas (texto mudou).
- [x] Mesa do jogo no site no layout pedido pelo proprietário (12/11):
  mesa oval com borda de madeira, placa com avatar, nome inteiro e fichas,
  cartas junto do jogador (fechadas para os adversários), fichas da aposta sobre o feltro, pote com fichas, botão do dealer e etiquetas SB/BB.
  Conferida em capturas no desktop (1280) e no celular (390), no flop e no descarte do river.
- [x] Validação dos vídeos e da mesa pelo proprietário passou para a S28.
- [x] Reconstrução do site (13 e 14/11, a pedido do proprietário):
  mesa do jogo com fichas em movimento, sons, ações antecipadas e atalhos; lobby em cartões;
  home com mesa viva; Academy em cartões com capa de vídeo; mesa de treino com a mesa do jogo; carteira nova;
  acabamento geral das telas de conta e do admin; fontes dos vídeos no site.
  Biblioteca Motion.
  Conferido em capturas (desktop e celular) e, no treino, com a API local.
- [x] Pendências do pós-deploy passaram para a S28.
- [x] (26/11: abertura aprovada pelo proprietário, "tá aprovado o jogo real de Brazilian Pineapple",
  antes da rodada com amigos; migration 071;
  [registro](DEVELOPMENT_LOG.md#2026-11-26--brazilian-pineapple-no-jogo-real)) Validar o Brazilian Pineapple no Play Money com jogo real de amigos e decidir a abertura no Jogo Real,
  com nova migration (a campanha `full-validation -Phase pineapple` passou em 16/11; ver S28).
- [x] Decidir a assinatura do Azure antes do fim da avaliação gratuita de 30 dias (criada em 08–09/11/2026):
  convertida em 03/12 para pagamento conforme o uso, com o recurso F0 e alerta de orçamento.
- [x] Publicar as migrations 061 e 062 com o novo motor, API e frontend:
  feito em 14/11 (`073d73aa`), sem inscrição nem jogador sentado na hora da troca.
  Ver S28.
- [x] Levar a guarda de rede aos torneios (separar contas da mesma rede em mesas diferentes ou recusar a inscrição):
  feito em 25/11, etapa 3 do plano de 24/11 (S28).
- [ ] Exercitar com login em produção a tela de saque (CPF do titular) e o painel de passivo com sessão de admin;
  as publicações de 08/11 conferiram só rotas e bundles.
- [ ] Executar o backfill da rede na demo (prévia + confirmação), já publicado como rota administrativa.
  Revisto em 21/12: segue aberto, sem registro de execução e sem data; depende do proprietário.

---

## S26 — auditoria, Academy e Agente ZT (27/09–10/10/2026)

- [x] Corrigir wheel clássico/Short Deck, equity por modalidade e exercícios inconsistentes; evidências em [QUALITY](QUALITY.md).
- [x] Reordenar Academy com pré-requisitos, preservar progresso e aprofundar a base matemática de Pineapple.
- [x] Filme da home com Brazilian Pineapple/Short Deck, fontes, legendas e verificação desktop/celular.
- [x] Mesas dos dez módulos atuais: 35 cenários, bots didáticos, ações completas,
  replay/comparação e caderno salvo/reaberto; cobertura das 28 aulas.
- [x] Ampliar os 25 textos técnicos com exemplos resolvidos, hipóteses e exercícios de laboratório;
  fontes vinculadas; catálogo ampliado para 21 referências.
- [x] Complementar a aula histórica com Omaha (30/09): seis fontes adicionais, duas questões e vídeo de 4min14s;
  o curso específico permanece para outro momento.
- [x] Unificar as dicas locais com a teoria revisada da Academy; retirar a cópia antiga com ranges contraditórios.
- [x] Publicar S26 na demo em 01/10 e registrar evidências de migração, saúde e conteúdo servido em [QUALITY](QUALITY.md).
- [x] Auditar hand histories e settlements antigos quanto a wheel e equity Short Deck,
  sem alterar saldos automaticamente (25/11, etapa 5 do plano de 24/11).
- [x] Corrigir localmente o snapshot no pagamento do all-in, preservando os oponentes após folds posteriores;
  regressões temporais e de side pots aprovadas em 03/10.
  Evidência em [FULL_VALIDATION](FULL_VALIDATION.md); auditoria histórica continua pendente.
- [x] Implementar e concluir localmente a validação focada do Pineapple híbrido:
  matriz cash sem lacunas, MTT até campeão, rede 5/20 mesas com Node Linux e reinício controlado.
  Orçamento de 15 minutos/dois trabalhadores respeitado.
  Resultados Pineapple anteriores continuam como evidência da regra antiga;
  esta entrega não é uma nova campanha integral de todas as modalidades.
  [Evidências](FULL_VALIDATION.md#resultado-consolidado-da-estrutura-híbrida).
- [x] Publicar Pineapple híbrido e filme na home/Academy em 05/10/2026, após autorização, gates e janela sem jogos ativos.
  Código `6b4d8cc0`, quatro serviços saudáveis, 60 migrations e 90 arquivos conferidos.
  [Conferência pública](QUALITY.md#publicação-pineapple--05102026).
- [x] Regravar os 25 vídeos técnicos da grade atual; conferir os 28 vídeos de aula e o filme da home,
  com decodificação integral, cobertura das palavras da narração, legendas, capítulos, transcrições e vínculo com os cenários.
  Retirar mídias obsoletas da pasta pública.
- [x] Publicar conjuntamente Pineapple v2, Academy v3 e revisão visual das 30 produções.
  Publicado `ff2f0b61` em 10/10 às 01:08:31 de São Paulo, após CI, backup e janela ociosa;
  ante/limites, 90 mídias e 65 vistas públicas conferidos.
  [Evidências](QUALITY.md#publicação-conjunta-pineapple-v2--10102026).
- [ ] Escuta editorial humana integral para avaliar prosódia, ritmo e pronúncia além das verificações automatizadas.
  Revisto em 21/12: segue aberta e sem data; vale para os vídeos atuais, refeitos em dezembro.
- [x] Regravar os 30 vídeos com guias fonéticas para os termos ingleses, incluindo “Pineapple” → “painépou” e as três aulas da regra anterior.
  Legendas/capítulos sincronizados e cache versionado; publicado `75971a0c` em 08/10 após CI e verificações técnicas.
  A escuta humana integral permanece separada.
  [Evidências](QUALITY.md#pronúncia-dos-vídeos--08102026).
- [x] Remover `braces` e sua cadeia de build na revisão de 05–06/10/2026, migrando para Tailwind 4.3/PostCSS.
  Auditoria npm integral sem exceções; tema e componentes preservados.
  Publicado `4c9541a3` em 06/10, incluindo `source-map-js` e base Debian corrigidos, após CI aprovado.
  [Conferência](QUALITY.md#remoção-da-exceção-npm--06102026).
- [ ] Expandir a grade atual conforme as 15 etapas do [currículo](CURSO_ESTRATEGIA_POKER.md),
  incluindo aplicações cash/MTT/ICM e análise avançada com modelos declarados.
- [x] Validar a nota do quiz de aula no servidor (feito em 25/11, etapa 4 do plano de 24/11).
- [x] Erro amostral nas fronteiras do Loss Deflator: resolvido em 30/12 com a equity exata.
  [Registro](DEVELOPMENT_LOG.md#2026-12-30--loss-deflator-exato-em-todas-as-modalidades).

---

## Cadência de Sprints — Metodologia Ágil

| # | Parâmetro | Valor |
| --- | --- | --- |
| 1 | **Duração** | 2 semanas (14 dias) |
| 2 | **Sprint atual** | S28 — Brazilian Pineapple novo, site reconstruído e vídeos novos |
| 3 | **Status** | 🟢 Demo/staging no ar; sem cert. produção |
| 4 | **Cerimônias** | Planning + Review + Retrospectiva |
| 5 | **Retrospectivas** | Registradas em `DEVELOPMENT_LOG.md` |

### Definition of Done (DoD) — Critério de "Pronto"

Uma tarefa só está **completa** quando TODOS os critérios abaixo são atendidos:

- **1** · **Código compila sem erros**
  - Verificação: `cargo check` — 0 erros
- **2** · **Zero warnings**
  - Verificação: `cargo check` — 0 warnings
- **3** · **Testes de rotina passam**
  - Verificação: `cargo test` — apenas a suíte determinística e rápida, sem carga probabilística implícita
- **4** · **Cargas de validação**
  - Verificação: `scripts/full-validation.*` — 100 cenários centrais,
    somente após autorização explícita e com relatório de duração/carga/status; gateway Caddy validado por `verify-public-https.sh`
- **5** · **Documentação**
  - Verificação: Fatos → JSON + `documentation-sync`.
    Prosa só no arquivo dono (`AGENTS.md`).
- **6** · **Regras de negócio**
  - Verificação: `BUSINESS_RULES.md`
- **7** · **Gates**
  - Verificação: `QUALITY.md`
- **8** · **Git**
  - Verificação: Commit/push **não** entram no DoD local — ordem explícita

### Histórico de Sprints

> Estes são registros datados. O status operacional atual prevalece: o PIX
> automático está ligado na demo (DePix reconciliado, payout worker, Fase 3),
> sem certificação de produção — ver `STATUS_OPERACIONAL.md` e `DEVELOPMENT_LOG.md`.

- **S01** · Infraestrutura, Tipos Core, Baralho e Avaliador de Mãos
  - Período: 2026-06-01 a 2026-06-14
  - Entregue: 11 módulos, 169 testes
  - Status: ✅ Concluído
- **S02** · Game Loop, Side Pots, Rake, Deflator, Antifraude e Auth
  - Período: 2026-06-15 a 2026-06-28
  - Entregue: 43 testes adicionais, 0 erros
  - Status: ✅ Concluído
- **S03** · Motor Financeiro, Torneios e Validação Extrema
  - Período: 2026-06-29 a 2026-07-12
  - Entregue: 1.816 testes unitários
  - Status: ✅ Concluído
- **S04** · Axum, Dioxus WASM, Fuzzing Extremo e Estresse
  - Período: 2026-07-13 a 2026-07-25
  - Entregue: 2.051 testes + 1M Fuzzing
  - Status: ✅ Concluído
- **S05** · Auditar Parecer Técnico, Idempotência PIX, RwLock & Saneamento
  - Período: 2026-07-25
  - Entregue: Saneamento Completo de Segurança
  - Status: ✅ Concluído
- **S06** · Migração de Tipagem Monetária f64 -> u64 Centavos Inteiros
  - Período: 2026-07-25
  - Entregue: Precisão Monetária Bancária B3
  - Status: ✅ Concluído
- **S07** · Commercial Grade & Redis Snapshots Fault Tolerance
  - Período: 2026-07-26
  - Entregue: Otimização Hand Evaluator + JWT + Redis Recovery
  - Status: ✅ Concluído
- **S08** · Correções críticas de segurança e arquitetura
  - Período: 2026-07-28
  - Entregue: Ledger PIX local, token version, timeout de turno, WebSocket e contratos PostgreSQL
  - Status: ✅ Concluído localmente
- **S09** · Recovery de mão + PIX sandbox
  - Período: 2026-07-29
  - Entregue: Guarda transacional de liquidação; Asaas sandbox restrito
  - Status: ✅ Concluído localmente
- **S10** · Domínio/demo HTTPS + B2B SaaS
  - Período: 2026-07-31 → 2026-08-01
  - Entregue: `zerotiltpoker.net`; tunnel/VPS; migration 014 clubs/agents; rake 15/85; dashboard HTTPS; lobby MTT
  - Status: 🟡 Local pronto — go-live tunnel e commit full pendentes
- **S11** · Frontend TypeScript + demo VPS
  - Período: 2026-08-04 → 2026-08-05
  - Entregue: `Frontend-Web` React/Vite/Tailwind; docs v4.0; regulação jan/2027; VPS Hostinger LE (2026-08-05);
    Resend `zerotiltpoker.net` verified; auth e-mail + Resend na API
  - Status: 🟢 Demo HTTPS + e-mail operacionais
- **S12** · Auth MFA + supply chain + prova live
  - Período: 2026-08-05 → 2026-08-07
  - Entregue: MFA challenges (016); CI/Dependabot/SBOM; legal_actions; settle pós-disconnect;
    settlement HMAC (017); smoke live 10×100 PASS com settlementsVerified; lote sintético 2º limpo
  - Status: 🟢 Fechado (demo); sem cert. produção
- **S13** · Presença online + docs/higiene
  - Período: 2026-08-07
  - Entregue: Badge + hero online; API presence; deploy VPS; DEMO_AMIGOS; sync docs; limpeza de artefatos locais
  - Status: 🟢 Fechado
- **S14–S16** · Admin, depósitos manuais, privacidade
  - Período: 2026-08
  - Entregue: Painel admin; Pedir fichas PIX; WHOIS/noindex
  - Status: 🟢 Fechado
- **S17** · Play Money × Jogo Real
  - Período: 2026-08
  - Entregue: Wallets PM cash/MTT + Real; mesas/torneios isolados por `money_mode`
  - Status: 🟢 Fechado
- **S18** · Variantes + catálogo + validação
  - Período: 2026-08-29
  - Entregue: Short Deck + SD Omaha; frentes/blinds oficiais; 10k mãos/config PASS; e2e Real/PM mesa a mesa PASS; migrations 025
  - Status: 🟢 Fechado (demo)
- **S19** · Sessão resiliente + DePix Sandbox protegida
  - Período: 2026-08-31
  - Entregue: Heartbeat + presence TTL 90s; DePix sk_test + allowlist + HMAC + dedup; migrations 030
  - Status: 🟢 Fechado (demo)
- **S20** · Big Blind Ante 26 níveis + potes laterais
  - Período: 2026-09-01
  - Entregue: Ante = big_blind 26/26 (BBA); ante morto só no main pot; cash sem ante;
    `HoldemFTShortDeck` (VARCHAR 30); 1828 Motor + 35 API PASS; VPS 4/4 healthy
  - Status: 🟢 Fechado (demo)
- **S20b** · História completa + PT-BR normalizado
  - Período: 2026-09-01
  - Entregue: Mundo 8 blocos (1829→Triton, modalidades, lendas,
    eventos) + Brasil 7 blocos (BSOP/CPH/H2 2011‑2014, Akkari/Yuri, Trafane/H2);
    correctPtOrthography + ProseRichText + Dica do Pró; Vite 60 módulos
  - Status: 🟢 Fechado (demo)
- **S20c** · UI polimento iniciante
  - Período: 2026-09-01
  - Entregue: Vazios laterais com história (360|1fr|360), login volta ao centro,
    sem painel duplicado (OnlinePresenceHero), sem A♠ fantasma (case-sensitive cards), fontes por bloco + disclaimer H2 2006; Vite 324KB
  - Status: 🟢 Fechado (demo)
- **S20d** · Polimento total
  - Período: 2026-09-01
  - Entregue: Barra felt/gold, bloco Zero Tilt sem marca de terceiros, H2 fontes e sem A♠ revisado,
    notícias com foto oficial (sem placeholder-728x90); Vite 324KB
  - Status: 🟢 Fechado (demo)
- **S20e** · Ultimate Pineapple cash + MTT
  - Período: 2026-09-02
  - Entregue: Variante `ultimate_pineapple` (3 hole, 2+3); cash PM+Real 0,50/0,50 6-max; MTT R$10 GTD R$100 6-max (034)
  - Status: 🟡 033 na VPS; 034 após rebuild API
- **S21** · Texas rename + FT 8 + Omaha 5 + ranking + agendado + Pix + sim 100k
  - Período: 2026-09-04
  - Entregue: Texas Hold’em (035); FT Short Deck 8-max (036); Omaha 5-max + Pineapple 6-max (037);
    scheduled 21:30 SP auto 5 + tournament_seats (038); SD cash 8-max (039); scheduled 21:30 fixo (040);
    ranking trips>straight (deck.rs); Pix Leofran + saque 24h; lobby max sempre; full-catalog-100 + simulated_100 100k/mesa
  - Status: 🟢 Fechado (demo); VPS 2h 980 mãos R$135
- **S21b** · PM 150+150 sem rebuy + restore MTT + Dockerfile cache
  - Período: 2026-09-04
  - Entregue: PM zera torneio (041); cash existente →150 (042); restore 031–038 registering (043, órfãos limpos);
    PM 150+150 + rebuy MTT ilimitado nv.6 (044); Dockerfile cache deps (build ~20s) + trava anti-dummy
  - Status: 🟢 Fechado (demo); validado fim a fim
- **S22** · Gameplay MTT + fee 15% + bots em MTT
  - Período: 2026-09-07
  - Entregue: 3 mesas/torneio + caps 27/18/15 (048); fee 15% por cima com split 18/12 + total_fees (049);
    ator MTT (mãos, eliminações, payouts, run-out all-in, halt auditável); bots lag_v2 em MTT + painel;
    1º campeão ao vivo (freeroll, payout GTD); Motor 1848 + API 43 + 2 integração MTT
  - Status: 🟢 Fechado (demo); validado ao vivo
- **S23** · Cancela inscrição + admin agenda/cria + textos
  - Período: 2026-09-08
  - Entregue: Unregister pré-start com reembolso total + anulação de fee; estado inscrito + botão Cancelar;
    datetime-local por linha; POST admin cria (max 3×, BBA 26); fallback por status; validado ao vivo fim a fim
  - Status: 🟢 Fechado (demo)
- **S24** · Academy, três modalidades, marca, lobby e proteção
  - Período: 2026-09-10 → 2026-09-24
  - Entregue: Home Academy; login → `/curso`; lobby MTT em cards + cash no celular;
    Hold’em / Omaha 4 (52) / Brazilian Pineapple (057); marca ZT Poker;
    limites voluntários, autoexclusão, KYC manual, recuperação de senha e suporte (058)
  - Status: 🟢 Fechado (demo)
- **S25** · Quatro modalidades, showdown completo e Loss Deflator com side pots
  - Período: 2026-09-26
  - Entregue: Texas tradicional + Texas Short Deck + Omaha 4 + Brazilian Pineapple; showdown da home; rateio do deflator por pote; migration 059
  - Status: 🟢 Publicado na demo
- **S26** · Auditoria, Academy, Agente ZT direto e Pineapple v2
  - Período: 2026-09-27 → 2026-10-10
  - Entregue: Wheel/equity corrigidos; 28 aulas, 35 cenários, 30 vídeos; história do Omaha;
    programa mensal NGR e migration 060 (01/10); Pineapple v2 com ante e limite do pote em todas as rodadas (10/10)
  - Status: 🟢 Publicado na demo; pendências de aprofundamento acima
- **S27** · Integridade da mesa, saque por titularidade e publicação assinada
  - Período: 2026-10-19 → 2026-11-08
  - Entregue: Retomada automática na VPS; cartas não reveladas em vitória por fold; bots fora do Jogo Real;
    saque só para o CPF do KYC; passivo no admin; `vps-release-attested.sh` com `cosign`
  - Status: 🟢 Publicado na demo em 08/11; conferências com login pendentes
- **S28** · Brazilian Pineapple novo, site reconstruído e vídeos novos
  - Período: 2026-11-09 → 2026-11-14
  - Entregue: Troca depois do flop e do turn e descarte no river; mesa oval com fichas, sons e atalhos;
    lobby, home, Academy e carteira refeitos; vídeos do Brazilian Pineapple refeitos; migrations 061 e 062
  - Status: 🟢 Publicado na demo em 14/11 (`073d73aa`, `9dd61f7c`) e 19/11 (`17211d39`:
    refresh token de uso único, banco de tempo, mesas da home, migration 063); mão real e carteira com login pendentes

Catálogo vigente: [`STATUS_OPERACIONAL.md`](STATUS_OPERACIONAL.md).

---

## Roadmap de fases

Marcos de **código/demo**, não certificação de produção.
Detalhe antigo (Dioxus, módulos F2): [`historico/CRONOGRAMA.md`](historico/CRONOGRAMA.md).

```
F1 Fundação          100%
F2 Motor + API       100%  (suíte determinística; carga = FULL_VALIDATION)
F3 Frontend-Web      100%  (Dioxus = histórico git)
F4 Docker + Caddy CI 100%
F5 Auth/TLS/PIX       100%  (DePix reconciliado na demo — Fase 3)
F6 Antifraude        100%
F7 B2B + demo HTTPS   ~90%  falta: cert. produção / multi-pod
```

Pendências conscientes: ownership distribuído de mesa, integração externa de identidade e trilho regulatório 2027.
O KYC básico/manual e os controles de proteção já existem na migration 058.
Deploy: [`../Infraestrutura-Docker/DEPLOYMENT_VALIDATION.md`](../Infraestrutura-Docker/DEPLOYMENT_VALIDATION.md).

---

## Deploy da demo

- **Casa + Cloudflare Tunnel (HTTPS E2E)** · Sem cartão / sem VPS; PC ligado
  - Guia: `Infraestrutura-Docker/DEPLOY_HOME_CLOUDFLARE.md`
- **VPS (demo vigente na Hostinger)** · Servidor 24/7 na nuvem
  - Guia: `Infraestrutura-Docker/DEPLOY_HETZNER.md` + `.env.staging.example`;
    publicação padrão com `scripts/vps-release-attested.sh` ([DEPLOYMENT_VALIDATION](../Infraestrutura-Docker/DEPLOYMENT_VALIDATION.md))
- **Lab local só na máquina** · Dev sem domínio
  - Guia: `docker compose up` + `DOMAIN_NAME=localhost`

**HTTPS obrigatório no browser:** tunnel com Origin CA + Cloudflare **Full (strict)**; VPS com Caddy + Let's Encrypt.  
**CORS:** `https://zerotiltpoker.net` · **PIX:** DePix reconciliado (crédito provisório ≤ R$ 50).

---

## Tarefas por Status — Conclusão Geral

### Tarefas Concluídas (100% Complete)
| # | Tarefa | Pasta | Status |
| --- | --- | --- | --- |
| 1 | **Testes Massivos e de Estresse Extremo** — 1.000 iterações Ante/Blinds, 500 All-in multiway e desconexão | `Motor-Rust/` & `API-Axum/` | ✅ Concluído |
| 3 | **Suíte Antifraude Unificada & Avaliação no Ator** — Real-time risk scoring no TableActor | `Motor-Rust/` & `API-Axum/` | ✅ Concluído |
| 4 | **Persistência Assíncrona do Hand History** — Gravação no PostgreSQL e endpoints REST | `API-Axum/` | ✅ Concluído |
| 5 | **Pipeline CI/CD GitHub Actions & Scripts de Deploy** — `.github/workflows/rust-ci.yml`, `supply-chain.yml` e `scripts/deploy.sh` | `Infraestrutura-Docker/` | ✅ Concluído |

### Escopo deliberadamente adiado

- **PIX** · DePix reconciliado na demo: checkout HMAC, crédito provisório ≤ R$ 50, payout worker com cifra + fila admin
  - Pasta: `API-Axum/` & `Frontend-Web/`
  - Status: 🟢 Na demo (sem cert. produção)
- **COACH** · Especificação integrada: revisão somente pós-mão, um coach com analisadores por rua,
  fatos/hipóteses separados e tags para a Academy.
  MVP Hold’em → matemática/EV → variantes → personalização opt-in.
  Sem RTA e sem reutilizar bots jogadores como coach.
  - Pasta: `Motor-Rust/`, `API-Axum/` & `Frontend-Web/`
  - Status: 📐 Planejado; não implementado
- **AGENTE** · **Agente ZT Poker**: um nível, NGR por carteira, 30% + 5 p.p., metas futuras,
  estornos identificados, prévia de fechamento e novos painéis
  - Pasta: `API-Axum/` & `Frontend-Web/`
  - Status: 🟢 Publicado na demo em 01/10 (migration 060 e painéis); o deploy não ativou agentes.
    Pendentes: ativação administrativa, primeira meta e primeiro fechamento mensal conciliado
- **PF** · **Provably Fair ligado à mesa**: hash da semente antes da mão, revelação no histórico e verificação pelo jogador
  - Pasta: `Motor-Rust/` & `API-Axum/` & `Frontend-Web/`
  - Status: 🟢 Publicado em 08/12 (`e91f803a`): ligado em todas as mesas, cash e torneio (`fair_deal.rs`);
    a conferência pelo jogador está no item 7.3 dos Termos

### Entregas recentes e históricas
- **NET** · **Backfill da rede** — prévia e execução administrativa idempotente/auditada para vincular contas antigas ao primeiro usuário;
  execução na demo ainda pendente
  - Data: 2026-09-27
- **ONL** · **Contador de online** — `presence` API + badge header + hero home; heartbeat autenticado; TTL 90s Redis
  - Data: 2026-08-07
- **AUTH** · **MFA + harden auth** — challenges opacos (mig 016), bcrypt non-blocking, lockout atômico,
  Resend async, guards de produção, LoginPage 2 passos
  - Data: 2026-08-06
- **SEC** · **Supply-chain CI** — rust-ci reforçado, supply-chain workflow, Dependabot, audit.toml
  - Data: 2026-08-06
- **PLAY** · **Mesa jogável no e2e** — `legal_actions` no WS/Frontend; settle após disconnect no `game_actor`
  - Data: 2026-08-07
- **SETL** · **Settlement assinado** — mig 017, HMAC na liquidação, verify no hand-history replay
  - Data: 2026-08-07
- **E2E** · **Smoke live 10×100** — `live-e2e-ten-users.mjs`;
  PASS `0833` (jornada) + PASS `0920` (`settlementsVerified=2`); 2º lote removido, 10 originais preservados
  - Data: 2026-08-07
- **TLS** · **HTTPS público Let's Encrypt** — VPS Hostinger; DNS A `zerotiltpoker.net` → IP da VPS;
  Caddyfile canônico (sem `tls internal`); volume `caddy_data` persistido;
  cert LE emitido 2026-08-05 (issuer Let's Encrypt YE2, validade ~90d).
  Rate limit 429 documentado em `Caddyfile.tls-internal` e `STATUS_OPERACIONAL.json`.
  - Data: 2026-08-05
- **MAIL** · **Resend go-live** — domínio `zerotiltpoker.net` **verified** (DKIM `resend._domainkey`,
  SPF+MX `send` na Hostinger); API `email_provider=resend` + `require_email_verification=true`;
  rebuild `poker_api` com código Resend; `EMAIL_FROM` `noreply@` recomendado.
  Guia: `EMAIL_RESEND.md`.
  - Data: 2026-08-05
- **B2B** · **SaaS multi-tenant (local)** —
  migration `014` (`clubs`, `club_memberships`, `club_agents`, `club_id` em tables/tournaments);
  rake split 15/85 no motor + crédito de `club_rake` no `TableActor`;
  admin API clubs/financials/withdraw/theme/agents;
  dashboard Dioxus `/admin/clubs` via **HTTPS** (JWT + fallback demo); lobby MTT `/tournament/:id`;
  compose com healthchecks API/Caddy; `.env.production.example`.
  - Data: 2026-08-01
- **S10** · **Domínio e demo HTTPS** — `zerotiltpoker.net`; compose `.env`; `Caddyfile.tunnel` + Origin CA;
  `DEPLOY_HOME_CLOUDFLARE.md`; Hetzner opcional; demo amigos (play-money + mesas seed).
  - Data: 2026-07-31
- **S08** · **Correções críticas validadas localmente** — `wallet_transactions` ganhou chave de idempotência,
  identificador externo único, status de provedor e impressão de chave PIX;
  webhook liquida saldo e status na mesma transação;
  saque reserva saldo e emite outbox sem payout externo. `token_version` persistente revoga JWTs após mudança sensível;
  Redis limita IPs de forma compartilhada; timeout de turno aplica fold automático; WSS responde ping/pong e remove campos sensíveis.
  Passaram 1.814 testes determinísticos do motor, 12 unitários da API, 11 contratos PostgreSQL, 1 contrato Redis e Clippy estrito.
  A carga manual não foi acionada.
  - Data: 2026-07-28
- **AUD** · **Deep Audit Fixes, Rate Limiting & Regra do Centavo Ímpar** — 1) Validação HMAC-SHA256 em Webhook PIX (`payments_routes.rs`);
  2) CSPRNG para UUID v4, TOTP e backup codes (`auth.rs`);
  3) Middleware de Rate Limiting `RateLimiter` em memória por IP para endpoints sensíveis de Auth e Pagamentos (`rate_limit.rs`);
  4) Suíte de 6 testes unitários para Flush e 14 proptests de Fuzzing em `fuzz_tests.rs`;
  5) Implementação da Regra do Centavo Ímpar (*Odd Cent Rule* —
  WSOP/TDA Regra 68) em `utils::dividir_pote_empatado` e documentação na Seção 4.4 do `BUSINESS_RULES.md`.
  Todos os testes passando!
  - Data: 2026-07-23
- **LD56** · **Loss Deflator por Equity, após o Rake** — Regra vigente: <56%=0%; 56–65,9%=7%; 66–75,9%=15%; 76–85,9%=25%; ≥86%=35%.
  A fase apenas reconstrói o board no instante do all-in; não determina o tier.
  Main pot e side pots são taxados antes do cashback.
  Multi-WS, multiway equity e `loss_deflators_json` (2026-07-31).
  - Data: 2026-07-31
- **PIX** · **Módulo de Pagamentos PIX** — ledger PostgreSQL e endpoints preservados;
  `payment_gateway.rs` usa Mock ou Asaas Sandbox autenticado.
  Mercado Pago, payout automático e PIX de produção estão desabilitados.
  - Data: 2026-07-29
- **EXFZ** · **Fuzzing Extremo Massivo (1.000.000 de Iterações no Motor Rust)** —
  Implementado `extreme_fuzz_tests.rs` cobrindo 8 módulos críticos (`rake`, `side_pots`, `loss_deflator`,
  `hand_history`, `auth`, `antifraud`, `tournament`, `deck`).
  **1 MILHÃO de mutações estocásticas executadas sem falhas, leaks ou panics** (25.95s).
  Total Motor Rust: **1.904 testes passando**.
  - Data: 2026-07-22
- **ST2** · **Estresse Massivo 1M WS, Red Team 50 Workers & Fix Antifraude** — 1) Correção na fórmula de pontuação de colusão (`CollusionDetector::calculate_score()`) em `antifraud_engine.rs` (100% verde no Motor);
  2) Carga massiva de **1.000.800 mensagens WebSockets** em 100 mesas ativas sem deadlock (`ws_stress_tests.rs`,
  25.81s); 3) Red Team com **50 workers simultâneos** de ataque (1.000 brute-force, 1.000 JWT tampering, 1.000 WS injection).
  - Data: 2026-07-22
- **Cov** · **Fuzzing Massivo MTT, Network Jitter WS & Carga no PostgreSQL Pool** — 1) Fuzzing de Rebalanceamento MTT no Motor Rust (`tournament_fuzz_tests.rs`,
  200.000 iters); 2) Estresse de Instabilidade de Rede e Lag em WebSockets (`ws_network_jitter_tests.rs`);
  3) Estresse de Transações em Massa no PostgreSQL Pool (`db_pool_stress_tests.rs`). `cargo clippy` ✅ (0 warnings),
  **2.051 testes passando** (0 falhas).
  - Data: 2026-07-22
- **RT** · **Módulo Antifraude (IA/ML), Métricas Prometheus & Simulação Red Team** — 1) Módulo `antifraud_engine.rs` no Motor Rust com `BotDetector` (análise de variância de tempo de reação) + `CollusionDetector` + `RiskScore`;
  2) Endpoints `/api/metrics` (Prometheus) e `/api/health/security` no Axum;
  3) Suíte autônoma de Red Team (`red_team_simulation_tests.rs`) validando repulsa a brute-force, JWT tampering e WS injection (4/4 testes ✅).
  Total plataforma: **2.044 testes passando** (0 falhas, 0 clippy warnings).
  - Data: 2026-07-22
- **SEC** · **Hardening de Segurança Enterprise ("Fortaleza Híbrida")** — 1) Security Headers OWASP no Caddyfile (HSTS,
  CSP, X-Frame-Options, X-Content-Type-Options);
  2) Container Hardening (`docker-compose.yml` e `API-Axum/Dockerfile` com `USER 10001`, `cap_drop: ALL`,
  `read_only: true`, `no-new-privileges:true`, `tmpfs`);
  3) DevSecOps Trivy Vulnerability Scanner no CI/CD (`rust-ci.yml`). `cargo clippy` ✅ (0 warnings), **2.036 testes passando** ✅.
  - Data: 2026-07-22
- **FZ** · **Fuzzing Dinâmico & Estresse no Frontend Dioxus (`Frontend-Dioxus`)** —
  10 funções de Fuzzing baseadas em propriedades (`fuzz_tests.rs`) + 10.000 mutações de estado em rajada (`state_stress_tests.rs`).
  Descoberto e corrigido caso limite Unicode com expansão de caracteres turcos `İ` (`to_lowercase()`).
  Total Frontend: **115 suítes de testes passando** (0 falhas, 0 clippy warnings).
  - Data: 2026-07-22
- **ST** · **Fuzzing HTTPS Massivo & Estresse da API Axum (`API-Axum`)** —
  `api_fuzz_tests.rs` expandido para 10 funções de fuzzing cobrindo 100% dos endpoints REST expostos via HTTPS sob 2.000 iterações por função (`552.17s`). 600 operações WSS simultâneas sem deadlock e 30 cadastros/transações paralelas com bcrypt/JWT no PostgreSQL.
  Total API: **34 suítes de testes passando** (0 falhas, 0 clippy warnings).
  - Data: 2026-07-22
- **DB** · **Testes de Integração PostgreSQL (Opção 2)** —
  `api_tests.rs` ativado com banco PostgreSQL real (container `poker_postgres`). 5/5 testes de contrato passando (`register_login_flow`,
  `duplicate_409`, `invalid_credentials_401`, `lobby_join`, `hand_history_404`).
  Fix no gerador `generate_uuid_v4()` (`4{:01x}`).
  - Data: 2026-07-22
- **DOC** · **Orquestração Docker Stack & Proxy HTTPS Caddy (Opção 3)** —
  Stack completa com 6 containers (PostgreSQL, Redis, Zookeeper, Kafka, API Axum,
  Frontend Dioxus Caddy) rodando e comunicando via HTTPS/TLS auto-assinado (`https://localhost`).
  Teste E2E de registro com emissão de JWT passando via proxy (`200 OK`).
  - Data: 2026-07-22
- **5** · **Fuzz & Property Tests (`fuzz_tests.rs`)** — Estratégias `proptest` para `rake`, `side_pots`,
  `loss_deflator`, `auth` JWT e `hand_history` JSON. 6 suítes adicionadas. `cargo clippy` ✅ (0 warnings),
  `cargo test` ✅ (**1.880 testes no Motor-Rust**).
  - Data: 2026-07-21
- **3.9** · **Integração API ↔ Front (WebSockets)** —
  Conexão do Dioxus via WsClient com o TableActor e GameLoop do Axum, sincronizando apostas e turnos com anti-cheat nativo.
  - Data: 2026-07-17
- **I2** · **Testes de Integração + Stress + Fairness + CI/CD** —
  `integration_tests.rs` (5 det.), `stress_integration_tests.rs` (5×200k iters, seed fixo),
  `card_fairness_tests.rs` (3×500k qui-quadrado), `stress_tests.rs` (15);
  `loss_deflator.rs` MC_SAMPLES=500k (tolerância 0,005); `rng_crypto.rs` qui-quadrado;
  10 warnings clippy corrigidos; CI/CD em `.github/workflows/rust-ci.yml` (clippy -D warnings + test + cargo audit).
  Total Motor: **1.874 testes, 0 falhas**.
  Commit `ab19168`.
  - Data: 2026-07-20
- **I3** · **CI corrigido para raiz + Job de Cobertura** —
  workflow movido para `.github/workflows/` (GitHub só lê a raiz);
  paths antigos `08/09/10-` corrigidos para `Motor-Rust`/`Frontend-Dioxus`/`API-Axum`;
  adicionado job `coverage` (`cargo llvm-cov`, artefato lcov + summary).
  - Data: 2026-07-20
- **4 & 6** · **Dockerfiles + HTTPS/TLS** — Dockerfiles multi-stage unificados para API e Frontend.
  Caddyfile de proxy reverso e local HTTPS auto-assinado adicionado e testado.
  - Data: 2026-07-17
- **3.8** · **Componentes de Auth** — 3 componentes Dioxus em `Frontend-Dioxus/src/components/`:
  `login_form.rs` (formulário de login com username/senha, props title/submit_label/on_submit),
  `register_form.rs` (formulário de registro com username/email/senha/confirmar senha,
  props title/submit_label/on_submit),
  `mfa_input.rs` (input de 6 dígitos TOTP, props title/instruction/on_submit). 3 páginas:
  `pages/login.rs` (AuthFlow enum com Login/MfaRequired/Success/Error, validação client-side,
  navegação para lobby), `pages/register.rs` (validação de senha, confirmação, navegação para login),
  `pages/login.rs` com `mfa_required` state.
  CSS puro (~100 linhas) em `assets/index.html` com visual clássico de feltro. `cargo clippy -- -D warnings` ✅ (0 warnings), `cargo test` ✅ (61/61).
  - Data: 2026-07-12
- **3.7** · **Componentes de Lobby** — 5 componentes Dioxus em `Frontend-Dioxus/src/components/`:
  `table_card.rs` (card de mesa com GameType, blinds, ocupação, 7 testes),
  `lobby_filters.rs` (filtros por tipo de jogo + range de blinds, 9 testes),
  `join_button.rs` (botão Entrar/Cheia/Assistir, 5 testes),
  `player_count.rs` (contador visual X/Y com barra de progresso, 8 testes),
  `lobby_list.rs` (lista combinando TableCard + PlayerCount + JoinButton, 5 testes).
  CSS puro (~250 linhas) em `assets/index.html` com visual clássico de feltro (dark felt #1a3a1a, gold #8b6914).
  Tailwind CDN removido. `cargo check` ✅, `cargo clippy --all-targets -- -D warnings` ✅, `cargo test` ✅ (57/57).
  Doctest `utils.rs:34` corrigido (`&Vec<f64>` → `&[Pot]`).
  Motor: 484/484 testes ✅
  - Data: 2026-07-12
- **Componentes de Mesa (3.6)** — 7 componentes Dioxus em `Frontend-Dioxus/src/components/`:
  `card.rs` (Carta face/verso, Suit/Rank enums, 5 testes),
  `avatar.rs` (Avatar/Jogador, Position/PlayerStatus enums, 3 testes),
  `pot.rs` (Pote central, PotEntry struct, 3 testes),
  `community_cards.rs` (Cartas comunitárias, CommunityStage enum, 3 testes),
  `action_buttons.rs` (Fold/Check/Call/Raise/All-in, ActionKind enum, 3 testes),
  `seat.rs` (Assento com posição absoluta, SeatPosition struct, 2 testes),
  `table.rs` (Mesa oval completa integrando todos, PlayerData struct + mock helpers,
  3 testes). `pages/table.rs` refatorado para usar `TableView` com mock data. `cargo check` ✅,
  `cargo clippy --all-targets -- -D warnings` ✅, `cargo test` ✅ (24/24), `cargo build --release` ✅ (0 warnings)
  - Data: 2026-07-11
- **Roteamento Dioxus (3.5)** — `dioxus-router` 0.6 com 4 rotas (`/` Home, `/login` Login, `/lobby` Lobby,
  `/table/:id` Table). `router.rs` com enum `Route` (Routable derive),
  `Root()` com Navbar persistente + `Router::<Route>`. 4 módulos de página (`pages/home.rs`, `pages/login.rs`,
  `pages/lobby.rs`, `pages/table.rs`) com componentes `Home`, `Login`, `Lobby`,
  `Table` (PascalCase + `#[allow(non_snake_case)]` para compatibilidade com macro `Routable`). 2 testes (`test_route_variants`,
  `test_route_clone_eq`). `cargo check` ✅, `cargo clippy -- -D warnings` ✅, `cargo test` ✅ (2/2), `cargo build --release` ✅ (0 warnings)
  - Data: 2026-07-11
- **API Axum (2.14)** — Axum 0.7 com 8 endpoints REST públicos (auth/register, auth/login, auth/mfa/verify,
  auth/refresh, lobby/tables, lobby/tables/:id, tournament/:id,
  health) + 3 endpoints protegidos (lobby/join, tournament/register, hand-history/:hand_id) + WebSocket `/ws/game/:table_id`.
  JWT middleware via `RequireAuth` extractor.
  Persistência PostgreSQL via sqlx 0.8 + migration `001_initial_schema.sql` (6 tabelas). 17 testes de integração (12 ativos passando + 5 `#[ignore]` DB-dependent). `cargo clippy --all-targets -- -D warnings` ✅,
  `cargo build --release` ✅ (3m 51s, 0 warnings)
  - Data: 2026-07-10
- **Lobby + Matchmaking (2.12)** — `lobby.rs` (28 testes): `LobbyManager`, `GameType`, `TableVisibility`,
  `PlayerLobbyStatus`, `TableInfo`, `LobbyResult` — create/list/join/leave/find_or_suggest
  - Data: 2026-07-10
- **Antifraude (2.13)** — `antifraud/` com 4 submódulos: `bot_detection`, `chip_dumping`, `collusion`, `multi_account`
  - Data: 2026-07-10
- **Motor Rust 100% completo** — 10/10 módulos, 484/484 testes, 0 warnings
  - Data: 2026-07-10
- **Conversão monetária u64 → f64** —
  todos os campos monetários convertidos com truncamento a 2 casas decimais via `truncar_2_casas()`, **484/484 testes passando**
  - Data: 2026-07-07
- **Auth (JWT + MFA)** — autenticação completa (JWT manual, bcrypt, TOTP), 153 testes
  - Data: 2026-07-04
- **Tournament Engine** — módulo `tournament_engine.rs` (blinds, prizes, rebuy, addon, late registration, 19 testes)
  - Data: 2026-07-04
- **Hand History** — módulo `hand_history.rs` (JSON serializable, tracking total de jogadas/showdowns, 19 testes)
  - Data: 2026-07-04
- **RNG Criptográfico** — módulo `rng_crypto.rs` (CSPRNG via OsRng, 20 testes, integrado ao deck.rs)
  - Data: 2026-07-04
- **CRONOGRAMA.md criado** — cronograma completo com fases, prazos e % de conclusão
  - Data: 2026-07-04
- **Front-end Dioxus criado** — projeto compilando (Dioxus 0.6, WebAssembly)
  - Data: 2026-07-03
- **Pastas legadas excluídas** (01, 02, 03, 06) — sem duplicidade
  - Data: 2026-07-03
- **Stack corrigida:** Rust para TUDO (backend + IA + dados + antifraude + APIs + autenticação + lobby + motor + front-end Dioxus)
  - Data: 2026-07-03
- **evaluate_hand refatorado** — HighCard extraído para `get_high_card()`, padrão uniforme de 9 helpers, 18/18 testes
  - Data: 2026-07-03
- **8 warnings de dead code limpos** — `side_pots.rs` (1) + `loss_deflator.rs` (7)
  - Data: 2026-07-03
- **47/47 testes Rust passando, 0 warnings** no `cargo build`
  - Data: 2026-07-03
- **4** · **Rake da casa** — módulo `rake.rs` (2.5% default, cap R$6), 13 testes, integrado
  - Data: 2026-07-02
- **3** · **Loss Deflator Progressivo** — módulo `loss_deflator.rs` (7%/15%/25%/35% por equity), 9 testes
  - Data: 2026-07-02
- **2** · **Side Pots** — módulo `side_pots.rs` (all-in múltiplos jogadores), 7 testes
  - Data: 2026-07-02

---

## Mapa das Pastas — Estrutura de Módulos

| # | Pasta | O que contém | Status |
| --- | --- | --- | --- |
| — | `Infraestrutura-Docker` | Docker, Caddy HTTPS, deploy casa/VPS, CI/CD | ✅ Ativo |
| — | `Documentacao` | Regras, STATUS, dashboard, logs; `historico/` = snapshots | ✅ Ativo |
| — | `Arquitetura-Motor` | Arquitetura alvo (Rust puro) | ✅ Ativo |
| — | **`Motor-Rust`** | **Motor (deck, side_pots, loss_deflator, rake+B2B 15/85, rng, hand_history, tournament, auth, lobby, antifraude)** | **✅ Ativo — suíte histórica ~1.904 (`--lib`)** |
| — | **`Frontend-Web`** | **SPA React/Vite/Tailwind (canônico): home, lobby, mesa, admin lazy, Vitest + ESLint** | **✅ Ativo** |
| — | `Frontend-Dioxus` | WASM legado (rotas/mesa/lobby) — **removido do monorepo**; só histórico git | 📦 Histórico |
| — | **`API-Axum`** | **API HTTPS/WSS Axum; TableActor + TournamentActor; admin B2B; migrations publicadas: `migrations_latest` do STATUS** | **✅ Ativo** |

> Contagens de testes: valores **históricos reportados** em logs/CI; revalidar com `cargo test` no WSL Ubuntu, conforme `AGENTS.md`.

---

## Comandos

Ambiente (WSL, Node, clippy): [`../AGENTS.md`](../AGENTS.md).
Gates: [`QUALITY.md`](QUALITY.md).
Carga: [`FULL_VALIDATION.md`](FULL_VALIDATION.md).

---

> 💡 **Dica:** Ao voltar e dizer "vamos continuar", este painel será carregado automaticamente com o status mais recente.

<!-- DOCUMENTATION_SYNC:START -->
> **S28** (2026-11-23) — demo `zerotiltpoker.net` · sem certificação de produção · PIX automático ligado (DePix reconciliado).
> Fatos (catálogo, carteiras, limites): [`STATUS_OPERACIONAL.md`](STATUS_OPERACIONAL.md).
<!-- DOCUMENTATION_SYNC:END -->
