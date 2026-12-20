// game_loop.rs — Máquina de Estados do Game Loop (Texas Hold'em)
// Criado em 2026-07-14 | Parte da FASE 4 — Game Loop
//
// Este módulo é o ORQUESTRADOR da mão de poker. Ele conecta todos os
// módulos do motor (deck, side_pots, rake, loss_deflator, hand_history)
// em uma máquina de estados que executa uma mão completa de Texas Hold'em
// do pré-flop ao showdown.
//
// Fluxo da mão:
//   1. start_hand()     — coleta blinds, distribui hole cards, entra em Preflop
//   2. player_action()  — processa fold/check/call/bet/raise/all-in
//      (Brazilian Pineapple: na primeira vez que age no flop, no turn e no
//      river, o jogador faz keep/swap antes de apostar; no river, depois
//      da troca, faz discard antes de apostar)
//   3. advance_phase()  — quando a rodada de apostas fecha, avança fase
//      Preflop → Flop (burn + 3 cartas) → Turn (burn + 1) → River (burn + 1) → Showdown
//   4. resolve_hand()    — calcula side pots, rake, loss deflator, distribui prêmios
//   5. finalize_history — grava HandHistory completo
//
// Design:
//   - O GameLoop é STATEFUL (única exceção ao motor stateless)
//   - Cada método muta o estado interno de forma determinística
//   - Todas as decisões financeiras delegam para módulos existentes
//   - O GameLoop NÃO toma decisões de IA — apenas executa ações solicitadas

use crate::deck::{
    compare_hands, create_deck, create_short_deck, deal_cards, evaluate_hand, evaluate_hand_omaha,
    evaluate_hand_pineapple_draw, evaluate_hand_short_deck, pineapple_draw_auto_discard,
    shuffle_deck, Card, HandResult,
};
use crate::hand_history::{
    self, Action, DrawRecord, EndReason, GameType, HandHistory, PlayerAction, PlayerResult,
    TableConfig as HistoryTableConfig,
};
use crate::loss_deflator::{self, ProgressiveLossDeflatorParams};
use crate::rake::{self, RakeResult, RakeRounding};
use crate::side_pots::{self, PlayerForPots, SidePotsResult};
use crate::types::{GamePhase, Pot, TableConfig};
use std::collections::{HashMap, HashSet};

/// Brazilian Pineapple (`pineapple_draw`): aumento limitado ao pote antes do
/// call, só small e big blind (sem ante), e troca na vez do jogador: na
/// primeira vez que age numa street de troca, ele mantém as três cartas ou
/// troca uma; na street do descarte, depois disso, descarta uma, que fica
/// aberta para a mesa (`PlayerState::river_discard`); só então aposta.
/// A versão vem da mesa ([`crate::types::PineappleRule`]):
/// - v4 (desde 22/11/2026): troca no flop, no turn e no river; descarte no river.
/// - v5 (08/12/2026): troca no flop e no turn; descarte no turn; river como no Hold'em.
///
/// A v3 (21/11/2026) tinha o descarte fechado; a v2 (20–21/11/2026) não tinha
/// troca no river; a v1 (até 20/11/2026) tinha ante de 1 BB e rodada de troca
/// depois das apostas.
pub const PINEAPPLE_DRAW_RULE_VERSION: &str = "pineapple_draw_v4";
/// Brazilian Pineapple v5: descarte aberto no turn e river sem troca.
pub const PINEAPPLE_DRAW_V5_RULE_VERSION: &str = "pineapple_draw_v5";
/// Brazilian Pineapple v6: rodadas de troca (flop e turn) e de descarte (turn)
/// completas antes das apostas.
pub const PINEAPPLE_DRAW_V6_RULE_VERSION: &str = "pineapple_draw_v6";
/// Brazilian Pineapple v7 (20/12/2026): as rodadas da v6, No Limit, sem o limite do pote.
pub const PINEAPPLE_DRAW_V7_RULE_VERSION: &str = "pineapple_draw_v7";

/// Public betting contract. Wagers are street totals; call_amount is the
/// additional payment (capped by the stack). Only the active player has actions.
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
pub struct LegalActions {
    pub available_actions: Vec<String>,
    pub call_amount: u64,
    pub minimum_wager: u64,
    pub maximum_wager: u64,
}

impl LegalActions {
    pub fn allows(&self, action: &str) -> bool {
        self.available_actions.iter().any(|a| a == action)
    }

    /// Bound a bot/simulator's proposed sizing to this contract. Human actions
    /// are validated, never silently converted using this helper.
    pub fn constrain_move(&self, proposed: PlayerMove) -> PlayerMove {
        if self.allows("discard") {
            return match proposed {
                PlayerMove::Discard(Some(position)) if position < 3 => proposed,
                PlayerMove::Fold => PlayerMove::Fold,
                _ => PlayerMove::Discard(None),
            };
        }
        if self.allows("keep") {
            return match proposed {
                PlayerMove::Swap(position) if self.allows("swap") => PlayerMove::Swap(position),
                PlayerMove::Fold => PlayerMove::Fold,
                _ => PlayerMove::Keep,
            };
        }
        let passive = if self.allows("check") {
            PlayerMove::Check
        } else {
            PlayerMove::Call
        };
        match proposed {
            PlayerMove::AllIn if self.allows("allin") => PlayerMove::AllIn,
            PlayerMove::Bet(_) | PlayerMove::Raise(_) | PlayerMove::AllIn => {
                if self.allows("bet") || self.allows("raise") {
                    let amount = match proposed {
                        PlayerMove::Bet(n) | PlayerMove::Raise(n) => n,
                        _ => self.maximum_wager,
                    }
                    .clamp(self.minimum_wager, self.maximum_wager);
                    if self.allows("bet") {
                        PlayerMove::Bet(amount)
                    } else {
                        PlayerMove::Raise(amount)
                    }
                } else if self.allows("allin") {
                    PlayerMove::AllIn
                } else {
                    passive
                }
            }
            PlayerMove::Check
            | PlayerMove::Call
            | PlayerMove::Keep
            | PlayerMove::Swap(_)
            | PlayerMove::Discard(_) => passive,
            PlayerMove::Fold => PlayerMove::Fold,
        }
    }
}

// ─── Tipos de estado ───

/// Estado individual de um jogador durante a mão
#[derive(Debug, Clone)]
pub struct PlayerState {
    /// ID único do jogador
    pub id: String,
    /// Fichas restantes (stack atual em centavos)
    pub stack: u64,
    /// Cartas privadas (2 no Hold'em, 4 no Omaha; no Brazilian Pineapple, 3 até o
    /// descarte do river e 2 depois dele)
    pub hole_cards: Vec<Card>,
    /// Aposta da rodada atual (reseta a cada fase, em centavos)
    pub current_bet: u64,
    /// Total apostado na mão inteira (para side pots, em centavos)
    pub total_bet: u64,
    /// Se o jogador foldou
    pub has_folded: bool,
    /// Se o jogador está all-in
    pub is_all_in: bool,
    /// Fase exata em que o jogador foi all-in (para Loss Deflator)
    pub all_in_phase: Option<GamePhase>,
    /// Se o jogador já agiu nesta rodada de apostas
    pub has_acted: bool,
    /// Índice do assento (0-based)
    pub seat_index: usize,
    /// Brazilian Pineapple: cartas trocadas ou descartadas na street atual (0 ou
    /// 1); `None` enquanto o jogador ainda não decidiu. A quantidade é pública;
    /// as cartas, não.
    pub draw_count: Option<u8>,
    /// Brazilian Pineapple: carta descartada no river (pelo jogador, pelo tempo
    /// esgotado ou automaticamente no all-in). É pública: a mesa a mostra
    /// aberta antes de ela ir para o muck. As cartas trocadas continuam ocultas.
    pub river_discard: Option<Card>,
}

impl PlayerState {
    /// Cria um novo jogador com stack inicial em centavos
    pub fn new(id: String, stack: u64, seat_index: usize) -> Self {
        Self {
            id,
            stack,
            hole_cards: Vec::new(),
            current_bet: 0,
            total_bet: 0,
            has_folded: false,
            is_all_in: false,
            all_in_phase: None,
            has_acted: false,
            seat_index,
            draw_count: None,
            river_discard: None,
        }
    }

    /// Verifica se o jogador pode agir (não foldou, não está all-in)
    pub fn can_act(&self) -> bool {
        !self.has_folded && !self.is_all_in
    }

    /// Verifica se o jogador ainda está na mão (não foldou)
    pub fn is_in_hand(&self) -> bool {
        !self.has_folded
    }

    /// Zera a aposta da rodada (chamado ao avançar de fase)
    pub fn reset_round_bet(&mut self) {
        self.current_bet = 0;
        self.has_acted = false;
    }
}

/// Estado completo da mão em andamento em centavos inteiros
#[derive(Debug, Clone)]
pub struct HandState {
    /// Jogadores na mão (em ordem de assento)
    pub players: Vec<PlayerState>,
    /// Índice do dealer (botão)
    pub dealer_index: usize,
    /// Cartas comunitárias reveladas
    pub community_cards: Vec<Card>,
    /// Fase atual do jogo
    pub phase: GamePhase,
    /// Baralho restante (após embaralhar e distribuir)
    pub deck: Vec<Card>,
    /// Cartas queimadas (burn pile)
    pub burn_pile: Vec<Card>,
    /// Aposta máxima da rodada atual (em centavos)
    pub current_bet_to_match: u64,
    /// Aumento mínimo permitido (em centavos)
    pub min_raise: u64,
    /// Índice do jogador que deve agir agora
    pub active_player_index: usize,
    /// Valor do small blind em centavos
    pub small_blind: u64,
    /// Valor do big blind em centavos
    pub big_blind: u64,
    /// Se a mão já terminou
    pub is_finished: bool,
    /// Brazilian Pineapple: o jogador da vez, no flop, no turn ou no river,
    /// ainda precisa manter as cartas ou trocar uma antes de apostar (ou pode
    /// desistir).
    pub drawing: bool,
    /// Brazilian Pineapple: o jogador da vez, no river e depois da troca, ainda
    /// precisa descartar uma carta antes de apostar (ou pode desistir).
    pub discarding: bool,
    /// Brazilian Pineapple: cartas descartadas; ficam fora do jogo até o fim da mão.
    pub discard_pile: Vec<Card>,
}

impl HandState {
    /// Conta jogadores ativos (não foldados, não all-in)
    pub fn active_players_count(&self) -> usize {
        self.players.iter().filter(|p| p.can_act()).count()
    }

    /// Conta jogadores ainda na mão (não foldados)
    pub fn players_in_hand_count(&self) -> usize {
        self.players.iter().filter(|p| p.is_in_hand()).count()
    }

    /// Retorna o jogador ativo atual
    pub fn active_player(&self) -> Option<&PlayerState> {
        self.players.get(self.active_player_index)
    }

    /// Retorna o jogador ativo atual (mutável)
    pub fn active_player_mut(&mut self) -> Option<&mut PlayerState> {
        self.players.get_mut(self.active_player_index)
    }

    /// Soma total apostado na mão (pote total em centavos)
    pub fn total_pot(&self) -> u64 {
        self.players
            .iter()
            .fold(0u64, |sum, p| sum.saturating_add(p.total_bet))
    }

    /// Encontra o próximo jogador que pode agir a partir do índice dado
    pub fn next_active_player(&self, from: usize) -> Option<usize> {
        if self.players.is_empty() {
            return None;
        }
        let n = self.players.len();
        for i in 1..=n {
            let idx = (from + i) % n;
            if self.players[idx].can_act() {
                return Some(idx);
            }
        }
        None
    }
}

/// Resultado da resolução da mão (showdown ou fold generalizado) em centavos
#[derive(Debug, Clone)]
pub struct HandResolution {
    /// Pots calculados (antes do rake)
    pub pots: Vec<Pot>,
    /// Pagamentos finais por jogador em centavos (após rake e deflator)
    pub payouts: HashMap<String, u64>,
    /// Rake total cobrado em centavos
    pub rake: u64,
    /// Resultado do loss deflator principal (se aplicável, para compatibilidade)
    pub loss_deflator: Option<loss_deflator::ProgressiveLossDeflatorResult>,
    /// Lista de todos os resultados do loss deflator para cada perdedor All-In
    pub loss_deflators: Vec<loss_deflator::ProgressiveLossDeflatorResult>,
    /// Resultados finais por jogador (para hand history)
    pub player_results: Vec<PlayerResult>,
    /// Fase em que a mão terminou
    pub end_phase: GamePhase,
    /// Motivo do fim da mão
    pub end_reason: EndReason,
}

/// Erros possíveis durante o game loop
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GameLoopError {
    /// Jogador não encontrado
    PlayerNotFound(String),
    /// Não é a vez do jogador
    NotYourTurn(String),
    /// Jogador não pode agir (foldou ou all-in)
    PlayerCannotAct(String),
    /// Valor de aposta inválido
    InvalidBetAmount(String),
    /// Aumento menor que o mínimo
    RaiseTooSmall(String),
    /// Stack insuficiente
    InsufficientStack(String),
    /// Ação inválida para a fase atual
    InvalidActionForPhase(String),
    /// Mão já terminou
    HandAlreadyFinished,
    /// Mão não iniciada
    HandNotStarted,
    /// Menos de 2 jogadores
    NotEnoughPlayers,
}

impl std::fmt::Display for GameLoopError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            GameLoopError::PlayerNotFound(id) => write!(f, "Jogador não encontrado: {id}"),
            GameLoopError::NotYourTurn(id) => write!(f, "Não é a vez de {id}"),
            GameLoopError::PlayerCannotAct(id) => write!(f, "{id} não pode agir"),
            GameLoopError::InvalidBetAmount(msg) => write!(f, "Valor de aposta inválido: {msg}"),
            GameLoopError::RaiseTooSmall(msg) => write!(f, "Aumento menor que o mínimo: {msg}"),
            GameLoopError::InsufficientStack(msg) => write!(f, "Stack insuficiente: {msg}"),
            GameLoopError::InvalidActionForPhase(msg) => write!(f, "Ação inválida: {msg}"),
            GameLoopError::HandAlreadyFinished => write!(f, "A mão já terminou"),
            GameLoopError::HandNotStarted => write!(f, "A mão não foi iniciada"),
            GameLoopError::NotEnoughPlayers => write!(f, "Menos de 2 jogadores"),
        }
    }
}

impl std::error::Error for GameLoopError {}

// ─── Tipos de ação do jogador ───

/// Ação que um jogador pode tomar durante uma rodada de apostas
#[derive(Debug, Clone)]
pub enum PlayerMove {
    /// Abandona a mão
    Fold,
    /// Passa (apenas se ninguém apostou)
    Check,
    /// Iguala a aposta atual
    Call,
    /// Faz uma aposta inicial (quando ninguém apostou)
    /// Faz uma aposta inicial em centavos (quando ninguém apostou)
    Bet(u64),
    /// Aumenta a aposta atual em centavos
    Raise(u64),
    /// Vai all-in com todas as fichas restantes
    AllIn,
    /// Brazilian Pineapple: mantém as três privadas (passo de troca da vez)
    Keep,
    /// Brazilian Pineapple: descarta a privada nesta posição (0 a 2) e recebe outra
    Swap(usize),
    /// Brazilian Pineapple: no river, descarta a privada nesta posição (0 a 2) e
    /// fica com duas. `None` deixa o motor guardar as duas melhores (tempo
    /// esgotado, desconexão e bots sem escolha própria).
    Discard(Option<usize>),
}

// ─── GameLoop principal ───

struct AllInSnapshot {
    phase: GamePhase,
    board: Vec<Card>,
    /// Privadas do jogador no pagamento do all-in. Quem está all-in não troca
    /// mais cartas; a equity usa exatamente as privadas daquele instante.
    hero: Vec<Card>,
    /// Oponentes vivos no pagamento (id e privadas daquele instante). Quem
    /// desiste ainda na rodada de apostas do all-in sai da lista quando a
    /// rodada fecha; depois disso a lista fica fixa.
    opponents: Vec<(String, Vec<Card>)>,
    /// Fechado no fim da rodada de apostas do all-in.
    sealed: bool,
}

