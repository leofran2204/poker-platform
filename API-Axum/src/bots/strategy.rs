//! Decisão dos bots com jeito humano (passo 5b do plano de estatísticas,
//! aprovado pelo proprietário em 06/12/2026).
//!
//! Pré-flop: cada estilo joga uma fatia das mãos da variante, ordenadas por
//! força, mais larga perto do botão. Depois do flop: força da mão, projeto,
//! quem aumentou antes e o estilo escolhem entre passar, apostar, pagar,
//! aumentar ou desistir. As características (limp, 3-bet, blefe no river...)
//! mexem só no botão do estilo que as produz.

use super::{evaluate_rank_for_variant, has_bot_draw, parse_card, Card, Personality};
use poker_engine::deck::HandRank;
use poker_engine::types::PokerVariant;
use std::sync::OnceLock;

/// Características que o bot pode ganhar além do estilo.
/// Cada uma produz a marca de mesmo nome no perfil público.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
pub struct BotTraits {
    /// Blefa muito no river.
    pub river_bluffer: bool,
    /// Entra de limp.
    pub limper: bool,
    /// Dá muito 3-bet.
    pub three_bettor: bool,
    /// Folda fácil para c-bet.
    pub folds_to_cbet: bool,
    /// Shova ou folda (stack curto).
    pub shove_or_fold: bool,
    /// Brazilian Pineapple: quase não troca.
    pub swaps_rarely: bool,
    /// Brazilian Pineapple: troca muito.
    pub swaps_often: bool,
    /// Fica solto depois de perder um pote grande.
    pub tilts: bool,
}

impl BotTraits {
    const NAMES: [&'static str; 8] = [
        "blefa_river",
        "limp",
        "3bet",
        "folda_cbet",
        "shova",
        "troca_pouco",
        "troca_muito",
        "tilt",
    ];

    fn flags(&mut self) -> [&mut bool; 8] {
        [
            &mut self.river_bluffer,
            &mut self.limper,
            &mut self.three_bettor,
            &mut self.folds_to_cbet,
            &mut self.shove_or_fold,
            &mut self.swaps_rarely,
            &mut self.swaps_often,
            &mut self.tilts,
        ]
    }

    /// Nomes das características ligadas, na ordem fixa.
    pub fn names(&self) -> Vec<&'static str> {
        let mut copy = *self;
        Self::NAMES
            .iter()
            .zip(copy.flags())
            .filter(|(_, on)| **on)
            .map(|(name, _)| *name)
            .collect()
    }
}

/// Estilo completo de um bot: personalidade mais características.
/// Texto: `tag`, `tag+limp`, `lag+3bet+tilt`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct BotStyle {
    pub personality: Personality,
    pub traits: BotTraits,
}

impl From<Personality> for BotStyle {
    fn from(personality: Personality) -> Self {
        Self {
            personality,
            traits: BotTraits::default(),
        }
    }
}

impl BotStyle {
    pub fn parse(spec: &str) -> Option<Self> {
        let mut parts = spec.split('+');
        let personality = Personality::parse(parts.next()?)?;
        let mut traits = BotTraits::default();
        for part in parts {
            let name = part.trim().to_ascii_lowercase();
            let index = BotTraits::NAMES.iter().position(|n| *n == name)?;
            *traits.flags()[index] = true;
        }
        if traits.swaps_rarely && traits.swaps_often {
            return None;
        }
        Some(Self {
            personality,
            traits,
        })
    }

    pub fn label(&self) -> String {
        let mut out = self.personality.as_str().to_string();
        for name in self.traits.names() {
            out.push('+');
            out.push_str(name);
        }
        out
    }
}

/// Botões de um estilo. Faixas em % das mãos da variante (0 = melhor mão);
/// chances de 0 a 1.
#[derive(Debug, Clone, Copy)]
pub(super) struct Knobs {
    /// Abre com aumento: [cedo, meio, cutoff, botão, small blind].
    open: [f64; 5],
    /// Faixa extra que entra de limp num pote sem aumento.
    limp: f64,
    /// Chance de só completar (limp) com mão da faixa de abrir.
    limp_instead: f64,
    /// Dá 3-bet contra um aumento.
    pub(super) three_bet: f64,
    /// Faixa extra que paga um aumento fora do big blind.
    call_open: f64,
    /// Defende o big blind contra um aumento.
    bb_defend: f64,
    /// Paga um 3-bet; dá 4-bet.
    call_three_bet: f64,
    four_bet: f64,
    /// Aumento de abertura, em big blinds.
    open_size: (f64, f64),
    /// Com até este stack (em big blinds) só entra de all-in. 0 = nunca.
    pub(super) shove_bb: f64,
    /// Paga um all-in pré-flop.
    call_shove: f64,
    /// Aposta com mão forte quando ninguém apostou.
    value_bet: f64,
    /// Aposta com um par bom.
    medium_bet: f64,
    /// Aposta com projeto.
    semi_bluff: f64,
    /// C-bet sem nada, como quem aumentou no pré-flop.
    cbet: f64,
    /// Segue apostando sem nada no turn e no river, como quem aumentou.
    barrel: f64,
    /// Aposta sem nada nas outras situações.
    bluff: f64,
    /// Aposta sem nada no river.
    pub(super) river_bluff: f64,
    /// Aumenta com mão forte contra aposta.
    raise_value: f64,
    /// Aumenta sem nada contra aposta.
    raise_bluff: f64,
    /// Paga com par fraco ou projeto.
    call_weak: f64,
    /// Paga sem nada no turn e no river.
    call_air: f64,
    /// Paga sem nada no flop (float).
    float: f64,
    /// Continua com par bom contra aposta.
    stick: f64,
    /// Tamanho da aposta, em fração do pote.
    bet_size: (f64, f64),
}

