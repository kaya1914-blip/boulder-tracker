'use strict';
/* 음성 안내
   ① 고품질 녹음 음성: 앱에서 쓰는 말을 신경망 음성으로 미리 녹음해 voice/ 폴더에 한 파일로 묶어 둡니다.
      한 회 동작(내려·둘·셋·멈춤·올려)과 3-2-1은 한 호흡으로 이어 말한 녹음(seqs)에서 박자마다 한 마디씩 틀고,
      안내는 문장 단위로 녹음한 것(clips)을 씁니다. 말이 나오기까지 지연이 거의 없어 템포 박자가 정확합니다.
   ② 폰 음성: 내 폰에 설치된 한국어 음성 중 고른 것으로 읽습니다 (아이폰 '유나(프리미엄)' 등).
   두 음성이 섞이면 목소리와 크기가 왔다 갔다 하므로, ①을 고르면 묶음을 준비하는 동안 기다렸다가 ①로 말합니다.
   ②로 넘어가는 건 묶음을 받지 못했거나(오프라인 첫 실행) 문장 전체가 묶음에 없을 때뿐입니다.
   녹음 묶음은 tools/make_voice_local.py로 만듭니다 (말 목록은 voiceVocab() · voiceSeqs()). */

const VOICE_DIR = 'voice/';
const VC = { manifest: null, loading: null, bytes: {}, ready: {}, decoding: {}, playing: [], until: 0, wait: null, slow: 0, stuck: 0, fallback: false };
const VOICE_HOLD = 3000; // 녹음 음성을 이만큼(ms) 기다려도 준비가 안 되면 그 운동은 폰 음성으로 (신호가 약한 암장에서 조용해지지 않게)

// ---------- 녹음 묶음 불러오기 ----------
function loadVoicePack() {
  if (!VC.loading) {
    VC.loading = fetch(VOICE_DIR + 'index.json', { cache: 'no-cache' })
      .then(r => (r.ok ? r.json() : null))
      .then(m => { VC.manifest = m && m.voices ? m : null; })
      .catch(() => { VC.manifest = null; })
      .then(() => { VC.loaded = true; if (!VC.manifest) { VC.loading = null; flushWait(); } });
  }
  return VC.loading;
}
const clipVoices = () => (VC.manifest ? Object.entries(VC.manifest.voices) : []);
function curClipVoice() {
  const t = T(), vs = VC.manifest && VC.manifest.voices;
  if (!vs) return null;
  return vs[t.clipVoice] ? t.clipVoice : Object.keys(vs)[0] || null;
}
// 파일 받기 (앱이 한가할 때 미리). 파일 이름에 내용 지문이 들어 있어, 위치표와 다른 녹음이 섞이지 않음
function fetchVoice(id) {
  if (!VC.bytes[id]) {
    VC.bytes[id] = fetch(VOICE_DIR + VC.manifest.voices[id].file)
      .then(r => { if (!r.ok) throw new Error('voice file'); return r.arrayBuffer(); })
      .catch(e => { delete VC.bytes[id]; throw e; });
  }
  return VC.bytes[id];
}
// 녹음의 원래 표본율(24kHz)로 풀기: 폰의 48kHz로 풀면 음질은 같은데 메모리만 두 배. 안 되는 폰은 원래 방식으로
const VOICE_RATE = 24000;
function decodeVoice(ab) {
  const dec = (cx, d) => new Promise((res, rej) => { const p = cx.decodeAudioData(d, res, rej); if (p && p.catch) p.catch(rej); }); // 예전 사파리는 콜백 방식만 됨
  const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  try { if (OC) return dec(new OC(1, 1, VOICE_RATE), ab.slice(0)).catch(() => dec(actx, ab)); } catch (e) { /* 이 표본율을 못 씀 */ }
  return dec(actx, ab);
}
// 소리 엔진(actx)이 생긴 뒤에 고른 목소리 파일을 받아 풀어 둠 (타이머 시작·미리 듣기 때)
function prepareVoice() {
  return loadVoicePack().then(() => {
    const id = curClipVoice();
    if (!id || !actx || VC.ready[id] || VC.decoding[id]) return VC.decoding[id];
    const v = VC.manifest.voices[id];
    VC.decoding[id] = fetchVoice(id)
      .then(decodeVoice)
      .then(b => {
        // mp3는 앞에 미세한 지연이 붙고 그 크기가 브라우저마다 달라서, 파일 맨 앞 기준 신호를 찾아 모든 조각 위치를 보정
        const d = b.getChannelData(0), lim = Math.min(d.length, Math.round(b.sampleRate * 1.5));
        let k = 0;
        while (k < lim && Math.abs(d[k]) < 0.15) k++;
        v.delta = k < lim ? Math.max(-0.2, Math.min(0.2, k / b.sampleRate - (v.mark || 0))) : 0;
        VC.ready = { [id]: b }; // 풀어 둔 소리는 하나에 약 50MB → 고른 목소리 하나만 남김
        VC.slow = 0;
      })
      .catch(() => { VC.ready[id] = null; VC.failed = Date.now(); })
      .finally(() => { delete VC.decoding[id]; delete VC.bytes[id]; flushWait(); });
    return VC.decoding[id];
  });
}
const clipActive = () => T().voiceMode !== 'device' && !!VC.ready[curClipVoice()];