/// Máquina de estados que orquestra uma mão completa de Texas Hold'em (em centavos u64)
pub struct GameLoop {
    /// Estado da mão atual
    pub state: HandState,
    /// Configuração da mesa (rake e blinds em centavos)
    pub config: TableConfig,
    /// ID da mão (para hand history)
    pub hand_id: String,
    /// Nome da mesa (para hand history)
    pub table_name: String,
    /// Tipo de jogo (cash ou tournament)
    pub game_type: GameType,
    /// Ante em centavos (opcional)
    pub ante: Option<u64>,
    /// Histórico da mão (construído conforme a mão progride)
    pub history: Option<HandHistory>,
    /// Timestamp de início da mão (ms)
    pub start_timestamp: u64,
    /// Contador de ações (para timestamp relativo no histórico)
    action_counter: u64,
    /// Bet faced/completed by each player on this street. A short all-in can
    /// require another response without reopening that player's raise rights.
    acted_bets: HashMap<String, u64>,
    /// Taken at the first payment; opponents are sealed when that betting round closes.
    all_in_snapshots: HashMap<String, AllInSnapshot>,
    /// Arredondamento aplicado às frações de centavo do rake.
    pub rake_rounding: RakeRounding,
    /// Se true, pula Monte Carlo do loss deflator (stress / bench).
    pub skip_loss_deflator: bool,
    /// Jogadores que nunca recebem cashback do Loss Deflator (bots da casa).
    /// Quando um deles vence, o cashback de quem perdeu sai do pote dele.
    loss_deflator_excluded: HashSet<String>,
    /// Jogador que pagou o Big Blind Ante (dinheiro morto no pote principal).
    big_blind_ante_player_id: Option<String>,
    /// Valor efetivamente pago como Big Blind Ante nesta mão.
    big_blind_ante_amount: u64,
    /// Destino de cada carta tirada do topo do baralho, na ordem em que saiu.
    /// Junto com a semente revelada, deixa o jogador conferir a distribuição.
    deal_log: Vec<DealTarget>,
}

/// Para onde foi uma carta tirada do topo do baralho.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DealTarget {
    /// Carta fechada inicial do jogador.
    Hole(String),
    /// Carta queimada antes de abrir a mesa.
    Burn,
    /// Carta comunitária.
    Board,
    /// Carta recebida na troca do Brazilian Pineapple.
    Draw(String),
}

impl DealTarget {
    /// Código curto e público: `h:<id>`, `b`, `c` ou `d:<id>`.
    pub fn code(&self) -> String {
        match self {
            DealTarget::Hole(id) => format!("h:{id}"),
            DealTarget::Burn => "b".to_string(),
            DealTarget::Board => "c".to_string(),
            DealTarget::Draw(id) => format!("d:{id}"),
        }
    }
}

impl GameLoop {
    /// Cria um novo GameLoop com a configuração da mesa em centavos
    pub fn new(
        config: TableConfig,
        hand_id: String,
        table_name: String,
        game_type: GameType,
    ) -> Self {
        Self {
            state: HandState {
                players: Vec::new(),
                dealer_index: 0,
                community_cards: Vec::new(),
                phase: GamePhase::Preflop,
                deck: Vec::new(),
                burn_pile: Vec::new(),
                current_bet_to_match: 0,
                min_raise: config.big_blind,
                active_player_index: 0,
                small_blind: config.effective_small_blind(),
                big_blind: config.big_blind,
                is_finished: false,
                drawing: false,
                discarding: false,
                discard_pile: Vec::new(),
            },
            config,
            hand_id,
            table_name,
            game_type,
            ante: None,
            history: None,
            start_timestamp: now_timestamp_ms(),
            action_counter: 0,
            acted_bets: HashMap::new(),
            all_in_snapshots: HashMap::new(),
            rake_rounding: RakeRounding::HalfToEven,
            skip_loss_deflator: false,
            loss_deflator_excluded: HashSet::new(),
            big_blind_ante_player_id: None,
            big_blind_ante_amount: 0,
            deal_log: Vec::new(),
        }
    }

    /// Define o ante legado. O Brazilian Pineapple não tem ante (só blinds),
    /// em cash e em torneio.
    pub fn with_ante(mut self, ante: u64) -> Self {
        self.ante = Some(ante);
        self
    }

    /// Ante nominal da modalidade/nível; nunca faz parte do call.
    pub fn nominal_ante(&self) -> u64 {
        if self.config.poker_variant == crate::types::PokerVariant::PineappleDraw {
            0
        } else {
            self.ante.unwrap_or(0)
        }
    }

    pub fn ante_paid(&self) -> u64 {
        self.big_blind_ante_amount
    }

    /// Pagador designado, mesmo quando o saldo não permite pagar o ante.
    pub fn ante_player_id(&self) -> Option<&str> {
        self.big_blind_ante_player_id.as_deref()
    }

    /// Potes elegíveis depois de um call hipotético, com o ante morto uma única vez.
    pub fn eligible_pot_after_call(&self, player_id: &str, payment: u64) -> u64 {
        let mut players = self.players_for_pots();
        if let Some(player) = players.iter_mut().find(|p| p.id == player_id) {
            player.total_bet = player.total_bet.saturating_add(payment);
        }
        self.pots_with_big_blind_ante(&players)
            .iter()
            .filter(|pot| pot.is_eligible(player_id))
            .map(|pot| pot.amount)
            .sum()
    }
    /// Define explicitamente a política de arredondamento do rake.
    pub fn with_rake_rounding(mut self, rounding: RakeRounding) -> Self {
        self.rake_rounding = rounding;
        self
    }

    /// Tira estes jogadores do cashback do Loss Deflator (bots da casa).
    pub fn exclude_from_loss_deflator<I: IntoIterator<Item = String>>(&mut self, ids: I) {
        self.loss_deflator_excluded.extend(ids);
    }

    pub fn with_skip_loss_deflator(mut self, skip: bool) -> Self {
        self.skip_loss_deflator = skip;
        self
    }

    /// Contribuições vivas usadas para definir elegibilidade nos potes.
    /// O Big Blind Ante é dinheiro morto: entra no pote principal, mas não
    /// aumenta a faixa de side pots à qual o pagador tem direito.
    fn players_for_pots(&self) -> Vec<PlayerForPots> {
        self.state
            .players
            .iter()
            .map(|player| {
                let dead_ante = self
                    .big_blind_ante_player_id
                    .as_deref()
                    .filter(|player_id| *player_id == player.id)
                    .map(|_| self.big_blind_ante_amount)
                    .unwrap_or(0);
                PlayerForPots {
                    id: player.id.clone(),
                    total_bet: player.total_bet.saturating_sub(dead_ante),
                    has_folded: player.has_folded,
                    cards: player.hole_cards.clone(),
                }
            })
            .collect()
    }

    fn pots_with_big_blind_ante(&self, players: &[PlayerForPots]) -> Vec<Pot> {
        let mut pots = side_pots::calculate_side_pots(players);
        if self.big_blind_ante_amount == 0 {
            return pots;
        }

        if let Some(main_pot) = pots.first_mut() {
            main_pot.amount = main_pot.amount.saturating_add(self.big_blind_ante_amount);
        } else {
            let eligible_players = players
                .iter()
                .filter(|player| !player.has_folded)
                .map(|player| player.id.clone())
                .collect();
            pots.push(Pot {
                amount: self.big_blind_ante_amount,
                eligible_players,
            });
        }
        pots
    }

    /// Adiciona um jogador à mão (antes de iniciar) com stack em centavos
    pub fn add_player(&mut self, id: String, stack: u64) {
        let seat_index = self.state.players.len();
        self.state
            .players
            .push(PlayerState::new(id, stack, seat_index));
    }

    /// Define quem é o dealer (botão)
    pub fn set_dealer(&mut self, dealer_index: usize) {
        self.state.dealer_index = dealer_index;
    }

    /// Destino de cada carta já tirada do baralho, na ordem em que saiu.
    pub fn deal_log(&self) -> &[DealTarget] {
        &self.deal_log
    }

    /// Inicia a mão: coleta blinds, distribui hole cards, define primeira ação
    pub fn start_hand(&mut self) -> Result<(), GameLoopError> {
        let full_deck = if self.config.poker_variant.uses_short_deck() {
            create_short_deck()
        } else {
            create_deck()
        };
        self.start_hand_with_deck(shuffle_deck(&full_deck))
    }

    /// Inicia uma distribuição reproduzível para estudo/replay. O baralho deve
    /// conter exatamente todas as cartas da variante, sem duplicatas. Mesas
    /// operacionais continuam chamando start_hand(), que usa CSPRNG.
    pub fn start_hand_with_deck(&mut self, deck: Vec<Card>) -> Result<(), GameLoopError> {
        if self.state.players.len() < 2 {
            return Err(GameLoopError::NotEnoughPlayers);
        }
        if self
            .state
            .players
            .iter()
            .try_fold(0u64, |sum, p| sum.checked_add(p.stack))
            .is_none()
        {
            return Err(GameLoopError::InvalidBetAmount(
                "Total de fichas excede u64".into(),
            ));
        }
        if self.state.is_finished {
            return Err(GameLoopError::HandAlreadyFinished);
        }

        if self.history.is_some() {
            return Err(GameLoopError::InvalidActionForPhase(
                "A mão já foi iniciada".to_string(),
            ));
        }
        let full_deck = if self.config.poker_variant.uses_short_deck() {
            create_short_deck()
        } else {
            create_deck()
        };
        if deck.len() != full_deck.len()
            || full_deck
                .iter()
                .any(|card| deck.iter().filter(|c| *c == card).count() != 1)
        {
            return Err(GameLoopError::InvalidActionForPhase(
                "Baralho de estudo inválido para a modalidade".to_string(),
            ));
        }
        self.state.deck = deck;

        let sb_index = self.small_blind_index();
        let bb_index = self.big_blind_index();
        // O Brazilian Pineapple entra aqui só para ignorar o ante legado: o
        // ante nominal dele é zero, então nenhum ante é cobrado.
        let no_ante = self.config.poker_variant == crate::types::PokerVariant::PineappleDraw;
        let uses_big_blind_ante = self.game_type == GameType::Tournament || no_ante;
        let nominal_ante = self.nominal_ante();

        self.big_blind_ante_player_id = (uses_big_blind_ante && nominal_ante > 0)
            .then(|| self.state.players[bb_index].id.clone());
        self.big_blind_ante_amount = 0;

        // 2. Outras modalidades cash mantêm o ante individual legado. Torneios usam BBA.
        if !uses_big_blind_ante {
            if let Some(ante) = self.ante {
                if ante > 0 {
                    for player in &mut self.state.players {
                        let ante_amount = ante.min(player.stack);
                        player.stack -= ante_amount;
                        player.total_bet += ante_amount;
                    }
                }
            }
        }

        // 3. Coletar blinds. No torneio, o Big Blind sempre tem prioridade sobre o ante.
        let sb_amount = self
            .state
            .small_blind
            .min(self.state.players[sb_index].stack);
        self.state.players[sb_index].stack -= sb_amount;
        self.state.players[sb_index].current_bet = sb_amount;
        self.state.players[sb_index].total_bet += sb_amount;

        let bb_amount = self.state.big_blind.min(self.state.players[bb_index].stack);
        self.state.players[bb_index].stack -= bb_amount;
        self.state.players[bb_index].current_bet = bb_amount;
        self.state.players[bb_index].total_bet += bb_amount;

        // 4. Big Blind Ante: só é cobrado se o Big Blind foi pago por inteiro.
        // O saldo restante pode pagar o ante total ou parcialmente. Esse valor é
        // dinheiro morto no pote principal e não aumenta o limite de elegibilidade
        // do jogador nos side pots.
        if uses_big_blind_ante && bb_amount == self.state.big_blind {
            if let Some(ante) = Some(nominal_ante).filter(|ante| *ante > 0) {
                let ante_amount = ante.min(self.state.players[bb_index].stack);
                if ante_amount > 0 {
                    let bb_player = &mut self.state.players[bb_index];
                    bb_player.stack -= ante_amount;
                    bb_player.total_bet += ante_amount;
                    self.big_blind_ante_player_id = Some(bb_player.id.clone());
                    self.big_blind_ante_amount = ante_amount;
                }
            }
        }

        // Verificar all-in por ante, blinds ou stack inicial zerado.
        for player in &mut self.state.players {
            if player.stack == 0 {
                player.is_all_in = true;
                if player.all_in_phase.is_none() {
                    player.all_in_phase = Some(GamePhase::Preflop);
                }
            }
        }

        // 4. Distribuir hole cards iniciais (2 Hold'em · 3 Brazilian Pineapple · 4 Omaha)
        let hole_n = self.config.poker_variant.hole_card_count();
        for _ in 0..hole_n {
            for player in &mut self.state.players {
                let (cards, remaining) = deal_cards(&self.state.deck, 1);
                player.hole_cards.extend(cards);
                self.state.deck = remaining;
                self.deal_log.push(DealTarget::Hole(player.id.clone()));
            }
        }

        // 5. Definir aposta a igualar = big blind
        self.state.current_bet_to_match = self.state.big_blind;
        self.state.min_raise = self.state.big_blind;

        // 6. Primeiro a agir = UTG (após o big blind)
        // Heads-up: o dealer (SB) age primeiro pré-flop
        if self.state.players.len() == 2 {
            self.state.active_player_index = sb_index;
        } else {
            self.state.active_player_index = self.next_player_after(bb_index);
        }
        // A blind can consume the entire stack. Never ask that player to act;
        // if everyone is all-in the caller uses run_out_stalled_hand().
        if !self.state.players[self.state.active_player_index].can_act() {
            self.advance_to_next_player();
        }

        // 7. Inicializar hand history
        let players_ids: Vec<String> = self.state.players.iter().map(|p| p.id.clone()).collect();
        let starting_stacks: HashMap<String, u64> = self
            .state
            .players
            .iter()
            .map(|p| (p.id.clone(), p.stack + p.total_bet))
            .collect();

        let history_config = HistoryTableConfig {
            table_name: self.table_name.clone(),
            small_blind: self.state.small_blind,
            big_blind: self.state.big_blind,
            ante: (nominal_ante > 0)
                .then_some(nominal_ante)
                .or(self.ante)
                .filter(|_| !no_ante),
            max_players: 9,
            game_type: self.game_type,
        };

        let mut history = hand_history::create_hand_history(
            self.hand_id.clone(),
            history_config,
            players_ids,
            starting_stacks,
        );
        history.betting_rule_version = Some(self.betting_structure().into());

        // Registrar blinds no histórico
        let sb_id = self.state.players[sb_index].id.clone();
        let bb_id = self.state.players[bb_index].id.clone();
        self.record_history_action(&mut history, &sb_id, Action::Call, sb_amount);
        self.record_history_action(&mut history, &bb_id, Action::Raise, bb_amount);

        self.history = Some(history);
        self.capture_paid_all_ins();

        Ok(())
    }

    /// Record the all-in when it is first covered (including a shorter all-in
    /// payment): board, hero cards and every live opponent at that instant.
    /// The opponent list is sealed when the betting round closes.
    fn capture_paid_all_ins(&mut self) {
        for hero in &self.state.players {
            if !hero.is_all_in
                || hero.has_folded
                || hero.total_bet == 0
                || self.all_in_snapshots.contains_key(&hero.id)
            {
                continue;
            }
            let paid = self.state.players.iter().any(|other| {
                other.id != hero.id
                    && other.is_in_hand()
                    && other.total_bet > 0
                    && (other.total_bet >= hero.total_bet || other.is_all_in)
            });
            if paid {
                self.all_in_snapshots.insert(
                    hero.id.clone(),
                    AllInSnapshot {
                        phase: self.state.phase,
                        board: self.state.community_cards.clone(),
                        hero: hero.hole_cards.clone(),
                        opponents: self
                            .state
                            .players
                            .iter()
                            .filter(|other| other.id != hero.id && other.is_in_hand())
                            .map(|other| (other.id.clone(), other.hole_cards.clone()))
                            .collect(),
                        sealed: false,
                    },
                );
            }
        }
    }

    /// Whether the action has reopened for this player, including cumulative
    /// short all-ins. Checking an unopened street does not forfeit a later raise.
    pub fn can_raise(&self, player_id: &str) -> bool {
        self.acted_bets.get(player_id).is_none_or(|last| {
            (*last == 0 && self.state.current_bet_to_match > 0)
                || self.state.current_bet_to_match.saturating_sub(*last) >= self.state.min_raise
        })
    }

