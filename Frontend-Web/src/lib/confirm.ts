/** Pergunta de confirmação do site; troca o `window.confirm`, que congela a mesa enquanto espera. */
export interface ConfirmRequest {
  title: string;
  text: string;
  /** Verbo do botão que confirma, por exemplo «Sair da mesa». */
  action: string;
  /** Botão que desiste; o foco começa nele. */
  cancel?: string;
  danger?: boolean;
}

export interface NoteRequest extends ConfirmRequest {
  /** Rótulo do campo de texto, que é opcional. */
  note: string;
}

/** Responde o texto digitado (vazio quando não há campo) ou `null` para «não». */
type Asker = (request: ConfirmRequest & { note?: string }) => Promise<string | null>;
let asker: Asker | null = null;

/** O `ConfirmHost` do Layout se registra aqui. */
export function registerConfirm(next: Asker | null): void {
  asker = next;
}

export async function askConfirm(request: ConfirmRequest): Promise<boolean> {
  if (!asker) return window.confirm(`${request.title}\n${request.text}`);
  return (await asker(request)) !== null;
}

/** Confirmação com um campo de texto opcional; `null` quer dizer que a pessoa desistiu. */
export async function askNote(request: NoteRequest): Promise<string | null> {
  if (!asker) return window.prompt(`${request.title}\n${request.note}`, "");
  return asker(request);
}