// ---------- 문장 → 녹음 조각 ----------
// 가장 긴 조각부터 맞춰 봄. 조각 뒤는 문장 끝·공백·문장부호여야 함 ('1회'가 '10회'의 앞부분으로 잘못 맞지 않게).
// 마침표 뒤는 0.25초, 쉼표 뒤는 0.15초, 띄어쓰기는 0.06초 쉼.
// loose: 묶음에 없는 낱말은 건너뛰고 아는 말만 (사용자가 고친 운동 이름 등)
function clipTokens(text, v, loose) {
  const keys = v._sorted || (v._sorted = Object.keys(v.clips).sort((a, b) => b.length - a.length));
  const out = [];
  let s = String(text).trim(), gap = 0;
  while (s) {
    const m = s.match(/^[\s.,!?~]+/);
    if (m) { gap = /[.!?]/.test(m[0]) ? 0.25 : /,/.test(m[0]) ? 0.15 : 0.06; s = s.slice(m[0].length); if (!s) break; }
    const k = keys.find(x => s.startsWith(x) && (s.length === x.length || /[\s.,!?~]/.test(s[x.length])));
    if (!k) { if (!loose) return null; s = s.replace(/^[^\s.,!?~]+/, ''); continue; }
    // "1분 30초"처럼 숫자+단위가 이어지면 한 덩어리로 들리게 간격을 좁힘
    const unit = /^\d+(분|초)$/, prev = out.length && out[out.length - 1].key;
    if (prev && unit.test(prev) && unit.test(k) && gap < 0.1) gap = 0.015;
    out.push({ key: k, gap: out.length ? gap : 0 });
    s = s.slice(k.length); gap = 0;
  }
  return out.length ? out : null;
}
function stopClips() {
  const now = actx ? actx.currentTime : 0;
  VC.playing.forEach(({ src, eg, st }) => { // 뚝 끊기지 않게 0.02초 동안 줄이며 멈춤
    try {
      if (st <= now) { eg.gain.cancelScheduledValues(now); eg.gain.setTargetAtTime(0.0001, now, 0.006); src.stop(now + 0.03); } else src.stop();
    } catch (e) { /* 이미 끝남 */ }
  });
  VC.playing = []; VC.until = 0; dropWait();
}
function dropWait() { VC.wait = null; clearTimeout(VC.waitT); }
const voiceUntil = () => VC.until;
// 준비하는 동안 밀린 말 한 마디: 준비되면 말함. 박자에 맞춘 말(tight)은 늦으면 틀리므로 버림
function flushWait() {
  const w = VC.wait; dropWait();
  if (w) say(w.text, w.opt);
}
// key: 'slow' 파일을 받는 중 · 'stuck' 소리 엔진이 멈춤. 기다림이 길어지면 'none'(폰 음성)
function holdSay(text, opt, key, max) {
  const now = Date.now();
  if (!VC[key]) VC[key] = now;
  const left = max - (now - VC[key]);
  if (left <= 0) { if (key === 'slow') VC.fallback = true; dropWait(); return 'none'; } // 새 말이 나가므로 밀린 말은 버림
  if (!opt.tight) { dropWait(); VC.wait = { text, opt }; VC.waitT = setTimeout(flushWait, left + 30); }
  return 'wait';
}
// 녹음 음성으로 말하기. 'ok' 말함 · 'wait' 준비 중 · 'none' 못 함(→ 폰 음성)
function clipSay(text, opt = {}) {
  const id = curClipVoice();
  if (VC.manifest === null && !VC.loaded) return holdSay(text, opt, 'slow', VOICE_HOLD);
  if (!id || !actx) return 'none';
  const buf = VC.ready[id];
  if (!buf) {
    if (VC.failed && Date.now() - VC.failed < 30000) { VC.fallback = true; return 'none'; } // 방금 못 받음 (오프라인)
    prepareVoice();
    return holdSay(text, opt, 'slow', VOICE_HOLD);
  }
  if (VC.fallback && RUN.on && !RUN.done) return 'none'; // 폰 음성으로 시작한 운동은 끝까지 폰 음성 (중간에 목소리가 바뀌지 않게)
  if (actx.state !== 'running') { // 아이폰: 전화·잠금 뒤 멈춘 소리 엔진을 다시 켜고 말함
    actx.resume().then(() => { if (actx.state === 'running') { VC.stuck = 0; flushWait(); } }).catch(() => {});
    return holdSay(text, opt, 'stuck', 1500);
  }
  VC.stuck = 0;
  const v = VC.manifest.voices[id];
  const takes = opt.seq && v.seqs && v.seqs[opt.seq.key], one = takes && takes[(opt.seq.take || 0) % takes.length][opt.seq.i];
  const toks = one ? [{ clip: one, gap: 0 }] : clipTokens(text, v) || (opt.alt && clipTokens(opt.alt, v)) || clipTokens(text, v, true);
  if (!toks) return 'none';
  try { if ('speechSynthesis' in window && speechSynthesis.speaking) speechSynthesis.cancel(); } catch (e) { /* 미지원 */ }
  // 앞말이 거의 끝났으면 자르지 않고 바로 이어서, 많이 남았으면 부드럽게 끊고 새로 말함
  const now = actx.currentTime, tail = VC.until - now;
  if (opt.soft && tail > 0.55) { tone('tick'); return 'ok'; } // 3-2-1이 긴 안내와 겹치면 안내를 자르지 않고 신호음만 (조금 겹치면 안내가 끝나자마자 말함)
  let at = now + 0.005 + (opt.delay || 0);
  // 녹음 끝의 0.15초는 소리가 사라지는 여운이라 다음 말과 겹쳐도 됨 → 박자에 늦지 않고, 여운도 잘리지 않음
  if (tail > 0 && opt.tight && tail < (opt.soft ? 0.56 : 0.35)) { at = Math.max(at, VC.until - 0.15); VC.playing = VC.playing.filter(x => x.en > now); } else stopClips();
  const out = audioBus();
  toks.forEach(({ key, clip, gap }) => {
    const [st, du] = clip || v.clips[key];
    at += gap;
    // 조각마다 아주 짧게 들어가고 빠짐 (딸깍 소리 방지). 크기는 녹음 묶음에서 이미 똑같이 맞춰 둠
    const eg = actx.createGain(), fout = Math.min(du / 4, 0.02);
    eg.gain.setValueAtTime(0.0001, at);
    eg.gain.linearRampToValueAtTime(1, at + 0.006);
    eg.gain.setValueAtTime(1, at + du - fout);
    eg.gain.linearRampToValueAtTime(0.0001, at + du);
    eg.connect(out);
    const src = actx.createBufferSource();
    src.buffer = buf; src.connect(eg); src.start(at, Math.max(0, st + (v.delta || 0)), du);
    VC.playing.push({ src, eg, st: at, en: at + du });
    at += du;
  });
  VC.until = at;
  return 'ok';
}

