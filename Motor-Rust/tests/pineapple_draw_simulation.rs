//! Brazilian Pineapple: simulação de referência (6 jogadores até o showdown).
//!
//! Mede a força das mãos vencedoras contra Hold'em e Omaha 4 com a mesma
//! política passiva, a frequência de trocas da heurística pública e o número
//! de decisões por mão. Também confere baralho, cartas e fichas em cada mão.
//! Lento em debug: rode com `--release --features massive-tests -- --nocapture`.
use poker_engine::deck::{
    compare_hands, create_deck, evaluate_hand, evaluate_hand_omaha, evaluate_hand_pineapple_draw,
    pineapple_draw_turn_discard, Card, HandRank, HandResult,
};
use poker_engine::game_loop::{GameLoop, PlayerMove};
use poker_engine::hand_history::GameType;
use poker_engine::pineapple_draw::suggested_swap;
use poker_engine::types::{PineappleRule, PokerVariant, TableConfig};
use rand::{rngs::StdRng, seq::SliceRandom, SeedableRng};
use std::cmp::Ordering;

const PLAYERS: usize = 6;

struct Report {
    winners: [u64; 11],
    hands: u64,
    decisions: u64,
    draw_decisions: u64,
    swaps: u64,
}

fn evaluate(variant: PokerVariant, hole: &[Card], board: &[Card]) -> HandResult {
    match variant {
        PokerVariant::Omaha => evaluate_hand_omaha(hole, board),
        PokerVariant::PineappleDraw => evaluate_hand_pineapple_draw(hole, board),
        _ => evaluate_hand(hole, board),
    }
}

fn simulate(variant: PokerVariant, rule: PineappleRule, hands: u64, seed: u64) -> Report {
    let mut rng = StdRng::seed_from_u64(seed);
    let mut report = Report {
        winners: [0; 11],
        hands,
        decisions: 0,
        draw_decisions: 0,
        swaps: 0,
    };
    for hand in 0..hands {
        let mut game = GameLoop::new(
            TableConfig::new(100, 0, 0)
                .with_small_blind(50)
                .with_poker_variant(variant)
                .with_pineapple_rule(rule),
            format!("sim-{hand}"),
            "Simulação".into(),
            GameType::Cash,
        )
        .with_skip_loss_deflator(true);
        for seat in 0..PLAYERS {
            game.add_player(format!("p{seat}"), 1_000_000);
        }
        game.set_dealer((hand % PLAYERS as u64) as usize);
        let mut deck = create_deck();
        deck.shuffle(&mut rng);
        game.start_hand_with_deck(deck).unwrap();
        while !game.state.is_finished {
            let player = game.state.active_player().unwrap();
            let id = player.id.clone();
            let mv = if game.state.discarding {
                PlayerMove::Discard(None)
            } else if game.state.drawing {
                report.draw_decisions += 1;
                match suggested_swap(&player.hole_cards, &game.state.community_cards) {
                    Some(position) => {
                        report.swaps += 1;
                        PlayerMove::Swap(position)
                    }
                    None => PlayerMove::Keep,
                }
            } else if game.legal_actions(&id).allows("check") {
                PlayerMove::Check
            } else {
                PlayerMove::Call
            };
            report.decisions += 1;
            game.player_action(&id, mv).unwrap();
        }
        // Cartas únicas e completas: privadas, mesa, queimadas, descartes, baralho.
        let mut seen: Vec<Card> = game.state.community_cards.clone();
        seen.extend(&game.state.burn_pile);
        seen.extend(&game.state.discard_pile);
        seen.extend(&game.state.deck);
        for p in &game.state.players {
            // Brazilian Pineapple: três privadas no deal, duas depois do descarte do river.
            let expected = if variant == PokerVariant::PineappleDraw {
                2
            } else {
                variant.hole_card_count()
            };
            assert_eq!(p.hole_cards.len(), expected);
            seen.extend(&p.hole_cards);
        }
        assert_eq!(seen.len(), 52);
        let best = game
            .state
            .players
            .iter()
            .map(|p| evaluate(variant, &p.hole_cards, &game.state.community_cards))
            .max_by(poker_engine::deck::compare_hands)
            .unwrap();
        report.winners[best.rank as usize] += 1;
        let resolution = game.resolve_hand().unwrap();
        let stacks: u64 = game.state.players.iter().map(|p| p.stack).sum();
        assert_eq!(
            stacks + resolution.payouts.values().sum::<u64>() + resolution.rake,
            PLAYERS as u64 * 1_000_000
        );
    }
    report
}

