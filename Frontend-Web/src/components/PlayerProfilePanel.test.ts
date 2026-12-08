import { describe, expect, it } from "vitest";
import { formatProfitLoss } from "./PlayerProfilePanel";

describe("Lucro/Prejuízo do bot da casa", () => {
  it("mostra o sinal sempre, como o dono pediu em 07/12/2026", () => {
    expect(formatProfitLoss(3000)).toBe("+ R$ 30,00");
    expect(formatProfitLoss(-5000)).toBe("− R$ 50,00");
    expect(formatProfitLoss(0)).toBe("R$ 0,00");
    expect(formatProfitLoss(123456)).toBe("+ R$ 1.234,56");
  });
});
