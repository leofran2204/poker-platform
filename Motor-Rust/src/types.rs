// types.rs — Tipos compartilhados entre módulos
//
// Este módulo centraliza tipos que são usados em múltiplos módulos
// do motor de poker, evitando duplicação e garantindo consistência.
//
// Arquitetura Monetária:
// - Todos os valores monetários (pot, rake_cap, blinds) utilizam `u64` centavos inteiros.
// - Percentuais monetários usam pontos-base inteiros (`u16`): 500 = 5,00%.

use serde::{Deserialize, Serialize};

/// Representa um pote em centavos inteiros (main pot ou side pot)
/// Usado por rake.rs, side_pots.rs e loss_deflator.rs
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Pot {
    pub amount: u64,
    pub eligible_players: Vec<String>,
}

impl Pot {
    /// Cria um novo pote com valor em centavos
    pub fn new(amount: u64, eligible_players: Vec<String>) -> Self {
        Self {
            amount,
            eligible_players,
        }
    }

    /// Verifica se um jogador é elegível para este pote
    pub fn is_eligible(&self, player_id: &str) -> bool {
        self.eligible_players.iter().any(|p| p == player_id)
    }
}

/// Caps opcionais conforme a quantidade de jogadores que receberam cartas.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct RakeCapSchedule {
    pub heads_up: u64,
    pub three_to_four: u64,
    pub five_plus: u64,
}

impl RakeCapSchedule {
    pub fn cap_for_players(self, players_dealt: usize) -> u64 {
        match players_dealt {
            0..=2 => self.heads_up,
            3..=4 => self.three_to_four,
            _ => self.five_plus,
        }
    }
}

/// Variante de poker da mesa.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum PokerVariant {
    #[default]
    Holdem,
    /// Texas Hold'em Short Deck: 36 cartas e ranking Six Plus.
    ShortDeck,
    /// Omaha 4 (PLO): baralho 52, 4 hole, exatamente 2+3, ranking clássico.
    #[serde(alias = "short_deck_omaha", alias = "sd_omaha", alias = "omaha_four")]
    Omaha,
    /// Brazilian Pineapple (identificador `pineapple_draw`): 52 cartas, 3 privadas,
    /// sem ante; troca opcional de uma carta na vez do jogador, antes de apostar,
    /// e descarte de uma, aberta para a mesa, depois da troca da street do
    /// descarte. Onde ficam a troca e o descarte depende de [`PineappleRule`].
    /// Showdown com 2 privadas, como no Hold'em (melhor mão de 5 entre as 2
    /// privadas e as 5 comunitárias).
    #[serde(alias = "pineapple", alias = "pineapple_triple_draw")]
    PineappleDraw,
}

impl PokerVariant {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Holdem => "holdem",
            Self::ShortDeck => "short_deck",
            Self::Omaha => "omaha",
            Self::PineappleDraw => "pineapple_draw",
        }
    }

    pub fn parse(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "omaha" | "omaha_4" | "omaha_four" | "plo" | "plo4" | "plo_4" | "short_deck_omaha"
            | "sd_omaha" | "omaha_sd" | "shortdeck_omaha" | "plo_sd" => Self::Omaha,
            "pineapple_draw" | "pineapple" | "pineapple_triple_draw" => Self::PineappleDraw,
            "short_deck" | "shortdeck" | "sd" | "six_plus" => Self::ShortDeck,
            _ => Self::Holdem,
        }
    }

    /// Cartas fechadas no deal inicial (o Brazilian Pineapple fica com 2 depois
    /// do descarte do river).
    pub fn hole_card_count(self) -> usize {
        match self {
            Self::Omaha => 4,
            Self::PineappleDraw => 3,
            Self::Holdem | Self::ShortDeck => 2,
        }
    }

    /// Modalidades com troca na vez do jogador e descarte aberto ([`PineappleRule`]).
    pub fn has_draw_rounds(self) -> bool {
        matches!(self, Self::PineappleDraw)
    }

    pub fn uses_short_deck(self) -> bool {
        matches!(self, Self::ShortDeck)
    }
}