pub(super) fn knobs_of(style: BotStyle) -> Knobs {
    let mut k = match style.personality {
        Personality::Nit => Knobs {
            open: [11.0, 12.5, 17.0, 24.0, 15.5],
            limp: 0.0,
            limp_instead: 0.0,
            three_bet: 3.5,
            call_open: 3.0,
            bb_defend: 8.0,
            call_three_bet: 2.0,
            four_bet: 1.2,
            open_size: (2.5, 3.0),
            shove_bb: 10.0,
            call_shove: 4.0,
            value_bet: 0.7,
            medium_bet: 0.45,
            semi_bluff: 0.1,
            cbet: 0.45,
            barrel: 0.248,
            bluff: 0.03,
            river_bluff: 0.03,
            raise_value: 0.35,
            raise_bluff: 0.01,
            call_weak: 0.6,
            call_air: 0.02,
            float: 0.5,
            stick: 0.8,
            bet_size: (0.5, 0.75),
        },
        Personality::Tag => Knobs {
            open: [16.5, 20.0, 30.0, 46.0, 34.0],
            limp: 0.0,
            limp_instead: 0.0,
            three_bet: 5.0,
            call_open: 6.5,
            bb_defend: 22.0,
            call_three_bet: 4.0,
            four_bet: 2.0,
            open_size: (2.2, 3.0),
            shove_bb: 12.0,
            call_shove: 7.0,
            value_bet: 0.8,
            medium_bet: 0.6,
            semi_bluff: 0.35,
            cbet: 0.6,
            barrel: 0.33,
            bluff: 0.1,
            river_bluff: 0.12,
            raise_value: 0.45,
            raise_bluff: 0.03,
            call_weak: 0.6,
            call_air: 0.05,
            float: 0.55,
            stick: 0.9,
            bet_size: (0.5, 0.8),
        },
        Personality::Lag => Knobs {
            open: [23.5, 28.5, 40.5, 65.0, 50.0],
            limp: 0.0,
            limp_instead: 0.0,
            three_bet: 7.5,
            call_open: 10.0,
            bb_defend: 36.0,
            call_three_bet: 8.0,
            four_bet: 3.5,
            open_size: (2.2, 3.0),
            shove_bb: 14.0,
            call_shove: 10.0,
            value_bet: 0.85,
            medium_bet: 0.65,
            semi_bluff: 0.5,
            cbet: 0.72,
            barrel: 0.396,
            bluff: 0.2,
            river_bluff: 0.22,
            raise_value: 0.5,
            raise_bluff: 0.07,
            call_weak: 0.65,
            call_air: 0.1,
            float: 0.5,
            stick: 0.9,
            bet_size: (0.6, 1.0),
        },
        Personality::Maniac => Knobs {
            open: [42.0, 48.0, 58.0, 78.0, 66.0],
            limp: 0.0,
            limp_instead: 0.0,
            three_bet: 22.0,
            call_open: 18.0,
            bb_defend: 60.0,
            call_three_bet: 25.0,
            four_bet: 10.0,
            open_size: (3.0, 4.5),
            shove_bb: 18.0,
            call_shove: 25.0,
            value_bet: 0.9,
            medium_bet: 0.8,
            semi_bluff: 0.7,
            cbet: 0.9,
            barrel: 0.495,
            bluff: 0.45,
            river_bluff: 0.45,
            raise_value: 0.7,
            raise_bluff: 0.2,
            call_weak: 0.7,
            call_air: 0.2,
            float: 0.4,
            stick: 0.95,
            bet_size: (0.75, 1.4),
        },
        Personality::Station => Knobs {
            open: [12.0, 12.0, 14.0, 16.0, 14.0],
            limp: 38.0,
            limp_instead: 0.25,
            three_bet: 3.0,
            call_open: 44.0,
            bb_defend: 60.0,
            call_three_bet: 15.0,
            four_bet: 1.0,
            open_size: (2.5, 3.0),
            shove_bb: 0.0,
            call_shove: 22.0,
            value_bet: 0.4,
            medium_bet: 0.2,
            semi_bluff: 0.05,
            cbet: 0.25,
            barrel: 0.138,
            bluff: 0.03,
            river_bluff: 0.03,
            raise_value: 0.12,
            raise_bluff: 0.01,
            call_weak: 0.95,
            call_air: 0.5,
            float: 0.6,
            stick: 0.99,
            bet_size: (0.3, 0.55),
        },
        Personality::LoosePassive => Knobs {
            open: [14.0, 15.0, 16.0, 19.0, 16.0],
            limp: 30.0,
            limp_instead: 0.3,
            three_bet: 2.5,
            call_open: 38.0,
            bb_defend: 45.0,
            call_three_bet: 6.0,
            four_bet: 1.0,
            open_size: (2.5, 3.0),
            shove_bb: 6.0,
            call_shove: 8.0,
            value_bet: 0.6,
            medium_bet: 0.45,
            semi_bluff: 0.05,
            cbet: 0.3,
            barrel: 0.165,
            bluff: 0.04,
            river_bluff: 0.03,
            raise_value: 0.15,
            raise_bluff: 0.01,
            call_weak: 0.15,
            call_air: 0.03,
            float: 0.08,
            stick: 0.5,
            bet_size: (0.3, 0.5),
        },
        Personality::Shark => Knobs {
            open: [15.0, 19.0, 28.0, 48.0, 36.0],
            limp: 0.0,
            limp_instead: 0.0,
            three_bet: 7.0,
            call_open: 7.0,
            bb_defend: 30.0,
            call_three_bet: 6.0,
            four_bet: 3.0,
            open_size: (2.2, 2.8),
            shove_bb: 13.0,
            call_shove: 9.0,
            value_bet: 0.85,
            medium_bet: 0.7,
            semi_bluff: 0.5,
            cbet: 0.65,
            barrel: 0.358,
            bluff: 0.06,
            river_bluff: 0.08,
            raise_value: 0.55,
            raise_bluff: 0.05,
            call_weak: 0.55,
            call_air: 0.04,
            float: 0.55,
            stick: 0.88,
            bet_size: (0.6, 1.0),
        },
    };
    let t = style.traits;
    if t.limper {
        // Só limps a mais: trocar aumento por limp tiraria o estilo agressivo.
        k.limp = k.limp.max(20.0);
    }
    if t.three_bettor {
        k.three_bet = (k.three_bet * 2.0).max(16.0);
    }
    if t.river_bluffer {
        // Chega ao river sem nada mais vezes (paga no flop e segue apostando)
        // e então aposta quase sempre.
        k.river_bluff = 0.95;
        k.barrel = k.barrel.max(0.85);
        k.float = (k.float * 1.5).min(0.8);
        k.call_air = k.call_air.max(0.3);
    }
    if t.shove_or_fold {
        k.shove_bb = k.shove_bb.max(25.0);
    }
    k
}