// ---------- 폰 음성 ----------
function koVoices() { try { return speechSynthesis.getVoices().filter(v => /^ko/i.test(v.lang)); } catch (e) { return []; } }
// 품질이 좋은 음성을 먼저: 프리미엄 > 향상됨 > 신경망·온라인 음성 > 기기 내장
const voiceScore = v => (/premium|프리미엄/i.test(v.name) ? 30 : 0) + (/enhanced|향상/i.test(v.name) ? 20 : 0) + (/neural|natural|online|google|samsung|wavenet/i.test(v.name) ? 10 : 0) + (v.localService ? 1 : 0);
const voiceTag = v => (/premium|프리미엄/i.test(v.name) ? '프리미엄' : /enhanced|향상/i.test(v.name) ? '향상됨' : /neural|natural|online|google|samsung|wavenet/i.test(v.name) ? '고품질' : '기본');
function deviceVoice() {
  const vs = koVoices(), want = T().deviceVoice;
  return (want && vs.find(v => v.voiceURI === want)) || vs.slice().sort((a, b) => voiceScore(b) - voiceScore(a))[0] || null;
}
if ('speechSynthesis' in window) {
  try { speechSynthesis.addEventListener('voiceschanged', () => { if (ui.tab === 'timer' && !(RUN && RUN.on)) render(); }); } catch (e) { /* 미지원 */ }
}

