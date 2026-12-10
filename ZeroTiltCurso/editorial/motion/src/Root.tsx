import React from "react";
import { Composition } from "remotion";
import m5l3Script from "./data/academy-m5l3.json";
import m5l4Script from "./data/academy-m5l4.json";
import m5l5Script from "./data/academy-m5l5.json";
import rulesScript from "./data/pineapple-draw-rules.json";
import trailerScript from "./data/pineapple-draw-trailer.json";
import deflatorScript from "./data/loss-deflator-teaser.json";
import m5l3Timings from "./generated/academy-m5l3.timings.json";
import m5l4Timings from "./generated/academy-m5l4.timings.json";
import m5l5Timings from "./generated/academy-m5l5.timings.json";
import rulesTimings from "./generated/pineapple-draw-rules.timings.json";
import trailerTimings from "./generated/pineapple-draw-trailer.timings.json";
import deflatorTimings from "./generated/loss-deflator-teaser.timings.json";
import { Script, Timings } from "./lib/timeline";
import { H, W } from "./theme";
import { totalFrames, Video } from "./Video";
import { ACADEMY_LESSONS } from "./generated/academy-index";
import { ACADEMY_SCENES } from "./videos/AcademyScenes";
import { PINEAPPLE_DRAW_SCENES } from "./videos/PineappleDrawRules";
import { CURVES_PREVIEW_FRAMES, CurvesPreview } from "./videos/CurvesPreview";
import type { SceneMap } from "./Video";

type Entry = { id: string; script: Script; timings: Timings; scenes: SceneMap; label: string; chrome?: boolean };

/* Um vídeo = roteiro (src/data) + tempos da narração (src/generated) + cenas. */
const VIDEOS: Entry[] = [
  {
    id: "PineappleDrawRules",
    script: rulesScript as Script,
    timings: rulesTimings as Timings,
    scenes: PINEAPPLE_DRAW_SCENES,
    label: "ZT ACADEMY · BRAZILIAN PINEAPPLE",
  },
  {
    id: "PineappleDrawTrailer",
    script: trailerScript as Script,
    timings: trailerTimings as Timings,
    scenes: PINEAPPLE_DRAW_SCENES,
    label: "ZT POKER · BRAZILIAN PINEAPPLE",
    chrome: false,
  },
  {
    id: "LossDeflatorTeaser",
    script: deflatorScript as Script,
    timings: deflatorTimings as Timings,
    scenes: PINEAPPLE_DRAW_SCENES,
    label: "ZT POKER · LOSS DEFLATOR",
    chrome: false,
  },
  { id: "AcademyM5L3", script: m5l3Script as Script, timings: m5l3Timings as Timings, scenes: PINEAPPLE_DRAW_SCENES, label: "ZT ACADEMY · BRAZILIAN PINEAPPLE · AULA 1" },
  { id: "AcademyM5L4", script: m5l4Script as Script, timings: m5l4Timings as Timings, scenes: PINEAPPLE_DRAW_SCENES, label: "ZT ACADEMY · BRAZILIAN PINEAPPLE · AULA 2" },
  { id: "AcademyM5L5", script: m5l5Script as Script, timings: m5l5Timings as Timings, scenes: PINEAPPLE_DRAW_SCENES, label: "ZT ACADEMY · BRAZILIAN PINEAPPLE · AULA 3" },
  // Aulas de estratégia (Texas, Short Deck e Omaha): roteiros de tools/build_academy.py.
  ...ACADEMY_LESSONS.map((lesson) => ({
    id: lesson.id,
    script: lesson.script as Script,
    timings: lesson.timings as Timings,
    scenes: ACADEMY_SCENES,
    label: lesson.label,
  })),
];

const COMPONENTS = VIDEOS.map((entry) => {
  const Component: React.FC = () => (
    <Video script={entry.script} timings={entry.timings} scenes={entry.scenes} label={entry.label} chrome={entry.chrome} />
  );
  Component.displayName = entry.id;
  return Component;
});

export const Root: React.FC = () => (
  <>
    {VIDEOS.map((entry, i) => (
      <Composition
        key={entry.id}
        id={entry.id}
        component={COMPONENTS[i]}
        durationInFrames={totalFrames(entry.script, entry.timings)}
        fps={entry.script.fps}
        width={W}
        height={H}
      />
    ))}
    {/* Conferência das curvas de lib/anim.ts: só no Studio, fora do produce.py. */}
    <Composition id="Curvas" component={CurvesPreview} durationInFrames={CURVES_PREVIEW_FRAMES} fps={30} width={W} height={H} />
  </>
);
