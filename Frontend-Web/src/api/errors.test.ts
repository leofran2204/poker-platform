import { describe, expect, it } from "vitest";
import { playerMessage } from "./errors";

describe("mensagem do servidor para o jogador", () => {
  it("traduz a resposta conhecida e deixa as outras como vieram", () => {
    expect(playerMessage("Invalid credentials")).toBe("E-mail ou senha incorretos.");
    expect(playerMessage("Table is full")).toContain("A mesa lotou");
    expect(playerMessage("As senhas não coincidem")).toBe("As senhas não coincidem");
  });
});
