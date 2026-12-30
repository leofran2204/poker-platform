# Estilo dos vídeos da Zero Tilt

Leia este guia antes de criar ou mudar qualquer cena.
Os números vêm do código; se um valor mudar lá, atualize aqui.

---

## Formato

- **Tela:** 1920 × 1080, 30 quadros por segundo.
- **Mestre:** H.264, CRF 18, preset `slow`.
- **Versão do site:** CRF 26, um quadro-chave a cada 2 s, até 95 MB.
- **Fontes:** Manrope no texto e Fraunces nos títulos (`src/theme.ts`).
- **Fonte das cartas 3D:** Segoe UI, que só existe no Windows.
  Por isso, o render na nuvem também usa Windows.

---

## Cores

Fundo e textos (`C`, em `src/theme.ts`):

| Uso | Cor |
|---|---|
| Fundo escuro | `#285a45` |
| Fundo claro | `#3f7e61` |
| Dourado | `#f0c75a` |
| Dourado suave | `#f6e7b4` |
| Texto | `#f7f1e3` |
| Texto secundário | `#dbe8e0` |
| Menta | `#a6f0d2` |

Mesa (`Frontend-Web/src/components/table3d/kit.ts`):

| Peça | Cor |
|---|---|
| Feltro, centro | `#1f8a55` |
| Feltro, meio | `#12603a` |
| Feltro, borda | `#08371f` |
| Couro, topo | `#f0d27e` |
| Couro, lados | `#d6a947` |
| Friso | `#e7c769` |
| Verso da carta, centro | `#25407a` |
| Verso da carta, borda | `#0d1a36` |
| Naipes vermelhos | `#c8102e` |
| Naipes pretos | `#1b1b1b` |

- Placas, fichas e botões da mesa usam a paleta escura (`T`), e não a do fundo.
- As cartas dos vídeos ficam com 2 cores.

---

## Luz

- **Ambiente:** hemisférica, céu `#fff8e8`, chão `#0b2219`, força 1,6.
- **Principal:** direcional branca, força 2,4, na posição (2,5; 7; 4), com sombra suave.
- **Materiais:** feltro fosco (rugosidade 0,95), couro 0,55 e friso metálico (0,85).

---

## Câmera

- **Lente:** perspectiva com abertura de 36°.
- **Posição:** altura `0,82 × d` e recuo `0,57 × d`, olhando para o centro da mesa.
  O `d` é calculado para a mesa caber no retângulo da cena.
- **Mesa padrão:** centro em (960, 620), com 1380 × 560 px.
- A câmera da mesa é fixa: quem anda são as cartas e as fichas.
- Em plano sem ação, use `drift`: zoom constante de 1,00 a 1,06.

---

## Tempos e curvas

| Momento | Duração | Curva (`src/lib/anim.ts`) |
|---|---|---|
| Entrada de carta ou ficha | 0,35 a 0,75 s | `EXPO_OUT_SNAP` |
| Passagem entre cenas | 0,5 a 0,9 s | `WHIP_BELL_INOUT` |
| Saída antes do corte | 0,2 a 0,3 s | `ANTICIPATE_EXIT_IN` |
| Selo ou «all-in» | 0,24 a 0,42 s | `BACK_OVERSHOOT_POP` |
| Movimento pela mesa | 1,1 a 1,8 s | `SMOOTH_PAN_SINE` |

- **Antes da voz:** 0,45 s de respiro.
- **Depois da voz:** 0,65 s, ou o `padAfter` da cena.
- **Transição entre cenas:** 14 quadros (0,47 s).
- **Descarte:** a carta fica aberta por cerca de 2 s e vai fechada para o monte.

---

## Mesa: conferir em toda cena

- [ ] Formato de estádio, com borda de couro dourado, botões, pregas em X e pesponto duplo.
- [ ] Logomarca apagada no feltro.
- [ ] Verso azul-marinho, com o brasão dourado e a borda clara.
- [ ] Placa com avatar, nome e fichas na borda da mesa, nunca dentro do feltro.
- [ ] Rótulo da ação logo abaixo da placa, nunca sobre o nome ou as fichas.
- [ ] Se o rótulo cair no «Pote total», ele vai para a esquerda do avatar.
- [ ] Barra de ação e barra de tempo na vez de cada jogador.
- [ ] Fichas andam: aposta, pote e vencedor.
- [ ] Lugar vazio com círculo claro e tracejado.
- [ ] Sem índice das cores das fichas.
- [ ] Todas as cartas visíveis na mão de 2, 3 e 4 cartas.
- [ ] Nada cortado na borda da tela.

---

## Voz, som e texto

- **Voz:** Macerio Multilingual, com as pronúncias aprovadas em `../render.py`.
- **Volume final:** −16 LUFS, com pico de −1,5 dBTP.
- **Trilha:** 0,055 sob a voz e 0,17 sem voz.
- **Valores:** só fichas, nunca dinheiro («12,00», e a voz diz «doze fichas»).
- **Nome da modalidade:** sempre «Brazilian Pineapple».
- **Marca:** brasão e «Zero Tilt» em todo vídeo.

---

## Cena escrita por segundos

Escreva a cena neste modelo antes de programar.
Cada linha diz o que se vê, o que se move e onde a câmera está.

```
Cena: <nome> · <duração> s
Objetivo: <o que o aluno entende no fim>

0 a 3 s: <estado inicial da mesa>; câmera fixa.
3 a 7 s: <quem age>; <o que anda, de onde para onde>; <rótulo que aparece>.
7 a 10 s: <resultado>; <destaque>; pausa para leitura.

Voz: <frase, com as palavras que disparam cada movimento>
Conferir: <itens da lista da mesa que esta cena usa>
```

- O tempo final segue a narração: ligue cada movimento à palavra com `cue("palavra")`.
- Um movimento por vez.

---

## Render na nuvem

O GitHub desenha o vídeo mudo, em partes; o som é juntado no computador.
Nenhum áudio e nenhuma chave vão para a nuvem.

1. No GitHub, abra Actions, «Render de vídeo» e «Run workflow».
2. Informe o roteiro (exemplo: `loss-deflator-teaser`) e o número de partes.
3. Se uma parte falhar, use «Re-run failed jobs»: só ela é refeita.
4. Baixe o `video-mudo` e rode, nesta pasta:

```
python nuvem.py loss-deflator-teaser caminho/do/loss-deflator-teaser-mudo.mp4
python produce.py LossDeflatorTeaser src/data/loss-deflator-teaser.json --reuse-render
```

- Use o Python do ambiente editorial (`C:\tmp\zt-editorial-venv`), que tem o `imageio_ffmpeg`.
- Teste de 29/12/2026: 3.393 quadros em 12 partes levaram 7 min 12 s.
- Assista ao vídeo da nuvem inteiro antes de publicar: contar os quadros não mostra defeito de desenho.
- O repositório é público: o vídeo mudo fica disponível por 3 dias a quem tem conta no GitHub.
- Se a narração mudar, envie também o `src/generated`, que guarda os tempos da fala.
