//! Marcas de estatística de cada jogador numa mão (VPIP, PFR, 3-bet, c-bet...).
//!
//! Base das estatísticas na mesa e dos selos de estilo (decisão do proprietário
//! em 06/12/2026). Usa só informação pública: as ações e as cartas mostradas no
//! showdown. As cartas trocadas no Brazilian Pineapple nunca entram.
//!
//! Convenções do histórico que este módulo assume:
//! - as 2 primeiras ações são os blinds (SB como `call`, BB como `raise`);
//! - `bet` e `raise` trazem o total do jogador na street; `call` traz o acréscimo;
//! - `all_in` pode trazer o total ou o acréscimo, então só conta como aumento
//!   quando o valor sozinho passa da maior aposta da street.

use crate::deck::HandRank;
use crate::hand_history::{Action, EndReason, HandHistory};
use crate::types::GamePhase;

/// Marcas de um jogador numa mão. Cada `*_opp` diz se houve a chance da ação.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PlayerHandStats {
    pub player_id: String,
    /// Fichas recebidas menos fichas apostadas na mão.
    pub net_chips: i64,
    pub vpip: bool,
    pub pfr: bool,
    pub three_bet_opp: bool,
    pub three_bet: bool,
    /// Primeira decisão foi pagar o big blind sem aumento.
    pub limp: bool,
    pub preflop_shove: bool,
    pub saw_flop: bool,
    pub cbet_opp: bool,
    pub cbet: bool,
    pub fold_to_cbet_opp: bool,
    pub fold_to_cbet: bool,
    /// Fez c-bet, apostou de novo no turn e chegou ao river podendo apostar primeiro.
    pub triple_barrel_opp: bool,
    /// Entre os de cima: apostou também no river.
    pub triple_barrel: bool,
    /// Apostas e aumentos depois do flop.
    pub postflop_aggressive: u16,
    /// Calls depois do flop.
    pub postflop_calls: u16,
    pub went_to_showdown: bool,
    pub won_at_showdown: bool,
    /// Apostou ou aumentou no river e mostrou a mão.
    pub river_bet_shown: bool,
    /// Entre os de cima: mostrou só carta alta.
    pub river_bluff: bool,
    /// Brazilian Pineapple: decisões de manter ou trocar.
    pub swap_opps: u16,
    /// Brazilian Pineapple: trocas feitas.
    pub swaps: u16,
}

const BLIND_POSTS: usize = 2;

fn is_betting(action: Action) -> bool {
    matches!(
        action,
        Action::Fold | Action::Check | Action::Call | Action::Bet | Action::Raise | Action::AllIn
    )
}

fn is_aggressive(action: Action, amount: u64, to_match: u64) -> bool {
    match action {
        Action::Bet | Action::Raise => true,
        Action::AllIn => amount > to_match,
        _ => false,
    }
}

