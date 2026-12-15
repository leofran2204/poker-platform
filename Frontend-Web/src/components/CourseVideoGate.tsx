import { Link } from "react-router";

/**
 * No lugar do player, para quem não entrou na conta: todo vídeo da Academy pede
 * conta desde 13/12/2026 (decisão do dono). O servidor também recusa o arquivo
 * (`@course_media` no Caddyfile), então este cartão é só o convite.
 */
export function CourseVideoGate({ posterUrl, title }: { posterUrl?: string; title: string }) {
  return (
    <div className="zt-panel overflow-hidden border border-gold-soft/30">
      {posterUrl && (
        <img src={posterUrl} width="1280" height="720" alt="" loading="lazy" className="aspect-video w-full object-cover opacity-40" />
      )}
      <div className="space-y-3 p-5 text-center">
        <p className="text-sm font-semibold text-cream">Vídeo para quem tem conta</p>
        <p className="text-xs text-felt-300">
          Crie sua conta grátis para assistir a «{title}» e a todos os vídeos da Academy.
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <Link to="/register" className="zt-btn-primary text-xs!">Criar conta grátis</Link>
          <Link to="/login" className="zt-btn-secondary text-xs!">Entrar</Link>
        </div>
      </div>
    </div>
  );
}
