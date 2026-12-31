# Frontend-Web — Zero Tilt Poker

Interface do jogador e painel B2B em **TypeScript + React + Vite + Tailwind CSS**.

## Direção visual

- Visual clássico de mesa: feltro verde, rail dourado, lobby tabular denso
- Mesa (decisão do proprietário em 20/11/2026, inspirada nas mesas de app atuais, sem copiar marca): placa do jogador com avatar, nome e fichas; cartas dos adversários pequenas e sobrepostas saindo de trás da placa; cartas do herói em leque, maiores, mostrando o canto; comunitárias em destaque; barra de tempo sob a placa de quem está na vez (verde no tempo normal, dourada na reserva, vermelha nos últimos 10 s; decisão de 21/11/2026) com o "Pote total" (pote + apostas da rodada) acima; selo de troca ("Trocou 1", "Manteve", "Descartou") abaixo da placa. Os vídeos da Academy (`ZeroTiltCurso/editorial/motion/src/videos/HandTable.tsx`) seguem o mesmo desenho.
- Acabamento **moderno** (espaçamento, tipografia Segoe/Tahoma, botões sólidos)
- Evitar estética “IA genérica” (glassmorphism excessivo, gradientes neon, emojis de marketing)

## Stack

| Peça | Tecnologia |
|------|------------|
| UI | React 19 |
| Linguagem | TypeScript |
| Build | Vite 8 |
| Estilo | Tailwind 4.3 + PostCSS e CSS de componentes `.zt-*` |
| Rotas | React Router 8 (`react-router`) |
| Presença | `components/OnlinePresence.tsx` → `/api/presence/*` |

## Presença online

- **Header:** badge `N online` (visitante via GET público; logado via heartbeat)
- **Home:** apresentação editorial, desafio de pot odds e acesso às demonstrações sob demanda
- Logado: `POST /api/presence/heartbeat` periódico
- Visitante: `GET /api/presence/online`

## Marca

- Apelido **ZT Poker**. Header: escudo + **Zero Tilt**. Slogan: **Estude. Jogue. Sem tilt.**
- Símbolo desde 11/12/2026: Escudo do nível, em `public/brand/escudo.svg` (topo, login, cadastro, curso e certificado).
  - Versão com a fita «ZERO TILT ACADEMY»: `public/brand/escudo-fita.svg`.
  - Favicon: `escudo.svg` e, de reserva, `escudo-32.png`; ícone do celular: `escudo-180.png`.
  - Open Graph: `og-zt-poker.png` (1200×630).
  - Os arquivos saem de `brand-candidates/svg/gerar-logos.mjs`, que fica fora do git.
- O `mark.jpg` (Ás antigo) foi apagado em 13/12/2026.

### Padrão visual (pedido do dono em 15/12/2026)

- **Logomarca:** escudo + «Zero Tilt» em Manrope 700, com o texto em curvas.
  Arquivo único: `public/brand/logomarca.svg` (deitada) e `public/brand/logomarca-empilhada.svg` (em pé).
  - O texto dourado (`#d4a843`) é para fundo escuro e para o feltro.
  - Em lugar pequeno (ícone da aba, mesinha do lobby), só o escudo.
  - Os dois arquivos saem de `brand-candidates/svg/gerar-logomarca.py` (fontTools sobre `public/fonts/manrope-latin.woff2`), fora do git como os outros geradores.
- **Onde a logomarca entra:** em todo lugar onde a marca aparece.
  - Topo do site, login, cadastro, curso e certificado.
  - Feltro de toda mesa, estampada e apagada.
  - Todo vídeo: abertura, fechamento e selo no canto de todos os quadros.
- **Mesa:** uma só para tudo, em `src/components/table3d/kit.ts`.
  - A mão 3D da home (`home/pineappleHand3dScene.ts`) e a mesa dos vídeos (`table3d/stage.ts`) usam as mesmas peças: feltro, borda, luz, cartas e fichas.
  - Nos vídeos, a cena continua a mesma e só as cartas, as fichas e a mesa viram 3D (`ZeroTiltCurso/editorial/motion/src/components/Stage3D.tsx`).
  - Ajuste de mesa se faz no kit e vale para a home e para os vídeos.
