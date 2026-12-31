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

type Asker = (request: ConfirmRequest) => Promise<boolean>;
let asker: Asker | null = null;

/** O `ConfirmHost` do Layout se registra aqui. */
export function registerConfirm(next: Asker | null): void {
  asker = next;
}

export function askConfirm(request: ConfirmRequest): Promise<boolean> {
  return asker ? asker(request) : Promise.resolve(window.confirm(`${request.title}\n${request.text}`));
}
