#!/usr/bin/env python3
"""고품질 음성 묶음 만들기 — API 키·호출 한도 없이 이 컴퓨터에서 (voice/index.json + voice/<id>.mp3)

앱이 말하는 모든 조각(voice.js의 voiceVocab())을 Supertonic 3(한국어 지원 오픈 TTS, 44.1kHz)로 녹음하고,
음성 인식(SenseVoice)으로 받아 적어 발음이 맞는지 채점해 가장 잘 나온 것을 고른 뒤, 조각마다 들리는 크기를 똑같이 맞춥니다.

준비 (처음 한 번):
  pip install sherpa-onnx numpy          · ffmpeg · node + playwright (말 목록을 읽을 때)
  https://github.com/k2-fsa/sherpa-onnx/releases 의 tts-models / asr-models에서 받아 압축 풀기
    sherpa-onnx-supertonic-3-tts-int8-2026-05-11 · sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17
쓰기:
  python3 tools/make_voice_local.py --tts <폴더> --asr <폴더> --cache <폴더> --record w1 --part 0/4   # 녹음 (나눠서 동시에)
  python3 tools/make_voice_local.py --cache <폴더> --pack w1,w2,n1                                     # 묶기
"""
import argparse, hashlib, json, os, re, subprocess, sys
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'voice')
SR = 44100
VOICES = {  # id: (Supertonic 화자 번호, 이름, 설명, 말 빠르기)
    'w1': (3, '여성 · 또렷', '또렷하고 자신 있는 여성 코치 목소리', 1.0),
    'w2': (1, '여성 · 밝음', '높고 밝은 여성 코치 목소리', 1.0),
    'n1': (5, '남성 · 활기', '활기찬 남성 코치 목소리', 1.0),
}
MARK_AT, GAP = 0.30, 0.16

SINO = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구']
NATIVE = ['', '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열']
SAY = {'Y': '와이', 'T': '티', 'W': '더블유', 'V업': '브이 업', '엎드려 Y·T·W 레이즈': '엎드려 와이 티 더블유 레이즈'}


def sino(n):
    t, o = divmod(n, 10)
    return ('' if not t else '십' if t == 1 else SINO[t] + '십') + SINO[o]


def spoken(p):
    if p in SAY:
        return SAY[p]
    p = re.sub(r'(\d+)세트', lambda m: NATIVE[int(m[1])] + ' 세트', p)
    p = re.sub(r'(\d+)(분|초|회)', lambda m: sino(int(m[1])) + ' ' + m[2], p)
    return p.replace('·', ' ')


def jamo(s):
    out = []
    for c in re.sub(r'[^가-힣]', '', s):
        k = ord(c) - 0xAC00
        out += [k // 588, 100 + k % 588 // 28] + ([200 + k % 28] if k % 28 else [])
    return out


def similar(a, b):
    """자모 단위로 얼마나 같은지 0~1"""
    a, b = jamo(a), jamo(b)
    if not a:
        return 0.0
    d = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        prev, d[0] = d[0], i
        for j, y in enumerate(b, 1):
            prev, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, prev + (x != y))
    return max(0.0, 1 - d[-1] / max(len(a), len(b)))


def load_tts(d):
    import sherpa_onnx as so
    f = lambda n: os.path.join(d, n)
    m = so.OfflineTtsSupertonicModelConfig(duration_predictor=f('duration_predictor.int8.onnx'), text_encoder=f('text_encoder.int8.onnx'),
                                           vector_estimator=f('vector_estimator.int8.onnx'), vocoder=f('vocoder.int8.onnx'), tts_json=f('tts.json'),
                                           unicode_indexer=f('unicode_indexer.bin'), voice_style=f('voice.bin'))
    t = so.OfflineTts(so.OfflineTtsConfig(model=so.OfflineTtsModelConfig(supertonic=m, num_threads=1)))

    def gen(text, sid, speed, steps):
        g = so.GenerationConfig(); g.sid = sid; g.speed = speed; g.num_steps = steps; g.extra = {'lang': 'ko'}
        return np.asarray(t.generate(text, g).samples, dtype=np.float32)
    return gen