/// Calcula as marcas de cada jogador da mão. Mão cancelada não gera marcas.
pub fn compute_hand_stats(history: &HandHistory) -> Vec<PlayerHandStats> {
    if matches!(history.end_reason, EndReason::Cancelled) || history.actions.len() < BLIND_POSTS {
        return Vec::new();
    }
    let players = &history.players;
    let index_of = |id: &str| players.iter().position(|p| p == id);
    let mut stats: Vec<PlayerHandStats> = players
        .iter()
        .map(|id| PlayerHandStats {
            player_id: id.clone(),
            ..Default::default()
        })
        .collect();
    let count = players.len();

    // ─── Pré-flop ───
    let mut to_match = history.actions[1].amount;
    let mut raise_level: u8 = 1;
    let mut preflop_aggressor: Option<usize> = None;
    let mut decided = vec![false; count];
    let mut folded_preflop = vec![false; count];
    for action in history
        .actions
        .iter()
        .skip(BLIND_POSTS)
        .filter(|a| a.phase == GamePhase::Preflop && is_betting(a.action))
    {
        let Some(i) = index_of(&action.player_id) else {
            continue;
        };
        let aggressive = is_aggressive(action.action, action.amount, to_match);
        let s = &mut stats[i];
        if raise_level == 2 && preflop_aggressor != Some(i) {
            s.three_bet_opp = true;
            s.three_bet |= aggressive;
        }
        match action.action {
            Action::Fold => folded_preflop[i] = true,
            Action::Check => {}
            _ => {
                if !decided[i] && raise_level == 1 && !aggressive {
                    s.limp = true;
                }
                s.vpip = true;
            }
        }
        s.preflop_shove |= action.action == Action::AllIn;
        if aggressive {
            s.pfr = true;
            raise_level = raise_level.saturating_add(1);
            preflop_aggressor = Some(i);
            to_match = to_match.max(action.amount);
        }
        decided[i] = true;
    }

    let saw_flop = history.community_cards.len() >= 3;
    for (s, folded) in stats.iter_mut().zip(&folded_preflop) {
        s.saw_flop = saw_flop && !folded;
    }

    // ─── Depois do flop ───
    let mut street = GamePhase::Preflop;
    let mut to_match = 0;
    let mut acted_on_flop = vec![false; count];
    let mut answered_cbet = vec![false; count];
    let mut cbet_made = false;
    let mut raised_after_cbet = false;
    let mut river_aggressive = vec![false; count];
    // 3-barril: c-bet no flop, aposta no turn e aposta no river, sempre abrindo a street.
    let mut acted_on_street = vec![false; count];
    let mut turn_barrel = vec![false; count];
    for action in history
        .actions
        .iter()
        .filter(|a| a.phase != GamePhase::Preflop && is_betting(a.action))
    {
        let Some(i) = index_of(&action.player_id) else {
            continue;
        };
        if action.phase != street {
            street = action.phase;
            to_match = 0;
            acted_on_street.fill(false);
        }
        let aggressive = is_aggressive(action.action, action.amount, to_match);
        let s = &mut stats[i];
        let opens_street = !acted_on_street[i] && to_match == 0;
        acted_on_street[i] = true;
        if street == GamePhase::Turn && s.cbet && opens_street && aggressive {
            turn_barrel[i] = true;
        }
        if street == GamePhase::River && turn_barrel[i] && opens_street {
            s.triple_barrel_opp = true;
            s.triple_barrel = aggressive;
        }
        if aggressive {
            s.postflop_aggressive = s.postflop_aggressive.saturating_add(1);
        } else if matches!(action.action, Action::Call | Action::AllIn) {
            s.postflop_calls = s.postflop_calls.saturating_add(1);
        }
        if street == GamePhase::River && aggressive {
            river_aggressive[i] = true;
        }
        if street == GamePhase::Flop {
            let is_aggressor = preflop_aggressor == Some(i);
            if is_aggressor && !acted_on_flop[i] && to_match == 0 {
                s.cbet_opp = true;
                if aggressive {
                    s.cbet = true;
                    cbet_made = true;
                }
            } else if !is_aggressor && cbet_made && !answered_cbet[i] {
                answered_cbet[i] = true;
                if !raised_after_cbet {
                    s.fold_to_cbet_opp = true;
                    s.fold_to_cbet = action.action == Action::Fold;
                }
                raised_after_cbet |= aggressive;
            }
            acted_on_flop[i] = true;
        }
        if aggressive {
            to_match = to_match.max(action.amount);
        }
    }

    // ─── Brazilian Pineapple: manter ou trocar ───
    for action in &history.actions {
        let Some(i) = index_of(&action.player_id) else {
            continue;
        };
        match action.action {
            Action::Keep => stats[i].swap_opps = stats[i].swap_opps.saturating_add(1),
            Action::Swap => {
                stats[i].swap_opps = stats[i].swap_opps.saturating_add(1);
                stats[i].swaps = stats[i].swaps.saturating_add(1);
            }
            _ => {}
        }
    }

    // ─── Resultado e showdown ───
    let showdown = matches!(history.end_reason, EndReason::Showdown);
    for result in &history.results {
        let Some(i) = index_of(&result.player_id) else {
            continue;
        };
        let s = &mut stats[i];
        let won = i64::try_from(result.chips_won).unwrap_or(i64::MAX);
        let lost = i64::try_from(result.chips_lost).unwrap_or(i64::MAX);
        s.net_chips = won.saturating_sub(lost);
        if !showdown || result.folded {
            continue;
        }
        s.went_to_showdown = true;
        s.won_at_showdown = result.chips_won > 0;
        if river_aggressive[i] {
            s.river_bet_shown = true;
            // Mão antiga de torneio não guardou a força da mão: sem ela, não há blefe.
            // Perder com um par costuma ser aposta de valor fina, não blefe
            // (decisão do proprietário em 06/12/2026).
            if let Some(best) = result.best_hand.as_ref() {
                s.river_bluff = best.rank == HandRank::HighCard;
            }
        }
    }
    stats
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::deck::{Card, HandResult, Rank, Suit};
    use crate::hand_history::{
        create_hand_history, record_action, GameType, PlayerAction, PlayerResult, TableConfig,
    };
    use std::collections::HashMap;

    /// Mesa com `n` cartas; o valor delas não importa para as marcas.
    fn board(n: usize) -> Vec<Card> {
        (0..n)
            .map(|_| Card {
                rank: Rank::Ace,
                suit: Suit::Spades,
            })
            .collect()
    }

    const SB: &str = "sb";
    const BB: &str = "bb";
    const UTG: &str = "utg";
    const BTN: &str = "btn";

    fn hand(players: &[&str], actions: &[(&str, Action, u64, GamePhase)]) -> HandHistory {
        let config = TableConfig {
            table_name: "teste".into(),
            small_blind: 5,
            big_blind: 10,
            ante: None,
            max_players: 9,
            game_type: GameType::Cash,
        };
        let ids: Vec<String> = players.iter().map(|p| p.to_string()).collect();
        let stacks: HashMap<String, u64> = ids.iter().map(|id| (id.clone(), 1_000)).collect();
        let mut history = create_hand_history("mao".into(), config, ids, stacks);
        let posts = [
            (SB, Action::Call, 5, GamePhase::Preflop),
            (BB, Action::Raise, 10, GamePhase::Preflop),
        ];
        for (player, action, amount, phase) in posts.iter().chain(actions) {
            record_action(
                &mut history,
                PlayerAction {
                    player_id: player.to_string(),
                    action: *action,
                    amount: *amount,
                    phase: *phase,
                    timestamp_ms: 0,
                },
            );
        }
        history.end_reason = EndReason::AllFolded;
        history
    }

    fn result(player: &str, rank: Option<HandRank>, won: u64, lost: u64) -> PlayerResult {
        PlayerResult {
            player_id: player.into(),
            finish_position: if won > 0 { 1 } else { 2 },
            hole_cards: Vec::new(),
            best_hand: rank.map(|rank| HandResult {
                rank,
                cards: Vec::new(),
                kickers: Vec::new(),
                value: 0,
            }),
            best_hand_name: None,
            chips_won: won,
            chips_lost: lost,
            folded: rank.is_none(),
            was_all_in: false,
        }
    }

    fn of<'a>(stats: &'a [PlayerHandStats], player: &str) -> &'a PlayerHandStats {
        stats.iter().find(|s| s.player_id == player).unwrap()
    }

    use GamePhase::{Flop, Preflop, River, Turn};

    #[test]
    fn blinds_are_not_voluntary_and_bb_check_is_not_vpip() {
        let history = hand(
            &[BTN, SB, BB],
            &[
                (BTN, Action::Fold, 0, Preflop),
                (SB, Action::Call, 5, Preflop),
                (BB, Action::Check, 0, Preflop),
            ],
        );
        let stats = compute_hand_stats(&history);
        assert!(!of(&stats, BB).vpip);
        assert!(!of(&stats, BTN).vpip);
        let sb = of(&stats, SB);
        assert!(sb.vpip && sb.limp && !sb.pfr);
    }

    #[test]
    fn open_raise_three_bet_and_fold() {
        let history = hand(
            &[UTG, BTN, SB, BB],
            &[
                (UTG, Action::Raise, 30, Preflop),
                (BTN, Action::Raise, 90, Preflop),
                (SB, Action::Fold, 0, Preflop),
                (BB, Action::Fold, 0, Preflop),
                (UTG, Action::Fold, 0, Preflop),
            ],
        );
        let stats = compute_hand_stats(&history);
        let utg = of(&stats, UTG);
        assert!(utg.vpip && utg.pfr && !utg.three_bet_opp && !utg.limp);
        let btn = of(&stats, BTN);
        assert!(btn.three_bet_opp && btn.three_bet && btn.pfr);
        let sb = of(&stats, SB);
        assert!(!sb.three_bet_opp, "SB enfrentou 3-bet, não open raise");
        assert!(!of(&stats, BB).vpip);
    }

    #[test]
    fn limp_then_call_raise_is_still_limp() {
        let history = hand(
            &[UTG, SB, BB],
            &[
                (UTG, Action::Call, 10, Preflop),
                (SB, Action::Fold, 0, Preflop),
                (BB, Action::Raise, 40, Preflop),
                (UTG, Action::Call, 30, Preflop),
            ],
        );
        let stats = compute_hand_stats(&history);
        let utg = of(&stats, UTG);
        assert!(utg.limp && utg.vpip && utg.three_bet_opp && !utg.three_bet);
    }

    #[test]
    fn short_all_in_call_is_not_a_raise() {
        let history = hand(
            &[UTG, SB, BB],
            &[
                (UTG, Action::Raise, 100, Preflop),
                (SB, Action::AllIn, 60, Preflop),
                (BB, Action::Fold, 0, Preflop),
            ],
        );
        let stats = compute_hand_stats(&history);
        let sb = of(&stats, SB);
        assert!(sb.vpip && sb.preflop_shove && !sb.pfr && !sb.three_bet);
        assert!(sb.three_bet_opp);
    }

    #[test]
    fn cbet_and_fold_to_cbet() {
        let mut history = hand(
            &[BTN, SB, BB],
            &[
                (BTN, Action::Raise, 25, Preflop),
                (SB, Action::Fold, 0, Preflop),
                (BB, Action::Call, 15, Preflop),
                (BB, Action::Check, 0, Flop),
                (BTN, Action::Bet, 30, Flop),
                (BB, Action::Fold, 0, Flop),
            ],
        );
        history.community_cards = board(3);
        let stats = compute_hand_stats(&history);
        let btn = of(&stats, BTN);
        assert!(btn.saw_flop && btn.cbet_opp && btn.cbet);
        assert_eq!(btn.postflop_aggressive, 1);
        let bb = of(&stats, BB);
        assert!(bb.saw_flop && bb.fold_to_cbet_opp && bb.fold_to_cbet);
        assert!(!of(&stats, SB).saw_flop);
    }

    #[test]
    fn donk_bet_removes_cbet_chance() {
        let mut history = hand(
            &[BTN, BB],
            &[
                (BTN, Action::Raise, 25, Preflop),
                (BB, Action::Call, 15, Preflop),
                (BB, Action::Bet, 20, Flop),
                (BTN, Action::Call, 20, Flop),
            ],
        );
        history.community_cards = board(3);
        let stats = compute_hand_stats(&history);
        let btn = of(&stats, BTN);
        assert!(!btn.cbet_opp && !btn.cbet);
        assert_eq!(btn.postflop_calls, 1);
        assert!(!of(&stats, BB).fold_to_cbet_opp);
    }

    fn barrel_hand(
        turn: &[(&str, Action, u64, GamePhase)],
        river: &[(&str, Action, u64, GamePhase)],
    ) -> HandHistory {
        let mut actions = vec![
            (BTN, Action::Raise, 25, Preflop),
            (SB, Action::Fold, 0, Preflop),
            (BB, Action::Call, 15, Preflop),
            (BB, Action::Check, 0, Flop),
            (BTN, Action::Bet, 30, Flop),
            (BB, Action::Call, 30, Flop),
        ];
        actions.extend_from_slice(turn);
        actions.extend_from_slice(river);
        let mut history = hand(&[BTN, SB, BB], &actions);
        history.community_cards = board(5);
        history
    }

    #[test]
    fn triple_barrel_needs_bets_on_flop_turn_and_river() {
        let turn = [
            (BB, Action::Check, 0, Turn),
            (BTN, Action::Bet, 60, Turn),
            (BB, Action::Call, 60, Turn),
        ];
        let bets_river = barrel_hand(
            &turn,
            &[
                (BB, Action::Check, 0, River),
                (BTN, Action::Bet, 150, River),
            ],
        );
        let btn = of(&compute_hand_stats(&bets_river), BTN).clone();
        assert!(btn.triple_barrel_opp && btn.triple_barrel);
        assert!(!of(&compute_hand_stats(&bets_river), BB).triple_barrel_opp);

        let gives_up = barrel_hand(
            &turn,
            &[
                (BB, Action::Check, 0, River),
                (BTN, Action::Check, 0, River),
            ],
        );
        let btn = of(&compute_hand_stats(&gives_up), BTN).clone();
        assert!(btn.triple_barrel_opp && !btn.triple_barrel);
    }

    #[test]
    fn no_triple_barrel_chance_after_turn_check_or_river_donk() {
        let checked_turn = barrel_hand(
            &[(BB, Action::Check, 0, Turn), (BTN, Action::Check, 0, Turn)],
            &[(BB, Action::Check, 0, River), (BTN, Action::Bet, 50, River)],
        );
        assert!(!of(&compute_hand_stats(&checked_turn), BTN).triple_barrel_opp);

        let river_donk = barrel_hand(
            &[
                (BB, Action::Check, 0, Turn),
                (BTN, Action::Bet, 60, Turn),
                (BB, Action::Call, 60, Turn),
            ],
            &[
                (BB, Action::Bet, 100, River),
                (BTN, Action::Raise, 300, River),
            ],
        );
        let btn = of(&compute_hand_stats(&river_donk), BTN).clone();
        assert!(!btn.triple_barrel_opp && !btn.triple_barrel);
    }

    #[test]
    fn raise_after_cbet_removes_later_fold_to_cbet_chance() {
        let mut history = hand(
            &[UTG, BTN, BB],
            &[
                (UTG, Action::Raise, 30, Preflop),
                (BTN, Action::Call, 30, Preflop),
                (BB, Action::Call, 20, Preflop),
                (BB, Action::Check, 0, Flop),
                (UTG, Action::Bet, 40, Flop),
                (BTN, Action::Raise, 120, Flop),
                (BB, Action::Fold, 0, Flop),
            ],
        );
        history.community_cards = board(3);
        let stats = compute_hand_stats(&history);
        let btn = of(&stats, BTN);
        assert!(btn.fold_to_cbet_opp && !btn.fold_to_cbet);
        let bb = of(&stats, BB);
        assert!(!bb.fold_to_cbet_opp, "BB enfrentou o raise, não a c-bet");
    }

    #[test]
    fn river_bluff_shown_at_showdown() {
        let mut history = hand(
            &[BTN, BB],
            &[
                (BTN, Action::Call, 5, Preflop),
                (BB, Action::Check, 0, Preflop),
                (BB, Action::Check, 0, Flop),
                (BTN, Action::Check, 0, Flop),
                (BB, Action::Check, 0, Turn),
                (BTN, Action::Check, 0, Turn),
                (BB, Action::Check, 0, River),
                (BTN, Action::Bet, 20, River),
                (BB, Action::Call, 20, River),
            ],
        );
        history.community_cards = board(5);
        history.end_reason = EndReason::Showdown;
        history.results = vec![
            result(BTN, Some(HandRank::HighCard), 0, 30),
            result(BB, Some(HandRank::OnePair), 60, 30),
        ];
        let stats = compute_hand_stats(&history);
        let btn = of(&stats, BTN);
        assert!(btn.went_to_showdown && !btn.won_at_showdown);
        assert!(btn.river_bet_shown && btn.river_bluff);
        assert_eq!(btn.net_chips, -30);
        let bb = of(&stats, BB);
        assert!(bb.went_to_showdown && bb.won_at_showdown && !bb.river_bet_shown);
        assert_eq!(bb.net_chips, 30);

        // Apostar no river e perder com um par não é blefe.
        history.results[0] = result(BTN, Some(HandRank::OnePair), 0, 30);
        let btn = compute_hand_stats(&history).remove(0);
        assert!(btn.river_bet_shown && !btn.river_bluff);
    }

    #[test]
    fn pineapple_swaps_are_counted_without_cards() {
        let mut history = hand(
            &[BTN, BB],
            &[
                (BTN, Action::Call, 5, Preflop),
                (BB, Action::Check, 0, Preflop),
                (BB, Action::Swap, 0, Flop),
                (BB, Action::Check, 0, Flop),
                (BTN, Action::Keep, 0, Flop),
                (BTN, Action::Check, 0, Flop),
                (BB, Action::Swap, 0, Turn),
                (BB, Action::Bet, 20, Turn),
                (BTN, Action::Fold, 0, Turn),
            ],
        );
        history.community_cards = board(4);
        let stats = compute_hand_stats(&history);
        let bb = of(&stats, BB);
        assert_eq!((bb.swap_opps, bb.swaps), (2, 2));
        let btn = of(&stats, BTN);
        assert_eq!((btn.swap_opps, btn.swaps), (1, 0));
        assert_eq!(bb.postflop_aggressive, 1);
    }

    #[test]
    fn cancelled_hand_has_no_stats() {
        let mut history = hand(&[SB, BB], &[]);
        history.end_reason = EndReason::Cancelled;
        assert!(compute_hand_stats(&history).is_empty());
    }
}
