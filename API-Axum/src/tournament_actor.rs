//! Ator de mesa de torneio — joga as mãos MTT com o mesmo protocolo do cash.
//!
//! Reusa `GameLoop` (`GameType::Tournament`, BBA automático), `PlayerCommand`
//! e o formato de broadcast do `game_actor`, então WebSocket, bots e o
//! frontend da mesa funcionam sem mudança. Diferenças para o cash:
//! rake zero, sem loss deflator, sem cash-out, stacks de torneio,
//! eliminações no motor + `tournament_seats`, persistência `game_type='tournament'`.

use std::collections::HashMap;
use std::sync::Arc;

use tokio::sync::{broadcast, mpsc, oneshot, RwLock};
use tracing::{error, info};

use poker_engine::game_loop::{GameLoop, PlayerMove};
use poker_engine::hand_history::GameType;
use poker_engine::types::{PineappleRule, PokerVariant, TableConfig};

use crate::game_actor::{sign_settlement, PlayerCommand, TablePlayer};
use crate::state::{AppState, TableActorHandle};
use crate::tournament_store::TournamentStore;

const TURN_TIMEOUT: tokio::time::Duration = crate::time_bank::TURN;

pub struct TournamentActor {
    pub table_id: String,
    pub tournament_id: String,
    pub table_index: u32,
    pub name: String,
    pub players: Vec<TablePlayer>,
    pub game_loop: Option<GameLoop>,
    pub rx: mpsc::Receiver<PlayerCommand>,
    pub tx_broadcast: broadcast::Sender<serde_json::Value>,
    pub next_hand_at: Option<tokio::time::Instant>,
    pub dealer_index: usize,
    pub dealer_seat: Option<usize>,
    pub antifraud: poker_engine::antifraud::AntiFraudSuite,
    pub last_turn_start: Option<tokio::time::Instant>,
    pub turn_timeout: tokio::time::Duration,
    pub time_banks: crate::time_bank::TimeBanks,
    pub db: sqlx::PgPool,
    pub audit_secret: String,
    /// Ticks ociosos seguidos (encerra após ~60s sem jogo possível).
    pub idle_ticks: u32,
    /// Vencedores da última mão liquidada (ids, p/ revelar no showdown).
    pub last_winners: Vec<String>,
    pub tournaments: Arc<RwLock<HashMap<String, TournamentStore>>>,
    pub active_tables: Arc<RwLock<HashMap<String, TableActorHandle>>>,
    pub persistence_halted: bool,
    /// Lacre, sementes dos jogadores e revelação de cada mão.
    pub fair: crate::fair_deal::FairTable,
    /// Sockets de jogador abertos por usuário (a mesa aberta em várias abas).
    /// Só a queda do último deixa o jogador ausente (15/12/2026).
    pub open_sockets: crate::game_actor::OpenSockets,
}

struct BlindSpec {
    small_blind: u64,
    big_blind: u64,
    variant: String,
}

impl TournamentActor {
    async fn blind_spec(&self) -> Option<BlindSpec> {
        let t = self.tournaments.read().await;
        let store = t.get(&self.tournament_id)?;
        let level = poker_engine::tournament_engine::get_current_blinds(&store.state)?;
        Some(BlindSpec {
            small_blind: level.small_blind,
            big_blind: level.big_blind,
            variant: store.active_poker_variant().to_string(),
        })
    }

    async fn chip_purchases_enabled(&self) -> bool {
        let t = self.tournaments.read().await;
        t.get(&self.tournament_id)
            .is_some_and(|s| s.state.config.allow_rebuy || s.state.config.allow_addon)
    }

    /// Entrega as fichas compradas (add-on e rebuy de quem está na mesa) antes
    /// de a mão começar. Banco e memória mudam juntos; erro deixa pendente.
    async fn apply_pending_chips(&mut self) {
        let rows: Vec<(String, String, i16, i64, i64)> = match sqlx::query_as(
            "WITH due AS ( \
                 SELECT player_id, pending_chips FROM tournament_seats \
                  WHERE tournament_id = $1::uuid AND table_id = $2::uuid \
                    AND status = 'ACTIVE' AND pending_chips > 0 \
                  FOR UPDATE) \
             UPDATE tournament_seats s \
                SET stack = s.stack + due.pending_chips, pending_chips = 0 \
               FROM due \
              WHERE s.tournament_id = $1::uuid AND s.table_id = $2::uuid \
                AND s.status = 'ACTIVE' AND s.player_id = due.player_id \
             RETURNING s.player_id, s.player_name, s.seat, s.stack, due.pending_chips",
        )
        .bind(&self.tournament_id)
        .bind(&self.table_id)
        .fetch_all(&self.db)
        .await
        {
            Ok(rows) => rows,
            Err(error) => {
                error!(?error, table_id = %self.table_id, "fichas pendentes do torneio não entregues");
                return;
            }
        };
        if rows.is_empty() {
            return;
        }
        for (pid, name, seat, stack, added) in rows {
            let added = added.max(0) as u64;
            if let Some(p) = self.players.iter_mut().find(|p| p.id == pid) {
                p.chips += added;
                p.is_sitting = true;
            } else {
                self.players.push(TablePlayer {
                    id: pid.clone(),
                    name,
                    chips: stack.max(0) as u64,
                    seat: seat.max(0) as usize,
                    is_sitting: true,
                    disconnected_since: None,
                    left_hand: false,
                });
            }
            info!(table_id = %self.table_id, player = %pid, added, "fichas de rebuy/add-on entregues");
        }
        self.broadcast_state();
    }