def load_asr(d):
    import sherpa_onnx as so
    r = so.OfflineRecognizer.from_sense_voice(model=os.path.join(d, 'model.int8.onnx'), tokens=os.path.join(d, 'tokens.txt'), language='ko', use_itn=False, num_threads=1)

    def hear(x):
        s = r.create_stream(); pad = np.zeros(int(0.4 * SR), dtype=np.float32)
        s.accept_waveform(SR, np.concatenate([pad, x, pad])); r.decode_stream(s)
        return s.result.text
    return hear


def envelope(x, w=441):
    n = len(x) // w
    return np.sqrt((x[:n * w].reshape(n, w) ** 2).mean(1) + 1e-12)  # 10ms


def voiced(x):
    """말소리가 있는 구간들 [(시작, 끝)] (10ms 단위). 0.12초보다 짧은 틈은 한 덩어리"""
    e = envelope(x); on = e > e.max() * 0.03; seg = []
    for i, v in enumerate(on):
        if v:
            if seg and i - seg[-1][1] <= 12:
                seg[-1][1] = i + 1
            else:
                seg.append([i, i + 1])
    return [s for s in seg if s[1] - s[0] >= 6]


def cut(x, a, b):
    return x[max(0, a * 441 - 660): min(len(x), b * 441 + 1100)]


def tidy(h):
    """받아 적은 글의 표기 차이(숫자·외래어)를 맞춤"""
    h = re.sub(r'\d+', lambda m: sino(int(m[0])) if int(m[0]) < 100 else m[0], h)
    for a, b in (('푸쉬', '푸시'), ('업', '업'), ('쉬', '시'), ('렛', '레그')):
        h = h.replace(a, b)
    return h


def score(phrase, h):
    """말할 글과 받아 적은 글의 비슷한 정도. 숫자로 받아 적은 것("여덟"→"8")도 맞은 것으로 봄"""
    t = spoken(phrase); native = lambda m: NATIVE_ALL.get(int(m[0]), m[0])
    cand = [tidy(h), re.sub(r'\d+', native, h)]
    if h.strip(' .').lower() == phrase.lower():
        return 1.0
    # 소리 나는 대로 적은 것도 맞은 것으로
    want = [t] + [t.replace(a, b) for a, b in (('록오프', '로고프'), ('풀업', '푸럽'), ('네 세트', '내 세트'), ('풀오버', '푸로버'), ('열셋', '열쎗')) if a in t]
    return max(similar(w, c) for w in want for c in cand)


NATIVE_ALL = {i: ('' if i < 10 else '열') + NATIVE1 for i, NATIVE1 in
              ((n, ['', '하나', '둘', '셋', '넷', '다섯', '여섯', '일곱', '여덟', '아홉'][n % 10]) for n in range(1, 20))}
# 붙여 쓰면 어색하게 읽는 말
ALT = {'왼다리': '왼 다리', '오른다리': '오른 다리', '맥스행': '맥스 행', '데드행': '데드 행', '풀업': '풀 업', '플랭크': '플랭크'}


def record(gen, hear, sid, speed, phrase, tries=5):
    """여러 번(빠르기·문장부호·띄어쓰기를 바꿔 가며) 읽혀 가장 정확한 것을 고름. 첫소리가 잘리거나 너무 길게 늘어진 것은 감점"""
    t = spoken(phrase); n = len(re.sub(r'\s', '', t))
    t2 = t
    for a, b in ALT.items():
        t2 = t2.replace(a, b)
    plan = [(t, '.', 1), (t2, '.', 0.95), (t, '!', 1), (t2, '!', 0.9), (t, '', 0.92), (t2, ',', 1), (t, '.', 0.85)][:tries]
    best = (-1, None, '')
    for k, (txt, end, sp) in enumerate(plan):
        x = gen(txt + end, sid, speed * sp, 8 + k)
        seg = voiced(x)
        if not seg:
            continue
        clip = cut(x, seg[0][0], seg[-1][1]); h = hear(clip); sc = score(phrase, h)
        sec = len(clip) / SR
        if sec < 0.2 or sec > 0.45 + 0.24 * n:
            sc -= 0.15
        if sc > best[0]:
            best = (sc, clip, h)
        if sc >= 0.95:
            break
    return best


