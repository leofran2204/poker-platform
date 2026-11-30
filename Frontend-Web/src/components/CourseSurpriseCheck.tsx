import { useEffect, useRef, useState, type RefObject } from "react";
import type { CourseSurpriseCheck as Check } from "@/api/client";

/**
 * O cronômetro controla a pausa do vídeo. A pergunta segue disponível.
 * Monte com key={check.id} para cada nova pergunta.
 */
export function CourseSurpriseCheck({
  check,
  onAnswer,
  videoRef,
}: {
  check: Check;
  onAnswer: (option: string) => Promise<void>;
  videoRef: RefObject<HTMLVideoElement | null>;
}) {
  const [left, setLeft] = useState(check.seconds_left);
  const [sending, setSending] = useState(false);
  const deadline = useRef(Infinity);
  const resumeAt = useRef(check.resume_at);
  useEffect(() => {
    const video = videoRef.current;
    if (video?.paused && video.currentTime === 0 && resumeAt.current) {
      video.currentTime = resumeAt.current;
    }
  }, [videoRef]);
  useEffect(() => {
    deadline.current = Math.min(deadline.current, Date.now() + check.seconds_left * 1000);
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000));
      setLeft(remaining);
      if (remaining === 0) window.clearInterval(timer);
    };
    const timer = window.setInterval(tick, 250);
    tick();
    return () => window.clearInterval(timer);
  }, [check.seconds_left]);

  const pausedForAnswer = left === 0;
  useEffect(() => {
    const video = videoRef.current;
    if (!pausedForAnswer || !video) return;
    const pause = () => video.pause();
    pause();
    video.addEventListener("play", pause);
    return () => video.removeEventListener("play", pause);
  }, [pausedForAnswer, videoRef]);

  return (
    <div
      role="alertdialog"
      aria-labelledby={`check-${check.id}`}
      className="space-y-3 border-t-2 border-gold-bright bg-felt-900 px-4 py-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id={`check-${check.id}`} className="text-sm font-semibold text-gold-bright">
          {check.prompt}
        </p>
        {!pausedForAnswer && (
          <span role="timer" aria-label="Tempo até a pausa do vídeo" className="rounded-sm bg-felt-800 px-2 py-1 font-mono text-xs text-cream">
            {left} s
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {check.options.map((option) => (
          <button
            key={option}
            type="button"
            disabled={sending}
            onClick={async () => {
              setSending(true);
              try {
                await onAnswer(option);
              } finally {
                setSending(false);
              }
            }}
            className="zt-btn-secondary min-h-11 text-left text-xs!"
          >
            {option}
          </button>
        ))}
      </div>
      <p role="status" className="text-sm leading-relaxed text-felt-200">
        {pausedForAnswer
          ? "Vídeo pausado. Seu progresso está salvo. Responda no seu tempo e depois dê play para continuar."
          : "Sem resposta em 60 s, o vídeo pausa. Você pode responder depois, com o tempo assistido preservado."}
      </p>
    </div>
  );
}
