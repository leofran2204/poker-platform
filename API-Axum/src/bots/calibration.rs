//! Simulador de mesas de bots, só em teste: mede as estatísticas de cada
//! estilo com o mesmo cálculo da mesa real (passo 5b do plano de
//! estatísticas, decisão do proprietário em 06/12/2026).
//!
//! Usa o motor e a decisão dos bots (`decide_for`) sem rede nem banco: monta
//! o mesmo estado que a mesa transmite e aplica a jogada no motor.

use super::{bot_view, decide_for, BotProfile, BotStyle, Personality};
use crate::game_actor::card_to_string;
use crate::player_profile::{classify, PlayerProfile, StatTotals};
use poker_engine::deck::{create_deck, create_short_deck, Card};
use poker_engine::game_loop::{GameLoop, PlayerMove};
use poker_engine::hand_history::GameType;
use poker_engine::player_stats::{compute_hand_stats, PlayerHandStats};
use poker_engine::types::{PokerVariant, TableConfig};

const BIG_BLIND: u64 = 10;

/// xorshift64*: sorteio repetível a partir da semente.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
}

/// Estado cru no formato do ator da mesa; cada bot lê só a própria visão
/// (`bot_view`), como na mesa real.
fn view(gl: &GameLoop) -> serde_json::Value {
    let active = gl.state.active_player().map(|p| p.id.clone());
    serde_json::json!({
        "type": "table_state",
        "is_finished": gl.state.is_finished,
        "hand_id": gl.hand_id,
        "big_blind": gl.config.big_blind,
        "players": gl.state.players.iter().map(|p| serde_json::json!({
            "id": p.id,
            "chips": p.stack,
            "bet": p.current_bet,
            "_legal_actions": gl.legal_actions(&p.id),
            "cards": p.hole_cards.iter().map(card_to_string).collect::<Vec<_>>(),
            "folded": p.has_folded,
            "draw_count": p.draw_count,
            "is_active": active.as_deref() == Some(p.id.as_str()),
            "is_dealer": gl.state.dealer_index == p.seat_index,
        })).collect::<Vec<_>>(),
        "community_cards": gl.state.community_cards.iter().map(card_to_string).collect::<Vec<_>>(),
        "pots": [{"amount": gl.state.total_pot()}],
        "current_bet_to_match": gl.state.current_bet_to_match,
        "min_raise": gl.state.min_raise,
    })
}

/// Fisher-Yates com o sorteio do simulador.
fn shuffled(deck: &[Card], rnd: &mut impl FnMut() -> u64) -> Vec<Card> {
    let mut out = deck.to_vec();
    for i in (1..out.len()).rev() {
        out.swap(i, (rnd() % (i as u64 + 1)) as usize);
    }
    out
}

fn to_move(action: &str, amount: u64) -> PlayerMove {
    match action {
        "fold" => PlayerMove::Fold,
        "check" => PlayerMove::Check,
        "call" => PlayerMove::Call,
        "bet" => PlayerMove::Bet(amount),
        "raise" => PlayerMove::Raise(amount),
        "keep" => PlayerMove::Keep,
        "swap" => PlayerMove::Swap(amount as usize),
        "discard" => PlayerMove::Discard(Some(amount as usize)),
        "auto_discard" => PlayerMove::Discard(None),
        _ => PlayerMove::AllIn,
    }
}

