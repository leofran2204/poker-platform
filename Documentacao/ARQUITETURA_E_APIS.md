# Arquitetura Técnica & Especificação de APIs - Plataforma de Poker Online em Rust

**Atualizado:** 2026-10-01 | **Status:** Em revisão contínua — migration 060, Agente ZT e mesas da Academy publicados na demo; evidências em `QUALITY.md`; sem certificação de produção.

Este documento consolida a arquitetura técnica, esquemas de comunicação, contratos de API e modelos de segurança da **Plataforma de Poker Online em Rust**.

> **Limite operacional atual:** `TableActor` é local ao processo. Por isso o manifesto Kubernetes mantém uma réplica até existir ownership distribuído de mesa; Redis não transforma o ator em componente multi-pod por si só.

## Contratos REST

### Academy: mesas de estudo (implementação local de 28/09/2026)

`POST /api/academy/play` é público, não usa carteira, SQL, rake, comissão nem settlement. O corpo contém `version` (versão de `courseTraining.json`), `scenario`, `seed` u32 e `actions` (até 64 decisões). Cada decisão tem `action` (`fold`, `check`, `call`, `bet`, `raise`, `all_in`), `amount` inteiro opcional (total da aposta na rodada) e `answer` opcional para a pergunta objetiva. Campos extras são rejeitados.

A resposta traz `state`, `legal`, `question`, `hint`, `events`, `reviews`, `payouts` e `pots`. O servidor reconstrói a mão com `GameLoop`, baralho validado e seed didática; executa as respostas dos bots e retorna o próximo turno do aluno ou showdown. Preço do call usa somente os potes aos quais o aluno é elegível. `payouts` são fichas didáticas recebidas, separadas dos stacks restantes; nenhum valor é creditado em conta.

O cenário fixa cartas pedagógicas antes da primeira ação. O baralho não é rearranjado depois de folds. Políticas de bot recebem apenas cartas próprias, board e estado público. Replay oculta cartas adversárias antes do encerramento; cartas de jogadores que foldaram permanecem ocultas. Esta seed reproduzível não é usada em mesas com saldo.

Limites: corpo 16 KiB; até 4 reconstruções simultâneas por processo; até 256 eventos; contador de requisições separado por IP (`academy:`), com a política padrão de 30/minuto. O trabalho mantém a vaga de concorrência mesmo após cancelamento pelo cliente. Entradas inválidas: 400/422; corpo excessivo: 413; cota/capacidade: 429. A nota de regras/matemática é calculada no servidor; ela não avalia EV estratégico nem altera a nota/progresso do quiz de aula.

Catálogo compartilhado: `Frontend-Web/src/data/courseTraining.json`; serviço: `API-Axum/src/academy.rs`; cliente: `/curso/mesa/:moduleId`. O Docker da API copia o catálogo antes de compilar. O exemplo `academy_preview` sobe somente essa rota em `127.0.0.1:3188`, sem inicializar o ambiente financeiro; instruções no README de scripts.

### Quiz das aulas: progresso corrigido no servidor (25/11/2026)

`GET /api/course/progress` (login) lista `lesson_id`, `status` (`started`/`completed`), `best_score`, `attempts` e `updated_at`. `POST /api/course/progress` (login) recebe `{ "lesson_id", "answers": { "<id da pergunta>": "<texto da alternativa>" } }`; a API corrige pelo gabarito de `Frontend-Web/src/data/courseContent.json`, embutido na compilação (o Docker da API copia o arquivo) e devolve a linha gravada. Nota: com perguntas práticas (`engine`) vale a nota delas, senão a geral; pergunta sem resposta conta como erro; arredondamento como `Math.round`; aprovação com 70 (`completed`, que não regride). Recusas: 400 para aula inexistente, corpo sem `answers` (formato antigo com `completed`/`score`) ou mais de 64 respostas/200 caracteres; 403 quando a aula ainda está bloqueada (pré-requisito sem `completed` nem nota ≥ 70, salvo aula já concluída). Desde a etapa 6a (25/11/2026, migration 068): aula com vídeo publicado só aceita o quiz com 90% do vídeo contado pelo servidor e todas as perguntas surpresa acertadas (senão 403); depois de reprovar, nova tentativa só 15 min depois (`course_progress.last_failed_at`; antes disso 429). A resposta traz `score` e `passed` da tentativa, `retry_at` (UTC) depois de reprovar e `review` (gabarito comentado: `prompt`, `answer`, `explanation`) só para quem passou; aula já concluída não é corrigida de novo e devolve `review`. Serviço: `API-Axum/src/handlers/course.rs`.

`GET /api/course/lesson?lesson_id=` (login) devolve o estado da aula: `status`, `best_score`, `attempts`, `has_video`, `watched_percent`, `required_percent` (90), `checks_left`, `missing_check_near` (segundo de uma pergunta ainda não alcançada, quando o vídeo já passou de 90%), `pending_check` (`id`, `prompt`, `options`, `seconds_left`, `resume_at` em segundos do vídeo), `quiz_open`, `retry_at` e `review`. `POST /api/course/watch` (login) recebe `{ "lesson_id", "from", "to", "rate" }` (segundos do vídeo; `from == to` só marca o início): conta o trecho se `rate` ≤ 2, o trecho tem até 30 s, cabe no vídeo e não passa de 2× o tempo de relógio desde o aviso anterior + 1,5 s; um bit por segundo em `course_watch.watched`. Na primeira vez a API sorteia 1 a 3 momentos (3 em vídeo de 240 s ou mais, 2 a partir de 100 s; entre 15% e 90% do vídeo, 75 s entre eles); o trecho que passa por um deles abre a pergunta "qual destes temas acabou de passar no vídeo?" (resposta = capítulo do trecho; alternativas = capítulos da mesma aula longe dali e, se faltarem, de outras aulas). `POST /api/course/check` (login) recebe `{ "lesson_id", "check_id", "answer" }`. Aos 60 s, o vídeo pausa e a pergunta fica aberta. O tempo assistido é preservado. A API ainda recebe o último trecho enviado na pausa com até 5 s de margem de rede. Um acerto, inclusive após a pausa, retira a pergunta da lista. Uma resposta errada desconta o trecho desde a pergunta anterior e devolve `rewind_to`. O campo `check_result` traz `right` ou `wrong` conforme a resposta, `stale` para uma pergunta já encerrada e `expired` para o aviso de prazo enviado por versões anteriores do site (`answer: null`). Aula já concluída não conta vídeo nem abre pergunta. Vídeos das aulas só com sessão (pedido do proprietário em 25/11: visitante assiste só aos vídeos de apresentação, episódios de história m0l1–m0l3 e filmes do Brazilian Pineapple): o Caddy casa `@course_media` (`^/videos/zt-academy-[^/]+\.(mp4|vtt)$`, nos 5 Caddyfiles) e consulta `GET /api/auth/check` (`forward_auth`; 204 com cookie ou Bearer válido, 401 sem) antes de entregar o arquivo, com `Cache-Control: private`; capas `.webp` seguem públicas. O texto dessas aulas também é só para alunos: `GET /api/course/material?lesson_id=` (login) devolve `body` e `transcript`, e o pacote do site não traz `body`, `handExample`, `video.transcript` nem `video.placeholderScript` delas (`publicCourseContent` em `Frontend-Web/src/lib/coursePublicContent.ts`, a mesma função que tira o gabarito). Para o visitante, a página da aula mostra só título e convite para criar conta ou entrar (`MEMBERS_ONLY_VIDEO`) e, se o cookie de 15 min vencer no meio, renova a sessão e recarrega o vídeo do mesmo ponto (`useLessonWatch`). O site publicado recebe `courseContent.json` sem os campos do gabarito (`expectedIndex`, `explanation`, `expected`, `engine`, `why`; plugin em `Frontend-Web/vite.config.ts`). Serviço: `API-Axum/src/handlers/course_watch.rs`.