// ─── Força das mãos pré-flop ───

fn chen(a: Card, b: Card) -> f64 {
    let points = |rank: u8| match rank {
        14 => 10.0,
        13 => 8.0,
        12 => 7.0,
        11 => 6.0,
        r => f64::from(r) / 2.0,
    };
    let (hi, lo) = if a.rank >= b.rank {
        (a.rank, b.rank)
    } else {
        (b.rank, a.rank)
    };
    // Desempate fino: entre notas iguais, a carta mais alta vale mais.
    let tie = f64::from(hi) * 0.02 + f64::from(lo) * 0.002;
    if hi == lo {
        return (points(hi) * 2.0).max(5.0) + tie;
    }
    let mut score = points(hi);
    if a.suit == b.suit {
        score += 2.0;
    }
    let gap = hi - lo - 1;
    score -= match gap {
        0 => 0.0,
        1 => 1.0,
        2 => 2.0,
        3 => 4.0,
        _ => 5.0,
    };
    if gap <= 1 && hi < 12 {
        score += 1.0;
    }
    score + tie
}

/// Nota da mão inicial: Chen para 2 cartas; para 3 ou 4 cartas, os melhores
/// pares de 2 com peso, bônus de naipe duplo e castigo para trinca na mão.
fn hole_score(hole: &[Card]) -> f64 {
    if hole.len() < 2 {
        return 0.0;
    }
    if hole.len() == 2 {
        return chen(hole[0], hole[1]);
    }
    let mut pairs = Vec::with_capacity(6);
    for i in 0..hole.len() {
        for j in (i + 1)..hole.len() {
            pairs.push(chen(hole[i], hole[j]));
        }
    }
    pairs.sort_by(|a, b| b.total_cmp(a));
    let mut score = pairs[0] + 0.35 * pairs.get(1).copied().unwrap_or(0.0);
    if hole.len() >= 4 {
        score += 0.15 * pairs.get(2).copied().unwrap_or(0.0);
        let mut ranks = [0u8; 15];
        let mut suits = [0u8; 4];
        for c in hole {
            ranks[c.rank as usize] += 1;
            suits[c.suit as usize] += 1;
        }
        if ranks.iter().any(|&n| n >= 3) {
            score -= 6.0;
        }
        if suits.iter().filter(|&&n| n >= 2).count() >= 2 {
            score += 2.0;
        }
    }
    score
}

fn variant_index(variant: PokerVariant) -> usize {
    match variant {
        PokerVariant::Holdem => 0,
        PokerVariant::ShortDeck => 1,
        PokerVariant::PineappleDraw => 2,
        PokerVariant::Omaha => 3,
    }
}

/// Notas de todas as mãos da variante (2 cartas: todas; 3 ou 4: sorteio
/// fixo de 20.000), em ordem crescente.
fn score_table(variant: PokerVariant) -> &'static [f64] {
    static TABLES: OnceLock<Vec<Vec<f64>>> = OnceLock::new();
    let tables = TABLES.get_or_init(|| {
        [
            PokerVariant::Holdem,
            PokerVariant::ShortDeck,
            PokerVariant::PineappleDraw,
            PokerVariant::Omaha,
        ]
        .into_iter()
        .map(build_score_table)
        .collect()
    });
    &tables[variant_index(variant)]
}

fn build_score_table(variant: PokerVariant) -> Vec<f64> {
    let low = if variant.uses_short_deck() { 6 } else { 2 };
    let deck: Vec<Card> = (low..=14u8)
        .flat_map(|rank| (0..4u8).map(move |suit| Card { rank, suit }))
        .collect();
    let size = match variant {
        PokerVariant::Omaha => 4,
        PokerVariant::PineappleDraw => 3,
        _ => 2,
    };
    let mut scores = Vec::new();
    if size == 2 {
        for i in 0..deck.len() {
            for j in (i + 1)..deck.len() {
                scores.push(chen(deck[i], deck[j]));
            }
        }
    } else {
        let mut seed: u64 = 0x2026_1206;
        let mut next = move || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed
        };
        let mut hand = Vec::with_capacity(size);
        for _ in 0..20_000 {
            hand.clear();
            while hand.len() < size {
                let card = deck[(next() % deck.len() as u64) as usize];
                if !hand.contains(&card) {
                    hand.push(card);
                }
            }
            scores.push(hole_score(&hand));
        }
    }
    scores.sort_by(|a, b| a.total_cmp(b));
    scores
}

