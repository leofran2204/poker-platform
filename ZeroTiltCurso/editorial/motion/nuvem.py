"""Junta o som ao vídeo mudo que veio do render na nuvem (guia em estilo.md).

O som é montado aqui, a partir da narração e da trilha locais. A saída é o mesmo
out/<roteiro>-raw.mp4 do produce.py, que segue com `--reuse-render`.

Uso:
    python nuvem.py loss-deflator-teaser caminho/loss-deflator-teaser-mudo.mp4
    python nuvem.py loss-deflator-teaser mudo.mp4 --saida out/teste.mp4
"""
from __future__ import annotations

import argparse
import os
import re
import subprocess
from pathlib import Path

from produce import HERE, NODE, REMOTION, duration_of


def composition_of(script_id: str) -> str:
    return "".join(w.upper() if re.fullmatch(r"m\d+l\d+", w) else w.capitalize() for w in script_id.split("-"))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("roteiro")
    parser.add_argument("mudo", type=Path)
    parser.add_argument("--saida", type=Path, default=None)
    args = parser.parse_args()
    muted = args.mudo.resolve()
    target = (args.saida or HERE / "out" / f"{args.roteiro}-raw.mp4").resolve()
    if muted == target:
        raise SystemExit("O vídeo mudo e a saída são o mesmo arquivo")
    audio = HERE / "out" / f"{args.roteiro}-som.wav"
    audio.parent.mkdir(exist_ok=True)
    subprocess.run(
        [NODE, str(REMOTION), "render", "src/index.ts", composition_of(args.roteiro), str(audio),
         "--codec=wav", "--log=error"],
        cwd=HERE, check=True, env={**os.environ, "REMOTION_SO_SOM": "1"},
    )
    drift = abs(duration_of(audio) - duration_of(muted))
    if drift > 0.1:
        raise SystemExit(f"Som e imagem diferem em {drift:.2f} s: os tempos da narração na nuvem são de outra versão")
    subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(muted), "-i", str(audio),
         "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "320k", "-movflags", "+faststart", str(target)],
        check=True,
    )
    audio.unlink()
    print(f"Pronto: {target}")


if __name__ == "__main__":
    main()