fn print(name: &str, report: &Report) {
    let pct = |count: u64| 100.0 * count as f64 / report.hands as f64;
    let at_least = |rank: HandRank| pct(report.winners[rank as usize..].iter().sum::<u64>());
    println!(
        "{name}: vencedora sequência+ {:.1}% · flush+ {:.1}% · full house+ {:.1}% · \
         trinca ou menos {:.1}% · decisões/mão {:.1}",
        at_least(HandRank::Straight),
        at_least(HandRank::Flush),
        at_least(HandRank::FullHouse),
        100.0 - at_least(HandRank::Straight),
        report.decisions as f64 / report.hands as f64,
    );
    if report.draw_decisions > 0 {
        println!(
            "{name}: trocas {:.1}% das decisões de troca · {:.2} trocas por jogador por mão",
            100.0 * report.swaps as f64 / report.draw_decisions as f64,
            report.swaps as f64 / (report.hands * PLAYERS as u64) as f64,
        );
    }
}

#[test]
#[cfg_attr(
    not(feature = "massive-tests"),
    ignore = "simulação de referência; habilite a feature massive-tests"
)]
fn pineapple_draw_reference_simulation() {
    let hands = 20_000;
    let holdem = simulate(PokerVariant::Holdem, PineappleRule::V4, hands, 11);
    let omaha = simulate(PokerVariant::Omaha, PineappleRule::V4, hands, 12);
    let draw = simulate(PokerVariant::PineappleDraw, PineappleRule::V4, hands, 13);
    // v6 (14/12/2026): rodadas de troca e de descarte antes das apostas; cartas e
    // fichas conferidas mão a mão em `simulate`.
    let v6 = simulate(PokerVariant::PineappleDraw, PineappleRule::V6, hands, 14);
    print("Hold'em", &holdem);
    print("Omaha 4", &omaha);
    print("Brazilian Pineapple (v4)", &draw);
    print("Brazilian Pineapple (v6)", &v6);
    // Referência medida em 11/11/2026, ainda com troca depois das apostas do
    // flop e do turn e descarte no river (20 mil mãos por modalidade, sementes
    // fixas; a troca na vez do jogador, de 20/11, não muda as cartas vistas):
    // vencedora sequência ou melhor em 40,1% (Hold'em), 78,7% (Omaha 4) e 73,0%
    // (Brazilian Pineapple); flush ou melhor em 22,9%, 52,4% e 55,0%. Três
    // privadas com trocas ficam perto do Omaha, bem acima do Hold'em.
    let strong = |r: &Report| r.winners[HandRank::Straight as usize..].iter().sum::<u64>();
    assert!(strong(&draw) > strong(&holdem));
    assert!(draw.swaps > 0);
}

#[test]
fn pineapple_draw_quick_simulation_keeps_cards_and_chips_consistent() {
    for rule in [PineappleRule::V4, PineappleRule::V5, PineappleRule::V6] {
        let report = simulate(PokerVariant::PineappleDraw, rule, 300, 99);
        assert_eq!(report.hands, 300);
        assert!(report.draw_decisions > 0);
        assert!(report.swaps > 0 && report.swaps < report.draw_decisions);
    }
}

/// Ordem do turn (14/12/2026, pedido do proprietário): a v5 troca e depois descarta aberto;
/// a alternativa descarta aberto e depois troca. As duas jogam as mesmas mãos com a mesma mesa
/// (sementes fixas, comunitárias separadas antes das trocas), 6 jogadores até o showdown.
struct TurnOrderReport {
    hands: u64,
    winners: [u64; 11],
    turn_players: u64,
    turn_swaps: u64,
    fresh_discards: u64,
    kept: u64,
    kept_wins: f64,
    kept_strong: u64,
    swapped_wins: f64,
    swapped_strong: u64,
}

/// A mesma ideia de `suggested_swap`, com duas privadas: a candidata é a que menos soma;
/// mantém com sequência ou melhor, ou quando a candidata ainda trabalha (faz par ou fecha
/// quatro do mesmo naipe).
fn two_card_swap(hole: &[Card], board: &[Card]) -> Option<usize> {
    if evaluate_hand(hole, board).rank >= HandRank::Straight {
        return None;
    }
    let alone = |k: usize| evaluate_hand(&[hole[k]], board);
    let spare = match compare_hands(&alone(0), &alone(1)) {
        Ordering::Less => 0,
        Ordering::Greater => 1,
        Ordering::Equal => usize::from(hole[1].rank <= hole[0].rank),
    };
    let card = hole[spare];
    let other = hole[1 - spare];
    if board.iter().chain([&other]).any(|c| c.rank == card.rank) {
        return None;
    }
    if hole
        .iter()
        .chain(board)
        .filter(|c| c.suit == card.suit)
        .count()
        >= 4
    {
        return None;
    }
    Some(spare)
}

