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
| Limpeza de código | `/simplify` | Comando | Caçar bug |
| Rodar o app e ver funcionando | `run` | Auto | — |
| Gráficos | `dataviz` | Auto | — |

---

## Setup (globais, do kit `Projetos/Agentes`)

| Área | Titular | Modo | Não usar para |
|---|---|---|---|
| Avaliar skill antes de instalar | `avaliar-skill` | Auto | — |
| Auditoria do setup | `detox-setup` | Auto | — |
| Criar ou medir skill própria | `skill-creator` (app) | Auto | Avaliar skill de terceiro |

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

---

## Como entra uma skill nova

1. **Passar** pela `avaliar-skill`.
2. **Ganhar** uma linha neste mapa, com área, titular, modo e «não usar para».
3. **Afinar** a descrição, se disputar com uma titular, e anotar no `ORIGEM` da skill.