    pub fn betting_structure(&self) -> &'static str {
        if self.config.poker_variant == crate::types::PokerVariant::PineappleDraw {
            self.config.pineapple_rule.as_str()
        } else {
            "no_limit_v1"
        }
    }

    fn wager_bounds(&self, player: &PlayerState) -> (u64, u64) {
        let st = &self.state;
        let stack_total = player.current_bet.saturating_add(player.stack);
        let minimum = st.current_bet_to_match.saturating_add(st.min_raise);
        // Da v4 à v6 do Brazilian Pineapple, o aumento é limitado ao pote; a v7 é No Limit.
        let maximum = if self.config.poker_variant == crate::types::PokerVariant::PineappleDraw
            && self.config.pineapple_rule.pot_limited()
        {
            // total_bet already includes the current street and antes once.
            player
                .current_bet
                .saturating_add(st.current_bet_to_match.saturating_sub(player.current_bet))
                .saturating_add(st.total_pot())
                .min(stack_total)
        } else {
            stack_total
        };
        (minimum, maximum)
    }

    pub fn legal_actions(&self, player_id: &str) -> LegalActions {
        let mut legal = LegalActions::default();
        let Some(p) = self.state.active_player().filter(|p| p.id == player_id) else {
            return legal;
        };
        if self.history.is_none() || self.state.is_finished || !p.can_act() {
            return legal;
        }
        if self.state.drawing || self.state.discarding {
            // Primeiro passo da vez: manter ou trocar uma carta (flop, turn e
            // river); no river, em seguida, descartar uma. Desistir sem trocar
            // também vale.
            // A aposta vem depois; `call_amount` só informa quanto há a pagar.
            // Na v6 a troca e o descarte são rodadas sem aposta a pagar: não há desistência.
            let fold = !self.config.pineapple_rule.draw_rounds();
            legal.available_actions = if self.state.drawing {
                vec!["keep".into(), "swap".into()]
            } else {
                vec!["discard".into()]
            };
            if fold {
                legal.available_actions.push("fold".into());
            }
            legal.call_amount = self
                .state
                .current_bet_to_match
                .saturating_sub(p.current_bet)
                .min(p.stack);
            return legal;
        }
        if p.stack == 0 {
            return legal;
        }
        let to_call = self
            .state
            .current_bet_to_match
            .saturating_sub(p.current_bet);
        legal.available_actions.push("fold".into());
        legal
            .available_actions
            .push(if to_call == 0 { "check" } else { "call" }.into());
        legal.call_amount = to_call.min(p.stack);
        let (minimum, maximum) = self.wager_bounds(p);
        let can_raise = self.can_raise(player_id);
        if can_raise && maximum >= minimum && maximum > self.state.current_bet_to_match {
            legal.available_actions.push(
                if self.state.current_bet_to_match == 0 {
                    "bet"
                } else {
                    "raise"
                }
                .into(),
            );
            legal.minimum_wager = minimum;
            legal.maximum_wager = maximum;
        }
        let all_in = p.current_bet.saturating_add(p.stack);
        if all_in <= self.state.current_bet_to_match || (can_raise && all_in <= maximum) {
            legal.available_actions.push("allin".into());
        }
        legal
    }

    /// Processa a ação de um jogador
    pub fn player_action(
        &mut self,
        player_id: &str,
        move_type: PlayerMove,
    ) -> Result<(), GameLoopError> {
        let result = self.apply_player_action(player_id, move_type);
        self.refresh_draw_step();
        result
    }

    fn apply_player_action(
        &mut self,
        player_id: &str,
        move_type: PlayerMove,
    ) -> Result<(), GameLoopError> {
        if self.state.is_finished {
            return Err(GameLoopError::HandAlreadyFinished);
        }

        if self.history.is_none() {
            return Err(GameLoopError::HandNotStarted);
        }

        // Validar que é a vez do jogador
        let active_idx = self.state.active_player_index;
        if self.state.players[active_idx].id != player_id {
            return Err(GameLoopError::NotYourTurn(player_id.to_string()));
        }

        let player = &self.state.players[active_idx];
        if !player.can_act() {
            return Err(GameLoopError::PlayerCannotAct(player_id.to_string()));
        }

        // Brazilian Pineapple: o primeiro passo da vez é trocar (flop, turn e
        // river); no river, o segundo é descartar. Desistir sem trocar vale.
        // Na v6 a desistência espera a rodada de apostas, e depois de trocar ou
        // descartar a vez passa ao próximo da rodada de cartas.
        let rounds = self.config.pineapple_rule.draw_rounds();
        if (self.state.drawing || self.state.discarding)
            && (rounds || !matches!(move_type, PlayerMove::Fold))
        {
            let result = if self.state.drawing {
                self.player_draw(active_idx, move_type)
            } else {
                self.player_discard(active_idx, move_type)
            };
            if result.is_ok() && rounds {
                self.next_in_draw_round();
            }
            return result;
        }
        if matches!(
            move_type,
            PlayerMove::Keep | PlayerMove::Swap(_) | PlayerMove::Discard(_)
        ) {
            return Err(GameLoopError::InvalidActionForPhase(
                "Troca e descarte só na primeira vez que você age no flop, no turn e no river"
                    .into(),
            ));
        }

        let current_bet_to_match = self.state.current_bet_to_match;
        let player_current = self.state.players[active_idx].current_bet;
        let to_call = current_bet_to_match.saturating_sub(player_current);

        let increases_bet = match move_type {
            PlayerMove::Bet(_) | PlayerMove::Raise(_) => true,
            PlayerMove::AllIn => player_current.saturating_add(player.stack) > current_bet_to_match,
            _ => false,
        };
        if increases_bet && !self.can_raise(player_id) {
            return Err(GameLoopError::InvalidActionForPhase(
                "All-in menor que o aumento completo não reabre a ação".into(),
            ));
        }

        if self.config.poker_variant == crate::types::PokerVariant::PineappleDraw {
            let legal = self.legal_actions(player_id);
            let valid = match move_type {
                PlayerMove::Fold => legal.allows("fold"),
                PlayerMove::Check => legal.allows("check"),
                PlayerMove::Call => legal.allows("call"),
                PlayerMove::AllIn => legal.allows("allin"),
                PlayerMove::Bet(n) | PlayerMove::Raise(n) => {
                    let action = if matches!(move_type, PlayerMove::Bet(_)) {
                        "bet"
                    } else {
                        "raise"
                    };
                    legal.allows(action) && n >= legal.minimum_wager && n <= legal.maximum_wager
                }
                PlayerMove::Keep | PlayerMove::Swap(_) | PlayerMove::Discard(_) => false,
            };
            if !valid {
                return Err(GameLoopError::InvalidBetAmount(
                    "Ação fora dos limites do Brazilian Pineapple".into(),
                ));
            }
        }

        match move_type {
            PlayerMove::Fold => {
                self.state.players[active_idx].has_folded = true;
                self.state.players[active_idx].has_acted = true;
                self.record_history_action_id(active_idx, Action::Fold, 0);
                // Se apenas 1 jogador (ou menos) ainda está na mão, a mão termina
                if self.state.players_in_hand_count() <= 1 {
                    self.state.is_finished = true;
                    return Ok(());
                }
            }
            PlayerMove::Check => {
                if to_call > 0 {
                    return Err(GameLoopError::InvalidActionForPhase(
                        "Check não permitido quando há aposta a igualar".to_string(),
                    ));
                }
                self.state.players[active_idx].has_acted = true;
                self.record_history_action_id(active_idx, Action::Check, 0);
            }
            PlayerMove::Call => {
                if to_call == 0 {
                    return Err(GameLoopError::InvalidActionForPhase(
                        "Call não permitido quando não há aposta a igualar".to_string(),
                    ));
                }
                let call_amount = to_call.min(self.state.players[active_idx].stack);
                self.state.players[active_idx].stack -= call_amount;
                self.state.players[active_idx].current_bet += call_amount;
                self.state.players[active_idx].total_bet += call_amount;
                if self.state.players[active_idx].stack == 0 {
                    self.mark_player_all_in(active_idx);
                }
                self.state.players[active_idx].has_acted = true;
                self.record_history_action_id(active_idx, Action::Call, call_amount);
            }
            PlayerMove::Bet(amount) => {
                if current_bet_to_match > 0 {
                    return Err(GameLoopError::InvalidActionForPhase(
                        "Bet não permitido quando há aposta — use Raise".to_string(),
                    ));
                }
                if amount == 0 {
                    return Err(GameLoopError::InvalidBetAmount(
                        "Aposta deve ser positiva".to_string(),
                    ));
                }
                if amount < self.state.min_raise {
                    return Err(GameLoopError::RaiseTooSmall(format!(
                        "Aposta mínima: {}",
                        self.state.min_raise
                    )));
                }
                if amount > self.state.players[active_idx].stack {
                    return Err(GameLoopError::InsufficientStack(player_id.to_string()));
                }
                self.state.players[active_idx].stack -= amount;
                self.state.players[active_idx].current_bet = amount;
                self.state.players[active_idx].total_bet += amount;
                self.state.current_bet_to_match = amount;
                self.state.min_raise = amount;
                if self.state.players[active_idx].stack == 0 {
                    self.mark_player_all_in(active_idx);
                }
                // Resetar has_acted dos outros jogadores (nova rodada de apostas)
                self.reset_other_players_acted(active_idx);
                self.state.players[active_idx].has_acted = true;
                self.record_history_action_id(active_idx, Action::Bet, amount);
            }
            PlayerMove::Raise(amount) => {
                if current_bet_to_match == 0 {
                    return Err(GameLoopError::InvalidActionForPhase(
                        "Raise não permitido quando não há aposta — use Bet".to_string(),
                    ));
                }
                let raise_increment = amount.saturating_sub(current_bet_to_match);
                if raise_increment < self.state.min_raise {
                    return Err(GameLoopError::RaiseTooSmall(format!(
                        "Aumento mínimo: {} (raise de {})",
                        self.state.min_raise, raise_increment
                    )));
                }
                let total_needed = amount.saturating_sub(player_current);
                if total_needed > self.state.players[active_idx].stack {
                    // All-in raise (menor que o mínimo, mas válido se all-in)
                    let all_in_amount = player_current + self.state.players[active_idx].stack;
                    self.state.players[active_idx].stack = 0;
                    self.state.players[active_idx].current_bet = all_in_amount;
                    self.state.players[active_idx].total_bet += all_in_amount - player_current;
                    self.mark_player_all_in(active_idx);
                    if all_in_amount > current_bet_to_match {
                        let actual_increment = all_in_amount - current_bet_to_match;
                        if actual_increment >= self.state.min_raise {
                            self.state.min_raise = actual_increment;
                        }
                        self.state.current_bet_to_match = all_in_amount;
                        self.reset_other_players_acted(active_idx);
                    }
                    self.record_history_action_id(active_idx, Action::AllIn, all_in_amount);
                } else {
                    self.state.players[active_idx].stack -= total_needed;
                    self.state.players[active_idx].current_bet = amount;
                    self.state.players[active_idx].total_bet += total_needed;
                    self.state.current_bet_to_match = amount;
                    self.state.min_raise = raise_increment;
                    if self.state.players[active_idx].stack == 0 {
                        self.mark_player_all_in(active_idx);
                    }
                    self.reset_other_players_acted(active_idx);
                    self.record_history_action_id(active_idx, Action::Raise, amount);
                }
                self.state.players[active_idx].has_acted = true;
            }
            PlayerMove::AllIn => {
                let all_in_amount = self.state.players[active_idx].stack;
                let new_total_bet = player_current + all_in_amount;
                self.state.players[active_idx].stack = 0;
                self.state.players[active_idx].current_bet = new_total_bet;
                self.state.players[active_idx].total_bet += all_in_amount;
                self.mark_player_all_in(active_idx);
                self.state.players[active_idx].has_acted = true;

                if new_total_bet > current_bet_to_match {
                    let raise_increment = new_total_bet - current_bet_to_match;
                    if raise_increment >= self.state.min_raise {
                        self.state.min_raise = raise_increment;
                    }
                    self.state.current_bet_to_match = new_total_bet;
                    self.reset_other_players_acted(active_idx);
                }
                self.record_history_action_id(active_idx, Action::AllIn, all_in_amount);
            }
            PlayerMove::Keep | PlayerMove::Swap(_) | PlayerMove::Discard(_) => {
                unreachable!("trocas e descarte tratados acima")
            }
        }

        self.capture_paid_all_ins();
        self.acted_bets
            .insert(player_id.to_string(), self.state.current_bet_to_match);

        // Verificar se a rodada de apostas terminou
        if self.is_betting_round_complete() {
            // Se só sobrou 1 jogador, a mão termina
            if self.state.players_in_hand_count() <= 1 {
                self.state.is_finished = true;
            } else {
                // Avançar para a próxima fase
                self.advance_phase()?;
            }
        } else {
            // Passar a vez para o próximo jogador ativo
            self.advance_to_next_player();
        }

        Ok(())
    }

    /// Brazilian Pineapple: processa manter ou trocar, antes da aposta da vez.
    fn player_draw(&mut self, idx: usize, move_type: PlayerMove) -> Result<(), GameLoopError> {
        match move_type {
            PlayerMove::Keep => {
                self.state.players[idx].draw_count = Some(0);
                self.record_history_action_id(idx, Action::Keep, 0);
            }
            PlayerMove::Swap(position) => {
                if position >= self.state.players[idx].hole_cards.len() {
                    return Err(GameLoopError::InvalidActionForPhase(
                        "Escolha uma das suas cartas para trocar".into(),
                    ));
                }
                if self.state.deck.is_empty() {
                    return Err(GameLoopError::InvalidActionForPhase(
                        "Baralho sem cartas para a troca".into(),
                    ));
                }
                let (cards, remaining) = deal_cards(&self.state.deck, 1);
                self.state.deck = remaining;
                self.deal_log
                    .push(DealTarget::Draw(self.state.players[idx].id.clone()));
                let received = cards[0];
                let discarded =
                    std::mem::replace(&mut self.state.players[idx].hole_cards[position], received);
                self.state.discard_pile.push(discarded);
                self.state.players[idx].draw_count = Some(1);
                self.record_history_action_id(idx, Action::Swap, 0);
                let record = DrawRecord {
                    player_id: self.state.players[idx].id.clone(),
                    phase: self.state.phase,
                    position: position as u8,
                    discarded,
                    received: Some(received),
                };
                if let Some(history) = &mut self.history {
                    history.draws.push(record);
                }
            }
            _ => {
                return Err(GameLoopError::InvalidActionForPhase(
                    "Antes de apostar, mantenha as três cartas ou troque uma".into(),
                ));
            }
        }
        // A vez continua com o mesmo jogador, agora nas apostas.
        Ok(())
    }

    /// Brazilian Pineapple: o jogador da vez ainda não trocou nesta street
    /// (`draw_count` vazio) ou, na street do descarte (river na v4, turn na v5),
    /// já trocou mas ainda tem três cartas. Só vale na primeira vez que ele age;
    /// se a vez volta por aumento, ele só aposta. All-in não age, logo não troca.
    fn refresh_draw_step(&mut self) {
        let step = (self.config.poker_variant.has_draw_rounds()
            && self.history.is_some()
            && !self.state.is_finished)
            .then(|| self.state.active_player())
            .flatten()
            .filter(|p| p.can_act() && p.hole_cards.len() == 3)
            .map(|p| p.draw_count.is_none());
        let rule = self.config.pineapple_rule;
        self.state.drawing = rule.draws_on(self.state.phase) && step == Some(true);
        self.state.discarding = self.state.phase == rule.discard_phase() && step == Some(false);
    }

    /// Brazilian Pineapple v6: depois de uma troca ou de um descarte, a vez passa
    /// a quem ainda não trocou, na ordem da mesa; terminada a troca, na street do
    /// descarte (turn), a quem ainda tem três cartas, a partir do primeiro a agir;
    /// terminadas as rodadas de cartas, as apostas começam pelo primeiro a agir.
    fn next_in_draw_round(&mut self) {
        let n = self.state.players.len();
        let phase = self.state.phase;
        let rule = self.config.pineapple_rule;
        let pending = |p: &PlayerState| p.can_act() && p.hole_cards.len() == 3;
        let current = self.state.active_player_index;
        let needs_swap = (1..=n).map(|k| (current + k) % n).find(|&i| {
            rule.draws_on(phase)
                && pending(&self.state.players[i])
                && self.state.players[i].draw_count.is_none()
        });
        if let Some(i) = needs_swap {
            self.state.active_player_index = i;
            return;
        }
        self.set_first_to_act_postflop();
        if phase == rule.discard_phase() {
            let first = self.state.active_player_index;
            if let Some(i) = (0..n)
                .map(|k| (first + k) % n)
                .find(|&i| pending(&self.state.players[i]))
            {
                self.state.active_player_index = i;
            }
        }
    }

    /// Recolhe as apostas da rodada que fechou e zera os direitos de aumento.
    /// Loss Deflator em mesa cheia: contam como oponentes do all-in só os que
    /// ainda estavam na mão no fim da rodada de apostas em que ele foi pago.
    /// Folds de rodadas seguintes não mexem mais na lista.
    fn seal_all_in_snapshots(&mut self) {
        let players = &self.state.players;
        for snapshot in self.all_in_snapshots.values_mut() {
            if snapshot.sealed {
                continue;
            }
            snapshot
                .opponents
                .retain(|(id, _)| players.iter().any(|p| p.id == *id && p.is_in_hand()));
            snapshot.sealed = true;
        }
    }

    fn close_betting_round(&mut self) {
        self.seal_all_in_snapshots();
        self.acted_bets.clear();
        for player in &mut self.state.players {
            player.reset_round_bet();
        }
        self.state.current_bet_to_match = 0;
        self.state.min_raise = self.state.big_blind;
    }

    /// Brazilian Pineapple: nova street pós-flop. Todos voltam a poder trocar
    /// na primeira vez que agirem (na street do descarte, e depois descartar);
    /// quem está all-in não age e, na street do descarte, o sistema descarta
    /// por ele ([`pineapple_draw_auto_discard`]).
    fn open_draw_street(&mut self) {
        let discard_street = self.state.phase == self.config.pineapple_rule.discard_phase();
        for i in 0..self.state.players.len() {
            self.state.players[i].draw_count = None;
            if discard_street
                && self.state.players[i].is_in_hand()
                && self.state.players[i].is_all_in
            {
                self.discard_card(i, None);
            }
        }
    }

    /// Brazilian Pineapple: processa o descarte aberto (river na v4, turn na
    /// v5), depois da troca e antes da aposta.
    fn player_discard(&mut self, idx: usize, move_type: PlayerMove) -> Result<(), GameLoopError> {
        let PlayerMove::Discard(choice) = move_type else {
            return Err(GameLoopError::InvalidActionForPhase(
                "Depois da troca, descarte uma das suas três cartas antes de apostar".into(),
            ));
        };
        if choice.is_some_and(|position| position >= self.state.players[idx].hole_cards.len()) {
            return Err(GameLoopError::InvalidActionForPhase(
                "Escolha uma das suas cartas para descartar".into(),
            ));
        }
        self.discard_card(idx, choice);
        self.record_history_action_id(idx, Action::Discard, 0);
        // A vez continua com o mesmo jogador, agora nas apostas.
        Ok(())
    }

    /// Tira uma privada da mão de quem tem três. `None` usa o descarte
    /// automático ([`pineapple_draw_auto_discard`]): com a mesa completa, as duas
    /// melhores; com 4 cartas (v5), a melhor média sobre os rivers possíveis.
    /// `draw_count` continua contando só as trocas da street.
    fn discard_card(&mut self, idx: usize, choice: Option<usize>) {
        let player = &self.state.players[idx];
        if player.hole_cards.len() != 3 {
            return;
        }
        let Some(position) = choice.or_else(|| {
            pineapple_draw_auto_discard(&player.hole_cards, &self.state.community_cards)
        }) else {
            return;
        };
        let phase = self.state.phase;
        let player = &mut self.state.players[idx];
        let discarded = player.hole_cards.remove(position);
        player.river_discard = Some(discarded);
        let record = DrawRecord {
            player_id: player.id.clone(),
            phase,
            position: position as u8,
            discarded,
            received: None,
        };
        self.state.discard_pile.push(discarded);
        if let Some(history) = &mut self.history {
            history.draws.push(record);
        }
    }

    /// Brazilian Pineapple v5: antes de abrir o river, ninguém segue com três
    /// privadas. Quem não chegou a agir no turn (apostas fechadas, all-in) fica
    /// com o descarte automático, decidido sem conhecer o river.
    fn settle_turn_discards(&mut self) {
        if !self.config.poker_variant.has_draw_rounds()
            || self.config.pineapple_rule.discard_phase() != GamePhase::Turn
            || self.state.community_cards.len() != 4
        {
            return;
        }
        for i in 0..self.state.players.len() {
            if self.state.players[i].is_in_hand() {
                self.discard_card(i, None);
            }
        }
    }

    /// Brazilian Pineapple: no showdown todos têm duas privadas. Quem chegou
    /// com três (mesa completada sem rodada de descarte) fica com as melhores.
    fn settle_pending_discards(&mut self) {
        if !self.config.poker_variant.has_draw_rounds() || self.state.community_cards.len() < 5 {
            return;
        }
        for i in 0..self.state.players.len() {
            if self.state.players[i].is_in_hand() {
                self.discard_card(i, None);
            }
        }
    }

    /// Avança para a próxima fase do jogo (flop, turn, river, showdown)
    pub fn advance_phase(&mut self) -> Result<(), GameLoopError> {
        // Resetar apostas e direitos de aumento da rodada.
        self.close_betting_round();

        let next_phase = self
            .state
            .phase
            .next()
            .ok_or(GameLoopError::InvalidActionForPhase(
                "Já está em showdown".to_string(),
            ))?;

        match next_phase {
            GamePhase::Flop => {
                // Burn 1, deal 3
                let (burn, d1) = deal_cards(&self.state.deck, 1);
                self.deal_log.push(DealTarget::Burn);
                self.state.burn_pile.extend(burn);
                self.state.deck = d1;
                let (flop, d2) = deal_cards(&self.state.deck, 3);
                self.deal_log
                    .extend(std::iter::repeat_n(DealTarget::Board, 3));
                self.state.community_cards.extend(flop.clone());
                self.state.deck = d2;
                if let Some(h) = &mut self.history {
                    hand_history::set_community_cards(h, GamePhase::Flop, flop);
                }
            }
            GamePhase::Turn => {
                let (burn, d1) = deal_cards(&self.state.deck, 1);
                self.deal_log.push(DealTarget::Burn);
                self.state.burn_pile.extend(burn);
                self.state.deck = d1;
                let (turn_card, d2) = deal_cards(&self.state.deck, 1);
                self.deal_log.push(DealTarget::Board);
                self.state.community_cards.extend(turn_card.clone());
                self.state.deck = d2;
                if let Some(h) = &mut self.history {
                    hand_history::set_community_cards(h, GamePhase::Turn, turn_card);
                }
            }
            GamePhase::River => {
                self.settle_turn_discards();
                let (burn, d1) = deal_cards(&self.state.deck, 1);
                self.deal_log.push(DealTarget::Burn);
                self.state.burn_pile.extend(burn);
                self.state.deck = d1;
                let (river_card, d2) = deal_cards(&self.state.deck, 1);
                self.deal_log.push(DealTarget::Board);
                self.state.community_cards.extend(river_card.clone());
                self.state.deck = d2;
                if let Some(h) = &mut self.history {
                    hand_history::set_community_cards(h, GamePhase::River, river_card);
                }
            }
            GamePhase::Showdown => {
                // No showdown, não há mais apostas
                self.settle_pending_discards();
                self.state.is_finished = true;
            }
            GamePhase::Preflop => {
                return Err(GameLoopError::InvalidActionForPhase(
                    "Não é possível voltar para preflop".to_string(),
                ));
            }
        }

        self.state.phase = next_phase;

        // Se não for showdown, definir primeiro a agir
        if next_phase != GamePhase::Showdown {
            self.set_first_to_act_postflop();
        }

        // Se todos estão all-in ou só sobrou 1 ativo, avançar automaticamente até showdown
        if self.state.active_players_count() <= 1 && !self.state.is_finished {
            // Se há apenas 1 ou 0 jogadores ativos, distribuir as cartas restantes e ir ao showdown
            self.run_out_board()?;
        } else if next_phase != GamePhase::Showdown && self.config.poker_variant.has_draw_rounds() {
            self.open_draw_street();
        }
        self.refresh_draw_step();

        Ok(())
    }

    /// Resolve a mão: calcula side pots, rake, loss deflator, distribui prêmios
    pub fn resolve_hand(&mut self) -> Result<HandResolution, GameLoopError> {
        if !self.state.is_finished {
            return Err(GameLoopError::HandNotStarted);
        }

        let players_in_hand: Vec<&PlayerState> = self
            .state
            .players
            .iter()
            .filter(|p| p.is_in_hand())
            .collect();

        // Se todos foldaram exceto um → vencedor por fold
        if players_in_hand.len() == 1 {
            return self.resolve_fold_win();
        }

        // Showdown: calcular side pots e distribuir
        self.resolve_showdown()
    }

    /// Finaliza o hand history com os resultados da resolução
    pub fn finalize_history(&mut self, resolution: &HandResolution) {
        if let Some(h) = &mut self.history {
            let total_pot = self.state.total_pot();
            hand_history::finalize_hand(
                h,
                resolution.player_results.clone(),
                total_pot,
                resolution.rake,
                resolution.end_phase,
                resolution.end_reason,
            );
            h.loss_deflators = resolution
                .loss_deflators
                .iter()
                .map(|entry| entry.to_audit())
                .collect();
        }
    }

    /// Retorna o hand history finalizado (se disponível)
    pub fn get_history(&self) -> Option<&HandHistory> {
        self.history.as_ref()
    }

    // ─── Métodos internos ───

    /// Índice do small blind (após o dealer)
    fn small_blind_index(&self) -> usize {
        // Heads-up: o dealer é o small blind
        if self.state.players.len() == 2 {
            self.state.dealer_index
        } else {
            self.next_player_after(self.state.dealer_index)
        }
    }

    /// Índice do big blind (após o small blind)
    fn big_blind_index(&self) -> usize {
        self.next_player_after(self.small_blind_index())
    }

    /// Próximo jogador ativo após o índice dado
    fn next_player_after(&self, from: usize) -> usize {
        let n = self.state.players.len();
        (from + 1) % n
    }

    /// Avança o active_player_index para o próximo jogador que pode agir
    fn advance_to_next_player(&mut self) {
        if let Some(next) = self
            .state
            .next_active_player(self.state.active_player_index)
        {
            self.state.active_player_index = next;
        }
    }

    /// Marca o jogador como all-in e preserva a fase exata da primeira ocorrência.
    fn mark_player_all_in(&mut self, player_idx: usize) {
        let phase = self.state.phase;
        let player = &mut self.state.players[player_idx];
        player.is_all_in = true;
        if player.all_in_phase.is_none() {
            player.all_in_phase = Some(phase);
        }
    }

    /// Define o primeiro a agir no pós-flop (primeiro ativo à esquerda do dealer)
    fn set_first_to_act_postflop(&mut self) {
        let start = self.state.dealer_index;
        if let Some(idx) = self.state.next_active_player(start) {
            self.state.active_player_index = idx;
        }
    }

    /// Reseta has_acted de todos os jogadores exceto o atual (nova rodada de apostas)
    fn reset_other_players_acted(&mut self, current_idx: usize) {
        for (i, player) in self.state.players.iter_mut().enumerate() {
            if i != current_idx && player.can_act() {
                player.has_acted = false;
            }
        }
    }

    /// Verifica se a rodada de apostas atual está completa
    fn is_betting_round_complete(&self) -> bool {
        let active_players: Vec<&PlayerState> = self
            .state
            .players
            .iter()
            .filter(|p| p.is_in_hand() && !p.is_all_in)
            .collect();

        // Se não há jogadores ativos, a rodada está completa
        if active_players.is_empty() {
            return true;
        }

        // Todos os jogadores ativos devem ter agido E igualado a aposta
        for player in &active_players {
            if !player.has_acted {
                return false;
            }
            if player.current_bet != self.state.current_bet_to_match {
                return false;
            }
        }

        true
    }

    /// Distribui as cartas comunitárias restantes (quando todos estão all-in)
    fn run_out_board(&mut self) -> Result<(), GameLoopError> {
        self.seal_all_in_snapshots();
        // Sem apostas possíveis também não há trocas nem escolha de descarte.
        self.state.drawing = false;
        self.state.discarding = false;
        // Avançar até showdown distribuindo todas as cartas
        while self.state.phase != GamePhase::Showdown {
            let next = self
                .state
                .phase
                .next()
                .ok_or(GameLoopError::InvalidActionForPhase(
                    "Erro ao avançar para showdown".to_string(),
                ))?;

            match next {
                GamePhase::Flop => {
                    let (burn, d1) = deal_cards(&self.state.deck, 1);
                    self.deal_log.push(DealTarget::Burn);
                    self.state.burn_pile.extend(burn);
                    self.state.deck = d1;
                    let (flop, d2) = deal_cards(&self.state.deck, 3);
                    self.deal_log
                        .extend(std::iter::repeat_n(DealTarget::Board, 3));
                    self.state.community_cards.extend(flop.clone());
                    self.state.deck = d2;
                    if let Some(h) = &mut self.history {
                        hand_history::set_community_cards(h, GamePhase::Flop, flop);
                    }
                }
                GamePhase::Turn => {
                    let (burn, d1) = deal_cards(&self.state.deck, 1);
                    self.deal_log.push(DealTarget::Burn);
                    self.state.burn_pile.extend(burn);
                    self.state.deck = d1;
                    let (turn_card, d2) = deal_cards(&self.state.deck, 1);
                    self.deal_log.push(DealTarget::Board);
                    self.state.community_cards.extend(turn_card.clone());
                    self.state.deck = d2;
                    if let Some(h) = &mut self.history {
                        hand_history::set_community_cards(h, GamePhase::Turn, turn_card);
                    }
                }
                GamePhase::River => {
                    self.settle_turn_discards();
                    let (burn, d1) = deal_cards(&self.state.deck, 1);
                    self.deal_log.push(DealTarget::Burn);
                    self.state.burn_pile.extend(burn);
                    self.state.deck = d1;
                    let (river_card, d2) = deal_cards(&self.state.deck, 1);
                    self.deal_log.push(DealTarget::Board);
                    self.state.community_cards.extend(river_card.clone());
                    self.state.deck = d2;
                    if let Some(h) = &mut self.history {
                        hand_history::set_community_cards(h, GamePhase::River, river_card);
                    }
                }
                _ => {}
            }

            self.state.phase = next;
        }

        self.settle_pending_discards();
        self.state.is_finished = true;
        Ok(())
    }

    /// Emergência anti-travamento: ninguém pode agir (todos all-in) mas a mão
    /// não terminou — corre o board até o showdown e encerra. Essencial em
    /// torneios, onde os blinds superam os stacks por desenho; sem isso o ator
    /// tenta foldar quem não pode agir para sempre. Retorna true se progrediu.
    pub fn run_out_stalled_hand(&mut self) -> bool {
        if self.state.is_finished {
            return false;
        }
        if self.state.active_players_count() != 0 {
            return false;
        }
        if self.state.players_in_hand_count() < 2 {
            self.state.is_finished = true;
            return true;
        }
        self.run_out_board().is_ok()
    }

    /// Resolve vitória por fold (todos foldaram exceto um) em centavos
    fn resolve_fold_win(&mut self) -> Result<HandResolution, GameLoopError> {
        let winner_idx = self
            .state
            .players
            .iter()
            .position(|p| p.is_in_hand())
            .ok_or(GameLoopError::InvalidActionForPhase(
                "Nenhum jogador na mão".to_string(),
            ))?;

        let winner_id = self.state.players[winner_idx].id.clone();
        let players_for_pots = self.players_for_pots();
        let pots = self.pots_with_big_blind_ante(&players_for_pots);
        let rake_result = rake::deduct_rake_for_hand_with_player_count(
            &pots,
            &self.config,
            None,
            self.state.community_cards.len() >= 3,
            self.rake_rounding,
            self.state.players.len(),
        );
        let winner_payout: u64 = rake_result
            .pots_after_rake
            .iter()
            .map(|pot| pot.amount)
            .sum();

        let mut payouts = HashMap::new();
        payouts.insert(winner_id.clone(), winner_payout);

        // Resultados dos jogadores para hand history
        let mut player_results = Vec::new();
        for (i, player) in self.state.players.iter().enumerate() {
            let is_winner = i == winner_idx;
            player_results.push(PlayerResult {
                player_id: player.id.clone(),
                finish_position: if is_winner { 1 } else { 2 },
                hole_cards: player.hole_cards.clone(),
                best_hand: None,
                best_hand_name: None,
                chips_won: if is_winner { winner_payout } else { 0 },
                chips_lost: player.total_bet,
                folded: player.has_folded,
                was_all_in: player.is_all_in,
            });
        }

        Ok(HandResolution {
            pots,
            payouts,
            rake: rake_result.total_rake,
            loss_deflator: None,
            loss_deflators: Vec::new(),
            player_results,
            end_phase: self.state.phase,
            end_reason: EndReason::AllFolded,
        })
    }

    /// Resolve showdown: calcula side pots, rake, loss deflator, distribui em centavos
    fn resolve_showdown(&mut self) -> Result<HandResolution, GameLoopError> {
        // 1. Construir PlayerForPots para side_pots em centavos
        let players_for_pots = self.players_for_pots();

        // 2. Calcular os potes (main e side pots), adicionando o BBA ao pote principal.
        let pots = self.pots_with_big_blind_ante(&players_for_pots);

        // 3. Deduzir rake do main pot e side pots, sob um único cap.
        let rake_result: RakeResult = rake::deduct_rake_for_hand_with_player_count(
            &pots,
            &self.config,
            None,
            self.state.community_cards.len() >= 3,
            self.rake_rounding,
            self.state.players.len(),
        );
        let total_rake = rake_result.total_rake;
        let pots_after_rake = rake_result.pots_after_rake.clone();

        // 4. Distribuir os potes pós-rake aos vencedores (em centavos)
        let seat_order_from_button: Vec<String> = (1..=self.state.players.len())
            .map(|offset| {
                let seat_index = (self.state.dealer_index + offset) % self.state.players.len();
                self.state.players[seat_index].id.clone()
            })
            .collect();
        let mut payouts = side_pots::distribute_pots_with_seat_order_for_variant(
            &pots_after_rake,
            &players_for_pots,
            &self.state.community_cards,
            &seat_order_from_button,
            self.config.poker_variant,
        );

        // 5. Loss deflator (em centavos inteiros)
        let loss_deflators_result =
            self.calculate_loss_deflators(&pots_after_rake, &mut payouts, &players_for_pots);
        let primary_deflator = loss_deflators_result.first().cloned();

        let side_pots_res = SidePotsResult {
            pots: pots.clone(),
            payouts: payouts.clone(),
            contributions: Vec::new(),
        };

        // 6. Construir player_results para hand history
        let player_results = self.build_player_results(&payouts, &side_pots_res);

        Ok(HandResolution {
            pots,
            payouts,
            rake: total_rake,
            loss_deflator: primary_deflator,
            loss_deflators: loss_deflators_result,
            player_results,
            end_phase: GamePhase::Showdown,
            end_reason: EndReason::Showdown,
        })
    }

    /// Debita um cashback de forma exata e determinística entre vencedores.
    ///
    /// O débito nunca excede a parcela ainda disponível de cada vencedor no
    /// pote. Centavos ímpares seguem a ordem dos assentos a partir do botão.
    fn debit_cashback_from_winners(
        payouts: &mut HashMap<String, u64>,
        pot_payouts_remaining: &mut HashMap<String, u64>,
        ordered_winners: &[String],
        requested: u64,
    ) -> u64 {
        let total_available: u64 = ordered_winners
            .iter()
            .map(|winner_id| {
                let pot_available = pot_payouts_remaining.get(winner_id).copied().unwrap_or(0);
                let payout_available = payouts.get(winner_id).copied().unwrap_or(0);
                pot_available.min(payout_available)
            })
            .sum();
        let target = requested.min(total_available);
        let mut pending = target;

        while pending > 0 {
            let active_winners: Vec<String> = ordered_winners
                .iter()
                .filter(|winner_id| {
                    pot_payouts_remaining.get(*winner_id).copied().unwrap_or(0) > 0
                        && payouts.get(*winner_id).copied().unwrap_or(0) > 0
                })
                .cloned()
                .collect();
            if active_winners.is_empty() {
                break;
            }

            let share = pending / active_winners.len() as u64;
            let odd_cents = pending % active_winners.len() as u64;
            let mut debited_this_round = 0u64;

            for (position, winner_id) in active_winners.iter().enumerate() {
                let requested_from_winner = share + u64::from((position as u64) < odd_cents);
                if requested_from_winner == 0 {
                    continue;
                }

                let pot_available = pot_payouts_remaining.get(winner_id).copied().unwrap_or(0);
                let payout_available = payouts.get(winner_id).copied().unwrap_or(0);
                let debit = requested_from_winner
                    .min(pot_available)
                    .min(payout_available);
                if debit == 0 {
                    continue;
                }

                if let Some(remaining) = pot_payouts_remaining.get_mut(winner_id) {
                    *remaining -= debit;
                }
                if let Some(payout) = payouts.get_mut(winner_id) {
                    *payout -= debit;
                }
                debited_this_round += debit;
            }

            if debited_this_round == 0 {
                break;
            }
            pending -= debited_this_round;
        }

        target - pending
    }

    /// Divide o teto de um pote entre pedidos de cashback, sem repetir o percentual
    /// para cada perdedor. Empates de centavos seguem a ordem recebida (assentos
    /// ordenados a partir do botão).
    fn share_pot_cashback(requests: &[(usize, u64)], cap: u64) -> Vec<(usize, u64)> {
        let requested_total: u128 = requests.iter().map(|(_, amount)| *amount as u128).sum();
        if requested_total == 0 || cap == 0 {
            return requests.iter().map(|(idx, _)| (*idx, 0)).collect();
        }
        if requested_total <= cap as u128 {
            return requests.to_vec();
        }

        let mut shares: Vec<(usize, u64, u128)> = requests
            .iter()
            .map(|(idx, amount)| {
                let numerator = *amount as u128 * cap as u128;
                (
                    *idx,
                    (numerator / requested_total) as u64,
                    numerator % requested_total,
                )
            })
            .collect();
        let distributed: u64 = shares.iter().map(|(_, amount, _)| *amount).sum();
        let mut remainder_order: Vec<usize> = (0..shares.len()).collect();
        remainder_order.sort_by(|&a, &b| shares[b].2.cmp(&shares[a].2).then(a.cmp(&b)));
        for &position in remainder_order.iter().take((cap - distributed) as usize) {
            shares[position].1 += 1;
        }
        shares
            .into_iter()
            .map(|(idx, amount, _)| (idx, amount))
            .collect()
    }

    /// Calcula o Loss Deflator por equity para todos os perdedores all-in elegíveis.
    fn calculate_loss_deflators(
        &self,
        pots: &[Pot],
        payouts: &mut HashMap<String, u64>,
        players_for_pots: &[PlayerForPots],
    ) -> Vec<loss_deflator::ProgressiveLossDeflatorResult> {
        let mut candidates = Vec::new();
        // Vale em todas as modalidades; só é desligado por `skip_loss_deflator`
        // (laboratório da Academy e campanhas de estresse).
        if self.skip_loss_deflator {
            return Vec::new();
        }

        let player_hands = side_pots::precompute_hands_for_variant(
            players_for_pots,
            &self.state.community_cards,
            self.config.poker_variant,
        );
        let seat_order_from_button: Vec<String> = (1..=self.state.players.len())
            .map(|offset| {
                let seat_index = (self.state.dealer_index + offset) % self.state.players.len();
                self.state.players[seat_index].id.clone()
            })
            .collect();
        let mut pot_payouts_remaining: Vec<HashMap<String, u64>> = pots
            .iter()
            .map(|pot| {
                side_pots::distribute_pots_with_seat_order_for_variant(
                    std::slice::from_ref(pot),
                    players_for_pots,
                    &self.state.community_cards,
                    &seat_order_from_button,
                    self.config.poker_variant,
                )
            })
            .collect();
        // Perdedores com a mesma foto do all-in (mesmo board e mesmas mãos vivas)
        // dividem um único cálculo de equity.
        let mut equity_cache = loss_deflator::SnapshotEquityCache::default();

        for player in &self.state.players {
            if player.has_folded || !player.is_in_hand() || !player.is_all_in {
                continue;
            }
            if self.loss_deflator_excluded.contains(&player.id) {
                continue;
            }

            let phase = match self
                .all_in_snapshots
                .get(&player.id)
                .map(|s| s.phase)
                .or(player.all_in_phase)
            {
                Some(p) if p != GamePhase::Showdown => p,
                _ => continue,
            };

            let won = payouts.get(&player.id).copied().unwrap_or(0);
            if won >= player.total_bet {
                continue;
            }

            // Oponentes que compartilham potes elegíveis com o perdedor e ainda
            // estão na mão. Equity multiway quando há 2+; HU quando há 1.
            let mut opponent_ids: Vec<String> = Vec::new();
            for pot in pots {
                if !pot.eligible_players.contains(&player.id) {
                    continue;
                }
                for other_id in &pot.eligible_players {
                    if other_id == &player.id {
                        continue;
                    }
                    if opponent_ids.iter().any(|id| id == other_id) {
                        continue;
                    }
                    let still_in = self.state.players.iter().any(|candidate| {
                        candidate.id == *other_id && candidate.is_in_hand() && !candidate.has_folded
                    });
                    if still_in {
                        opponent_ids.push(other_id.clone());
                    }
                }
            }

            // Vencedor contábil principal (para cashback debit) = primeiro
            // vencedor de pote que não é o perdedor.
            let mut winner_id = String::new();
            for pot in pots {
                if pot.eligible_players.contains(&player.id) {
                    let pot_winners =
                        side_pots::find_winners_for_pot(pot, players_for_pots, &player_hands);
                    for winner in pot_winners {
                        if winner != player.id {
                            winner_id = winner;
                            break;
                        }
                    }
                }
                if !winner_id.is_empty() {
                    break;
                }
            }

            if winner_id.is_empty() || opponent_ids.is_empty() {
                continue;
            }

            // Reconstruir somente as cartas que já estavam abertas no instante
            // do all-in. A fase serve para o snapshot; o tier vem da equity.
            let board_len_at_all_in = match phase {
                GamePhase::Preflop => 0,
                GamePhase::Flop => 3,
                GamePhase::Turn => 4,
                GamePhase::River | GamePhase::Showdown => 5,
            }
            .min(self.state.community_cards.len());
            let snapshot = self.all_in_snapshots.get(&player.id);
            if snapshot.is_none() && self.history.is_some() {
                // A dealt hand must have an observed payment; never invent a snapshot.
                continue;
            }
            let board_slice = snapshot
                .map(|s| s.board.as_slice())
                .unwrap_or(&self.state.community_cards[..board_len_at_all_in]);

            let villain_owned: Vec<Vec<crate::deck::Card>> = opponent_ids
                .iter()
                .filter_map(|id| {
                    self.state
                        .players
                        .iter()
                        .find(|p| p.id == *id)
                        .map(|p| p.hole_cards.clone())
                })
                .collect();
            if villain_owned.is_empty() {
                continue;
            }
            // Hand-state-only analytical fixtures retain their explicitly supplied
            // phase/opponents. Every played hand uses its payment snapshot, with the
            // opponents sealed at the end of that betting round.
            let villain_refs: Vec<&[crate::deck::Card]> = match snapshot {
                Some(s) => s
                    .opponents
                    .iter()
                    .filter(|(id, _)| {
                        s.sealed
                            || self
                                .state
                                .players
                                .iter()
                                .any(|p| p.id == *id && p.is_in_hand())
                    })
                    .map(|(_, h)| h.as_slice())
                    .collect(),
                None => villain_owned.iter().map(|h| h.as_slice()).collect(),
            };
            if villain_refs.is_empty() {
                continue;
            }
            let opponents_counted = villain_refs.len() as u8;
            let hero_cards = snapshot
                .map(|s| s.hero.as_slice())
                .unwrap_or(player.hole_cards.as_slice());
            let Some(loser_equity) = equity_cache.equity_for_rule(
                hero_cards,
                &villain_refs,
                board_slice,
                self.config.poker_variant,
                self.config.pineapple_rule,
            ) else {
                continue;
            };

            let params = ProgressiveLossDeflatorParams {
                pots: pots.to_vec(),
                loser_id: player.id.clone(),
                winner_id,
                phase,
                loser_equity,
            };

            if let Some(deflator) = loss_deflator::calculate_progressive_loss_deflator(params) {
                candidates.push((deflator, opponents_counted.max(1)));
            }
        }

        let mut actual_entries = vec![Vec::new(); candidates.len()];
        for (pot_index, pot) in pots.iter().enumerate() {
            let pot_winners = side_pots::find_winners_for_pot(pot, players_for_pots, &player_hands);
            let mut requests: Vec<(usize, u64)> = candidates
                .iter()
                .enumerate()
                .filter_map(|(idx, (candidate, _))| {
                    if pot_winners.contains(&candidate.loser_id) {
                        return None;
                    }
                    candidate
                        .per_pot_cashback
                        .iter()
                        .find(|entry| entry.pot_index == pot_index && entry.amount > 0)
                        .map(|entry| (idx, entry.amount))
                })
                .collect();
            if requests.is_empty() {
                continue;
            }
            requests.sort_by_key(|(idx, _)| {
                seat_order_from_button
                    .iter()
                    .position(|id| id == &candidates[*idx].0.loser_id)
                    .unwrap_or(usize::MAX)
            });
            // A maior faixa elegível define o teto deste pote líquido. Faixas
            // diferentes dividem esse teto proporcionalmente aos pedidos.
            let highest_basis_points = requests
                .iter()
                .map(|(idx, _)| candidates[*idx].0.tier.basis_points())
                .max()
                .unwrap_or(0);
            let pot_cap = ((pot.amount as u128 * highest_basis_points as u128) / 10_000) as u64;
            for (idx, amount) in Self::share_pot_cashback(&requests, pot_cap) {
                if amount == 0 {
                    continue;
                }
                let loser_id = &candidates[idx].0.loser_id;
                let valid_winners: Vec<String> = pot_winners
                    .iter()
                    .filter(|winner| *winner != loser_id)
                    .cloned()
                    .collect();
                let mut ordered_winners: Vec<String> = seat_order_from_button
                    .iter()
                    .filter(|winner_id| valid_winners.contains(*winner_id))
                    .cloned()
                    .collect();
                for winner_id in valid_winners {
                    if !ordered_winners.contains(&winner_id) {
                        ordered_winners.push(winner_id);
                    }
                }
                let debited = Self::debit_cashback_from_winners(
                    payouts,
                    &mut pot_payouts_remaining[pot_index],
                    &ordered_winners,
                    amount,
                );
                if debited > 0 {
                    actual_entries[idx].push(loss_deflator::PotCashbackEntry {
                        pot_index,
                        amount: debited,
                    });
                }
            }
        }

        let mut results = Vec::new();
        for ((mut deflator, opponents_counted), entries) in
            candidates.into_iter().zip(actual_entries)
        {
            let cashback: u64 = entries.iter().map(|entry| entry.amount).sum();
            if cashback == 0 {
                continue;
            }
            deflator.cashback = cashback;
            deflator.base_cashback = cashback;
            deflator.eligible_pot_ids = entries.iter().map(|entry| entry.pot_index).collect();
            deflator.eligible_pot_total = deflator
                .eligible_pot_ids
                .iter()
                .map(|pot_index| pots[*pot_index].amount)
                .sum();
            deflator.per_pot_cashback = entries;
            deflator.opponents_counted = opponents_counted;
            *payouts.entry(deflator.loser_id.clone()).or_insert(0) += cashback;
            results.push(deflator);
        }
        results
    }
    /// Constrói a lista de PlayerResult para hand history
    fn build_player_results(
        &self,
        payouts: &HashMap<String, u64>,
        _side_pots_result: &SidePotsResult,
    ) -> Vec<PlayerResult> {
        // Avaliar mãos de todos os jogadores que não foldaram
        let mut hand_evals: HashMap<String, HandResult> = HashMap::new();
        for player in &self.state.players {
            if player.is_in_hand() && !player.hole_cards.is_empty() {
                let eval = match self.config.poker_variant {
                    crate::types::PokerVariant::Omaha => {
                        evaluate_hand_omaha(&player.hole_cards, &self.state.community_cards)
                    }
                    crate::types::PokerVariant::PineappleDraw => evaluate_hand_pineapple_draw(
                        &player.hole_cards,
                        &self.state.community_cards,
                    ),
                    crate::types::PokerVariant::ShortDeck => {
                        evaluate_hand_short_deck(&player.hole_cards, &self.state.community_cards)
                    }
                    crate::types::PokerVariant::Holdem => {
                        evaluate_hand(&player.hole_cards, &self.state.community_cards)
                    }
                };
                hand_evals.insert(player.id.clone(), eval);
            }
        }

        // Ordenar jogadores por força da mão (para finish_position)
        let mut ranked: Vec<(String, HandResult)> = hand_evals
            .iter()
            .map(|(id, hr)| (id.clone(), hr.clone()))
            .collect();
        ranked.sort_by(|a, b| compare_hands(&a.1, &b.1).reverse());

        let mut player_results = Vec::new();
        for player in &self.state.players {
            let won = payouts.get(&player.id).copied().unwrap_or(0);
            let eval = hand_evals.get(&player.id);
            let finish_position = if player.has_folded {
                ranked.len() + 1
            } else {
                ranked
                    .iter()
                    .position(|(id, _)| id == &player.id)
                    .map(|i| i + 1)
                    .unwrap_or(ranked.len() + 1)
            };

            player_results.push(PlayerResult {
                player_id: player.id.clone(),
                finish_position: finish_position as u8,
                hole_cards: player.hole_cards.clone(),
                best_hand: eval.cloned(),
                best_hand_name: eval.map(|e| get_hand_rank_name(e.rank)),
                chips_won: won,
                chips_lost: player.total_bet,
                folded: player.has_folded,
                was_all_in: player.is_all_in,
            });
        }

        player_results
    }

    /// Registra uma ação no hand history (por índice do jogador)
    fn record_history_action_id(&mut self, player_idx: usize, action: Action, amount: u64) {
        if let Some(h) = &mut self.history {
            let player_id = self.state.players[player_idx].id.clone();
            self.action_counter += 1;
            let pa = PlayerAction {
                player_id,
                action,
                amount,
                phase: self.state.phase,
                timestamp_ms: self.action_counter * 100,
            };
            hand_history::record_action(h, pa);
        }
    }

    /// Registra uma ação no hand history (por ID do jogador)
    fn record_history_action(
        &mut self,
        history: &mut HandHistory,
        player_id: &str,
        action: Action,
        amount: u64,
    ) {
        self.action_counter += 1;
        let pa = PlayerAction {
            player_id: player_id.to_string(),
            action,
            amount,
            phase: self.state.phase,
            timestamp_ms: self.action_counter * 100,
        };
        hand_history::record_action(history, pa);
    }
}