fn simulate_turn_order(hands: u64, discard_first: bool, seed: u64) -> TurnOrderReport {
    let mut rng = StdRng::seed_from_u64(seed);
    let mut r = TurnOrderReport {
        hands,
        winners: [0; 11],
        turn_players: 0,
        turn_swaps: 0,
        fresh_discards: 0,
        kept: 0,
        kept_wins: 0.0,
        kept_strong: 0,
        swapped_wins: 0.0,
        swapped_strong: 0,
    };
    for _ in 0..hands {
        let mut deck = create_deck();
        deck.shuffle(&mut rng);
        let board = deck.split_off(deck.len() - 5);
        let mut next = deck.into_iter();
        let mut draw = || next.next().expect("sobram cartas no baralho");
        let mut holes: Vec<Vec<Card>> = (0..PLAYERS)
            .map(|_| (0..3).map(|_| draw()).collect())
            .collect();
        for hole in holes.iter_mut() {
            if let Some(i) = suggested_swap(hole, &board[..3]) {
                hole[i] = draw();
            }
        }
        let turn = &board[..4];
        let mut swapped = [false; PLAYERS];
        for (p, hole) in holes.iter_mut().enumerate() {
            r.turn_players += 1;
            if discard_first {
                let d = pineapple_draw_turn_discard(hole, turn).unwrap();
                hole.remove(d);
                if let Some(i) = two_card_swap(hole, turn) {
                    hole[i] = draw();
                    swapped[p] = true;
                }
            } else {
                let mut fresh = None;
                if let Some(i) = suggested_swap(hole, turn) {
                    hole[i] = draw();
                    fresh = Some(i);
                    swapped[p] = true;
                }
                let d = pineapple_draw_turn_discard(hole, turn).unwrap();
                if fresh == Some(d) {
                    r.fresh_discards += 1;
                }
                hole.remove(d);
            }
            if swapped[p] {
                r.turn_swaps += 1;
            }
        }
        let results: Vec<HandResult> = holes.iter().map(|h| evaluate_hand(h, &board)).collect();
        let best = results.iter().max_by(|a, b| compare_hands(a, b)).unwrap();
        r.winners[best.rank as usize] += 1;
        let tied = results
            .iter()
            .filter(|h| compare_hands(h, best) == Ordering::Equal)
            .count() as f64;
        for (p, hand) in results.iter().enumerate() {
            let share = if compare_hands(hand, best) == Ordering::Equal {
                1.0 / tied
            } else {
                0.0
            };
            let strong = u64::from(hand.rank >= HandRank::TwoPair);
            if swapped[p] {
                r.swapped_wins += share;
                r.swapped_strong += strong;
            } else {
                r.kept += 1;
                r.kept_wins += share;
                r.kept_strong += strong;
            }
        }
    }
    r
}

fn print_turn_order(name: &str, r: &TurnOrderReport) {
    let pct = |n: u64, d: u64| 100.0 * n as f64 / d.max(1) as f64;
    let at_least = |rank: HandRank| pct(r.winners[rank as usize..].iter().sum(), r.hands);
    let swapped = r.turn_players - r.kept;
    println!(
        "{name}: vencedora sequência+ {:.1}% · flush+ {:.1}% · trocam no turn {:.1}% · \
         descarte aberto = carta que acabou de chegar {:.1}%",
        at_least(HandRank::Straight),
        at_least(HandRank::Flush),
        pct(r.turn_swaps, r.turn_players),
        pct(r.fresh_discards, r.turn_players),
    );
    println!(
        "{name}: quem mantém ganha {:.1}% e fecha dois pares+ {:.1}% · \
         quem troca ganha {:.1}% e fecha dois pares+ {:.1}% (média 16,7%)",
        100.0 * r.kept_wins / r.kept.max(1) as f64,
        pct(r.kept_strong, r.kept),
        100.0 * r.swapped_wins / swapped.max(1) as f64,
        pct(r.swapped_strong, swapped),
    );
}

#[test]
#[cfg_attr(
    not(feature = "massive-tests"),
    ignore = "comparação de referência; habilite a feature massive-tests"
)]
fn pineapple_turn_order_comparison() {
    let hands = std::env::var("PINEAPPLE_TURN_ORDER_HANDS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(20_000);
    let v5 = simulate_turn_order(hands, false, 21);
    let first = simulate_turn_order(hands, true, 21);
    print_turn_order("v5 (troca, depois descarte)", &v5);
    print_turn_order("descarte, depois troca", &first);
    assert_eq!(first.fresh_discards, 0);
    assert_eq!(v5.turn_players, hands * PLAYERS as u64);
}
