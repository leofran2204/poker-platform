"""Original editorial animation. Sources/scripts: episodes.json and course product document.

Run with requirements.txt installed: python render.py --prepare / --episode home
Outputs: public videos, VTT, WebP poster, transcript and production manifest.
Narration is synthetic (pt-BR-AntonioNeural); no third-party music or slides.
"""
from __future__ import annotations

import argparse
import asyncio
import hashlib
import html
import json
import math
import unicodedata
from pathlib import Path
import re
import subprocess
import sys
import urllib.request
import wave
from functools import lru_cache
import timeline

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / '.codex-tmp/media-deps'))
import imageio_ffmpeg
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

HERE = Path(__file__).resolve().parent
PUBLIC = ROOT / 'Frontend-Web/public'
WORK = HERE / 'media'
OUT = PUBLIC / 'videos'
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
W, H, FPS = 1920, 1080, 30
BG, INK, GOLD, MUTED, GREEN = '#0b1413', '#f2eee4', '#d3b879', '#aabbb4', '#66c3a5'
FONTDIR = Path('C:/Windows/Fonts')

# Only synthesis receives these Portuguese phonetic guides. On-screen text,
# transcripts, captions and animation cues retain the canonical poker spelling.
VOICE_RATE = '-3%'
# Padrão de narração de todos os vídeos da plataforma (dono, 19/11/2026): voz multilíngue
# da Azure, termos em inglês em <lang en-US>, o resto em <lang pt-BR> (ver `speech_ssml`).
# O pt-BR-AntonioNeural não é multilíngue: ignora o <lang> e lê "pineapple" como se escreve.
NARRATION_VOICE = 'pt-BR-MacerioMultilingualNeural'
MOTION_PRONUNCIATION_VERSION = 'pt-BR-poker-v3-multilingual'
# As aulas antigas (slides) seguem o mesmo padrão e a mesma voz.
VOICE = NARRATION_VOICE
PRONUNCIATION_VERSION = MOTION_PRONUNCIATION_VERSION
# Palavras fora do glossário antigo que esses vídeos também leem em inglês.
MOTION_ENGLISH_EXTRA = {'game', 'games'}
# Entradas do glossário que continuam em português mesmo nesses vídeos.
# 'flop' e 'river' em português ("flóp", "ríver" com R forte): em inglês a voz dizia "flap" e um R de interior; decisão do dono em 20/11/2026.
# 'loss' e 'deflator' em português («lós deflêitorr»): em inglês a voz dizia algo como «deflender»; decisão do dono em 10/12/2026.
PORTUGUESE_SPEECH = {'poker', 'tilt', 'texas', 'vs', 'gto', 'sb', '3-bete', 'pré-flop', 'pós-flop', 'flop', 'river',
                     'sete', 'setes', 'dezessete', 'loss', 'deflator'}
PRONUNCIATIONS = {
    'pineapple': 'painépou', 'brazilian': 'brazílian',
    'poker': 'pôquer', 'academy': 'acádemi', 'tilt': 'tílt',
    'texas': 'téksas', 'holdem': 'rôuldem', "hold'em": 'rôuldem',
    'short': 'shórt', 'deck': 'dék', 'play': 'plêi', 'money': 'mâni',
    'loss': 'lós', 'deflator': 'deflêitorr',
    'flop': 'flóp', 'pré-flop': 'pré-flóp', 'pós-flop': 'pós-flóp',
    'turn': 'târn', 'river': 'ríver',
    'all-in': 'ól ín', 'all-ins': 'ól íns',
    'check': 'tchék', 'checks': 'tchéks', 'call': 'cól', 'calls': 'cóls',
    'caller': 'cóler', 'callers': 'cólers', 'fold': 'fôuld', 'folds': 'fôulds',
    'raise': 'rêiz', 'raises': 'rêizes', 'reraise': 'ri rêiz',
    'bet': 'bét', 'bets': 'béts', 'c-bet': 'cí bét',
    'check-back': 'tchék bék', 'check-raise': 'tchék rêiz',
    'check-raises': 'tchék rêizes', 'iso-raise': 'áiso rêiz',
    'big': 'bígue', 'small': 'smól', 'blind': 'bláind', 'blinds': 'bláinds',
    'flush': 'flâsh', 'flushes': 'flâshes', 'full': 'fúl', 'house': 'ráus',
    'straight': 'strêit', 'royal': 'róial',
    'cash': 'késh', 'rake': 'rêik', 'lobby': 'lóbi',
    'pot': 'pót', 'pots': 'póts', 'limit': 'límit', 'side': 'sáid',
    'stack': 'sték', 'stacks': 'stéks', 'showdown': 'shôudáun',
    'heads-up': 'rédz âp', 'buy-in': 'bái ín', 'buy-ins': 'bái íns',
    'range': 'rêindj', 'ranges': 'rêindjes', 'equity': 'éqüiti', 'equities': 'éqüitis',
    'draw': 'dró', 'draws': 'drós', 'outs': 'áuts', 'odds': 'óds',
    'board': 'bórd', 'boards': 'bórds', 'nut': 'nât', 'nuts': 'nâts',
    'blocker': 'blóker', 'blockers': 'blókers', 'blocking': 'blókin',
    'bluff-catcher': 'blâf kétcher', 'bluff-catchers': 'blâf kétchers',
    'backdoor': 'bék dór', 'barrel': 'bérrel', 'double': 'dâbol',
    'float': 'flôut', 'sizing': 'sáizin', 'overbet': 'ôuver bét',
    'overpair': 'ôuver pér', 'pair': 'pér', 'top': 'tóp',
    'thin': 'thín', 'value': 'véliu', 'light': 'láit',
    'limp': 'límp', 'limper': 'límper', 'limpers': 'límpers',
    'limp-reraise': 'límp ri rêiz', 'cutoff': 'cât óf',
    'multiway': 'mâlti uêi', 'rainbow': 'rêinbou',
    'kicker': 'kíker', 'kickers': 'kíkers', 'suited': 'sútid', 'offsuit': 'óf sút',
    'street': 'strít', 'streets': 'stríts', 'set': 'sét', 'mining': 'máinin',
    'scare': 'skéar', 'card': 'cárd', 'cards': 'cárds',
    'replay': 'riplêi', 'dealer': 'díler', 'control': 'contrôul',
    '3-bet': 'três bét', '4-bet': 'quatro bét', '5-bet': 'cinco bét',
    '3-bets': 'três béts', '4-bets': 'quatro béts',
    'sb': 'smól bláind', 'gto': 'gê tê ó', 'vs': 'versus',
    'low': 'lôu', 'main': 'mêin', 'event': 'ivént',
    'high': 'rái', 'world': 'uôrld', 'series': 'síries',
    'deal': 'díl', 'wizard': 'uíizard', 'rank': 'rénk',
    '3-bete': 'três béte', '6-max': 'seis méks', '8-max': 'oito méks', '9-max': 'nove méks',
    # 21/11/2026: o dono ouviu as amostras e escolheu "séti" (a voz lia "sête", com e fechado).
    'sete': 'séti', 'setes': 'sétis', 'dezessete': 'dezesséti',
}
# Só na fala das aulas antigas (o texto da aula no site não muda): frases que a voz
# lia com sotaque estrangeiro, reescritas com mais português. Chave = frase já normalizada.
VOICE_REWRITES = {
    "Royal flush; straight flush; quadra; full house; flush; sequência; trinca; dois pares; um par; carta alta.":
        "Da mais forte para a mais fraca, a ordem é esta: royal flush; straight flush; quadra; full house; flush; sequência; trinca; dois pares; um par; e, por último, carta alta.",
    "Considere três lugares: botão, small blind e big blind.":
        "Considere três lugares na mesa: o botão, o small blind e o big blind.",
    "Pagar custa 5 big blinds.":
        "Para pagar, você precisa colocar 5 big blinds no pote.",
    "Isso não calcula sua equity.":
        "Essa conta não mostra a sua equity, que é outra coisa.",
    "Ranking Short Deck: trinca vence sequência; flush vence full house.":
        "No ranking do Short Deck, a trinca vence a sequência, e o flush vence o full house.",
    "Texas cash 9-max, 100 big blinds, todos deram fold.":
        "O cenário é uma mesa de Texas cash 9-max, com 100 big blinds, e todos deram fold até você.",
    "Com blinds de 0,5 e 1 big blind, o small blind já pagou meio blind.":
        "Com os blinds de 0,5 e 1 big blind, quem está no small blind já pagou a metade de um blind.",
    "Aumentar para 4 big blinds exige mais 3 big blinds do big blind e oferece ao small blind a decisão de acrescentar 3 big blinds.":
        "Aumentar para 4 big blinds exige que o jogador do big blind coloque mais 3 big blinds e oferece ao jogador do small blind a decisão de acrescentar outros 3 big blinds.",
    "Você está no big blind.":
        "Nesta mão, você está sentado no big blind.",
    "Texas cash 100 big blinds.":
        "O cenário é uma mesa de Texas cash, com 100 big blinds.",
    "cutoff abre 2,5 big blinds.":
        "o jogador do cutoff abre a ação com 2,5 big blinds.",
    "Não há c-bet obrigatória.":
        "Ninguém é obrigado a fazer uma c-bet.",
    "Flop 9♥ 8♥ 7♣, big blind dá check.":
        "O flop vem 9♥ 8♥ 7♣, e o jogador do big blind dá check.",
    "Check-back controla o pote.":
        "Dar check-back ajuda a controlar o tamanho do pote.",
    "Vilão no big blind checa no turn.":
        "O vilão, que está no big blind, checa quando chega o turn.",
    "Rival aposta 3 big blinds; pagar forma 18 big blinds.":
        "O rival aposta 3 big blinds; se você pagar, o pote passa a ter 18 big blinds.",
    "Treinamos bet por valor.":
        "Aqui, o que treinamos é a bet por valor.",
    "As alternativas são: A, Nut straight absoluto; B, Flush, mas não nut flush; C, Straight flush.":
        "As alternativas são: A, um nut straight absoluto; B, um flush, mas não o nut flush; C, um straight flush.",
}
SPEECH_TOKEN = re.compile(r"\d+(?:[.,]\d+)+|[^\W_]+(?:[-'’][^\W_]+)*", re.UNICODE)

