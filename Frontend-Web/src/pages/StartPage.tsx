import { Link, Navigate } from "react-router";
import { TrainingButton } from "@/components/TrainingButton";
import { getUsername, isAuthenticated } from "@/lib/auth";

/** Primeira tela da conta nova: três caminhos, cada um com um botão. */
export function StartPage() {
  if (!isAuthenticated()) return <Navigate to="/login?returnTo=/comecar" replace />;
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header>
        <h1 className="text-2xl font-extrabold text-gold-bright sm:text-3xl">Conta pronta, {getUsername()}</h1>
        <p className="mt-1 text-base text-felt-200">Por onde você quer começar?</p>
      </header>
      <div className="grid gap-4 md:grid-cols-3">
        <section className="zt-panel flex flex-col gap-3 p-5">
          <h2 className="text-lg font-bold text-cream">Treino grátis</h2>
          <p className="flex-1 text-sm text-felt-200">
            Você já tem 150 fichas para as mesas e 150 para torneios. Sem documento e sem depósito.
          </p>
          <TrainingButton className="zt-btn-primary min-h-11 w-full">Jogar agora</TrainingButton>
        </section>
        <section className="zt-panel flex flex-col gap-3 p-5">
          <h2 className="text-lg font-bold text-cream">Jogo Real</h2>
          <p className="flex-1 text-sm text-felt-200">
            Primeiro, verifique sua identidade. Depois da aprovação, deposite na Carteira e escolha a mesa.
          </p>
          <Link to="/verificacao" className="zt-btn-secondary min-h-11 w-full">
            Verificar identidade
          </Link>
        </section>
        <section className="zt-panel flex flex-col gap-3 p-5">
          <h2 className="text-lg font-bold text-cream">Aprender primeiro</h2>
          <p className="flex-1 text-sm text-felt-200">
            Aulas em vídeo desde as regras, com exercícios e mesa de prática em cada módulo.
          </p>
          <Link to="/curso" className="zt-btn-secondary min-h-11 w-full">
            Abrir a Academy
          </Link>
        </section>
      </div>
      <p className="text-sm">
        <Link to="/lobby" className="font-semibold text-gold-bright underline">
          Ver todas as mesas e torneios
        </Link>
      </p>
    </div>
  );
}
