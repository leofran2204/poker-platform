import { playerMessage } from "@/api/errors";
import { describe, expect, it } from "vitest";
import {
  buildWithdrawPayload,
  isValidCpf,
  normalizeWithdrawCode,
  translateWithdrawCodeError,
  translateWithdrawError,
} from "./pixWithdraw";

// CPFs de exemplo com dígitos verificadores válidos (gerados, não pertencem a ninguém).
const CPF = "529.982.247-25";
const CPF_DIGITS = "52998224725";
const CODE = "246810";

describe("isValidCpf", () => {
  it("aceita CPF com ou sem pontuação", () => {
    expect(isValidCpf(CPF)).toBe(true);
    expect(isValidCpf(CPF_DIGITS)).toBe(true);
  });
  it("recusa dígito verificador errado, repetidos e tamanho errado", () => {
    expect(isValidCpf("52998224724")).toBe(false);
    expect(isValidCpf("11111111111")).toBe(false);
    expect(isValidCpf("1234567890")).toBe(false);
    expect(isValidCpf("12345678000199")).toBe(false); // CNPJ
  });
});

describe("buildWithdrawPayload", () => {
  it("chave CPF: envia só dígitos e usa o próprio CPF como titular", () => {
    const r = buildWithdrawPayload({ amountCents: 5000, keyType: "cpf", key: CPF, holderCpf: "", code: CODE });
    expect(r).toEqual({
      ok: true,
      payload: { amount: 5000, pix_key: CPF_DIGITS, pix_key_type: "cpf", tax_number: CPF_DIGITS, code: CODE },
    });
  });
  it("chave aleatória/e-mail/telefone: exige e envia o CPF do titular", () => {
    for (const keyType of ["evp", "email", "phone"] as const) {
      const sem = buildWithdrawPayload({ amountCents: 5000, keyType, key: "chave-qualquer", holderCpf: "", code: CODE });
      expect(sem.ok).toBe(false);
      const com = buildWithdrawPayload({ amountCents: 5000, keyType, key: " chave-qualquer ", holderCpf: CPF, code: CODE });
      expect(com).toEqual({
        ok: true,
        payload: { amount: 5000, pix_key: "chave-qualquer", pix_key_type: keyType, tax_number: CPF_DIGITS, code: CODE },
      });
    }
  });
  it("recusa valor zero, chave vazia e CPF inválido", () => {
    expect(buildWithdrawPayload({ amountCents: 0, keyType: "cpf", key: CPF, holderCpf: "", code: CODE }).ok).toBe(false);
    expect(buildWithdrawPayload({ amountCents: 100, keyType: "evp", key: "  ", holderCpf: CPF, code: CODE }).ok).toBe(false);
    expect(buildWithdrawPayload({ amountCents: 100, keyType: "cpf", key: "123", holderCpf: "", code: CODE }).ok).toBe(false);
  });
});

describe("código do e-mail (E-05)", () => {
  it("exige 6 dígitos e aceita o código colado com espaço ou traço", () => {
    const sem = buildWithdrawPayload({ amountCents: 5000, keyType: "cpf", key: CPF, holderCpf: "", code: "" });
    expect(sem).toEqual({ ok: false, error: "Digite o código de 6 dígitos que enviamos ao seu e-mail." });
    const curto = buildWithdrawPayload({ amountCents: 5000, keyType: "cpf", key: CPF, holderCpf: "", code: "12345" });
    expect(curto.ok).toBe(false);
    const colado = buildWithdrawPayload({ amountCents: 5000, keyType: "cpf", key: CPF, holderCpf: "", code: " 246-810 " });
    expect(colado.ok && colado.payload.code).toBe(CODE);
  });
  it("normaliza a digitação: só dígitos, no máximo 6", () => {
    expect(normalizeWithdrawCode("12a34 5678")).toBe("123456");
  });
  it("traduz a falha de envio do e-mail", () => {
    expect(translateWithdrawCodeError(playerMessage("Internal server error"))).toContain("Não conseguimos enviar o e-mail");
    const espera = "Aguarde 60 segundos antes de pedir outro código.";
    expect(translateWithdrawCodeError(espera)).toBe(espera);
  });
});

describe("translateWithdrawError", () => {
  it("traduz mensagens em inglês da API", () => {
    expect(translateWithdrawError("Insufficient wallet balance for PIX withdrawal")).toBe(
      "Saldo insuficiente para este saque.",
    );
    expect(translateWithdrawError("tax_number (CPF/CNPJ) is required for non-CPF PIX keys")).toContain(
      "CPF do titular",
    );
  });
  it("mantém mensagens já em português (ex.: regra de mesma titularidade)", () => {
    const msg = "O saque só pode ir para uma chave PIX do mesmo CPF do seu cadastro (KYC).";
    expect(translateWithdrawError(msg)).toBe(msg);
  });
});
