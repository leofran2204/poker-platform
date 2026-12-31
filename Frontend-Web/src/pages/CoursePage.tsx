import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router";
import { motion } from "motion/react";
import { fetchCourseProgress, type CourseProgressItem } from "@/api/client";
import { BrandMark } from "@/components/BrandMark";
import { PineappleDrawFilm } from "@/components/PineappleDrawFilm";
import { COURSE, findLesson, isLessonUnlocked, lessonFormat, lessonPrerequisites, nextLesson, PASS_SCORE } from "@/lib/course";
import { isAuthenticated } from "@/lib/auth";

export function CoursePage() {
  const [progress, setProgress] = useState<Record<string, CourseProgressItem>>({});
  // Só oferece «Continuar» depois de saber onde o aluno parou.
  const [loaded, setLoaded] = useState(false);
  const authed = isAuthenticated();
  const { hash } = useLocation();

  // Links como /curso#trilha-pineapple (botão "Aprenda as regras" da home) abrem na trilha.
  useEffect(() => {
    if (hash) document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView();
  }, [hash]);

  useEffect(() => {
    if (!authed) return;
    fetchCourseProgress()
      .then((items) => {
        const map: Record<string, CourseProgressItem> = {};
        for (const it of items) map[it.lesson_id] = it;
        setProgress(map);
        setLoaded(true);
      })
      .catch(() => {});
  }, [authed]);

  const passed = (id: string) => progress[id]?.status === "completed" || (progress[id]?.best_score ?? 0) >= PASS_SCORE;
  const next = loaded ? nextLesson(progress) : undefined;
  const total = COURSE.modules.flatMap((m) => m.lessons).length;
  const done = COURSE.modules
    .flatMap((m) => m.lessons)
    .filter((l) => passed(l.id)).length;
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);

  const tone = (id: string) =>
    id.includes("pineapple") ? "pineapple" : id.includes("short") ? "shortdeck" : id.includes("omaha") ? "omaha" : "holdem";
  const minutes = (seconds?: number) => (seconds ? `${Math.max(1, Math.round(seconds / 60))} min` : null);

  return (
    <div className="zt-academy">
      <header className="zt-academy-head">
        <div>
          <p className="zt-lobby-eyebrow">
            <BrandMark /> Zero Tilt Academy
          </p>
          <h1>
            Aprenda o jogo. <em>Depois jogue.</em>
          </h1>
          <p className="zt-lobby-sub">
            Assista às aulas, resolva os exercícios e pratique na mesa de cada módulo. Nota mínima para avançar: {PASS_SCORE}%.
          </p>
          {!authed ? (
            <p className="mt-4 flex flex-wrap gap-2">
              <Link to="/register" className="zt-btn-primary min-h-11">Criar conta grátis</Link>
              <Link to="/login" className="zt-btn-secondary min-h-11">Entrar</Link>
            </p>
          ) : next ? (
            <p className="mt-4">
              <Link to={`/curso/${next.id}`} className="zt-btn-primary min-h-11">
                {Object.keys(progress).length > 0 ? "Continuar" : "Começar"}: {next.title} →
              </Link>
            </p>
          ) : loaded ? (
            <p className="mt-4">
              <Link to="/curso/certificado" className="zt-btn-primary min-h-11">Ir para o certificado →</Link>
            </p>
          ) : null}
          <p className="mt-2 flex flex-wrap gap-x-5 text-sm">
            <Link to="/lobby" className="inline-flex min-h-11 items-center text-gold-soft hover:underline">
              Lobby
            </Link>
            <Link to="/noticias" className="inline-flex min-h-11 items-center text-gold-soft hover:underline">
              Notícias
            </Link>
            <Link to="/dicas" className="inline-flex min-h-11 items-center text-gold-soft hover:underline">
              Dica do Pró
            </Link>
          </p>
        </div>
        <div className="zt-academy-progress" aria-label={`${done} de ${total} aulas concluídas`}>
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <circle cx="60" cy="60" r="52" className="track" />
            <motion.circle
              cx="60"
              cy="60"
              r="52"
              className="bar"
              strokeDasharray={2 * Math.PI * 52}
              initial={{ strokeDashoffset: 2 * Math.PI * 52 }}
              animate={{ strokeDashoffset: 2 * Math.PI * 52 * (1 - pct / 100) }}
              transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
            />
          </svg>
          <div>
            <strong>{authed ? `${pct}%` : total}</strong>
            <span>{authed ? `${done}/${total} aulas` : "aulas"}</span>
          </div>
        </div>
      </header>

      <p className="rounded-xl border border-gold/40 bg-felt-800/70 px-4 py-3 text-sm text-felt-200">
        {!authed && <>Sem conta, o progresso não fica salvo. As trilhas por modalidade abrem depois da aula de regras. </>}
        <strong className="text-cream">Certificado Zero Tilt Academy:</strong> conclua as aulas obrigatórias (vídeo e quiz) e passe na
        prova final. A história do poker é opcional.{" "}
        <Link to="/curso/certificado" className="text-gold-soft underline">
          {authed ? "Ver o que falta →" : "Como funciona →"}
        </Link>
      </p>

      {COURSE.modules.map((m) => (
        <section key={m.id} id={`trilha-${m.id}`} className={`zt-track ${tone(m.id)} scroll-mt-20`} aria-labelledby={`track-${m.id}`}>
          <div className="zt-track-head">
            <div>
              <h2 id={`track-${m.id}`}>{m.title}</h2>
              <p>{m.subtitle}</p>
            </div>
            <Link to={`/curso/mesa/${m.id}`} className="zt-track-practice">
              Praticar na mesa →
            </Link>
          </div>
          {/* Ordem do Brazilian Pineapple: Regras na prática → aulas 1, 2 e 3. */}
          {m.id === "pineapple" && <div className="mb-4 zt-dark-island overflow-hidden"><PineappleDrawFilm /></div>}
          <div className="zt-lesson-grid">
            {m.lessons.map((l, i) => {
              const item = progress[l.id];
              const isPassed = passed(l.id);
              const unlocked = isLessonUnlocked(l.id, progress);
              const missing = unlocked ? undefined : lessonPrerequisites(l.id).find((id) => !passed(id));
              const missingHere = m.lessons.findIndex((x) => x.id === missing);
              const lockReason = missingHere >= 0
                ? `🔒 Abre depois da aula ${missingHere + 1}`
                : `🔒 Abre depois de: ${(missing && findLesson(missing)?.title) ?? "aula anterior"}`;
              const poster = l.video?.posterUrl;
              const length = minutes(l.video?.durationSeconds);
              const body = (
                <>
                  <div className="zt-lesson-cover">
                    {poster ? <img src={poster} alt="" loading="lazy" width={640} height={360} /> : <span className="zt-lesson-nocover">♠</span>}
                    <span className="zt-lesson-number">{String(i + 1).padStart(2, "0")}</span>
                    {length && <span className="zt-lesson-length">{length}</span>}
                    {unlocked ? <span className="zt-lesson-play" aria-hidden="true">▶</span> : null}
                  </div>
                  <div className="zt-lesson-info">
                    <h3>{l.title}</h3>
                    <p>
                      {lessonFormat(l)} · {l.quiz.length} {l.quiz.length === 1 ? "questão" : "questões"}
                    </p>
                    <span className={`zt-lesson-status ${!unlocked ? "locked" : isPassed ? "done" : item ? "retry" : ""}`}>
                      {!unlocked ? lockReason : isPassed ? `✓ Concluída · ${item?.best_score ?? 100}%` : item ? `${item.best_score}% · refazer` : "Disponível"}
                    </span>
                  </div>
                </>
              );
              return unlocked ? (
                <motion.div key={l.id} initial={{ opacity: 0, y: 14 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ duration: 0.3, delay: Math.min(i, 6) * 0.04 }} whileHover={{ y: -4 }}>
                  <Link to={`/curso/${l.id}`} className="zt-lesson-card">
                    {body}
                  </Link>
                </motion.div>
              ) : (
                <div key={l.id} className="zt-lesson-card locked">
                  {body}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
