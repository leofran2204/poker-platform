import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { allLessons, COURSE } from "./course";

// Brazilian Pineapple tem duas versões no ar (BUSINESS_RULES, seção do Brazilian Pineapple):
// - v5 (08/12/2026, Play Money): troca no flop e no turn; descarte aberto no turn; river como no Hold'em.
// - v4 (Jogo Real e Academy até os vídeos novos): troca no flop, no turn e no river; descarte no river.
// A home e a vitrine falam da v5; as aulas e a mesa de treino continuam na v4.

const sentences = (text: string) => text.split(/[.!?](?:\s|["'`<]|$)|\r?\n|\\n/);

/** Frases da v2 (sem troca no river), erradas nas duas versões atuais. */
function v2Rule(text: string): string[] {
  return sentences(text).filter((sentence) => {
    const twoSwaps = /\b(?:2|duas) trocas\b/i.test(sentence);
    const swapWithoutRiver =
      /flop e (?:no |do )?turn/i.test(sentence) &&
      /\btro(?:c|qu)/i.test(sentence) &&
      !/river.*\btro(?:c|qu)/i.test(sentence);
    const discardWithoutSwap = /no river,? (?:você )?descart(?:e|a) uma/i.test(sentence);
    return twoSwaps || swapWithoutRiver || discardWithoutSwap;
  });
}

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

  it("nenhuma aula ensina river sem troca (a Academy segue na v4)", () => {
    const lessons = allLessons(COURSE);
    expect(lessons.flatMap((lesson) => v2Rule(JSON.stringify(lesson)).map((s) => `${lesson.id}: ${s.trim().slice(0, 200)}`))).toEqual([]);
    expect(v2Rule(read("pages/TrainingPage.tsx"))).toEqual([]);
    expect(read("pages/TrainingPage.tsx")).toContain("Na sua vez no flop, no turn e no river");
  });
});
