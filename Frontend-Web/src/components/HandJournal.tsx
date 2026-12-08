import { useEffect, useRef, useState } from "react";
import { PlayingCard } from "./PlayingCard";
import { FairCheckList } from "./FairCheckList";
import { verifyFairHand, type FairResult } from "@/lib/fairDeck";
import { handNamePt } from "./PokerTable";
import {
  clearHands,
  downloadFile,
  handToText,
  loadHands,
  streetPt,
  type JournalHand,
} from "@/lib/handJournal";
import { formatTableAmount } from "@/lib/money";

interface Props {
  tableId: string;
  tableName: string;
  /** Abre direto no replay desta mão (botão "Ver replay" do resultado). */
  initialHand?: JournalHand | null;
  onClose: () => void;
}

function fmtDate(ts: number): string {
  return new Date(ts).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function HandJournal({ tableId, tableName, initialHand = null, onClose }: Props) {
  const [hands, setHands] = useState<JournalHand[]>(() => loadHands(tableId));
  const [view, setView] = useState<JournalHand | null>(initialHand);
  const [step, setStep] = useState(0);
  /** Conferência refeita agora, a pedido, para a mão aberta. */
  const [recheck, setRecheck] = useState<{ key: number; result: FairResult } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // <dialog> nativo: o navegador fecha com Esc, prende o foco e trava o fundo.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    // Trocar entre lista e replay apaga o botão focado; o foco volta ao "Fechar".
    closeRef.current?.focus();
  }, [view]);

  const close = () => dialogRef.current?.close();

  function openReplay(h: JournalHand) {
    setView(h);
    setStep(0);
  }

  function downloadAllJson() {
    downloadFile(
      `maos-${tableId.slice(0, 8)}.json`,
      JSON.stringify(hands, null, 2),
      "application/json",
    );
  }

  function downloadHandTxt(h: JournalHand) {
    downloadFile(`mao-${h.key}.txt`, handToText(h));
  }

  const snap = view?.snapshots[Math.min(step, (view?.snapshots.length ?? 1) - 1)] ?? null;

  return (
    <dialog
      ref={dialogRef}
      className="m-auto max-h-[85vh] w-[min(42rem,calc(100vw-2rem))] overflow-y-auto rounded-sm border-2 border-gold bg-felt-950 p-0 text-inherit backdrop:bg-black/70"
      aria-label="Minhas mãos"
      onClose={onClose}
      onClick={(e) => {
        // O clique fora do quadro cai no próprio <dialog> (a área escura).
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-bold text-gold-bright">
            {view ? "↺ Replay da mão" : `📥 Minhas mãos — ${tableName}`}
          </h2>
          <button ref={closeRef} type="button" className="zt-btn-secondary" onClick={close}>
            Fechar
          </button>
        </div>

        {!view && (
          <>
            {hands.length === 0 && (
              <p className="text-sm text-felt-300">
                Nenhuma mão registrada aqui ainda. Jogue uma mão até o fim que ela aparece aqui
                com suas cartas, board e resultado.
              </p>
            )}
            <ul className="space-y-2">
              {hands.map((h) => (
                <li
                  key={h.key}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-rail bg-felt-900 px-3 py-2 text-sm"
                >
                  <span className="text-cream">
                    {fmtDate(h.endedAt)} — {h.winners.join(" + ")}
                    {h.winningHand ? ` (${handNamePt(h.winningHand)})` : ""}
                  </span>
                  <span className="flex gap-2">
                    <button type="button" className="zt-btn-secondary" onClick={() => openReplay(h)}>
                      Ver
                    </button>
                    <button
                      type="button"
                      className="zt-btn-secondary"
                      onClick={() => downloadHandTxt(h)}
                    >
                      TXT
                    </button>
                  </span>
                </li>
              ))}
            </ul>
            {hands.length > 0 && (
              <div className="mt-3 flex gap-2">
                <button type="button" className="zt-btn-secondary" onClick={downloadAllJson}>
                  Baixar tudo (JSON)
                </button>
                <button
                  type="button"
                  className="zt-btn-danger"
                  onClick={() => {
                    clearHands(tableId);
                    setHands([]);
                  }}
                >
                  Apagar diário
                </button>
              </div>
            )}
          </>
        )}

        {view && snap && (
          <>
            <div className="mb-2 text-sm text-felt-300">
              {fmtDate(view.endedAt)} — passo {step + 1} de {view.snapshots.length} —{" "}
              <strong className="text-cream">{streetPt(snap.street)}</strong>
            </div>
            <div className="mb-2 flex items-center gap-2 text-sm">
              <span className="text-gold-soft">Board:</span>
              {snap.board.length === 0 ? (
                <span className="italic text-felt-400">—</span>
              ) : (
                snap.board.map((c, i) => <PlayingCard key={i} code={c} size="sm" />)
              )}
            </div>
            <div className="mb-2 flex items-center gap-2 text-sm">
              <span className="text-gold-soft">Suas cartas:</span>
              {snap.heroCards.length === 0 ? (
                <span className="italic text-felt-400">—</span>
              ) : (
                snap.heroCards.map((c, i) => <PlayingCard key={i} code={c} size="sm" />)
              )}
              <span className="ml-2 text-cream">Pote {formatTableAmount(snap.pot)}</span>
            </div>
            <ul className="mb-3 space-y-1 text-xs text-felt-200">
              {snap.bets.map((b) => (
                <li key={b.name}>
                  {b.name}: aposta {formatTableAmount(b.bet)}
                  {b.folded ? " (fold)" : ""} — stack {formatTableAmount(b.chips)}
                </li>
              ))}
            </ul>
            {step === view.snapshots.length - 1 && (
              <div className="mb-3">
                <p className="text-sm font-bold text-gold-bright">
                  {view.winners.join(" + ")}
                  {view.winningHand ? ` com ${handNamePt(view.winningHand)}` : ""}
                </p>
                {view.fair ? (
                  <div className="mt-2 rounded-sm border border-felt-700 p-2">
                    <FairCheckList result={recheck?.key === view.key ? recheck.result : view.fair} />
                    <button
                      type="button"
                      className="zt-btn-secondary mt-2"
                      onClick={() => {
                        const hand = view;
                        if (!hand.fair) return;
                        void verifyFairHand(hand.fair.input).then((result) => setRecheck({ key: hand.key, result }));
                      }}
                    >
                      Conferir de novo
                    </button>
                  </div>
                ) : null}
                {view.showdown.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-3">
                    {view.showdown.map((entry) => (
                      <div key={entry.name} className="flex items-center gap-1.5">
                        <span className="text-xs text-cream">
                          {entry.name}
                          {entry.hand ? ` (${handNamePt(entry.hand)})` : ""}
                        </span>
                        <span className="flex gap-0.5">
                          {entry.cards.slice(0, 5).map((c, i) => (
                            <PlayingCard
                              key={`${entry.name}-${i}`}
                              code={c}
                              size="sm"
                              highlight={view.winners.includes(entry.name)}
                            />
                          ))}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="zt-btn-secondary"
                disabled={step <= 0}
                onClick={() => setStep((v) => Math.max(0, v - 1))}
              >
                ← Anterior
              </button>
              <button
                type="button"
                className="zt-btn-secondary"
                disabled={step >= view.snapshots.length - 1}
                onClick={() => setStep((v) => Math.min(view.snapshots.length - 1, v + 1))}
              >
                Próximo →
              </button>
              <button
                type="button"
                className="zt-btn-secondary"
                onClick={() => downloadHandTxt(view)}
              >
                Baixar TXT
              </button>
              <button type="button" className="zt-btn-secondary" onClick={() => setView(null)}>
                Voltar à lista
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
