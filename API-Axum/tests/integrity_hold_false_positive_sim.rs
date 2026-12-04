//! Falso positivo da trava do cashback cruzado (regra de 04/12/2026).
//!
//! Jogadores honestos jogam juntos com o motor de verdade e o Loss Deflator ligado,
//! nas duas mesas de Hold'em do catálogo de Jogo Real. Ao fim de cada mão com cashback,
//! o par perdedor/ganhador é medido com a regra da trava
//! (`antifraud_report::deflator_hold`: alerta mais 10 mãos com cashback a cada 100
//! jogadas juntos), como faz o ator da mesa. O alerta antigo, sem a frequência
//! (`deflator_alert`), sai ao lado para comparar. O par conta como
//! travado na primeira vez que passa da regra.
//!
//! O resultado sai por marco de mãos jogadas juntos, por mesa, ocupação e estilo de
//! jogo. Um par de conluio (os dois vão all-in em toda mão) mede o outro lado: em
//! quantas mãos ele é pego. Não usa banco.
//!
//! `cargo test --release --test integrity_hold_false_positive_sim -- --ignored --nocapture`
//! Variáveis: `SIM_HANDS` (padrão 5000), `SIM_TABLES_6` (20), `SIM_TABLES_HU` (40),
//! `SIM_TABLES_COLLUSION` (4) e `SIM_COLLUSION_HANDS` (60).
//! Custo: cerca de 2,3 s de CPU por mão, quase tudo na equity de 500 mil sorteios do
//! all-in pré-flop; dimensione pelo número de núcleos.

use std::collections::HashMap;

use poker_api::antifraud_report::{deflator_alert, deflator_hold};
use poker_engine::game_loop::{GameLoop, PlayerMove};
use poker_engine::hand_history::GameType;
use poker_engine::types::TableConfig;

const CHECKPOINTS: [u32; 6] = [100, 250, 500, 1_000, 2_500, 5_000];
const RAKE_BPS: u16 = 500;
const RAKE_CAP: u64 = 10_000;

struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Self {
        Self(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1)
    }

    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    fn percent(&mut self) -> u32 {
        (self.next() % 100) as u32
    }
}

#[derive(Clone, Copy)]
struct Stake {
    name: &'static str,
    big_blind: u64,
    buy_in: u64,
}

/// Mesas de Hold'em do catálogo (`STATUS_OPERACIONAL.json`), com 100 big blinds.
const STAKES: [Stake; 2] = [
    Stake {
        name: "NL 0,25 (R$ 25)",
        big_blind: 25,
        buy_in: 2_500,
    },
    Stake {
        name: "NL 0,75/1,50 (R$ 150)",
        big_blind: 150,
        buy_in: 15_000,
    },
];

/// Chances, por decisão, de desistir, aumentar e ir all-in. O resto paga ou passa.
#[derive(Clone, Copy)]
struct Profile {
    name: &'static str,
    fold: u32,
    raise: u32,
    shove: u32,
}

const PROFILES: [Profile; 3] = [
    Profile {
        name: "tranquilo",
        fold: 45,
        raise: 8,
        shove: 1,
    },
    Profile {
        name: "padrao",
        fold: 35,
        raise: 12,
        shove: 3,
    },
    Profile {
        name: "agressivo",
        fold: 25,
        raise: 18,
        shove: 7,
    },
];

const COLLUSION: Profile = Profile {
    name: "conluio",
    fold: 0,
    raise: 0,
    shove: 100,
};

#[derive(Default, Clone)]
struct PairStats {
    deflator_hands: i64,
    cashback: i64,
    gross: f64,
    net_a_to_b: f64,
    held_at: Option<u32>,
    alert_at: Option<u32>,
}

fn env_u32(name: &str, default: u32) -> u32 {
    std::env::var(name)
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(default)
}

fn choose(rng: &mut Rng, profile: Profile, to_call: u64, big_blind: u64) -> PlayerMove {
    let roll = rng.percent();
    if roll < profile.shove {
        return PlayerMove::AllIn;
    }
    if to_call == 0 {
        if roll < profile.shove + profile.raise {
            PlayerMove::Bet(big_blind * 3)
        } else {
            PlayerMove::Check
        }
    } else if roll < profile.shove + profile.fold {
        PlayerMove::Fold
    } else if roll < profile.shove + profile.fold + profile.raise {
        PlayerMove::Raise(to_call.max(big_blind) * 2)
    } else {
        PlayerMove::Call
    }
}

