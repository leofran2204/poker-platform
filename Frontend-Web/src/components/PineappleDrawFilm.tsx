import { useId, useRef, useState } from "react";
import { Link } from "react-router";
import films from "@/data/pineappleDrawFilms.json";
import { isAuthenticated } from "@/lib/auth";
import type { CourseVideoInfo } from "@/lib/course";
import { formatLessonDuration } from "@/lib/courseDuration";
import { CourseVideoPlayer } from "./CourseVideoPlayer";

/**
 * Filmes do Brazilian Pineapple, só na Academy e só para quem tem conta (13/12/2026).
 * Na home, a mão animada em 3D (`PineappleHand3D`) ocupa o lugar deles; o teaser do
 * Loss Deflator fica no topo da home (LossDeflatorHero).
 */
type FilmId = "pineapple-draw-trailer" | "pineapple-draw-rules";

/**
 * Filmes do Brazilian Pineapple produzidos em Remotion (`motion/produce.py --publish`).
 * O id `pineapple-draw-trailer` é técnico (nome do arquivo e da composição): desde
 * 21/11/2026 o conteúdo é o teaser de ~60 s; o trailer antigo foi retirado.
 */
const FILMS: Record<FilmId, { label: string; heading: string; video: CourseVideoInfo }> = {
  "pineapple-draw-trailer": {
    label: "Teaser",
    heading: films["pineapple-draw-trailer"].title,
    video: media(films["pineapple-draw-trailer"]),
  },
  "pineapple-draw-rules": {
    label: "Regras na prática",
    heading: films["pineapple-draw-rules"].title,
    video: media(films["pineapple-draw-rules"]),
  },
};
/** Academy: Regras na prática (antes das aulas 1, 2 e 3) e, na segunda aba, o teaser. */
const ORDER: FilmId[] = ["pineapple-draw-rules", "pineapple-draw-trailer"];

function media(film: (typeof films)[FilmId]): CourseVideoInfo {
  return {
    publicationStatus: film.publicationStatus as CourseVideoInfo["publicationStatus"],
    renderer: "remotion",
    rendererVersion: film.rendererVersion,
    pronunciationVersion: film.pronunciationVersion,
    narrationHash: film.narrationHash,
    mediaRevision: film.mediaRevision,
    bettingRuleVersion: film.bettingRuleVersion,
    durationSeconds: film.durationSeconds,
    transcript: film.transcript,
    chapters: film.chapters,
    url: `/videos/${film.filename}.mp4`,
    captionsUrl: `/videos/${film.filename}.vtt`,
    posterUrl: `/videos/${film.filename}.webp`,
  };
}

/** Duração compacta para as abas (cabe numa linha no celular): 9:47. */
function clock(seconds: number): string {
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

const rules = FILMS["pineapple-draw-rules"].video;

/** Cartão de Regras na prática, primeiro item da trilha; sem conta, leva ao cadastro. */
export function PineappleDrawFilm() {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [current, setCurrent] = useState<FilmId | null>(null);
  const film = current ? FILMS[current] : null;
  const order = ORDER;
  const authed = isAuthenticated();

  function show() {
    setCurrent(order[0]);
    dialog.current?.showModal();
  }

  return <>
    {authed ? (
      <button ref={trigger} type="button" onClick={show} aria-haspopup="dialog" className="group grid w-full overflow-hidden rounded-lg border border-gold-soft/40 bg-felt-900 text-left focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-gold-soft sm:grid-cols-2">
        <FilmCardBody action={`▶ Assistir · ${formatLessonDuration(rules.durationSeconds!)} · português com legendas e capítulos`} />
      </button>
    ) : (
      <Link to="/register" className="group grid w-full overflow-hidden rounded-lg border border-gold-soft/40 bg-felt-900 text-left focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-gold-soft sm:grid-cols-2">
        <FilmCardBody action="Crie sua conta grátis para assistir · os vídeos da Academy são para quem tem conta" />
      </Link>
    )}
    <dialog ref={dialog} aria-labelledby={titleId}
      className="m-auto max-h-[94dvh] w-[min(1050px,96vw)] overflow-y-auto rounded-lg border border-gold-soft/50 bg-felt-950 p-0 text-cream backdrop:bg-black/90"
      onClose={() => { setCurrent(null); trigger.current?.focus(); }}>
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-felt-700 bg-felt-950 px-4 py-2">
        {/* O título do vídeo atual já aparece no player; aqui só a modalidade. */}
        <h2 id={titleId} className="font-sans! text-base! font-bold! tracking-normal!">Brazilian Pineapple</h2>
        <div className="flex items-center gap-2">
          {order.length > 1 && <div className="flex rounded-sm border border-felt-700 p-0.5" role="group" aria-label="Escolha o vídeo">
            {order.map(id => (
              <button key={id} type="button" aria-pressed={current === id} onClick={() => setCurrent(id)}
                aria-label={`${FILMS[id].label}, ${formatLessonDuration(FILMS[id].video.durationSeconds!)}`}
                className={`min-h-11 whitespace-nowrap rounded-sm px-3 text-xs font-semibold focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-gold-soft ${current === id ? "bg-gold-soft text-felt-950" : "text-felt-200 hover:text-cream"}`}>
                {FILMS[id].label} · {clock(FILMS[id].video.durationSeconds!)}
              </button>
            ))}
          </div>}
          <button type="button" className="min-h-11 min-w-11 rounded-sm text-xl focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-gold-soft" aria-label="Fechar vídeo" onClick={() => dialog.current?.close()}>×</button>
        </div>
      </div>
      {film && <CourseVideoPlayer key={current} video={film.video} lessonTitle={film.heading} />}
    </dialog>
  </>;
}

function FilmCardBody({ action }: { action: string }) {
  return <>
    <img src={`${rules.posterUrl}?r=${rules.mediaRevision}`} width="1280" height="720" alt="" className="h-full w-full object-cover" />
    <span className="flex flex-col justify-center gap-2 p-5">
      <span className="text-xs font-bold uppercase tracking-wider text-gold-soft">Comece aqui · Regras na prática</span>
      <span className="text-lg font-bold text-cream">Três cartas. Duas trocas. Um descarte.</span>
      <span className="text-sm leading-relaxed text-felt-200">Uma mão inteira, comentada ação por ação, ensina cada regra: a troca na sua vez, o descarte do turn, o relógio, as apostas No Limit, all-in e Loss Deflator. Depois, siga para as aulas 1, 2 e 3.</span>
      <span className="text-xs text-gold-soft">{action}</span>
    </span>
  </>;
}
