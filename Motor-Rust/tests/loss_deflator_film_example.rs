//! Mão do teaser do Loss Deflator conferida contra o motor.
//! Mesa PM · NL 0,75/1,50 de Texas Hold'em (migration 053): rake de 5%,
//! cap de R$ 0,75 no heads-up, R$ 1,50 com 3 ou 4 jogadores e R$ 2,50 com 5 ou mais.
//! Ana tem Par de Ases, Caio tem Par de Reis, os dois vão all-in antes do flop
//! e um rei no river dá a mão a Caio.
use poker_engine::deck::{create_deck, Card, Rank, Suit};
use poker_engine::game_loop::{GameLoop, PlayerMove};
use poker_engine::hand_history::GameType;
use poker_engine::loss_deflator::LossDeflatorTier;
use poker_engine::types::{PokerVariant, RakeCapSchedule, TableConfig};
use serde_json::Value;

fn card(code: &str) -> Card {
    let rank = match code.as_bytes()[0] {
        b'A' => Rank::Ace,
        b'K' => Rank::King,
        b'Q' => Rank::Queen,
        b'J' => Rank::Jack,
        b'T' => Rank::Ten,
        n => Rank::try_from(n - b'0').unwrap(),
    };
    let suit = match code.as_bytes()[1] {
        b'h' => Suit::Hearts,
        b'd' => Suit::Diamonds,
        b'c' => Suit::Clubs,
        b's' => Suit::Spades,
        _ => panic!("naipe desconhecido"),
    };
    Card { rank, suit }
}

/// Baralho na ordem do motor: duas voltas de cartas fechadas na ordem dos assentos,
/// queima, flop, queima, turn, queima, river e o resto do baralho.
fn deck(order: &[&str]) -> Vec<Card> {
    let mut cards: Vec<Card> = order.iter().map(|code| card(code)).collect();
    for c in create_deck() {
        if !cards.contains(&c) {
            cards.push(c);
        }
    }
    cards
}

fn script() -> Value {
    serde_json::from_str(include_str!(
        "../../ZeroTiltCurso/editorial/motion/src/data/loss-deflator-teaser.json"
    ))
    .unwrap()
}