fn play_hand(gl: &mut GameLoop, rng: &mut Rng, profile: Profile, big_blind: u64) {
    let mut steps = 0u32;
    while !gl.state.is_finished && steps < 2_000 {
        steps += 1;
        let Some(active) = gl.state.active_player().map(|p| p.id.clone()) else {
            break;
        };
        let to_call = gl
            .state
            .players
            .iter()
            .find(|p| p.id == active)
            .map(|p| gl.state.current_bet_to_match.saturating_sub(p.current_bet))
            .unwrap_or(0);
        let wanted = choose(rng, profile, to_call, big_blind);
        if gl.player_action(&active, wanted).is_err() {
            let fallback = if to_call == 0 {
                PlayerMove::Check
            } else {
                PlayerMove::Call
            };
            if gl.player_action(&active, fallback).is_err() {
                let _ = gl.player_action(&active, PlayerMove::Fold);
            }
        }
    }
    assert!(gl.state.is_finished, "hand did not finish (steps={steps})");
}

fn pair_key(a: &str, b: &str) -> (String, String) {
    if a <= b {
        (a.to_string(), b.to_string())
    } else {
        (b.to_string(), a.to_string())
    }
}

struct TableRun {
    pairs: HashMap<(String, String), PairStats>,
    hands_with_cashback: u32,
    hands: u32,
}

/// Uma mesa fixa: os mesmos jogadores jogam `hands` mãos juntos, com recompra até a
/// entrada quando o stack cai abaixo dela.
fn run_table(stake: Stake, players: usize, profile: Profile, hands: u32, seed: u64) -> TableRun {
    let mut rng = Rng::new(seed);
    let config = TableConfig::new(stake.big_blind, RAKE_BPS, RAKE_CAP);
    let ids: Vec<String> = (0..players).map(|i| format!("s{seed}p{i}")).collect();
    let mut stacks: Vec<u64> = vec![stake.buy_in; players];
    let mut pairs: HashMap<(String, String), PairStats> = HashMap::new();
    let mut hands_with_cashback = 0u32;

    for hand in 1..=hands {
        for stack in stacks.iter_mut() {
            if *stack < stake.buy_in {
                *stack = stake.buy_in;
            }
        }
        let mut gl = GameLoop::new(
            config.clone(),
            format!("sim-{seed}-{hand}"),
            "Simulacao integridade".to_string(),
            GameType::Cash,
        );
        for (id, stack) in ids.iter().zip(&stacks) {
            gl.add_player(id.clone(), *stack);
        }
        gl.set_dealer((hand as usize) % players);
        gl.start_hand().expect("start_hand");
        play_hand(&mut gl, &mut rng, profile, stake.big_blind);
        let resolution = gl.resolve_hand().expect("resolve_hand");

        for (index, id) in ids.iter().enumerate() {
            if let Some(player) = gl.state.players.iter().find(|p| &p.id == id) {
                stacks[index] = player.stack + resolution.payouts.get(id).copied().unwrap_or(0);
            }
        }

        // Fluxo proporcional entre perdedores e vencedores, como em `hand_flows_cte!`.
        let nets: Vec<(&str, f64)> = resolution
            .player_results
            .iter()
            .map(|r| {
                (
                    r.player_id.as_str(),
                    r.chips_won as f64 - r.chips_lost as f64,
                )
            })
            .collect();
        let won: f64 = nets.iter().filter(|(_, n)| *n > 0.0).map(|(_, n)| n).sum();
        if won > 0.0 {
            for (loser, loss) in nets.iter().filter(|(_, n)| *n < 0.0) {
                for (winner, gain) in nets.iter().filter(|(_, n)| *n > 0.0) {
                    let amount = (-loss) * gain / won;
                    let entry = pairs.entry(pair_key(loser, winner)).or_default();
                    entry.gross += amount;
                    entry.net_a_to_b += if loser < winner { amount } else { -amount };
                }
            }
        }

        // Cashback do par e a checagem do ator ao fim da mão.
        let mut checked: Vec<(String, String)> = Vec::new();
        for deflator in resolution
            .loss_deflators
            .iter()
            .filter(|d| d.cashback > 0 && d.loser_id != d.winner_id)
        {
            let key = pair_key(&deflator.loser_id, &deflator.winner_id);
            let entry = pairs.entry(key.clone()).or_default();
            if !checked.contains(&key) {
                entry.deflator_hands += 1;
                checked.push(key);
            }
            entry.cashback += deflator.cashback as i64;
        }
        if !checked.is_empty() {
            hands_with_cashback += 1;
        }
        for key in checked {
            let entry = pairs.get_mut(&key).expect("pair");
            let net = entry.net_a_to_b.abs().round() as i64;
            let gross = entry.gross.round() as i64;
            if entry.alert_at.is_none()
                && deflator_alert(entry.deflator_hands, entry.cashback, net, gross)
            {
                entry.alert_at = Some(hand);
            }
            // Mesa fixa: o par jogou junto todas as mãos até aqui.
            if entry.held_at.is_none()
                && deflator_hold(
                    entry.deflator_hands,
                    entry.cashback,
                    net,
                    gross,
                    i64::from(hand),
                )
            {
                entry.held_at = Some(hand);
            }
        }
        // O conluio só precisa da primeira trava.
        if profile.shove == 100 && pairs.values().any(|p| p.held_at.is_some()) {
            break;
        }
    }

    // Pares que nunca trocaram fichas também contam no denominador.
    for (i, a) in ids.iter().enumerate() {
        for b in ids.iter().skip(i + 1) {
            pairs.entry(pair_key(a, b)).or_default();
        }
    }
    TableRun {
        pairs,
        hands_with_cashback,
        hands,
    }
}

