import { describe, expect, it } from "vitest";
import homeContent from "@/data/homeContent.json";
import {
  demoChipsInPlay,
  demoSeatId,
  demoSeats,
  demoTableState,
  type AnimatedHandData,
} from "./demoTable";

const deflatorHands = homeContent.deflator.demoHands as AnimatedHandData[];
const variantHands = homeContent.variants.map((variant) => variant.demoHand as AnimatedHandData);
const allHands = [...deflatorHands, ...variantHands];
const byId = (id: string) => allHands.find((hand) => hand.id === id)!;

describe("demoTableState — mãos da home na mesa do jogo", () => {
  it.each(allHands.map((hand) => [hand.id, hand] as const))(
    "%s: nenhuma ficha aparece nem some entre o primeiro passo e o pagamento",
    (_id, hand) => {
      const total = demoChipsInPlay(demoTableState(hand, 0, false));
      hand.streets.forEach((_street, step) => {
        expect(demoChipsInPlay(demoTableState(hand, step, false))).toBe(total);
      });
      expect(demoChipsInPlay(demoTableState(hand, hand.streets.length - 1, true))).toBe(total);
    },
  );

  it.each(allHands.map((hand) => [hand.id, hand] as const))(
    "%s: antes do showdown só o herói mostra as cartas",
    (_id, hand) => {
      hand.streets.forEach((_street, step) => {
        const state = demoTableState(hand, step, false);
        expect(state.winners).toEqual([]);
        expect(state.showdown).toEqual([]);
        for (const player of state.players) {
          if (player.id === state.heroId) expect(player.cards.length).toBeGreaterThan(0);
          else expect(player.cards).toEqual([]);
        }
      });
    },
  );

  it.each(allHands.map((hand) => [hand.id, hand] as const))(
    "%s: no showdown o vencedor do roteiro recebe o pote e acende as cinco cartas do jogo",
    (_id, hand) => {
      const seats = demoSeats(hand);
      const winnerIndex = seats.findIndex((seat) => seat.isWinner);
      const state = demoTableState(hand, hand.streets.length - 1, true);
      expect(state.stage).toBe("showdown");
      expect(state.pots).toEqual([]);
      expect(state.winners).toEqual([demoSeatId(winnerIndex)]);
      expect([...state.showdown[0].cards].sort()).toEqual(
        [...hand.winningFive!.hole, ...hand.winningFive!.board].sort(),
      );
      for (const [index, seat] of seats.entries()) {
        const player = state.players[index];
        if (seat.folded) expect(player.cards).toEqual([]);
        else expect(player.cards.length).toBe(hand.id === "omaha-demo" ? 4 : 2);
      }
    },
  );

  it("all-in com 82%: R$ 50 dos R$ 200 voltam para quem perdeu", () => {
    const hand = byId("allin-preflop-aa-kk");
    const state = demoTableState(hand, hand.streets.length - 1, true);
    const [hero, winner, folded] = state.players;
    expect(hero.chips).toBe(5_000);
    expect(winner.chips).toBe(15_000);
    expect(folded.folded).toBe(true);
  });

  it("all-in no flop: fichas na frente antes, zero depois de pagar", () => {
    const hand = byId("allin-flop-set-draw");
    const before = demoTableState(hand, 0, false);
    expect(before.pots[0].amount).toBe(2_000);
    expect(before.players[0].chips).toBe(9_000);
    expect(before.players[1].chips).toBe(9_000);
    const paid = demoTableState(hand, hand.allInStreetIndex!, false);
    expect(paid.pots[0].amount).toBe(hand.potCents);
    expect(paid.players[0].chips).toBe(0);
    expect(paid.players[1].chips).toBe(0);
  });

  it.each(variantHands.map((hand) => [hand.id, hand] as const))(
    "%s: lance a lance, as apostas saem das fichas e o pote só cresce até o showdown",
    (_id, hand) => {
      let pot = 0;
      hand.streets.forEach((street, step) => {
        expect(street.stacks, `passo ${step}`).toBeDefined();
        const state = demoTableState(hand, step, false);
        const potNow = state.pots[0]?.amount ?? 0;
        const bets = state.players.reduce((sum, player) => sum + player.bet, 0);
        expect(potNow, `passo ${step}`).toBeGreaterThanOrEqual(pot);
        expect(bets, `passo ${step}`).toBeLessThanOrEqual(potNow);
        for (const player of state.players) expect(player.chips).toBeGreaterThanOrEqual(0);
        pot = potNow;
      });
      expect(pot).toBe(hand.potCents);
    },
  );

  it("Brazilian Pineapple v5: na sua vez, cada um troca, descarta aberto no turn e só então age; river sem troca", () => {
    const hand = byId("pineapple-demo");
    expect(hand.bettingStructure).toBe("pineapple_draw_v5");
    const states = hand.streets.map((_street, step) => demoTableState(hand, step, false));
    states.forEach((state, step) => {
      const stage = state.stage;
      for (const player of state.players) {
        const where = `passo ${step}, ${player.name}`;
        // Sem troca no pré-flop nem no river (river como no Hold'em).
        if (stage === "preflop" || stage === "river") expect(player.draw_count, where).toBeNull();
        if (stage === "flop" && player.bet > 0) expect(player.draw_count, where).not.toBeNull();
        if (stage === "turn") {
          // No turn, o descarte vem depois da troca e antes da ação.
          if (player.river_discard) expect(player.draw_count, where).not.toBeNull();
          if (player.bet > 0) expect(player.river_discard, where).toBeTruthy();
        } else if (stage === "preflop" || stage === "flop") expect(player.river_discard, where).toBeNull();
        // No river, todos já jogam com duas e o descarte do turn segue à mostra.
        if (stage === "river") expect(player.river_discard, where).toBeTruthy();
      }
    });
    // Até descartar, o herói segura três cartas; depois, duas.
    for (const state of states) {
      const hero = state.players[0];
      expect(hero.cards).toHaveLength(hero.river_discard ? 2 : 3);
    }
    // Os três descartam abertos no turn, um de cada vez, em passos diferentes.
    const firstDiscard = [0, 1, 2].map((seat) => states.findIndex((state) => state.players[seat].river_discard));
    expect(firstDiscard.every((step) => step > 0 && states[step].stage === "turn")).toBe(true);
    expect(new Set(firstDiscard).size).toBe(3);
    expect(states[states.length - 1].players.map((p) => p.river_discard)).toEqual(["Ks", "8d", "Jh"]);
  });
});