fn add(totals: &mut StatTotals, s: &PlayerHandStats) {
    let count = |flag: bool| i64::from(flag);
    totals.hands += 1;
    totals.vpip += count(s.vpip);
    totals.pfr += count(s.pfr);
    totals.three_bet_opp += count(s.three_bet_opp);
    totals.three_bet += count(s.three_bet);
    totals.limp += count(s.limp);
    totals.preflop_shove += count(s.preflop_shove);
    totals.saw_flop += count(s.saw_flop);
    totals.cbet_opp += count(s.cbet_opp);
    totals.cbet += count(s.cbet);
    totals.fold_to_cbet_opp += count(s.fold_to_cbet_opp);
    totals.fold_to_cbet += count(s.fold_to_cbet);
    totals.triple_barrel_opp += count(s.triple_barrel_opp);
    totals.triple_barrel += count(s.triple_barrel);
    totals.postflop_aggressive += i64::from(s.postflop_aggressive);
    totals.postflop_calls += i64::from(s.postflop_calls);
    totals.went_to_showdown += count(s.went_to_showdown);
    totals.river_bet_shown += count(s.river_bet_shown);
    totals.river_bluff += count(s.river_bluff);
    totals.swap_opps += i64::from(s.swap_opps);
    totals.swaps += i64::from(s.swaps);
    totals.profit_bb += s.net_chips as f64 / BIG_BLIND as f64;
    totals.profit_hands += 1;
}

/// Joga `hands` mãos numa mesa com os estilos dados, girando o botão.
/// Toda mão começa com `stack_bb` big blinds em cada assento, para o lucro de
/// uma mão não mudar o jogo da seguinte. Devolve as somas de cada assento.
pub(super) fn simulate(
    styles: &[BotStyle],
    variant: PokerVariant,
    stack_bb: u64,
    hands: usize,
    seed: u64,
) -> Vec<(BotStyle, StatTotals)> {
    let mut rng = Rng(seed | 1);
    let mut rnd = move || rng.next();
    let ids: Vec<String> = (0..styles.len())
        .map(|seat| format!("{}-{seat}", styles[seat].label()))
        .collect();
    let mut profiles: Vec<BotProfile> = styles
        .iter()
        .map(|style| {
            // Sem o jeito individual: a medição é do estilo, não de um bot.
            let mut profile = BotProfile::new(*style, rnd());
            profile.jitter = 0;
            profile
        })
        .collect();
    let mut totals = vec![StatTotals::default(); styles.len()];
    let config = TableConfig::new(BIG_BLIND, 0, 0)
        .with_small_blind(BIG_BLIND / 2)
        .with_poker_variant(variant)
        // Calibra os bots na regra vigente do Brazilian Pineapple (v5 desde 08/12/2026).
        .with_pineapple_rule(poker_engine::types::PineappleRule::CURRENT);
    // Baralho embaralhado pela semente: a mesma semente repete as mesmas mãos.
    let deck = if variant.uses_short_deck() {
        create_short_deck()
    } else {
        create_deck()
    };
    for hand in 0..hands {
        let mut gl = GameLoop::new(
            config.clone(),
            format!("sim-{hand}"),
            "sim".into(),
            GameType::Cash,
        )
        // O Loss Deflator calcula equity por sorteio e não muda as marcas.
        .with_skip_loss_deflator(true);
        for id in &ids {
            gl.add_player(id.clone(), stack_bb * BIG_BLIND);
        }
        gl.set_dealer(hand % styles.len());
        gl.start_hand_with_deck(shuffled(&deck, &mut rnd))
            .expect("mão começa");
        let mut steps = 0;
        while !gl.state.is_finished && steps < 500 {
            steps += 1;
            let Some(active) = gl.state.active_player().map(|p| p.id.clone()) else {
                break;
            };
            let seat = ids
                .iter()
                .position(|id| *id == active)
                .expect("bot sentado");
            let raw = view(&gl);
            // Na mesa real todo bot lê todo estado (filtrado); aqui, a cada jogada.
            for (profile, id) in profiles.iter_mut().zip(&ids) {
                profile.observe(&bot_view(raw.clone(), id), id);
            }
            profiles[seat].tick_mood(&mut rnd);
            let state = bot_view(raw, &active);
            let chosen = decide_for(
                &state,
                &active,
                variant.as_str(),
                &mut profiles[seat],
                &mut rnd,
            )
            .map(|(action, amount)| to_move(&action, amount))
            .unwrap_or(PlayerMove::Fold);
            if gl.player_action(&active, chosen).is_err()
                && gl.player_action(&active, PlayerMove::Check).is_err()
            {
                let _ = gl.player_action(&active, PlayerMove::Fold);
            }
        }
        let resolution = gl.resolve_hand().expect("mão resolvida");
        gl.finalize_history(&resolution);
        if let Some(history) = gl.history.as_ref() {
            for stats in compute_hand_stats(history) {
                if let Some(seat) = ids.iter().position(|id| *id == stats.player_id) {
                    add(&mut totals[seat], &stats);
                }
            }
        }
    }
    styles.iter().copied().zip(totals).collect()
}