    async fn table_still_live(&self) -> bool {
        let t = self.tournaments.read().await;
        t.get(&self.tournament_id)
            .is_some_and(|s| s.live_table_ids.iter().any(|id| id == &self.table_id))
    }

    pub async fn run(mut self) {
        info!(
            "Tournament actor started for table {} (torneio {})",
            self.table_id, self.tournament_id
        );
        let mut interval = tokio::time::interval(tokio::time::Duration::from_millis(250));
        loop {
            tokio::select! {
                cmd = self.rx.recv() => {
                    match cmd {
                        Some(command) => self.handle_command(command).await,
                        None => {
                            info!("Command channel closed for tournament table {}", self.table_id);
                            break;
                        }
                    }
                }
                _ = interval.tick() => {
                    if !self.tick().await {
                        break;
                    }
                }
            }
        }
        // Sai do mapa de atores para o coordenador/WSS recriarem se preciso.
        self.active_tables.write().await.remove(&self.table_id);
        info!("Tournament actor stopped for table {}", self.table_id);
    }

    async fn handle_command(&mut self, cmd: PlayerCommand) {
        match cmd {
            PlayerCommand::Sit {
                player_id,
                username,
                seat,
                chips,
                respond_to,
            } => {
                let assigned = self.handle_sit(player_id, username, seat, chips);
                let _ = respond_to.send(assigned);
            }
            PlayerCommand::Leave { player_id } => {
                // Em torneio não há cash-out: sair = ficar sit-out até blindar.
                self.handle_set_sitting(player_id, false);
            }
            PlayerCommand::SocketOpened { player_id } => {
                self.open_sockets.opened(player_id);
            }
            PlayerCommand::Disconnect { player_id } => match self.open_sockets.closed(&player_id) {
                Some(count) => info!(
                    "Player {} closed one socket at tournament table {}; {} still open",
                    player_id, self.table_id, count
                ),
                None => self.handle_disconnect(player_id),
            },
            PlayerCommand::CashOut {
                player_id: _,
                respond_to,
            } => {
                let _ = respond_to.send(Err("torneio não tem cash-out".to_string()));
            }
            PlayerCommand::Action {
                player_id,
                action,
                amount,
            } => {
                self.handle_action(player_id, action, amount).await;
            }
            PlayerCommand::GetTableInfo { respond_to } => {
                let _ = respond_to.send(self.table_info_json().await).await;
            }
            PlayerCommand::GetState { respond_to } => {
                let _ = respond_to.send(self.state_payload()).await;
            }
            PlayerCommand::SetSitting { player_id, sitting } => {
                self.handle_set_sitting(player_id, sitting);
            }
            PlayerCommand::FairSeed {
                player_id,
                commit,
                seed,
            } => {
                // Só quem tem lugar na mesa contribui para a mistura.
                if self.players.iter().any(|player| player.id == player_id) {
                    self.fair.offer_seed(&player_id, &commit, &seed);
                }
            }
        }
    }

    /// Retorna false quando o ator deve encerrar.
    async fn tick(&mut self) -> bool {
        if self.persistence_halted {
            return true;
        }
        if !self.table_still_live().await {
            info!(
                "Mesa {} saiu das mesas vivas; ator de torneio encerrando",
                self.table_id
            );
            return false;
        }
        // Fold automático p/ jogador da vez fora do assento.
        let away_active = self.game_loop.as_ref().and_then(|gl| {
            (!gl.state.is_finished)
                .then(|| gl.state.active_player().map(|p| p.id.clone()))
                .flatten()
                .filter(|pid| {
                    self.players
                        .iter()
                        .find(|p| &p.id == pid)
                        .is_none_or(|p| !p.is_sitting && p.disconnected_since.is_none())
                })
        });
        if let Some(pid) = away_active {
            self.handle_automatic_action(pid).await;
            return true;
        }
        // Mão travada: o da vez não pode agir (all-in geral, comum quando os
        // blinds superam os stacks) — corre o board em vez de foldar p/ sempre.
        let stalled = self.game_loop.as_ref().is_some_and(|gl| {
            !gl.state.is_finished && gl.state.active_player().is_some_and(|p| !p.can_act())
        });
        if stalled {
            let progressed = self
                .game_loop
                .as_mut()
                .is_some_and(|gl| gl.run_out_stalled_hand());
            if progressed {
                self.last_turn_start = None;
                self.resolve_and_schedule().await;
            }
            return true;
        }
        // Timeout de turno = fold. No Brazilian Pineapple, sem aposta a pagar,
        // mantém as cartas e dá check.
        // O turno vai até o tempo normal mais o tempo extra de quem está
        // conectado.
        let timed_out = self.game_loop.as_ref().and_then(|gl| {
            if gl.state.is_finished {
                return None;
            }
            let started_at = self.last_turn_start?;
            let player_id = gl.state.active_player()?.id.clone();
            let limit = self
                .time_banks
                .turn_limit(self.turn_timeout, self.may_use_time_bank(&player_id));
            (started_at.elapsed() >= limit).then_some(player_id)
        });
        if let Some(pid) = timed_out {
            self.handle_automatic_action(pid).await;
            return true;
        }
        if let Some(next_at) = self.next_hand_at {
            if tokio::time::Instant::now() >= next_at {
                self.next_hand_at = None;
                self.game_loop = None;
                self.start_new_hand().await;
            }
        } else if self.game_loop.is_none()
            && self
                .players
                .iter()
                .filter(|p| p.is_sitting && p.chips > 0)
                .count()
                >= 2
        {
            self.start_new_hand().await;
        }
        // Mesa sem jogo possível: encerra para o coordenador fundir/eliminar.
        if self.game_loop.is_none()
            && self.next_hand_at.is_none()
            && self
                .players
                .iter()
                .filter(|p| p.is_sitting && p.chips > 0)
                .count()
                < 2
        {
            // Espera ~60s (rebalance pode trazer gente) antes de sair.
            self.idle_ticks += 1;
            // Add-on pago por quem zerou na última mão ainda pode reabrir o jogo.
            if self.idle_ticks % 8 == 1 && self.chip_purchases_enabled().await {
                self.apply_pending_chips().await;
            }
            if self.idle_ticks > 240 {
                self.idle_ticks = 0;
                info!(
                    "Mesa {} sem jogo ({} sentados); ator encerrando",
                    self.table_id,
                    self.players.len()
                );
                return false;
            }
        } else {
            self.idle_ticks = 0;
        }
        true
    }