- **Toda troca de marca começa pelo levantamento de onde a marca aparece:** site, mesas, vídeos, imagens de compartilhamento e e-mails.
  Não basta trocar onde já havia logo.

## Home

- Visitante: o Brazilian Pineapple é o destaque (“Aprenda as regras” leva a `/curso#trilha-pineapple`).
  - Desde 13/12/2026, a mesa ao lado é `PineappleHand3D.tsx`: a mão do teaser em three.js, conferida no motor (roteiro em `pineappleHand3dScript.ts`).
  - Desde 14/12/2026, as placas são as da mesa real (`.zt-seat-plate`, em HTML sobre a cena), com avatar, nome e fichas.
  - Também desde 14/12/2026: fichas de torneio com o valor na face, apostas que andam até o pote e a barra da vez com o botão escolhido aceso.
  - O three.js fica num pacote à parte (`pineappleHand3dScene.ts`, ~137 KB gzip) e só carrega quando a mesa chega perto da tela.
  - Sem WebGL, a home mostra a mesa em 2D (`LiveHandShowcase`); com «menos movimento», a mão não avança sozinha.
- `PineappleDrawFilm.tsx` é só da Academy: primeiro cartão da trilha do Brazilian Pineapple, com “Regras na prática” e, na segunda aba, o teaser.
  Sem conta, o cartão leva ao cadastro.
  O id técnico `pineapple-draw-trailer` (arquivo `zt-pineapple-draw-trailer-v1`) guarda o teaser desde 21/11/2026.
  Dados em `src/data/pineappleDrawFilms.json`, gerado por `ZeroTiltCurso/editorial/motion/produce.py --publish` (não editar à mão).
- Logado em `/` redireciona para `/curso`
- Notícias e Dica do Pró **não** ficam na home: `/noticias`, `/dicas`, rodapé e atalhos no Curso
- Header logado: Curso · Lobby · Carteira (+ Mais). Visitante: Academy · Entrar · Criar conta

## Academy e mídia

- Grade: 28 aulas e 68 questões em `src/data/courseContent.json`; pré-requisitos explícitos, modalidades após fundamentos, história opcional com a difusão do Omaha. IDs/progresso anteriores preservados.
- Player: MP4, poster, VTT em português (desligado por padrão; o aluno liga no botão de legendas do player), capítulos com indicação do atual e transcrição real. Carrega sob demanda, sem autoplay; saltos funcionam antes de carregar os metadados. O modal fecha por botão/Escape, desmonta o vídeo e devolve o foco. Estado do player e quiz reinicia ao mudar de aula.
- Pronúncia: perfil `pt-BR-poker-v1` no renderizador editorial (`render.py`), com grafias aproximadas dos termos ingleses; nos vídeos em Remotion, perfil `pt-BR-poker-v2-lang-en`, em que a voz lê os termos em inglês (escolha do proprietário em 11/11/2026). `narrationHash` versiona as URLs de mídia; texto, legenda e transcrição conservam a grafia original. O hash do conteúdo da aula continua separado da identidade da voz.
- Vinte e oito aulas têm vídeo publicado, todas no renderizador em Remotion (`renderer: "remotion"`); a apresentação m0l1–m0l3 usa arquivos `zt-intro-*`. Desde 13/12/2026 todo vídeo da Academy pede login (`zt-academy-*`, `zt-intro-*` e `zt-pineapple-*`, regra `MEMBERS_ONLY_VIDEO` e `@course_media` no Caddy); o texto dos episódios m0l1–m0l3 segue aberto (`MEMBERS_ONLY_LESSON`), e o teaser do Loss Deflator da home segue aberto. A pasta pública contém 90 arquivos (MP4/VTT/WebP das 28 aulas, do teaser e de "Regras na prática"), e a auditoria rejeita mídia sem referência.
- O quiz de aula é corrigido pela API (`courseContent.json` chega ao site sem gabarito); abre com 90% do vídeo contado pelo servidor e as perguntas surpresa acertadas, e a nova tentativa espera 15 min (`useLessonWatch`, `CourseQuiz`, `CourseSurpriseCheck`). Visitante assiste só aos vídeos de apresentação; nas aulas de aluno (`MEMBERS_ONLY_VIDEO`) vê só título e convite para entrar. O Caddy só entrega vídeo e legenda com sessão, e o texto vem de `/api/course/material` (`publicCourseContent` tira do pacote). A mesa de estudo avalia regras e contas no servidor, sem certificar estratégia ótima.
- Caderno da aula (`LessonNotebook`, desde 01/12/2026): fica abaixo do material, porque os vídeos terminam com «registre sua justificativa no caderno».
  Com conta, salva sozinho neste navegador, por conta e por aula; sem conta, só exporta em `.txt`.