// ---------- 녹음할 말 목록 (tools/make_voice_local.py가 읽어 감) ----------
// 타이머가 실제로 말하는 문장을 이 조각들로 나눌 수 있어야 녹음 음성으로 나옵니다. 새 운동·문장을 넣으면 여기도 함께.
const VOICE_PHRASES = [
  '준비', '준비하세요', '왼쪽부터 준비하세요', '시작', '매달려', '마지막', '휴식', '10초 남았어요', '절반 지났어요', '일시정지', '완료. 수고했어요', '휴식 끝. 다시 시작하세요',
  '세션 완료. 수고했어요', '반대쪽', '전환', '잘했어요', '다음 운동은', '끝나면 완료를 눌러 주세요', '다음이 마지막 세트예요', '다음이 마지막 라운드예요', '세트', '라운드', '끝',
];
// 말로 읽는 시간: 90초 → "1분 30초" (화면의 1:30과 달리)
function durSpeak(sec) {
  sec = Math.round(sec);
  const m = Math.floor(sec / 60), s = sec % 60;
  return [m ? m + '분' : '', s ? s + '초' : ''].filter(Boolean).join(' ') || '0초';
}
// 다음 운동 이름을 말할 때: 괄호(덤벨 무게 등)는 빼고
const speakName = n => String(n || '').replace(/\s*\(.*?\)/g, '').replace(/\s*\{kg\}/g, '').replace(/\s+/g, ' ').trim();
function voiceVocab() {
  const v = new Set(VOICE_PHRASES);
  KCOUNT.forEach(w => v.add(w));
  for (let i = 1; i <= 30; i++) v.add(i + '회');
  for (let i = 1; i <= 10; i++) { v.add(i + '세트'); v.add(i + '세트 끝'); v.add(i + '라운드 끝'); }
  // 쉬는 시간은 통째로 (이어 붙인 티가 가장 많이 나던 말). 목록에 없는 시간만 "휴식"+"1분"+"10초"로 이어 말함
  [10, 15, 20, 30, 40, 45, 50].concat(Array.from({ length: 17 }, (_, i) => 60 + i * 15), [360]).forEach(s => v.add('휴식 ' + durSpeak(s)));
  for (let i = 1; i <= 15; i++) v.add(i + '분');
  [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55].forEach(i => v.add(i + '초'));
  Object.values(SPOKEN).forEach(w => v.add(w));
  ['Y', 'T', 'W', '왼쪽', '오른쪽'].forEach(w => v.add(w));
  // 계획 안의 모든 템포 구간 이름·운동 이름·단계 제목
  const walk = o => {
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o.tempo)) o.tempo.forEach(([l]) => v.add(spoken(l)));
    if (typeof o.n === 'string') v.add(speakName(o.n));
    if (typeof o.t === 'string' && !/\{/.test(o.t)) v.add(o.t.replace(/\s*\d+(?:~\d+)?\s*분.*$/, '').trim()); // 단계 제목 (연속 진행의 "다음은 …")
    Object.values(o).forEach(walk);
  };
  walk([PLAN.steps, PLAN.variants, PLAN.levelVariants, PLAN.equipAlt, PLAN.equipPlus]);
  // 등급별 처방에서 오는 단계 이름 (집 C의 행보드·록오프 등)
  PLAN.tiers.concat(PLAN.levels).forEach(t => {
    if (t.lock) v.add(speakName(t.lock.t));
    if (t.hangT) v.add(t.hangT.replace(/\s*\d+(?:~\d+)?\s*분.*$/, '').trim());
  });
  v.add('행보드');
  v.delete('');
  return [...v].sort();
}

// 한 호흡으로 이어 녹음할 묶음: 모든 운동의 한 회 (초까지 셈 · 동작만) + 3-2-1
function voiceSeqs() {
  const v = new Set(['셋|둘|하나', '셋|둘|하나|시작', '셋|둘|하나|매달려']);
  const walk = o => {
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o.tempo)) [false, true].forEach(m => v.add(repWords(o.tempo, m).join('|')));
    Object.values(o).forEach(walk);
  };
  walk(PLAN);
  return [...v].filter(k => k.includes('|')).sort();
}