// ─── Funções auxiliares ───

/// Retorna o nome legível de um HandRank
fn get_hand_rank_name(rank: crate::deck::HandRank) -> String {
    use crate::deck::HandRank;
    match rank {
        HandRank::HighCard => "High Card".to_string(),
        HandRank::OnePair => "One Pair".to_string(),
        HandRank::TwoPair => "Two Pair".to_string(),
        HandRank::ThreeOfAKind => "Three of a Kind".to_string(),
        HandRank::Straight => "Straight".to_string(),
        HandRank::Flush => "Flush".to_string(),
        HandRank::FullHouse => "Full House".to_string(),
        HandRank::FourOfAKind => "Four of a Kind".to_string(),
        HandRank::StraightFlush => "Straight Flush".to_string(),
        HandRank::RoyalFlush => "Royal Flush".to_string(),
    }
}

/// Retorna o timestamp atual em milissegundos (UNIX epoch)
fn now_timestamp_ms() -> u64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn two_bad_beats_share_one_pot_cap_and_side_pot_stays_isolated() {
        // Mesmo exemplo da home: pote principal líquido R$ 300 e dois
        // perdedores na faixa de 25%. Os R$ 75 são compartilhados.
        let main = GameLoop::share_pot_cashback(&[(0, 7_500), (1, 7_500)], 7_500);
        assert_eq!(main, vec![(0, 3_750), (1, 3_750)]);

        // No side pot líquido R$ 200 só o segundo perdedor participou.
        let side = GameLoop::share_pot_cashback(&[(1, 5_000)], 5_000);
        assert_eq!(side, vec![(1, 5_000)]);
        assert_eq!(
            main.iter().map(|(_, amount)| amount).sum::<u64>() + side[0].1,
            12_500
        );
        assert_eq!(main[0].1, 3_750);
        assert_eq!(main[1].1 + side[0].1, 8_750);
        assert_eq!(50_000 - 12_500, 37_500);

        // Centavo indivisível: prioridade determinística do assento após o botão.
        assert_eq!(
            GameLoop::share_pot_cashback(&[(0, 5_001), (1, 5_001)], 5_001),
            vec![(0, 2_501), (1, 2_500)]
        );
    }

    fn make_config() -> TableConfig {
        TableConfig::new(1000, 500, 500) // BB=1000, rake=5%, cap=500
    }

    fn make_game_loop_with_2_players() -> GameLoop {
        let config = make_config();
        let mut gl = GameLoop::new(
            config,
            "hand-001".to_string(),
            "Test Table".to_string(),
            GameType::Cash,
        );
        gl.add_player("alice".to_string(), 100000);
        gl.add_player("bob".to_string(), 100000);
        gl.set_dealer(0);
        gl
    }

    /// O registro da distribuição segue o baralho carta a carta: fechadas uma
    /// por vez na ordem dos assentos, depois queima e mesa (embaralhamento
    /// verificável, proprietário, 07/12/2026).
    #[test]
    fn deal_log_follows_the_deck_card_by_card() {
        let mut gl = make_game_loop_with_2_players();
        let deck = create_deck();
        gl.start_hand_with_deck(deck.clone()).unwrap();
        while !gl.state.is_finished {
            let id = gl.state.active_player().unwrap().id.clone();
            let mv = if gl.legal_actions(&id).allows("check") {
                PlayerMove::Check
            } else {
                PlayerMove::Call
            };
            gl.player_action(&id, mv).unwrap();
        }
        let codes: Vec<String> = gl.deal_log().iter().map(DealTarget::code).collect();
        assert_eq!(
            codes,
            ["h:alice", "h:bob", "h:alice", "h:bob", "b", "c", "c", "c", "b", "c", "b", "c"]
        );
        assert_eq!(gl.state.players[0].hole_cards, vec![deck[0], deck[2]]);
        assert_eq!(gl.state.players[1].hole_cards, vec![deck[1], deck[3]]);
        assert_eq!(
            gl.state.community_cards,
            vec![deck[5], deck[6], deck[7], deck[9], deck[11]]
        );
    }

    #[test]
    fn test_start_hand_deals_hole_cards() {
        let mut gl = make_game_loop_with_2_players();
        gl.start_hand().unwrap();

        assert_eq!(gl.state.players.len(), 2);
        assert_eq!(gl.state.players[0].hole_cards.len(), 2);
        assert_eq!(gl.state.players[1].hole_cards.len(), 2);
        assert_eq!(gl.state.phase, GamePhase::Preflop);
        assert!(!gl.state.is_finished);
    }

    #[test]
    fn test_start_hand_collects_blinds() {
        let mut gl = make_game_loop_with_2_players();
        gl.start_hand().unwrap();

        // Heads-up: dealer = SB, outro = BB
        // Alice (idx 0) é dealer → SB = 5
        // Bob (idx 1) → BB = 10
        assert_eq!(gl.state.players[0].current_bet, 500, "Alice SB");
        assert_eq!(gl.state.players[1].current_bet, 1000, "Bob BB");
        assert_eq!(gl.state.current_bet_to_match, 1000);
    }

    #[test]
    fn test_fold_ends_hand() {
        let mut gl = make_game_loop_with_2_players();
        gl.start_hand().unwrap();

        // Heads-up: Alice (SB) age primeiro
        assert_eq!(gl.state.active_player_index, 0);
        gl.player_action("alice", PlayerMove::Fold).unwrap();

        assert!(gl.state.is_finished);
        assert_eq!(gl.state.players_in_hand_count(), 1);
    }

    #[test]
    fn test_call_then_check_completes_preflop() {
        let mut gl = make_game_loop_with_2_players();
        gl.start_hand().unwrap();

        // Alice (SB) calls (iguala BB)
        gl.player_action("alice", PlayerMove::Call).unwrap();
        // Bob (BB) checks
        gl.player_action("bob", PlayerMove::Check).unwrap();

        // Deve ter avançado para flop
        assert_eq!(gl.state.phase, GamePhase::Flop);
        assert_eq!(gl.state.community_cards.len(), 3);
    }

    #[test]
    fn test_full_hand_to_showdown() {
        let mut gl = make_game_loop_with_2_players();
        gl.start_hand().unwrap();

        // Preflop: Alice (SB) calls, Bob (BB) checks → Flop
        gl.player_action("alice", PlayerMove::Call).unwrap();
        gl.player_action("bob", PlayerMove::Check).unwrap();
        assert_eq!(gl.state.phase, GamePhase::Flop);

        // Flop: Bob (BB) age primeiro em heads-up pós-flop, depois Alice
        gl.player_action("bob", PlayerMove::Check).unwrap();
        gl.player_action("alice", PlayerMove::Check).unwrap();
        assert_eq!(gl.state.phase, GamePhase::Turn);
        assert_eq!(gl.state.community_cards.len(), 4);

        // Turn: Bob age primeiro
        gl.player_action("bob", PlayerMove::Check).unwrap();
        gl.player_action("alice", PlayerMove::Check).unwrap();
        assert_eq!(gl.state.phase, GamePhase::River);
        assert_eq!(gl.state.community_cards.len(), 5);

        // River: Bob age primeiro
        gl.player_action("bob", PlayerMove::Check).unwrap();
        gl.player_action("alice", PlayerMove::Check).unwrap();
        assert_eq!(gl.state.phase, GamePhase::Showdown);
        assert!(gl.state.is_finished);
    }

    fn pineapple_draw_loop(id: &str, players: &[(&str, u64)]) -> GameLoop {
        let config = make_config().with_poker_variant(crate::types::PokerVariant::PineappleDraw);
        let mut gl = GameLoop::new(
            config,
            id.to_string(),
            "Brazilian Pineapple".to_string(),
            GameType::Cash,
        );
        for (player, stack) in players {
            gl.add_player((*player).to_string(), *stack);
        }
        gl.set_dealer(0);
        gl
    }

    #[test]
    fn pineapple_draw_swaps_on_the_players_turn_and_discards_after_the_river_swap() {
        let mut gl =
            pineapple_draw_loop("pd-001", &[("alice", 100_000), ("bob", 100_000)]).with_ante(999);
        gl.start_hand().unwrap();
        assert_eq!(gl.state.players[0].hole_cards.len(), 3);
        assert_eq!(gl.state.players[1].hole_cards.len(), 3);
        assert_eq!(gl.state.deck.len(), 46);
        // Sem ante: só small e big blind, mesmo com ante legado configurado.
        assert_eq!(gl.nominal_ante(), 0);
        assert_eq!(gl.ante_paid(), 0);
        assert_eq!(gl.ante_player_id(), None);
        assert_eq!(gl.state.total_pot(), 1_500);
        assert_eq!(gl.history.as_ref().unwrap().table_config.ante, None);
        assert!(!gl.state.drawing);
        // Pré-flop não tem troca.
        assert!(gl.player_action("alice", PlayerMove::Swap(0)).is_err());

        gl.player_action("alice", PlayerMove::Call).unwrap();
        gl.player_action("bob", PlayerMove::Check).unwrap();
        assert_eq!(gl.state.phase, GamePhase::Flop);
        assert_eq!(gl.state.community_cards.len(), 3);
        // Na vez dele, bob primeiro troca ou mantém; desistir também vale.
        assert!(gl.state.drawing);
        assert_eq!(gl.state.active_player().unwrap().id, "bob");
        assert_eq!(
            gl.legal_actions("bob").available_actions,
            vec!["keep", "swap", "fold"]
        );
        for mv in [
            PlayerMove::Check,
            PlayerMove::Bet(1_000),
            PlayerMove::AllIn,
            PlayerMove::Swap(3),
            PlayerMove::Discard(Some(0)),
        ] {
            assert!(gl.player_action("bob", mv).is_err());
        }

        let before = gl.state.players[1].hole_cards.clone();
        let next_card = gl.state.deck[0];
        gl.player_action("bob", PlayerMove::Swap(1)).unwrap();
        let after = gl.state.players[1].hole_cards.clone();
        assert_eq!(after[0], before[0]);
        assert_eq!(after[1], next_card);
        assert_eq!(after[2], before[2]);
        assert_eq!(gl.state.discard_pile, vec![before[1]]);
        assert_eq!(gl.state.players[1].draw_count, Some(1));
        assert_eq!(gl.state.deck.len(), 46 - 4 - 1);
        // A vez continua com bob, agora nas apostas; só uma troca por street.
        assert!(!gl.state.drawing);
        assert_eq!(gl.state.active_player().unwrap().id, "bob");
        assert!(gl.legal_actions("bob").allows("check"));
        assert!(gl.player_action("bob", PlayerMove::Keep).is_err());
        gl.player_action("bob", PlayerMove::Bet(1_000)).unwrap();

        // Alice troca antes de responder à aposta.
        assert!(gl.state.drawing);
        assert_eq!(gl.state.active_player().unwrap().id, "alice");
        assert_eq!(gl.legal_actions("alice").call_amount, 1_000);
        assert!(gl.player_action("alice", PlayerMove::Call).is_err());
        gl.player_action("alice", PlayerMove::Keep).unwrap();
        assert_eq!(gl.state.players[0].draw_count, Some(0));
        assert!(!gl.state.drawing);
        gl.player_action("alice", PlayerMove::Raise(3_000)).unwrap();
        // A vez voltou para bob por aumento: ele só aposta, não troca de novo.
        assert_eq!(gl.state.active_player().unwrap().id, "bob");
        assert!(!gl.state.drawing);
        assert!(gl.player_action("bob", PlayerMove::Swap(0)).is_err());
        gl.player_action("bob", PlayerMove::Call).unwrap();

        // Turn: a troca volta a valer na primeira vez de cada um.
        assert_eq!(gl.state.phase, GamePhase::Turn);
        assert_eq!(gl.state.community_cards.len(), 4);
        assert!(gl.state.drawing);
        assert!(gl.state.players.iter().all(|p| p.draw_count.is_none()));
        gl.player_action("bob", PlayerMove::Keep).unwrap();
        gl.player_action("bob", PlayerMove::Check).unwrap();
        assert!(gl.state.drawing);
        gl.player_action("alice", PlayerMove::Swap(2)).unwrap();
        gl.player_action("alice", PlayerMove::Check).unwrap();

        // River: na vez do jogador, troca (ou mantém), depois descarta uma e
        // só então aposta.
        assert_eq!(gl.state.phase, GamePhase::River);
        assert_eq!(gl.state.community_cards.len(), 5);
        assert!(gl.state.drawing);
        assert!(!gl.state.discarding);
        assert_eq!(gl.state.active_player().unwrap().id, "bob");
        assert_eq!(
            gl.legal_actions("bob").available_actions,
            vec!["keep", "swap", "fold"]
        );
        for mv in [PlayerMove::Check, PlayerMove::Discard(Some(0))] {
            assert!(gl.player_action("bob", mv).is_err());
        }
        let river_before = gl.state.players[1].hole_cards.clone();
        let river_card = gl.state.deck[0];
        gl.player_action("bob", PlayerMove::Swap(1)).unwrap();
        assert_eq!(gl.state.players[1].hole_cards[1], river_card);
        assert_eq!(gl.state.players[1].draw_count, Some(1));
        assert!(!gl.state.drawing);
        assert!(gl.state.discarding);
        assert_eq!(gl.state.active_player().unwrap().id, "bob");
        assert_eq!(
            gl.legal_actions("bob").available_actions,
            vec!["discard", "fold"]
        );
        for mv in [
            PlayerMove::Check,
            PlayerMove::Keep,
            PlayerMove::Swap(0),
            PlayerMove::Discard(Some(3)),
        ] {
            assert!(gl.player_action("bob", mv).is_err());
        }
        let bob_three = gl.state.players[1].hole_cards.clone();
        assert_eq!(gl.state.players[1].river_discard, None);
        gl.player_action("bob", PlayerMove::Discard(Some(0)))
            .unwrap();
        assert_eq!(gl.state.players[1].hole_cards, bob_three[1..].to_vec());
        // v4: a carta descartada fica aberta para a mesa; a troca, não.
        assert_eq!(gl.state.players[1].river_discard, Some(bob_three[0]));
        // O descarte não muda a contagem de trocas da street.
        assert_eq!(gl.state.players[1].draw_count, Some(1));
        assert!(!gl.state.discarding);
        assert_eq!(gl.state.active_player().unwrap().id, "bob");
        gl.player_action("bob", PlayerMove::Check).unwrap();
        // Tempo esgotado: mantém, o motor guarda as duas melhores e dá check.
        assert!(gl.state.drawing);
        gl.player_action("alice", PlayerMove::Keep).unwrap();
        assert!(gl.state.discarding);
        let alice_three = gl.state.players[0].hole_cards.clone();
        let expected =
            crate::deck::pineapple_draw_best_discard(&alice_three, &gl.state.community_cards)
                .unwrap();
        gl.player_action("alice", PlayerMove::Discard(None))
            .unwrap();
        let mut alice_two = alice_three.clone();
        let alice_discard = alice_two.remove(expected);
        assert_eq!(gl.state.players[0].hole_cards, alice_two);
        // O descarte automático (tempo esgotado) também fica aberto.
        assert_eq!(gl.state.players[0].river_discard, Some(alice_discard));
        assert_eq!(gl.state.players[0].draw_count, Some(0));
        assert!(!gl.state.discarding);
        gl.player_action("alice", PlayerMove::Check).unwrap();
        assert!(gl.state.is_finished);
        assert!(gl.state.players.iter().all(|p| p.hole_cards.len() == 2));

        let history = gl.history.as_ref().unwrap();
        assert_eq!(
            history.betting_rule_version.as_deref(),
            Some(PINEAPPLE_DRAW_RULE_VERSION)
        );
        assert_eq!(history.draws.len(), 5);
        assert_eq!(history.draws[0].player_id, "bob");
        assert_eq!(history.draws[0].phase, GamePhase::Flop);
        assert_eq!(history.draws[0].discarded, before[1]);
        assert_eq!(history.draws[0].received, Some(next_card));
        assert_eq!(history.draws[1].player_id, "alice");
        assert_eq!(history.draws[1].phase, GamePhase::Turn);
        assert_eq!(history.draws[2].phase, GamePhase::River);
        assert_eq!(history.draws[2].discarded, river_before[1]);
        assert_eq!(history.draws[2].received, Some(river_card));
        assert_eq!(history.draws[3].phase, GamePhase::River);
        assert_eq!(history.draws[3].discarded, bob_three[0]);
        assert_eq!(history.draws[3].received, None);
        assert_eq!(history.draws[4].player_id, "alice");
        assert_eq!(history.draws[4].received, None);
        let river: Vec<(&str, Action)> = history
            .actions
            .iter()
            .filter(|action| action.phase == GamePhase::River)
            .map(|action| (action.player_id.as_str(), action.action))
            .collect();
        assert_eq!(
            river,
            vec![
                ("bob", Action::Swap),
                ("bob", Action::Discard),
                ("bob", Action::Check),
                ("alice", Action::Keep),
                ("alice", Action::Discard),
                ("alice", Action::Check),
            ]
        );
        // A troca fica gravada antes da aposta de cada jogador.
        let flop: Vec<(&str, Action)> = history
            .actions
            .iter()
            .filter(|action| action.phase == GamePhase::Flop)
            .map(|action| (action.player_id.as_str(), action.action))
            .collect();
        assert_eq!(
            flop,
            vec![
                ("bob", Action::Swap),
                ("bob", Action::Bet),
                ("alice", Action::Keep),
                ("alice", Action::Raise),
                ("bob", Action::Call),
            ]
        );
        let count = |wanted: Action| {
            history
                .actions
                .iter()
                .filter(|action| action.action == wanted)
                .count()
        };
        assert_eq!(
            (
                count(Action::Swap),
                count(Action::Keep),
                count(Action::Discard)
            ),
            (3, 3, 2)
        );
        assert!(history
            .actions
            .iter()
            .filter(|action| matches!(action.action, Action::Swap | Action::Keep | Action::Discard))
            .all(|action| action.amount == 0));
    }

    fn pineapple_v5_loop(id: &str, players: &[(&str, u64)]) -> GameLoop {
        let mut gl = pineapple_draw_loop(id, players);
        gl.config = gl
            .config
            .clone()
            .with_pineapple_rule(crate::types::PineappleRule::V5);
        gl
    }

    fn pineapple_v6_loop(id: &str, players: &[(&str, u64)]) -> GameLoop {
        let mut gl = pineapple_draw_loop(id, players);
        gl.config = gl
            .config
            .clone()
            .with_pineapple_rule(crate::types::PineappleRule::V6);
        gl
    }

    fn pineapple_v7_loop(id: &str, players: &[(&str, u64)]) -> GameLoop {
        let mut gl = pineapple_draw_loop(id, players);
        gl.config = gl
            .config
            .clone()
            .with_pineapple_rule(crate::types::PineappleRule::V7);
        gl
    }

    /// v7 (20/12/2026): No Limit. O primeiro a falar pode apostar todas as fichas;
    /// na v6, o mesmo jogador para no limite do pote.
    #[test]
    fn pineapple_v7_is_no_limit_and_v6_stops_at_the_pot() {
        let players = [
            ("alice", 100_000),
            ("bob", 100_000),
            ("carol", 100_000),
            ("dave", 100_000),
        ];
        let mut v6 = pineapple_v6_loop("pd6-cap", &players);
        v6.start_hand().unwrap();
        let first = v6.state.active_player().unwrap().clone();
        let capped = v6.legal_actions(&first.id);
        assert!(capped.maximum_wager < first.current_bet + first.stack);
        assert!(!capped.allows("allin"));

        let mut v7 = pineapple_v7_loop("pd7-nl", &players);
        v7.start_hand().unwrap();
        assert_eq!(v7.betting_structure(), PINEAPPLE_DRAW_V7_RULE_VERSION);
        let first = v7.state.active_player().unwrap().clone();
        let open = v7.legal_actions(&first.id);
        assert_eq!(open.maximum_wager, first.current_bet + first.stack);
        assert!(open.allows("raise") && open.allows("allin"));
        assert!(v7.config.pineapple_rule.draw_rounds());
        assert_eq!(
            crate::types::PineappleRule::CURRENT,
            crate::types::PineappleRule::V7
        );
        assert_eq!(
            crate::types::PineappleRule::for_table(None).as_str(),
            PINEAPPLE_DRAW_V7_RULE_VERSION
        );
    }

    /// Pré-flop: `all_in` vai all-in na vez dele; os outros pagam ou dão check.
    fn v6_play_preflop(gl: &mut GameLoop, all_in: Option<&str>) {
        while gl.state.phase == GamePhase::Preflop && !gl.state.is_finished {
            let id = gl.state.active_player().unwrap().id.clone();
            let legal = gl.legal_actions(&id);
            let mv = if Some(id.as_str()) == all_in {
                PlayerMove::AllIn
            } else if legal.allows("check") {
                PlayerMove::Check
            } else {
                PlayerMove::Call
            };
            gl.player_action(&id, mv).unwrap();
        }
    }

    /// Joga a rodada de cartas da vez (troca ou descarte) e devolve quem agiu, na ordem.
    fn v6_card_round(gl: &mut GameLoop, discard: bool) -> Vec<String> {
        let mut order = Vec::new();
        while if discard {
            gl.state.discarding
        } else {
            gl.state.drawing
        } {
            let id = gl.state.active_player().unwrap().id.clone();
            let legal = gl.legal_actions(&id);
            assert!(
                !legal.allows("fold"),
                "na rodada de cartas não há desistência"
            );
            assert!(!legal.allows("check") && !legal.allows("bet"));
            let mv = if discard {
                PlayerMove::Discard(Some(0))
            } else if order.len() % 2 == 0 {
                PlayerMove::Swap(1)
            } else {
                PlayerMove::Keep
            };
            gl.player_action(&id, mv).unwrap();
            order.push(id);
        }
        order
    }

    #[test]
    fn pineapple_v6_plays_full_card_rounds_before_betting() {
        let mut gl = pineapple_v6_loop(
            "pd6",
            &[
                ("alice", 100_000),
                ("bob", 100_000),
                ("carol", 100_000),
                ("dave", 100_000),
            ],
        );
        gl.start_hand().unwrap();
        assert_eq!(gl.betting_structure(), PINEAPPLE_DRAW_V6_RULE_VERSION);
        v6_play_preflop(&mut gl, None);
        let seats = ["bob", "carol", "dave", "alice"];

        // Flop: todos trocam ou mantêm, um por vez; só depois as apostas.
        assert_eq!(gl.state.phase, GamePhase::Flop);
        assert_eq!(v6_card_round(&mut gl, false), seats);
        assert!(!gl.state.drawing && !gl.state.discarding);
        assert_eq!(gl.state.active_player().unwrap().id, "bob");
        assert!(gl.state.players.iter().all(|p| !p.has_acted));
        while gl.state.phase == GamePhase::Flop {
            let id = gl.state.active_player().unwrap().id.clone();
            assert!(gl.legal_actions(&id).allows("check"));
            gl.player_action(&id, PlayerMove::Check).unwrap();
        }

        // Turn: rodada de troca, depois rodada de descarte aberto, depois apostas.
        assert_eq!(gl.state.phase, GamePhase::Turn);
        assert_eq!(v6_card_round(&mut gl, false), seats);
        assert!(gl.state.discarding);
        assert!(gl.state.players.iter().all(|p| p.hole_cards.len() == 3));
        let mut discarded = Vec::new();
        while gl.state.discarding {
            let id = gl.state.active_player().unwrap().id.clone();
            gl.player_action(&id, PlayerMove::Discard(Some(0))).unwrap();
            discarded.push(id.clone());
            // Cada descarte fica aberto; quem ainda não descartou segue com três cartas.
            for p in &gl.state.players {
                let done = discarded.contains(&p.id);
                assert_eq!(p.hole_cards.len(), if done { 2 } else { 3 });
                assert_eq!(p.river_discard.is_some(), done);
            }
        }
        assert_eq!(discarded, seats);
        assert!(!gl.state.drawing && !gl.state.discarding);
        assert_eq!(gl.state.active_player().unwrap().id, "bob");
        // Apostas do turn: um aumento devolve a vez sem troca nem descarte.
        let bet = gl.legal_actions("bob").minimum_wager;
        gl.player_action("bob", PlayerMove::Bet(bet)).unwrap();
        while gl.state.phase == GamePhase::Turn {
            let id = gl.state.active_player().unwrap().id.clone();
            assert!(!gl.state.drawing && !gl.state.discarding);
            gl.player_action(&id, PlayerMove::Call).unwrap();
        }

        // River como no Hold'em.
        while !gl.state.is_finished {
            assert!(!gl.state.drawing && !gl.state.discarding);
            let id = gl.state.active_player().unwrap().id.clone();
            gl.player_action(&id, PlayerMove::Check).unwrap();
        }
        let history = gl.history.as_ref().unwrap();
        assert_eq!(
            history.betting_rule_version.as_deref(),
            Some(PINEAPPLE_DRAW_V6_RULE_VERSION)
        );
        let turn_discards = history
            .draws
            .iter()
            .filter(|d| d.phase == GamePhase::Turn && d.received.is_none())
            .count();
        assert_eq!(turn_discards, 4);
        assert!(history.draws.iter().all(|d| d.phase != GamePhase::River));
    }

    #[test]
    fn pineapple_v6_has_no_fold_or_bet_in_the_card_rounds() {
        let mut gl = pineapple_v6_loop(
            "pd6-fold",
            &[("alice", 100_000), ("bob", 100_000), ("carol", 100_000)],
        );
        gl.start_hand().unwrap();
        v6_play_preflop(&mut gl, None);
        assert!(gl.state.drawing);
        assert!(gl.player_action("bob", PlayerMove::Fold).is_err());
        assert!(gl.player_action("bob", PlayerMove::Check).is_err());
        assert!(gl.state.drawing);
        assert_eq!(gl.state.active_player().unwrap().id, "bob");
        assert!(!gl.state.players.iter().any(|p| p.has_folded));
        // Fora da vez também não.
        assert!(gl.player_action("carol", PlayerMove::Keep).is_err());
        v6_card_round(&mut gl, false);
        while gl.state.phase == GamePhase::Flop {
            let id = gl.state.active_player().unwrap().id.clone();
            gl.player_action(&id, PlayerMove::Check).unwrap();
        }
        v6_card_round(&mut gl, false);
        assert!(gl.state.discarding);
        let id = gl.state.active_player().unwrap().id.clone();
        assert!(gl.player_action(&id, PlayerMove::Fold).is_err());
        assert!(gl.player_action(&id, PlayerMove::Keep).is_err());
        // Na rodada de apostas, desistir volta a valer.
        v6_card_round(&mut gl, true);
        let id = gl.state.active_player().unwrap().id.clone();
        let bet = gl.legal_actions(&id).minimum_wager;
        gl.player_action(&id, PlayerMove::Bet(bet)).unwrap();
        let next = gl.state.active_player().unwrap().id.clone();
        assert!(gl.legal_actions(&next).allows("fold"));
        gl.player_action(&next, PlayerMove::Fold).unwrap();
    }

    #[test]
    fn pineapple_v6_skips_all_in_players_in_the_card_rounds() {
        let mut gl = pineapple_v6_loop(
            "pd6-allin",
            &[("alice", 100_000), ("bob", 100_000), ("carol", 3_000)],
        );
        gl.start_hand().unwrap();
        v6_play_preflop(&mut gl, Some("carol"));
        assert_eq!(gl.state.phase, GamePhase::Flop);
        assert_eq!(v6_card_round(&mut gl, false), ["bob", "alice"]);
        while gl.state.phase == GamePhase::Flop {
            let id = gl.state.active_player().unwrap().id.clone();
            gl.player_action(&id, PlayerMove::Check).unwrap();
        }
        // All-in não troca: no turn, o motor descarta por ele quando a street abre.
        let carol = gl.state.players.iter().find(|p| p.id == "carol").unwrap();
        assert_eq!(carol.hole_cards.len(), 2);
        assert!(carol.river_discard.is_some());
        assert_eq!(v6_card_round(&mut gl, false), ["bob", "alice"]);
        assert_eq!(v6_card_round(&mut gl, true), ["bob", "alice"]);
        while !gl.state.is_finished {
            let id = gl.state.active_player().unwrap().id.clone();
            gl.player_action(&id, PlayerMove::Check).unwrap();
        }
        assert!(gl
            .state
            .players
            .iter()
            .filter(|p| p.is_in_hand())
            .all(|p| p.hole_cards.len() == 2));
        gl.resolve_hand().unwrap();
    }

    #[test]
    fn pineapple_v5_discards_on_the_turn_and_plays_the_river_like_holdem() {
        let mut gl = pineapple_v5_loop(
            "pd5",
            &[("alice", 100_000), ("bob", 100_000), ("carol", 100_000)],
        );
        gl.start_hand().unwrap();
        assert_eq!(gl.betting_structure(), PINEAPPLE_DRAW_V5_RULE_VERSION);
        let mut turn_discards = 0;
        while !gl.state.is_finished {
            let id = gl.state.active_player().unwrap().id.clone();
            let legal = gl.legal_actions(&id);
            let phase = gl.state.phase;
            if phase == GamePhase::River {
                assert!(!gl.state.drawing && !gl.state.discarding);
                assert!(!legal.allows("swap") && !legal.allows("discard"));
                assert!(gl
                    .state
                    .players
                    .iter()
                    .filter(|p| p.is_in_hand())
                    .all(|p| p.hole_cards.len() == 2));
            }
            if phase == GamePhase::Flop {
                assert!(!legal.allows("discard"), "na v5 não há descarte no flop");
            }
            let mv = if legal.allows("swap") {
                PlayerMove::Swap(0)
            } else if legal.allows("discard") {
                assert_eq!(phase, GamePhase::Turn);
                turn_discards += 1;
                PlayerMove::Discard(Some(2))
            } else if legal.allows("check") {
                PlayerMove::Check
            } else {
                PlayerMove::Call
            };
            let discarded_now = matches!(mv, PlayerMove::Discard(_));
            gl.player_action(&id, mv).unwrap();
            if discarded_now {
                let me = gl.state.players.iter().find(|p| p.id == id).unwrap();
                assert_eq!(me.hole_cards.len(), 2);
                assert!(
                    me.river_discard.is_some(),
                    "o descarte fica aberto para a mesa"
                );
            }
        }
        assert_eq!(turn_discards, 3);
        let history = gl.history.as_ref().unwrap();
        assert_eq!(
            history.betting_rule_version.as_deref(),
            Some(PINEAPPLE_DRAW_V5_RULE_VERSION)
        );
        // 6 trocas (flop e turn, três jogadores) + 3 descartes no turn; nada no river.
        assert_eq!(history.draws.len(), 9);
        assert!(history
            .draws
            .iter()
            .all(|draw| draw.phase != GamePhase::River));
        assert_eq!(
            history
                .draws
                .iter()
                .filter(|draw| draw.received.is_none() && draw.phase == GamePhase::Turn)
                .count(),
            3
        );
    }

    #[test]
    fn pineapple_v5_all_in_player_discards_on_the_turn_without_seeing_the_river() {
        let mut gl = pineapple_v5_loop(
            "pd5-allin",
            &[("short", 2_000), ("sb", 100_000), ("bb", 100_000)],
        );
        gl.start_hand().unwrap();
        let short_cards = gl.state.players[0].hole_cards.clone();
        gl.player_action("short", PlayerMove::AllIn).unwrap();
        gl.player_action("sb", PlayerMove::Call).unwrap();
        gl.player_action("bb", PlayerMove::Call).unwrap();
        while !gl.state.is_finished {
            let id = gl.state.active_player().unwrap().id.clone();
            assert_ne!(id, "short", "all-in não troca nem aposta");
            if gl.state.phase == GamePhase::Turn {
                assert_eq!(gl.state.players[0].hole_cards.len(), 2);
            }
            let legal = gl.legal_actions(&id);
            let mv = if legal.allows("swap") {
                PlayerMove::Keep
            } else if legal.allows("discard") {
                PlayerMove::Discard(None)
            } else {
                PlayerMove::Check
            };
            gl.player_action(&id, mv).unwrap();
        }
        let board = gl.state.community_cards.clone();
        let spare = crate::deck::pineapple_draw_turn_discard(&short_cards, &board[..4]).unwrap();
        let mut kept = short_cards.clone();
        kept.remove(spare);
        assert_eq!(gl.state.players[0].hole_cards, kept);
        let history = gl.history.as_ref().unwrap();
        let short_draws: Vec<_> = history
            .draws
            .iter()
            .filter(|draw| draw.player_id == "short")
            .collect();
        assert_eq!(short_draws.len(), 1);
        assert_eq!(short_draws[0].phase, GamePhase::Turn);
    }

    #[test]
    fn pineapple_v5_everyone_all_in_preflop_still_discards_before_the_river() {
        let mut gl = pineapple_v5_loop("pd5-runout", &[("a", 2_500), ("b", 2_500)]);
        gl.start_hand().unwrap();
        let first = gl.state.active_player().unwrap().id.clone();
        gl.player_action(&first, PlayerMove::AllIn).unwrap();
        let second = gl.state.active_player().unwrap().id.clone();
        gl.player_action(&second, PlayerMove::Call).unwrap();
        assert!(gl.state.is_finished);
        assert!(gl.state.players.iter().all(|p| p.hole_cards.len() == 2));
        let history = gl.history.as_ref().unwrap();
        assert!(history
            .draws
            .iter()
            .all(|draw| draw.phase == GamePhase::Turn && draw.received.is_none()));
        assert_eq!(history.draws.len(), 2);
    }

    #[test]
    fn pineapple_draw_all_in_player_never_swaps_and_keeps_the_best_two() {
        let mut gl = pineapple_draw_loop(
            "pd-allin",
            &[("short", 2_000), ("sb", 100_000), ("bb", 100_000)],
        );
        gl.start_hand().unwrap();
        let short_cards = gl.state.players[0].hole_cards.clone();
        assert_eq!(gl.state.active_player().unwrap().id, "short");
        gl.player_action("short", PlayerMove::AllIn).unwrap();
        gl.player_action("sb", PlayerMove::Call).unwrap();
        gl.player_action("bb", PlayerMove::Call).unwrap();
        assert_eq!(gl.state.phase, GamePhase::Flop);
        assert!(gl.legal_actions("short").available_actions.is_empty());

        while !gl.state.is_finished {
            let id = gl.state.active_player().unwrap().id.clone();
            assert_ne!(id, "short", "all-in não troca nem aposta");
            if gl.state.phase == GamePhase::River {
                // O all-in já ficou com duas cartas quando o river abriu.
                assert_eq!(gl.state.players[0].hole_cards.len(), 2);
            }
            let legal = gl.legal_actions(&id);
            let mv = if legal.allows("swap") {
                PlayerMove::Swap(0)
            } else if legal.allows("discard") {
                PlayerMove::Discard(Some(0))
            } else {
                PlayerMove::Check
            };
            gl.player_action(&id, mv).unwrap();
        }
        let board = gl.state.community_cards.clone();
        let mut kept = short_cards.clone();
        kept.remove(crate::deck::pineapple_draw_best_discard(&short_cards, &board).unwrap());
        assert_eq!(gl.state.players[0].hole_cards, kept);
        let history = gl.history.as_ref().unwrap();
        // 6 trocas (flop, turn e river, dois jogadores) + 3 descartes no river.
        assert_eq!(history.draws.len(), 9);
        let short_draws: Vec<_> = history
            .draws
            .iter()
            .filter(|draw| draw.player_id == "short")
            .collect();
        assert_eq!(short_draws.len(), 1);
        assert_eq!(short_draws[0].phase, GamePhase::River);
        assert_eq!(short_draws[0].received, None);
    }

    #[test]
    fn pineapple_draw_has_no_swaps_once_betting_is_closed() {
        let mut gl = pineapple_draw_loop("pd-runout", &[("alice", 2_000), ("bob", 100_000)]);
        gl.start_hand().unwrap();
        let cards: Vec<Vec<Card>> = gl
            .state
            .players
            .iter()
            .map(|p| p.hole_cards.clone())
            .collect();
        gl.player_action("alice", PlayerMove::AllIn).unwrap();
        gl.player_action("bob", PlayerMove::Call).unwrap();
        // Só um jogador ainda tem fichas: sem apostas possíveis, sem troca.
        assert!(gl.state.is_finished);
        assert!(!gl.state.drawing);
        assert!(!gl.state.discarding);
        assert_eq!(gl.state.community_cards.len(), 5);
        let history = gl.history.as_ref().unwrap();
        // Ninguém trocou; no showdown cada um ficou com as duas melhores.
        assert_eq!(history.draws.len(), 2);
        assert!(history.draws.iter().all(|draw| draw.received.is_none()));
        for (player, original) in gl.state.players.iter().zip(cards) {
            let mut kept = original.clone();
            kept.remove(
                crate::deck::pineapple_draw_best_discard(&original, &gl.state.community_cards)
                    .unwrap(),
            );
            assert_eq!(player.hole_cards, kept);
        }
    }

    #[test]
    fn pineapple_draw_six_max_deck_covers_every_swap() {
        let seats: Vec<(String, u64)> = (0..6).map(|i| (format!("p{i}"), 100_000)).collect();
        let refs: Vec<(&str, u64)> = seats.iter().map(|(id, s)| (id.as_str(), *s)).collect();
        let mut gl = pineapple_draw_loop("pd-6max", &refs);
        gl.start_hand().unwrap();
        while !gl.state.is_finished {
            let id = gl.state.active_player().unwrap().id.clone();
            let legal = gl.legal_actions(&id);
            let mv = if legal.allows("swap") {
                PlayerMove::Swap(0)
            } else if legal.allows("discard") {
                PlayerMove::Discard(Some(0))
            } else if legal.allows("call") {
                PlayerMove::Call
            } else {
                PlayerMove::Check
            };
            gl.player_action(&id, mv).unwrap();
        }
        // 18 privadas + 3 queimadas + 5 comunitárias + 18 trocas = 44 cartas.
        assert_eq!(gl.state.deck.len(), 52 - 44);
        // 18 cartas trocadas + 6 descartadas no river.
        assert_eq!(gl.state.discard_pile.len(), 24);
        let mut seen: Vec<Card> = gl.state.community_cards.clone();
        seen.extend(gl.state.burn_pile.iter().copied());
        seen.extend(gl.state.discard_pile.iter().copied());
        seen.extend(gl.state.deck.iter().copied());
        for player in &gl.state.players {
            assert_eq!(player.hole_cards.len(), 2);
            seen.extend(player.hole_cards.iter().copied());
        }
        assert_eq!(seen.len(), 52);
        for (i, card) in seen.iter().enumerate() {
            assert!(!seen[..i].contains(card), "carta duplicada: {card:?}");
        }
        let resolution = gl.resolve_hand().unwrap();
        let stacks: u64 = gl.state.players.iter().map(|player| player.stack).sum();
        assert_eq!(
            stacks + resolution.payouts.values().sum::<u64>() + resolution.rake,
            600_000
        );
    }

    #[test]
    fn pineapple_draw_step_allows_folding_without_swapping_but_not_betting() {
        let mut gl = pineapple_draw_loop("pd-fold", &[("alice", 100_000), ("bob", 100_000)]);
        gl.start_hand().unwrap();
        gl.player_action("alice", PlayerMove::Call).unwrap();
        gl.player_action("bob", PlayerMove::Check).unwrap();
        gl.player_action("bob", PlayerMove::Keep).unwrap();
        gl.player_action("bob", PlayerMove::Bet(1_000)).unwrap();
        assert!(gl.state.drawing);
        let before = format!("{:?}", gl.state);
        // Antes de trocar, nenhuma aposta é aceita.
        for mv in [
            PlayerMove::Check,
            PlayerMove::Call,
            PlayerMove::Raise(3_000),
            PlayerMove::AllIn,
        ] {
            assert!(gl.player_action("alice", mv).is_err());
            assert_eq!(before, format!("{:?}", gl.state));
        }
        let alice_cards = gl.state.players[0].hole_cards.clone();
        gl.player_action("alice", PlayerMove::Fold).unwrap();
        assert!(gl.state.is_finished);
        assert!(!gl.state.drawing);
        assert_eq!(gl.state.players[0].hole_cards, alice_cards);
        assert_eq!(gl.history.as_ref().unwrap().draws.len(), 0);
        assert_eq!(gl.resolve_hand().unwrap().end_reason, EndReason::AllFolded);
    }

    #[test]
    fn pineapple_draw_bots_are_kept_inside_the_draw_contract() {
        let mut gl = pineapple_draw_loop("pd-bot", &[("alice", 100_000), ("bob", 100_000)]);
        gl.start_hand().unwrap();
        gl.player_action("alice", PlayerMove::Call).unwrap();
        gl.player_action("bob", PlayerMove::Check).unwrap();
        let legal = gl.legal_actions("bob");
        assert!(matches!(
            legal.constrain_move(PlayerMove::Bet(5_000)),
            PlayerMove::Keep
        ));
        assert!(matches!(
            legal.constrain_move(PlayerMove::Fold),
            PlayerMove::Fold
        ));
        assert!(matches!(
            legal.constrain_move(PlayerMove::Swap(2)),
            PlayerMove::Swap(2)
        ));
        let betting = LegalActions {
            available_actions: vec!["fold".into(), "check".into()],
            ..LegalActions::default()
        };
        assert!(matches!(
            betting.constrain_move(PlayerMove::Swap(1)),
            PlayerMove::Check
        ));
        let discarding = LegalActions {
            available_actions: vec!["discard".into(), "fold".into()],
            ..LegalActions::default()
        };
        assert!(matches!(
            discarding.constrain_move(PlayerMove::Check),
            PlayerMove::Discard(None)
        ));
        assert!(matches!(
            discarding.constrain_move(PlayerMove::Fold),
            PlayerMove::Fold
        ));
        assert!(matches!(
            discarding.constrain_move(PlayerMove::Discard(Some(2))),
            PlayerMove::Discard(Some(2))
        ));
        assert!(matches!(
            discarding.constrain_move(PlayerMove::Discard(Some(7))),
            PlayerMove::Discard(None)
        ));
    }

    #[test]
    fn texas_full_tables_reach_showdown_with_unique_cards() {
        use crate::types::PokerVariant;

        for (variant, seats, deck_size) in [
            (PokerVariant::Holdem, 9, 52),
            (PokerVariant::ShortDeck, 8, 36),
        ] {
            let config = make_config().with_poker_variant(variant);
            let mut gl = GameLoop::new(
                config,
                "texas-full-table".to_string(),
                "Texas full table".to_string(),
                GameType::Cash,
            );
            for seat in 0..seats {
                gl.add_player(format!("p{seat}"), 100_000);
            }
            gl.set_dealer(0);
            gl.start_hand().unwrap();
            for _ in 0..100 {
                if gl.state.is_finished {
                    break;
                }
                let player = gl.state.active_player().unwrap();
                let id = player.id.clone();
                let action = if player.current_bet < gl.state.current_bet_to_match {
                    PlayerMove::Call
                } else {
                    PlayerMove::Check
                };
                gl.player_action(&id, action).unwrap();
            }
            assert!(gl.state.is_finished);
            assert_eq!(gl.state.community_cards.len(), 5);
            assert_eq!(gl.state.deck.len(), deck_size - seats * 2 - 5 - 3);
            let mut seen = gl.state.community_cards.clone();
            for player in &gl.state.players {
                assert_eq!(player.hole_cards.len(), 2);
                for card in &player.hole_cards {
                    assert!(!seen.contains(card), "carta duplicada: {card:?}");
                    seen.push(*card);
                }
            }
            if variant == PokerVariant::ShortDeck {
                assert!(seen.iter().all(|card| card.rank as u8 >= 6));
            }
            let resolution = gl.resolve_hand().unwrap();
            let stacks: u64 = gl.state.players.iter().map(|player| player.stack).sum();
            assert_eq!(
                stacks + resolution.payouts.values().sum::<u64>() + resolution.rake,
                seats as u64 * 100_000
            );
        }
    }

    #[test]
    fn omaha_four_deals_four_from_full_deck() {
        let config = make_config().with_poker_variant(crate::types::PokerVariant::Omaha);
        let mut gl = GameLoop::new(
            config,
            "omaha-4".to_string(),
            "Omaha 4".to_string(),
            GameType::Cash,
        );
        gl.add_player("alice".to_string(), 100000);
        gl.add_player("bob".to_string(), 100000);
        gl.set_dealer(0);
        gl.start_hand().unwrap();
        assert_eq!(gl.state.players[0].hole_cards.len(), 4);
        assert_eq!(gl.state.players[1].hole_cards.len(), 4);
        assert_eq!(gl.state.deck.len(), 44);
        assert!(!gl.config.poker_variant.uses_short_deck());
    }

    #[test]
    fn test_resolve_fold_win() {
        let mut gl = make_game_loop_with_2_players();
        gl.start_hand().unwrap();

        gl.player_action("alice", PlayerMove::Fold).unwrap();

        let resolution = gl.resolve_hand().unwrap();
        assert_eq!(resolution.end_reason, EndReason::AllFolded);
        assert_eq!(resolution.rake, 0);

        // Bob ganha o pot (SB + BB = 15)
        let bob_payout = resolution.payouts.get("bob").copied().unwrap_or(0);
        assert!(bob_payout > 0, "Bob deve receber o pot");
    }

    #[test]
    fn test_resolve_showdown_distributes_pot() {
        let mut gl = make_game_loop_with_2_players();
        gl.start_hand().unwrap();

        // Joga até showdown (all check)
        // Preflop: Alice (SB) calls, Bob (BB) checks
        gl.player_action("alice", PlayerMove::Call).unwrap();
        gl.player_action("bob", PlayerMove::Check).unwrap();
        // Flop: Bob age primeiro
        gl.player_action("bob", PlayerMove::Check).unwrap();
        gl.player_action("alice", PlayerMove::Check).unwrap();
        // Turn: Bob age primeiro
        gl.player_action("bob", PlayerMove::Check).unwrap();
        gl.player_action("alice", PlayerMove::Check).unwrap();
        // River: Bob age primeiro
        gl.player_action("bob", PlayerMove::Check).unwrap();
        gl.player_action("alice", PlayerMove::Check).unwrap();

        assert!(gl.state.is_finished);

        let resolution = gl.resolve_hand().unwrap();
        assert_eq!(resolution.end_reason, EndReason::Showdown);

        // Um dos dois deve ter ganho
        let total_payouts: u64 = resolution.payouts.values().sum();
        assert!(total_payouts > 0, "Deve haver pagamento");
    }

    #[test]
    fn test_bet_and_raise() {
        let mut gl = make_game_loop_with_2_players();
        gl.start_hand().unwrap();

        // Alice (SB) calls
        gl.player_action("alice", PlayerMove::Call).unwrap();
        // Bob (BB) raises para 30,00 (valores em centavos).
        gl.player_action("bob", PlayerMove::Raise(3000)).unwrap();
        assert_eq!(gl.state.current_bet_to_match, 3000);

        // Alice calls the raise
        gl.player_action("alice", PlayerMove::Call).unwrap();
        // Bob has already acted, round should be complete
        assert_eq!(gl.state.phase, GamePhase::Flop);
    }

    #[test]
    fn test_all_in() {
        let mut gl = GameLoop::new(
            make_config(),
            "hand-ai".to_string(),
            "AI Table".to_string(),
            GameType::Cash,
        );
        gl.add_player("alice".to_string(), 5000); // stack pequeno
        gl.add_player("bob".to_string(), 100000);
        gl.set_dealer(0);
        gl.start_hand().unwrap();

        // Alice (SB=5) goes all-in
        gl.player_action("alice", PlayerMove::AllIn).unwrap();
        // Bob must call
        gl.player_action("bob", PlayerMove::Call).unwrap();

        // Alice está all-in, Bob call → deve ir direto ao showdown
        assert_eq!(gl.state.phase, GamePhase::Showdown);
        assert!(gl.state.is_finished);
        assert!(gl.state.players[0].is_all_in);
    }

    #[test]
    fn test_not_your_turn_error() {
        let mut gl = make_game_loop_with_2_players();
        gl.start_hand().unwrap();

        // Tentar agir com o jogador errado
        let result = gl.player_action("bob", PlayerMove::Fold);
        assert!(result.is_err());
        assert_eq!(
            result.unwrap_err(),
            GameLoopError::NotYourTurn("bob".to_string())
        );
    }

    #[test]
    fn test_check_when_bet_exists_fails() {
        let mut gl = make_game_loop_with_2_players();
        gl.start_hand().unwrap();

        // Alice (SB) tenta dar check quando há aposta (BB)
        let result = gl.player_action("alice", PlayerMove::Check);
        assert!(result.is_err());
    }

    #[test]
    fn test_hand_history_recorded() {
        let mut gl = make_game_loop_with_2_players();
        gl.start_hand().unwrap();

        // Preflop
        gl.player_action("alice", PlayerMove::Call).unwrap();
        gl.player_action("bob", PlayerMove::Check).unwrap();
        // Flop: Bob age primeiro
        gl.player_action("bob", PlayerMove::Check).unwrap();
        gl.player_action("alice", PlayerMove::Check).unwrap();
        // Turn: Bob age primeiro
        gl.player_action("bob", PlayerMove::Check).unwrap();
        gl.player_action("alice", PlayerMove::Check).unwrap();
        // River: Bob age primeiro
        gl.player_action("bob", PlayerMove::Check).unwrap();
        gl.player_action("alice", PlayerMove::Check).unwrap();

        let resolution = gl.resolve_hand().unwrap();
        gl.finalize_history(&resolution);

        let history = gl.get_history().unwrap();
        assert_eq!(history.hand_id, "hand-001");
        assert!(!history.actions.is_empty());
        assert_eq!(history.community_cards.len(), 5);
    }

    #[test]
    fn test_three_players_preflop_order() {
        let mut gl = GameLoop::new(
            make_config(),
            "hand-3p".to_string(),
            "3P Table".to_string(),
            GameType::Cash,
        );
        gl.add_player("alice".to_string(), 100000);
        gl.add_player("bob".to_string(), 100000);
        gl.add_player("carol".to_string(), 100000);
        gl.set_dealer(0);
        gl.start_hand().unwrap();

        // 3 players: dealer=0 (Alice), SB=1 (Bob), BB=2 (Carol)
        // UTG = primeiro após BB = Alice (dealer, wraps around)
        assert_eq!(gl.state.players[1].current_bet, 500, "Bob SB");
        assert_eq!(gl.state.players[2].current_bet, 1000, "Carol BB");
        // Primeiro a agir = UTG = índice 0 (Alice)
        assert_eq!(gl.state.active_player_index, 0);
    }

    #[test]
    fn test_insufficient_stack_error() {
        let mut gl = make_game_loop_with_2_players();
        gl.start_hand().unwrap();

        // Alice tenta bet maior que stack
        let result = gl.player_action("alice", PlayerMove::Bet(10000));
        assert!(result.is_err());
    }

    #[test]
    fn test_raise_too_small_error() {
        let mut gl = make_game_loop_with_2_players();
        gl.start_hand().unwrap();

        // Alice calls
        gl.player_action("alice", PlayerMove::Call).unwrap();
        // Bob tenta raise de apenas 1 (min_raise = BB = 10)
        let result = gl.player_action("bob", PlayerMove::Raise(11));
        assert!(result.is_err());
    }
}