/// Soma os assentos do mesmo estilo e monta o perfil de cada estilo.
pub(super) fn profiles_by_style(
    seats: &[(BotStyle, StatTotals)],
    variant: PokerVariant,
    game_type: &str,
) -> Vec<(BotStyle, StatTotals, PlayerProfile)> {
    let mut merged: Vec<(BotStyle, StatTotals)> = Vec::new();
    for (style, totals) in seats {
        match merged.iter_mut().find(|(s, _)| s == style) {
            Some((_, sum)) => {
                sum.hands += totals.hands;
                sum.vpip += totals.vpip;
                sum.pfr += totals.pfr;
                sum.three_bet_opp += totals.three_bet_opp;
                sum.three_bet += totals.three_bet;
                sum.limp += totals.limp;
                sum.preflop_shove += totals.preflop_shove;
                sum.saw_flop += totals.saw_flop;
                sum.cbet_opp += totals.cbet_opp;
                sum.cbet += totals.cbet;
                sum.fold_to_cbet_opp += totals.fold_to_cbet_opp;
                sum.fold_to_cbet += totals.fold_to_cbet;
                sum.triple_barrel_opp += totals.triple_barrel_opp;
                sum.triple_barrel += totals.triple_barrel;
                sum.postflop_aggressive += totals.postflop_aggressive;
                sum.postflop_calls += totals.postflop_calls;
                sum.went_to_showdown += totals.went_to_showdown;
                sum.river_bet_shown += totals.river_bet_shown;
                sum.river_bluff += totals.river_bluff;
                sum.swap_opps += totals.swap_opps;
                sum.swaps += totals.swaps;
                sum.profit_bb += totals.profit_bb;
                sum.profit_hands += totals.profit_hands;
            }
            None => merged.push((*style, totals.clone())),
        }
    }
    merged
        .into_iter()
        .map(|(style, totals)| {
            let profile = classify(&totals, variant.as_str(), game_type);
            (style, totals, profile)
        })
        .collect()
}

fn hands_from_env(default: usize) -> usize {
    std::env::var("SIM_HANDS")
        .ok()
        .and_then(|n| n.parse().ok())
        .unwrap_or(default)
}

/// Semente da simulação; `SIM_SEED` troca para conferir outra sequência.
fn seed_from_env() -> u64 {
    std::env::var("SIM_SEED")
        .ok()
        .and_then(|n| n.parse().ok())
        .unwrap_or(20_261_206)
}

fn style(spec: &str) -> BotStyle {
    BotStyle::parse(spec).expect("estilo válido")
}

fn print_profiles(rows: &[(BotStyle, StatTotals, PlayerProfile)]) {
    for (style, totals, profile) in rows {
        println!(
            "{:<20} mãos {:>5} · VPIP {:?} · PFR {:?} · 3-bet {:?} · limp {:?} · c-bet {:?} · fold c-bet {:?} · WTSD {:?} · AF {:?} · blefe river {}/{} · trocas {}/{} · bb/100 {:>6.1} · selo {:?} · marcas {:?}",
            style.label(),
            totals.hands,
            profile.vpip,
            profile.pfr,
            profile.three_bet,
            profile.limp,
            profile.cbet,
            profile.fold_to_cbet,
            profile.wtsd,
            profile.aggression,
            totals.river_bluff,
            totals.river_bet_shown,
            totals.swaps,
            totals.swap_opps,
            totals.profit_bb * 100.0 / totals.hands.max(1) as f64,
            profile.selo.map(|s| s.label()),
            profile.traits.iter().map(|t| t.label()).collect::<Vec<_>>(),
        );
    }
}

