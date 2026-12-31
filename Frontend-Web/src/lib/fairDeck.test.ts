import { describe, expect, it, vi } from "vitest";
import type { FairReveal } from "@/api/types";
import { checkDealOrder, fairShuffle, FairTracker, initialDeck, sha256Hex, verifyFairHand, type FairHandInput } from "./fairDeck";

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

// Alarmes falsos corrigidos em 31/12/2026: a mão é honesta e a tela não pode dizer que não confere.
describe("mão honesta vista por quem chega, volta ou fica de fora", () => {
  const memory = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  };
  const seat = (id: string, n: number, cards: string[] = []) => ({ id, seat: n, cards });

  /** Estados de uma mão honesta de três jogadores, com a semente já no lacre. */
  async function honestHand(clientSeed: string) {
    const deck = await fairShuffle(initialDeck("full"), SEED, clientSeed, 0);
    const ids = ["ana", "bia", "caio"];
    const log = [...ids, ...ids].map((id) => `h:${id}`).concat(["b", "c", "c", "c", "b", "c", "b", "c"]);
    const cards = (i: number) => [deck[i], deck[i + 3]];
    const reveal: FairReveal = { seed: SEED_HEX, client_seed: clientSeed, nonce: 0, deck: "full", deal_log: log };
    return {
      cards,
      start: { fair: { hash: HASH, next_hash: "n2" }, stage: "preflop", is_finished: false, community_cards: [] },
      end: {
        fair: { hash: HASH, next_hash: "n2", reveal },
        stage: "showdown",
        is_finished: true,
        community_cards: [deck[7], deck[8], deck[9], deck[11], deck[13]],
      },
    };
  }

  it("quem abre a mesa com a mão encerrada e um jogador já fora", async () => {
    const hand = await honestHand("ana:aaaaaaaaaaaaaaaa|bia:bbbbbbbbbbbbbbbb");
    const tracker = new FairTracker(() => {}, memory());
    const result = await tracker.onState({ ...hand.end, players: [seat("bia", 2), seat("caio", 3)] }, "novo");
    expect(result?.status).toBe("partial");
  });

  it("quem mandou a semente e ficou de fora da mão", async () => {
    const hand = await honestHand("ana:aaaaaaaaaaaaaaaa");
    const tracker = new FairTracker(() => {}, memory());
    const input = { ...hand.start, players: [seat("ana", 1), seat("bia", 2), seat("caio", 3)] };
    const now = vi.spyOn(Date, "now").mockReturnValue(0);
    await tracker.onState({ fair: { hash: null, next_hash: HASH }, players: [seat("eu", 5)], is_finished: true }, "eu");
    now.mockReturnValue(10_000);
    await tracker.onState(input, "eu");
    const result = await tracker.onState({ ...hand.end, players: input.players }, "eu");
    now.mockRestore();
    expect(result?.status).toBe("partial");
  });

  it("quem recarrega a página ou abre outra aba antes da mão manda a mesma semente", async () => {
    const storage = memory();
    const sent: string[] = [];
    const waiting = { fair: { hash: null, next_hash: HASH }, players: [seat("ana", 1)], is_finished: true };
    const now = vi.spyOn(Date, "now").mockReturnValue(0);
    await new FairTracker((_, seed) => sent.push(seed), storage).onState(waiting, "ana");
    const reloaded = new FairTracker((_, seed) => sent.push(seed), storage);
    await reloaded.onState(waiting, "ana");
    expect(sent[1]).toBe(sent[0]);
    // O servidor fica com a primeira semente; a mão confere depois da recarga.
    const hand = await honestHand(`ana:${sent[0]}`);
    const players = [seat("ana", 1, hand.cards(0)), seat("bia", 2), seat("caio", 3)];
    now.mockReturnValue(10_000);
    await reloaded.onState({ ...hand.start, players }, "ana");
    const result = await reloaded.onState({ ...hand.end, players }, "ana");
    now.mockRestore();
    expect(result?.status).toBe("ok");
  });

  it("continua acusando semente ignorada e assento fora da ordem", async () => {
    const hand = await honestHand("bia:bbbbbbbbbbbbbbbb");
    const now = vi.spyOn(Date, "now").mockReturnValue(0);
    const tracker = new FairTracker(() => {}, memory());
    await tracker.onState({ fair: { hash: null, next_hash: HASH }, players: [seat("ana", 1)], is_finished: true }, "ana");
    now.mockReturnValue(10_000);
    const players = [seat("ana", 1, hand.cards(0)), seat("bia", 2), seat("caio", 3)];
    await tracker.onState({ ...hand.start, players }, "ana");
    expect((await tracker.onState({ ...hand.end, players }, "ana"))?.status).toBe("fail");
    now.mockRestore();
    const late = new FairTracker(() => {}, memory());
    const swapped = await late.onState({ ...hand.end, players: [seat("bia", 3), seat("caio", 2)] }, "novo");
    expect(swapped?.status).toBe("fail");
  });
});
