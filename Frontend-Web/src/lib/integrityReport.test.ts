import { describe, expect, it } from "vitest";
import {
  integrityHoursLeft,
  integrityReportDraft,
  integrityReportHref,
  readIntegrityReport,
} from "./integrityReport";
import { supportCategoryLabel } from "./requestStatus";

const SEAL = "ab12".repeat(16);

describe("denúncia de trapaça", () => {
  it("leva a mesa e o lacre da mesa até o suporte", () => {
    const href = integrityReportHref({ tableId: "t-1", tableName: "Mesa Ouro", seal: SEAL });
    const search = new URLSearchParams(href.split("?")[1]);
    expect(href.startsWith("/suporte?")).toBe(true);
    expect(readIntegrityReport(search)).toEqual({ tableId: "t-1", tableName: "Mesa Ouro", seal: SEAL });
  });

  it("ignora o endereço comum do suporte e limpa um lacre adulterado", () => {
    expect(readIntegrityReport(new URLSearchParams("mesa=t-1"))).toBeNull();
    const read = readIntegrityReport(new URLSearchParams("denuncia=1&mesa=t-1&lacre=<b>zz"));
    expect(read?.seal).toBe("b");
  });

  it("monta um rascunho sem nome de jogador e com assunto dentro do limite", () => {
    const draft = integrityReportDraft({ tableId: "t-1", tableName: "M".repeat(200), seal: SEAL });
    expect(draft.subject.length).toBeLessThanOrEqual(120);
    expect(draft.message).toContain(`Lacre da mão: ${SEAL}`);
    expect(draft.message).toContain("assento");
  });

  it("conta as 48 horas do prazo a partir da abertura", () => {
    const created = "2026-12-17T12:00:00Z";
    expect(integrityHoursLeft(created, new Date("2026-12-17T12:00:00Z"))).toBe(48);
    expect(integrityHoursLeft(created, new Date("2026-12-19T11:30:00Z"))).toBe(0);
    expect(integrityHoursLeft(created, new Date("2026-12-19T13:00:00Z"))).toBeLessThan(0);
  });

  it("mostra a categoria em português", () => {
    expect(supportCategoryLabel("integrity")).toBe("Denúncia de trapaça");
    expect(supportCategoryLabel("desconhecida")).toBe("Outro assunto");
  });
});
