import { describe, expect, it } from "vitest";
import type { TableResponse } from "@/api/types";
import { explainRealRefusal, trainingCandidates } from "./newPlayer";

const table = (id: string, over: Partial<TableResponse> = {}): TableResponse => ({
  id,
  name: id,
  players: 3,
  max_players: 9,
  small_blind: 25,
  big_blind: 25,
  min_buy_in: 2500,
  max_buy_in: 2500,
  game_type: "cash",
  money_mode: "play",
  poker_variant: "holdem",
  ...over,
});

describe("recusa no Jogo Real", () => {
  it("aponta a verificação que falta", () => {
    expect(explainRealRefusal(403, "not_submitted", 0, 2500)).toEqual({ reason: "not_submitted" });
    expect(explainRealRefusal(403, "pending", 9999, 2500)).toEqual({ reason: "pending" });
  });

  it("aponta a falta de saldo só com a conta verificada", () => {
    expect(explainRealRefusal(400, "verified", 1000, 2500)).toEqual({ reason: "balance", balance: 1000, cost: 2500 });
    expect(explainRealRefusal(400, "verified", 2500, 2500)).toBeNull();
  });

  it("não troca limite ou autoexclusão por falta de saldo", () => {
    expect(explainRealRefusal(403, "verified", 0, 2500)).toBeNull();
  });
});

describe("mesa de treino para sentar", () => {
  it("ignora mesa vazia, cheia, de Jogo Real e de outra modalidade", () => {
    const tables = [
      table("vazia", { players: 0 }),
      table("cheia", { players: 9 }),
      table("real", { money_mode: "real" }),
      table("omaha", { poker_variant: "omaha" }),
      table("boa"),
    ];
    expect(trainingCandidates(tables).map((t) => t.id)).toEqual(["boa"]);
  });

  it("sem preferência, começa pela mais barata; com preferência, pelos blinds iguais", () => {
    const tables = [table("cara", { big_blind: 150, min_buy_in: 7500 }), table("barata")];
    expect(trainingCandidates(tables).map((t) => t.id)).toEqual(["barata", "cara"]);
    expect(trainingCandidates(tables, tables[0]).map((t) => t.id)).toEqual(["cara", "barata"]);
  });
});
