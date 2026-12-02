import { useEffect, useRef, useState } from "react";
import { fetchMe } from "@/api/client";
import { getSessionMarker } from "@/lib/auth";
import { LESSON_NOTES_MAX, readLessonNotes, saveLessonNotes } from "@/lib/academy";

interface Props {
  lessonId: string;
  lessonTitle: string;
  authed: boolean;
}

/**
 * Caderno de estudo da aula. Os vídeos terminam com «registre sua justificativa no caderno»:
 * este é o caderno. Com conta, salva sozinho neste navegador; sem conta, só exporta.
 */
export function LessonNotebook({ lessonId, lessonTitle, authed }: Props) {
  const [owner, setOwner] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (!authed) return;
    const session = getSessionMarker();
    let active = true;
    void fetchMe().then(({ user_id }) => {
      if (!active || !user_id || getSessionMarker() !== session) return;
      setOwner(user_id);
      setNotes(readLessonNotes(user_id, lessonId));
    }).catch(() => {
      if (active) setStatus("Não foi possível confirmar sua conta. Exporte para guardar suas anotações.");
    });
    return () => { active = false; };
  }, [authed, lessonId]);

  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);

  function change(value: string) {
    setNotes(value);
    if (!owner) return;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setStatus(saveLessonNotes(owner, lessonId, value) ? "Salvo neste navegador." : "O navegador não permitiu salvar. Exporte para guardar.");
    }, 600);
  }

  function download() {
    const text = `Zero Tilt Academy · ${lessonTitle}\n\n${notes.trim()}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `zt-caderno-${lessonId}.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="zt-panel space-y-3 p-4" aria-labelledby={`caderno-${lessonId}`}>
      <div>
        <p className="text-xs uppercase tracking-wider text-gold-soft">Caderno de estudo</p>
        <h2 id={`caderno-${lessonId}`} className="text-base font-semibold text-cream">Registre sua justificativa</h2>
      </div>
      <label htmlFor={`caderno-texto-${lessonId}`} className="block text-sm text-felt-200">
        Escreva a resposta do exercício do vídeo, o porquê dela e o que você quer revisar.
      </label>
      <textarea
        id={`caderno-texto-${lessonId}`}
        rows={5}
        maxLength={LESSON_NOTES_MAX}
        value={notes}
        onChange={(event) => change(event.target.value)}
        placeholder="Minha resposta, a justificativa e uma dúvida para revisar…"
        className="zt-input w-full rounded-sm p-3 text-sm"
      />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="zt-btn-secondary text-xs!" disabled={!notes.trim()} onClick={download}>
          Exportar anotações
        </button>
        {status && <p role="status" className="text-xs text-felt-300">{status}</p>}
      </div>
      <p className="text-xs text-felt-400">
        {owner
          ? "Fica salvo só neste navegador, na sua conta. A mesa de treino tem um caderno próprio, ao lado da mesa."
          : authed
            ? "Confirmando sua conta para salvar neste navegador…"
            : "Entre na sua conta para salvar neste navegador. Sem conta, use Exportar para guardar uma cópia."}
      </p>
    </section>
  );
}