- `/curso/certificado` (login): aulas que faltam, prova final (tempo do servidor, respostas guardadas na aba em `sessionStorage`, entrega automática no fim do tempo) e certificado emitido. `/certificado/:código` (público): verificação e versão para imprimir ou salvar em PDF (`.zt-certificate` no `@media print` de `index.css`).
- `/curso/mesa/:moduleId`: dez mesas de módulo, 35 cenários nas quatro modalidades, bots com informação limitada, treino guiado/desafio/prática variada, replay, retorno de uma decisão e comparação. Caderno e até 50 sessões persistem apenas neste navegador; permitem reabrir e exportar JSON. Não há depósito nem vínculo com saldo.
- Cliente em `src/lib/academy.ts`; catálogo único em `src/data/courseTraining.json`, também compilado na API. Alterar regras/cenários exige revisar versão, testes e vídeos afetados. Testes de persistência/contrato em `academy.test.ts`.
- Testes de integridade em `src/lib/courseAudit.test.ts`. Conteúdo pedagógico e fontes: [documento do curso](../Documentacao/CURSO_ESTRATEGIA_POKER.md).

## Notícias e dicas

- Componente `NewsTips` com props `tab` (trava aba), `compact` (prévia local sem rede) e `previewLimit`
- Páginas dedicadas `/noticias` e `/dicas` (lazy no `App.tsx`, links no nav)
- Aba **Notícias**: RSS multi-fonte; capa = thumbnail/og oficial **ou** fallback temático (sem rostos repetidos/errados)
- Aba **Dica do Pró**: teoria por street derivada das aulas revisadas em `src/data/courseContent.json`, sem cópia editorial separada; conteúdo local visível enquanto os feeds externos carregam

## Lobby e carteira

- Caminho do jogador novo (31/12/2026): o cadastro e o código de e-mail levam a `/comecar`, com três escolhas.
  São Treino grátis, Jogo Real (verificação) e Academy; a conta continua nascendo no Jogo Real.
  - «Jogar no Treino grátis» (`TrainingButton`, `src/lib/newPlayer.ts`) liga o treino e senta numa mesa com gente e vaga.
    Sem mesa assim, abre o lobby do treino e diz o motivo.
  - Recusa no Jogo Real por verificação ou saldo abre o `RealPlayDialog`, com o passo que falta e a saída para o treino.
    Quem decide continua sendo o servidor; as outras recusas aparecem como vieram.
  - Quem senta com a mão em andamento lê «Você já tem lugar e entra na próxima mão.»
- Nomes únicos nas telas (31/12/2026): **Treino grátis**, **Jogo Real**, **Academy** e **verificação de identidade**.
  - «Play Money» só aparece nos Termos, nas aulas (acompanha a narração) e na Carteira, que explica a equivalência.
  - `tableNameLabel` troca a sigla do cadastro da mesa («PM ·», «Real ·») pelo nome do modo.
  - Mensagem em inglês do servidor vira texto do jogador em `src/api/errors.ts`.
