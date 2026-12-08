import { describe, expect, it } from "vitest";
import { checkDealOrder, fairShuffle, initialDeck, sha256Hex, verifyFairHand, type FairHandInput } from "./fairDeck";

const SEED = Uint8Array.from({ length: 32 }, (_, i) => i);
const SEED_HEX = Array.from(SEED, (b) => b.toString(16).padStart(2, "0")).join("");
const HASH = "630dcd2966c4336691125448bbb25b4ff412a49c732db2c8abc1b8581bd710dd";

describe("embaralhamento verificável", () => {
  it("bate com o vetor de referência do motor (provably_fair.rs)", async () => {
    const items = Array.from({ length: 52 }, (_, i) => i);
    expect(await fairShuffle(items, SEED, "a:1|b:2", 0)).toEqual([
      49, 42, 27, 2, 9, 43, 34, 3, 1, 30, 10, 39, 11, 18, 12, 4, 31, 36, 38, 26, 23, 19, 48, 41, 14, 16, 33, 32, 50,
      45, 35, 7, 24, 17, 44, 47, 6, 8, 5, 37, 15, 25, 20, 51, 21, 13, 46, 22, 40, 28, 0, 29,
    ]);
    expect(await sha256Hex(SEED)).toBe(HASH);
  });

  it("monta o baralho na ordem do motor", () => {
    const full = initialDeck("full");
    expect(full).toHaveLength(52);
    expect(full.slice(0, 3)).toEqual(["Ah", "Kh", "Qh"]);
    expect(full[13]).toBe("Ad");
    expect(initialDeck("short")).toHaveLength(36);
    expect(initialDeck("short")[8]).toBe("6h");
  });

  it("confere a ordem de distribuição", () => {
    const dealt = [
      { id: "bia", seat: 5 },
      { id: "ana", seat: 2 },
    ];
    const hole = ["h:ana", "h:bia", "h:ana", "h:bia"];
    expect(checkDealOrder([...hole, "b", "c", "c", "c", "b", "c", "b", "c"], dealt)).toBe(true);
    expect(checkDealOrder([...hole, "b", "c", "c", "c", "d:ana", "b", "c"], dealt)).toBe(true);
    expect(checkDealOrder(hole, dealt)).toBe(true);
    // Assento maior recebendo primeiro, volta incompleta ou rua sem queima: falha.
    expect(checkDealOrder(["h:bia", "h:ana", "h:bia", "h:ana"], dealt)).toBe(false);
    expect(checkDealOrder(["h:ana", "h:bia", "h:ana"], dealt)).toBe(false);
    expect(checkDealOrder([...hole, "c", "c", "c"], dealt)).toBe(false);
    expect(checkDealOrder([...hole, "d:caio"], dealt)).toBe(false);
  });

  it("aprova uma mão honesta e reprova a mesa trocada", async () => {
    const clientSeed = "ana:aaaaaaaaaaaaaaaa";
    const deck = await fairShuffle(initialDeck("full"), SEED, clientSeed, 0);
    const log = ["h:ana", "h:bia", "h:ana", "h:bia", "b", "c", "c", "c", "b", "c", "b", "c"];
    const input: FairHandInput = {
      hash: HASH,
      reveal: { seed: SEED_HEX, client_seed: clientSeed, nonce: 0, deck: "full", deal_log: log },
      seenBefore: true,
      myId: "ana",
      mySeed: { seed: "aaaaaaaaaaaaaaaa", leadMs: 5_000 },
      dealt: [
        { id: "ana", seat: 1 },
        { id: "bia", seat: 2 },
      ],
      myInitial: [deck[0], deck[2]],
      myHeld: [deck[0], deck[2]],
      board: [deck[5], deck[6], deck[7], deck[9], deck[11]],
      shown: [{ id: "bia", cards: [deck[1], deck[3]] }],
    };
    const honest = await verifyFairHand(input);
    expect(honest.status).toBe("ok");
    expect(honest.checks.every((check) => check.ok)).toBe(true);

    const swappedBoard = await verifyFairHand({ ...input, board: [deck[5], deck[6], deck[7], deck[9], deck[20]] });
    expect(swappedBoard.status).toBe("fail");

    const otherSeed = await verifyFairHand({ ...input, hash: "00".repeat(32) });
    expect(otherSeed.status).toBe("fail");

    const droppedSeed = await verifyFairHand({ ...input, mySeed: { seed: "bbbbbbbbbbbbbbbb", leadMs: 5_000 } });
    expect(droppedSeed.status).toBe("fail");

    const lateSeed = await verifyFairHand({ ...input, mySeed: { seed: "bbbbbbbbbbbbbbbb", leadMs: 300 } });
    expect(lateSeed.status).toBe("partial");
  });
});