# ---------- 크기 맞추기 ----------
TARGET = -9.0   # 조각마다 가장 크게 들리는 0.2초의 크기(귀 감도 보정, LUFS). 폰 스피커·헬스장 소음에서도 들리게 크게
CEIL = 0.89     # 최대치 -1dB


def fft_eq(x, curve):
    X = np.fft.rfft(x, len(x) + 4096); f = np.fft.rfftfreq(len(x) + 4096, 1 / SR)
    return np.fft.irfft(X * 10 ** (curve(np.maximum(f, 1)) / 20), len(x) + 4096)[:len(x)]


# 귀 감도(K-weighting 근사): 낮은 소리는 덜, 2kHz 위는 조금 더
KW = lambda f: 4 / (1 + (1500 / f) ** 2) - 10 * np.log10(1 + (38 / f) ** 4)
# 말소리 다듬기: 110Hz 아래 웅웅거림 제거, 폰 스피커가 잘 내는 2~5kHz를 살짝 올려 또렷하게
VOICE_EQ = lambda f: 3.0 * np.exp(-(np.log2(f / 3200) / 0.9) ** 2) - 10 * np.log10(1 + (110 / f) ** 6)


def loud(x):
    y = fft_eq(x, KW) ** 2; w = min(len(y), int(.2 * SR)); c = np.cumsum(np.r_[0, y])
    return -0.691 + 10 * np.log10((c[w:] - c[:-w]).max() / w + 1e-12)


def compress(x, ratio=3.0, over=14):
    """작은 소리와 큰 소리 차이를 줄임 (말끝이 작아져 안 들리는 것 방지)"""
    n = 221; e = np.sqrt(np.convolve(x ** 2, np.ones(n * 2) / (n * 2), 'same') + 1e-10)
    db = 20 * np.log10(e); thr = db.max() - over
    g = -np.maximum(0, db - thr) * (1 - 1 / ratio)
    k = np.hanning(n * 4); g = np.convolve(np.pad(g, n * 2, 'edge'), k / k.sum(), 'same')[n * 2:-n * 2]
    return x * 10 ** (g / 20)


def limit(x):
    """미리 보고 누르는 리미터: 최대치를 넘는 순간만 부드럽게 낮춤"""
    n = 88; need = np.minimum(1, CEIL / np.maximum(np.abs(x), 1e-9))
    p = np.pad(need, n, constant_values=1.0); m = np.lib.stride_tricks.sliding_window_view(p, 2 * n + 1).min(1)
    k = np.hanning(2 * n + 1); g = np.convolve(np.pad(m, n, 'edge'), k / k.sum(), 'valid')
    return np.clip(x * np.minimum(g, 1), -CEIL, CEIL)