Certificado (etapa 6b, migration 069): `GET /api/course/certificate` (login) devolve `total_lessons` (25: todas menos o módulo `m0`, opcional), `missing` (`lesson_id`, `reason` = `quiz` ou `video`; aula aprovada antes da contagem do vídeo vale quando o vídeo chega a 90% sem pergunta surpresa pendente, e a API grava `course_progress.attended_at`, também gravado na aprovação do quiz), `eligible`, `verified_name` (KYC `verified`), `exam_questions` (20), `exam_minutes` (30), `pass_score` (70), `open_exam`, `next_attempt_at`, `last_attempt` e `certificate`. `POST /api/course/exam/start` (login) recebe `{ "name" }` (nome e sobrenome, 5 a 80 caracteres, só letras, espaço, apóstrofo, hífen e ponto; ignorado com KYC aprovado) e devolve a prova aberta ou uma nova: `attempt_id`, `holder_name`, `deadline`, `seconds_left` e `questions` (`id`, `kind`, `prompt`, `options` em ordem sorteada, `hole`, `board`; sem gabarito), uma pergunta de cada uma de 20 aulas sorteadas, tirada do banco da prova `API-Axum/data/course_exam_bank.json` (embutido na compilação, fora do site; não usa o quiz das aulas); 403 com aula faltando, 409 com certificado já emitido, 429 dentro das 24 h desde o início da tentativa reprovada anterior. `POST /api/course/exam/submit` (login) recebe `{ "attempt_id", "answers" }`: corrige pelo gabarito do servidor; depois do prazo + 30 s conta como reprovada (`timed_out`); prova aberta e vencida também é fechada como reprovada na próxima consulta; 409 se já entregue. Na aprovação, grava `course_certificates` (código `ZT-XXXX-XXXX-XXXX`, 60 bits, sem 0, 1, I e O) e devolve `certificate`; na reprovação, `review_lessons` e `next_attempt_at`. `GET /api/certificate/verify?code=` (público, limite da Academy) aceita o código com ou sem `ZT-`, hífens e minúsculas e devolve `code`, `holder_name`, `name_source` (`kyc`/`declared`), `lessons`, `issued_at` e `revoked_at` (sem a nota, que só o aluno vê em `GET /api/course/certificate`); 404 se não existe. Revogação só por SQL (`revoked_at`, `revoked_reason`). Serviço: `API-Axum/src/handlers/course_exam.rs`.

### Catálogo e operação

| Endpoint | Notas |
|----------|--------|
| `GET /api/lobby/tables?mode=play\|real` | Filtra `money_mode`; inclui mesas `OPEN` **lotadas**; responde `poker_variant`, blinds, frentes, `players/max_players` |
| `POST /api/lobby/join` | Body: `table_id`, `buy_in`, `wallet_mode` — rejeita PM em mesa Real e vice-versa; recusa mesa cheia |
| `POST /api/lobby/leave` | Cash-out entre mãos; WS drop usa graça de 45 s no `TableActor` (`cash_seats::persist_cash_out_seat`) |
| `GET /api/lobby/tournaments?mode=…` | Catálogo com `money_mode`, `poker_variant`, agenda, mínimo, mesas vivas e `gameplay_ready` somente em `running/paused` com ator físico associado |
| `POST /api/tournament/register` | Debita buy-in + **fee 15%** (freeroll zero) conforme modo; fee compõe o NGR mensal do agente direto; resposta traz `fee_cents` + `total_debited_cents`. Com o torneio em andamento (inscrição tardia), cria o assento na mesa viva com menos jogadores na mesma transação e avisa o ator da mesa; sem assento livre, recusa sem débito |
| `POST /api/tournament/unregister` | Cancela pré-start com reembolso total + anulação do fee (S23) |
| `POST /api/tournament/rebuy` | `{tournament_id}`. Debita o preço do rebuy (sem fee) da carteira do torneio; eliminado volta a sentar já (`delivery: "seated"`), stack no limiar recebe as fichas na próxima mão (`next_hand`). Prize pool, `total_rebuys` e `rebuy_paid` na mesma transação (064) |
| `POST /api/tournament/addon` | `{tournament_id}`. Uma compra por jogador ainda no torneio, até `addon_max_level`; fichas em `tournament_seats.pending_chips` entram no começo da mão seguinte (064) |
| `GET /api/tournament/:id/registration` | `registered`, `eliminated`, `rebuys`, `addon_done`, `can_rebuy`, `can_addon` (o que o motor aceitaria agora) |
| `GET /api/tournament/:id/registration` | Diz se o autenticado está inscrito (S23) |
| `POST /api/admin/tournaments` | Cria torneio em `registering` (valida max = 3× mesa; S23) |
| `PATCH /api/admin/tournaments/:id` | `status`, `scheduled_start_at` e/ou rebuy e add-on (`allow_rebuy`, `rebuy_cost_cents`, `rebuy_chips`, `rebuy_max_count`, `rebuy_max_level`, `rebuy_stack_threshold`, `allow_addon`, `addon_cost_cents`, `addon_chips`, `addon_max_level`; só em `registering`). Os mesmos campos valem no `POST` |
| `POST /api/admin/bots/start-tournament` | Inscreve N bots `lag_v2` no torneio; Jogo Real: 1 bot, pago pela carteira real dele (admin) |
| `POST /api/admin/bots/stop-tournament` | Desliga bots do torneio — sit-out, sem cash-out (admin) |
| `GET /api/admin/bots/wallets` | Carteira real de cada bot: saldo, repassado e Lucro/Prejuízo (admin) |
| `GET /api/admin/bots/:id/ledger` | Últimos 50 movimentos reais do bot (admin) |
| `POST /api/admin/bots/:id/fund` | Repassa `amount_cents` do saldo real do admin ao bot, até R$ 10.000,00 (admin) |
| `POST /api/admin/bots/:id/defund` | Recolhe `amount_cents` do bot para o saldo real do admin (admin) |
| `GET /api/lobby/tables/:id/profiles` | Painel da mesa: perfil, total geral de mãos, `is_bot` e Lucro/Prejuízo de bot no Jogo Real (só quem está sentado) |
| `GET /api/admin/estrutura/backfill` | Prévia administrativa da raiz e das contas antigas sem patrocinador |
| `POST /api/admin/estrutura/backfill` | Vincula, de forma idempotente e auditada, contas humanas sem patrocinador ao primeiro usuário humano revisado na prévia; contas técnicas `is_bot` ficam fora da rede |
| `GET /api/estrutura?cycle_start=YYYY-MM-01` | Painel do Agente ZT: diretos, NGR Play/Real, meta, projeção 30%/35%, até 100 deduções por modo e 12 fechamentos; mês atual por padrão; rejeita futuro |
| `PATCH /api/admin/agentes/:id` | Aprova/suspende o agente e fixa meta apenas para mês futuro (`status`, `cycle_start`, `money_mode`, `target_ngr_cents`) |
| `GET /api/admin/agentes/:id/cycle?cycle_start=YYYY-MM-01&money_mode=play` | Prévia de NGR, meta, percentual, comissão e até 100 deduções identificadas |
| `POST /api/admin/agentes/:id/adjustments` | Dedução em ciclo aberto: `request_id` UUID obrigatório e reutilizado em tentativas da mesma operação, `cycle_start`, `money_mode`, `category`, `amount_cents`, `note`; mesma chave/dados retorna a dedução existente; dados diferentes retornam conflito |
| `POST /api/admin/agentes/:id/close` | Exige `cycle_start`, `money_mode`, `reconciled: true` e `expected_gross_revenue_cents`, `expected_deductions_cents`, `expected_target_ngr_cents` da prévia. A partir do dia 25 seguinte e em ordem cronológica; trava ciclo, rejeita totais alterados, credita uma vez; déficit vai ao ciclo seguinte |

