import { describe, expect, it } from "vitest";
import { formatAmountForMode, formatBrlFromCents, parseBrlToCents } from "./money";

describe("formatBrlFromCents", () => {
  it("formata centavos em pt-BR", () => {
    expect(formatBrlFromCents(150)).toBe("R$ 1,50");
    expect(formatBrlFromCents(0)).toBe("R$ 0,00");
    expect(formatBrlFromCents(-2500)).toBe("-R$ 25,00");
  });
});

describe("parseBrlToCents", () => {
  it("lê vírgula brasileira", () => {
    expect(parseBrlToCents("R$ 1,50")).toBe(150);
    expect(parseBrlToCents("1.234,56")).toBe(123456);
  });

  it("lê ponto decimal", () => {
    expect(parseBrlToCents("1.50")).toBe(150);
    expect(parseBrlToCents("1.000")).toBe(100_000);
    expect(parseBrlToCents("10.000.000")).toBe(1_000_000_000);
    expect(parseBrlToCents("1000")).toBe(100_000);
  });

  it("rejeita inválido", () => {
    expect(parseBrlToCents("")).toBeNull();
    expect(parseBrlToCents("-1")).toBeNull();
    expect(parseBrlToCents("abc")).toBeNull();
  });
});

describe("formatAmountForMode", () => {
  it("põe «R$» só no Jogo Real", () => {
    expect(formatAmountForMode(15000, "real")).toBe("R$ 150,00");
    expect(formatAmountForMode(15000, "play")).toBe("150,00");
    expect(formatAmountForMode(-1050, "pm_cash")).toBe("-10,50");
    expect(formatAmountForMode(100, undefined)).toBe("1,00");
  });
});