def master(x):
    x = compress(fft_eq(np.asarray(x, dtype=float), VOICE_EQ)); y = x
    gain = 0.0
    for _ in range(8):
        y = limit(x * 10 ** (gain / 20)); d = TARGET - loud(y)
        if abs(d) < 0.1:
            break
        gain += d
    f = min(len(y) // 4, 220); y[:f] *= np.linspace(0, 1, f); y[-f:] *= np.linspace(1, 0, f)
    return y


def pack(vid, label, desc, clips):
    """{말: 소리} → mp3 하나 + 위치표"""
    sil = lambda sec: np.zeros(int(sec * SR))
    mark = np.array([0.36 if (i // 22) % 2 else -0.36 for i in range(int(0.02 * SR))])
    out = [sil(MARK_AT), mark, sil(0.3)]; at = sum(map(len, out)); pos = {}
    for p, x in clips.items():
        y = master(x); pos[p] = [round(at / SR, 4), round(len(y) / SR, 4)]
        out += [y, sil(GAP)]; at += len(y) + int(GAP * SR)
    pcm = np.concatenate(out).astype(np.float32)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-codec:a', 'libmp3lame', '-b:a', '96k',
                    os.path.join(OUT, vid + '.mp3')], input=pcm.tobytes(), check=True)
    return {'label': label, 'desc': desc, 'file': vid + '.mp3', 'mark': MARK_AT, 'clips': pos}


def remaster(man, vid, src_dir):
    """이미 있는 묶음의 조각을 꺼내 크기만 다시 맞춤"""
    v = man['voices'][vid]
    x = np.frombuffer(subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', os.path.join(src_dir, v['file']), '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-'],
                                     capture_output=True, check=True).stdout, dtype=np.float32)
    off = int(np.argmax(np.abs(x[:SR * 2]) > 0.15)) / SR - v['mark']
    return {p: x[int((st + off) * SR):int((st + off + du) * SR)] for p, (st, du) in v['clips'].items()}


def write_pack(cache, ids, old):
    man_fp = os.path.join(OUT, 'index.json'); prev = json.load(open(os.path.join(old, 'index.json'))) if old else {'voices': {}}
    voices = {}
    for vid in ids:
        if vid in VOICES:
            r = [json.load(open(os.path.join(cache, vid, f))) for f in sorted(os.listdir(os.path.join(cache, vid))) if f.endswith('.json')]
            fp = lambda p: os.path.join(cache, vid, hashlib.sha1(p.encode()).hexdigest()[:12] + '.npy')
            clips = {x['p']: np.load(fp(x['p'])) for x in sorted(r, key=lambda x: x['p']) if os.path.exists(fp(x['p']))}
            voices[vid] = pack(vid, VOICES[vid][1], VOICES[vid][2], clips)
        else:
            v = prev['voices'][vid]
            voices[vid] = pack(vid, '기존 음성', '예전부터 쓰던 차분한 여성 목소리 (크기만 새로 맞춤)', remaster(prev, vid, old))
    for vid, v in voices.items():  # 파일 이름에 내용 지문: 위치표와 다른 녹음이 섞이지 않게 하고, 바뀐 것만 새로 받게
        src = os.path.join(OUT, v['file']); h = hashlib.sha1(open(src, 'rb').read()).hexdigest()[:8]
        for f in os.listdir(OUT):
            if re.fullmatch(re.escape(vid) + r'-[0-9a-f]+\.mp3', f):
                os.remove(os.path.join(OUT, f))
        v['file'] = f'{vid}-{h}.mp3'; os.rename(src, os.path.join(OUT, v['file']))
    man = {'voices': voices}
    json.dump(man, open(man_fp, 'w'), ensure_ascii=False, separators=(',', ':'))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--tts'); ap.add_argument('--asr'); ap.add_argument('--cache', required=True)
    ap.add_argument('--record'); ap.add_argument('--part', default='0/1'); ap.add_argument('--words'); ap.add_argument('--retake', type=float, default=0, help='이 점수보다 낮은 녹음만 다시'); ap.add_argument('--pack'); ap.add_argument('--old', help='크기만 다시 맞출 예전 묶음이 있는 폴더')
    a = ap.parse_args()
    if a.record:
        words = json.load(open(a.words)); i, n = map(int, a.part.split('/'))
        gen, hear = load_tts(a.tts), load_asr(a.asr)
        for vid in a.record.split(','):
            sid, _, _, speed = VOICES[vid]; d = os.path.join(a.cache, vid); os.makedirs(d, exist_ok=True)
            for p in words[i::n]:
                fp = os.path.join(d, hashlib.sha1(p.encode()).hexdigest()[:12])
                old = json.load(open(fp + '.json')) if os.path.exists(fp + '.json') else None
                if old and score(p, old['heard']) >= a.retake:
                    continue
                sc, x, h = record(gen, hear, sid, speed, p, 7 if old else 5)
                if old and sc <= score(p, old['heard']):
                    continue
                if x is not None:
                    np.save(fp + '.npy', x)
                json.dump({'p': p, 'score': round(float(sc), 3), 'heard': h}, open(fp + '.json', 'w'), ensure_ascii=False)

    if a.pack:
        write_pack(a.cache, a.pack.split(','), a.old)


if __name__ == '__main__':
    main()