/// Versão da regra do Brazilian Pineapple, escolhida por mesa.
///
/// - `V4` (`pineapple_draw_v4`, no ar desde 22/11/2026): troca no flop, no turn
///   e no river; no river, depois da troca, descarte aberto de uma carta.
/// - `V5` (`pineapple_draw_v5`, decisão do dono em 08/12/2026): troca no flop e
///   no turn; no turn, depois da troca, descarte aberto de uma carta; o river é
///   jogado como no Hold'em, sem troca nem descarte.
/// - `V6` (`pineapple_draw_v6`, decisão do dono em 14/12/2026): as mesmas trocas
///   e o mesmo descarte da v5, mas em rodadas completas antes das apostas. No
///   flop, cada um na sua vez troca ou mantém; depois, as apostas. No turn, cada
///   um na sua vez troca ou mantém; depois, cada um na sua vez descarta uma carta
///   aberta; só então as apostas. River como no Hold'em. Nas rodadas de cartas
///   não há aposta a pagar, então não há desistência.
/// - `V7` (`pineapple_draw_v7`, decisão do dono em 20/12/2026): as mesmas rodadas
///   de troca e de descarte da v6, mas No Limit, como o Texas Hold'em e o Short
///   Deck: a aposta e o aumento vão até todas as fichas, sem o limite do pote.
///   Da v4 à v6, o aumento era limitado ao pote.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PineappleRule {
    #[default]
    #[serde(rename = "pineapple_draw_v4")]
    V4,
    #[serde(rename = "pineapple_draw_v5")]
    V5,
    #[serde(rename = "pineapple_draw_v6")]
    V6,
    #[serde(rename = "pineapple_draw_v7")]
    V7,
}

impl PineappleRule {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::V4 => "pineapple_draw_v4",
            Self::V5 => "pineapple_draw_v5",
            Self::V6 => "pineapple_draw_v6",
            Self::V7 => "pineapple_draw_v7",
        }
    }

    /// `pineapple_draw_v5` liga a v5, `pineapple_draw_v6` a v6 e `pineapple_draw_v7` a v7;
    /// qualquer outro valor (inclusive vazio) é a v4.
    pub fn parse(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "pineapple_draw_v5" | "v5" => Self::V5,
            "pineapple_draw_v6" | "v6" => Self::V6,
            "pineapple_draw_v7" | "v7" => Self::V7,
            _ => Self::V4,
        }
    }

    /// Regra vigente para mesas e torneios novos.
    /// Decisão do dono em 08/12/2026: a v5 vale em tudo (cash e torneios, Play Money e Jogo Real).
    /// Decisão do dono em 14/12/2026: a v6 (troca e descarte em rodadas completas) passa a ser a
    /// vigente; mesas com `rule_version` gravado na v5 seguem na v5 até a migration que as mudar.
    /// Decisão do dono em 20/12/2026: a v7 (No Limit) passa a ser a vigente (migration 082).
    pub const CURRENT: Self = Self::V7;

    /// Regra de uma mesa a partir de `tables.rule_version` (migration 079).
    /// Vazio é a regra vigente (`CURRENT`); um valor gravado, como `pineapple_draw_v4`, fixa aquela versão.
    pub fn for_table(raw: Option<&str>) -> Self {
        match raw.map(str::trim) {
            Some(value) if !value.is_empty() => Self::parse(value),
            _ => Self::CURRENT,
        }
    }

    /// Street do descarte aberto.
    pub fn discard_phase(self) -> GamePhase {
        match self {
            Self::V4 => GamePhase::River,
            Self::V5 | Self::V6 | Self::V7 => GamePhase::Turn,
        }
    }

    /// Streets em que o jogador pode trocar uma carta antes de apostar.
    pub fn draws_on(self, phase: GamePhase) -> bool {
        match self {
            Self::V4 => matches!(phase, GamePhase::Flop | GamePhase::Turn | GamePhase::River),
            Self::V5 | Self::V6 | Self::V7 => matches!(phase, GamePhase::Flop | GamePhase::Turn),
        }
    }

    /// v6 e v7: troca e descarte em rodadas completas, um jogador por vez, antes das
    /// apostas da street. Na v4 e na v5 o mesmo jogador troca, descarta e aposta.
    pub fn draw_rounds(self) -> bool {
        matches!(self, Self::V6 | Self::V7)
    }

    /// Da v4 à v6, o aumento é limitado ao pote; a v7 é No Limit, como o Texas Hold'em.
    pub fn pot_limited(self) -> bool {
        !matches!(self, Self::V7)
    }
}

