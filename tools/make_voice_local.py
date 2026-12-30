#!/usr/bin/env python3
"""녹음 음성 묶음 만들기 — API 키·호출 한도 없이 이 컴퓨터에서 (voice/index.json + voice/<id>-<지문>.mp3)

Qwen3-TTS 1.7B(Apache-2.0)로 녹음하고, 음성 인식(SenseVoice)으로 받아 적어 고릅니다.
· 모든 말이 **기준 녹음 하나의 말투를 따라 함** (tools/voice_ref/<id>.flac·txt) → 말마다 톤이 달라지지 않음. 새 운동을 넣어 다시 녹음해도 같은 목소리
· 한 회 동작(내려·둘·셋·멈춤·올려)과 3-2-1은 **한 호흡으로 이어 말한 녹음**에서 마디 위치만 표시 → 억양이 이어짐 (낱말을 따로 만들어 붙이지 않음)
· "휴식 1분 30초", "3세트 끝" 같은 말은 통째로 녹음
· 여러 번 녹음해 발음이 정확하고, 말끝을 끌지 않고, 높이가 튀지 않는 것을 고름

준비 (처음 한 번):
  pip install qwen-tts torch torchaudio      · pip install sherpa-onnx soundfile librosa numpy (채점용, 따로 설치해도 됨) · ffmpeg · node + playwright
  https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base 를 폴더로 받기
  https://github.com/k2-fsa/sherpa-onnx/releases 의 asr-models: sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17
쓰기:
  node tools/voice_vocab.js > 목록.json
  python3 tools/make_voice_local.py --cache <폴더> --words 목록.json --tts <폴더> --record a1 --takes 0,1,2
  python3 tools/make_voice_local.py --cache <폴더> --words 목록.json --asr <폴더> --check a1      # 받아 적어 채점, 모자란 것 목록 출력
  python3 tools/make_voice_local.py --cache <폴더> --words 목록.json --pack a1
"""
import argparse, glob, hashlib, json, os, re, subprocess, time
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'voice')
SR = 24000
VOICES = {'a1': ('편안한 코치', '부드럽고 편안하게 말해 주는 여성 목소리')}  # id: (이름, 설명). 말투는 tools/voice_ref/<id> 기준 녹음
REF = os.path.join(ROOT, 'tools', 'voice_ref')
MARK_AT, GAP = 0.30, 0.12

SINO = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구']
NATIVE = ['', '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열']
SAY = {'Y': '와이', 'T': '티', 'W': '더블유', 'V업': '브이 업', '엎드려 Y·T·W 레이즈': '엎드려 와이 티 더블유 레이즈'}


def sino(n):
    t, o = divmod(n, 10)
    return ('' if not t else '십' if t == 1 else SINO[t] + '십') + SINO[o]


def spoken(p):
    if p in SAY:
        return SAY[p]
    p = re.sub(r'(\d+)세트 끝', lambda m: sino(int(m[1])) + ' 세트 끝', p)  # 순서는 '삼 세트 끝' ('세 세트 끝'은 뭉개져 들림)
    p = re.sub(r'(\d+)세트', lambda m: NATIVE[int(m[1])] + ' 세트', p)
    p = re.sub(r'(\d+)(분|초|회|라운드)', lambda m: sino(int(m[1])) + ' ' + m[2], p)
    return p.replace('·', ' ')