/// Em que fatia das mãos da variante esta mão está: 0 = a melhor,
/// 100 = a pior. Uma mão «dentro dos 20%» tem valor até 20.
pub(super) fn top_percent(variant: PokerVariant, hole: &[Card]) -> f64 {
    let table = score_table(variant);
    let score = hole_score(hole);
    let worse = table.partition_point(|s| *s < score);
    (table.len() - worse) as f64 * 100.0 / table.len().max(1) as f64
}

// ─── Força depois do flop ───

/// 3 = forte (dois pares de verdade para cima), 2 = par bom (top pair ou
/// overpair), 1 = par fraco, 0 = nada. Em Omaha e no Brazilian Pineapple um
/// par quase não vale: sequência e trinca contam como 2, dois pares como 1.
pub(super) fn postflop_class(variant: PokerVariant, hole: &[Card], board: &[Card]) -> u8 {
    use HandRank::*;
    let Some(rank) = evaluate_rank_for_variant(variant.as_str(), hole, board) else {
        return 0;
    };
    let mut board_counts = [0u8; 15];
    for c in board {
        board_counts[c.rank as usize] += 1;
    }
    let board_pair = board_counts.iter().any(|&n| n >= 2);
    let board_trips = board_counts.iter().any(|&n| n >= 3);
    if matches!(variant, PokerVariant::Omaha | PokerVariant::PineappleDraw) {
        return match rank {
            Flush | FullHouse | FourOfAKind | StraightFlush | RoyalFlush => 3,
            Straight | ThreeOfAKind => 2,
            TwoPair => 1,
            _ => 0,
        };
    }
    match rank {
        Straight | Flush | FullHouse | FourOfAKind | StraightFlush | RoyalFlush => 3,
        ThreeOfAKind if !board_trips => 3,
        TwoPair if !board_pair => 3,
        _ => {
            let board_hi = board.iter().map(|c| c.rank).max().unwrap_or(0);
            let pocket = hole.len() == 2 && hole[0].rank == hole[1].rank;
            let matched: Vec<u8> = hole
                .iter()
                .filter(|c| board_counts[c.rank as usize] > 0)
                .map(|c| c.rank)
                .collect();
            if (pocket && hole[0].rank > board_hi) || matched.contains(&board_hi) {
                2
            } else if pocket || !matched.is_empty() {
                1
            } else {
                0
            }
        }
    }
}

// ─── Leitura da mesa ───

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Position {
    Early,
    Middle,
    Cutoff,
    Button,
    SmallBlind,
    BigBlind,
}

impl Position {
    /// Posição pela distância até o botão, entre quem recebeu cartas.
    fn of(seat: usize, dealer: usize, players: usize) -> Self {
        let n = players.max(2);
        let r = (seat + n - dealer % n) % n;
        if n == 2 {
            return if r == 0 { Self::Button } else { Self::BigBlind };
        }
        match (r, n - r) {
            (0, _) => Self::Button,
            (1, _) => Self::SmallBlind,
            (2, _) => Self::BigBlind,
            (_, 1) => Self::Cutoff,
            (_, 2) => Self::Middle,
            _ => Self::Early,
        }
    }

    fn open_index(self) -> usize {
        match self {
            Self::Early => 0,
            Self::Middle => 1,
            Self::Cutoff => 2,
            Self::Button => 3,
            Self::SmallBlind | Self::BigBlind => 4,
        }
    }
}

/// O que o bot lembra da mão em andamento, lido dos estados da mesa.
#[derive(Debug, Clone, Default)]
pub(super) struct HandMemory {
    hand_id: String,
    start_stack: u64,
    /// Quem fez o último aumento do pré-flop.
    pub(super) preflop_raiser: Option<String>,
    /// Quantos aumentos o pré-flop teve.
    pub(super) preflop_raises: u8,
    last_to_match: u64,
}

pub(super) fn u64_of(value: &serde_json::Value, key: &str) -> u64 {
    value.get(key).and_then(|v| v.as_u64()).unwrap_or(0)
}

fn cards_of(value: Option<&serde_json::Value>) -> Vec<Card> {
    value
        .and_then(|v| v.as_array())
        .map(|cards| {
            cards
                .iter()
                .filter_map(|c| c.as_str())
                .filter_map(parse_card)
                .collect()
        })
        .unwrap_or_default()
}

/// Big blind da mesa; mesas antigas sem o campo usam o aumento mínimo.
pub(super) fn big_blind_of(state: &serde_json::Value) -> u64 {
    match u64_of(state, "big_blind") {
        0 => u64_of(state, "min_raise").max(1),
        bb => bb,
    }
}

impl HandMemory {
    /// Atualiza a memória com um estado da mesa. Devolve o stack com que o
    /// bot começou a mão anterior e o de agora, quando a mão muda.
    pub(super) fn observe(
        &mut self,
        state: &serde_json::Value,
        bot_id: &str,
    ) -> Option<(u64, u64)> {
        let hand_id = state.get("hand_id").and_then(|v| v.as_str())?;
        let players = state.get("players")?.as_array()?;
        let me = players
            .iter()
            .find(|p| p.get("id").and_then(|v| v.as_str()) == Some(bot_id))?;
        let mut changed = None;
        if hand_id != self.hand_id {
            let stack = u64_of(me, "chips") + u64_of(me, "bet");
            if !self.hand_id.is_empty() {
                changed = Some((self.start_stack, stack));
            }
            *self = Self {
                hand_id: hand_id.to_string(),
                start_stack: stack,
                ..Self::default()
            };
        }
        let board = state
            .get("community_cards")
            .and_then(|v| v.as_array())
            .map_or(0, Vec::len);
        if board == 0 {
            let to_match = u64_of(state, "current_bet_to_match");
            if to_match > self.last_to_match.max(big_blind_of(state)) {
                self.preflop_raises = self.preflop_raises.saturating_add(1);
                self.preflop_raiser = players
                    .iter()
                    .filter(|p| p.get("folded").and_then(|v| v.as_bool()) != Some(true))
                    .find(|p| u64_of(p, "bet") == to_match)
                    .and_then(|p| p.get("id").and_then(|v| v.as_str()))
                    .map(str::to_string);
            }
            self.last_to_match = self.last_to_match.max(to_match);
        }
        changed
    }
}

