import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { allLessons, COURSE, type EditorialQuizQuestion, findLesson, isLessonUnlocked, isMembersOnlyLesson, isMembersOnlyVideo, lessonFormat, lessonPrerequisites, MEMBERS_ONLY_LESSON, MEMBERS_ONLY_VIDEO } from "./course";
import { ANSWER_KEY_FIELDS, MEMBERS_ONLY_LESSON_FIELDS, MEMBERS_ONLY_VIDEO_FIELDS, publicCourseContent } from "./coursePublicContent";
import sources from "@/data/courseSources.json";
import training from "@/data/courseTraining.json";
import films from "@/data/pineappleDrawFilms.json";

const lessons = allLessons();
const passed = { status: "completed", best_score: 100 };
const assetExists = (url: string) => existsSync(fileURLToPath(new URL(`../../public${url}`, import.meta.url)));
/** Aulas do Brazilian Pineapple: vídeo produzido em Remotion (ZeroTiltCurso/editorial/motion). */
const PINEAPPLE_MOTION_LESSONS = ["m5l3", "m5l4", "m5l5"];
const MOTION_LESSONS = [
  "m0l1", "m0l2", "m0l3", "m0l4", "m0l5", "m0l6", "m0l7", "m0l8", "m1l1", "m1l2", "m1l3", "m2l1", "m2l2", "m2l3", "m3l1", "m3l2", "m3l3",
  "m4l1", "m4l2", "m4l3", "m5l1", "m5l2", "m6l1", "m6l2", "m6l3", ...PINEAPPLE_MOTION_LESSONS,
];
const editorial = (file: string) => fileURLToPath(new URL(`../../../ZeroTiltCurso/editorial/${file}`, import.meta.url));
const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
/**
 * Exceção temporária aprovada pelo proprietário em 22/11/2026 (DASHBOARD S28): estes
 * vídeos já publicados seguem com a narração anterior (`pt-BR-poker-v1`) até serem
 * regravados com a voz padrão. A lista só pode diminuir: quem for regravado sai dela
 * (o teste falha se um vídeo da lista já estiver na voz nova). Mesma lista em
 * `ZeroTiltCurso/editorial/render.py` (`LEGACY_VOICE_LESSONS`).
 */
const LEGACY_VOICE_LESSONS: string[] = []; // vazia desde 24/11/2026: as 24 foram regravadas
const expectedVoice = (id: string) => LEGACY_VOICE_LESSONS.includes(id) ? "pt-BR-poker-v1" : "pt-BR-poker-v3-multilingual";