# ---------- 녹음할 단위 ----------
def units(v):
    """{이름: {parts: [앱에서 찾는 말…], seq: 묶음 열쇠 또는 None}}. parts가 여럿이면 한 번에 이어 말하고 마디로 나눔"""
    words = set(v['words']); out = {}
    for s in v['seqs']:
        out['s:' + s] = {'parts': s.split('|'), 'seq': s}
    done = {w for s in v['seqs'] for w in s.split('|')}
    def lst(name, items):
        items = [x for x in items if x in words]
        for i in range(0, len(items), 5):
            out[f'l:{name}{i // 5}'] = {'parts': items[i:i + 5], 'seq': None}
        done.update(items)
    lst('분', [f'{i}분' for i in range(1, 16)])
    lst('초', sorted((w for w in words if re.fullmatch(r'\d+초', w)), key=lambda w: int(w[:-1])))
    lst('세트', [f'{i}세트' for i in range(1, 11)])
    lst('셈', ['하나', '둘', '셋', '넷', '다섯', '여섯', '일곱', '여덟', '아홉', '열', '열하나', '열둘', '열셋', '열넷', '열다섯', '열여섯', '열일곱', '열여덟', '열아홉', '스물'])
    lst('YTW', ['Y', 'T', 'W'])
    lst('조각', ['세트', '라운드', '휴식', '끝'])
    for w in sorted(words - done):
        out['w:' + w] = {'parts': [w], 'seq': None}
    return out


# 녹음 차례마다 표기를 바꿔 읽혀 보고 가장 또렷한 것을 씀 (외래어와 'ㅂ'으로 끝나는 말이 흐리게 읽혀서)
SPELL = [(), (('푸시업', '푸쉬업'), ('풀업', '풀 업'), ('밍업', '밍 업'), ('토투바', '토 투 바'), ('스캡', '스켑'), ('턱걸이', '턱 걸이'), ('레그레이즈', '레그 레이즈'), ('브이 업', '브이업')),
         (('푸시업', '푸시, 업'), ('풀업', '풀, 업'), ('밍업', '밍, 업'), ('토투바', '토, 투, 바'), ('브이 업', '브이, 업'), ('풀오버', '풀 오버'), ('맥스행', '맥스 행')),
         (('푸시업', '푸시 업'), ('풀업', '푸럽'), ('토투바', '토투 바'), ('브이 업', '브이어업'), ('풀오버', '푸로버'), ('록오프', '로고프'), ('레그레이즈', '레그 레이즈'))]


def script(u, take=0):
    """읽힐 글. 묶음은 쉼표로 이어 한 호흡으로. 느낌표를 쓰면 외치듯 읽어서 쓰지 않음"""
    s = ', '.join(spoken(x) for x in u['parts']).replace('!', '.') + '.'
    for a, b in SPELL[take % len(SPELL)]:
        s = s.replace(a, b)
    return s


syl = lambda s: len(re.findall('[가-힣]', s))
uid = lambda name: hashlib.sha1(name.encode()).hexdigest()[:12]


def record(a, us):
    import torch
    from qwen_tts import Qwen3TTSModel
    torch.set_num_threads(a.threads)
    m = Qwen3TTSModel.from_pretrained(a.tts, device_map='cpu', dtype=torch.bfloat16, attn_implementation='sdpa')
    for vid in a.record.split(','):
        d = os.path.join(a.cache, vid); os.makedirs(d, exist_ok=True)
        ref = m.create_voice_clone_prompt(ref_audio=f'{REF}/{vid}.flac', ref_text=open(f'{REF}/{vid}.txt', encoding='utf8').read().strip())
        for take in map(int, a.takes.split(',')):
            todo = [n for n in us if not os.path.exists(f'{d}/{uid(n)}_{take}.npy') and (not a.only or n in a.only)]
            todo.sort(key=lambda n: len(us[n]['parts']) * 4 + syl(script(us[n])))
            for i in range(0, len(todo), a.batch):
                b = todo[i:i + a.batch]; tx = [script(us[n], take) for n in b]; torch.manual_seed(1000 * take + i); t = time.time()
                kw = {'text': tx, 'language': ['Korean'] * len(b), 'max_new_tokens': int(12.5 * max(1.5 + .32 * syl(x) + .55 * x.count(',') for x in tx))}
                w, sr = m.generate_voice_clone(voice_clone_prompt=ref * len(b), **kw)
                assert sr == SR
                for n, x in zip(b, w):
                    np.save(f'{d}/{uid(n)}_{take}.npy', np.asarray(x, dtype=np.float32))
                print(vid, take, f'{i + len(b)}/{len(todo)}', round(time.time() - t), 's', flush=True)


# ---------- 마디 나누기 ----------
W = SR // 100