/// Selo só pelo estilo: tira o lucro, que só o Tubarão precisa.
fn style_selo(totals: &StatTotals, game_type: &str) -> Option<&'static str> {
    let mut no_profit = totals.clone();
    no_profit.profit_hands = 0;
    classify(&no_profit, "holdem", game_type)
        .selo
        .map(|s| s.label())
}

/// Mesas da medição e do gabarito: variante, stack inicial, tipo de jogo e
/// estilos sentados. Cada estilo e cada característica aparece em uma mesa.
const TABLES: [(PokerVariant, u64, &str, [&str; 6]); 5] = [
    (
        PokerVariant::Holdem,
        100,
        "cash",
        ["nit", "tag", "lag", "station", "maniac", "loose_passive"],
    ),
    (
        PokerVariant::Holdem,
        100,
        "cash",
        ["shark", "tag", "lag", "station", "loose_passive", "nit"],
    ),
    (
        PokerVariant::Holdem,
        100,
        "cash",
        [
            "tag+limp",
            "tag+3bet",
            "lag+blefa_river",
            "tag+folda_cbet",
            "station",
            "loose_passive",
        ],
    ),
    (
        PokerVariant::Holdem,
        18,
        "tournament",
        ["tag+shova", "lag+shova", "tag", "lag", "station", "nit"],
    ),
    (
        PokerVariant::PineappleDraw,
        100,
        "cash",
        [
            "tag+troca_pouco",
            "lag+troca_muito",
            "tag",
            "lag",
            "station",
            "nit",
        ],
    ),
];

#[test]
#[ignore = "Medição: imprime as estatísticas de cada estilo de bot"]
fn measure_styles() {
    let hands = hands_from_env(3_000);
    let started = std::time::Instant::now();
    for (index, (variant, stack_bb, game_type, table)) in TABLES.iter().enumerate() {
        let styles: Vec<BotStyle> = table.iter().map(|s| style(s)).collect();
        let seats = simulate(
            &styles,
            *variant,
            *stack_bb,
            hands,
            seed_from_env() + index as u64,
        );
        println!("— {} · {stack_bb} bb · {game_type}", variant.as_str());
        print_profiles(&profiles_by_style(&seats, *variant, game_type));
    }
    println!("{hands} mãos por mesa em {:?}", started.elapsed());
}

/// Faixa-alvo de VPIP e de PFR (em %) e o selo de cada estilo, aprovados
/// pelo proprietário em 06/12/2026. O Tubarão joga entre o apertado e o
/// solto agressivo; o selo dele depende de lucro, que nenhum estilo garante.
fn target(personality: Personality) -> ((f64, f64), (f64, f64), &'static str) {
    use Personality::*;
    match personality {
        Nit => ((10.0, 14.0), (8.0, 12.0), "Nit"),
        Tag => ((18.0, 24.0), (15.0, 20.0), "Apertado-agressivo"),
        Lag => ((28.0, 35.0), (22.0, 28.0), "Solto-agressivo"),
        Maniac => ((45.0, 100.0), (35.0, 100.0), "Maníaco"),
        Station => ((40.0, 55.0), (5.0, 10.0), "Pagador"),
        LoosePassive => ((35.0, 45.0), (5.0, 12.0), "Solto-passivo"),
        Shark => ((20.0, 30.0), (16.0, 26.0), "Tubarão"),
    }
}

/// Marcas que o estilo ganha sozinho, sem característica configurada.
fn natural_traits(personality: Personality) -> &'static [&'static str] {
    match personality {
        Personality::Nit => &["Folda fácil para c-bet"],
        Personality::Station => &["Entra de limp"],
        Personality::LoosePassive => &["Entra de limp", "Folda fácil para c-bet"],
        Personality::Maniac => &["Dá muito 3-bet"],
        _ => &[],
    }
}