/// Configuração da mesa (parâmetros de rake e blinds em centavos)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TableConfig {
    pub big_blind: u64,
    /// Small blind em centavos. Se omitido/0 no JSON legado, usa `big_blind / 2`.
    /// Permite stakes iguais (ex.: 0,25/0,25 → sb=25, bb=25).
    #[serde(default)]
    pub small_blind: u64,
    /// Commission in basis points. For example, 500 means 5.00%.
    pub rake_basis_points: u16,
    /// Cap legado aplicado quando não há agenda por número de jogadores.
    pub rake_cap: u64,
    /// Caps opcionais para heads-up, 3–4 jogadores e 5+ jogadores.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rake_cap_schedule: Option<RakeCapSchedule>,
    #[serde(default)]
    pub poker_variant: PokerVariant,
    /// Só vale no Brazilian Pineapple. Mesas antigas (sem o campo) seguem na v4.
    #[serde(default)]
    pub pineapple_rule: PineappleRule,
}

impl TableConfig {
    /// Creates a configuration with blinds/cap in cents and rake in basis points.
    /// Small blind padrão = big_blind / 2 (Hold'em clássico).
    pub fn new(big_blind: u64, rake_basis_points: u16, rake_cap: u64) -> Self {
        Self {
            big_blind,
            small_blind: big_blind / 2,
            rake_basis_points,
            rake_cap,
            rake_cap_schedule: None,
            poker_variant: PokerVariant::Holdem,
            pineapple_rule: PineappleRule::V4,
        }
    }

    pub fn with_small_blind(mut self, small_blind: u64) -> Self {
        self.small_blind = small_blind;
        self
    }

    /// Small blind efetivo (fallback BB/2 se small_blind não foi setado).
    pub fn effective_small_blind(&self) -> u64 {
        if self.small_blind > 0 {
            self.small_blind
        } else {
            self.big_blind / 2
        }
    }

    pub fn with_poker_variant(mut self, variant: PokerVariant) -> Self {
        self.poker_variant = variant;
        self
    }

    pub fn with_pineapple_rule(mut self, rule: PineappleRule) -> Self {
        self.pineapple_rule = rule;
        self
    }

    /// Configura caps distintos para heads-up, 3–4 jogadores e 5+ jogadores.
    pub fn with_rake_cap_schedule(mut self, schedule: RakeCapSchedule) -> Self {
        self.rake_cap_schedule = Some(schedule);
        self
    }

    /// Retorna o cap correspondente à quantidade de jogadores que receberam cartas.
    pub fn rake_cap_for_players(&self, players_dealt: usize) -> u64 {
        self.rake_cap_schedule
            .map(|schedule| schedule.cap_for_players(players_dealt))
            .unwrap_or(self.rake_cap)
    }
}

/// Fase do jogo (Texas Hold'em)
/// Usada por loss_deflator.rs, hand_history.rs e game_loop.rs
/// Serializada em lowercase para compatibilidade com hand_history JSON
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GamePhase {
    Preflop,
    Flop,
    Turn,
    River,
    Showdown,
}

impl GamePhase {
    pub fn as_str(&self) -> &'static str {
        match self {
            GamePhase::Preflop => "preflop",
            GamePhase::Flop => "flop",
            GamePhase::Turn => "turn",
            GamePhase::River => "river",
            GamePhase::Showdown => "showdown",
        }
    }

    pub fn next(&self) -> Option<GamePhase> {
        match self {
            GamePhase::Preflop => Some(GamePhase::Flop),
            GamePhase::Flop => Some(GamePhase::Turn),
            GamePhase::Turn => Some(GamePhase::River),
            GamePhase::River => Some(GamePhase::Showdown),
            GamePhase::Showdown => None,
        }
    }
}

impl std::fmt::Display for GamePhase {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.as_str())
    }
}