`poker_variant`: `holdem` (Texas Hold’em tradicional, 9-max) \| `short_deck` (Texas Hold’em Short Deck, baralho 36, 8-max) \| `omaha` (Omaha 4, baralho 52, 6-max) \| `pineapple_draw` (Brazilian Pineapple: baralho 52, 3 privadas, sem ante, troca opcional de uma na vez do jogador no flop, no turn e no river, descarte aberto de uma no river depois da troca, 6-max; só Play Money por enquanto).
Motor: `TableConfig.small_blind` + `big_blind` (SB pode = BB); Omaha deal 4 hole (usa 2+3, ranking clássico); Brazilian Pineapple deal 3 hole, sem ante; regra vigente `pineapple_draw_v6` (`PineappleRule::CURRENT`): no flop e no turn, rodada de troca (cada um troca ou mantém, um por vez) antes das apostas; no turn, depois dela, rodada de descarte aberto; river como no Hold’em; nas rodadas de cartas, `available_actions` não traz `fold` e o tempo esgotado manda `keep` ou `auto_discard`; mesas com `rule_version` gravado seguem a v5 ou a v4 (showdown com 2 privadas, como no Hold’em; ranking clássico). Só Texas Short Deck usa o baralho de 36 cartas e o ranking **trinca > sequência** e **flush > full house**. Torneios: `scheduled_start_at` é definido exclusivamente pelo admin no cadastro ou em `PATCH /api/admin/tournaments/:id`; o coordenador não cria nem altera datas. Depois do horário definido, o auto-start ocorre ao atingir `auto_start_min_players` (5 no catálogo vigente). `tournament_seats` é separado (038); 3 mesas por torneio; coordenador a cada 30s + rebalance/consolidação FT + hidratação no boot (`tournament_coordinator.rs`); **ator MTT** (`tournament_actor.rs`, mesmo protocolo do cash: rake 0, Loss Deflator em fichas do torneio, eliminações, run-out all-in, halt auditável); fee 15% no register (`total_fees`, 049).

---

## 🏛️ 1. Arquitetura de Alto Nível do Sistema

```mermaid
graph TD
    Client["Client Web (React TS / Frontend-Web)"]
    WS["Servidor WebSocket (Tokio / Axum)"]
    Limiter["Rate limit Redis atômico"]
    Actor["TableActor/TournamentActor local ao processo"]
    Engine["Motor Core (GameLoop & SidePots)"]
    Ledger["Carteira PostgreSQL + outbox"]
    Antifraud["Antifraude no ator (tempo de reação)"]
    History["Histórico + settlement HMAC"]

    Client <-->|WSS JSON ou binário limitado| WS
    WS -->|Limite compartilhado por IP| Limiter
    WS -->|mpsc Async Message| Actor
    Actor -->|Executa Ação da Mão| Engine
    Actor -->|Pontua tempo de reação| Antifraud
    WS -->|Intenções financeiras em centavos| Ledger
    Engine -->|Gravação da Rodada| History
    Actor -->|broadcast State Update| WS
```

---

## ⚡ 2. Especificação do Protocolo WebSocket em Tempo Real

### 📩 Pacote de Entrada (`WsIncomingPacket`)

```json
{
  "action": "raise",
  "amount": 15000
}
```

Ações suportadas:
- `JoinTable { "table_id": "Table_1", "ip_address": "203.0.113.88" }`
- `raise`, `bet` e `call` usam `amount` em centavos inteiros (`15000` = R$ 150,00).
- `fold`, `check` e `call` não aceitam valor fracionário.
- O servidor aceita também um envelope binário com tamanho máximo de 64 KiB; cargas inválidas, truncadas ou com bytes excedentes são rejeitadas.

### 📢 Pacote de Saída Broadcast (`WsOutgoingPacket`)

```json
{
  "event_type": "table_state",
  "table_id": "Table_1",
  "payload": { "players": [] }
}
```

- O estado transmitido é filtrado para cada destinatário: cartas privadas de oponentes e campos sensíveis (`server_seed`, segredos MFA, hashes e tokens) não saem pelo WebSocket.
- `Ping`/`Pong` é tratado tanto pelo protocolo WebSocket quanto pelo envelope binário; o ping JSON recebe `pong` de aplicação.
- Atores medem 15 segundos por turno e aplicam `fold` automático apenas a um turno realmente ativo. O turno de quem está conectado ganha mais 5 segundos de tempo extra, renovados a cada jogada (`API-Axum/src/time_bank.rs`; regra em [BUSINESS_RULES.md](BUSINESS_RULES.md), seção 10.2). Cada ação automática (tempo esgotado ou jogador desconectado na vez) também é gravada em `turn_timeouts` (migration 073), com a mesa, a mão, o jogo, a rua, a fase (`draw`, `discard` ou `bet`), a ação e o motivo. A gravação roda numa tarefa à parte e não atrasa a mesa. A rotação do dealer é ancorada no assento físico anterior, inclusive após uma saída.

### Evento `deflator_triggered` (broadcast público)

Emitido **uma vez por perdedor** elegível ao Loss Deflator após a liquidação da mão (cash game). Campos:

| Campo | Tipo | Escala / significado |
|-------|------|----------------------|
| `type` | string | sempre `"deflator_triggered"` |
| `loser_name` / `winner_name` | string | nomes de exibição |
| `cashback_amount` | u64 | centavos devolvidos |
| `deflator_percent` | u8 | **7 / 15 / 25 / 35** (tier de cashback) |
| `loser_equity_percent` | f64 | equity do perdedor **0–100** com 2 casas |
| `odds_broken` | u8 | compat: ~% de “upset” do vencedor `(1 - equity)×100` — **não** é o tier |
| `opponents_counted` | u8 | 1 = heads-up; 2+ = equity multiway |
| `prevented_elimination` | bool | stack final do perdedor == cashback |
| `is_tournament` | bool | `false` no path cash do `TableActor` |

