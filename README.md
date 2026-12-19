# Zero Tilt Poker — poker-platform

Motor e API em **Rust**, UI em **TypeScript** (React + Vite + Tailwind), marca **ZT Poker** e Academy com aulas, vídeos e mesas de estudo. Demo: [zerotiltpoker.net](https://zerotiltpoker.net). **Sem** certificação de produção.

| | |
|--|--|
| **Estado e catálogo** | [`Documentacao/STATUS_OPERACIONAL.md`](Documentacao/STATUS_OPERACIONAL.md) |
| **Contrato para qualquer LLM** | [`AGENTS.md`](AGENTS.md) |
| **Convite / como jogar** | [`Documentacao/DEMO_AMIGOS.md`](Documentacao/DEMO_AMIGOS.md) (mín. 2 na mesma mesa) |
| **Arquitetura** | [`Arquitetura-Motor/ARQUITETURA_MOTOR.md`](Arquitetura-Motor/ARQUITETURA_MOTOR.md) |
| **Gates CI** | [`Documentacao/QUALITY.md`](Documentacao/QUALITY.md) |
| **Painel** | [`Documentacao/DASHBOARD.md`](Documentacao/DASHBOARD.md) |
| **Academy e currículo** | [`Documentacao/CURSO_ESTRATEGIA_POKER.md`](Documentacao/CURSO_ESTRATEGIA_POKER.md) |
| **Agente ZT** | [`Documentacao/PLANO_GO_TO_MARKET_AGENTE_ZT.md`](Documentacao/PLANO_GO_TO_MARKET_AGENTE_ZT.md) |
| **Índice de docs** | [`Documentacao/README.md`](Documentacao/README.md) |
| **Repositório** | https://github.com/leofran2204/poker-platform |

## Pastas

| Pasta | Função |
|-------|--------|
| `Motor-Rust/` | Regras, rake, deflator, antifraude |
| `API-Axum/` | REST + WebSocket, PostgreSQL, Redis |
| `Frontend-Web/` | UI canônica |
| `ZeroTiltCurso/editorial/` | Roteiros, fontes, legendas e manifestos dos vídeos atuais |
| `Infraestrutura-Docker/` | Compose, Caddy, deploy |
| `Documentacao/` | Donos por assunto; `historico/` = snapshots |
| `Arquitetura-Motor/` | Spec do motor/stack |
| `scripts/` | Deploy, e2e, full-validation |
| `src/bin/documentation_sync.rs` | Sync STATUS (CI `--check`) |

`Frontend-Dioxus/` e o motor antigo (`legacy/engine-v1/`) foram removidos do monorepo; ficam no histórico do git. `bot/` é a biblioteca de estratégia usada por `scripts/strategy-bots.mjs`.

## Deploy e lab

- Casa + tunnel: [`Infraestrutura-Docker/DEPLOY_HOME_CLOUDFLARE.md`](Infraestrutura-Docker/DEPLOY_HOME_CLOUDFLARE.md)
- VPS (demo vigente na Hostinger; o nome do arquivo é histórico): [`Infraestrutura-Docker/DEPLOY_HETZNER.md`](Infraestrutura-Docker/DEPLOY_HETZNER.md)
- Índice e publicação padrão com imagens assinadas (`scripts/vps-release-attested.sh`): [`DEPLOYMENT_VALIDATION.md`](Infraestrutura-Docker/DEPLOYMENT_VALIDATION.md)
- Lab: `cd Infraestrutura-Docker && docker compose up -d --build`

Ambiente de build (WSL, Node): [`AGENTS.md`](AGENTS.md).

## Limites

PIX automático DePix **ligado** na demo (crédito provisório ≤ R$ 50; saque travado até liquidar e só para o mesmo CPF do KYC). Uma mesa = um processo. Baralho verificável (Provably Fair) ligado em todas as mesas, cash e torneio, desde 08/12/2026. Regulação planejada **2027-01**.
