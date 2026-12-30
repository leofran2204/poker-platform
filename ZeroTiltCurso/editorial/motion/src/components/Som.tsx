import React from "react";
import { Audio } from "remotion";

/** Render na nuvem (tools/render-parte.mjs): sem nenhum áudio, porque os arquivos de som não vão para o GitHub. */
const MUTED = process.env.REMOTION_SEM_SOM === "1";

/** Todo áudio dos vídeos passa por aqui. */
export const Som: React.FC<React.ComponentProps<typeof Audio>> = (props) => (MUTED ? null : <Audio {...props} />);