// ---------- 설정 화면 (타이머 탭 · 알림 카드 안) ----------
function voiceSettings() {
  const t = T(), mode = t.voiceMode === 'device' ? 'device' : 'clip';
  const seg = (k, opts, cur) => `<div class="seg theme-seg">${opts.map(([v, l]) => `<button class="${cur === v ? 'on' : ''}" data-act="t-set" data-k="${k}" data-v="${v}" aria-pressed="${cur === v}">${l}</button>`).join('')}</div>`;
  let body = '';
  if (mode === 'clip') {
    const vs = clipVoices();
    body = vs.length
      ? `${vs.length > 1 ? seg('clipVoice', vs.map(([id, v]) => [id, v.label]), curClipVoice()).replace('theme-seg', 'theme-seg pick') : ''}<p class="hint">${esc((VC.manifest.voices[curClipVoice()] || {}).desc || '')} · 녹음 음성은 폰 무음 스위치와 상관없이 미디어 음량으로 나옵니다.</p>`
      : '<p class="hint">녹음 음성 파일이 아직 없어 폰 음성으로 안내합니다.</p>';
  } else {
    const vs = koVoices().sort((a, b) => voiceScore(b) - voiceScore(a)), cur = deviceVoice();
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    body = vs.length
      ? `<label class="field"><span>내 폰의 한국어 음성</span><select data-field="t:voice">${vs.map(v => `<option value="${esc(v.voiceURI)}" ${cur && cur.voiceURI === v.voiceURI ? 'selected' : ''}>${esc(v.name)} · ${voiceTag(v)}</option>`).join('')}</select></label>`
      : '<p class="hint">이 브라우저에서 한국어 음성을 찾지 못했습니다.</p>';
    body += `<h3 class="h3">말 속도</h3>${seg('voiceRate', [['1', '보통'], ['1.1', '조금 빠르게'], ['1.25', '빠르게']], String(t.voiceRate))}
      <p class="hint">${ios ? '<b>아이폰에서 더 좋은 음성 받기:</b> 설정 → 손쉬운 사용 → 읽기 및 말하기 → 음성 → 한국어 → <b>유나(프리미엄)</b> 또는 (향상됨)을 내려받은 뒤 여기서 고르세요.' : '<b>갤럭시에서 더 좋은 음성 받기:</b> 설정 → 일반 → 글자 읽어주기(TTS) → 기본 엔진에서 Google 또는 삼성 → 한국어 음성 데이터 설치(고품질) 후 여기서 고르세요.'}</p>`;
  }
  return `<h3 class="h3">음성</h3>${seg('voiceMode', [['clip', '고품질 녹음 음성'], ['device', '폰 음성']], mode)}${body}
    <button class="sa-btn" data-act="t-vtest">${ic('play', 'fill')}음성 미리 듣기</button>`;
}
function voiceTest(text) {
  unlockAudio();
  if (!T().voice) return chime(); // 음성 안내를 껐으면 알림음으로 크기 확인
  VC.fallback = false;
  const go = () => say(text || `${LINE.prep({ title: '발 올린 푸시업' })}. 셋. 둘. 하나. 내려. 둘. 셋. 멈춤. 올려. 2회. ${LINE.chainRest(90, '풀업')}`);
  if (T().voiceMode === 'device') return go();
  go(); // 아직 준비 중이면 준비되는 대로 말함
}

// 목소리 목록은 바로, 음성 파일은 앱이 한가할 때 미리 받아 둠 (타이머 첫마디부터 같은 목소리로 나오게)
loadVoicePack();
if (!window.BT_TEST) document.addEventListener('DOMContentLoaded', () => setTimeout(() => {
  if (T().voiceMode === 'device' || !T().voice || (navigator.connection && navigator.connection.saveData)) return;
  // 서비스 워커가 맡은 뒤에 받아야 저장돼서, 다음에 오프라인에서도 나옴 (처음 설치할 때 15초까지 기다림)
  const sw = navigator.serviceWorker;
  const ready = !sw || sw.controller ? Promise.resolve() : Promise.race([new Promise(r => sw.addEventListener('controllerchange', r, { once: true })), new Promise(r => setTimeout(r, 15000))]);
  Promise.all([loadVoicePack(), ready]).then(() => { const id = curClipVoice(); if (id && !VC.ready[id] && !VC.decoding[id]) fetchVoice(id).catch(() => {}); });
}, 1500));