- Peças únicas: `Notice` (aviso), `Loading` (espera), `zt-page-title` (título) e `askConfirm` (`src/lib/confirm.ts`).
  - Não use `window.confirm` nem `window.prompt`: eles congelam a página enquanto esperam a resposta.
    Pergunta com campo de texto usa `askNote`, do mesmo arquivo.
- Lobby (31/12/2026): no celular, a primeira mesa aparece sem rolar.
  O jogo vira um seletor, «Com vaga» e «Sem bot» são botões, e a mesa em miniatura fica ao lado dos dados.
- Topo: botões **Jogo Real** e **Treino grátis** (`walletMode`); no treino, mostra os saldos de Mesas e Torneios
- Cash: filtros alinhados ao catálogo em [`../Documentacao/STATUS_OPERACIONAL.md`](../Documentacao/STATUS_OPERACIONAL.md)
- Badges: Tradicional / Short Deck + X-max
- Torneios: lista por modo; buy-in + taxa 15%; cancelar inscrição
- Home no celular (31/12/2026): a mesma ordem e o mesmo conteúdo, com menos vão entre as seções (`home-premium.css`, até 560 px).
- Academy (31/12/2026): o topo mostra «Começar» ou «Continuar» com a próxima aula (`nextLesson`, `src/lib/course.ts`).
  - Aula bloqueada diz na própria linha qual aula a libera; no celular, cada aula é uma linha.
- Páginas de texto usam `zt-reading`: 16 px no texto, 14 px no apoio; «voltar» é `zt-back`, com 44 px de toque.
  - Nos Termos, o índice do topo leva a cada item e não altera o texto legal.
- Carteira (`/wallet`, 31/12/2026): mostra primeiro o saldo do modo em uso; «Depositar» e «Sacar» abrem um formulário por vez.
  - O valor começa vazio, e o botão repete quanto vai ser pago ou sacado; «1.000» digitado vale mil (`parseBrlToCents`).
  - Sem verificação aprovada, o passo da verificação aparece no lugar do formulário.
- Admin (31/12/2026): estados em português em `src/lib/adminLabels.ts`; em «Contas», só a conta aberta mostra ações.
  Bots da casa ficam escondidos da lista até marcar «Mostrar bots da casa».
- Saque na Carteira: saque Real só com verificação aprovada e para chave PIX do mesmo CPF do KYC; o formulário mostra o final do CPF verificado, valida o CPF antes do envio, envia `tax_number` quando a chave não é CPF e traduz os erros da API (`src/lib/pixWithdraw.ts`)
- Admin, visão geral: passivo com jogadores no Jogo Real (carteiras, fichas em cash, prêmios de MTT abertos, saques pendentes, total devido e crédito provisório à parte), comparado só na tela com o saldo informado da conta recebedora (`src/lib/liabilities.ts`, `GET /api/admin/liabilities`)
- Home pública: hero editorial e presença no header (GET público)
- Embaralhamento verificável (31/12/2026): a semente do navegador fica guardada por lacre (`fairDeck.ts`), porque o servidor só aceita a primeira.
  - Quem ficou fora da mão ou abriu a mesa com ela encerrada lê «conferido em parte», e não «não confere».
- Mesa de jogo (`.zt-felt-table`, desde 02/12/2026): borda de couro dourado com capitonê e pesponto (`TableRail`, geometria em `src/lib/tableRail.ts`) e feltro aveludado.
  - Feltro (03/12/2026): verde esmeralda, brilho suave no centro, sombra funda junto à borda e grão fino de veludo.
    Saiu a trama de linhas cruzadas; os vídeos da Academy ainda mostram o feltro antigo.
  - Cartas (03/12/2026): naipes desenhados (`SuitIcon` em `PlayingCard.tsx`), finos e iguais em todo aparelho.
    Vermelho `#c62828` e grafite `#1f2328` fixos, porque a face da carta é clara em qualquer tema.
