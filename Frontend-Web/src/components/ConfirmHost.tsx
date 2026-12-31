import { useEffect, useRef, useState } from "react";
import { registerConfirm, type ConfirmRequest } from "@/lib/confirm";

/** Mostra as perguntas de `askConfirm`. Esc, clique fora e «desistir» valem não. */
export function ConfirmHost() {
  const [request, setRequest] = useState<(ConfirmRequest & { note?: string }) | null>(null);
  const [note, setNote] = useState("");
  const resolver = useRef<((answer: string | null) => void) | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    registerConfirm(
      (next) =>
        new Promise((resolve) => {
          resolver.current?.(null);
          resolver.current = resolve;
          setNote("");
          setRequest(next);
        }),
    );
    return () => {
      registerConfirm(null);
      resolver.current?.(null);
      resolver.current = null;
    };
  }, []);

  useEffect(() => {
    if (request && !dialog.current?.open) dialog.current?.showModal();
  }, [request]);

  function answer(ok: boolean) {
    resolver.current?.(ok ? note.trim() : null);
    resolver.current = null;
    setRequest(null);
  }

  if (!request) return null;
  return (
    <dialog
      ref={dialog}
      className="zt-gate"
      aria-labelledby="zt-confirm-title"
      aria-describedby="zt-confirm-text"
      onClose={() => answer(false)}
      onClick={(e) => {
        if (e.target === e.currentTarget) answer(false);
      }}
    >
      <div className="zt-gate-body">
        <h2 id="zt-confirm-title">{request.title}</h2>
        <p id="zt-confirm-text">{request.text}</p>
        {request.note && (
          <label className="text-sm">
            {request.note}
            <textarea className="zt-input mt-1" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="zt-btn-secondary flex-1" autoFocus onClick={() => answer(false)}>
            {request.cancel ?? "Voltar"}
          </button>
          <button type="button" className={`${request.danger ? "zt-btn-danger" : "zt-btn-primary"} flex-1`} onClick={() => answer(true)}>
            {request.action}
          </button>
        </div>
      </div>
    </dialog>
  );
}
