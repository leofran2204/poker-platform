import type { ReactNode } from "react";

const TONES = {
  error: "border-red-800 bg-red-950/50 text-red-200",
  ok: "border-emerald-700 bg-emerald-950/40 text-emerald-100",
  warn: "border-amber-700 bg-amber-950/40 text-amber-100",
  info: "border-felt-600 bg-felt-950/60 text-felt-200",
} as const;

/** Aviso único do site. Erro é lido na hora pelo leitor de tela; `ok` espera a vez; os outros são texto da página. */
export function Notice({
  tone,
  className = "",
  children,
}: {
  tone: keyof typeof TONES;
  className?: string;
  children: ReactNode;
}) {
  const role = tone === "error" ? "alert" : tone === "ok" ? "status" : undefined;
  return (
    <div role={role} className={`rounded-sm border px-3 py-2 text-sm leading-relaxed ${TONES[tone]} ${className}`}>
      {children}
    </div>
  );
}