- Mesa de clube (desde 02/12/2026): o lugar do jogador é um avatar redondo apoiado na borda.
  Embaixo dele fica uma placa compacta com nome e fichas, e o feltro fica só para apostas, cartas comunitárias e potes.
  - Modelo: as mesas finais dos torneios online, com o desenho da casa, sem coroa, bandeira nem nível.
  - O ponto do lugar é o centro do avatar (`seatAt` em `PokerTable.tsx`), e a placa pende para baixo.
  - A cor do avatar vem do nome (`avatarColor`), e o herói tem o avatar dourado.
  - Lugares: `seatRing` em `src/lib/tableRail.ts` deixa a mesma distância em linha reta entre vizinhos, com o herói embaixo e o lado direito espelhando o esquerdo.
  - Apostas: `placeOnRay` em `src/lib/betPlacement.ts` põe a ficha logo depois da linha dourada, na frente do dono; se ali houver algo, ela desliza para o lado ou entra um pouco no feltro.
  - Pote (03/12/2026): três pilhas de fichas (vermelha, azul e preta) com o valor logo acima, sem a palavra «Pote».
    Com side pot, cada pote vira um monte igual, lado a lado, o principal primeiro (`.zt-pots`).
    A altura das pilhas cresce com o pote em relação às fichas de cada jogador na mão.
  - As cartas saem de trás do avatar, em cima dele.
    Tempo extra e status ficam embaixo da placa, fora do fluxo, para o lugar não se mexer.
  - Vez do jogador: o anel do avatar vira o relógio (verde, âmbar nos últimos 5 s e vermelho no tempo extra).
  - Regra do «R$» (`formatAmountForMode` em `src/lib/money.ts`): ele só aparece no dinheiro de verdade fora da mesa.
    No Jogo Real: saldo, extratos, entrada das mesas, buy-in e garantido dos torneios, e o PIX.
    Na mesa (blinds, potes, stacks e o painel «Mãos», inclusive o TXT) e em todo o Play Money fica só o número.
    O Play Money fala em fichas, como «150 fichas».
    As listas de mesas e torneios do admin ficam sem «R$», porque a API não manda o modo delas.
  - Letra mínima: no celular, 13 px para nome, stack e aposta, 16 px para cada pote; no PC, 14, 15, 14 e 18 px.
  - Avatar de 56 px no PC e 38 px no celular.
    No celular a placa tem até 80 px, e a do herói até 124 px, sem o «· você».
  - Lugar vazio aparece como um círculo claro do tamanho do avatar («Vazio»), sem fundo escuro sobre a borda.
    Desde 03/12/2026 a borda tracejada e o texto são mais fortes, para o lugar aparecer sobre o couro.
  - Vitrines (página inicial e curso): a moldura (`ShowcaseFrame`) acompanha a altura real da mesa.
    As fichas são medidas descontando a escala da vitrine.
  - Barra de ações no celular em 2 linhas: valor e atalhos em cima, botões embaixo dividindo a largura (cerca de 100 px de altura, antes 230 px).
    O título «Total na rodada» fica só para leitor de tela, e a letra do atalho de teclado some.
  - A street não aparece na tela da mesa, nem em cima nem no feltro: o jogador vê pelas cartas comunitárias.
    Ela fica escrita só para leitor de tela.
  - O topo não repete o que o jogador já sabe: sem «Mesa ao vivo», sem a linha da modalidade e sem «Sem board» no feltro.
  - A conexão só aparece quando cai, numa etiqueta amarela («reconectando») ou vermelha («desconectada», «com problema»).
  - Blinds sem «R$», etiquetas do topo com 13 px e «Sua vez» com 16 px.
  - Mesa no celular (`/table/:id`, abaixo de 640 px, desde 31/12/2026): a tela tem altura fixa e não rola.
    A mesa ocupa o que sobra entre o topo de uma linha e a barra de ações (`.zt-play` e `.zt-live` em `index.css`).
    - O topo e o rodapé do site saem (`zt-shell--play` no `Layout`); ficam o escudo, o nome da mesa, «Mais» e «Sair».
    - «Mais» guarda Replay, Mãos, Sit-out, lacre, Denunciar e a regra do Brazilian Pineapple.
    - Vencedor, distribuição, rodada de troca e ante dividem uma linha de altura fixa em cima da mesa.
    - Conexão caída, baralho que não confere e «Voltar» do Sit-out continuam à vista.
    - Abaixo de 520 px de altura, a mesa para de encolher e a página volta a rolar.