    fn handle_sit(
        &mut self,
        player_id: String,
        username: String,
        seat: Option<usize>,
        chips: u64,
    ) -> usize {
        if let Some(existing) = self.players.iter_mut().find(|p| p.id == player_id) {
            existing.name = username;
            existing.chips = chips;
            if let Some(seat) = seat {
                existing.seat = seat;
            }
            existing.is_sitting = true;
            existing.disconnected_since = None;
            let s = existing.seat;
            self.broadcast_state();
            return s;
        }
        let assigned = match seat {
            Some(s) => s,
            None => {
                let mut found = 0;
                for s in 0..32 {
                    if !self.players.iter().any(|p| p.seat == s) {
                        found = s;
                        break;
                    }
                }
                found
            }
        };
        self.players.push(TablePlayer {
            id: player_id,
            name: username,
            chips,
            seat: assigned,
            is_sitting: true,
            disconnected_since: None,
            left_hand: false,
        });
        self.broadcast_state();
        assigned
    }

    fn handle_set_sitting(&mut self, player_id: String, sitting: bool) {
        if let Some(p) = self.players.iter_mut().find(|p| p.id == player_id) {
            p.is_sitting = sitting;
            if sitting {
                p.disconnected_since = None;
            }
        }
        self.broadcast_state();
    }

    fn handle_disconnect(&mut self, player_id: String) {
        if let Some(p) = self.players.iter_mut().find(|p| p.id == player_id) {
            p.is_sitting = false;
            if p.disconnected_since.is_none() {
                p.disconnected_since = Some(tokio::time::Instant::now());
            }
        }
        self.broadcast_state();
    }

    /// Só quem está conectado à mesa ganha o tempo extra.
    fn may_use_time_bank(&self, player_id: &str) -> bool {
        self.players
            .iter()
            .find(|player| player.id == player_id)
            .is_some_and(|player| player.is_sitting && player.disconnected_since.is_none())
    }

    /// Segundos de tempo extra que o jogador da vez ainda tem neste instante.
    fn active_time_bank_reserve_secs(&self) -> u64 {
        let Some(game_loop) = self.game_loop.as_ref().filter(|g| !g.state.is_finished) else {
            return 0;
        };
        let (Some(player), Some(started)) = (game_loop.state.active_player(), self.last_turn_start)
        else {
            return 0;
        };
        if !self.may_use_time_bank(&player.id) {
            return 0;
        }
        self.time_banks
            .live(started.elapsed(), self.turn_timeout)
            .as_secs()
    }

    /// Ação automática completa da vez (ver `game_actor::automatic_timeout_action`):
    /// no Brazilian Pineapple, o passo de troca, no river o descarte, e logo depois
    /// o check ou a desistência.
    async fn handle_automatic_action(&mut self, player_id: String) {
        // Até três passos na mesma vez: manter, descartar (river) e check.
        for _ in 0..3 {
            let automatic = crate::game_actor::automatic_timeout_action(self.game_loop.as_ref());
            self.handle_action(player_id.clone(), automatic.to_string(), 0)
                .await;
            if !crate::game_actor::needs_second_automatic_step(
                self.game_loop.as_ref(),
                &player_id,
                automatic,
            ) {
                break;
            }
        }
    }

    pub(crate) async fn handle_action(&mut self, player_id: String, action: String, amount: u64) {
        let elapsed_ms = self
            .last_turn_start
            .map(|t| t.elapsed().as_millis() as u64)
            .unwrap_or(500);
        let risk = self.antifraud.process_action(&player_id, elapsed_ms);
        if risk.recommendation == poker_engine::antifraud::RiskRecommendation::BlockSession {
            error!(
                "Ação bloqueada pelo antifraude p/ {player_id} na mesa {}",
                self.table_id
            );
            return;
        }
        let m = action.to_lowercase();
        let mv = match m.as_str() {
            "fold" => PlayerMove::Fold,
            "check" => PlayerMove::Check,
            "call" => PlayerMove::Call,
            "bet" => PlayerMove::Bet(amount),
            "raise" => PlayerMove::Raise(amount),
            "all-in" | "allin" => PlayerMove::AllIn,
            "keep" => PlayerMove::Keep,
            // Brazilian Pineapple: `amount` carrega a posição da carta (0 a 2).
            "swap" => PlayerMove::Swap(amount as usize),
            "discard" => PlayerMove::Discard(Some(amount as usize)),
            // Descarte sem escolha: o motor guarda as duas melhores cartas.
            "auto_discard" => PlayerMove::Discard(None),
            _ => {
                error!("Ação inválida '{action}' na mesa {}", self.table_id);
                return;
            }
        };
        let gl = match &mut self.game_loop {
            Some(gl) => gl,
            None => return,
        };
        let draw_step = matches!(
            mv,
            PlayerMove::Keep | PlayerMove::Swap(_) | PlayerMove::Discard(_)
        );
        if gl.player_action(&player_id, mv).is_err() {
            return;
        }
        // Depois da troca (ou do descarte) o relógio do mesmo jogador segue correndo.
        if !crate::game_actor::continues_same_turn(gl, &player_id, draw_step) {
            self.last_turn_start = (!gl.state.is_finished).then_some(tokio::time::Instant::now());
        }
        if gl.state.is_finished {
            self.resolve_and_schedule().await;
        } else {
            self.broadcast_state();
        }
    }