struct Scenario {
    stake: &'static str,
    players: usize,
    profile: &'static str,
    pairs: usize,
    held_by_checkpoint: Vec<(u32, usize)>,
    alerted_by_checkpoint: Vec<(u32, usize)>,
    cashback_hands_per_100: f64,
}

fn by_checkpoint(at: &[Option<u32>], hands: u32) -> Vec<(u32, usize)> {
    CHECKPOINTS
        .iter()
        .filter(|&&checkpoint| checkpoint <= hands)
        .map(|&checkpoint| {
            (
                checkpoint,
                at.iter()
                    .filter(|h| h.is_some_and(|at| at <= checkpoint))
                    .count(),
            )
        })
        .collect()
}

type Job = (Stake, usize, Profile, u32, u64);

/// Roda as mesas em paralelo, uma por núcleo. A equity do cashback usa 500 mil
/// sorteios por all-in, como na produção, e é o que mais pesa.
fn run_parallel(jobs: &[Job]) -> Vec<TableRun> {
    use std::sync::atomic::{AtomicUsize, Ordering};
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get());
    let next = AtomicUsize::new(0);
    let done = AtomicUsize::new(0);
    let slots: Vec<std::sync::Mutex<Option<TableRun>>> =
        jobs.iter().map(|_| std::sync::Mutex::new(None)).collect();
    let started = std::time::Instant::now();
    std::thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| loop {
                let index = next.fetch_add(1, Ordering::Relaxed);
                let Some(&(stake, players, profile, hands, seed)) = jobs.get(index) else {
                    break;
                };
                let run = run_table(stake, players, profile, hands, seed);
                *slots[index].lock().expect("slot") = Some(run);
                let finished = done.fetch_add(1, Ordering::Relaxed) + 1;
                eprintln!(
                    "PROGRESS {finished}/{} mesas em {:.0}s",
                    jobs.len(),
                    started.elapsed().as_secs_f64()
                );
            });
        }
    });
    slots
        .into_iter()
        .map(|slot| slot.into_inner().expect("slot").expect("table run"))
        .collect()
}

fn summarize(
    stake: Stake,
    players: usize,
    profile: Profile,
    hands: u32,
    runs: &[&TableRun],
) -> Scenario {
    let mut held_at: Vec<Option<u32>> = Vec::new();
    let mut alert_at: Vec<Option<u32>> = Vec::new();
    let mut cashback_hands = 0u64;
    let mut total_hands = 0u64;
    for run in runs {
        cashback_hands += u64::from(run.hands_with_cashback);
        total_hands += u64::from(run.hands);
        held_at.extend(run.pairs.values().map(|p| p.held_at));
        alert_at.extend(run.pairs.values().map(|p| p.alert_at));
    }
    Scenario {
        stake: stake.name,
        players,
        profile: profile.name,
        pairs: held_at.len(),
        held_by_checkpoint: by_checkpoint(&held_at, hands),
        alerted_by_checkpoint: by_checkpoint(&alert_at, hands),
        cashback_hands_per_100: cashback_hands as f64 * 100.0 / total_hands.max(1) as f64,
    }
}

