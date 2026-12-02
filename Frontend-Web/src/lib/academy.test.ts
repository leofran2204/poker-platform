import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allLessons, COURSE } from "./course";
import { LESSON_NOTES_MAX, newStudySeed, playStudy, readLessonNotes, readStudyRecords, saveLessonNotes, saveStudyRecord, TRAINING, type StudyRecord } from "./academy";

const owner = "aluno-a";
const storage = new Map<string, string>();
const record = (seed = 1): StudyRecord => ({ version: TRAINING.version, id: `primeira-mao:${seed}`, scenario: "primeira-mao", seed, when: "2026-09-28T12:00:00Z", decisions: 1, correct: 1, notes: "Plano antes de agir", actions: [{ action: "call", answer: "50" }] });
beforeEach(() => { storage.clear(); vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) }); });
afterEach(() => vi.unstubAllGlobals());

describe("mesas de estudo", () => {
  it("cobre cada módulo e aula com IDs únicos e a modalidade correta", () => {
    expect(new Set(TRAINING.scenarios.map(s => s.id)).size).toBe(TRAINING.scenarios.length);
    for (const m of COURSE.modules) expect(TRAINING.scenarios.some(s => s.module === m.id)).toBe(true);
    for (const l of allLessons()) {
      const matches = TRAINING.scenarios.filter(s => s.lesson === l.id);
      expect(matches.length, l.id).toBeGreaterThan(0);
      for (const s of matches) expect(s.variant, s.id).toBe(l.variant ?? "holdem");
    }
  });
  it("preserva seed, decisões e notas e substitui a mesma sessão", () => {
    expect(saveStudyRecord(owner, record())).toBe(true);
    expect(saveStudyRecord(owner, { ...record(), notes: "Linha alternativa" })).toBe(true);
    expect(readStudyRecords(owner)).toEqual([{ ...record(), notes: "Linha alternativa" }]);
    for (let i = 2; i <= 55; i++) saveStudyRecord(owner, record(i));
    expect(readStudyRecords(owner)).toHaveLength(50);
    expect(readStudyRecords(owner)[0].seed).toBe(55);
  });
  it("isola contas com o mesmo ID de registro e preserva o caderno antigo sem dono", () => {
    const legacy = JSON.stringify([{ ...record(), notes: "Nota antiga" }]);
    storage.set("zt-academy-practice-v1", legacy);
    expect(readStudyRecords(owner)).toEqual([]);
    expect(saveStudyRecord(owner, record())).toBe(true);
    const other = "aluno-b";
    expect(readStudyRecords(other)).toEqual([]);
    expect(saveStudyRecord(other, { ...record(), notes: "Segunda conta" })).toBe(true);
    expect(readStudyRecords(owner)).toEqual([record()]);
    expect(readStudyRecords(other)[0].notes).toBe("Segunda conta");
    expect(saveStudyRecord("", record())).toBe(false);
    expect(readStudyRecords("")).toEqual([]);
    expect(storage.get("zt-academy-practice-v1")).toBe(legacy);
  });
  it("descarta registros corrompidos ou de outra versão", () => {
    const invalid = [null, {}, { ...record(), version: -1 }, { ...record(), scenario: "absent" }, { ...record(), seed: -1 }, { ...record(), when: "invalid" }, { ...record(), correct: 2 }, { ...record(), actions: [{ action: "raise", amount: 2.5 }] }, { ...record(), actions: [{ action: "unknown" }] }];
    storage.set(`zt-academy-practice-v2:${owner}`, JSON.stringify([...invalid, record()]));
    expect(readStudyRecords(owner)).toEqual([record()]);
    storage.set(`zt-academy-practice-v2:${owner}`, "not json");
    expect(readStudyRecords(owner)).toEqual([]);
  });
  it("trata navegador sem armazenamento sem perder a mesa", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw Error("blocked"); }, setItem: () => { throw Error("blocked"); } });
    expect(readStudyRecords(owner)).toEqual([]);
    expect(saveStudyRecord(owner, record())).toBe(false);
    expect(saveStudyRecord(owner, { ...record(), notes: "x".repeat(3001) })).toBe(false);
  });
  it("envia apenas cenário, seed, versão e decisões e propaga cancelamento", async () => {
    const signal = new AbortController().signal;
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ scenario: "primeira-mao" }) });
    vi.stubGlobal("fetch", fetcher);
    await expect(playStudy("primeira-mao", 42, [], signal)).resolves.toEqual({ scenario: "primeira-mao" });
    expect(fetcher).toHaveBeenCalledWith("/api/academy/play", expect.objectContaining({ signal, body: JSON.stringify({ version: TRAINING.version, scenario: "primeira-mao", seed: 42, actions: [] }) }));
    fetcher.mockResolvedValueOnce({ ok: false, json: async () => ({ error: "Cenário inexistente" }) });
    await expect(playStudy("missing", 42, [])).rejects.toThrow("Cenário inexistente");
  });
  it("guarda o caderno da aula por conta e por aula e apaga a nota vazia", () => {
    expect(saveLessonNotes(owner, "m0l1", "Observação: o flop. Inferência: o range do rival.")).toBe(true);
    expect(readLessonNotes(owner, "m0l1")).toBe("Observação: o flop. Inferência: o range do rival.");
    expect(readLessonNotes(owner, "m0l2")).toBe("");
    expect(readLessonNotes("aluno-b", "m0l1")).toBe("");
    expect(saveLessonNotes(owner, "m0l1", "   ")).toBe(true);
    expect(storage.size).toBe(0);
    expect(saveLessonNotes("", "m0l1", "sem dono")).toBe(false);
    expect(saveLessonNotes(owner, "m0l1", "x".repeat(LESSON_NOTES_MAX + 1))).toBe(false);
  });
  it("gera seeds inteiras compatíveis com u32", () => {
    for (let i = 0; i < 20; i++) { const seed = newStudySeed(); expect(Number.isInteger(seed)).toBe(true); expect(seed).toBeGreaterThanOrEqual(0); expect(seed).toBeLessThanOrEqual(0xffffffff); }
  });
});