fn scene(script: &Value, id: &str) -> Value {
    script["scenes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|scene| scene["id"] == id)
        .cloned()
        .unwrap_or_else(|| panic!("cena {id} fora do roteiro"))
}

/// O roteiro do vídeo mostra as mesmas cartas, apostas e valores que o motor calcula.
#[test]
fn teaser_script_matches_the_engine_hand() {
    let script = script();
    let deal = scene(&script, "d02");
    let hands: Vec<Vec<String>> = deal["visual"]["players"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| serde_json::from_value(p["cards"].clone()).unwrap())
        .collect();
    assert_eq!(
        hands,
        [["As", "Ah"], ["7c", "2d"], ["Kd", "Kc"], ["9s", "4h"]]
    );
    let moves: Vec<(String, i64, u64)> = deal["visual"]["events"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["to"].is_u64())
        .map(|e| {
            (
                e["type"].as_str().unwrap().to_string(),
                e["player"].as_i64().unwrap(),
                e["to"].as_u64().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        moves,
        [
            ("post".into(), 2, 75),
            ("post".into(), 3, 150),
            ("raise".into(), 0, 450),
            ("allin".into(), 2, 15000),
            ("call".into(), 0, 15000),
        ]
    );
    let board: Vec<String> = scene(&script, "d04")["visual"]["events"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["type"] == "board")
        .flat_map(|e| serde_json::from_value::<Vec<String>>(e["cards"].clone()).unwrap())
        .collect();
    assert_eq!(board, ["Qc", "8d", "3s", "5h", "Ks"]);
    let metrics: Vec<String> = scene(&script, "d05")["visual"]["metrics"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m[1].as_str().unwrap().to_string())
        .collect();
    // Os vídeos mostram fichas, sem «R$» (decisão do dono, 10/12/2026).
    assert_eq!(metrics, ["301,50", "− 1,50", "300,00", "75,00"]);
    let payout = scene(&script, "d06");
    assert_eq!(payout["visual"]["pot"], 30000);
    let awards: Vec<(i64, u64)> = payout["visual"]["events"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["type"] == "award")
        .map(|e| {
            (
                e["players"][0].as_i64().unwrap(),
                e["amounts"][0].as_u64().unwrap(),
            )
        })
        .collect();
    assert_eq!(awards, [(2, 22500), (0, 7500)]);
}

#[test]
fn aces_lose_to_kings_and_the_deflator_returns_part_of_the_net_pot() {
    let config = TableConfig::new(150, 500, 250)
        .with_small_blind(75)
        .with_poker_variant(PokerVariant::parse("holdem"))
        .with_rake_cap_schedule(RakeCapSchedule {
            heads_up: 75,
            three_to_four: 150,
            five_plus: 250,
        });
    let mut game = GameLoop::new(
        config,
        "teaser-loss-deflator".into(),
        "PM · NL 0,75/1,50".into(),
        GameType::Cash,
    );
    // Assentos na ordem do vídeo: Ana (você), Beto (botão), Caio (small blind), Duda (big blind).
    for id in ["Ana", "Beto", "Caio", "Duda"] {
        game.add_player(id.into(), 15000);
    }
    game.set_dealer(1);
    game.start_hand_with_deck(deck(&[
        "As", "7c", "Kd", "9s", // primeira volta: Ana, Beto, Caio, Duda
        "Ah", "2d", "Kc", "4h", // segunda volta
        "Jd", "Qc", "8d", "3s", // queima e flop
        "6c", "5h", // queima e turn
        "Th", "Ks", // queima e river
    ]))
    .unwrap();
    game.player_action("Ana", PlayerMove::Raise(450)).unwrap();
    assert_eq!(game.state.players[0].current_bet, 450);
    game.player_action("Beto", PlayerMove::Fold).unwrap();
    game.player_action("Caio", PlayerMove::AllIn).unwrap();
    game.player_action("Duda", PlayerMove::Fold).unwrap();
    game.player_action("Ana", PlayerMove::Call).unwrap();
    assert!(game.state.is_finished);
    let result = game.resolve_hand().unwrap();
    let deflator = result
        .loss_deflator
        .clone()
        .expect("Ana recebe o Loss Deflator");
    // Pote de R$ 301,50 (o big blind de Duda fica no pote), rake de R$ 1,50 (teto de 3 ou 4
    // jogadores), pote líquido de R$ 300,00 e 25% de volta para Ana: R$ 75,00.
    assert_eq!(result.pots.iter().map(|p| p.amount).sum::<u64>(), 30150);
    assert_eq!(result.rake, 150);
    assert_eq!(deflator.loser_id, "Ana");
    assert_eq!(deflator.winner_id, "Caio");
    assert!(
        (0.812..0.813).contains(&deflator.loser_equity),
        "equity {}",
        deflator.loser_equity
    );
    assert_eq!(deflator.tier, LossDeflatorTier::TwentyFivePercent);
    assert_eq!(deflator.eligible_pot_total, 30000);
    assert_eq!(deflator.cashback, 7500);
    assert_eq!(result.payouts["Caio"], 22500);
    assert_eq!(result.payouts["Ana"], 7500);
}

/// Exemplo do capítulo Loss Deflator do vídeo Regras na prática (Brazilian Pineapple v5).
/// Mesa PM · Brazilian Pineapple 0,50 (migration 062): blinds de R$ 0,50, rake de 5% com teto
/// de R$ 3,00 para 3 ou 4 jogadores. Ana e Beto chegam ao turn com R$ 19,50 cada; Ana vai all-in
/// com trinca de reis, Beto paga com dama e valete e acerta o dez do river.
#[test]
fn pineapple_turn_all_in_returns_35_percent_of_the_net_pot() {
    use poker_engine::types::PineappleRule;
    let config = TableConfig::new(50, 500, 500)
        .with_small_blind(50)
        .with_poker_variant(PokerVariant::PineappleDraw)
        .with_pineapple_rule(PineappleRule::V5)
        .with_rake_cap_schedule(RakeCapSchedule {
            heads_up: 150,
            three_to_four: 300,
            five_plus: 500,
        });
    let mut game = GameLoop::new(
        config,
        "rules-loss-deflator".into(),
        "PM · Brazilian Pineapple 0,50".into(),
        GameType::Cash,
    );
    // Assentos na ordem do vídeo: Ana (small blind), Beto (big blind), Caio, Duda (botão).
    for (id, stack) in [
        ("Ana", 3000),
        ("Beto", 3000),
        ("Caio", 7500),
        ("Duda", 7500),
    ] {
        game.add_player(id.into(), stack);
    }
    game.set_dealer(3);
    game.start_hand_with_deck(deck(&[
        "Ks", "Qc", "8s", "Ac", // primeira volta: Ana, Beto, Caio, Duda
        "Kd", "Jc", "6h", "4s", // segunda volta
        "7c", "4d", "3c", "2d", // terceira volta
        "Jd", "Kh", "9s", "2c", // queima e flop
        "3h", // carta que Beto recebe na troca do flop
        "Js", "5d", // queima e turn
        "Qs", "Td", // queima e river
    ]))
    .unwrap();
    for (id, mv) in [
        ("Caio", PlayerMove::Fold),
        ("Duda", PlayerMove::Fold),
        ("Ana", PlayerMove::Raise(150)),
        ("Beto", PlayerMove::Raise(350)),
        ("Ana", PlayerMove::Call),
        // Flop: Ana mantém e aposta o pote; Beto troca o quatro e paga.
        ("Ana", PlayerMove::Keep),
        ("Ana", PlayerMove::Bet(700)),
        ("Beto", PlayerMove::Swap(2)),
        ("Beto", PlayerMove::Call),
        // Turn: os dois mantêm, descartam a terceira carta e Ana vai all-in.
        ("Ana", PlayerMove::Keep),
        ("Ana", PlayerMove::Discard(Some(2))),
        ("Ana", PlayerMove::AllIn),
        ("Beto", PlayerMove::Keep),
        ("Beto", PlayerMove::Discard(Some(2))),
        ("Beto", PlayerMove::Call),
    ] {
        game.player_action(id, mv.clone())
            .unwrap_or_else(|e| panic!("{id} {mv:?}: {e:?}"));
    }
    assert!(game.state.is_finished);
    let result = game.resolve_hand().unwrap();
    let deflator = result
        .loss_deflator
        .clone()
        .expect("Ana recebe o Loss Deflator");
    // Pote de R$ 60,00, rake de R$ 3,00, pote líquido de R$ 57,00; Ana tinha 40 de 44 rivers (90,9%)
    // e recebe 35%: R$ 19,95. Beto leva R$ 37,05.
    assert_eq!(result.pots.iter().map(|p| p.amount).sum::<u64>(), 6000);
    assert_eq!(result.rake, 300);
    assert_eq!(
        (deflator.loser_id.as_str(), deflator.winner_id.as_str()),
        ("Ana", "Beto")
    );
    assert!(
        (deflator.loser_equity - 40.0 / 44.0).abs() < 1e-9,
        "equity {}",
        deflator.loser_equity
    );
    assert_eq!(deflator.tier, LossDeflatorTier::ThirtyFivePercent);
    assert_eq!(deflator.eligible_pot_total, 5700);
    assert_eq!(deflator.cashback, 1995);
    assert_eq!(result.payouts["Beto"], 3705);
    assert_eq!(result.payouts["Ana"], 1995);

    // O vídeo Regras na prática mostra a mesma mão e a mesma conta.
    let rules: Value = serde_json::from_str(include_str!(
        "../../ZeroTiltCurso/editorial/motion/src/data/pineapple-draw-rules.json"
    ))
    .unwrap();
    let hand = scene(&rules, "r27b");
    assert_eq!(hand["visual"]["pot"], 2100);
    let stacks: Vec<u64> = hand["visual"]["players"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["stack"].as_u64().unwrap())
        .collect();
    assert_eq!(&stacks[..2], [1950, 1950]);
    let hands: Vec<Vec<String>> = hand["visual"]["players"]
        .as_array()
        .unwrap()
        .iter()
        .take(2)
        .map(|p| serde_json::from_value(p["cards"].clone()).unwrap())
        .collect();
    assert_eq!(hands, [["Ks", "Kd", "7c"], ["Qc", "Jc", "3h"]]);
    let board: Vec<String> = hand["visual"]["board"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c.as_str().unwrap().to_string())
        .chain(
            hand["visual"]["events"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|e| e["type"] == "board")
                .flat_map(|e| serde_json::from_value::<Vec<String>>(e["cards"].clone()).unwrap()),
        )
        .collect();
    assert_eq!(board, ["Kh", "9s", "2c", "5d", "Td"]);
    let metrics: Vec<String> = scene(&rules, "r27c")["visual"]["metrics"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m[1].as_str().unwrap().to_string())
        .collect();
    // Os vídeos mostram fichas, sem «R$» (decisão do dono, 10/12/2026).
    assert_eq!(metrics, ["60,00", "− 3,00", "57,00", "19,95"]);
}

/// v6 (14/12/2026): a mesma mão com troca e descarte em rodadas completas antes das apostas.
/// A ordem das ações muda, as cartas não: o Loss Deflator devolve os mesmos 35% a Ana.
#[test]
fn pineapple_v6_turn_all_in_returns_the_same_35_percent() {
    use poker_engine::types::PineappleRule;
    let config = TableConfig::new(50, 500, 500)
        .with_small_blind(50)
        .with_poker_variant(PokerVariant::PineappleDraw)
        .with_pineapple_rule(PineappleRule::V6)
        .with_rake_cap_schedule(RakeCapSchedule {
            heads_up: 150,
            three_to_four: 300,
            five_plus: 500,
        });
    let mut game = GameLoop::new(
        config,
        "rules-loss-deflator-v6".into(),
        "PM · Brazilian Pineapple 0,50".into(),
        GameType::Cash,
    );
    for (id, stack) in [
        ("Ana", 3000),
        ("Beto", 3000),
        ("Caio", 7500),
        ("Duda", 7500),
    ] {
        game.add_player(id.into(), stack);
    }
    game.set_dealer(3);
    game.start_hand_with_deck(deck(&[
        "Ks", "Qc", "8s", "Ac", "Kd", "Jc", "6h", "4s", "7c", "4d", "3c", "2d", "Jd", "Kh", "9s",
        "2c", "3h", "Js", "5d", "Qs", "Td",
    ]))
    .unwrap();
    for (id, mv) in [
        ("Caio", PlayerMove::Fold),
        ("Duda", PlayerMove::Fold),
        ("Ana", PlayerMove::Raise(150)),
        ("Beto", PlayerMove::Raise(350)),
        ("Ana", PlayerMove::Call),
        // Flop: rodada de troca (Ana mantém, Beto troca o quatro), depois as apostas.
        ("Ana", PlayerMove::Keep),
        ("Beto", PlayerMove::Swap(2)),
        ("Ana", PlayerMove::Bet(700)),
        ("Beto", PlayerMove::Call),
        // Turn: rodada de troca, rodada de descarte aberto e só então Ana vai all-in.
        ("Ana", PlayerMove::Keep),
        ("Beto", PlayerMove::Keep),
        ("Ana", PlayerMove::Discard(Some(2))),
        ("Beto", PlayerMove::Discard(Some(2))),
        ("Ana", PlayerMove::AllIn),
        ("Beto", PlayerMove::Call),
    ] {
        game.player_action(id, mv.clone())
            .unwrap_or_else(|e| panic!("{id} {mv:?}: {e:?}"));
    }
    assert!(game.state.is_finished);
    let result = game.resolve_hand().unwrap();
    let deflator = result
        .loss_deflator
        .clone()
        .expect("Ana recebe o Loss Deflator");
    assert_eq!(result.pots.iter().map(|p| p.amount).sum::<u64>(), 6000);
    assert_eq!(result.rake, 300);
    assert!(
        (deflator.loser_equity - 40.0 / 44.0).abs() < 1e-9,
        "equity {}",
        deflator.loser_equity
    );
    assert_eq!(deflator.tier, LossDeflatorTier::ThirtyFivePercent);
    assert_eq!(deflator.cashback, 1995);
    assert_eq!(result.payouts["Beto"], 3705);
    assert_eq!(result.payouts["Ana"], 1995);
}