/// Jogada escolhida, antes de passar pelas ações legais.
#[derive(Debug, Clone, PartialEq)]
pub(super) enum Choice {
    Fold,
    Check,
    Call,
    Bet(u64),
    Raise(u64),
    AllIn,
}

/// O que o painel de estatísticas mostra de um adversário: o mesmo número que
/// qualquer jogador sentado vê. Só entra quem tem dados suficientes.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub(crate) struct OpponentRead {
    pub fold_to_cbet: Option<u32>,
}

/// Leitura do painel por id de jogador.
pub(crate) type PanelReads = std::collections::HashMap<String, OpponentRead>;

/// Converte a resposta do painel (`player_profile::table_panel`) nas leituras
/// do bot. Ele mesmo fica de fora, e quem tem poucas mãos também.
pub(crate) fn reads_from_panel(view: &serde_json::Value, bot_id: &str) -> PanelReads {
    let Some(players) = view.get("players").and_then(|v| v.as_object()) else {
        return PanelReads::new();
    };
    players
        .iter()
        .filter(|(id, p)| {
            id.as_str() != bot_id && p.get("enough_data").and_then(|v| v.as_bool()) == Some(true)
        })
        .map(|(id, p)| {
            let fold_to_cbet = p
                .get("fold_to_cbet")
                .and_then(|v| v.as_u64())
                .map(|v| v as u32);
            (id.clone(), OpponentRead { fold_to_cbet })
        })
        .collect()
}

/// Quanto o painel muda o blefe: contra quem desiste muito diante de c-bet o
/// blefe rende mais; contra quem quase nunca desiste, rende menos.
fn bluff_factor(opponents: &[String], reads: &PanelReads) -> f64 {
    let known: Vec<u32> = opponents
        .iter()
        .filter_map(|id| reads.get(id).and_then(|r| r.fold_to_cbet))
        .collect();
    if known.is_empty() {
        1.0
    } else if known.iter().any(|&fold| fold <= 35) {
        0.6
    } else if known.len() == opponents.len() && known.iter().all(|&fold| fold >= 60) {
        1.3
    } else {
        1.0
    }
}

struct Table<'a> {
    variant: PokerVariant,
    hole: Vec<Card>,
    board: Vec<Card>,
    bb: u64,
    pot: u64,
    stack: u64,
    my_bet: u64,
    to_match: u64,
    to_call: u64,
    min_raise: u64,
    position: Position,
    limpers: usize,
    opponents: usize,
    biggest_other: u64,
    /// Adversários ainda na mão, para cruzar com o painel.
    opponent_ids: Vec<String>,
    /// Peso do painel da mesa sobre o blefe puro (1 = sem efeito).
    bluff_factor: f64,
    me: &'a str,
}

fn read_table<'a>(state: &serde_json::Value, bot_id: &'a str, variant: &str) -> Option<Table<'a>> {
    let players = state.get("players")?.as_array()?;
    let seat = players
        .iter()
        .position(|p| p.get("id").and_then(|v| v.as_str()) == Some(bot_id))?;
    let me = &players[seat];
    if me.get("is_active").and_then(|v| v.as_bool()) != Some(true) {
        return None;
    }
    let stack = u64_of(me, "chips");
    let hole = cards_of(me.get("cards"));
    if stack == 0 || hole.len() < 2 {
        return None;
    }
    let bb = big_blind_of(state);
    let dealer = players
        .iter()
        .position(|p| p.get("is_dealer").and_then(|v| v.as_bool()) == Some(true))
        .unwrap_or(0);
    let positions: Vec<Position> = (0..players.len())
        .map(|i| Position::of(i, dealer, players.len()))
        .collect();
    let folded = |p: &serde_json::Value| p.get("folded").and_then(|v| v.as_bool()) == Some(true);
    let others = || {
        players
            .iter()
            .enumerate()
            .filter(move |(i, p)| *i != seat && !folded(p))
    };
    let to_match = u64_of(state, "current_bet_to_match");
    let my_bet = u64_of(me, "bet");
    let pot = state
        .get("pots")
        .and_then(|v| v.as_array())
        .map(|pots| pots.iter().map(|p| u64_of(p, "amount")).sum())
        .unwrap_or(0);
    Some(Table {
        variant: PokerVariant::parse(variant),
        board: cards_of(state.get("community_cards")),
        hole,
        bb,
        pot,
        stack,
        my_bet,
        to_match,
        to_call: to_match.saturating_sub(my_bet).min(stack),
        min_raise: u64_of(state, "min_raise").max(bb),
        position: positions[seat],
        limpers: others()
            .filter(|(i, p)| positions[*i] != Position::BigBlind && u64_of(p, "bet") == bb)
            .count(),
        opponents: others().count(),
        biggest_other: others()
            .map(|(_, p)| u64_of(p, "chips") + u64_of(p, "bet"))
            .max()
            .unwrap_or(0),
        opponent_ids: others()
            .filter_map(|(_, p)| p.get("id").and_then(|v| v.as_str()).map(str::to_string))
            .collect(),
        bluff_factor: 1.0,
        me: bot_id,
    })
}