## Desenvolvimento local

Tema claro das páginas de conteúdo em `src/theme-light.css` (desde 28/11/2026): o `Layout` liga `zt-shell--light` em todas as rotas menos as telas de jogo, listadas em `src/lib/theme.ts` (`isDarkRoute`: lobby, mesa, torneio e treino `/curso/mesa`; o admin é claro desde 29/11/2026), e mesas ou demonstrações dentro de página clara usam `zt-dark-island`. Desde 01/12/2026 o fundo é verde-sálvia (`#eaf1ec`) e a moldura do player de aula segue o tema claro; só o palco do vídeo (`zt-video-stage`) fica escuro. No tema claro, as cores do Tailwind feitas para o escuro (`cream`, `felt-*`, `gold-*` e alguns tons de `emerald`/`amber`/`red`) são redefinidas em `.zt-shell--light` e voltam ao original dentro de `zt-dark-island`; por isso as páginas da Academy não precisaram trocar classes. `public/theme-boot.js` marca o `<html>` nas rotas claras antes do React, para o fundo não piscar escuro (arquivo à parte porque a CSP do Caddy bloqueia script inline); ele repete a expressão de `theme.ts`, e `theme.test.ts` confere que os dois concordam. Tema escuro em `src/index.css` (`@theme`); desde 29/11/2026 as telas de jogo usam o "escuro suave" do bloco final do arquivo (variáveis `--dk-*`, verde como cor de ação, `cream`/`felt-*`/`gold-*` redefinidas em `.zt-shell:not(.zt-shell--light)`), com cores, alturas de linha e camada de componentes preservadas na migração para Tailwind 4. O suporte de CSS segue [os requisitos do Tailwind 4](https://tailwindcss.com/docs/upgrade-guide#browser-requirements): Safari 16.4+, Chrome 111+ e Firefox 128+. `npm run audit:security` executa a auditoria npm integral, sem exceções. `braces` e sua cadeia antiga de build foram removidos.

```bash
cd Frontend-Web
npm ci
npm run dev
npm test
npm run lint
```

Admin, Academy, mesa, torneio e `NewsTips` entram via `React.lazy`; replays e deflator da home carregam sob demanda. Links de notícia/história só `http(s)`.

Proxy Vite encaminha `/api` e `/ws` para `http://127.0.0.1:3000` (API Axum). Para a prévia isolada de estudo, `POKER_DEV_API_URL=http://127.0.0.1:3188` troca somente o destino de `/api`; `academy_preview` e comandos estão em `scripts/README.md`. Essa prévia não fornece login, carteira, lobby ou presença.

## Produção (Docker)

O serviço `poker_frontend` no compose usa este Dockerfile: build Node → Caddy com o mesmo `Caddyfile` (HTTPS + reverse_proxy).

## Legado

O antigo `Frontend-Dioxus/` (WASM) foi **removido** do monorepo. O deploy canônico é **Frontend-Web**.

A mesa e a Academy exibem ante nominal, valor pago e pagador. Todos os seletores seguem os limites enviados pelo motor. URLs dos players usam `mediaRevision` (MP4 + VTT + capa); reprodução continua sob demanda, sem autoplay, com transcrição, legendas e capítulos. O catálogo de treino é v3.