def envelope(x):
    n = len(x) // W
    return np.sqrt((x[:n * W].reshape(n, W) ** 2).mean(1) + 1e-12)  # 10ms


def runs(on):
    seg = []
    for i, v in enumerate(on):
        if v and seg and seg[-1][1] == i:
            seg[-1][1] = i + 1
        elif v:
            seg.append([i, i + 1])
    return seg


def split(x, n):
    """말소리를 n마디로 [(시작, 끝)] (10ms 단위). 가장 큰 쉼 n-1곳에서 나누고, 붙여 말했으면 소리가 푹 꺼지는 곳에서 나눔. 안 나뉘면 None"""
    e = np.convolve(envelope(x), np.ones(3) / 3, 'same'); top = np.percentile(e, 97)
    for low, need in ((.05, 6), (.08, 4), (.12, 3), (.18, 3)):
        seg = [s for s in runs(e > top * low) if s[1] - s[0] >= 3 and e[s[0]:s[1]].max() > top * max(.12, low * 1.5)]
        if len(seg) < n:
            continue
        size = lambda i: seg[i + 1][0] - seg[i][1]
        gaps = sorted(range(len(seg) - 1), key=size, reverse=True); at, rest = sorted(gaps[:n - 1]), gaps[n - 1:]
        if n > 1 and (min(map(size, at)) < need or (rest and size(rest[0]) >= min(map(size, at)))):
            continue
        out, a = [], 0
        for c in at + [len(seg) - 1]:
            out.append((seg[a][0], seg[c][1])); a = c + 1
        return out
    return None


