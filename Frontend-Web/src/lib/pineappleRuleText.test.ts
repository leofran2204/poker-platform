import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { allLessons, COURSE } from "./course";

// Brazilian Pineapple (BUSINESS_RULES, seção do Brazilian Pineapple):
// - v5, em tudo desde 08/12/2026 (migration 079): troca no flop e no turn; descarte aberto no turn; river como no Hold'em.
// - v4 só vale em mesa com a versão gravada e nas mãos antigas do histórico: troca também no river e descarte no river.
// Home, vitrine, aulas e mesa de estudo ensinam a v5; a mesa do jogo explica a regra da própria mesa.

const sentences = (text: string) => text.split(/[.!?](?:\s|["'`<]|$)|\r?\n|\\n/);

/** Frases que apresentam a v4 como a regra atual (troca ou descarte no river). */
function v4Rule(text: string): string[] {
  return sentences(text).filter(
    (sentence) =>
      /\b(?:3|três) trocas\b/i.test(sentence) ||
      (/flop, no turn e no river/i.test(sentence) && /\btro(?:c|qu)/i.test(sentence)) ||
      /no river,? (?:depois da troca,? )?(?:vem o )?descart/i.test(sentence),
  );
}

const src = fileURLToPath(new URL("../", import.meta.url));
const read = (path: string) => readFileSync(`${src}${path}`, "utf8");

describe("texto da regra do Brazilian Pineapple no site", () => {
  it("home e vitrine descrevem a v5", () => {
    const pineappleCard = JSON.stringify(
      (JSON.parse(read("data/homeContent.json")) as { variants: { id: string }[] }).variants.find(
        (variant) => variant.id === "pineapple",
      ),
    );
    const stale = [
      ...v4Rule(read("pages/HomePage.tsx")).map((s) => `HomePage: ${s.trim().slice(0, 200)}`),
      ...v4Rule(pineappleCard).map((s) => `homeContent: ${s.trim().slice(0, 200)}`),
      ...v4Rule(read("components/home/LiveHandShowcase.tsx")).map((s) => `vitrine: ${s.trim().slice(0, 200)}`),
    ];
    expect(stale).toEqual([]);
    expect(read("pages/HomePage.tsx")).toContain("3 cartas · 2 trocas · 1 descarte");
    expect(read("pages/HomePage.tsx")).toContain("Três cartas. Duas trocas. Um descarte.");
    expect(read("components/home/LiveHandShowcase.tsx")).toContain('bettingStructure="pineapple_draw_v5"');
  });

  it("a mesa do jogo explica a regra da própria mesa", () => {
    const table = read("components/PokerTable.tsx");
    expect(table).toContain("Na sua vez no flop e no turn, troque uma carta ou mantenha as três · No turn, depois da troca, descarte uma");
    expect(table).toContain("Na sua vez no flop, no turn e no river, troque uma carta ou mantenha as três · No river, depois da troca, descarte uma");
  });

  it("aulas e mesa de estudo da Academy ensinam a v5", () => {
    const lessons = allLessons(COURSE);
    expect(lessons.flatMap((lesson) => v4Rule(JSON.stringify(lesson)).map((s) => `${lesson.id}: ${s.trim().slice(0, 200)}`))).toEqual([]);
    expect(v4Rule(read("data/courseTraining.json"))).toEqual([]);
    expect(v4Rule(read("pages/TrainingPage.tsx"))).toEqual([]);
    expect(read("pages/TrainingPage.tsx")).toContain("Na sua vez no flop e no turn");
    expect(read("pages/TrainingPage.tsx")).toContain("Agora o descarte do turn");
  });
});