/// Sorteio de 0 a 1.
fn chance(rnd: &mut dyn FnMut() -> u64) -> f64 {
    (rnd() % 10_000) as f64 / 10_000.0
}

fn between(rnd: &mut dyn FnMut() -> u64, (lo, hi): (f64, f64)) -> f64 {
    lo + (hi - lo) * chance(rnd)
}

/// Escolhe a jogada. `loose` alarga as faixas (1 = o estilo puro);
/// `variant_scale` acompanha as variantes em que se joga mais mãos.
// Cada argumento é uma fonte distinta da decisão (mesa, estilo, memória da
// mão, painel, sorteio); juntá-los numa struct só esconderia isso.
#[allow(clippy::too_many_arguments)]
pub(super) fn choose(
    state: &serde_json::Value,
    bot_id: &str,
    variant: &str,
    style: BotStyle,
    loose: f64,
    memory: &HandMemory,
    reads: &PanelReads,
    rnd: &mut dyn FnMut() -> u64,
) -> Option<Choice> {
    let mut t = read_table(state, bot_id, variant)?;
    t.bluff_factor = bluff_factor(&t.opponent_ids, reads);
    let k = knobs_of(style);
    if t.board.is_empty() {
        Some(preflop(&t, &k, loose, memory, rnd))
    } else {
        Some(postflop(&t, &k, style.traits, loose, memory, rnd))
    }
}

fn variant_scale(variant: PokerVariant) -> f64 {
    match variant {
        PokerVariant::Holdem => 1.0,
        PokerVariant::ShortDeck => 1.2,
        PokerVariant::PineappleDraw => 1.3,
        PokerVariant::Omaha => 1.5,
    }
}

fn raise_or_shove(t: &Table, total: u64) -> Choice {
    let total = total.max(t.to_match + t.min_raise);
    if total >= (t.my_bet + t.stack) * 7 / 10 {
        Choice::AllIn
    } else {
        Choice::Raise(total)
    }
}

fn preflop(
    t: &Table,
    k: &Knobs,
    loose: f64,
    memory: &HandMemory,
    rnd: &mut dyn FnMut() -> u64,
) -> Choice {
    let wide = loose * variant_scale(t.variant);
    let strength = top_percent(t.variant, &t.hole);
    let bb = t.bb.max(1) as f64;
    let effective = (t.stack + t.my_bet).min(t.biggest_other.max(1)) as f64 / bb;
    let raises = memory.preflop_raises;
    let fold_or_check = if t.to_call == 0 {
        Choice::Check
    } else {
        Choice::Fold
    };

    // Contra um all-in (ou aposta que leva quase tudo): paga ou desiste.
    let big_call =
        t.to_call > 0 && (t.to_call * 10 >= t.stack * 6 || t.to_match as f64 >= 25.0 * bb);
    if big_call {
        let wider = if (t.to_call as f64) <= 12.0 * bb {
            1.8
        } else {
            1.0
        };
        return if strength <= k.call_shove * wide * wider {
            Choice::Call
        } else {
            Choice::Fold
        };
    }

    // Stack curto: entra só de all-in.
    if k.shove_bb > 0.0 && effective <= k.shove_bb && raises <= 1 {
        let range = if raises == 0 {
            k.open[t.position.open_index()] * 1.4
        } else {
            k.three_bet + k.call_open * 0.5
        };
        return if strength <= range * wide {
            Choice::AllIn
        } else {
            fold_or_check
        };
    }

    match raises {
        0 => {
            let open = k.open[t.position.open_index()] * wide;
            let raise_to = (between(rnd, k.open_size) * bb) as u64 + t.limpers as u64 * t.bb;
            if t.to_call == 0 {
                // Big blind com a opção: aumenta só com mão boa.
                return if strength <= open * 0.4 {
                    raise_or_shove(t, raise_to)
                } else {
                    Choice::Check
                };
            }
            if strength <= open {
                if chance(rnd) < k.limp_instead {
                    Choice::Call
                } else {
                    raise_or_shove(t, raise_to)
                }
            } else if strength <= open + k.limp * wide {
                Choice::Call
            } else {
                Choice::Fold
            }
        }
        1 => {
            let three_bet = k.three_bet * loose;
            let call = match t.position {
                Position::BigBlind => k.bb_defend,
                Position::SmallBlind => k.call_open * 0.6,
                _ => k.call_open,
            } * wide;
            let three_bet_size = match t.position {
                Position::SmallBlind | Position::BigBlind => 3.6,
                _ => 3.0,
            };
            if strength <= three_bet {
                raise_or_shove(t, (t.to_match as f64 * three_bet_size) as u64)
            } else if strength <= three_bet + call {
                Choice::Call
            } else {
                Choice::Fold
            }
        }
        2 => {
            let opened = t.my_bet > t.bb;
            let (four, call) = if opened {
                (k.four_bet, k.call_three_bet)
            } else {
                (k.four_bet * 0.7, k.call_three_bet * 0.5)
            };
            if strength <= four * loose {
                raise_or_shove(t, (t.to_match as f64 * 2.3) as u64)
            } else if strength <= call * wide {
                Choice::Call
            } else {
                Choice::Fold
            }
        }
        _ => {
            if strength <= k.four_bet * 0.5 * loose {
                Choice::AllIn
            } else if strength <= k.four_bet * loose && t.to_call * 3 <= t.stack {
                Choice::Call
            } else {
                Choice::Fold
            }
        }
    }
}