def english_term(word):
    """Termo do glossário lido em inglês nos vídeos em Remotion."""
    key = word.casefold().replace('’', "'")
    if key in MOTION_ENGLISH_EXTRA:
        return True
    return key in PRONUNCIATIONS and key not in PORTUGUESE_SPEECH and not key[0].isdigit()

def pronunciation_plan(text, english=False):
    """Return synthesis text and canonical words indexed in normalized speech.

    Com `english`, os termos em inglês ficam com a grafia original: a voz os lê
    em inglês (ver `speech_ssml`) e devolve os tempos com essa mesma grafia."""
    pieces, units, previous, cursor = [], [], 0, 0
    for match in SPEECH_TOKEN.finditer(text):
        pieces.append(text[previous:match.start()])
        canonical = match.group()
        spoken = PRONUNCIATIONS.get(canonical.casefold().replace('’', "'"), canonical)
        if english and english_term(canonical):
            spoken = canonical
        pieces.append(spoken)
        size = len(speech_text(spoken))
        if size:
            units.append({'text': canonical, 'start': cursor, 'end': cursor + size})
            cursor += size
        previous = match.end()
    pieces.append(text[previous:])
    return ''.join(pieces), units

SENTENCE = re.compile(r'(?:\d[.,]\d|[^.!?])+[.!?]*')
PT_SEGMENT = re.compile(r'^(\W*)(.*?)(\W*)$', re.DOTALL)
EN_SEGMENT = re.compile(r'(<lang xml:lang="en-US">.*?</lang>)', re.DOTALL)

def speech_ssml(text):
    """Corpo SSML da fala no padrão de narração da plataforma (aprovado pelo dono em 19/11/2026).

    A voz multilíngue (`NARRATION_VOICE`) decide o sotaque frase a frase: os termos em
    inglês vizinhos ficam juntos em um <lang en-US> e todo o resto vai marcado como
    <lang pt-BR>, para ela não adivinhar o idioma. Frases curtas com muito inglês ainda
    saem com sotaque estrangeiro; `heavy_english_sentences` barra essas no roteiro."""
    out = []
    for part in EN_SEGMENT.split(_speech_ssml_en(text)):
        lead, body, trail = PT_SEGMENT.match(part).groups()
        if part.startswith('<lang') or not body:
            out.append(part)
        else:
            out.append(f'{lead}<lang xml:lang="pt-BR">{body}{trail.rstrip()}</lang>{trail[len(trail.rstrip()):]}')
    return ''.join(out)

def heavy_english_sentences(text):
    """Frases que a voz lê com sotaque estrangeiro: ≥ 40% das palavras em inglês,
    ou até 5 palavras com algum termo em inglês. Reescreva com mais português."""
    found = []
    for sentence in SENTENCE.findall(text):
        words = SPEECH_TOKEN.findall(sentence)
        if not words:
            continue
        english = sum(english_term(word) for word in words)
        if english and (english / len(words) >= 0.4 or len(words) <= 5):
            found.append(sentence.strip())
    return found

def _speech_ssml_en(text):
    """Marca só os termos em inglês (vizinhos juntos em um <lang en-US>)."""
    from xml.sax.saxutils import escape
    out, previous, run = [], 0, []
    def flush():
        if run:
            out.append('<lang xml:lang="en-US">' + escape(''.join(run)) + '</lang>')
            run.clear()
    for match in SPEECH_TOKEN.finditer(text):
        gap, word = text[previous:match.start()], match.group()
        previous = match.end()
        if english_term(word):
            if run and gap.strip():
                flush()
                out.append(escape(gap))
            elif run:
                run.append(gap)
            else:
                out.append(escape(gap))
            run.append(word)
        else:
            flush()
            out.append(escape(gap))
            out.append(escape(PRONUNCIATIONS.get(word.casefold().replace('’', "'"), word)))
    flush()
    out.append(escape(text[previous:]))
    return ''.join(out)

def canonical_boundaries(text, words, english=False):
    """Project real TTS timing onto written words, including 1-to-many aliases."""
    spoken, units = pronunciation_plan(text, english)
    if not complete_speech(spoken, words):
        raise ValueError('Word boundaries do not cover the complete synthesis text')
    spans, cursor = [], 0
    previous_end = 0
    for word in words:
        if word['offset'] < previous_end or word['duration'] <= 0:
            raise ValueError('Invalid or overlapping TTS word timing')
        previous_end = word['offset'] + word['duration']
        size = len(speech_text(word['text']))
        if size:
            spans.append((cursor, cursor + size, word))
            cursor += size
    result = []
    for unit in units:
        covered = [(a, b, w) for a, b, w in spans if a < unit['end'] and b > unit['start']]
        first_a, first_b, first = covered[0]
        last_a, last_b, last = covered[-1]
        start = first['offset'] + first['duration'] * max(0, unit['start'] - first_a) / (first_b - first_a)
        end = last['offset'] + last['duration'] * min(last_b - last_a, unit['end'] - last_a) / (last_b - last_a)
        result.append({'type': 'WordBoundary', 'text': unit['text'], 'offset': round(start), 'duration': round(end) - round(start)})
    if not complete_speech(text, result):
        raise ValueError('Canonical caption projection lost written words')
    return result