Motor interno usa equity em **0.0..=1.0**; o wire expõe percentuais **0–100**. Ordem financeira: potes → rake → Loss Deflator → pagamentos. Auditoria também em `hand_history.loss_deflators_json`.

---

## 🔒 3. Carteira, intenções PIX e auditoria

O módulo financeiro usa `wallet_transactions`, `audit_logs` e `outbox_events` no PostgreSQL. Ele ainda não é um livro de partidas dobradas nem uma cadeia de hashes: essas propriedades não são alegadas até existirem no esquema e em uma auditoria independente.

#### DePix (sandbox e demo live)

- `POST /api/payments/pix/deposit` cria checkout com `Idempotency-Key` UUID, valor em centavos e CPF/CNPJ encaminhado à DePix sem persistência ou log local.
- `GET /api/payments/pix/deposit/:tx_id` reconcilia o status do checkout; `POST .../:tx_id/simulate` existe apenas em `ENVIRONMENT=development` e para usuário allowlisted.
- Sandbox: `PIX_PROVIDER=depix`, `PIX_MODE=sandbox`, chave `sk_test_`. Demo live: `PIX_MODE=production` + `PIX_LIVE_ENABLED=true` + callback HTTPS + payout worker; sem certificação de produção.
- O webhook valida HMAC sobre `timestamp.raw_body`, aplica janela de 5 minutos, confere cabeçalhos/evento/cobrança/valor e deduplica `event_id` em `payment_webhook_events` sem guardar o payload bruto.
- `checkout.processing` com face ≤ R$ 50 credita `balance_real` na hora (provisório, `PENDING` + `credited_amount_cents`) e bloqueia saques até o `completed`. Acima do teto, `processing` e `approved` não liberam saldo. `checkout.completed` confirma sem recrédito e ajusta para o líquido. Cancelamento/expiração de provisório reverte (sem saldo negativo); depois de `COMPLETED` vira `REVIEW_REQUIRED`, sem estorno.
- O instalador local `scripts/install-depix-local-secrets.ps1` valida a chave em `/api/me` e grava os segredos somente no `.env` ignorado pelo Git.