fn postflop(
    t: &Table,
    k: &Knobs,
    traits: BotTraits,
    loose: f64,
    memory: &HandMemory,
    rnd: &mut dyn FnMut() -> u64,
) -> Choice {
    let class = postflop_class(t.variant, &t.hole, &t.board);
    let river = t.board.len() >= 5;
    let draw = !river && has_bot_draw(&t.hole, &t.board, t.variant.uses_short_deck());
    let aggressor = memory.preflop_raiser.as_deref() == Some(t.me);
    let looser = |p: f64| (p * loose).min(0.95);
    let pot = t.pot.max(t.bb) as f64;
    // Quem blefa muito no river aposta lá quase só sem nada, e pequeno: o
    // blefe é pago e aparece no showdown. Com mão boa, prefere pagar.
    let polarized = river && traits.river_bluffer;
    let mut size = if polarized {
        between(rnd, (0.3, 0.5))
    } else {
        between(rnd, k.bet_size)
    };
    if class == 3 && !polarized {
        size += 0.15;
    }

    if t.to_call == 0 {
        let mut p = match class {
            1 | 2 if polarized => 0.0,
            3 if polarized => k.value_bet * 0.15,
            3 => k.value_bet,
            2 => k.medium_bet,
            1 if draw => k.semi_bluff,
            1 => k.medium_bet * 0.35,
            _ if draw => k.semi_bluff,
            // Mesa pareada: o blefe mostraria o par da mesa; prefere passar.
            _ if polarized && board_paired(&t.board) => 0.2,
            _ if river => looser(k.river_bluff),
            _ if aggressor && t.board.len() == 3 => looser(k.cbet),
            _ if aggressor => looser(k.barrel),
            _ => looser(k.bluff),
        };
        if t.opponents >= 2 && class <= 1 {
            p *= 0.5;
        }
        // Blefe puro: o painel da mesa diz quanto ele rende.
        if class == 0 && !draw {
            p = (p * t.bluff_factor).min(0.95);
        }
        return if chance(rnd) < p {
            let amount = ((pot * size) as u64).max(t.bb);
            if amount >= t.stack * 8 / 10 {
                Choice::AllIn
            } else {
                Choice::Bet(amount)
            }
        } else {
            Choice::Check
        };
    }

    let odds = t.to_call as f64 / (t.pot + t.to_call).max(1) as f64;
    let all_in_call = t.to_call >= t.stack;
    let facing_cbet = t.board.len() == 3 && memory.preflop_raiser.is_some() && !aggressor;
    let raise_to = |extra: f64| t.to_match + ((pot * extra) as u64).max(t.min_raise);
    let roll = chance(rnd);
    match class {
        3 => {
            let raise_value = if polarized { 0.0 } else { k.raise_value };
            if roll < raise_value && !all_in_call {
                raise_or_shove(t, raise_to(size))
            } else {
                Choice::Call
            }
        }
        2 => {
            let mut stay = k.stick;
            if odds > 0.4 {
                stay *= 0.8;
            }
            if all_in_call {
                stay *= 0.6;
            }
            if !polarized && roll < k.raise_value * 0.25 && !all_in_call {
                raise_or_shove(t, raise_to(size))
            } else if chance(rnd) < stay {
                Choice::Call
            } else {
                Choice::Fold
            }
        }
        _ => {
            let mut stay = if class == 1 || draw {
                let base = if draw && odds <= 0.3 {
                    k.call_weak.max(0.6)
                } else {
                    k.call_weak
                };
                looser(base)
            } else if t.board.len() == 3 {
                looser(k.float)
            } else {
                looser(k.call_air)
            };
            if odds > 0.35 {
                stay *= 0.6;
            }
            if river {
                // Pagar o river sem nada é raro até para o pagador.
                stay *= if class == 0 && !draw { 0.4 } else { 0.8 };
            }
            if all_in_call {
                stay *= 0.3;
            }
            if traits.folds_to_cbet && facing_cbet {
                stay *= 0.1;
            }
            let raise_bluff = if traits.folds_to_cbet && facing_cbet {
                0.0
            } else {
                looser(k.raise_bluff) * if river { 0.5 } else { 1.0 }
            };
            if roll < raise_bluff && !all_in_call {
                raise_or_shove(t, raise_to(size))
            } else if chance(rnd) < stay {
                Choice::Call
            } else {
                Choice::Fold
            }
        }
    }
}

fn board_paired(board: &[Card]) -> bool {
    board
        .iter()
        .enumerate()
        .any(|(i, a)| board[i + 1..].iter().any(|b| b.rank == a.rank))
}

// ─── Brazilian Pineapple: troca ───

