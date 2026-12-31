import { describe, expect, it } from "vitest";
import { auditActionLabel, isBotAccount, tableStatusLabel, userStatusLabel } from "./adminLabels";

describe("adminLabels", () => {
  it("traduz os estados e mantém o código quando não conhece", () => {
    expect(userStatusLabel("banned")).toBe("Banida");
    expect(tableStatusLabel("paused")).toBe("Pausada");
    expect(auditActionLabel("BALANCE_ADJUST")).toBe("Ajuste de saldo");
    expect(auditActionLabel("ALGO_NOVO")).toBe("ALGO_NOVO");
  });

  it("reconhece bot só pelo domínio reservado", () => {
    expect(isBotAccount("bot_1@bots.local")).toBe(true);
    expect(isBotAccount("bots.local@example.com")).toBe(false);
  });
});