describe("integridade da Academy", () => {
  it("preserva os IDs antigos sem duplicar aulas ou perguntas", () => {
    const ids = lessons.map(l => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (let i = 1; i <= 8; i++) expect(ids).toContain(`m0l${i}`);
    for (let m = 1; m <= 6; m++) for (let l = 1; l <= 3; l++) expect(ids).toContain(`m${m}l${l}`);
    const questionIds = lessons.flatMap(l => l.quiz.map(q => q.id));
    expect(new Set(questionIds).size).toBe(questionIds.length);
  });

  it("tem gabaritos, alternativas e cartas coerentes com cada modalidade", () => {
    for (const lesson of lessons) {
      expect(lesson.quiz.length, lesson.id).toBeGreaterThan(0);
      const prompts = new Set<string>();
      for (const q of lesson.quiz as EditorialQuizQuestion[]) {
        expect(prompts.has(q.prompt), q.id).toBe(false);
        prompts.add(q.prompt);
        expect(q.options.length, q.id).toBeGreaterThan(1);
        expect(new Set(q.options).size, q.id).toBe(q.options.length);
        if (q.kind === "theory") {
          expect(Number.isInteger(q.expectedIndex), q.id).toBe(true);
          expect(q.expectedIndex, q.id).toBeGreaterThanOrEqual(0);
          expect(q.expectedIndex, q.id).toBeLessThan(q.options.length);
          continue;
        }
        expect(q.options, q.id).toContain(q.expected);
        expect([0, 3, 4, 5], q.id).toContain(q.board.length);
        const cards = [...q.hole, ...q.board];
        expect(new Set(cards).size, q.id).toBe(cards.length);
        for (const card of cards) {
          expect(card, q.id).toMatch(/^[2-9TJQKA][cdhs]$/);
          if (lesson.variant === "short_deck") expect(card, q.id).toMatch(/^[6-9TJQKA][cdhs]$/);
        }
        const count = lesson.variant === "omaha" ? 4 : lesson.variant === "pineapple_draw" ? 3 : 2;
        expect(q.hole.length, q.id).toBe(count);
      }
    }
  });

  it("mantém um grafo de pré-requisitos existente e sem ciclos", () => {
    const walk = (id: string, chain: string[] = []) => {
      expect(findLesson(id), id).toBeDefined();
      expect(chain, id).not.toContain(id);
      for (const prereq of lessonPrerequisites(id)) walk(prereq, [...chain, id]);
    };
    for (const lesson of lessons) walk(lesson.id);
  });

  it("começa em regras e permite escolher variantes sem concluir Hold’em avançado", () => {
    expect(COURSE.modules[0].lessons[0].id).toBe("m0l4");
    for (const id of ["m5l1", "m5l2", "m5l3"]) {
      expect(isLessonUnlocked(id, {})).toBe(false);
      expect(isLessonUnlocked(id, { m0l4: passed })).toBe(true);
    }
    for (const id of ["m0l1", "m0l2", "m0l3"]) expect(isLessonUnlocked(id, {})).toBe(true);
    expect(isLessonUnlocked("m5l4", { m0l4: passed })).toBe(false);
    expect(isLessonUnlocked("m5l4", { m5l3: passed })).toBe(true);
  });

  it("rejeita aula inexistente e mantém acesso ao progresso anterior", () => {
    expect(isLessonUnlocked("missing", {})).toBe(false);
    expect(isLessonUnlocked("missing", { missing: passed })).toBe(false);
    expect(isLessonUnlocked("m5l5", { m5l5: passed })).toBe(true);
    expect(isLessonUnlocked("m5l5", { m5l4: {status: "started", best_score: 69} })).toBe(false);
    expect(isLessonUnlocked("m5l5", { m5l4: {status: "started", best_score: 70} })).toBe(true);
  });

  it("não anuncia vídeo em revisão como disponível", () => {
    for (const lesson of lessons) {
      if (lesson.video?.publicationStatus === "review" || !lesson.video?.url) expect(lessonFormat(lesson)).not.toContain("Vídeo");
    }
    expect(lessonFormat(findLesson("m0l1")!)).toContain("Vídeo");
  });

  it("a exceção de voz antiga só cobre vídeos publicados que ainda não foram regravados", () => {
    expect(new Set(LEGACY_VOICE_LESSONS).size).toBe(LEGACY_VOICE_LESSONS.length);
    for (const id of LEGACY_VOICE_LESSONS) {
      const video = findLesson(id)?.video;
      expect(video?.publicationStatus, id).toBe("published");
      expect(video?.pronunciationVersion, id).toBe("pt-BR-poker-v1");
    }
    expect(LEGACY_VOICE_LESSONS.some(id => MOTION_LESSONS.includes(id))).toBe(false);
  });

  it("fontes e arquivos de vídeos publicados existem", () => {
    for (const lesson of lessons) {
      for (const id of lesson.sources ?? []) expect(sources, id).toHaveProperty(id);
      const video = lesson.video;
      if (!video?.url || video.publicationStatus === "review") continue;
      expect(video.pronunciationVersion, lesson.id).toBe(expectedVoice(lesson.id));
      expect(video.narrationHash, lesson.id).toMatch(/^[a-f0-9]{64}$/);
      for (const asset of [video.url, video.captionsUrl, video.posterUrl]) {
        expect(asset, lesson.id).toBeTruthy();
        expect(assetExists(asset!), asset).toBe(true);
      }
      expect(video.transcript?.length, lesson.id).toBeGreaterThan(100);
      for (const chapter of video.chapters ?? []) {
        expect(chapter.start).toBeGreaterThanOrEqual(0);
        expect(chapter.start).toBeLessThan(video.durationSeconds!);
      }
    }
  });

  it("todo vídeo da Academy pede conta; o texto dos episódios de história segue aberto; o Caddy aplica a mesma regra", () => {
    expect(lessons.filter(l => l.video?.url && !isMembersOnlyVideo(l)).map(l => l.id)).toEqual([]);
    expect(lessons.filter(l => !isMembersOnlyLesson(l)).map(l => l.id).sort()).toEqual(["m0l1", "m0l2", "m0l3"]);
    for (const lesson of lessons) {
      expect(lesson.video?.captionsUrl ?? lesson.video!.url!.replace(/\.mp4$/, ".vtt"), lesson.id).toMatch(MEMBERS_ONLY_VIDEO);
    }
    for (const [id, film] of Object.entries(films)) {
      const url = `/videos/${film.filename}.mp4`;
      // Os teasers do Loss Deflator e do Brazilian Pineapple são da home e ficam abertos (20/12/2026);
      // o filme de regras do Brazilian Pineapple é da Academy.
      if (id === "loss-deflator-teaser" || id === "pineapple-draw-trailer") expect(url, id).not.toMatch(MEMBERS_ONLY_VIDEO);
      else expect(url, id).toMatch(MEMBERS_ONLY_VIDEO);
    }
    expect(MEMBERS_ONLY_LESSON.source.replaceAll("\\/", "/")).toBe(String.raw`^/videos/zt-academy-[^/]+\.(mp4|vtt)$`);
    const matcher = String.raw`^/videos/zt-(academy|intro|pineapple-draw-rules)-[^/]+\.(mp4|vtt)$`;
    expect(MEMBERS_ONLY_VIDEO.source.replaceAll("\\/", "/")).toBe(matcher);
    for (const name of ["Caddyfile", "Caddyfile.local-smoke", "Caddyfile.tls-internal", "Caddyfile.tunnel", "Caddyfile.tunnel-http-only"]) {
      const caddy = readFileSync(new URL(`../../../Infraestrutura-Docker/${name}`, import.meta.url), "utf8");
      expect(caddy, name).toContain(`@course_media path_regexp course_media ${matcher}`);
      expect(caddy, name).toContain("uri /api/auth/check");
    }
  });

  it("o site publicado recebe as aulas sem gabarito e sem o texto das aulas de aluno", () => {
    const published = publicCourseContent(COURSE);
    const text = JSON.stringify(published);
    for (const field of ANSWER_KEY_FIELDS) expect(text, field).not.toContain(`"${field}":`);
    const publishedLessons = published.modules.flatMap(m => m.lessons);
    expect(publishedLessons.map(l => l.quiz.map(q => [q.id, q.prompt, q.options])))
      .toEqual(lessons.map(l => l.quiz.map(q => [q.id, q.prompt, q.options])));
    for (const [i, lesson] of lessons.entries()) {
      const out = publishedLessons[i] as unknown as Record<string, unknown> & { video?: Record<string, unknown> };
      const closed = isMembersOnlyLesson(lesson);
      for (const field of MEMBERS_ONLY_LESSON_FIELDS) {
        expect(out[field], `${lesson.id}.${field}`).toEqual(closed ? undefined : (lesson as unknown as Record<string, unknown>)[field]);
      }
      for (const field of MEMBERS_ONLY_VIDEO_FIELDS) {
        if (closed) expect(out.video?.[field], `${lesson.id}.video.${field}`).toBeUndefined();
      }
      // Título, capa, capítulos e duração continuam (vitrine e contagem do vídeo).
      expect(out.title, lesson.id).toBe(lesson.title);
      expect(out.video?.chapters, lesson.id).toEqual(lesson.video?.chapters);
      if (closed) expect(text, lesson.id).not.toContain(JSON.stringify(lesson.body!.slice(0, 80)).slice(1, -1));
    }
    // Episódios de apresentação seguem inteiros para o visitante.
    expect(publishedLessons.find(l => l.id === "m0l1")?.body).toBe(findLesson("m0l1")?.body);
    // O original (testes e API) continua completo.
    expect(JSON.stringify(COURSE)).toContain('"expectedIndex":');
  });

  it("verifica os 25 vídeos técnicos publicados, inclusive as 3 aulas do Brazilian Pineapple em Remotion", () => {
    const technical = COURSE.modules.filter(m => m.id !== "m0").flatMap(m => m.lessons);
    expect(technical).toHaveLength(25);
    for (const lesson of technical) {
      if (MOTION_LESSONS.includes(lesson.id)) {
        const manifest = JSON.parse(readFileSync(editorial(`academy-${lesson.id}-manifest.json`), "utf8"));
        expect(lesson.video?.renderer, lesson.id).toBe("remotion");
        expect(manifest.renderer, lesson.id).toBe("remotion");
        expect(manifest.lessonId, lesson.id).toBe(lesson.id);
        expect(manifest.scriptHash, lesson.id).toMatch(/^[a-f0-9]{64}$/);
        const rule = PINEAPPLE_MOTION_LESSONS.includes(lesson.id) ? "pineapple_draw_v6" : undefined;
        expect(lesson.video?.bettingRuleVersion, lesson.id).toBe(rule);
        expect(manifest.bettingRuleVersion, lesson.id).toBe(rule);
        expect(lesson.video?.url, lesson.id).toBe(`/videos/zt-academy-${lesson.id}-v4.mp4`);
      }
      const payload = { id: lesson.id, title: lesson.title, body: lesson.body, quiz: lesson.quiz,
        sources: lesson.sources ?? [], training: training.scenarios.filter(s => s.lesson === lesson.id) };
      const hash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
      const manifest = JSON.parse(readFileSync(fileURLToPath(new URL(`../../../ZeroTiltCurso/editorial/academy-${lesson.id}-manifest.json`, import.meta.url)), "utf8"));
      expect(lesson.video?.publicationStatus, lesson.id).toBe("published");
      expect(lesson.video?.contentHash, lesson.id).toBe(hash);
      expect(manifest.contentHash, lesson.id).toBe(hash);
      // Vídeos em Remotion: termos em inglês lidos em inglês (pronúncia aprovada em 11/11/2026).
      expect(lesson.video?.pronunciationVersion, lesson.id).toBe(expectedVoice(lesson.id));
      expect(manifest.pronunciationVersion, lesson.id).toBe(lesson.video?.pronunciationVersion);
      expect(manifest.narrationHash, lesson.id).toMatch(/^[a-f0-9]{64}$/);
      expect(manifest.narrationHash, lesson.id).toBe(lesson.video?.narrationHash);
      expect(lesson.video?.mediaRevision, lesson.id).toBe(manifest.mediaRevision);
      const hashes = Object.fromEntries(["mp4", "vtt", "webp"].map(ext => [ext, createHash("sha256").update(readFileSync(new URL(`../../public/videos/${manifest.filename}.${ext}`, import.meta.url))).digest("hex")]));
      expect(hashes, lesson.id).toEqual(manifest.assetHashes);
      expect(createHash("sha256").update(JSON.stringify(hashes)).digest("hex"), lesson.id).toBe(manifest.mediaRevision);
      expect(lesson.video?.rendererVersion, lesson.id).toBe(manifest.rendererVersion);
      expect(lesson.video?.renderer, lesson.id).toBe(manifest.renderer);
      const transcript = readFileSync(fileURLToPath(new URL(`../../../ZeroTiltCurso/editorial/academy-${lesson.id}-transcript.txt`, import.meta.url)), "utf8");
      expect(lesson.video?.transcript?.replace(/\r\n/g, "\n"), lesson.id).toBe(transcript.replace(/\r\n/g, "\n").trim());
      const asset = readFileSync(fileURLToPath(new URL(`../../public${lesson.video!.url}`, import.meta.url)));
      expect(createHash("sha256").update(asset).digest("hex"), lesson.id).toBe(manifest.sha256);
      expect(asset.length, lesson.id).toBe(manifest.bytes);
      expect(lesson.video?.durationSeconds, lesson.id).toBe(manifest.durationSeconds);
      expect(lesson.video?.chapters, lesson.id).toEqual(manifest.chapters);
    }
  }, 30_000); // Lê e calcula SHA-256 dos 25 MP4, inclusive em discos mais lentos.

  it("filmes da home (Brazilian Pineapple e Loss Deflator) batem com manifesto, transcrição e mídia", () => {
    expect(Object.keys(films).sort()).toEqual(["loss-deflator-teaser", "pineapple-draw-rules", "pineapple-draw-trailer"]);
    // O teaser do Loss Deflator é uma mão de Texas Hold'em (no_limit_v1), conferida no motor.
    // O filme de regras ensina a v7 (No Limit, 20/12/2026); o teaser segue na v6, cujas apostas valem também na v7.
    const rule = (id: string) => id === "loss-deflator-teaser" ? "no_limit_v1" : id === "pineapple-draw-rules" ? "pineapple_draw_v7" : "pineapple_draw_v6";
    const subject = (id: string) => id === "loss-deflator-teaser" ? "Loss Deflator" : "Brazilian Pineapple";
    for (const [id, film] of Object.entries(films)) {
      const manifest = JSON.parse(readFileSync(editorial(`${id}-manifest.json`), "utf8"));
      expect(manifest.filmId).toBe(id);
      expect(film.filename).toBe(manifest.filename);
      expect(film.filename).toBe(`zt-${id}-v1`);
      expect(film.publicationStatus).toBe("published");
      expect(film.renderer).toBe("remotion");
      expect(manifest.renderer).toBe("remotion");
      expect(film.rendererVersion).toBe(manifest.rendererVersion);
      expect(film.bettingRuleVersion).toBe(rule(id));
      expect(manifest.bettingRuleVersion).toBe(rule(id));
      expect(film.pronunciationVersion).toBe("pt-BR-poker-v3-multilingual");
      expect(film.narrationHash).toBe(manifest.narrationHash);
      expect(film.chapters).toEqual(manifest.chapters);
      expect(film.durationSeconds).toBe(manifest.durationSeconds);
      expect(film.transcript.replace(/\r\n/g, "\n")).toBe(readFileSync(editorial(`${id}-transcript.txt`), "utf8").replace(/\r\n/g, "\n").trim());
      expect(film.transcript).toContain(subject(id));
      expect(film.transcript.toLowerCase()).not.toMatch(/pineapple draw|exatamente duas|\brua\b|rival/);
      const hashes = Object.fromEntries(["mp4", "vtt", "webp"].map(ext => [ext, sha256(readFileSync(new URL(`../../public/videos/${film.filename}.${ext}`, import.meta.url)))]));
      expect(hashes, id).toEqual(manifest.assetHashes);
      expect(sha256(JSON.stringify(hashes))).toBe(manifest.mediaRevision);
      expect(film.mediaRevision).toBe(manifest.mediaRevision);
      expect(hashes.mp4).toBe(manifest.sha256);
    }
    // Decisão do dono em 21/11/2026: o filme de regras vira "Regras na prática" (~10 min, a mão comentada
    // ensina cada regra) e o trailer vira um teaser de ~60 s para a home e as redes.
    expect(films["pineapple-draw-rules"].title).toBe("Brazilian Pineapple — Regras na prática");
    expect(films["pineapple-draw-rules"].durationSeconds).toBeGreaterThanOrEqual(540);
    expect(films["pineapple-draw-rules"].durationSeconds).toBeLessThanOrEqual(720);
    expect(films["pineapple-draw-rules"].chapters).toHaveLength(13);
    expect(films["pineapple-draw-trailer"].title).toBe("Brazilian Pineapple — teaser");
    expect(films["pineapple-draw-trailer"].durationSeconds).toBeLessThanOrEqual(80);
    expect(films["pineapple-draw-rules"].transcript).toContain("duas trocas");
    // Teaser do Loss Deflator no topo da home (decisão do dono em 08/12/2026): conta exata e aviso de risco.
    expect(films["loss-deflator-teaser"].title).toBe("Loss Deflator — teaser");
    expect(films["loss-deflator-teaser"].durationSeconds).toBeLessThanOrEqual(150);
    expect(films["loss-deflator-teaser"].transcript).toContain("setenta e cinco fichas");
    expect(films["loss-deflator-teaser"].transcript).toContain("mas não a elimina");
    expect(films["loss-deflator-teaser"].transcript).toContain("maiores de dezoito anos");
    // Sem dinheiro nas demonstrações (decisão do dono em 10/12/2026): valores em fichas, sem «R$» nem «reais».
    for (const film of Object.values(films)) expect(film.transcript).not.toMatch(/R\$|\breais\b/);
    const home = readFileSync(new URL("../pages/HomePage.tsx", import.meta.url), "utf8");
    expect(home.indexOf("<LossDeflatorHero />")).toBeGreaterThan(-1);
    expect(home.indexOf("<LossDeflatorHero />")).toBeLessThan(home.indexOf('aria-labelledby="home-title"'));
  }, 30_000);

  it("a legenda começa desligada: só aparece quando o aluno liga no player", () => {
    const player = readFileSync(new URL("../components/CourseVideoPlayer.tsx", import.meta.url), "utf8");
    const track = player.match(/<track[\s\S]*?\/>/)?.[0] ?? "";
    expect(track).toContain('kind="captions"');
    expect(track).not.toMatch(/\bdefault\b/);
  });

  it("a pasta pública contém só a grade vigente, sem mídia de formatos retirados", () => {
    const active = lessons.flatMap(l => [l.video?.url, l.video?.captionsUrl, l.video?.posterUrl]);
    const names = new Set(active.filter(Boolean).map(url => url!.split("/").pop()));
    for (const film of Object.values(films)) for (const ext of ["mp4", "vtt", "webp"]) names.add(`${film.filename}.${ext}`);
    const files = readdirSync(fileURLToPath(new URL("../../public/videos", import.meta.url))).filter(file => /\.(mp4|vtt|webp|jpg)$/i.test(file));
    expect(files.length).toBe((28 + 3) * 3); // 28 aulas + 2 filmes do Brazilian Pineapple + teaser do Loss Deflator
    expect(files.some(file => /brazilian|hybrid|apresentacao|m5l[345]-v3/.test(file))).toBe(false);
    for (const file of files) expect(names.has(file), `Mídia sem referência vigente: ${file}`).toBe(true);
  });

  it("confere as contagens exatas ensinadas no Brazilian Pineapple", () => {
    const combinations = (n: number, k: number) => {
      let result = 1;
      for (let i = 1; i <= k; i++) result = result * (n - i + 1) / i;
      return result;
    };
    // Mãos de cinco cartas com no máximo duas das três privadas: flop, turn e river.
    const candidates = (board: number) =>
      [0, 1, 2].reduce((sum, hole) => sum + combinations(3, hole) * combinations(board, 5 - hole), 0);
    expect(combinations(3, 2)).toBe(3);
    expect(candidates(3)).toBe(3);
    expect(candidates(4)).toBe(15);
    expect(candidates(5)).toBe(46);
    expect(100 * 2 / 46).toBeCloseTo(4.3478, 4);
    expect(1 - (44 / 46) * (43 / 45)).toBeCloseTo(0.0860, 4);
    expect(1 - combinations(48, 3) / combinations(50, 3)).toBeCloseTo(0.117551, 6);
  });

  it("a tabela normativa mantém sequência acima de trinca no ranking clássico", () => {
    const rules = readFileSync(fileURLToPath(new URL("../../../Documentacao/BUSINESS_RULES.md", import.meta.url)), "utf8");
    expect(rules).toMatch(/\| 5\s+\| Straight\s+\| 5/);
    expect(rules).toMatch(/\| 4\s+\| Three of a Kind\s+\| 4/);
  });
});
