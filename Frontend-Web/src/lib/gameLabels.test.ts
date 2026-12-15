import { describe, expect, it } from "vitest";
import { gameNameLabel, handNamePt, houseBotNotice, tournamentStatusLabel } from "./gameLabels";
import { isAdminRole } from "./me";

describe("gameNameLabel", () => {
  it("nomeia as quatro modalidades", () => {
    expect(gameNameLabel({ poker_variant: "holdem" }, "cash")).toBe(
      "Texas Hold’em — Cash Game",
    );
    expect(gameNameLabel({ poker_variant: "omaha" }, "tournament")).toBe(
      "No Limit Omaha — Torneio",
    );
    expect(gameNameLabel({ poker_variant: "pineapple_draw" }, "cash")).toBe(
      "Brazilian Pineapple — Cash Game",
    );
    // A modalidade retirada não ganha mais rótulo próprio.
    expect(gameNameLabel({ poker_variant: "brazilian_pineapple" }, "cash")).toBe(
      "Texas Hold’em — Cash Game",
    );
    expect(gameNameLabel({ poker_variant: "short_deck" }, "cash")).toBe(
      "Texas Hold’em Short Deck — Cash Game",
    );
    expect(gameNameLabel({ poker_variant: "short_deck_omaha" }, "tournament")).toBe(
      "No Limit Omaha — Torneio",
    );
  });
});

describe("handNamePt", () => {
  it("traduz mãos do motor", () => {
    expect(handNamePt("Three of a Kind")).toBe("Trinca");
    expect(handNamePt(null)).toBe("a melhor mão");
  });
});

describe("tournamentStatusLabel", () => {
  it("traduz status", () => {
    expect(tournamentStatusLabel("registering")).toBe("Inscrições abertas");
  });
});

describe("isAdminRole", () => {
  it("só admin", () => {
    expect(isAdminRole("admin")).toBe(true);
    expect(isAdminRole("player")).toBe(false);
    expect(isAdminRole(null)).toBe(false);
  });
});

describe("houseBotNotice", () => {
  it("fala de 1 bot no singular", () => {
    expect(houseBotNotice(1).title).toBe("🤖 Esta mesa tem 1 bot da casa.");
    expect(houseBotNotice(1).body).toMatch(/^Ele vê/);
  });

  it("conta os bots no plural (mesa de Play Money com 8 bots)", () => {
    expect(houseBotNotice(8).title).toBe("🤖 Esta mesa tem 8 bots da casa.");
    expect(houseBotNotice(8).body).toMatch(/cartas deles/);
  });
});
