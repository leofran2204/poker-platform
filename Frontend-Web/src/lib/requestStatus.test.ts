import { describe, expect, it } from "vitest";
import {
  depositRequestStatusLabel,
  kycStatusLabel,
  providerStatusLabel,
  supportStatusLabel,
  walletTxStatusLabel,
} from "./requestStatus";

describe("situação dos pedidos em português", () => {
  it("análise de KYC", () => {
    expect(kycStatusLabel("pending")).toBe("Verificação pendente");
    expect(kycStatusLabel("verified")).toBe("Verificação aprovada");
    expect(kycStatusLabel("rejected")).toBe("Verificação recusada");
    expect(kycStatusLabel("outro")).toBe("Verificação desconhecida");
  });

  it("chamados de suporte", () => {
    expect(supportStatusLabel("open")).toBe("Aberto");
    expect(supportStatusLabel("in_progress")).toBe("Em atendimento");
    expect(supportStatusLabel("resolved")).toBe("Respondido");
    expect(supportStatusLabel("closed")).toBe("Encerrado");
  });

  it("pedidos manuais de depósito", () => {
    expect(depositRequestStatusLabel("pending")).toBe("Em análise");
    expect(depositRequestStatusLabel("approved")).toBe("Aprovado");
    expect(depositRequestStatusLabel("rejected")).toBe("Recusado");
    expect(depositRequestStatusLabel("cancelled")).toBe("Cancelado");
  });

  it("transações Pix", () => {
    expect(walletTxStatusLabel("PENDING")).toBe("Em andamento");
    expect(walletTxStatusLabel("COMPLETED")).toBe("Concluído");
    expect(walletTxStatusLabel("REJECTED")).toBe("Recusado");
    expect(walletTxStatusLabel("CANCELLED")).toBe("Cancelado");
  });

  it("etapas do provedor, em maiúsculas ou minúsculas", () => {
    expect(providerStatusLabel("AWAITING_PAYMENT")).toBe("Aguardando pagamento");
    expect(providerStatusLabel("depix_sent")).toBe("Pagamento recebido");
    expect(providerStatusLabel("EXPIRED_REVIEW_REQUIRED")).toBe("Em revisão");
  });

  it("código novo nunca aparece em inglês", () => {
    for (const label of [
      supportStatusLabel("waiting"),
      depositRequestStatusLabel("on_hold"),
      walletTxStatusLabel("ON_HOLD"),
      providerStatusLabel("replaced"),
    ]) {
      expect(label).not.toMatch(/[_]|waiting|hold|replaced/i);
    }
  });
});