Referências técnicas: [Documentação DePix](https://depixapp.com/docs/) e [OpenAPI DePix](https://depixapp.com/openapi.json).

### Invariantes Financeiras & Arquitetura Monetária:
1. **Arquitetura Estrita `u64` Centavos Inteiros:**
   - **Interface Pública, Axum & Frontend-Web:** A comunicação WebSocket, payloads JSON Serde, banco de dados PostgreSQL e estruturas de mesa trafegam e armazenam valores numéricos estritamente em **centavos inteiros (`u64`)** (`R$ 150,00` = `15000` centavos). Erros de arredondamento IEEE-754 flutuantes são totalmente eliminados na raiz.
   - **Cálculos de Pote & Ledger Imutável:** Todas as divisões de potes empatados (*split pots* via `dividir_pote_empatado()`), deduções de rake e registros de auditoria utilizam matemática inteira exata em centavos.
2. **Eliminação de Artefatos IEEE 754:** Operações numéricas utilizam matemática inteira de centavos e aplicam o resto (`total_centavos % N`) conforme a **Regra do Centavo Ímpar (WSOP / TDA Regra 68)**.
3. **Garantia Atômica:** O `UPDATE ... WHERE balance >= amount` reserva um saque sem permitir saldo negativo; a linha da carteira e o evento de outbox entram na mesma transação.
4. **Depósito idempotente:** antes de criar a cobrança, a API grava uma linha `PENDING` com chave de idempotência. O webhook HMAC-SHA256 bloqueia essa linha (`FOR UPDATE`) e confere valor e identificador externo. Face ≤ R$ 50 pode creditar no `processing` (provisório); o `completed` confirma sem recrédito e grava o líquido em `credited_amount_cents`.
5. **Chaves PIX:** a chave bruta trafega só na memória do request e repousa cifrada (AES-256-GCM, segredo só via env) em `wallet_transactions.pix_key_ciphertext`; logs e auditoria levam somente sua impressão SHA-256. O saque fica `PENDING` no outbox e não chama um provedor de payout durante a requisição HTTPS.

#### Payout worker reconciliado (saques DePix)

- `POST /api/payments/pix/withdraw/code` (E-05) manda por e-mail um código de 6 dígitos (KYC `verified`; vale 10 min, 5 tentativas, uso único, um pedido a cada 60 s; só o mais novo vale; guardado como HMAC em `withdrawal_codes`, migration 074). Resposta: `email_hint` mascarado e `expires_in`.
- `POST /api/payments/pix/withdraw` exige o campo `code` (sem ele ou errado → `400`, sem débito; o código só é gasto na mesma transação do débito, então saque recusado por saldo ou KYC não o queima), KYC `verified` e destino com o **mesmo CPF do KYC** (comparação pelo HMAC `kyc_tax_id_hash`; outro CPF ou CNPJ → `403`, sem débito), reserva o saldo atomicamente, cifra `{pix_key, tax_number}` (CPF derivado da chave quando ela é CPF; `tax_number` obrigatório nos demais tipos) e enfileira `QUEUED` — ou `HELD` acima de `DEPIX_LIVE_MAX_PAYOUT_CENTS` (padrão R$ 200) para aprovação manual em `POST /api/admin/payouts/:id/approve` (`/reject` recredita; `GET /api/admin/payouts/held` lista a fila, com `username` e `send_failed`, e aparece em Admin → Depósitos). Depois de 10 falhas seguidas no envio ao DePix, o saque também vai para `HELD` (auditoria `PIX_WITHDRAWAL_HELD`, `send_failed: true`), sem recrédito automático: a resposta pode ter se perdido com o PIX já enviado, e o admin confere no DePix antes de reenviar (mesma `Idempotency-Key`) ou recusar.
- `GET /api/admin/liabilities` (admin): passivo com jogadores em centavos num único snapshot — `wallet_balances_cents` (contas humanas), `cash_table_chips_cents` (assentos Real ativos), `open_tournament_prizes_cents` (`GREATEST(prize_pool, guaranteed_prize)` de MTT Real abertos), `pending_withdrawals_cents`, `total_owed_to_players_cents` (soma) e, à parte, `provisional_deposits_cents` (risco de crédito provisório). Comparar o total com o saldo da conta recebedora.
- `payout_worker` (`tokio::spawn` no boot) reivindica uma linha por vez (`SKIP LOCKED`), envia `POST /api/withdraw` (`payoutAmountInCents` + `taxNumber`, `Idempotency-Key = tx_id`, escopo `wallet_write`) e reconcilia por polling + ramo `withdraw.*` do webhook (HMAC + dedup): `sent` → `COMPLETED`; `error/canceled/refunded/replaced` → recredita + `REJECTED`. Tentativas com backoff (10×) e recuperação de `SENDING` órfão.
- Sem `DEPIX_PIXKEY_ENC_KEY` ou sem gateway DePix, tudo falha fechado sem tocar em saldo. `DEPIX_PAYOUT_DRYRUN=true` simula o envio sem HTTP externo (lab).

### Presença online (plataforma)

Contador de usuários **logados** com heartbeat recente — distinto dos assentos por mesa.

| Endpoint | Auth | Função |
|----------|------|--------|
| `GET /api/presence/online` | público | `{ online_count, ttl_seconds }` — amizades veem quantos estão logados |
| `POST /api/presence/heartbeat` | JWT (`RequireAuth`) | renova presença do usuário e devolve a contagem |

- **TTL:** 90 segundos sem heartbeat ⇒ some da contagem.
- **Backend:** Redis ZSET `poker:presence:online` (score = epoch); fallback `HashMap` em memória se Redis ausente (lab/testes).
- **Frontend:** `OnlinePresenceNav` (header, visitante e logado) + `OnlinePresenceHero` (home). Visitante: GET público. Logado: heartbeat ~25s e ao focar a aba.
- **Regra de jogo:** o contador **não** inicia mão; a mesa ainda exige **≥ 2 assentos ACTIVE** na mesma mesa.

### Operação de mesas cash

- O assento ativo é a fonte de verdade no PostgreSQL: `POST /api/lobby/join` exige JWT e `buy_in` em centavos; débito de carteira, escrow, ledger e ocupação são atômicos. Com a linha da mesa travada, a entrada é recusada com `403` (mensagem em PT-BR, sem débito) se outra conta ativa ali compartilhar o IP público ou a sub-rede do cliente (guarda de rede, § 5).
- O contador público de jogadores **por mesa** é uma projeção mantida por gatilho dos assentos `ACTIVE`; o banco rejeita capacidade, blinds, buy-ins e estados de mesa inválidos.
- `POST /api/lobby/leave` só liquida entre mãos, transferindo o stack persistido de volta à carteira e registrando o cash-out.
- O WebSocket aceita apenas o dono de um assento ativo e financiado em mesa `OPEN`; não fornece stack de demonstração.
- O navegador primeiro solicita `POST /api/lobby/tables/:id/ws-ticket` com a sessão (cookie do site ou Bearer JWT). O WebSocket recebe somente o ticket opaco, vinculado à mesa, com validade de 60 segundos e consumo único (Redis quando configurado).
- **Assistir sem sentar** (botão «Assistir» do lobby, desde 15/12/2026):
  `POST /api/lobby/tables/:id/watch-ticket` exige login, mas não exige lugar, buy-in nem KYC.
  Vale para Treino grátis e Jogo Real; no Jogo Real, a autoexclusão ativa recusa com `403`.
  - Recusa com `404` se a mesa não estiver `OPEN`.
  - Recusa com `409` se a mesa não tiver ator rodando ou já tiver 30 pessoas assistindo (`MAX_SPECTATORS_PER_TABLE`).
  - O ticket usa o mesmo `/ws/game/:id`, com o campo `spectator: true`; ticket antigo sem o campo vale como de jogador.
  - O socket de quem assiste não cria ator, não senta e não manda comando de jogador ao ator (nem `Disconnect`).
  - `action`, `sit_in`, `sit_out` e ações binárias recebem `error`; `fair_seed` é ignorado.
  - Ao entrar, recebe `welcome` com `player_id: null` e `spectator: true`, depois `table_info` e o `table_state` atual (`PlayerCommand::GetState`).
  - Tudo passa por `filter_table_state` com um id vazio: as cartas fechadas saem como de adversário e `available_actions` vem vazio.
  - A cada entrada e saída, todos os sockets da mesa recebem `{"type":"spectators","count":N}`; o `welcome` dos jogadores também traz `spectators`.
  - O site abre o modo em `/table/:id?assistir=1`: sem Sit-out, sem diário de mãos e sem contar tempo de jogo.
- `hand_id` identifica a mão no `table_state` para correlacionar ações com o histórico persistido, inclusive quando calls distintos têm o mesmo preço na mesma street.
- `GameLoop::legal_actions(player_id)` é a fonte de ações e limites para cash, MTT, bots, treinos e geradores. Os atores carregam `_legal_actions` por jogador internamente; o filtro WS remove esse campo de todos e projeta somente o contrato do destinatário. Espectadores e mãos terminadas recebem ações vazias.
- `available_actions` contém `fold`, `check`/`call`, `bet`/`raise` e `allin` apenas quando legais. `minimum_wager` e `maximum_wager` são **totais da rodada**, não incrementos; zero quando não há aposta/aumento completo disponível. `call_amount` mantém o contrato existente: **pagamento adicional** limitado ao saldo. `betting_structure` identifica `pineapple_draw_v4` ou `no_limit_v1` na mão ativa. No Brazilian Pineapple, `drawing: true` (flop, turn e river) ou `discarding: true` (river, depois da troca) no `table_state` indica que o jogador da vez ainda não trocou ou descartou: ele recebe `keep`, `swap` e `fold` (ou `discard` e `fold`), com `call_amount` só informativo; depois da troca a vez continua com ele, já com as ações de aposta. `swap` e `discard` levam a posição da carta (0–2) em `card` (ou em `amount`). Cada jogador expõe `draw_count` (0 ou 1 na street atual; `null` antes de decidir), mas nunca as cartas trocadas, e `river_discard` (código da carta descartada no river, `null` antes do descarte): o descarte é público para todos os sockets desde `pineapple_draw_v4`, inclusive o automático; a mesa do site o mostra aberto por 2 s e depois fechado no muck.
- No Brazilian Pineapple, seletor e atalhos respeitam mínimo/máximo do servidor em todas as rodadas; “all-in” só aparece se permitido. Rótulo na v7 (No Limit, desde 20/12/2026): **No Limit: aposte até todas as suas fichas**; mesas gravadas até a v6 mostram **aumento limitado ao pote antes do call**. Fórmula e reabertura em [BUSINESS_RULES.md](BUSINESS_RULES.md#aumento-limitado-ao-pote-antes-do-call--pineapple_draw_v3).
- `betting_rule_version` é persistido no histórico do motor e no `settlement_json` assinado de cash/MTT, sem nova coluna. JSONs antigos sem o campo continuam originais; não há replay/reliquidação sob regra nova.
- `table_state` inclui `is_sitting`, `time_bank` (segundos restantes do tempo normal do turno) e `time_bank_reserve` (segundos de tempo extra que o jogador da vez ainda tem: 5 até o tempo normal acabar; 0 para quem está desconectado). Queda de socket envia `PlayerCommand::Disconnect` (reserva o assento ~45s, **não** fold imediato). O WS manda `PlayerCommand::SocketOpened` depois do `Sit`; o `TableActor` e o `TournamentActor` contam os sockets de cada jogador, e só a queda do último vale como desconexão (o `Sit` sozinho não conta, porque o torneio senta jogador sem socket). Sit-out voluntário no meio da mão ainda folda. Tempo esgotado, saída e desconexão aplicam fold nas apostas. No Brazilian Pineapple, com aposta a pagar, aplicam fold já no passo de troca; sem aposta, `keep` seguido de `check` (no river, `keep`, `auto_discard` e `check`). O relógio da vez não reinicia depois da troca nem do descarte. `time_bank` e `time_bank_reserve` vão para todos os sockets; a mesa do site desenha com eles a barra de tempo sob a placa de quem está na vez (vermelha com "TEMPO EXTRA" nos 5 s finais). `POST /api/lobby/leave` é o cash-out explícito.
- Cartas privadas: cada socket recebe as próprias cartas; as de outros jogadores só saem quando a mão termina em showdown real (dois ou mais jogadores sem fold), e apenas de quem não foldou. Vitória porque todos foldaram nunca revela as cartas do vencedor. `table_state`/`table_info` montam cada jogador por allowlist de campos públicos (`PUBLIC_PLAYER_FIELDS` em `handlers/websocket.rs`, espelhando `PlayerWsData`); os demais eventos seguem a redação por denylist.
- `POST /api/admin/users/:id/adjust-balance` exige `wallet`: `pm_cash` \| `pm_mtt` \| `real` (sem default para Real); o ajuste e a auditoria entram na mesma transação.
- Redis é obrigatório em produção para que tickets e snapshots de mesa não se dividam entre réplicas; o fallback em memória existe apenas para desenvolvimento/testes locais.
- Administradores criam mesas com `POST /api/admin/tables` e alteram o estado com `PATCH /api/admin/tables/:id/status`. Uma mesa só fecha sem assentos ativos; `PAUSED` bloqueia novas entradas, e `OPEN` permite novas conexões. `GET /api/admin/tables` inclui `seats[]` (número, username, e-mail, chips). `GET /api/admin/tournaments/:id/players` inclui `email`.
- O histórico recebe número sequencial atômico por mesa, blinds reais da configuração e participantes na mesma transação; a assinatura usa o segredo já validado pela aplicação, sem chave de fallback.

### Endpoints Administrativos B2B SaaS (Clube & White-Label)

- `POST /api/admin/clubs`: Criação de um novo clube na rede B2B com subdomínio dinâmico e tema inicial.
- `GET /api/admin/clubs`: Lista todos os clubes registrados e seus status na plataforma.
- `GET /api/admin/clubs/:id/financials`: Retorna o extrato financeiro do clube: saldo acumulado (`balance`), Rake Líquido do Clube (85%), Fee da Plataforma (15%) e Rake Bruto.
- `POST /api/admin/clubs/:id/withdraw`: debita `clubs.balance` e responde com a chave informada; não envia PIX, não cria transação de carteira nem grava auditoria (legado B2B).
- `PUT /api/admin/clubs/:id/theme`: Atualiza o JSON de personalização visual (`custom_theme_json`) para a injeção do tema White-Label no Frontend.
- `GET /api/admin/clubs/:id/agents`: Lista agentes B2B do clube locatário (legado white-label).
- `POST /api/admin/clubs/:id/agents`: legado B2B, separado do **Agente ZT Poker**. O programa novo usa `users.sponsored_by`, um nível e fechamento mensal de 30%/35% do NGR — ver `PLANO_GO_TO_MARKET_AGENTE_ZT.md`.
- **Cliente canônico:** o dashboard `/admin/clubs` em `Frontend-Web` consome esses endpoints via **HTTPS** same-origin (`api/client.ts` + JWT admin).

### Autorização revogável e distribuída

- O JWT contém `token_version`. A migration `009_auth_token_version.sql` incrementa essa versão quando status, papel, MFA ou hash de senha mudam.
- Todo endpoint protegido consulta o registro persistido para status, papel e versão antes de autorizar. Assim suspensão, banimento, rebaixamento ou mudança de MFA revogam tokens já emitidos em todas as réplicas.
- **Refresh token de uso único** (migration `063_auth_refresh_token_rotation.sql`, `API-Axum/src/refresh_tokens.rs`): `POST /api/auth/refresh` recebe `{refresh_token}` e devolve `{token, refresh_token, expires_in}`; o token recebido deixa de valer e o cliente guarda o substituto. Cada entrada na conta abre uma família; a tabela `auth_refresh_tokens` guarda só o SHA-256 de cada token. O mesmo token aceito de novo em até 30 segundos (duas abas, resposta perdida) recebe outro substituto da mesma família; depois disso a reapresentação revoga a família inteira, grava `REFRESH_TOKEN_REUSE` em `audit_logs` e responde 401. Token com `jti` sem registro é recusado; token emitido antes da rotação (sem `jti`) é adotado na primeira apresentação e passa a seguir a mesma regra.
- `POST /api/auth/logout` (público + rate limit) recebe `{refresh_token}` (ou o cookie `zt_refresh`), revoga a família dele, apaga os cookies e responde `{ok: true}` também para token inválido. As outras sessões da conta continuam. O access token já emitido segue válido até expirar (15 minutos); só `token_version` o revoga antes.
- **Livro único do dinheiro** (migration `066_wallet_ledger.sql`): gatilho em `users` grava `wallet_ledger` a cada mudança de `balance_pm_cash`, `balance_pm_mtt` ou `balance_real`; o motivo vem de `users.ledger_reason`/`ledger_ref` na mesma instrução (`wallet::LedgerReason` em `credit_wallet`/`debit_wallet` e nos demais pontos) e o gatilho limpa as colunas. `GET /api/wallet/ledger?wallet=pm_cash|pm_mtt|real&limit=` (autenticado, até 200, recentes primeiro) devolve `{id, wallet, amount_cents, balance_after_cents, reason, reference, created_at}`; `GET /api/admin/ledger/reconcile` (admin) devolve `{mismatches, mismatch_count, unspecified_count, entries, ok}`.
- **Sessão por cookie** (item 2 de segurança, 23/11/2026, `API-Axum/src/session_cookie.rs`): login, MFA, verificação de e-mail, cadastro sem verificação e refresh gravam `zt_access` (`Path=/`, 15 min) e `zt_refresh` (`Path=/api/auth`, 7 dias), ambos `HttpOnly; Secure; SameSite=Strict`. Com `X-ZT-Session: cookie` o corpo sai sem `token`/`refresh_token` (traz `session: "cookie"`); o site usa sempre esse modo e não guarda token no navegador (no `localStorage` fica só o marcador `poker_session`). `Authorization: Bearer` continua valendo (scripts, bots, testes) e tem precedência. Autenticado pelo cookie, todo pedido que não seja GET/HEAD/OPTIONS precisa de `X-ZT-CSRF` (403 sem ele), inclusive refresh e logout. `POST /api/auth/refresh` aceita `{}` e lê o cookie; recusado, apaga os cookies. Quem tinha a sessão antiga no `localStorage` migra na primeira renovação. `COOKIE_SECURE=false` só em laboratório HTTP fora de localhost.
- O limite por IP usa script atômico no Redis em produção; o limitador em memória é um fallback exclusivo de desenvolvimento quando Redis não foi configurado.

### Proteção do jogador, KYC e suporte

| Endpoint | Auth | Função |
|----------|------|--------|
| `POST /api/auth/forgot-password` | público + rate limit | resposta anti-enumeração e envio de código |
| `POST /api/auth/reset-password` | público + rate limit | troca com código de uso único e revogação de tokens |
| `GET/PUT /api/responsible-gaming/settings` | JWT | consumo atual e limites pessoais |
| `POST /api/responsible-gaming/self-exclusion` | JWT | autoexclusão temporária ou permanente |
| `POST /api/responsible-gaming/play-heartbeat` | JWT | contabilização de tempo em mesa real |
| `GET/POST /api/kyc` | JWT | status e submissão KYC sem CPF em claro |
| `GET/POST /api/support/tickets` | JWT | histórico e abertura de chamado; `integrity` é a denúncia de trapaça (resposta em até 48 h) |
| `GET /api/admin/kyc`, `PATCH /api/admin/kyc/:id` | admin | fila e decisão KYC manual |
| `GET /api/admin/kyc-duplicate-attempts` | admin | tentativas recusadas com CPF de outra conta (90 dias) |
| `GET /api/admin/support/tickets`, `PATCH /api/admin/support/tickets/:id` | admin | fila, resposta e resolução; denúncias `integrity` primeiro |

- A migration `058_player_protection_controls.sql` é a fonte do schema destes recursos.
- `KYC_DATA_PEPPER` é obrigatório em produção, distinto de JWT e do pepper de códigos de e-mail.
- Os bloqueios financeiros e de entrada são aplicados na API; a interface apenas apresenta o estado e solicita as operações.

### Coach pós-mão — arquitetura proposta, ainda não implementada

O coach não reutiliza a frota de jogadores como fonte de verdade e não recebe eventos de ação ao vivo. A frota de 72 contas em `API-Axum/src/bots.rs` continua limitada a oponentes simulados de Play Money, testes e preenchimento administrativo de mesas/MTTs.

Fluxo futuro mínimo:

```text
aluno escolhe hand_id encerrado
  → API confirma participação/admin e settlement válido
  → reconstrói o estado conhecido no ponto de decisão
  → analisadores determinísticos por rua calculam fatos
  → política pedagógica produz alternativas + incertezas + concept_tags
  → frontend resolve concept_tags para lições de courseContent.json
```

Contrato futuro recomendado: `POST /api/coach/reviews`, autenticado e assíncrono apenas se a medição justificar. A entrada contém `hand_id` e o índice da ação; a resposta estruturada contém contexto, fatos calculados, ação tomada, alternativas, justificativas, hipóteses, nível de confiança e `concept_tags`. URLs de vídeo não ficam hardcoded no Rust: a API devolve tags estáveis e o frontend faz o vínculo com a grade vigente.

Gates obrigatórios antes de expor o endpoint:

- mão encerrada, pertencente ao solicitante ou acessada por admin; settlement HMAC verificado;
- nenhuma análise de mão ativa, nenhum endpoint de recomendação no WS e nenhuma carta privada adicional;
- aritmética em inteiros/razões controladas e reutilização do avaliador do `Motor-Rust`, sem crate paralelo de regras;
- fixtures por variante, rua, posição, stack e pote; explicações revisadas e links de lição existentes;
- rate limit, trilha de auditoria e política de retenção; latência e capacidade publicadas somente depois de benchmark reproduzível.

Fases: (1) MVP Hold’em com ações legais, sizing e pot odds; (2) equity/EV e alternativas com hipóteses explícitas; (3) Omaha 4 e Brazilian Pineapple com regras próprias; (4) personalização opt-in pelo histórico do aluno. A implementação deve nascer em módulo `coach`, separado de `bots.rs`, para não acoplar pedagogia à personalidade dos oponentes simulados.


---

## 🎲 4. Protocolo Criptográfico Provably Fair (Baralho Transparente)

> **Status:** ligado às mesas cash e de torneio desde 07/12/2026 (proprietário, opção «revelar no fim de cada mão para todos»).

Código: `Motor-Rust/src/provably_fair.rs` (embaralhamento), `API-Axum/src/fair_deal.rs` (lacre por mesa) e `Frontend-Web/src/lib/fairDeck.ts` (conferência no navegador).

1. **Lacre:** cada mesa guarda a semente da próxima mão (32 bytes do CSPRNG) e publica `fair.next_hash = SHA-256(semente)` em todo `table_state`.
2. **Semente do jogador:** o navegador de quem está sentado responde a cada lacre novo com `{"type":"fair_seed","commit":"<next_hash>","seed":"<16 a 64 hex minúsculos>"}`.
   - Vale a primeira semente de cada jogador por lacre; lacre velho ou formato errado é ignorado.
3. **Embaralhamento:** no início da mão, `client_seed` = `id:semente` de quem recebe cartas e mandou semente, em ordem de id, unidos por `|` (vazio se ninguém mandou).
   - Fisher-Yates de `n-1` até `1`; a rodada `r` sorteia em `[0, i]` com os 4 primeiros bytes (big-endian) de `HMAC-SHA256(semente, "client_seed:0:r")`.
   - Valor na faixa de viés é descartado, e a nova tentativa usa `"client_seed:0:r:t"` (t = 1, 2, ...).
   - Baralho inicial: naipes `h d c s`, valores `A K Q J T 9 ... 2` (Short Deck até o `6`).
4. **Durante a mão:** `fair.hash` é o lacre da mão; `fair.next_hash` já é o da próxima. O filtro do WebSocket apaga `fair.reveal` enquanto `is_finished` for falso.
5. **Fim da mão:** `fair.reveal` = `seed`, `client_seed`, `nonce` (0), `deck` (`full`/`short`) e `deal_log`.
   - `deal_log` tem o destino de cada carta tirada do topo, na ordem: `h:<id>` (fechada), `b` (queima), `c` (mesa), `d:<id>` (troca do Brazilian Pineapple).
   - O mesmo objeto, com `hash`, entra em `settlement_json.fair`, assinado com HMAC.
6. **Conferência (navegador):** lacre visto antes da mão, `SHA-256(seed) = hash`, semente própria na mistura, fechadas em voltas do menor assento ao maior, queima antes de cada rua, cartas próprias, mesa e cartas mostradas.
   - O resultado vai para o selo da mesa e para o diário local («📥 Mãos»), onde a mão pode ser conferida de novo.

---

## 🛡️ 5. Módulo Antifraude & Gestão de Risco

Estado verificado no código em 08/11/2026:

1. **No ator de cash:** `AntiFraudSuite::process_action` (`Motor-Rust/src/antifraud/mod.rs`) registra o tempo de reação de cada ação e pode bloqueá-la quando o escore de bot recomenda `BlockSession` (`API-Axum/src/game_actor.rs`, `handle_action`). O componente de colusão entra com peso zero nesse caminho.
2. **Guarda de rede na entrada da mesa cash (Termos 2.3):** `POST /api/lobby/join` recusa com `403` quando outra conta tem assento ativo na mesma mesa com o mesmo IP público ou a mesma sub-rede (/24 IPv4, /64 IPv6). `API-Axum/src/seat_ip_guard.rs` calcula impressões HMAC; a migration 061 guarda as impressões em `cash_game_seats` e as apaga quando o assento deixa de estar ativo. Endereços não públicos e `SEAT_IP_GUARD_EXEMPT_IPS` ficam fora da comparação. Nos torneios (migration 067), `POST /api/tournament/register` grava a impressão da sub-rede em `tournament_players` e recusa com `403` (mensagem em PT-BR, sem débito) quando já há 3 contas inscritas da mesma rede; o coordenador separa essas contas nas mesas (distribuição inicial, rebalanceamento e retorno do rebuy) e registra em `audit_logs` quando não há como separar. Regra completa em `BUSINESS_RULES.md` § 15.5.
3. **Módulos do motor ainda não ligados à API:** `collusion`, `chip_dumping` e `multi_account` (pontuação por IP/dispositivo) têm testes no motor, mas o join e o ator não os consultam. Não há alerta automático de VPIP/PFR.
4. **Painel (desde 01/12/2026, E-01):** `GET /api/admin/antifraud/alerts?days=N` (só admin; `N` padrão 30, de 1 a 90) devolve um relatório real do Jogo Real, para revisão humana, sem bloqueio automático (`API-Axum/src/antifraud_report.rs`):
   - `chip_pairs`: os 20 pares com maior saldo líquido de fichas nas mesas cash de Jogo Real da janela. Em cada mão, o saldo do jogador é `chips_won − chips_lost` da liquidação assinada, e o que cada perdedor perde é repartido entre os ganhadores na proporção do que cada um ganhou. `alert` = saldo líquido ≥ R$ 50,00 e ≥ 80% do volume num sentido só.
   - `network_pairs`: até 50 pares de contas que dividiram a mesma sub-rede, com as mãos de Jogo Real jogadas juntas na janela. A migration 072 (`antifraud_network_seen`) guarda só a impressão HMAC da sub-rede, gravada na entrada da mesa cash e na inscrição em torneio de Jogo Real, por 90 dias desde a última vez em que foi vista (decisão do proprietário em 01/12/2026). A API apaga o que passou do prazo ao gravar e ao gerar o relatório.
   - `deflator_pairs` (desde 04/12/2026): até 20 pares que trocaram cashback do Loss Deflator nas mesas cash de Jogo Real da janela, lidos de `hand_history.loss_deflators_json` (`loser_id` → `winner_id`). Cada par traz `deflator_hands`, `cashback_cents`, o volume e o saldo entre os dois em todas as mãos da janela (mesma conta de `chip_pairs`) e `same_network`. `alert` = 3 ou mais mãos com cashback, cashback acima de R$ 20,00 e saldo abaixo de 50% do volume; `severity` é `HIGH` quando há alerta e mesma rede, `MEDIUM` quando há só alerta e `NONE` sem alerta. `deflator_alerts_count` conta os pares em alerta. Regra em `BUSINESS_RULES.md` § 11.2.
   - `held_withdrawals`: saques `HELD` com `flags` (`CHIP_PAIR_RECEIVER` quando o titular recebeu fichas de um par em alerta; `DEFLATOR_PAIR` quando o titular está num par de cashback cruzado em alerta; `SAME_NETWORK` quando divide rede com outra conta).
   - `system_status` é `REVIEW` ou `NO_ALERTS`; `bot_detection_active` é `false` enquanto o detector de robô do motor não estiver ligado.
5. **Bloqueio administrativo:** `PATCH /api/admin/users/:id` suspende ou bane a conta, incrementa `token_version` (revoga sessões) e grava auditoria.
6. **Trava preventiva de integridade (Termos 2.4; desde 04/12/2026, `src/integrity_hold.rs`, migration 075):**
   - Tabela `integrity_holds`: uma trava `OPEN` por conta; `status` `OPEN`, `RELEASED` ou `BANNED`; `review_due_at` = abertura + 48 h; `evidence` com os números do par.
   - Abre sozinha quando o par de uma mão cash de Jogo Real com cashback passa da regra do item 4 e tem cashback em pelo menos 10 de cada 100 mãos jogadas juntos (`deflator_hold`, `DEFLATOR_HOLD_MIN_PER_100_HANDS`). Conta só mãos dos dois juntos, depois da última liberação; `evidence.hands_together` guarda esse total. Grava `INTEGRITY_HOLD_OPENED` em `audit_logs` e manda e-mail aos admins ativos. `ANTIFRAUD_AUTO_HOLD=false` desliga.
   - Com trava aberta, recusam com 403: entrada em mesa e torneio de Jogo Real, depósito, pedido de código de saque e saque PIX. O payout worker retém (`HELD`) saque já na fila. O ator da mesa tira o jogador travado antes da mão seguinte.
   - `GET /api/admin/antifraud/holds` (admin): abertas e decididas nos últimos 30 dias, com `overdue`.
   - `POST /api/admin/antifraud/holds/:id/release` e `.../ban` (admin, corpo opcional `{ "note": "..." }`): fecham a trava; banir muda a conta para `banned` e incrementa `token_version`. Auditoria `INTEGRITY_HOLD_RELEASED` ou `INTEGRITY_HOLD_BANNED`.
   - `GET /api/me/integrity-hold` (jogador): `on_hold`, `review_due_at` e `message` para o aviso no site.

---

## 📊 6. Readiness e métricas observáveis

- `/health` só responde `OK` após verificar PostgreSQL e, quando configurado, Redis.
- `/api/metrics` exige papel administrativo e publica somente valores que o processo mede: uptime, WebSockets ativos e atores de mesa ativos.
- Não há benchmark de release certificado neste repositório. Throughput, latência e capacidade devem ser obtidos exclusivamente em uma execução autorizada da validação completa, com o TSV de evidência gerado pelos scripts.

<!-- DOCUMENTATION_SYNC:START -->
> **S28** (2026-11-23) — demo `zerotiltpoker.net` · sem certificação de produção · PIX automático ligado (DePix reconciliado).
> Fatos (catálogo, carteiras, limites): [`STATUS_OPERACIONAL.md`](STATUS_OPERACIONAL.md).
<!-- DOCUMENTATION_SYNC:END -->

### Ante, troca, descarte e Academy v5 — Brazilian Pineapple

`table_state` cash/MTT e cada snapshot da Academy expõem `ante` (nominal), `ante_paid` (efetivamente pago) e `ante_player_id` (BB designado, mesmo quando paga zero). Valores em centavos; `null` para pagador ausente. Pote inclui o ante uma vez; aposta individual da rodada não o inclui. O Brazilian Pineapple não tem ante (`ante` e `ante_paid` 0, `ante_player_id` `null`; `blind_levels[].ante` 0 nos torneios). O catálogo da Academy está na versão 7 (v6 de 20/11/2026: sem ante e troca na vez do jogador; v7 de 21/11/2026: troca também no river, antes do descarte); requisições antigas são rejeitadas e registros locais antigos não são reexecutados silenciosamente. No laboratório, `legal.drawing` e `state.drawing` marcam o passo de troca da vez, cada jogador traz `draw_count` e `river_discard` (descarte do river aberto), e as ações `keep` e `swap` (posição 0–2 em `amount`) ou `fold` vêm antes da aposta da mesma vez (no river, `legal.discarding` marca o descarte que vem depois da troca); a pergunta objetiva passa a ser qual privada fica fora da melhor combinação 2 + 3 (empates aceitam qualquer uma das cartas equivalentes). O preço do call usa contribuições vivas e adiciona o ante somente ao pote principal elegível.
