import { describe, expect, it } from "vitest";
import { allLessons, isLessonUnlocked, nextLesson, PASS_SCORE } from "./course";

const done = { status: "completed", best_score: 100 };

describe("continuar de onde parei", () => {
  it("conta nova começa na primeira aula da Academy", () => {
    expect(nextLesson({})?.id).toBe(allLessons()[0].id);
  });

  it("aula reprovada continua sendo a próxima; aprovada passa para uma aula liberada", () => {
    const first = allLessons()[0].id;
    expect(nextLesson({ [first]: { status: "in_progress", best_score: PASS_SCORE - 1 } })?.id).toBe(first);
    const progress = { [first]: { status: "in_progress", best_score: PASS_SCORE } };
    const next = nextLesson(progress);
    expect(next?.id).not.toBe(first);
    expect(isLessonUnlocked(next!.id, progress)).toBe(true);
  });

  it("seguindo as sugestões, o aluno passa por todas as aulas e termina sem próxima", () => {
    const progress: Record<string, typeof done> = {};
    for (const _ of allLessons()) {
      const next = nextLesson(progress);
      expect(next).toBeDefined();
      progress[next!.id] = done;
    }
    expect(nextLesson(progress)).toBeUndefined();
  });
});