def narration_fingerprint(scenes):
    payload = {'voice': VOICE, 'rate': VOICE_RATE, 'profile': PRONUNCIATION_VERSION,
               'speech': [speech_ssml(s['voice']) for s in scenes]}
    return hashlib.sha256(json.dumps(payload, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def motion_narration_fingerprint(script):
    """Narração de um roteiro em Remotion (motion/src/data): mesma fórmula, voz do próprio roteiro."""
    payload = {'voice': script['voice'], 'rate': script.get('rate', '+0%'), 'profile': MOTION_PRONUNCIATION_VERSION,
               'speech': [speech_ssml(s['voice']) for s in script['scenes']]}
    return hashlib.sha256(json.dumps(payload, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def motion_script_fingerprint(script):
    """Roteiro inteiro (falas, cenas e exemplos verificados no motor) em forma canônica."""
    raw = json.dumps(script, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    return hashlib.sha256(raw.encode('utf-8')).hexdigest()


def publication_assets(name):
    hashes={ext:hashlib.sha256((OUT/f'{name}.{ext}').read_bytes()).hexdigest() for ext in ('mp4','vtt','webp')}
    revision=hashlib.sha256(json.dumps(hashes,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    return {'assetHashes':hashes,'mediaRevision':revision}

@lru_cache(maxsize=256)
def font(size, bold=False, serif=False):
    name = 'georgia.ttf' if serif else ('segoeuib.ttf' if bold else 'segoeui.ttf')
    return ImageFont.truetype(str(FONTDIR / name), size)

def fit_text(draw, value, size, max_width, bold=False, serif=False):
    while size > 24 and max(draw.textlength(line, font=font(size,bold,serif)) for line in value.split('\n')) > max_width:
        size -= 2
    return font(size,bold,serif)

def prepare():
    assets = HERE / 'assets'
    assets.mkdir(exist_ok=True)
    hero = Image.open(assets / 'hero-source.png').convert('RGB')
    for width in (800, 1600):
        img = hero.copy()
        img.thumbnail((width, width))
        img.save(PUBLIC / f'brand/home/hero-{width}.webp', quality=85, method=6)
    met = assets / 'cloisters.jpg'
    if not met.exists():
        request = urllib.request.Request('https://collectionapi.metmuseum.org/api/collection/v1/iiif/475513/1545354/main-image', headers={'User-Agent':'ZeroTiltAcademy/1.0 (educational source research)'})
        with urllib.request.urlopen(request, timeout=60) as response:
            met.write_bytes(response.read())
    print('Assets ready', flush=True)

def stamp(sec):
    ms = round(sec * 1000)
    return f'{ms//3600000:02}:{ms//60000%60:02}:{ms//1000%60:02}.{ms%1000:03}'

def speech_text(value):
    return re.sub(r'[^a-z0-9]', '', unicodedata.normalize('NFKD', value.casefold()))

def complete_speech(voice, words):
    # Boundaries must cover the entire text, including its final words. A
    # successful network stream can still contain only the opening fragment.
    actual = speech_text(' '.join(word['text'] for word in words))
    expected = speech_text(voice)
    return bool(actual) and actual == expected

async def prepare_speech(key, i, scene, semaphore):
    spoken, _ = pronunciation_plan(scene['voice'], True)
    body = speech_ssml(scene['voice'])
    digest=hashlib.sha256(json.dumps([VOICE, VOICE_RATE, body, PRONUNCIATION_VERSION],ensure_ascii=False).encode()).hexdigest()[:16]
    path=WORK / f'{key}-{i}-{digest}.wav'
    bounds=path.with_suffix('.json')
    if path.exists() and bounds.exists():
        try:
            if complete_speech(spoken, json.loads(bounds.read_text(encoding='utf-8'))):
                return path, bounds
        except (ValueError, KeyError):
            pass
    async with semaphore:
        sys.path.insert(0, str(Path(__file__).resolve().parent / 'motion'))
        import narrate  # cota mensal e chamada à Azure num lugar só
        for attempt in range(6):
            try:
                temporary=path.with_suffix('.partial.wav')
                words=await asyncio.to_thread(narrate.synthesize_azure, spoken, VOICE, VOICE_RATE, temporary, body)
                if not complete_speech(spoken, words):
                    raise RuntimeError(f'Incomplete narration: {key}/{i+1}')
                temporary.replace(path)
                bounds.write_text(json.dumps(words,ensure_ascii=False),encoding='utf-8')
                return path, bounds
            except SystemExit:
                raise
            except Exception:
                if attempt == 5: raise
                await asyncio.sleep(5 * 2 ** attempt)  # nível F0: poucas sínteses por minuto

async def narration(key, scenes):
    semaphore=asyncio.Semaphore(1)
    prepared=await asyncio.gather(*(prepare_speech(key,i,scene,semaphore) for i,scene in enumerate(scenes)))
    tracks=[]
    captions=[]
    start=0.0
    for i, scene in enumerate(scenes):
        path,bounds=prepared[i]
        words=canonical_boundaries(scene['voice'], json.loads(bounds.read_text(encoding='utf-8')), True)
        pcm=subprocess.check_output([FFMPEG,'-v','error','-i',str(path),'-f','s16le','-ac','1','-ar','48000','-'])
        samples=np.frombuffer(pcm,dtype='<i2').astype(np.float32)/32768
        lead=.4
        tail=.75
        length=math.ceil((len(samples)/48000+lead+tail)*FPS)/FPS
        scene['speechLead']=lead
        scene['words']=words
        if scene.get('animation'):
            length=max(length,math.ceil((scene['visualEnd']+.5)*FPS)/FPS)
        scene.update(start=start,duration=length)
        track=np.zeros(round(length*48000),dtype=np.float32)
        track[round(lead*48000):round(lead*48000)+len(samples)]=samples
        tracks.append(track)
        group=[]
        for j,word in enumerate(words):
            group.append(word)
            text=' '.join(w['text'] for w in group)
            if len(text)>60 or len(group)>=10 or j==len(words)-1:
                a=start+lead+group[0]['offset']/1e7
                b=start+lead+(word['offset']+word['duration'])/1e7
                captions.append((a,b,text))
                group=[]
        start+=length
        print(f'Narration {key}/{i+1}: {length:.1f}s',flush=True)
    audio=np.concatenate(tracks)
    # Original, restrained sound design: a short felt-like tick at scene changes.
    rng=np.random.default_rng(7)
    for scene in scenes[1:]:
        n=round(.12*48000)
        tick=rng.normal(0,.015,n)*np.exp(-np.arange(n)/(48000*.018))
        offset=round(scene['start']*48000)
        audio[offset:offset+n]+=tick
    peak=np.max(np.abs(audio))
    if peak>0: audio=audio*.87/peak
    wav=WORK / f'{key}-narration.wav'
    with wave.open(str(wav),'wb') as stream:
        stream.setparams((1,2,48000,0,'NONE','not compressed'))
        stream.writeframes((np.clip(audio,-1,1)*32767).astype('<i2').tobytes())
    return wav,captions,start

def card(value, suit='♠', back=False):
    im=Image.new('RGBA',(230,326))
    d=ImageDraw.Draw(im)
    d.rounded_rectangle((2,2,226,322),radius=18,fill=('#173e33' if back else '#f2eee4'),outline=GOLD,width=3)
    if back:
        d.rounded_rectangle((16,16,212,308),radius=12,outline=GOLD,width=2)
        for y in range(45,285,35):
            for x in range(40,210,35):
                d.polygon([(x,y-9),(x+9,y),(x,y+9),(x-9,y)],outline='#688477')
    else:
        color='#a4373c' if suit in ('♥','♦') else '#15382f'
        d.text((22,15),value,font=font(47,True),fill=color)
        d.text((85,128),suit,font=font(72),fill=color)
        d.text((169,260),value,font=font(36,True),fill=color)
    return im

def scene_base(scene, idx, count):
    im=Image.new('RGB',(W,H),BG)
    kind=scene['kind']
    if kind=='hero':
        im=ImageOps.fit(Image.open(HERE/'assets/hero-source.png').convert('RGB'),(W,H))
        overlay=Image.new('RGBA',(W,H),(5,13,12,30))
        im=Image.alpha_composite(im.convert('RGBA'),overlay).convert('RGB')
    d=ImageDraw.Draw(im)
    d.line((100,108,1820,108),fill='#34433d',width=1)
    d.text((100,53),'ZT  /  ZERO TILT ACADEMY',font=font(24,True),fill=INK)
    d.text((1715,53),f'{idx+1:02} / {count:02}',font=font(23),fill=MUTED)
    d.text((100,192),scene['label'],font=font(25,True),fill=GOLD)
    max_width=1020 if kind in ('hero','museum','cards','kuhn') else 1670
    title_font=fit_text(d,scene['title'],92,max_width,serif=True)
    d.multiline_text((96,267),scene['title'],font=title_font,fill=INK,spacing=12)
    detail_y=540 if '\n' in scene['title'] else 430
    detail_font=fit_text(d,scene['detail'],31,max_width)
    d.multiline_text((100,detail_y),scene['detail'],font=detail_font,fill=MUTED,spacing=18)
    if kind=='museum':
        art=Image.open(HERE/'assets/cloisters.jpg').convert('RGB')
        art.thumbnail((570,650))
        x,y=1225+(570-art.width)//2,190+(650-art.height)//2
        d.rounded_rectangle((1200,165,1820,875),radius=12,fill='#e2dbc9')
        im.paste(art,(x,y))
        d.text((1225,899),'ACERVO THE MET · IMAGEM EM DOMÍNIO PÚBLICO',font=font(16),fill=MUTED)
    if kind=='question':
        d.ellipse((1500,530,1760,790),outline=GOLD,width=3)
        d.text((1590,570),'?',font=font(115,serif=True),fill=GOLD)
    source=scene.get('source','ZERO TILT POKER · NARRAÇÃO SINTÉTICA · 18+')
    d.text((100,975),source,font=fit_text(d,source,21,1700),fill=MUTED)
    return im

def animate(base,scene,t):
    im=base.copy().convert('RGBA')
    d=ImageDraw.Draw(im)
    progress=min(1,t/scene['duration'])
    ease=lambda delay: 1-(1-min(1,max(0,(t-delay)/1.1)))**3
    kind=scene['kind']
    if kind in ('cards','kuhn'):
        vals=['A','K','Q','J'] if kind=='cards' else ['1','2','3']
        for i,value in enumerate(vals):
            c=card(value,['♠','♥','♦','♣'][i],back=(kind=='kuhn' and i==2))
            c=c.resize((164,234),Image.Resampling.LANCZOS)
            angle=(i-(len(vals)-1)/2)*-9
            c=c.rotate(angle,resample=Image.Resampling.BICUBIC,expand=True)
            x=1120+i*133
            y=395+int(250*(1-ease(i*.25)))+int(4*math.sin(t*.6+i))
            im.alpha_composite(c,(x,y))
    if kind=='odds':
        for i,(value,label) in enumerate([('150','NO POTE'),('50','PARA PAGAR'),('25%','EQUILÍBRIO')]):
            x=100+i*560
            p=ease(i*.5)
            y=570+int(80*(1-p))
            d.rounded_rectangle((x,y,x+510,y+235),radius=16,fill='#15352c',outline='#456054',width=2)
            d.text((x+35,y+20),value,font=font(94,True),fill=GOLD if i==2 else INK)
            d.text((x+38,y+155),label,font=font(25,True),fill=MUTED)
        d.text((105,845),'50 ÷ (150 + 50) = 25% · Decisão final, sem rake ou apostas futuras.',font=font(27),fill=MUTED)
    if kind=='shortdeck':
        for i,value in enumerate(['6','7','8','9','10','J','Q','K','A']):
            c=card(value).resize((120,170),Image.Resampling.LANCZOS)
            im.alpha_composite(c,(105+i*190,685+int(60*(1-ease(i*.1)))))
    if kind in ('timeline','journey'):
        items=scene['markers'] if kind=='timeline' else ['OBSERVE','PENSE','PRATIQUE']
        y=745
        d.line((115,y,1780,y),fill='#344b41',width=3)
        d.line((115,y,115+int(1665*ease(.25)),y),fill=GOLD,width=3)
        for i,item in enumerate(items):
            x=160+i*1430/max(1,len(items)-1)
            p=ease(.3+i*.3)
            if p>0:
                d.ellipse((x-9,y-9,x+9,y+9),fill=GOLD)
                d.text((x-50,y+35),item,font=font(32,True),fill=INK)
    d.rectangle((100,945,100+int(1720*progress),948),fill=GOLD)
    # Short fades keep scene cuts readable without decorative constant motion.
    fade=min(1,t/.3,(scene['duration']-t)/.3)
    if fade<1: im=Image.blend(Image.new('RGBA',(W,H),BG),im,max(0,fade))
    return im.convert('RGB')


def encode_scene(path, duration, frame, visual_end, size=(W,H), start=0.):
    """Encode moving frames, then hold the last frame without redrawing it.

    Fifteen sampled frames/second, published at 30 fps. Absolute scene time
    carries across text pages; changing a page never redistributes old cards.
    """
    source_fps=15
    moving=min(duration,max(1/source_fps,visual_end-start))
    frames=max(1,math.ceil(moving*source_fps))
    hold=max(0,duration-frames/source_fps)
    cmd=[FFMPEG,'-y','-v','error','-f','rawvideo','-pix_fmt','rgb24','-s',f'{size[0]}x{size[1]}',
         '-r',str(source_fps),'-i','-','-an','-vf',f'tpad=stop_mode=clone:stop_duration={hold},fps=30',
         '-t',str(duration),'-c:v','libx264','-preset','veryfast','-threads','2','-crf','22','-pix_fmt','yuv420p',str(path)]
    process=subprocess.Popen(cmd,stdin=subprocess.PIPE)
    try:
        for i in range(frames): process.stdin.write(frame(start+i/source_fps).convert('RGB').tobytes())
        process.stdin.close()
        if process.wait()!=0: raise RuntimeError('Temporal scene encoder failed')
    except BaseException:
        process.kill(); process.wait(); raise


def cue_time(scene, phrase, normalize):
    """Instante (s) em que a frase começa na narração da cena."""
    words = scene['words']
    needle = normalize(phrase)
    for i in range(len(words)):
        value = ''
        for word in words[i:]:
            value += normalize(word['text'])
            if value == needle:
                return scene.get('speechLead',.25) + words[i]['offset'] / 1e7
            if not needle.startswith(value):
                break
    raise ValueError(f"Missing narration cue: {phrase!r} in {scene['title']}")


def academy_animation(lesson, scene):
    board=scene['board']; hole=scene['hole']
    final=len(board) if len(board)>=3 else 2
    before=2 if scene['diagram']=='distribution' else max(2,final-1)
    events=[e for e in timeline.deal_timeline(.5,before,final) if e['kind']=='board']
    return {'hole':hole,'board':board,'before':before,'after':final,'extra':False,'compact':True,
            'initialHole':len(hole),'dealEvents':events,'noTurn':True,
            'example':'MÃO DO EXERCÍCIO' if scene.get('exerciseHand') else 'EXEMPLO INDEPENDENTE',
            'table':{'pot':300,'players':[{'name':'Você','stack':9900,'bet':0},{'name':'Beto','stack':9900,'bet':0},{'name':'Caio','stack':9900,'bet':0}]}}


def academy_temporal_frame(lesson,scene,index,count,t,bases):
    focus=min(len(bases)-1,sum(t>=at for at in scene.get('focusStarts',[]))-1) if scene.get('focusStarts') else min(len(bases)-1,int(t/scene['duration']*len(bases)))
    im=bases[focus].copy()
    if scene['diagram']!='math':
        ImageDraw.Draw(im).rectangle((1170,230,W,927),fill='#10261f')
        panel=timeline.table_frame(scene['animation'],t,sys.modules[__name__])
        im.paste(panel,(1180,248))
        d=ImageDraw.Draw(im)
        d.text((1200,918),'Mão ilustrativa · valores independentes da teoria',font=font(20),fill=MUTED)
    if lesson.get('video',{}).get('publicationStatus')=='prior_rules':
        ImageDraw.Draw(im).text((88,940),'REGRA ANTERIOR · consulte a regra vigente no texto e no filme principal',font=font(23,True),fill='#ffb0a5')
    return im

# Aulas técnicas: roteiro deriva do material didático e dos exercícios. O hash
# impede publicar novamente um vídeo antigo depois de uma revisão do conteúdo.
ACADEMY_RENDER_VERSION = 5
EDITORIAL_RENDER_VERSION = 4
COURSE_FILE = ROOT / 'Frontend-Web/src/data/courseContent.json'
TRAINING_FILE = ROOT / 'Frontend-Web/src/data/courseTraining.json'

def lesson_fingerprint(lesson, training):
    payload = {key: lesson.get(key, [] if key in ('quiz', 'sources') else '')
               for key in ('id', 'title', 'body', 'quiz', 'sources')}
    payload['training'] = [s for s in training['scenarios'] if s['lesson'] == lesson['id']]
    raw = json.dumps(payload, ensure_ascii=False, separators=(',', ':'))
    return hashlib.sha256(raw.encode('utf-8')).hexdigest()

def speak(text):
    """Expand card notation/formulas for Portuguese narration; no hidden text."""
    text = re.sub(r'[*`#]', '', text)
    # "&" no título ("Potes Multiway & Set Mining") quebrava o SSML da Azure; fala-se "e".
    text = re.sub(r'\s*&\s*', ' e ', text)
    text = re.sub(r'^\s*(?:\d+\.|-)\s*', '', text, flags=re.M)
    ranks = {'A':'Ás','K':'rei','Q':'dama','J':'valete','T':'dez',
             '2':'dois','3':'três','4':'quatro','5':'cinco','6':'seis','7':'sete','8':'oito','9':'nove'}
    suits = {'h':'copas','d':'ouros','c':'paus','s':'espadas'}
    # Bare "As" is an article unless next to another concrete card.
    def expand_card(match):
        code = match.group()
        if code == 'As':
            context = text[max(0,match.start()-4):match.end()+5]
            if len(re.findall(r'\b[AKQJT2-9][shdc]\b', context)) < 2:
                return code
        return ranks[code[0]]+' de '+suits[code[1]]
    text = re.sub(r'\b[AKQJT2-9][shdc]\b', expand_card, text)
    def expand_sequence(match):
        values=[ranks[c] for c in match.group() if c in ranks]
        return ', '.join(values[:-1])+' e '+values[-1]
    text = re.sub(r'\b[AKQJT2-9](?:-[AKQJT2-9]){2,5}\b',expand_sequence,text)
    text = re.sub(r'\b(?=[AKQJT2-9]*[AKQJT])[AKQJT2-9]{3,5}\b',expand_sequence,text)
    def expand_hand(match):
        a,b,style=match.groups()
        pair='par de '+{'A':'Ases','K':'reis','Q':'damas','J':'valetes','T':'dez'}.get(a,ranks[a])
        value=pair if a==b else ranks[a]+' e '+ranks[b]
        return value+({'s':' do mesmo naipe','o':' de naipes diferentes'}.get(style,''))
    text = re.sub(r'\b(?=[AKQJT2-9]*[AKQJTso])([AKQJT2-9])([AKQJT2-9])([so])?\b',expand_hand,text)
    text = re.sub(r'\bC\(([^,]+),([^\)]+)\)', r'combinação de \1 elementos tomados \2 a \2', text)
    text = re.sub(r'\bvs\.', 'versus', text)  # o ponto de "vs." encerrava a frase na fala
    text = re.sub(r'(?<![\d.,])1\s*BB\b', '1 big blind', text)
    text = re.sub(r'(?<=\d)\s*BB\b', ' big blinds', text)
    for token, value in {'BB':'big blind','SB':'small blind','BTN':'botão','UTG':'posição inicial','CO':'cutoff','SPR':'relação entre stack efetivo e pote','EV':'valor esperado','MDF':'frequência mínima de defesa','ZT':'Zê Tê'}.items():
        text = re.sub(r'\b'+token+r'\b', value, text)
    for token, value in [('→',' para '),('×',' vezes '),('÷',' dividido por '),('≈',' aproximadamente '),('=',' igual a '),('−',' menos '),('>',' maior que '),('+',' mais '),('%',' por cento'),('½',' meio ')]:
        text=text.replace(token,value)
    text = re.sub(r'(?<=\d)/(?=\d)', ' dividido por ', text)
    text = re.sub(r'\s+', ' ', text).strip()
    for written, spoken in VOICE_REWRITES.items():
        text = text.replace(written, spoken)
    return text

def wrap(draw, text, chosen_font, width, max_lines=None):
    lines=[]
    for paragraph in text.split('\n'):
        line=''
        for word in paragraph.split():
            candidate=(line+' '+word).strip()
            if line and draw.textlength(candidate,font=chosen_font)>width:
                lines.append(line); line=word
            else: line=candidate
        if line: lines.append(line)
    if max_lines is not None and len(lines)>max_lines:
        lines=lines[:max_lines]
        while draw.textlength(lines[-1]+'…',font=chosen_font)>width:
            lines[-1]=lines[-1].rsplit(' ',1)[0]
        lines[-1]+='…'
    return '\n'.join(lines)

def spoken_heading(heading):
    """Título da seção na fala ("Float." sozinho sai com sotaque estrangeiro)."""
    if not heavy_english_sentences(heading + '.'):
        return heading + '. '
    if heading.startswith('Laboratório:'):
        return 'Agora vamos para o laboratório: ' + heading.split(':', 1)[1].strip() + '. '
    return 'Agora, o próximo tema é: ' + heading + '. '

def require_narration_standard(key, scenes):
    """Trava do padrão de narração: nenhuma frase curta carregada de inglês."""
    heavy = [s for scene in scenes for s in heavy_english_sentences(scene['voice'])]
    if heavy:
        raise ValueError(f'{key}: frases com muito inglês; reescreva (VOICE_REWRITES ou roteiro): {heavy}')
    return scenes

def spoken_options(options):
    """Alternativas numa frase só ("A, check; B, fold"), para a voz não ler "check B." solto."""
    if not options:
        return ''
    return ' As alternativas são: ' + '; '.join(f'{chr(65+j)}, {o.rstrip(".")}' for j, o in enumerate(options)) + '.'

def academy_scenes(lesson, training):
    related=[s for s in training['scenarios'] if s['lesson']==lesson['id']]
    scenario = next((s for s in related if s['board']),related[0])
    scenes=[{'title':lesson['title'],'label':'OBJETIVO DA AULA','text':scenario['objective'],
             'voice':speak(f"Esta é a Zero Tilt Academy, e a aula de hoje é: {lesson['title']}. Nesta aula, nosso objetivo é: {scenario['objective']} Vamos desenvolver a teoria, resolver exemplos e aplicar a ideia na mesa deste módulo."),
             'diagram':'objective','hole':scenario['hole'],'board':scenario['board']}]
    sections = re.split(r'(?m)^#{2,3}\s+',lesson['body'])
    for section in sections:
        if not section.strip(): continue
        heading, _, body = section.partition('\n')
        if not body.strip(): continue
        body=re.sub(r'[*`]', '', body.strip())
        paragraphs=[p.strip() for p in body.split('\n\n') if p.strip()]
        # Chunk long paragraphs at sentence boundaries: a new, readable visual
        # every ~25–35 seconds instead of a wall of text held for minutes.
        chunks=[]
        for paragraph in paragraphs:
            current=[]
            for sentence in re.split(r'(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÀÂÊÔÃÕÇ“])',paragraph):
                current.append(sentence)
                if len(' '.join(current).split())>=65:
                    chunks.append(' '.join(current)); current=[]
            if current: chunks.append(' '.join(current))
        for part,chunk in enumerate(chunks):
            label='TEORIA E EXEMPLOS'
            if heading.startswith('Laboratório'): label='APLICAÇÃO NA MESA'
            diagram='cards'
            if any(word in heading.lower() for word in ['probabil','cont','denominador','preço','ev','combinaç','matemática']): diagram='math'
            if 'distribui' in heading.lower() or lesson['id']=='m5l3' and part==0: diagram='distribution'
            scenes.append({'title':heading,'label':label,'text':chunk,
                           'voice':speak((spoken_heading(heading) if part==0 else '')+chunk),
                           'diagram':diagram,'hole':scenario['hole'],'board':scenario['board']})
    for i,q in enumerate(lesson['quiz']):
        correct=q['options'][q['expectedIndex']] if q['kind']=='theory' else q['expected']
        explanation=q['explanation'] if q['kind']=='theory' else q['why']
        context=''
        if q['kind']=='engine': context=f"Suas cartas: {', '.join(q['hole'])}. Cartas comunitárias: {', '.join(q['board']) or 'ainda não reveladas'}. "
        options = '\n'.join(f'{chr(65+j)}. {option}' for j,option in enumerate(q.get('options', [])))
        prompt = q['prompt'] + ('\n\n' + options if options else '')
        scenes.append({'title':f'Exercício resolvido {i+1}','label':'PENSE ANTES DA RESPOSTA',
            'text':prompt,'voice':speak(context+q['prompt']+spoken_options(q.get('options', []))+' Pause o vídeo, faça sua leitura e registre uma resposta antes de continuar.'),
            'diagram':'question','exerciseHand':q['kind']=='engine','hole':q.get('hole',scenario['hole']),'board':q.get('board',scenario['board'])})
        scenes.append({'title':'Confira o raciocínio','label':f'RESOLUÇÃO · EXERCÍCIO {i+1}',
            'text':correct+'\n\n'+explanation,'voice':speak('Vamos à resposta. A alternativa certa deste exercício é: '+correct.rstrip('.')+'. '+explanation),
            'diagram':'answer','exerciseHand':q['kind']=='engine','hole':q.get('hole',scenario['hole']),'board':q.get('board',scenario['board'])})
    scenes.append({'title':'Agora, pratique','label':'TEORIA → DECISÃO → REVISÃO',
        'text':f"{scenario['title']}\n\n1. Treino guiado\n2. Desafio sem dicas\n3. Replay e comparação\n4. Revisão em outra sessão",
        'voice':speak(f"Abra o simulador da aula e escolha o cenário {scenario['title']}. Jogue uma mão completa, responda às perguntas e registre seu plano. Depois use o replay para comparar outra ação na mesma distribuição. Volte em outra sessão no modo desafio. Avalie o raciocínio com as informações disponíveis, sem confundir uma vitória isolada com uma boa estratégia. As fontes estão no material de apoio. Este curso não promete lucro e o treino usa fichas sem valor."),
        'diagram':'practice','hole':scenario['hole'],'board':scenario['board']})
    return require_narration_standard(lesson['id'], scenes)

def academy_frame(lesson, scene, index, count, focus=0):
    im=Image.new('RGB',(W,H),BG)
    d=ImageDraw.Draw(im)
    d.rectangle((1150,0,W,H),fill='#10261f')
    d.line((88,112,1832,112),fill='#3c5147',width=2)
    d.text((88,55),'ZT / ACADEMY',font=font(26,True),fill=GOLD)
    d.text((1470,57),f'{lesson["id"].upper()}  ·  {index+1:02}/{count:02}',font=font(22),fill=MUTED)
    d.text((88,163),scene['label'],font=font(22,True),fill=GREEN)
    title_font=font(64,serif=True)
    title=wrap(d,scene['title'],title_font,970)
    if len(title.splitlines())>3:
        title_font=font(52,serif=True); title=wrap(d,scene['title'],title_font,970)
    d.multiline_text((84,222),title,font=title_font,fill=INK,spacing=10)
    y=247+len(title.splitlines())*(title_font.size+10)
    # Show consecutive excerpts, never truncate narration or the transcript.
    lines=wrap(d,scene['text'],font(33),945).splitlines()
    window=lines[focus*9:(focus+1)*9] or lines[:9]
    d.multiline_text((90,y+30),'\n'.join(window),font=font(33),fill='#cad6cf',spacing=15)
    kind=scene['diagram']
    variant=lesson.get('variant','holdem')
    variant_name={'holdem':'TEXAS HOLD’EM','short_deck':'TEXAS SHORT DECK','omaha':'OMAHA 4','pineapple_draw':'BRAZILIAN PINEAPPLE'}[variant]
    d.text((1200,175),variant_name,font=font(23,True),fill=GOLD)
    if kind=='distribution' and variant=='pineapple_draw':
        for i,(street,swap) in enumerate([('PRÉ-FLOP',False),('FLOP',True),('TURN',True),('RIVER',True)]):
            sy=272+i*145
            d.text((1200,sy),street,font=font(24,True),fill=MUTED)
            for j in range(3):
                c=card('',back=True).resize((64,90),Image.Resampling.LANCZOS)
                im.paste(c,(1400+j*69,sy-15),c)
            if swap: d.text((1620,sy+10),'TROCA 0 OU 1',font=font(20,True),fill=GOLD)
        d.text((1200,877),'3 PRIVADAS · EXATAMENTE 2 + 3',font=font(22,True),fill=GREEN)
    elif kind=='math':
        if variant in ('pineapple_draw','omaha'):
            d.text((1200,330),'C(h, 2) × C(b, 3)',font=font(55,serif=True),fill=INK)
            rows=[('FLOP','3'),('TURN','12'),('RIVER','30')] if variant=='pineapple_draw' else [('FLOP','6'),('TURN','24'),('RIVER','60')]
            for i,(label,value) in enumerate(rows):
                sy=460+i*100
                d.text((1210,sy),label,font=font(26),fill=MUTED)
                d.text((1600,sy-10),value,font=font(46,True),fill=GOLD)
            d.multiline_text((1200,822),'Candidatas legais\n≠ probabilidades independentes',font=font(26),fill=GREEN,spacing=10)
        elif variant=='short_deck':
            d.text((1200,315),'36 − 2 − 4 = 30',font=font(53,serif=True),fill=INK)
            d.multiline_text((1200,442),'BARALHO\n− SUAS PRIVADAS\n− BOARD DO TURN',font=font(28),fill=MUTED,spacing=26)
            d.text((1200,690),'5 / 30 ≈ 16,67%',font=font(52,True),fill=GOLD)
            d.multiline_text((1200,787),'Uma copa no river, com quatro\ncopas conhecidas e modelo uniforme.\nCompletar não garante vencer.',font=font(25),fill=MUTED,spacing=12)
        else:
            d.multiline_text((1200,290),'CUSTO DO CALL\n÷ POTE APÓS O CALL',font=font(34,True),fill=INK,spacing=22)
            d.text((1220,510),'50 / 200',font=font(72,serif=True),fill=GOLD)
            d.text((1320,618),'25%',font=font(112,True),fill=INK)
            d.multiline_text((1200,802),'Exemplo de preço · sem rake\nEquity depende de um modelo.\nConte apenas o pote elegível.',font=font(25),fill=MUTED,spacing=12)
    else:
        holes=scene['hole']; board=scene['board']
        d.text((1200,290),'SUAS CARTAS',font=font(24,True),fill=MUTED)
        for i,code in enumerate(holes):
            c=card('10' if code[0]=='T' else code[0],{'s':'♠','h':'♥','d':'♦','c':'♣'}[code[1]]).resize((106,151),Image.Resampling.LANCZOS)
            im.paste(c,(1200+i*121,345),c)
        d.text((1200,555),'COMUNITÁRIAS',font=font(24,True),fill=MUTED)
        for i in range(5):
            if i<len(board):
                code=board[i]; c=card('10' if code[0]=='T' else code[0],{'s':'♠','h':'♥','d':'♦','c':'♣'}[code[1]]).resize((106,151),Image.Resampling.LANCZOS)
                im.paste(c,(1200+i*121,610),c)
            else: d.rounded_rectangle((1200+i*121,610,1306+i*121,761),radius=9,outline='#426b55',width=2)
        rule='EXATAMENTE 2 PRIVADAS + 3 COMUNITÁRIAS' if variant in ('omaha','pineapple_draw') else 'MELHORES 5 · USE 0, 1 OU 2 PRIVADAS'
        d.text((1200,828),rule,font=fit_text(d,rule,24,630,True),fill=GREEN)
        reference='MÃO DO EXERCÍCIO' if scene.get('exerciseHand') else 'REFERÊNCIA DA MESA DO MÓDULO'
        d.text((1200,885),reference,font=font(21),fill=MUTED)
    d.line((88,962,1832,962),fill='#344f40',width=3)
    d.line((88,962,88+int(1744*(index+1)/count),962),fill=GOLD,width=3)
    d.text((88,990),'ZERO TILT POKER · NARRAÇÃO SINTÉTICA · MATERIAL REVISADO EM 28/09/2026 · 18+',font=font(19),fill=MUTED)
    return im

async def render_academy(lesson_id):
    WORK.mkdir(exist_ok=True); OUT.mkdir(exist_ok=True)
    course=json.loads(COURSE_FILE.read_text(encoding='utf-8'))
    training=json.loads(TRAINING_FILE.read_text(encoding='utf-8'))
    lesson=next(l for m in course['modules'] for l in m['lessons'] if l['id']==lesson_id)
    prior_rules=lesson.get('video',{}).get('publicationStatus')=='prior_rules'
    manifest_path=HERE/f'academy-{lesson_id}-manifest.json'
    historical={}
    if prior_rules:
        old=json.loads(manifest_path.read_text(encoding='utf-8'))
        snapshot=old['sourceSnapshot']
        original_hash=hashlib.sha256(json.dumps(snapshot,ensure_ascii=False,separators=(',', ':')).encode()).hexdigest()
        if original_hash!=old['contentHash'] or original_hash!=lesson['video']['contentHash']:
            raise RuntimeError(f'Historical source mismatch: {lesson_id}')
        historical={'sourceSnapshot':snapshot,'bettingRuleVersion':old['bettingRuleVersion'],
                    'originalMediaSha256':old.get('originalMediaSha256',old['sha256'])}
        # Correct the voice using the archived script, while retaining its rule label.
        lesson={**lesson,**{k:v for k,v in snapshot.items() if k!='training'}}
        training={'scenarios':snapshot['training']}
    fingerprint=lesson_fingerprint(lesson,training)
    scenes=academy_scenes(lesson,training)
    for scene in scenes:
        scene['animation']=academy_animation(lesson,scene)
        scene['visualEnd']=max([.5]+[e['end'] for e in scene['animation']['dealEvents']])+.5
    narration_hash=narration_fingerprint(scenes)
    name=f'zt-academy-{lesson_id}-v3'
    if manifest_path.exists():
        old=json.loads(manifest_path.read_text(encoding='utf-8'))
        if old.get('contentHash')==fingerprint and old.get('rendererVersion')==ACADEMY_RENDER_VERSION and old.get('narrationHash')==narration_hash and lesson.get('video',{}).get('narrationHash')==narration_hash and all((OUT/f'{name}.{ext}').exists() for ext in ('mp4','vtt','webp')) and hashlib.sha256((OUT/f'{name}.mp4').read_bytes()).hexdigest()==old.get('sha256'):
            print(f'Current: {lesson_id}',flush=True); return
    wav,captions,total=await narration(f'academy-{lesson_id}',scenes)
    segments=[]
    for i,scene in enumerate(scenes):
        # Long text is split across timed cards; narration stays continuous.
        probe=ImageDraw.Draw(Image.new('RGB',(W,H)))
        lines=wrap(probe,scene['text'],font(33),945).splitlines()
        count=max(1,math.ceil(len(lines)/9))
        # Match text pages to narration, and quantize boundaries to output
        # frames to prevent cumulative audio/video drift between segments.
        starts=[0.]
        for focus in range(1,count):
            try:
                at=cue_time(scene,speak(lines[focus*9]),speech_text)
            except ValueError:
                at=scene['duration']*focus/count
            starts.append(min(scene['duration']-(count-focus)/FPS,max(starts[-1]+1/FPS,round(at*FPS)/FPS)))
        scene['focusStarts']=starts
        edges=starts+[scene['duration']]
        bases=[academy_frame(lesson,scene,i,len(scenes),focus) for focus in range(count)]
        for focus in range(count):
            file=WORK/f'{name}-{i:02}-{focus}.mp4'
            duration=edges[focus+1]-edges[focus]
            encode_scene(file,duration,lambda t: academy_temporal_frame(lesson,scene,i,len(scenes),t,bases),scene['visualEnd'],start=edges[focus])
            segments.append(file)
        print(f'Rendered {lesson_id}/{i+1}',flush=True)
    concat=WORK/f'{name}-frames.txt'
    concat.write_text(''.join(f"file '{file.as_posix()}'\n" for file in segments),encoding='utf-8')
    target=OUT/f'{name}.mp4'
    encoded=WORK/f'{name}-encoded.mp4'
    subprocess.run([FFMPEG,'-y','-v','error','-filter_threads','1','-f','concat','-safe','0','-i',str(concat),'-i',str(wav),
        '-c:v','copy',
        '-af','loudnorm=I=-16:TP=-1.5:LRA=9','-c:a','aac','-b:a','128k','-movflags','+faststart','-t',str(total),str(encoded)],check=True)
    # Preserve the previous playable file if encoding fails or the source changes.
    current=json.loads(COURSE_FILE.read_text(encoding='utf-8'))
    current_lesson=next(l for m in current['modules'] for l in m['lessons'] if l['id']==lesson_id)
    current_training=json.loads(TRAINING_FILE.read_text(encoding='utf-8'))
    expected_source=json.loads(manifest_path.read_text(encoding='utf-8')).get('sourceSnapshot') if prior_rules else None
    if (prior_rules and (expected_source!=historical['sourceSnapshot'] or current_lesson['video'].get('publicationStatus')!='prior_rules')) or (not prior_rules and lesson_fingerprint(current_lesson,current_training)!=fingerprint):
        raise RuntimeError(f'Lesson {lesson_id} changed during rendering: publication cancelled')
    encoded.replace(target)
    (OUT/f'{name}.vtt').write_text('WEBVTT\n\n'+'\n\n'.join(f'{stamp(a)} --> {stamp(b)}\n{text}' for a,b,text in captions)+'\n',encoding='utf-8',newline='\n')
    poster=academy_temporal_frame(lesson,scenes[0],0,len(scenes),scenes[0]['visualEnd'],[academy_frame(lesson,scenes[0],0,len(scenes))]); poster.thumbnail((1280,720)); poster.save(OUT/f'{name}.webp',quality=88)
    transcript='\n\n'.join(s['voice'] for s in scenes)
    (HERE/f'academy-{lesson_id}-transcript.txt').write_text(transcript+'\n',encoding='utf-8',newline='\n')
    manifest={'lessonId':lesson_id,'filename':name,'contentHash':fingerprint,'rendererVersion':ACADEMY_RENDER_VERSION,
        'durationSeconds':round(total,2),'width':W,'height':H,'fps':FPS,'bytes':target.stat().st_size,
        'voice':f'{VOICE} (synthetic)','voiceRate':VOICE_RATE,'pronunciationVersion':PRONUNCIATION_VERSION,'narrationHash':narration_hash,
        'chapters':[{'start':round(s['start'],2),'title':s['title']} for s in scenes],
        'scenes':[{'start':s['start'],'duration':s['duration'],'focusStarts':s['focusStarts'],
                   'dealEvents':s['animation']['dealEvents'] if s['diagram']!='math' else []} for s in scenes],
        'sha256':hashlib.sha256(target.read_bytes()).hexdigest(),**publication_assets(name),**historical}
    manifest_path.write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
    # Read latest content so an interrupted batch cannot overwrite a later edit.
    current=json.loads(COURSE_FILE.read_text(encoding='utf-8'))
    current_lesson=next(l for m in current['modules'] for l in m['lessons'] if l['id']==lesson_id)
    if (prior_rules and current_lesson['video'].get('contentHash')!=fingerprint) or (not prior_rules and lesson_fingerprint(current_lesson,training)!=fingerprint):
        raise RuntimeError(f'Lesson {lesson_id} changed during rendering: publication cancelled')
    current_lesson['video']={'publicationStatus':'prior_rules' if prior_rules else 'published','url':f'/videos/{name}.mp4','captionsUrl':f'/videos/{name}.vtt',
        'posterUrl':f'/videos/{name}.webp','durationSeconds':manifest['durationSeconds'],'transcript':transcript,
        'chapters':manifest['chapters'],'contentHash':fingerprint,'rendererVersion':ACADEMY_RENDER_VERSION,
        'pronunciationVersion':PRONUNCIATION_VERSION,'narrationHash':narration_hash,
        'mediaRevision':manifest['mediaRevision'],
        **({'bettingRuleVersion':historical['bettingRuleVersion']} if prior_rules else {})}
    COURSE_FILE.write_text(json.dumps(current,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
    print(f'Published locally: {lesson_id} · {total:.2f}s · {target.stat().st_size} bytes',flush=True)

def episode_fingerprint(episode):
    return hashlib.sha256(json.dumps(episode,ensure_ascii=False,separators=(',',':')).encode('utf-8')).hexdigest()


async def render(key):
    WORK.mkdir(exist_ok=True)
    OUT.mkdir(exist_ok=True)
    episode=json.loads((HERE/'episodes.json').read_text(encoding='utf-8'))[key]
    episode_hash=episode_fingerprint(episode)
    lesson_id={'ep11':'m0l1','ep12':'m0l2','ep13':'m0l3'}.get(key)
    content_hash=None
    if lesson_id:
        course=json.loads(COURSE_FILE.read_text(encoding='utf-8'))
        training=json.loads(TRAINING_FILE.read_text(encoding='utf-8'))
        lesson=next(l for m in course['modules'] for l in m['lessons'] if l['id']==lesson_id)
        content_hash=lesson_fingerprint(lesson,training)
    scenes=episode['scenes']
    wav,captions,total=await narration(key,scenes)
    name=episode['filename']
    silent=WORK/f'{name}-silent.mp4'
    cmd=[FFMPEG,'-y','-v','error','-f','rawvideo','-vcodec','rawvideo','-s',f'{W}x{H}','-pix_fmt','rgb24','-r','15','-i','-','-an','-vf','fps=30','-c:v','libx264','-preset','veryfast','-threads','2','-crf','22','-pix_fmt','yuv420p',str(silent)]
    process=subprocess.Popen(cmd,stdin=subprocess.PIPE)
    try:
        for i,scene in enumerate(scenes):
            base=scene_base(scene,i,len(scenes))
            for f in range(round(scene['duration']*15)):
                process.stdin.write(animate(base,scene,f/15).tobytes())
            print(f'Rendered {key}/{i+1}',flush=True)
        process.stdin.close()
        if process.wait()!=0: raise RuntimeError('Video encoder failed')
    except BaseException:
        process.kill()
        raise
    target=OUT/f'{name}.mp4'
    encoded=WORK/f'{name}-encoded.mp4'
    subprocess.run([FFMPEG,'-y','-v','error','-i',str(silent),'-i',str(wav),'-c:v','copy','-af','loudnorm=I=-16:TP=-1.5:LRA=9','-c:a','aac','-b:a','128k','-movflags','+faststart','-shortest',str(encoded)],check=True)
    current_episode=json.loads((HERE/'episodes.json').read_text(encoding='utf-8'))[key]
    if episode_fingerprint(current_episode)!=episode_hash:
        raise RuntimeError(f'Episode {key} changed during rendering: publication cancelled')
    if lesson_id:
        course=json.loads(COURSE_FILE.read_text(encoding='utf-8'))
        lesson=next(l for m in course['modules'] for l in m['lessons'] if l['id']==lesson_id)
        training=json.loads(TRAINING_FILE.read_text(encoding='utf-8'))
        if lesson_fingerprint(lesson,training)!=content_hash:
            raise RuntimeError(f'Lesson {lesson_id} changed during rendering: publication cancelled')
    encoded.replace(target)
    (OUT/f'{name}.vtt').write_text('WEBVTT\n\n'+'\n\n'.join(f'{stamp(a)} --> {stamp(b)}\n{text}' for a,b,text in captions)+'\n',encoding='utf-8',newline='\n')
    poster=scene_base(scenes[0],0,len(scenes))
    poster.thumbnail((1280,720))
    poster.save(OUT/f'{name}.webp',quality=88)
    transcript='\n\n'.join(s['voice'] for s in scenes)
    (HERE/f'{key}-transcript.txt').write_text(transcript+'\n',encoding='utf-8',newline='\n')
    manifest={'filename':name,'durationSeconds':round(total,2),'width':W,'height':H,'fps':FPS,'bytes':target.stat().st_size,'voice':f'{VOICE} (synthetic)','chapters':[{'start':round(s['start'],2),'title':s['title'].replace('\n',' ')} for s in scenes],
              'episodeHash':episode_hash,'sha256':hashlib.sha256(target.read_bytes()).hexdigest(),'rendererVersion':EDITORIAL_RENDER_VERSION,**publication_assets(name),
              'voiceRate':VOICE_RATE,'pronunciationVersion':PRONUNCIATION_VERSION,'narrationHash':narration_fingerprint(scenes)}
    if lesson_id:
        manifest['contentHash']=content_hash
    (HERE/f'{key}-manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
    if lesson_id:
        lesson['video']={**lesson.get('video',{}),'publicationStatus':'published',
            'url':f'/videos/{name}.mp4','posterUrl':f'/videos/{name}.webp','captionsUrl':f'/videos/{name}.vtt',
            'durationSeconds':manifest['durationSeconds'],'chapters':manifest['chapters'],
            'transcript':transcript,'contentHash':content_hash,'rendererVersion':manifest['rendererVersion'],
            'pronunciationVersion':PRONUNCIATION_VERSION,'narrationHash':manifest['narrationHash'],'mediaRevision':manifest['mediaRevision']}
        COURSE_FILE.write_text(json.dumps(course,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
    print(json.dumps(manifest,ensure_ascii=False),flush=True)

# Aulas do Brazilian Pineapple: vídeo produzido em Remotion (`motion/produce.py --publish`).
# Este renderizador não as regrava; `--check` confere o manifesto de lá.
PINEAPPLE_MOTION_LESSONS = ('m5l3', 'm5l4', 'm5l5')
# Aulas no Remotion: as do Pineapple (build_scripts.py) e as de estratégia (build_academy.py).
MOTION_LESSONS = ('m0l1', 'm0l2', 'm0l3', 'm0l4', 'm0l5', 'm0l6', 'm0l7', 'm0l8', 'm1l1', 'm1l2', 'm1l3', 'm2l1', 'm2l2', 'm2l3', 'm3l1', 'm3l2', 'm3l3',
                  'm4l1', 'm4l2', 'm4l3', 'm5l1', 'm5l2', 'm6l1', 'm6l2', 'm6l3') + PINEAPPLE_MOTION_LESSONS
# Apresentação aberta ao visitante: o arquivo não pode começar com `zt-academy-` (o Caddy pede login nesses).
PRESENTATION_LESSONS = ('m0l1', 'm0l2', 'm0l3')
# Exceção temporária aprovada pelo proprietário em 22/11/2026 (DASHBOARD S28): vídeos já
# publicados que seguem com a narração anterior até serem regravados. Só pode diminuir;
# mesma lista em Frontend-Web/src/lib/courseAudit.test.ts.
LEGACY_VOICE_VERSION = 'pt-BR-poker-v1'
LEGACY_VOICE_LESSONS = ()  # vazia desde 24/11/2026: as 24 foram regravadas
MOTION = HERE / 'motion'
FILMS_FILE = ROOT / 'Frontend-Web/src/data/pineappleDrawFilms.json'
MOTION_RENDER_VERSION = 3  # igual a motion/produce.py


def check_motion(manifest, video, key):
    """Vídeo do Remotion: roteiro versionado, narração, regra de apostas e site em acordo."""
    script=json.loads((MOTION/manifest['script']).read_text(encoding='utf-8'))
    assert manifest['renderer']==video['renderer']=='remotion', key
    assert manifest['rendererVersion']==video['rendererVersion']==MOTION_RENDER_VERSION, key
    assert manifest['scriptHash']==motion_script_fingerprint(script), f'{key}: roteiro mudou depois da publicação'
    assert manifest['narrationHash']==video['narrationHash']==motion_narration_fingerprint(script), key
    assert manifest['pronunciationVersion']==video['pronunciationVersion']==MOTION_PRONUNCIATION_VERSION, key
    rule = script.get('bettingRuleVersion')
    assert manifest.get('bettingRuleVersion')==video.get('bettingRuleVersion')==rule in (None, 'pineapple_draw_v4', 'pineapple_draw_v5', 'pineapple_draw_v6', 'pineapple_draw_v7', 'no_limit_v1'), key
    assert video['transcript']=='\n\n'.join(s['voice'] for s in script['scenes']), key
    return script


def check_publications(decode=False, ready_only=False, only=None):
    """Validate active media only. --decode also reads every audio/video frame."""
    course=json.loads(COURSE_FILE.read_text(encoding='utf-8'))
    training=json.loads(TRAINING_FILE.read_text(encoding='utf-8'))
    entries=[]
    for module in course['modules']:
        for lesson in module['lessons']:
            video=lesson.get('video',{})
            prior_rules = video.get('publicationStatus') == 'prior_rules'
            if video.get('publicationStatus') not in ('published', 'prior_rules'):
                if ready_only: continue
                raise RuntimeError(f"Lesson without current video: {lesson['id']}")
            if lesson['id'] in MOTION_LESSONS:
                manifest=json.loads((HERE/f"academy-{lesson['id']}-manifest.json").read_text(encoding='utf-8'))
                script=check_motion(manifest, video, lesson['id'])
                if lesson['id'] in PINEAPPLE_MOTION_LESSONS:
                    assert script['bettingRuleVersion']=='pineapple_draw_v6', lesson['id']  # aulas na v6 desde 14/12/2026
                assert script['lesson']==manifest['lessonId']==lesson['id'], lesson['id']
                assert video['contentHash']==manifest['contentHash']==lesson_fingerprint(lesson,training), f"{lesson['id']}: texto da aula mudou depois do vídeo"
            elif module['id']!='m0':
                manifest=json.loads((HERE/f"academy-{lesson['id']}-manifest.json").read_text(encoding='utf-8'))
                if prior_rules:
                    assert lesson['id'] in ('m5l3', 'm5l4', 'm5l5'), lesson['id']
                    assert video['bettingRuleVersion']==manifest['bettingRuleVersion']=='legacy_no_limit', lesson['id']
                    original=json.dumps(manifest['sourceSnapshot'], ensure_ascii=False, separators=(',', ':'))
                    assert video['contentHash']==hashlib.sha256(original.encode('utf-8')).hexdigest(), lesson['id']
                    assert video['contentHash']!=lesson_fingerprint(lesson,training), lesson['id']
                    source_lesson={**lesson,**{k:v for k,v in manifest['sourceSnapshot'].items() if k!='training'}}
                    expected_speech=narration_fingerprint(academy_scenes(source_lesson,{'scenarios':manifest['sourceSnapshot']['training']}))
                else:
                    assert video['contentHash']==lesson_fingerprint(lesson,training), lesson['id']
                    expected_speech=narration_fingerprint(academy_scenes(lesson,training))
                if lesson['id'] in LEGACY_VOICE_LESSONS:
                    assert manifest['pronunciationVersion']==video['pronunciationVersion']==LEGACY_VOICE_VERSION, lesson['id']
                    assert manifest['narrationHash']==video['narrationHash'], lesson['id']
                else:
                    assert manifest['pronunciationVersion']==video['pronunciationVersion']==PRONUNCIATION_VERSION, lesson['id']
                    assert manifest['narrationHash']==video['narrationHash']==expected_speech, lesson['id']
                assert manifest['contentHash']==video['contentHash'], lesson['id']
                assert manifest['rendererVersion']==video['rendererVersion']==ACADEMY_RENDER_VERSION, lesson['id']
            else:
                episode_key=f"ep{10+int(lesson['id'][-1])}"
                manifest=json.loads((HERE/f'{episode_key}-manifest.json').read_text(encoding='utf-8'))
                if manifest.get('episodeHash'):
                    episode=json.loads((HERE/'episodes.json').read_text(encoding='utf-8'))[episode_key]
                    # Na exceção de voz antiga, o roteiro já foi ajustado para a voz nova
                    # (test_narration) e o vídeo publicado ainda é o da gravação anterior.
                    if lesson['id'] not in LEGACY_VOICE_LESSONS:
                        assert manifest['episodeHash']==episode_fingerprint(episode), lesson['id']
                    assert manifest['contentHash']==video['contentHash']==lesson_fingerprint(lesson,training), lesson['id']
                    if lesson['id'] in LEGACY_VOICE_LESSONS:
                        assert manifest['pronunciationVersion']==video['pronunciationVersion']==LEGACY_VOICE_VERSION, lesson['id']
                        assert manifest['narrationHash']==video['narrationHash'], lesson['id']
                    else:
                        assert manifest['pronunciationVersion']==video['pronunciationVersion']==PRONUNCIATION_VERSION, lesson['id']
                        assert manifest['narrationHash']==video['narrationHash']==narration_fingerprint(episode['scenes']), lesson['id']
            entries.append((lesson['id'],video,manifest))
    # Filme de regras e teaser do Brazilian Pineapple (home e Academy) e teaser do Loss Deflator (topo da home).
    films=json.loads(FILMS_FILE.read_text(encoding='utf-8'))
    assert sorted(films)==['loss-deflator-teaser','pineapple-draw-rules','pineapple-draw-trailer'], sorted(films)
    for film_id,film in films.items():
        manifest=json.loads((HERE/f'{film_id}-manifest.json').read_text(encoding='utf-8'))
        name=film['filename']
        assert manifest['filmId']==film_id and manifest['filename']==name, film_id
        video={**film,'url':f'/videos/{name}.mp4','captionsUrl':f'/videos/{name}.vtt','posterUrl':f'/videos/{name}.webp'}
        check_motion(manifest, video, film_id)
        assert (HERE/f'{film_id}-transcript.txt').read_text(encoding='utf-8').strip()==film['transcript'], film_id
        entries.append((film_id,video,manifest))
    if only: entries=[entry for entry in entries if entry[0]==only]
    def seconds(value):
        h,m,s=value.split(':'); return int(h)*3600+int(m)*60+float(s)
    records=[]
    for key,video,manifest in entries:
        for scene in manifest.get('scenes',[]):
            events=scene.get('dealEvents',[])
            identities=[(e['kind'],e.get('player'),e['index']) for e in events]
            assert len(set(identities))==len(identities), f'{key}: duplicate deal'
            assert all(0<=e['start']<e['end']<=scene['duration'] for e in events), f'{key}: cropped deal'
            for e in events:
                if e['kind']=='board':
                    assert abs(e['land']-e['start']-.6)<1e-6, key
                    assert abs(e['flip']-e['land']-1)<1e-6, key
                    assert abs(e['end']-e['flip']-.8)<1e-6, key
                else:
                    board=[b for b in events if b['kind']=='board' and (b['index']<3 if e['index']==2 else b['index']==e['index'])]
                    assert board and e['start']+1e-6>=max(b['end'] for b in board)+2, f'{key}: private before reveal/pause'
            focus=scene.get('focusStarts',[0])
            assert focus==sorted(set(focus)) and focus[0]==0 and focus[-1]<scene['duration'], key
            for action in scene.get('actions',[]):
                assert 0<=action['at'] and action['at']+timeline.ENTRY<=scene['duration'], f'{key}: cropped payment'
        assets=publication_assets(manifest['filename'])
        assert video['mediaRevision']==manifest['mediaRevision']==assets['mediaRevision'], key
        assert manifest['assetHashes']==assets['assetHashes'], key
        target=PUBLIC/video['url'].lstrip('/')
        assert target.is_file() and target.stat().st_size==manifest['bytes'], key
        if manifest.get('sha256'):
            assert hashlib.sha256(target.read_bytes()).hexdigest()==manifest['sha256'], key
        assert abs(video['durationSeconds']-manifest['durationSeconds'])<.02, key
        assert video['chapters']==manifest['chapters'], key
        starts=[chapter['start'] for chapter in video['chapters']]
        assert starts==sorted(set(starts)) and starts[0]==0 and starts[-1]<video['durationSeconds'], key
        poster=PUBLIC/video['posterUrl'].lstrip('/')
        with Image.open(poster) as im: assert im.size==(1280,720), key
        vtt=(PUBLIC/video['captionsUrl'].lstrip('/')).read_text(encoding='utf-8')
        captions=re.findall(r'(\d{2}:\d{2}:\d{2}\.\d{3}) --> (\d{2}:\d{2}:\d{2}\.\d{3})\n([^\n]+(?:\n[^\n]+)*)',vtt)
        previous=0
        for a,b,_ in captions:
            assert previous<=seconds(a)<seconds(b)<=video['durationSeconds']+.05, key
            previous=seconds(b)
        actual=speech_text(html.unescape(' '.join(c[2] for c in captions)))
        assert actual==speech_text(video['transcript']), f'{key}: captions/transcript differ'
        if decode:
            subprocess.run([FFMPEG,'-v','error','-xerror','-threads','2','-i',str(target),'-f','null','-'],check=True)
        records.append({'id':key,'seconds':video['durationSeconds'],'bytes':target.stat().st_size,'captions':len(captions),'decoded':decode})
        print(f'Checked {key}: {len(captions)} captions, {video["durationSeconds"]:.2f}s',flush=True)
    audit=ROOT/'artifacts/academy-audit'
    audit.mkdir(parents=True,exist_ok=True)
    report=f'media-{only}.json' if only else ('media-partial.json' if ready_only else 'media.json')
    (audit/report).write_text(json.dumps(records,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(f'Current publications: {len(entries)} · {sum(v[1]["durationSeconds"] for v in entries)/60:.1f} minutes',flush=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--prepare',action='store_true')
    parser.add_argument('--episode',choices=('ep11','ep12','ep13','all'))
    parser.add_argument('--academy',help='Lesson ID or all (25 technical lessons).')
    parser.add_argument('--check',action='store_true',help='Validate all active lessons.')
    parser.add_argument('--decode',action='store_true',help='With --check, decode every media file completely.')
    parser.add_argument('--only',help='With --check, limit the media audit to one lesson ID.')
    args=parser.parse_args()
    if args.prepare: prepare()
    if args.episode:
        for key in (('ep11','ep12','ep13') if args.episode=='all' else (args.episode,)):
            asyncio.run(render(key))
    if args.academy:
        course=json.loads(COURSE_FILE.read_text(encoding='utf-8'))
        ids=[l['id'] for m in course['modules'] if m['id']!='m0' for l in m['lessons'] if l['id'] not in MOTION_LESSONS]
        if args.academy!='all':
            if args.academy not in ids: parser.error('Unknown technical lesson')
            ids=[args.academy]
        for lesson_id in ids: asyncio.run(render_academy(lesson_id))
    if args.only and not args.check: parser.error('--only requires --check')
    if args.check: check_publications(args.decode,only=args.only)