/// Marca do perfil público que cada característica do bot produz.
fn trait_label(name: &str) -> Option<&'static str> {
    Some(match name {
        "blefa_river" => "Blefa muito no river",
        "limp" => "Entra de limp",
        "3bet" => "Dá muito 3-bet",
        "folda_cbet" => "Folda fácil para c-bet",
        "shova" => "Shova ou folda",
        "troca_pouco" => "Quase não troca",
        "troca_muito" => "Troca muito",
        _ => return None,
    })
}

/// Gabarito do passo 5b: cada característica produz a marca dela na mesa
/// em que está; nenhum bot ganha marca que não tem; e cada estilo, somado nas
/// duas mesas fundas de Hold'em (6.000 mãos), cai na faixa e no selo dele.
#[test]
fn every_bot_style_gets_its_badge_and_traits() {
    let mut failures = Vec::new();
    let mut deep_seats: Vec<(BotStyle, StatTotals)> = Vec::new();
    for (index, (variant, stack_bb, game_type, table)) in TABLES.iter().enumerate() {
        let styles: Vec<BotStyle> = table.iter().map(|s| style(s)).collect();
        let seats = simulate(
            &styles,
            *variant,
            *stack_bb,
            3_000,
            seed_from_env() + index as u64,
        );
        let deep_holdem_cash = *variant == PokerVariant::Holdem && *stack_bb == 100;
        for (style, totals, profile) in profiles_by_style(&seats, *variant, game_type) {
            let name = style.label();
            let marks: Vec<&str> = profile.traits.iter().map(|t| t.label()).collect();
            let wanted: Vec<&str> = style
                .traits
                .names()
                .into_iter()
                .filter_map(trait_label)
                .collect();
            for mark in &wanted {
                if !marks.contains(mark) {
                    failures.push(format!("{name}: faltou a marca «{mark}» ({marks:?})"));
                }
            }
            if !wanted.is_empty() {
                continue;
            }
            for mark in [
                "Shova ou folda",
                "Quase não troca",
                "Troca muito",
                "Blefa muito no river",
            ] {
                if marks.contains(&mark) {
                    failures.push(format!("{name}: marca «{mark}» sem a característica"));
                }
            }
            if deep_holdem_cash {
                deep_seats.push((style, totals));
            }
        }
    }
    for (style, totals, profile) in profiles_by_style(&deep_seats, PokerVariant::Holdem, "cash") {
        let name = style.label();
        let natural = natural_traits(style.personality);
        for mark in profile.traits.iter().map(|t| t.label()) {
            if !natural.contains(&mark) {
                failures.push(format!("{name}: marca «{mark}» sem a característica"));
            }
        }
        let ((vpip_lo, vpip_hi), (pfr_lo, pfr_hi), selo) = target(style.personality);
        let percent = |n: i64| n as f64 * 100.0 / totals.hands.max(1) as f64;
        let (vpip, pfr) = (percent(totals.vpip), percent(totals.pfr));
        if !(vpip_lo..=vpip_hi).contains(&vpip) || !(pfr_lo..=pfr_hi).contains(&pfr) {
            failures.push(format!(
                "{name}: VPIP {vpip:.1} / PFR {pfr:.1} fora da faixa"
            ));
        }
        let by_style = style_selo(&totals, "cash");
        if style.personality == Personality::Shark {
            // O selo Tubarão depende de lucro, que nenhum estilo garante:
            // com +5 bb a cada 100 mãos, Tubarão; abaixo, o selo do estilo agressivo.
            let aggressive = matches!(by_style, Some("Apertado-agressivo" | "Solto-agressivo"));
            let got = profile.selo.map(|s| s.label());
            let bb_per_100 = totals.profit_bb * 100.0 / totals.profit_hands.max(1) as f64;
            let expected = if bb_per_100 >= crate::player_profile::MIN_BB_PER_100_TUBARAO {
                Some(selo)
            } else {
                by_style
            };
            if !aggressive || got != expected {
                failures.push(format!("{name}: selo {got:?}, esperado {expected:?}"));
            }
        } else if by_style != Some(selo) {
            failures.push(format!("{name}: selo {by_style:?}, esperado {selo}"));
        }
    }
    assert!(failures.is_empty(), "{failures:#?}");
}
