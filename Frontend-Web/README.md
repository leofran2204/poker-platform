# Frontend-Web — Zero Tilt Poker

Interface do jogador e painel B2B em **TypeScript + React + Vite + Tailwind CSS**.

## Direção visual

- Inspiração **Full Tilt** clássico: feltro verde, rail dourado, lobby tabular denso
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

- Apelido **ZT Poker**. Header: ás + **Zero Tilt**. Slogan: **Estude. Jogue. Sem tilt.**
- Símbolo: `public/brand/mark.jpg` (ás com ZeroTilt / Poker). Favicon e Open Graph usam o mesmo arquivo.

## Home

- Visitante: o Brazilian Pineapple é o destaque (cartas desenhadas em código, “Aprenda as regras” leva a `/curso#trilha-pineapple` e o botão “Assistir ao teaser”). `PineappleDrawFilm.tsx` abre o teaser e, na segunda aba, “Regras na prática”, com legendas e capítulos; na Academy o mesmo componente é o primeiro cartão da trilha do Brazilian Pineapple (Regras na prática → aulas 1, 2 e 3) e abre só esse vídeo. O id técnico `pineapple-draw-trailer` (arquivo `zt-pineapple-draw-trailer-v1`) guarda o teaser desde 21/11/2026; o trailer antigo foi retirado. Dados em `src/data/pineappleDrawFilms.json`, gerado por `ZeroTiltCurso/editorial/motion/produce.py --publish` (não editar à mão). O filme do Brazilian Pineapple e o institucional anterior foram retirados em 09/11/2026.
- Logado em `/` redireciona para `/curso`
- Notícias e Dica do Pró **não** ficam na home: `/noticias`, `/dicas`, rodapé e atalhos no Curso
- Header logado: Curso · Lobby · Carteira (+ Mais). Visitante: Academy · Entrar · Criar conta

## Academy e mídia

- Grade: 28 aulas e 68 questões em `src/data/courseContent.json`; pré-requisitos explícitos, modalidades após fundamentos, história opcional com a difusão do Omaha. IDs/progresso anteriores preservados.
- Player: MP4, poster, VTT em português (desligado por padrão; o aluno liga no botão de legendas do player), capítulos com indicação do atual e transcrição real. Carrega sob demanda, sem autoplay; saltos funcionam antes de carregar os metadados. O modal fecha por botão/Escape, desmonta o vídeo e devolve o foco. Estado do player e quiz reinicia ao mudar de aula.
- Pronúncia: perfil `pt-BR-poker-v1` no renderizador editorial (`render.py`), com grafias aproximadas dos termos ingleses; nos vídeos em Remotion, perfil `pt-BR-poker-v2-lang-en`, em que a voz lê os termos em inglês (escolha do proprietário em 11/11/2026). `narrationHash` versiona as URLs de mídia; texto, legenda e transcrição conservam a grafia original. O hash do conteúdo da aula continua separado da identidade da voz.
- Vinte e oito aulas têm vídeo publicado, todas no renderizador em Remotion (`renderer: "remotion"`); a apresentação m0l1–m0l3 usa arquivos `zt-intro-*`, abertos ao visitante (os `zt-academy-*` pedem login). A pasta pública contém 90 arquivos (MP4/VTT/WebP das 28 aulas, do teaser e de "Regras na prática"), e a auditoria rejeita mídia sem referência.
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

- Header: toggle **Play Money** / **Jogo Real** (`walletMode`); no PM mostra cash e MTT
- Cash: filtros alinhados ao catálogo em [`../Documentacao/STATUS_OPERACIONAL.md`](../Documentacao/STATUS_OPERACIONAL.md)
- Badges: Tradicional / Short Deck + X-max
- Torneios: lista por modo; buy-in + taxa 15%; cancelar inscrição
- Carteira (`/wallet`): saque Real só com verificação aprovada e para chave PIX do mesmo CPF do KYC; o formulário mostra o final do CPF verificado, valida o CPF antes do envio, envia `tax_number` quando a chave não é CPF e traduz os erros da API (`src/lib/pixWithdraw.ts`)
- Admin, visão geral: passivo com jogadores no Jogo Real (carteiras, fichas em cash, prêmios de MTT abertos, saques pendentes, total devido e crédito provisório à parte), comparado só na tela com o saldo informado da conta recebedora (`src/lib/liabilities.ts`, `GET /api/admin/liabilities`)
- Home pública: hero editorial e presença no header (GET público)
- Mesa de jogo (`.zt-felt-table`, desde 02/12/2026): borda de couro dourado com capitonê e pesponto (`TableRail`, geometria em `src/lib/tableRail.ts`) e feltro com trama, igual aos vídeos da Academy.
- Mesa de clube (desde 02/12/2026): o quadro do jogador (avatar, nome, stack e cartas) fica apoiado na borda, e o feltro fica só para apostas, cartas comunitárias e potes.
  - Lugares: `seatRing` em `src/lib/tableRail.ts` deixa a mesma distância em linha reta entre vizinhos, com o herói embaixo e o lado direito espelhando o esquerdo.
  - Apostas: `placeOnRay` em `src/lib/betPlacement.ts` põe a ficha logo depois da linha dourada, na frente do dono; se ali houver algo, ela desliza para o lado ou entra um pouco no feltro.
  - Potes: pote total no centro e, com side pot, uma pilha por pote (`.zt-pots`).
  - Cartas ficam por cima do quadro, e status e barra do tempo embaixo, fora do fluxo, para o quadro não se mexer.
  - Valores sem «R$» na tela da mesa (`formatTableAmount` em `src/lib/money.ts`); carteira, caixa e lobby continuam com «R$».
  - Letra mínima: no celular, 13 px para nome, stack e aposta, 16 px para o pote e 14 px para o side pot; no PC, 15, 15, 14, 18 e 16 px.
  - Celular: o quadro mostra só nome e stack, sem o avatar, para os lugares das laterais caberem na tela.
  - Lugar vazio aparece como um quadro apagado («Vazio»), para a roda da mesa não ter buraco.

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
