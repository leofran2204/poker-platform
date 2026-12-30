// Desenha uma parte do vídeo, sem som (workflow «Render de vídeo»; guia em estilo.md).
// Uso: node tools/render-parte.mjs <roteiro> <parte, a partir de 0> <total de partes> [gl]
// Com total 0, só mostra o número de quadros do vídeo.
// O desenho é por software, porque a nuvem não tem placa de vídeo. O swangle duplicava o brasão em 3 quadros
// do trailer (30/12/2026); o swiftshader não, e é mais rápido.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { plan } from "../src/lib/timeline.ts";

const [id, partText, totalText, gl = "swiftshader"] = process.argv.slice(2);
if (!/^[a-z0-9-]+$/.test(id ?? "")) throw new Error("Roteiro inválido");
const json = (path) => JSON.parse(readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8"));
const script = json(`data/${id}.json`);
const frames = plan(script, json(`generated/${id}.timings.json`), script.fps).total;
const part = Number(partText);
const total = Number(totalText);

if (total === 0) {
  console.log(frames);
} else {
  if (!Number.isInteger(part) || !Number.isInteger(total) || part < 0 || part >= total) throw new Error("Parte inválida");
  // academy-m0l3 → AcademyM0L3; loss-deflator-teaser → LossDeflatorTeaser (ids de src/Root.tsx).
  const composition = id
    .split("-")
    .map((word) => (/^m\d+l\d+$/.test(word) ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1)))
    .join("");
  const from = Math.floor((frames * part) / total);
  const to = Math.floor((frames * (part + 1)) / total) - 1;
  mkdirSync("out/partes", { recursive: true });
  const target = `out/partes/${id}-${String(part).padStart(2, "0")}.mp4`;
  const args = [
    "node_modules/@remotion/cli/remotion-cli.js", "render", "src/index.ts", composition, target,
    `--frames=${from}-${to}`, "--muted", "--codec=h264", "--crf=18", "--x264-preset=slow",
    `--gl=${gl}`, `--concurrency=${availableParallelism()}`, "--timeout=120000", "--log=error",
  ];
  let ok = false;
  for (let attempt = 1; attempt <= 2 && !ok; attempt++) {
    const start = Date.now();
    ok = spawnSync(process.execPath, args, { stdio: "inherit", env: { ...process.env, REMOTION_SEM_SOM: "1" } }).status === 0;
    const seconds = (Date.now() - start) / 1000;
    console.log(`Tentativa ${attempt}: quadros ${from}-${to}, ${seconds.toFixed(0)} s, ${((to - from + 1) / seconds).toFixed(2)} quadros/s, ${ok ? "ok" : "falhou"}`);
  }
  if (!ok) process.exit(1);
}