    /// Resolve a mão atual, liquida e agenda a próxima. Fluxo único de término,
    /// usado após ação válida e após run-out de mão travada.
    async fn resolve_and_schedule(&mut self) {
        if !self
            .game_loop
            .as_ref()
            .is_some_and(|gl| gl.state.is_finished)
        {
            return;
        }
        // Fora das threads assíncronas, como na mesa de cash.
        let Some(res) = crate::game_actor::resolve_hand_off_runtime(&mut self.game_loop).await
        else {
            return;
        };
        if let Ok(res) = res {
            if let Some(gl) = self.game_loop.as_mut() {
                gl.finalize_history(&res);
            }
            self.settle_hand(res).await;
        }
        self.broadcast_state();
        self.next_hand_at = Some(tokio::time::Instant::now() + tokio::time::Duration::from_secs(6));
    }

    /// Pausa auditável: log + trilha em audit_logs + mesa PAUSED + flag.
    /// Toda parada do ator MTT passa por aqui — nunca silenciosa.
    async fn halt(&mut self, reason: &str) {
        error!(table_id = %self.table_id, reason, "mesa MTT pausada");
        let _ = sqlx::query(
            "INSERT INTO audit_logs (user_id, action, metadata) VALUES ('system','MTT_TABLE_HALTED', $1)",
        )
        .bind(serde_json::json!({
            "table_id": self.table_id,
            "tournament_id": self.tournament_id,
            "reason": reason,
        }))
        .execute(&self.db)
        .await;
        if let Ok(table_uuid) = uuid::Uuid::parse_str(&self.table_id) {
            let _ = sqlx::query("UPDATE tables SET status='PAUSED' WHERE id=$1")
                .bind(table_uuid)
                .execute(&self.db)
                .await;
        }
        self.persistence_halted = true;
    }

