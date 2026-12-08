//! Embaralhamento verificável das mesas (proprietário, 07/12/2026).
//!
//! 1. Antes da mão, a mesa publica o lacre: `SHA-256` de uma semente secreta.
//! 2. O navegador de cada jogador sentado manda uma semente própria, ligada
//!    àquele lacre. A mistura entra no embaralhamento, e a casa não escolhe o
//!    baralho sozinha.
//! 3. O baralho sai de `provably_fair_shuffle` (HMAC-SHA256 + Fisher-Yates).
//! 4. Com a mão encerrada, a semente, a mistura e o destino de cada carta
//!    ficam públicos para a mesa e no registro assinado da mão.
//!
//! O navegador refaz a conta em `Frontend-Web/src/lib/fairDeck.ts`.

use std::collections::BTreeMap;

use poker_engine::deck::{create_deck, create_short_deck, Card};
use poker_engine::game_loop::{DealTarget, GameLoop};
use poker_engine::provably_fair::{
    generate_server_seed, hash_server_seed_bytes, hex_encode, provably_fair_shuffle,
};
use poker_engine::types::PokerVariant;

/// A semente é nova a cada mão; o contador fica fixo em zero.
const NONCE: u64 = 0;
/// Uma mesa tem no máximo 9 lugares; a folga cobre quem senta entre mãos.
const MAX_OFFERED_SEEDS: usize = 16;

struct Sealed {
    seed: [u8; 32],
    hash: String,
}

impl Sealed {
    fn new() -> Self {
        let seed = generate_server_seed();
        let hash = hash_server_seed_bytes(&seed);
        Self { seed, hash }
    }
}

/// Lacre, semente e mistura da mão em jogo ou recém-encerrada.
struct HandFair {
    hash: String,
    seed_hex: String,
    client_seed: String,
    short_deck: bool,
}

/// Estado do embaralhamento verificável de uma mesa.
pub struct FairTable {
    next: Sealed,
    offered: BTreeMap<String, String>,
    current: Option<HandFair>,
}

impl Default for FairTable {
    fn default() -> Self {
        Self::new()
    }
}

impl FairTable {
    pub fn new() -> Self {
        Self {
            next: Sealed::new(),
            offered: BTreeMap::new(),
            current: None,
        }
    }

    /// Lacre da próxima mão.
    pub fn next_hash(&self) -> &str {
        &self.next.hash
    }

    /// Guarda a semente que o navegador mandou para o lacre atual.
    ///
    /// Vale a primeira de cada jogador. Lacre velho ou semente fora do formato
    /// (16 a 64 caracteres hexadecimais minúsculos) é ignorado.
    pub fn offer_seed(&mut self, player_id: &str, commit: &str, seed: &str) -> bool {
        if commit != self.next.hash || !valid_player_seed(seed) || player_id.contains(['|', ':']) {
            return false;
        }
        if self.offered.len() >= MAX_OFFERED_SEEDS && !self.offered.contains_key(player_id) {
            return false;
        }
        self.offered
            .entry(player_id.to_string())
            .or_insert_with(|| seed.to_string());
        true
    }

    /// Embaralha a próxima mão com o lacre já publicado e abre um lacre novo.
    pub fn deal(
        &mut self,
        variant: PokerVariant,
        dealt_in: &[String],
    ) -> Result<Vec<Card>, String> {
        let sealed = std::mem::replace(&mut self.next, Sealed::new());
        let offered = std::mem::take(&mut self.offered);
        let client_seed = client_mix(&offered, dealt_in);
        let short_deck = variant.uses_short_deck();
        let mut deck = if short_deck {
            create_short_deck()
        } else {
            create_deck()
        };
        provably_fair_shuffle(&mut deck, &sealed.seed, &client_seed, NONCE)?;
        self.current = Some(HandFair {
            hash: sealed.hash,
            seed_hex: hex_encode(&sealed.seed),
            client_seed,
            short_deck,
        });
        Ok(deck)
    }