#[test]
#[ignore = "Simulação longa de falso positivo da trava; rode em --release"]
fn honest_players_vs_cross_deflator_hold() {
    let hands = env_u32("SIM_HANDS", 5_000);
    let tables_six = env_u32("SIM_TABLES_6", 20);
    let tables_hu = env_u32("SIM_TABLES_HU", 40);
    let collusion_tables = env_u32("SIM_TABLES_COLLUSION", 4);
    let collusion_hands = env_u32("SIM_COLLUSION_HANDS", 60);
    let started = std::time::Instant::now();

    // Cada cenário honesto vira várias mesas; o conluio (dois amigos que vão all-in
    // um contra o outro em toda mão) entra na mesma fila.
    let mut specs: Vec<(Stake, usize, Profile, u32)> = Vec::new();
    for stake in STAKES {
        for profile in PROFILES {
            specs.push((stake, 6, profile, tables_six));
            specs.push((stake, 2, profile, tables_hu));
        }
    }
    let mut jobs: Vec<Job> = Vec::new();
    let mut owners: Vec<(bool, usize)> = Vec::new();
    for (index, &(stake, players, profile, tables)) in specs.iter().enumerate() {
        for table in 0..tables {
            let seed = (stake.big_blind << 32)
                ^ ((players as u64) << 24)
                ^ (u64::from(table) << 8)
                ^ u64::from(profile.shove);
            jobs.push((stake, players, profile, hands, seed));
            owners.push((true, index));
        }
    }
    for (index, stake) in STAKES.iter().enumerate() {
        for table in 0..collusion_tables {
            let seed = 0xC011_0000 + ((index as u64) << 16) + u64::from(table);
            jobs.push((*stake, 2, COLLUSION, collusion_hands, seed));
            owners.push((false, index));
        }
    }
    // Mesas mais pesadas (mais all-in) primeiro, para a fila não terminar com uma só.
    let mut order: Vec<usize> = (0..jobs.len()).collect();
    order.sort_by_key(|&i| std::cmp::Reverse(jobs[i].2.shove));
    let jobs: Vec<Job> = order.iter().map(|&i| jobs[i]).collect();
    let owners: Vec<(bool, usize)> = order.iter().map(|&i| owners[i]).collect();
    let runs = run_parallel(&jobs);

    let results: Vec<Scenario> = specs
        .iter()
        .enumerate()
        .map(|(index, &(stake, players, profile, _))| {
            let mine: Vec<&TableRun> = runs
                .iter()
                .zip(&owners)
                .filter(|(_, owner)| **owner == (true, index))
                .map(|(run, _)| run)
                .collect();
            summarize(stake, players, profile, hands, &mine)
        })
        .collect();
    let collusion: Vec<(&str, usize, Vec<u32>)> = STAKES
        .iter()
        .enumerate()
        .map(|(index, stake)| {
            let mut caught: Vec<u32> = runs
                .iter()
                .zip(&owners)
                .filter(|(_, owner)| **owner == (false, index))
                .filter_map(|(run, _)| run.pairs.values().find_map(|p| p.held_at))
                .collect();
            caught.sort_unstable();
            (stake.name, collusion_tables as usize, caught)
        })
        .collect();

    let mut json_scenarios = Vec::new();
    for s in &results {
        let line: Vec<String> = s
            .held_by_checkpoint
            .iter()
            .zip(&s.alerted_by_checkpoint)
            .map(|((checkpoint, held), (_, alerted))| {
                format!("{checkpoint}: {held}/{} (antiga {alerted})", s.pairs)
            })
            .collect();
        eprintln!(
            "SIM {} | {} jogadores | {} | cashback em {:.2} de 100 maos | travados {}",
            s.stake,
            s.players,
            s.profile,
            s.cashback_hands_per_100,
            line.join(" · ")
        );
        let table = |rows: &[(u32, usize)]| {
            rows.iter()
                .map(|(checkpoint, count)| serde_json::json!({"hands": checkpoint, "pairs": count}))
                .collect::<Vec<_>>()
        };
        json_scenarios.push(serde_json::json!({
            "stake": s.stake,
            "players": s.players,
            "profile": s.profile,
            "pairs": s.pairs,
            "cashback_hands_per_100": s.cashback_hands_per_100,
            "held_by_hands_together": table(&s.held_by_checkpoint),
            "old_rule_alert_by_hands_together": table(&s.alerted_by_checkpoint),
        }));
    }
    let mut json_collusion = Vec::new();
    for (stake, pairs, caught) in &collusion {
        let median = caught.get(caught.len() / 2).copied();
        eprintln!(
            "CONLUIO {stake} | pegos {}/{pairs} em {collusion_hands} maos | mediana {:?} maos | pior {:?}",
            caught.len(),
            median,
            caught.last()
        );
        json_collusion.push(serde_json::json!({
            "stake": stake, "pairs": pairs, "caught": caught.len(),
            "median_hand": median, "worst_hand": caught.last(),
        }));
    }
    eprintln!("DONE em {:.1}s", started.elapsed().as_secs_f64());

    let out =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../artifacts/integrity-hold-sim");
    std::fs::create_dir_all(&out).expect("output dir");
    std::fs::write(
        out.join("result.json"),
        serde_json::to_string_pretty(&serde_json::json!({
            "rule": "alerta (3+ maos com cashback, cashback > R$ 20, saldo < 50% do volume) e cashback em 10+ de 100 maos juntos",
            "hands_per_table": hands,
            "tables_6_handed": tables_six,
            "tables_heads_up": tables_hu,
            "honest": json_scenarios,
            "collusion": json_collusion,
            "seconds": started.elapsed().as_secs_f64(),
        }))
        .expect("json"),
    )
    .expect("write result");

    // O motor precisa ter pago cashback, senão a medição não vale.
    assert!(results.iter().all(|s| s.cashback_hands_per_100 > 0.0));
    assert!(collusion
        .iter()
        .all(|(_, pairs, caught)| caught.len() == *pairs));
}