    async fn start_new_hand(&mut self) {
        if self.persistence_halted {
            return;
        }
        if self.chip_purchases_enabled().await {
            self.apply_pending_chips().await;
        }
        let mut active: Vec<(String, u64, usize)> = self
            .players
            .iter()
            .filter(|p| p.is_sitting && p.chips > 0)
            .map(|p| (p.id.clone(), p.chips, p.seat))
            .collect();
        if active.len() < 2 {
            return;
        }
        active.sort_by_key(|(_, _, seat)| *seat);
        let spec = match self.blind_spec().await {
            Some(s) => s,
            None => return,
        };
        let hand_id = uuid::Uuid::new_v4();
        if let Err(error) = sqlx::query(
            "INSERT INTO table_hand_recovery_guards (table_id, hand_id) \
             VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(uuid::Uuid::parse_str(&self.table_id).unwrap_or_else(|_| uuid::Uuid::nil()))
        .bind(hand_id)
        .execute(&self.db)
        .await
        {
            error!(
                ?error,
                "Falha no guard da mão MTT; pausando mesa {}", self.table_id
            );
            self.halt("falha irrecuperável (ver error! anterior)").await;
            return;
        }
        let config = TableConfig::new(spec.big_blind, 0, 0)
            .with_small_blind(spec.small_blind)
            .with_poker_variant(PokerVariant::parse(&spec.variant))
            // Brazilian Pineapple nos torneios: regra vigente, a v5 (decisão do dono em 08/12/2026).
            .with_pineapple_rule(PineappleRule::CURRENT);
        // O Loss Deflator vale também nos torneios: o cashback sai das fichas do
        // próprio pote (sem rake no MTT) e é auditado em `loss_deflators_json`.
        let mut gl = GameLoop::new(
            config,
            hand_id.to_string(),
            self.name.clone(),
            GameType::Tournament,
        );
        for (pid, chips, _) in &active {
            gl.add_player(pid.clone(), *chips);
        }
        self.dealer_index = match self.dealer_seat {
            Some(prev) => active
                .iter()
                .position(|(_, _, seat)| *seat > prev)
                .unwrap_or(0),
            None => 0,
        };
        self.dealer_seat = Some(active[self.dealer_index].2);
        gl.set_dealer(self.dealer_index);
        // Embaralhamento verificável: baralho do lacre já publicado, misturado
        // com as sementes de quem recebe cartas.
        let dealt_in: Vec<String> = active.iter().map(|(pid, _, _)| pid.clone()).collect();
        // Bot da casa nunca recebe cashback do Loss Deflator (Termos 2.5);
        // quem perde para ele continua recebendo, pago do pote do bot.
        gl.exclude_from_loss_deflator(
            dealt_in
                .iter()
                .filter(|id| crate::bots::is_house_bot(id))
                .cloned(),
        );
        let started = self
            .fair
            .deal(PokerVariant::parse(&spec.variant), &dealt_in)
            .ok()
            .is_some_and(|deck| gl.start_hand_with_deck(deck).is_ok());
        if !started {
            self.halt("start_hand do motor falhou").await;
            return;
        }
        self.game_loop = Some(gl);
        self.last_winners.clear();
        self.last_turn_start = Some(tokio::time::Instant::now());
        info!(table_id = %self.table_id, hand_id = %hand_id, "Mão MTT iniciada");
        self.broadcast_state();
    }

    async fn settle_hand(&mut self, res: poker_engine::game_loop::HandResolution) {
        // UUIDs.parseados ANTES da transação: qualquer id inválido trava a
        // mesa com erro visível em vez de envenenar o tx em silêncio.
        let parse_uuid = |pid: &str| {
            uuid::Uuid::parse_str(pid)
                .map_err(|_| format!("player id inválido no settle MTT: {pid}"))
        };
        let participant_uuids: Vec<uuid::Uuid> = match self
            .game_loop
            .as_ref()
            .map(|gl| {
                gl.state
                    .players
                    .iter()
                    .map(|p| parse_uuid(&p.id))
                    .collect::<Result<Vec<_>, _>>()
            })
            .transpose()
        {
            Ok(Some(uuids)) => uuids,
            _ => {
                error!(table_id = %self.table_id, "settle MTT sem jogadores válidos; pausando");
                self.halt("falha irrecuperável (ver error! anterior)").await;
                return;
            }
        };
        // Conservação de fichas com rake zero.
        let memory_stacks: Vec<(String, u64)> = self
            .game_loop
            .as_ref()
            .map(|gl| {
                gl.state
                    .players
                    .iter()
                    .map(|p| {
                        let payout = res.payouts.get(&p.id).copied().unwrap_or(0);
                        (p.id.clone(), p.stack + payout)
                    })
                    .collect()
            })
            .unwrap_or_default();
        self.last_winners = res.payouts.keys().cloned().collect::<Vec<_>>();
        let starting_total: u128 = self
            .game_loop
            .as_ref()
            .and_then(|gl| gl.history.as_ref())
            .map(|h| h.starting_stacks.values().map(|c| u128::from(*c)).sum())
            .unwrap_or(0);
        let final_total: u128 = memory_stacks.iter().map(|(_, c)| u128::from(*c)).sum();
        let payout_total: u128 = res.payouts.values().map(|c| u128::from(*c)).sum();
        let pot_total: u128 = self
            .game_loop
            .as_ref()
            .map(|gl| u128::from(gl.state.total_pot()))
            .unwrap_or(0);
        if payout_total != pot_total || final_total != starting_total || res.rake != 0 {
            error!(table_id = %self.table_id, "Conservação de fichas MTT violada; pausando");
            self.halt("falha irrecuperável (ver error! anterior)").await;
            return;
        }
        let fair_record = self
            .game_loop
            .as_ref()
            .and_then(|gl| self.fair.settlement_json(gl));
        let gl = match self.game_loop.as_mut() {
            Some(gl) => gl,
            None => return,
        };
        // A modalidade pode mudar na mesa final: grava a da mão que acabou.
        let poker_variant = gl.config.poker_variant.as_str();
        let history = match gl.history.as_mut() {
            Some(h) => h,
            None => {
                self.halt("falha irrecuperável (ver error! anterior)").await;
                return;
            }
        };
        poker_engine::hand_history::sign_hand(history, self.audit_secret.as_bytes());
        let hand_stats = poker_engine::player_stats::compute_hand_stats(history);
        let stats_hand_id = history.hand_id.clone();
        let stats_big_blind = history.table_config.big_blind;
        let history_json = match serde_json::to_value(&*history) {
            Ok(v) => v,
            Err(_) => {
                self.halt("falha irrecuperável (ver error! anterior)").await;
                return;
            }
        };
        let mut payouts: Vec<serde_json::Value> = res
            .payouts
            .iter()
            .map(|(pid, amount)| serde_json::json!({"player_id": pid, "amount": amount}))
            .collect();
        payouts.sort_by(|a, b| a["player_id"].as_str().cmp(&b["player_id"].as_str()));
        let settlement = serde_json::json!({
            "version": 1,
            "betting_rule_version": history.betting_rule_version,
            "hand_id": history.hand_id,
            "table_id": self.table_id,
            "tournament_id": self.tournament_id,
            "pot_total": history.total_pot,
            "rake_collected": 0,
            "end_reason": history.end_reason.as_str(),
            "payouts": payouts,
            "fair": fair_record,
        });
        let signature = match sign_settlement(&settlement, self.audit_secret.as_bytes()) {
            Ok(s) => s,
            Err(_) => {
                self.halt("falha irrecuperável (ver error! anterior)").await;
                return;
            }
        };
        let hand_uuid =
            uuid::Uuid::parse_str(&history.hand_id).unwrap_or_else(|_| uuid::Uuid::nil());
        let table_uuid =
            uuid::Uuid::parse_str(&self.table_id).unwrap_or_else(|_| uuid::Uuid::nil());
        let winner: Option<String> = history
            .results
            .iter()
            .filter(|r| r.finish_position == 1 && r.chips_won > 0)
            .map(|r| r.player_id.clone())
            .min();
        let pot_i = i64::try_from(history.total_pot).unwrap_or(i64::MAX);
        let mut tx = match self.db.begin().await {
            Ok(tx) => tx,
            Err(_) => {
                self.halt("falha irrecuperável (ver error! anterior)").await;
                return;
            }
        };
        let hand_number: i64 = sqlx::query_scalar(
            "UPDATE tables SET hand_sequence = hand_sequence + 1 WHERE id = $1 RETURNING hand_sequence",
        )
        .bind(table_uuid)
        .fetch_one(&mut *tx)
        .await
        .unwrap_or(0);
        if let Err(error) = sqlx::query(
            "INSERT INTO hand_history (id, table_id, hand_number, game_type, small_blind, big_blind, actions_json, community_cards_json, loss_deflators_json, settlement_json, settlement_signature, winner_player_id, pot_total, rake_collected, end_reason, poker_variant) \
             VALUES ($1, $2, $3, 'tournament', $4, $5, $6, $7, '[]', $8, $9, $10, $11, 0, $12, $13) \
             ON CONFLICT (id) DO NOTHING",
        )
        .bind(hand_uuid)
        .bind(table_uuid)
        .bind(hand_number)
        .bind(0i64)
        .bind(0i64)
        .bind(history_json["actions"].clone())
        .bind(history_json["community_cards"].clone())
        .bind(settlement)
        .bind(signature)
        .bind(winner)
        .bind(pot_i)
        .bind(format!("{:?}", history.end_reason))
        .bind(poker_variant)
        .execute(&mut *tx)
        .await
        {
            error!(?error, table_id = %self.table_id, "settle MTT: hand_history falhou; pausando");
            let _ = tx.rollback().await;
            self.halt("falha irrecuperável (ver error! anterior)").await;
            return;
        }
        // Participantes p/ VP + stacks/eliminações. Erro aqui propaga e pausa
        // a mesa com log — nunca `let _` dentro da transação.
        let mut eliminated: Vec<String> = Vec::new();
        for ((pid, chips), user_id) in memory_stacks.iter().zip(participant_uuids.iter()) {
            let chips_i = i64::try_from(*chips).unwrap_or(i64::MAX);
            if let Err(error) = sqlx::query(
                "INSERT INTO hand_participants (hand_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
            )
            .bind(hand_uuid)
            .bind(user_id)
            .execute(&mut *tx)
            .await
            {
                error!(?error, table_id = %self.table_id, "settle MTT: participantes falhou; pausando");
                let _ = tx.rollback().await;
                self.halt("falha irrecuperável (ver error! anterior)").await;
                return;
            }
            // Zerou, mas tem add-on ou rebuy pago esperando: continua no torneio.
            let seat_status: Option<(String,)> = match sqlx::query_as(
                "UPDATE tournament_seats SET stack = $1, \
                        status = CASE WHEN $1 = 0 AND pending_chips = 0 THEN 'ELIMINATED' ELSE status END \
                 WHERE tournament_id = $2::uuid AND table_id = $3 AND player_id = $4 AND status = 'ACTIVE' \
                 RETURNING status",
            )
            .bind(chips_i)
            .bind(&self.tournament_id)
            .bind(table_uuid)
            .bind(pid)
            .fetch_optional(&mut *tx)
            .await
            {
                Ok(status) => status,
                Err(error) => {
                    error!(?error, table_id = %self.table_id, "settle MTT: stacks falhou; pausando");
                    let _ = tx.rollback().await;
                    self.halt("falha irrecuperável (ver error! anterior)").await;
                    return;
                }
            };
            let busted = match seat_status {
                Some((status,)) => status == "ELIMINATED",
                None => *chips == 0,
            };
            if busted {
                eliminated.push(pid.clone());
            }
        }
        if let Err(error) = sqlx::query(
            "DELETE FROM table_hand_recovery_guards WHERE table_id = $1 AND hand_id = $2",
        )
        .bind(table_uuid)
        .bind(hand_uuid)
        .execute(&mut *tx)
        .await
        {
            error!(?error, table_id = %self.table_id, "settle MTT: limpeza do guard falhou; pausando");
            let _ = tx.rollback().await;
            self.halt("falha irrecuperável (ver error! anterior)").await;
            return;
        }
        if tx.commit().await.is_err() {
            error!(table_id = %self.table_id, "settle MTT: commit falhou; pausando");
            self.halt("falha irrecuperável (ver error! anterior)").await;
            return;
        }
        crate::hand_stats::spawn_hand_stats(
            self.db.clone(),
            &stats_hand_id,
            "tournament",
            poker_variant,
            stats_big_blind,
            hand_stats,
        );
        // Espelha no motor do torneio (eliminações) e na memória.
        {
            let mut tournaments = self.tournaments.write().await;
            if let Some(store) = tournaments.get_mut(&self.tournament_id) {
                for pid in &eliminated {
                    let _ = poker_engine::tournament_engine::eliminate_player(
                        &mut store.state,
                        pid,
                        None,
                    );
                }
                // Stack real no motor: o limiar do rebuy usa este valor.
                for (pid, chips) in &memory_stacks {
                    if let Some(entry) = store.state.players.get_mut(pid) {
                        if entry.eliminated_at.is_none() {
                            entry.stack = *chips;
                        }
                    }
                }
            }
        }
        for (pid, chips) in memory_stacks {
            if let Some(p) = self.players.iter_mut().find(|p| p.id == pid) {
                p.chips = chips;
                if chips == 0 {
                    p.is_sitting = false;
                }
            }
        }
        self.players.retain(|p| p.is_sitting || p.chips > 0);
    }

    async fn table_info_json(&self) -> serde_json::Value {
        let (level, variant) = {
            let t = self.tournaments.read().await;
            t.get(&self.tournament_id)
                .map(|s| (s.state.current_level, s.active_poker_variant().to_string()))
                .unwrap_or((0, "holdem".to_string()))
        };
        serde_json::json!({
            "type": "table_info",
            "table_id": self.table_id,
            "tournament_id": self.tournament_id,
            "name": self.name,
            "game_type": "tournament",
            "blind_level": level,
            "poker_variant": variant,
            "players": self.players,
        })
    }

    pub(crate) fn broadcast_state(&self) {
        let _ = self.tx_broadcast.send(self.state_payload());
    }

    /// O `table_state` sem filtro; cada socket filtra o seu (`filter_table_state`).
    pub(crate) fn state_payload(&self) -> serde_json::Value {
        let mut players_json = Vec::new();
        let mut community_cards = Vec::new();
        let mut stage = "waiting".to_string();
        let mut pots = Vec::new();
        let mut is_finished = true;
        if let Some(ref gl) = self.game_loop {
            is_finished = gl.state.is_finished;
            stage = format!("{:?}", gl.state.phase).to_lowercase();
            community_cards = gl
                .state
                .community_cards
                .iter()
                .map(crate::game_actor::card_to_string)
                .collect();
            pots.push(serde_json::json!({
                "name": "Main",
                "amount": gl.state.total_pot(),
                "eligible_players": gl.state.players.iter().map(|p| p.id.clone()).collect::<Vec<String>>()
            }));
            for gp in &gl.state.players {
                if let Some(tp) = self.players.iter().find(|p| p.id == gp.id) {
                    players_json.push(serde_json::json!({
                        "id": gp.id,
                        "name": tp.name,
                        "chips": gp.stack,
                        "bet": gp.current_bet,
                        "_legal_actions": gl.legal_actions(&gp.id),
                        "cards": gp.hole_cards.iter().map(crate::game_actor::card_to_string).collect::<Vec<String>>(),
                        "folded": gp.has_folded,
                        "draw_count": gp.draw_count,
                        "river_discard": gp.river_discard.as_ref().map(crate::game_actor::card_to_string),
                        "is_active": gl.state.active_player().map(|ap| ap.id == gp.id).unwrap_or(false),
                        "is_dealer": gl.state.dealer_index == gp.seat_index,
                        "seat": tp.seat,
                        "is_sitting": tp.is_sitting
                    }));
                }
            }
        } else {
            for p in &self.players {
                players_json.push(serde_json::json!({
                    "id": p.id,
                    "name": p.name,
                    "chips": p.chips,
                    "bet": 0,
                    "cards": Vec::<String>::new(),
                    "is_active": false,
                    "is_dealer": false,
                    "seat": p.seat,
                    "is_sitting": p.is_sitting
                }));
            }
        }
        serde_json::json!({
            "type": "table_state",
            "table_id": self.table_id,
            "tournament_id": self.tournament_id,
            "stage": stage,
            "drawing": self.game_loop.as_ref().is_some_and(|g| g.state.drawing && !g.state.is_finished),
            "discarding": self.game_loop.as_ref().is_some_and(|g| g.state.discarding && !g.state.is_finished),
            "betting_structure": self.game_loop.as_ref().map(|g| g.betting_structure()),
            "ante": self.game_loop.as_ref().map(|g| g.nominal_ante()).unwrap_or(0),
            "ante_paid": self.game_loop.as_ref().map(|g| g.ante_paid()).unwrap_or(0),
            "ante_player_id": self.game_loop.as_ref().and_then(|g| g.ante_player_id()),
            "hand_id": self.game_loop.as_ref().map(|g| &g.hand_id),
            "community_cards": community_cards,
            "pots": pots,
            "players": players_json,
            "winners": if is_finished { self.last_winners.clone() } else { Vec::<String>::new() },
            "showdown": self.game_loop.as_ref().and_then(|gl| {
                if !is_finished {
                    return None;
                }
                gl.history.as_ref().map(|history| {
                    crate::game_actor::showdown_reveal(history, &|player_id| {
                        self.players
                            .iter()
                            .find(|player| player.id == player_id)
                            .map(|player| player.name.clone())
                            .unwrap_or_else(|| player_id.to_string())
                    })
                })
            }).unwrap_or_default(),
            "current_bet_to_match": self.game_loop.as_ref().map(|g| g.state.current_bet_to_match).unwrap_or(0),
            "big_blind": self.game_loop.as_ref().map(|g| g.config.big_blind).unwrap_or(0),
            "min_raise": self.game_loop.as_ref().map(|g| g.state.min_raise).unwrap_or(0),
            "is_finished": is_finished,
            "time_bank": self.last_turn_start.map(|started| {
                self.turn_timeout.saturating_sub(started.elapsed()).as_secs()
            }).unwrap_or(0),
            "time_bank_reserve": self.active_time_bank_reserve_secs(),
            "fair": self.fair.state_json(self.game_loop.as_ref())
        })
    }
}

/// Garante o ator da mesa de torneio no mapa e senta os inscritos ativos.
/// Reusa `TableActorHandle` (mesmo protocolo): WS, bots e frontend funcionam.
pub async fn ensure_tournament_actor(
    state: &AppState,
    tournament_id: &str,
    table_id: &str,
    table_index: u32,
    table_name: String,
) -> TableActorHandle {
    {
        let active = state.active_tables.read().await;
        if let Some(h) = active.get(table_id) {
            return h.clone();
        }
    }
    let (tx_cmd, rx_cmd) = mpsc::channel(100);
    let (tx_broadcast, _) = broadcast::channel(100);
    let actor = TournamentActor {
        table_id: table_id.to_string(),
        tournament_id: tournament_id.to_string(),
        table_index,
        name: table_name,
        players: Vec::new(),
        game_loop: None,
        rx: rx_cmd,
        tx_broadcast: tx_broadcast.clone(),
        next_hand_at: None,
        dealer_index: 0,
        dealer_seat: None,
        antifraud: poker_engine::antifraud::AntiFraudSuite::new(),
        last_turn_start: Some(tokio::time::Instant::now()),
        turn_timeout: TURN_TIMEOUT,
        time_banks: crate::time_bank::TimeBanks::default(),
        db: state.db.clone(),
        audit_secret: state.jwt_secret.clone(),
        idle_ticks: 0,
        last_winners: Vec::new(),
        tournaments: state.tournaments.clone(),
        active_tables: state.active_tables.clone(),
        persistence_halted: false,
        fair: crate::fair_deal::FairTable::new(),
        open_sockets: Default::default(),
    };
    let handle = TableActorHandle {
        tx_cmd,
        tx_broadcast,
    };
    state
        .active_tables
        .write()
        .await
        .insert(table_id.to_string(), handle.clone());
    // Spawna ANTES de sentar: os Sit aguardam resposta do loop do ator.
    tokio::spawn(actor.run());
    // Senta os inscritos ativos (stacks do torneio).
    let seats: Vec<(String, String, i64, i16)> = match sqlx::query_as(
        "SELECT player_id, player_name, stack, seat FROM tournament_seats \
         WHERE tournament_id=$1::uuid AND table_id=$2::uuid AND status='ACTIVE'",
    )
    .bind(tournament_id)
    .bind(table_id)
    .fetch_all(&state.db)
    .await
    {
        Ok(rows) => rows,
        Err(error) => {
            tracing::error!(?error, table_id, "ensure MTT: busca de assentos falhou");
            Vec::new()
        }
    };
    tracing::info!(
        table_id,
        tournament_id,
        seated = seats.len(),
        "ensure MTT: ator garantido"
    );
    for (pid, pname, stack, seat) in seats {
        let (tx_resp, rx_resp) = oneshot::channel();
        let _ = handle
            .tx_cmd
            .send(PlayerCommand::Sit {
                player_id: pid,
                username: pname,
                seat: Some(seat.max(0) as usize),
                chips: stack.max(0) as u64,
                respond_to: tx_resp,
            })
            .await;
        // Timeout: um ator travado nunca pode paralisar o coordenador.
        let _ = tokio::time::timeout(std::time::Duration::from_secs(5), rx_resp).await;
    }
    handle
}

#[cfg(test)]
mod tests {
    use super::{PlayerCommand, TournamentActor};
    use std::collections::HashMap;
    use std::sync::Arc;
    use tokio::sync::{broadcast, mpsc, oneshot, RwLock};

