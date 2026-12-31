import { Link } from "react-router";
import { NewsTips } from "@/components/NewsTips";
import { isAuthenticated } from "@/lib/auth";

export function NewsPage() {
  const authed = isAuthenticated();
  const backTo = authed ? "/curso" : "/";
  return (
    <div className="zt-reading mx-auto w-full min-w-0 max-w-6xl space-y-4">
      <div>
        <Link to={backTo} className="zt-back">
          ← {authed ? "Academy" : "Início"}
        </Link>
        <h1 className="zt-page-title">Notícias do poker</h1>
        <p className="mt-1 text-sm text-felt-200">
          Cobertura do circuito — Brasil e mundo — atualizada a cada 5 minutos.
          Quer melhorar seu jogo? Veja a{" "}
          <Link to="/dicas" className="font-semibold text-gold-soft hover:underline">
            Dica do Pró
          </Link>
          .
        </p>
      </div>
      <NewsTips tab="news" />
    </div>
  );
}