/// Ajusta a troca sugerida pelo motor às características do bot.
/// Devolve a posição da carta a trocar, ou None para manter.
/// O motor sugere trocar em cerca de 72% das vezes; os humanos da mesa real
/// trocaram em 56% (1.778 decisões na VPS em 06/12/2026). O bot comum segue a
/// sugestão em 78% dos casos de troca e chega perto desses 56%.
pub(super) fn adjust_swap(
    suggested: Option<usize>,
    hole: &[poker_engine::deck::Card],
    traits: BotTraits,
    rnd: &mut dyn FnMut() -> u64,
) -> Option<usize> {
    let keep_anyway = if traits.swaps_rarely {
        0.85
    } else if traits.swaps_often {
        0.0
    } else {
        0.22
    };
    match suggested {
        Some(_) if chance(rnd) < keep_anyway => None,
        None if traits.swaps_often && chance(rnd) < 0.8 => hole
            .iter()
            .enumerate()
            .min_by_key(|(_, c)| c.rank)
            .map(|(i, _)| i),
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(s: &str) -> Card {
        parse_card(s).unwrap()
    }

    #[test]
    fn hand_order_matches_poker_sense() {
        let holdem = PokerVariant::Holdem;
        let aa = top_percent(holdem, &[c("Ah"), c("Ad")]);
        let aks = top_percent(holdem, &[c("Ah"), c("Kh")]);
        let t9s = top_percent(holdem, &[c("Th"), c("9h")]);
        let seven_two = top_percent(holdem, &[c("7h"), c("2c")]);
        assert!(aa < 1.0, "AA {aa}");
        assert!(aks < 5.0, "AKs {aks}");
        assert!(t9s > aks && t9s < 30.0, "T9s {t9s}");
        assert!(seven_two > 90.0, "72o {seven_two}");
        let omaha_aces = top_percent(PokerVariant::Omaha, &[c("Ah"), c("Ad"), c("Kh"), c("Qd")]);
        let omaha_trash = top_percent(PokerVariant::Omaha, &[c("7c"), c("2d"), c("8h"), c("3s")]);
        assert!(omaha_aces < 2.0, "AAKQ ds {omaha_aces}");
        assert!(omaha_trash > 70.0, "lixo {omaha_trash}");
        let pineapple = top_percent(PokerVariant::PineappleDraw, &[c("Ah"), c("Ad"), c("7c")]);
        assert!(pineapple < 5.0, "AA7 {pineapple}");
    }

    #[test]
    fn positions_follow_the_button() {
        use Position::*;
        let six: Vec<Position> = (0..6).map(|seat| Position::of(seat, 0, 6)).collect();
        assert_eq!(six, [Button, SmallBlind, BigBlind, Early, Middle, Cutoff]);
        assert_eq!(Position::of(1, 1, 2), Button);
        assert_eq!(Position::of(0, 1, 2), BigBlind);
    }

    #[test]
    fn painel_muda_o_blefe_so_com_dados_suficientes() {
        let panel = serde_json::json!({"players": {
            "bot": {"enough_data": true, "fold_to_cbet": 90},
            "foldador": {"enough_data": true, "fold_to_cbet": 70},
            "pagador": {"enough_data": true, "fold_to_cbet": 20},
            "novato": {"enough_data": false, "fold_to_cbet": 100}
        }});
        let reads = reads_from_panel(&panel, "bot");
        assert!(!reads.contains_key("bot"));
        assert!(!reads.contains_key("novato"));
        let ids = |list: &[&str]| list.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(bluff_factor(&ids(&["foldador"]), &reads), 1.3);
        assert_eq!(bluff_factor(&ids(&["foldador", "pagador"]), &reads), 0.6);
        // Sem número de alguém, não aumenta o blefe por conta dele.
        assert_eq!(bluff_factor(&ids(&["foldador", "novato"]), &reads), 1.0);
        assert_eq!(bluff_factor(&ids(&["novato"]), &reads), 1.0);
    }

    #[test]
    fn postflop_classes() {
        let holdem = PokerVariant::Holdem;
        let flop = [c("As"), c("9d"), c("4h")];
        assert_eq!(postflop_class(holdem, &[c("Ah"), c("7c")], &flop), 2);
        assert_eq!(postflop_class(holdem, &[c("9h"), c("8c")], &flop), 1);
        assert_eq!(postflop_class(holdem, &[c("Kh"), c("Qc")], &flop), 0);
        assert_eq!(postflop_class(holdem, &[c("9h"), c("9c")], &flop), 3);
        assert_eq!(postflop_class(holdem, &[c("Ah"), c("9c")], &flop), 3);
        // Par só no bordo não é par do jogador.
        let paired = [c("9s"), c("9d"), c("4h")];
        assert_eq!(postflop_class(holdem, &[c("Kh"), c("Qc")], &paired), 0);
    }

    #[test]
    fn styles_parse_with_traits() {
        let style = BotStyle::parse("tag+limp+tilt").unwrap();
        assert_eq!(style.personality, Personality::Tag);
        assert!(style.traits.limper && style.traits.tilts);
        assert_eq!(style.label(), "tag+limp+tilt");
        assert!(BotStyle::parse("tag+voa").is_none());
        assert!(BotStyle::parse("tag+troca_pouco+troca_muito").is_none());
        assert_eq!(BotStyle::parse("station").unwrap().label(), "station");
    }

    #[test]
    fn memory_tracks_the_preflop_raiser() {
        let state = |to_match: u64, bets: [u64; 3], hand: &str| {
            serde_json::json!({
                "hand_id": hand,
                "big_blind": 10,
                "current_bet_to_match": to_match,
                "community_cards": [],
                "players": [
                    {"id": "a", "chips": 990, "bet": bets[0]},
                    {"id": "b", "chips": 990, "bet": bets[1]},
                    {"id": "c", "chips": 990, "bet": bets[2]}
                ]
            })
        };
        let mut memory = HandMemory::default();
        assert_eq!(memory.observe(&state(10, [0, 5, 10], "h1"), "a"), None);
        assert_eq!(memory.preflop_raises, 0);
        memory.observe(&state(30, [30, 5, 10], "h1"), "a");
        assert_eq!(memory.preflop_raiser.as_deref(), Some("a"));
        memory.observe(&state(90, [30, 90, 10], "h1"), "a");
        assert_eq!(memory.preflop_raises, 2);
        assert_eq!(memory.preflop_raiser.as_deref(), Some("b"));
        // Mão nova: devolve o stack do começo da anterior e o de agora.
        assert_eq!(
            memory.observe(&state(10, [0, 5, 10], "h2"), "a"),
            Some((990, 990))
        );
        assert_eq!(memory.preflop_raises, 0);
    }
}