    fn actor() -> TournamentActor {
        let (_tx_cmd, rx) = mpsc::channel(1);
        let (tx_broadcast, _) = broadcast::channel(16);
        TournamentActor {
            table_id: "mesa".into(),
            tournament_id: "mtt".into(),
            table_index: 0,
            name: "MTT mesa 1".into(),
            players: Vec::new(),
            game_loop: None,
            rx,
            tx_broadcast,
            next_hand_at: None,
            dealer_index: 0,
            dealer_seat: None,
            antifraud: poker_engine::antifraud::AntiFraudSuite::new(),
            last_turn_start: None,
            turn_timeout: tokio::time::Duration::from_secs(15),
            time_banks: crate::time_bank::TimeBanks::default(),
            db: sqlx::postgres::PgPoolOptions::new()
                .connect_lazy("postgres://unused:unused@127.0.0.1:1/unused")
                .unwrap(),
            audit_secret: "synthetic".into(),
            idle_ticks: 0,
            last_winners: vec![],
            tournaments: Arc::new(RwLock::new(HashMap::new())),
            active_tables: Arc::new(RwLock::new(HashMap::new())),
            persistence_halted: false,
            fair: crate::fair_deal::FairTable::new(),
            open_sockets: Default::default(),
        }
    }

    async fn sit(actor: &mut TournamentActor, id: &str) {
        let (tx, _rx) = oneshot::channel();
        actor
            .handle_command(PlayerCommand::Sit {
                player_id: id.into(),
                username: id.into(),
                seat: Some(0),
                chips: 10_000,
                respond_to: tx,
            })
            .await;
    }

