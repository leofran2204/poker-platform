import { Component, type ErrorInfo, type ReactNode } from "react";
import { BrandMark } from "@/components/BrandMark";
import { isDarkRoute } from "@/lib/theme";

interface Props {
  children: ReactNode;
}

interface State {
  failed: boolean;
}

/** Última barreira: um erro ao desenhar mostra esta tela, e não a página em branco. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error("Erro ao desenhar a tela", error, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    // Fora do Layout, a tela liga sozinha o tema da rota.
    const theme = isDarkRoute(window.location.pathname) ? "" : "zt-shell--light ";
    return (
      <main className={`${theme}flex min-h-screen items-center justify-center p-4`}>
        <div className="zt-panel w-full max-w-md space-y-4 p-6 text-center" role="alert">
          <div className="flex items-center justify-center gap-2 font-bold">
            <BrandMark size={48} />
            Zero Tilt
          </div>
          <h1 className="text-xl font-semibold">Esta tela parou de funcionar</h1>
          <p className="text-sm">
            Recarregue a página para continuar. Se você estava numa mesa, volte logo: o tempo da sua vez continua correndo.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <button type="button" className="zt-btn-primary" onClick={() => window.location.reload()}>
              Recarregar
            </button>
            {/* Link comum, e não do roteador: recomeça o site do zero. */}
            <a href="/" className="zt-btn-secondary">
              Ir para o início
            </a>
          </div>
        </div>
      </main>
    );
  }
}