def trim(x, a, b, nxt):
    """앞은 첫소리 직전부터, 뒤는 여운이 다 사라질 때까지(다음 마디 직전까지) 남겨 뚝 끊기지 않게"""
    s = max(0, a * W - int(.025 * SR)); e = min(len(x), b * W + int(.22 * SR), (nxt * W - int(.03 * SR)) if nxt else len(x))
    y = x[s:max(e, b * W)].astype(float).copy(); f = min(len(y) // 3, max(int(.05 * SR), len(y) - (b * W - s)))
    y[:int(.004 * SR)] *= np.linspace(0, 1, int(.004 * SR)); y[-f:] *= np.cos(np.linspace(0, np.pi / 2, f)) ** 2
    return y


# ---------- 받아 적어 채점 ----------
def jamo(s):
    out = []
    for c in re.sub(r'[^가-힣]', '', s):
        k = ord(c) - 0xAC00
        out += [k // 588, 100 + k % 588 // 28] + ([200 + k % 28] if k % 28 else [])
    return out


def similar(a, b):
    a, b = jamo(a), jamo(b)
    if not a:
        return 0.0
    d = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        prev, d[0] = d[0], i
        for j, y in enumerate(b, 1):
            prev, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, prev + (x != y))
    return max(0.0, 1 - d[-1] / max(len(a), len(b)))


COUNT = {i: ('' if i < 10 else '열') + c for i, c in ((n, ['', '하나', '둘', '셋', '넷', '다섯', '여섯', '일곱', '여덟', '아홉'][n % 10]) for n in range(1, 20))}
SOUND = ((' ', ''), ('왼다리이', '왼다리'), ('오른다리이', '오른다리'), ('푸쉬', '푸시'), ('쉬', '시'), ('렛', '레그'), ('풀업', '푸럽'), ('록오프', '로고프'), ('풀오버', '푸로버'), ('께요', '게요'), ('에요', '예요'), ('네 세트', '내 세트'), ('턱걸이', '턱거리'))


def score(text, h):
    """말할 글과 받아 적은 글이 소리로 얼마나 같은지 0~1. 숫자로 받아 적은 것("여덟"→"8")도 맞은 것으로 봄"""
    def norm(s):
        for a, b in SOUND:
            s = s.replace(a, b)
        return s
    cand = [re.sub(r'\d+', lambda m: f(int(m[0])), h) for f in (lambda n: sino(n) if n < 100 else '', lambda n: COUNT.get(n, ''), lambda n: NATIVE[n] if n <= 10 else '')]
    return max(similar(norm(text), norm(c)) for c in cand)


def load_asr(d):
    import sherpa_onnx as so
    r = so.OfflineRecognizer.from_sense_voice(model=os.path.join(d, 'model.int8.onnx'), tokens=os.path.join(d, 'tokens.txt'), language='ko', use_itn=False, num_threads=1)

    def hear(x):
        s = r.create_stream(); pad = np.zeros(int(0.4 * SR), dtype=np.float32)
        s.accept_waveform(SR, np.concatenate([pad, np.asarray(x, dtype=np.float32), pad])); r.decode_stream(s)
        return s.result.text
    return hear


# 폰 스피커가 내는 소리(500Hz 아래는 거의 안 남)와 헬스장 소음 흉내
PHONE = lambda x: fft_eq(x, lambda f: -10 * np.log10(1 + (500 / f) ** 6) - 10 * np.log10(1 + (f / 9000) ** 8))


def pink(n, rng=np.random.default_rng(1)):
    f = np.fft.rfftfreq(n, 1 / SR); y = np.fft.irfft((rng.normal(size=len(f)) + 1j * rng.normal(size=len(f))) / np.sqrt(np.maximum(f, 60)), n)
    return y / np.sqrt((y ** 2).mean())


def pitch(x):
    """[목소리 높이 중앙값(Hz), 억양 폭(반음)]"""
    import librosa
    f, on, _ = librosa.pyin(np.asarray(x, dtype=np.float32), fmin=110, fmax=480, sr=SR, frame_length=1536, hop_length=384); f = f[on & ~np.isnan(f)]
    return [round(float(np.median(f))), round(float(12 * np.log2(np.percentile(f, 90) / np.percentile(f, 10))), 1)] if len(f) > 4 else None


def check(a, us):
    hear = load_asr(a.asr)
    for vid in a.check.split(','):
        d = os.path.join(a.cache, vid); fp = f'{d}/score.json'; sc = json.load(open(fp)) if os.path.exists(fp) else {}
        for n, u in us.items():
            for f in sorted(glob.glob(f'{d}/{uid(n)}_*.npy')):
                k = os.path.basename(f)[:-4]
                if k in sc:
                    continue
                x = np.load(f); seg = split(x, len(u['parts']))
                h = hear(x / (np.abs(x).max() + 1e-9) * .7); s = score(' '.join(spoken(p) for p in u['parts']), h)
                if seg:  # 마디마다 말 길이가 정상인지 (한 글자 0.09~0.55초)
                    r = [(e - b) / 100 / max(1, syl(spoken(p))) for (b, e), p in zip(seg, u['parts'])]
                    if min(r) < .09 or max(r) > .62:
                        s -= .2
                else:
                    s -= 1
                y = PHONE(master(x)); c = score(' '.join(spoken(p) for p in u['parts']), hear(y + PHONE(pink(len(y))) * .32))
                sc[k] = {'n': n, 's': round(s, 3), 'c': round(c, 3), 'h': h, 'p': seg and pitch(x[seg[0][0] * W:seg[-1][1] * W]), 'seg': seg and [[int(b), int(e)] for b, e in seg]}
            json.dump(sc, open(fp, 'w'), ensure_ascii=False)
        best = {n: max((v['s'] for v in sc.values() if v['n'] == n), default=-1) for n in us}
        low = {n: b for n, b in best.items() if b < a.want}
        print(vid, f'{len(us) - len(low)}/{len(us)} 합격'); print(json.dumps(low, ensure_ascii=False))


# ---------- 크기 맞추기 ----------
# 부드러움이 먼저: 자음 강조(1.5dB)와 눌러 키우기를 약하게. 세게 하면 소음 속에서는 더 들리지만 말투가 딱딱하고 날카롭게 들림
TARGET = -10.5  # 말마다 가장 크게 들리는 0.2초의 크기(귀 감도 보정, LUFS)
CEIL = 0.89     # 최대치 -1dB


def fft_eq(x, curve):
    n = len(x) + 4096; f = np.fft.rfftfreq(n, 1 / SR)
    return np.fft.irfft(np.fft.rfft(x, n) * 10 ** (curve(np.maximum(f, 1)) / 20), n)[:len(x)]


# 귀 감도(K-weighting 근사): 낮은 소리는 덜, 2kHz 위는 조금 더
KW = lambda f: 4 / (1 + (1500 / f) ** 2) - 10 * np.log10(1 + (38 / f) ** 4)
# 말소리 다듬기: 폰 스피커가 못 내는 120Hz 아래는 빼고, 자음을 살짝만 올리고, '스·츠' 소리는 살짝 줄임
VOICE_EQ = lambda f: 1.5 * np.exp(-(np.log2(f / 2600) / 0.9) ** 2) - 2.0 * np.exp(-(np.log2(f / 6500) / 0.5) ** 2) - 10 * np.log10(1 + (120 / f) ** 6)


def loud(x):
    y = fft_eq(x, KW) ** 2; w = min(len(y), int(.2 * SR)); c = np.cumsum(np.r_[0, y])
    return -0.691 + 10 * np.log10((c[w:] - c[:-w]).max() / w + 1e-12)


def compress(x, ratio=1.5, over=12):
    """작은 소리와 큰 소리 차이를 줄임 (말끝이 작아져 안 들리는 것 방지). 숨소리·여운은 키우지 않음"""
    n = SR // 200; e = np.sqrt(np.convolve(x ** 2, np.ones(n * 2) / (n * 2), 'same') + 1e-10)
    db = 20 * np.log10(e); thr = db.max() - over
    g = -np.maximum(0, db - thr) * (1 - 1 / ratio); k = np.hanning(n * 4)
    g = np.convolve(np.pad(g, n * 2, 'edge'), k / k.sum(), 'same')[n * 2:-n * 2]
    return x * 10 ** (g / 20)


def limit(x):
    """미리 보고 누르는 리미터: 최대치를 넘는 순간만 부드럽게 낮춤"""
    n = SR // 500; need = np.minimum(1, CEIL / np.maximum(np.abs(x), 1e-9))
    p = np.pad(need, n, constant_values=1.0); m = np.lib.stride_tricks.sliding_window_view(p, 2 * n + 1).min(1)
    k = np.hanning(2 * n + 1); g = np.convolve(np.pad(m, n, 'edge'), k / k.sum(), 'valid')
    return np.clip(x * np.minimum(g, 1), -CEIL, CEIL)


def master(x, target=TARGET):
    x = compress(fft_eq(np.asarray(x, dtype=float), VOICE_EQ)); y, gain = x, 0.0
    for _ in range(8):
        y = limit(x * 10 ** (gain / 20)); d = target - loud(y)
        if abs(d) < 0.1:
            break
        gain += d
    f = min(len(y) // 4, int(.004 * SR)); y[:f] *= np.linspace(0, 1, f); y[-f:] *= np.linspace(1, 0, f)
    return y


# ---------- 묶기 ----------
def choose(cache, vid, us, ntake=2):
    """{말: 소리}, {묶음: [[마디 소리…], …]}"""
    d = os.path.join(cache, vid); sc = json.load(open(f'{d}/score.json')); clips, seqs, frag = {}, {}, {}
    mid = float(np.median([v['p'][0] for v in sc.values() if v['p'] and v['s'] >= .9]))  # 이 목소리의 보통 높이

    def cost(v):  # 작을수록 좋음: 틀린 발음 · 소음 속에서 안 들림 · 말끝을 끎 · 높이가 튐(특히 "2회") · 밋밋함
        sec = [(b - a) / 100 / (.16 + .14 * syl(spoken(w))) for (a, b), w in zip(v['seg'], us[v['n']]['parts'])]; hz, rng = v['p'] or (mid * 1.3, 0)
        up = 12 * np.log2(hz / mid)
        return (1 - v['s']) * 3 + (1 - v['c']) * .3 + float(np.mean([max(0, q - 1) for q in sec])) * .8 + max(0, abs(up) - 1) * .1 + max(0, 3 - rng) * .05 + (max(0, up) * .1 if re.fullmatch(r'w:\d+회', v['n']) else 0)
    for n, u in us.items():
        c = sorted((cost(v), k) for k, v in sc.items() if v['n'] == n and v['seg'])
        if not c or sc[c[0][1]]['s'] < .5:
            print('  쓸 녹음 없음:', n); continue
        good = [k for s, k in c if sc[k]['s'] >= .9 and s <= c[0][0] + .25][:ntake if u['seq'] else 1] or [c[0][1]]
        takes = []
        for k in good:
            x, seg = np.load(f'{d}/{k}.npy'), sc[k]['seg']
            takes.append([trim(x, a, b, seg[i + 1][0] if i + 1 < len(seg) else None) for i, (a, b) in enumerate(seg)])
        if u['seq']:
            seqs[u['seq']] = takes
            for w, y in zip(u['parts'], takes[0]):
                frag.setdefault(w, []).append((c[0][0], len(y), y))
        else:
            clips.update(zip(u['parts'], takes[0]))
    for w, ys in frag.items():  # 묶음에만 나온 말(내려·올려…)은 가장 정확한 묶음에서 한 마디를 가져와 따로도 둠
        if w not in clips:
            m = np.median([q[1] for q in ys]); clips[w] = min(ys, key=lambda t: (t[0], abs(t[1] - m)))[2]
    return clips, seqs


def pack(vid, clips, seqs):
    """소리들 → mp3 하나 + 위치표"""
    sil = lambda sec: np.zeros(int(sec * SR))
    mark = np.array([0.36 if (i // 12) % 2 else -0.36 for i in range(int(0.02 * SR))])
    out = [sil(MARK_AT), mark, sil(0.3)]; at = [sum(map(len, out))]

    def put(y):
        r = [round(at[0] / SR, 4), round(len(y) / SR, 4)]; out.extend([y, sil(GAP)]); at[0] += len(y) + int(GAP * SR)
        return r
    pos = {p: put(master(x, TARGET - (2 if re.fullmatch(r'\d+회', p) else 0))) for p, x in sorted(clips.items())}  # 회차는 동작 말보다 살짝 작게
    sq = {k: [[put(master(y)) for y in t] for t in ts] for k, ts in sorted(seqs.items())}
    pcm = np.concatenate(out).astype(np.float32); tmp = os.path.join(OUT, vid + '.mp3')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-codec:a', 'libmp3lame', '-b:a', '64k', tmp], input=pcm.tobytes(), check=True)
    name = f"{vid}-{hashlib.sha1(open(tmp, 'rb').read()).hexdigest()[:8]}.mp3"; os.rename(tmp, os.path.join(OUT, name))
    return {'label': VOICES[vid][0], 'desc': VOICES[vid][1], 'file': name, 'mark': MARK_AT, 'clips': pos, 'seqs': sq}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cache', required=True); ap.add_argument('--words', required=True); ap.add_argument('--tts'); ap.add_argument('--asr')
    ap.add_argument('--record'); ap.add_argument('--takes', default='0,1'); ap.add_argument('--only', help='이 이름들만 (JSON)'); ap.add_argument('--batch', type=int, default=12); ap.add_argument('--threads', type=int, default=os.cpu_count())
    ap.add_argument('--check'); ap.add_argument('--want', type=float, default=.93); ap.add_argument('--pack')
    a = ap.parse_args(); a.only = json.loads(a.only) if a.only else None; us = units(json.load(open(a.words)))
    if a.record:
        record(a, us)
    if a.check:
        check(a, us)
    if a.pack:
        voices = {vid: pack(vid, *choose(a.cache, vid, us)) for vid in a.pack.split(',')}
        json.dump({'voices': voices}, open(os.path.join(OUT, 'index.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
        keep = {v['file'] for v in voices.values()}
        for f in os.listdir(OUT):  # 옛 녹음은 지움
            if f.endswith('.mp3') and f not in keep:
                os.remove(os.path.join(OUT, f))


if __name__ == '__main__':
    main()