    /// Campo `fair` do estado da mesa. A semente só aparece com a mão encerrada.
    pub fn state_json(&self, game_loop: Option<&GameLoop>) -> serde_json::Value {
        let mut value = serde_json::json!({
            "next_hash": self.next.hash,
            "hash": game_loop.and(self.current.as_ref()).map(|hand| hand.hash.clone()),
        });
        if let Some(game_loop) = game_loop.filter(|game_loop| game_loop.state.is_finished) {
            if let Some(reveal) = self.reveal(game_loop) {
                value["reveal"] = reveal;
            }
        }
        value
    }

    /// Dados para o registro assinado da mão encerrada.
    pub fn settlement_json(&self, game_loop: &GameLoop) -> Option<serde_json::Value> {
        let hand = self.current.as_ref()?;
        let mut reveal = self.reveal(game_loop)?;
        reveal["hash"] = serde_json::json!(hand.hash);
        Some(reveal)
    }

    fn reveal(&self, game_loop: &GameLoop) -> Option<serde_json::Value> {
        let hand = self.current.as_ref()?;
        Some(serde_json::json!({
            "seed": hand.seed_hex,
            "client_seed": hand.client_seed,
            "nonce": NONCE,
            "deck": if hand.short_deck { "short" } else { "full" },
            "deal_log": game_loop.deal_log().iter().map(DealTarget::code).collect::<Vec<_>>(),
        }))
    }
}

/// `id:semente` de quem recebeu cartas e mandou semente, em ordem de id,
/// separados por `|`. Sem semente de ninguém, a mistura fica vazia.
fn client_mix(offered: &BTreeMap<String, String>, dealt_in: &[String]) -> String {
    offered
        .iter()
        .filter(|(player_id, _)| dealt_in.iter().any(|id| id == *player_id))
        .map(|(player_id, seed)| format!("{player_id}:{seed}"))
        .collect::<Vec<_>>()
        .join("|")
}

fn valid_player_seed(seed: &str) -> bool {
    (16..=64).contains(&seed.len())
        && seed
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

#[cfg(test)]
mod tests {
    use super::*;
    use poker_engine::provably_fair::hash_server_seed_hex;

    #[test]
    fn so_aceita_semente_do_lacre_atual_e_no_formato() {
        let mut fair = FairTable::new();
        let commit = fair.next_hash().to_string();
        assert!(!fair.offer_seed("ana", "lacre-velho", "0123456789abcdef"));
        assert!(!fair.offer_seed("ana", &commit, "curta"));
        assert!(!fair.offer_seed("ana", &commit, "0123456789ABCDEF"));
        assert!(fair.offer_seed("ana", &commit, "0123456789abcdef"));
        // A primeira vale: mandar de novo não troca a semente.
        assert!(fair.offer_seed("ana", &commit, "ffffffffffffffff"));
        assert_eq!(
            fair.offered.get("ana").map(String::as_str),
            Some("0123456789abcdef")
        );
    }

    #[test]
    fn mistura_so_quem_recebeu_cartas_e_troca_o_lacre() {
        let mut fair = FairTable::new();
        let commit = fair.next_hash().to_string();
        fair.offer_seed("bia", &commit, "bbbbbbbbbbbbbbbb");
        fair.offer_seed("ana", &commit, "aaaaaaaaaaaaaaaa");
        fair.offer_seed("caio", &commit, "cccccccccccccccc");
        let dealt = vec!["ana".to_string(), "bia".to_string()];
        let deck = fair.deal(PokerVariant::Holdem, &dealt).unwrap();
        assert_eq!(deck.len(), 52);
        let hand = fair.current.as_ref().unwrap();
        assert_eq!(hand.hash, commit);
        assert_eq!(
            hand.client_seed,
            "ana:aaaaaaaaaaaaaaaa|bia:bbbbbbbbbbbbbbbb"
        );
        assert_eq!(hash_server_seed_hex(&hand.seed_hex).unwrap(), commit);
        assert_ne!(fair.next_hash(), commit);
        assert!(fair.offered.is_empty());
    }

    #[test]
    fn short_deck_usa_36_cartas() {
        let mut fair = FairTable::new();
        let deck = fair.deal(PokerVariant::ShortDeck, &[]).unwrap();
        assert_eq!(deck.len(), 36);
        assert_eq!(fair.current.as_ref().unwrap().client_seed, "");
    }
}