    async fn socket(actor: &mut TournamentActor, id: &str, open: bool) {
        let cmd = if open {
            PlayerCommand::SocketOpened {
                player_id: id.into(),
            }
        } else {
            PlayerCommand::Disconnect {
                player_id: id.into(),
            }
        };
        actor.handle_command(cmd).await;
    }

    fn away(actor: &TournamentActor, id: &str) -> bool {
        let p = actor.players.iter().find(|p| p.id == id).unwrap();
        !p.is_sitting && p.disconnected_since.is_some()
    }

    /// Mesa do torneio em 2 abas: fechar uma não deixa o jogador ausente.
    #[tokio::test]
    async fn closing_one_of_two_tabs_keeps_the_player_active() {
        let mut actor = actor();
        for _ in 0..2 {
            sit(&mut actor, "a").await;
            socket(&mut actor, "a", true).await;
        }
        socket(&mut actor, "a", false).await;
        assert!(!away(&actor, "a"), "a outra aba segue aberta");
        socket(&mut actor, "a", false).await;
        assert!(away(&actor, "a"), "a queda da última aba deixa ausente");
        assert_eq!(actor.open_sockets.count("a"), 0);
    }

    /// Sentado sem socket (início do torneio ou troca de mesa) e depois uma
    /// aba só: a queda dela deixa o jogador ausente, como antes.
    #[tokio::test]
    async fn sit_without_socket_does_not_hold_the_player() {
        let mut actor = actor();
        sit(&mut actor, "a").await;
        sit(&mut actor, "a").await;
        socket(&mut actor, "a", true).await;
        socket(&mut actor, "a", false).await;
        assert!(away(&actor, "a"));
    }
}
