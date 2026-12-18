# Mapa de skills do Zero Tilt

Qual skill atua em cada área, para nenhuma disputar a vez com outra.
Criado em 10/12/2026: nenhum dono do «Mapa de verdades» do `AGENTS.md` cobria as skills.

## Como ler

- Cada área tem uma titular. Outra skill só entra se a titular não cobrir o pedido.
- **Auto:** o Claude escolhe pela descrição.
- **Comando:** só roda quando o dono digita `/nome`.
- Regra do dono e do `AGENTS.md` vence regra de skill (marca, fontes, cores, termos, nada de dinheiro nos vídeos).
- As skills desta pasta carregam quando a sessão abre em `Poker_Project`.

---

## Site (`Frontend-Web`)

| Área | Titular | Modo | Não usar para |
|---|---|---|---|
| Revisão da mudança antes do PR | `interface-review` | Comando | Vídeo; código sem tela |
| Revisão da tela inteira | `better-interface` | Auto | Diff de PR |
| Acessibilidade | `better-accessibility` | Auto | — |
| Layout e responsivo | `better-layout` | Auto | — |
| Animação de tela | `better-motion` | Auto | Vídeo do Remotion |
| Tipografia | `better-typography` | Auto | Trocar Fraunces e Manrope |
| Cores | `better-colors` | Auto | Trocar a paleta verde |
| Raio, sombra e ícone | `better-ui` | Auto | — |
| Textos da interface | `better-writing` | Auto | Termos e textos jurídicos |
| Tela a partir de Figma ou imagem | `build-design` | Auto | — |
| Larguras de 320 a 1920 px | `viewport-audit` | Comando | — |
| Estados de um componente | `state-machine` | Comando | — |
| Teste de estresse de componente | `break` | Comando | — |
| Variações de um componente | `variant` | Comando | — |
| Explicar efeito de outro site | `explain-interface` | Comando | — |

---

## Vídeo (`ZeroTiltCurso/editorial/motion`)

| Área | Titular | Modo | Não usar para |
|---|---|---|---|
| Aulas, teasers e Shorts | `remotion-best-practices` | Auto | Animação do site |

As curvas de animação do vídeo ficam em `ZeroTiltCurso/editorial/motion/src/lib/anim.ts` (`CURVES`).

---

## Código (nativas do Claude Code)

| Área | Titular | Modo | Não usar para |
|---|---|---|---|
| Bugs no diff | `/code-review` | Comando | Problemas de tela |
| Segurança do diff | `/security-review` | Comando | — |
| Auditoria de segurança do código inteiro | `security-audit` (Cloudflare) | Comando | Diff de um PR · sistema no ar |
| Limpeza de código | `/simplify` | Comando | Caçar bug |
| Rodar o app e ver funcionando | `run` | Auto | — |
| Gráficos | `dataviz` | Auto | — |
| Documentação atual de biblioteca (Context7) | `find-docs` (projeto) | Auto | Remotion · o que o código instalado já responde |

---

## Setup (globais, do kit `Projetos/Agentes`)

| Área | Titular | Modo | Não usar para |
|---|---|---|---|
| Avaliar skill antes de instalar | `avaliar-skill` | Auto | — |
| Auditoria do setup | `detox-setup` | Auto | — |
| Criar ou medir skill própria | `skill-creator` (app) | Auto | Avaliar skill de terceiro |

---

## MCP

Servidor MCP não é skill: roda um programa e entrega ferramentas ao Claude.
Os nomes das ferramentas ficam adiados até o uso, então o custo fixo de contexto é baixo.
As instruções do servidor, quando existem, entram em toda sessão.
Todos passaram pela `avaliar-skill` em 10/12/2026.

| Área | Servidor | Escopo | Ferramentas que escrevem |
|---|---|---|---|
| Navegador: desempenho, console, rede, capturas | `chrome-devtools` 1.16.0 | Local, só neste projeto | Na página: `click`, `fill`, `type_text`, `evaluate_script`, `upload_file` |
| Página, painel ou app para ver | `claude-artifacts` | App do Claude | Publicar, apagar, gravar dados, comentar |
| Imagem e clipe por IA no Google Flow | `flow` | Global | Gerar (gasta créditos), lixeira, arquivos locais |
| E-mail | Gmail | Conta claude.ai | Nenhuma: não autorizado |
| Agenda | Google Agenda | Conta claude.ai | Nenhuma: não autorizado |
| Arquivos | Google Drive | Conta claude.ai | Nenhuma: não autorizado |
| Hostinger: domínio, DNS, VPS, hospedagem | `hostinger` (plugin 1.2.0) | Global | Deploy, DNS, firewall, snapshot; compras |

### `chrome-devtools`

- **Origem:** `ChromeDevTools/chrome-devtools-mcp`, Apache-2.0, aprovado pelo dono em 10/12/2026.
- **Opções:** `--isolated --headless --no-usage-statistics --no-performance-crux`.
  Perfil temporário, sem janela, sem telemetria e sem URL enviada ao CrUX do Google.
- **Não usar para:** conta logada com saldo real nem site em produção com carteira.
- **Substitui:** o script caseiro de capturas pelo protocolo do Chrome.
- **Remover:** `claude mcp remove chrome-devtools -s local`.

### `claude-artifacts`

- **Origem:** embutido no app do Claude e operado pela Anthropic; não aparece no `claude mcp list`.
- **Texto de terceiros:** lê artifacts e comentários de outras pessoas da organização.
- **Custo:** cerca de 3 mil caracteres de instruções em toda sessão.
- **Não usar para:** documento do projeto, que vira `.md` no `Poker_Project` (lei do repositório único do `AGENTS.md`).

### `flow`

- **Origem:** `GTAI-1/flow-mcp`, 1.208 estrelas, conta pessoal.
  Sem arquivo de licença no GitHub; o `package.json` diz ISC.
- **Cópia local:** `C:\Users\leofr\flow-mcp`, versão `770e001` (21/11/2026); o GitHub tem mudanças até 09/12.
- **Acessos:** entra na conta Google do dono num perfil próprio do Chrome e clica nos botões do Flow.
  A rede vai só ao Flow, ao Hugging Face (modelos de voz e legenda) e à API Gemini (voz, com chave opcional).
- **Atenção:** com o Chrome dele aberto, a porta local `9333` controla esse perfil logado, e qualquer programa da máquina pode usá-la.
- **Telemetria:** nenhuma encontrada no código.
- **Não usar para:** narração e legenda das aulas, que seguem a voz Macerio do curso; nem cédulas ou dinheiro na imagem.

### Gmail, Google Agenda e Google Drive

- **Origem:** conectores da conta claude.ai, servidores da Google (`googleapis.com`).
- **Estado:** ligados e não autorizados; hoje só oferecem `authenticate`.
  Mantidos assim por decisão do dono em 01/12/2026.
- **Custo:** 2 nomes de ferramenta cada, sem instruções.
- **Se um dia autorizar:** passar de novo pela `avaliar-skill`, porque e-mail traz texto de qualquer pessoa.

### `hostinger`

- **Origem:** plugin `hostinger@claude-plugins-official`, repositório `hostinger/claude-plugin`, commit `569880c` (20/08/2026).
  Sem arquivo de licença no GitHub; o `plugin.json` diz MIT.
- **Aprovado:** pelo dono em 17/12/2026, opção «instalar tudo».
- **Servidor:** remoto, `https://mcp.hostinger.com`, operado pela Hostinger; login OAuth no navegador, sem token em arquivo.
- **Skills que vêm junto:** 7 automáticas de deploy (hospedagem compartilhada, WordPress, plano Agency).
  Custo: cerca de 470 tokens por sessão; as instruções do servidor ainda não foram medidas.
- **Gasta dinheiro:** registro de domínio, pedidos e assinaturas, só com o sim do dono, com item e valor.
- **Texto de terceiros:** lê e-mails das caixas da Hostinger e logs, e também escreve.
- **Não usar para:** publicar o Zero Tilt, que segue o `vps-release-attested.sh`.
  Nem mexer em DNS, firewall ou snapshot da VPS sem ordem do dono.
- **Remover:** `claude plugin uninstall hostinger@claude-plugins-official`.

---

## Paradas de propósito

- `afk`: trabalha sozinha num ramo local enquanto o dono está fora.
  Só com pedido explícito.
- `upskill`: lê as sessões antigas para propor automações e gasta muitos tokens.
  Só com pedido explícito.

---

## Choques conhecidos

- **`better-motion` × `remotion-best-practices`:** a descrição da `better-motion` foi limitada ao site e a da Remotion passou a citar os vídeos (10/12/2026).
- **`better-interface` × `interface-review`:** a primeira revisa a tela inteira; a segunda, só o que a mudança causou.
- **`interface-review` × `/code-review`:** uma olha a tela, a outra caça bug; num PR de tela, rodar as duas.
- **Agentes `poker-*` × `geral-*`:** no projeto valem os `poker-*`.
- **`security-audit` × `/security-review` × `poker-seguranca`:** o `/security-review` olha só o diff; a `security-audit` audita o código inteiro, só por comando; o agente pode usá-la como roteiro.
  A auditoria completa abre vários agentes e gasta muitos tokens: combinar o escopo com o dono antes.
- **Skill `docs` (claude.ai) × repositório único:** não usar.
  O dono desligou o conector Claude Docs em 18/12/2026, depois da reavaliação pela `avaliar-skill`.
  Documento vira `.md` no `Poker_Project`; página, painel ou app vira `claude-artifacts`.
- **`flow` × vídeos do curso:** o `flow` gera imagem e clipe; narração, legenda e montagem das aulas ficam no Remotion e na voz Macerio.
- **Skills de deploy do `hostinger` × publicação do Zero Tilt:** elas servem à hospedagem compartilhada da Hostinger.
  O site sobe pela VPS com o `vps-release-attested.sh`; o plugin só ajuda a olhar e operar a VPS.

---

## Como entra uma skill nova

1. **Passar** pela `avaliar-skill`.
2. **Ganhar** uma linha neste mapa, com área, titular, modo e «não usar para».
3. **Afinar** a descrição, se disputar com uma titular, e anotar no `ORIGEM` da skill.
