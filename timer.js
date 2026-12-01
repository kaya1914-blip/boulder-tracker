'use strict';
/* 타이머: 행보드(매달리기/휴식 반복), 휴식 타이머, 인터벌. 세션 단계에서 바로 실행할 수도 있습니다. */

const LIMITS = { prep: [0, 60], work: [1, 180], rest: [0, 120], reps: [1, 20], sets: [1, 20], setRest: [0, 900] };
const STEP = { prep: 5, work: 1, rest: 1, reps: 1, sets: 1, setRest: 15 };

function T() {
  const t = state.timer;
  if (!t.mode) t.mode = 'hang';
  if (!t.hang) { t.hang = hangTodayCfg(todayStr()); t.hangPreset = 'today'; }
  if (!t.interval) { t.interval = Object.assign({}, PLAN.intervalPresets[0].cfg); t.intPreset = PLAN.intervalPresets[0].id; }
  if (!isNum(t.rest)) t.rest = 180;
  ['sound', 'voice', 'vibrate', 'flash'].forEach(k => { if (t[k] === undefined) t[k] = true; });
  if (!t.vol) t.vol = 'loud';
  if (!t.endAlert) t.endAlert = 'repeat';
  if (!t.voiceMode) t.voiceMode = 'clip';      // 'clip' 고품질 녹음 음성 · 'device' 폰 음성
  if (!isNum(t.voiceRate)) t.voiceRate = 1.1;   // 폰 음성 말 속도
  fixGrips(t.hang);
  return t;
}
function fixGrips(c) {
  const bd = board();
  const g = (c.grips || []).filter(x => bd.grips.includes(x));
  c.grips = Array.from({ length: c.sets }, (_, i) => g[i] || g[g.length - 1] || bd.def);
}
function board() {
  const id = state.timer.board;
  return PLAN.boards[id] || PLAN.boards.bm1000;
}
// 행보드 배치도: 홀드마다 깊이(mm)나 각도를 적고, sel(그립 이름 목록)에 든 홀드를 강조합니다. 점선 = 사용자 실측값.
function boardSvg(bd, sel, cls) {
  if (!bd || !bd.holds) return '';
  const [W, H] = bd.vb, on = new Set(sel || []);
  const wood = bd.shape === 'pill' ? `<rect class="bd-wood" x="0" y="0" width="${W}" height="${H}" rx="100" ry="110"/>` : `<rect class="bd-wood" x="0" y="0" width="${W}" height="${H}" rx="16"/>`;
  const holds = bd.holds.map(h => h.r.map(([x, y, w, hh]) => {
    const lab = h.deg ? h.deg + '°' : isNum(h.mm) ? String(h.mm) : (h.label || '');
    const fs = Math.round(Math.min(24, hh * 0.6, w * (lab.length > 2 ? 0.32 : 0.45)));
    return `<g class="bd-h${on.has(h.n) ? ' on' : ''}${h.src === 'user' ? ' est' : ''}${h.top ? ' top' : ''}"><rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="${h.top ? 6 : Math.min(w, hh) / 2}"/>${lab ? `<text x="${x + w / 2}" y="${y + hh / 2}" font-size="${fs}" text-anchor="middle" dominant-baseline="central">${lab}</text>` : ''}</g>`;
  }).join('')).join('');
  const label = `${bd.name} 홀드 배치${on.size ? ' · ' + [...on].join(', ') : ''}`;
  return `<svg class="bd-svg${cls ? ' ' + cls : ''}" viewBox="-4 -4 ${W + 8} ${H + 8}" role="img" aria-label="${esc(label)}">${wood}${holds}</svg>`;
}
// 세트별 그립을 "1~3세트 · 그립" 묶음으로
function gripGroups(grips) {
  const out = [];
  grips.forEach((g, i) => { const last = out[out.length - 1]; if (last && last.g === g && last.to === i) last.to = i + 1; else out.push({ g, from: i + 1, to: i + 1 }); });
  return out.map(x => `<li><span>${x.from === x.to ? x.from : x.from + '~' + x.to}세트</span>${esc(x.g)}</li>`).join('');
}
function hangTodayCfg(date, sets) {
  const h = hangFor(date), lvl = isNum(h.lvl) ? h.lvl : 0;
  const c = { kind: 'hang', title: '행보드 · 오늘 권장', prep: 10, work: tier().hangSeconds[lvl], rest: 0, reps: 1, sets: sets || tier().hangSets || 5, setRest: tier().hangRest || 150, load: h.skip ? '' : h.short, grips: [] };
  fixGrips(c);
  return c;
}

// ---------- 단계 만들기 ----------
// 템포 카운터: 한 회 = tempo 구간들(예: 내리기 3초 · 정지 1초 · 올리기 1초). 좌우(side)·묶음(parts: Y·T·W)을 차례로.
function buildTempo(c) {
  const ph = [{ t: 'prep', d: c.prep || 5, set: 1, rep: 1 }];
  const sides = c.side ? ['왼쪽', '오른쪽'] : [''], parts = c.parts && c.parts.length ? c.parts : [''];
  for (let s = 1; s <= c.sets; s++) {
    sides.forEach((sd, si) => {
      if (si > 0) ph.push({ t: 'rest', d: 8, set: s, rep: c.reps, note: '반대쪽', side: sd });
      parts.forEach((pt, pi) => {
        if (pi > 0) ph.push({ t: 'rest', d: 3, set: s, rep: c.reps, note: pt + ' 준비', part: pt, side: sd });
        for (let r = 1; r <= c.reps; r++) c.tempo.forEach(([lab, d], k) => ph.push({ t: 'work', d, set: s, rep: r, seg: k, lab, part: pt, side: sd }));
      });
    });
    if (s < c.sets && c.setRest) ph.push({ t: 'setrest', d: c.setRest, set: s, rep: c.reps });
  }
  return ph;
}
const KCOUNT = ['하나', '둘', '셋', '넷', '다섯', '여섯', '일곱', '여덟', '아홉', '열', '열하나', '열둘', '열셋', '열넷', '열다섯', '열여섯', '열일곱', '열여덟', '열아홉', '스물'];
const countWord = n => KCOUNT[n - 1] || String(n);
// 템포 음성: 구간이 시작될 때 짧은 말("내려"), 그 구간의 2초째부터는 "둘, 셋"으로 초를 셈. 회차 시작에는 "3회"를 붙임.
// 예) 푸시업 내리기 3초·정지 1초·올리기 1초 → "1회 내려 · 둘 · 셋 · 멈춤 · 올려 · 2회 내려 …"
const SPOKEN = {
  '내리기': '내려', '올리기': '올려', '올라가기': '올라가', '내려가기': '내려가', '일어서기': '일어나', '숙이기': '숙여', '들기': '들어',
  '정지': '멈춤', '다시 올라가기': '다시 올라가', '돌아오기': '돌아와', '당기기': '당겨', '풀기': '풀어', '어깨 내리기': '어깨 내려',
  '안쪽으로': '안쪽', '바깥으로': '바깥', '머리 위로': '위로', '엉덩이로': '아래로', '왼쪽 뻗기': '왼쪽', '오른쪽 뻗기': '오른쪽',
  '왼다리 뻗기': '왼다리', '오른다리 뻗기': '오른다리',
};
const spoken = l => SPOKEN[l] || l;
// 폰 음성은 실제로 나오기까지 0.1~0.3초 걸려서 그만큼 일찍 시작 (박자에 딱 맞게). 녹음 음성은 거의 바로 나옴
const speakLead = () => (typeof clipActive === 'function' && clipActive() ? 25 : 180);
function tempoCue(p, k) {
  if (!p || p.t !== 'work') return '';
  if (k > 0) return countWord(k + 1);
  const head = p.seg === 0 ? `${p.rep === 1 ? [p.part, p.side].filter(Boolean).join(' ') + ' ' : ''}${p.rep}회 ` : '';
  return (head + spoken(p.lab)).trim();
}
// 같은 말을 두 번 하지 않게: 단계 번호:초
function cueOnce(i, k) {
  const key = i + ':' + k;
  if (!RUN.cued || RUN.cued.has(key)) return;
  RUN.cued.add(key);
  say(tempoCue(RUN.phases[i], k), { rate: 1.25 });
}

function buildPhases(c) {
  const ph = [];
  if (c.kind === 'rest') { ph.push({ t: 'rest', d: c.work }); return ph; }
  if (c.kind === 'tempo') return buildTempo(c);
  if (c.prep) ph.push({ t: 'prep', d: c.prep, set: 1, rep: 1 });
  for (let s = 1; s <= c.sets; s++) {
    for (let r = 1; r <= c.reps; r++) {
      ph.push({ t: 'work', d: c.work, set: s, rep: r });
      if (r < c.reps && c.rest) ph.push({ t: 'rest', d: c.rest, set: s, rep: r });
    }
    if (s < c.sets && c.setRest) ph.push({ t: 'setrest', d: c.setRest, set: s, rep: c.reps });
  }
  return ph;
}
const totalSec = c => buildPhases(Object.assign({ kind: 'hang' }, c)).reduce((a, p) => a + p.d, 0);
function phaseName(p, c) {
  if (p.t === 'prep') return ['READY', '준비'];
  if (c.kind === 'tempo' && p.t === 'work') return ['TEMPO', p.lab];
  if (c.kind === 'tempo' && p.t === 'rest') return ['SWITCH', p.note || '전환'];
  if (p.t === 'work') return c.kind === 'hang' ? ['HANG', '매달리기'] : ['WORK', c.workLabel || '운동'];
  const bySet = c.kind === 'hang' || c.kind === 'tempo';
  if (p.t === 'setrest') return [bySet ? 'SET REST' : 'ROUND REST', bySet ? '세트 휴식' : '라운드 휴식'];
  return ['REST', '휴식'];
}

// ---------- 소리·진동·화면 ----------
let actx = null;
// 알림음: 짧은 틱은 Web Audio, 끝 알림은 <audio>로 재생 (안드로이드에서 미디어 음량으로 확실히 나도록)
let chimeEl = null;
function makeChimeUrl() {
  const sr = 22050, notes = [[1046, 0, 0.16], [1046, 0.2, 0.16], [1568, 0.4, 0.5]], len = Math.ceil(sr * 0.95);
  const buf = new ArrayBuffer(44 + len * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + len * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, len * 2, true);
  for (let i = 0; i < len; i++) {
    const t = i / sr; let x = 0;
    notes.forEach(([f, st, d]) => { if (t >= st && t < st + d) { const e = Math.min(1, (t - st) * 200, (st + d - t) * 30); x += Math.sin(2 * Math.PI * f * t) * e; } });
    v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 30000, true);
  }
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}
function unlockAudio() {
  // 아이폰(사파리 17+): 소리를 '미디어 재생'으로 → 무음 스위치를 켜도 음성·알림음이 나옴
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* 미지원 */ }
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state !== 'running') actx.resume();
  } catch (e) { actx = null; }
  if (typeof prepareVoice === 'function') prepareVoice();
  try {
    if (!chimeEl) { chimeEl = new Audio(makeChimeUrl()); chimeEl.preload = 'auto'; }
    // 사용자가 누른 순간에 한 번 무음으로 재생해 두면, 이후 자동 재생이 허용됩니다
    if (!chimeEl.dataset.ok) { chimeEl.muted = true; const pr = chimeEl.play(); if (pr) pr.then(() => { if (chimeEl.muted) { chimeEl.pause(); chimeEl.currentTime = 0; chimeEl.muted = false; } chimeEl.dataset.ok = '1'; }).catch(() => { chimeEl.muted = false; }); }
  } catch (e) { chimeEl = null; }
}
function beep(freq, dur, vol = 0.25, again) {
  if (!T().sound || !actx) return;
  // 아이폰은 음성·전화·잠금 뒤 소리 엔진이 '중단됨'이 됨 → 멈춘 시계에 예약하면 소리가 밀려 한꺼번에 나므로 다시 켠 뒤 재생
  if (actx.state !== 'running') { if (!again) actx.resume().then(() => beep(freq, dur, vol, true)).catch(() => {}); return; }
  try {
    const loud = T().vol === 'loud';
    if (loud) vol = Math.min(0.9, vol * 2.4);
    const o = actx.createOscillator(), g = actx.createGain(), t0 = actx.currentTime;
    o.type = loud ? 'square' : 'sine'; o.frequency.value = freq;
    if (loud) vol *= 0.45; // 사각파는 같은 크기에서 더 크게 들림
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(actx.destination);
    o.start(t0); o.stop(t0 + dur + 0.02);
  } catch (e) { /* 소리 미지원 */ }
}
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const utterKeep = [];
// 말하기: 고품질 녹음 음성으로 할 수 있으면 그걸로(voice.js), 아니면 폰 음성
function say(text, opt = {}) {
  if (!text || !T().voice) return;
  if (typeof clipSay === 'function' && clipSay(text)) return;
  if (!('speechSynthesis' in window)) return;
  try {
    // 말하는 중일 때만 끊음. 매번 cancel하면 아이폰에서 말이 빠지거나 늦어지고 화면이 끊김
    if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const dv = typeof deviceVoice === 'function' ? deviceVoice() : null;
    u.lang = 'ko-KR'; if (dv) u.voice = dv;
    u.rate = Math.min(1.6, (opt.rate || 1.1) * (T().voiceRate || 1.1) / 1.1); // 숫자 세기는 조금 빠르게, 나머지는 설정 속도
    utterKeep.push(u); if (utterKeep.length > 6) utterKeep.shift(); // 사파리가 말하는 도중 객체를 지워 끊기는 문제 방지
    speechSynthesis.speak(u);
  } catch (e) { /* 음성 미지원 */ }
}
function buzz(p) { if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return; if (T().vibrate && navigator.vibrate) try { navigator.vibrate(p); } catch (e) { /* 미지원 */ } }
// 휴식이 끝날 때(= 다시 운동할 때) 크게 알림
function chime() {
  if (!T().sound) return;
  if (chimeEl) {
    try { chimeEl.muted = false; chimeEl.volume = T().vol === 'loud' ? 1 : 0.6; chimeEl.currentTime = 0; const pr = chimeEl.play(); if (pr) pr.catch(() => chimeWeb()); return; } catch (e) { /* 아래로 */ }
  }
  chimeWeb();
}
function chimeWeb() { beep(1046, 0.16, 0.35); setTimeout(() => beep(1046, 0.16, 0.35), 200); setTimeout(() => beep(1568, 0.45, 0.4), 400); }
function flashScreen() {
  if (!T().flash) return;
  const el = document.getElementById('runner');
  if (!el) return;
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  clearTimeout(flashScreen._t); flashScreen._t = setTimeout(() => el.classList.remove('flash'), 1000);
}
function endAlarm(times) {
  chime(); flashScreen(); buzz([400, 150, 400, 150, 600]);
  let n = 1;
  clearInterval(RUN.alarm);
  if (times > 1) RUN.alarm = setInterval(() => { if (n++ >= times) return clearInterval(RUN.alarm); chime(); flashScreen(); buzz([400, 150, 400]); }, 1100);
}
function stopAlarm() { clearInterval(RUN.alarm); RUN.alarm = null; const el = document.getElementById('runner'); if (el) el.classList.remove('alarm'); }
let wake = null;
async function keepAwake() {
  try { if ('wakeLock' in navigator && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch (e) { wake = null; }
}
function releaseAwake() { try { wake && wake.release(); } catch (e) { /* 무시 */ } wake = null; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && RUN.on && !RUN.done) { keepAwake(); if (actx && actx.state !== 'running') actx.resume().catch(() => {}); } });


// ---------- 화면을 꺼도: 잠금화면 표시 · 백그라운드 진행 · 알림 ----------
// 1) 들리지 않는 소리를 반복 재생 → 폰이 "미디어 재생 중"으로 보고 앱을 덜 재우고, 잠금화면에 미디어 카드가 뜸
// 2) 잠금화면 카드: 지금 단계·남은 초·세트, 진행 막대, 일시정지/다음/이전 버튼 (Media Session)
// 3) 화면이 꺼져 있으면 단계가 바뀔 때 알림 + 진동
// 4) 화면을 다시 켜면 종료 시각 기준으로 남은 시간을 맞춤 (원래부터 RUN.end 기준)
let keepEl = null, bgTimer = null;
function makeSilentUrl() {
  const sr = 8000, len = sr * 10, buf = new ArrayBuffer(44 + len * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + len * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, len * 2, true);
  for (let i = 0; i < len; i++) v.setInt16(44 + i * 2, i % 2 ? 1 : -1, true); // 들리지 않는 크기
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}
function bgStart() {
  // 무음 반복 재생은 안드로이드에서만 (아이폰은 음성·알림음과 오디오 세션이 부딪혀 소리가 끊김)
  if (!IOS) try { if (!keepEl) { keepEl = new Audio(makeSilentUrl()); keepEl.loop = true; } const pr = keepEl.play(); if (pr) pr.catch(() => {}); } catch (e) { /* 미지원 */ }
  clearInterval(bgTimer);
  bgTimer = setInterval(() => { if (document.hidden && RUN.on && !RUN.done) tickCore(); }, 500); // 화면이 꺼지면 rAF가 멈추므로
  if ('mediaSession' in navigator) {
    const h = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch (e) { /* 미지원 */ } };
    h('play', () => { if (RUN.on && !RUN.done && RUN.paused) togglePause(); if (keepEl) keepEl.play().catch(() => {}); lockInfo(performance.now()); });
    h('pause', () => { if (RUN.on && !RUN.done && !RUN.paused) togglePause(); lockInfo(performance.now()); });
    h('nexttrack', () => { if (RUN.on && !RUN.done) jump(1); });
    h('previoustrack', () => { if (RUN.on && !RUN.done) jump(-1); });
  }
  askNotify();
}
function bgStop() {
  clearInterval(bgTimer); bgTimer = null;
  try { if (keepEl) keepEl.pause(); } catch (e) { /* 무시 */ }
  if ('mediaSession' in navigator) try { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; } catch (e) { /* 무시 */ }
}
function lockInfo(now) {
  if (!('mediaSession' in navigator) || !RUN.on || RUN.done || !window.MediaMetadata) return;
  const p = RUN.phases[RUN.i], c = RUN.cfg, ko = phaseName(p, c)[1];
  const left = Math.max(0, (RUN.paused ? RUN.remain : RUN.end - now) / 1000);
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: `${RUN.paused ? '일시정지 · ' : ''}${ko} ${Math.ceil(left)}초`,
      artist: `${c.kind === 'rest' ? '' : `${p.set}/${c.sets}세트 · `}전체 남은 ${mmss(remainingTotal(now))}`,
      album: c.title || '볼더링 타이머',
      artwork: [{ src: 'icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'icon-192.png', sizes: '192x192', type: 'image/png' }],
    });
    navigator.mediaSession.playbackState = RUN.paused ? 'paused' : 'playing';
    if (navigator.mediaSession.setPositionState) navigator.mediaSession.setPositionState({ duration: p.d, playbackRate: 1, position: Math.min(p.d, Math.max(0, p.d - left)) });
  } catch (e) { /* 미지원 */ }
}
function askNotify() {
  try {
    if ('Notification' in window && Notification.permission === 'default' && !state.meta.notifAsked) {
      state.meta.notifAsked = todayStr(); save();
      Notification.requestPermission().catch(() => {});
    }
  } catch (e) { /* 미지원 */ }
}
async function notify(title, body) {
  if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    const opt = { body, tag: 'bt-timer', renotify: true, vibrate: [300, 120, 300, 120, 500], icon: 'icon-192.png', badge: 'icon-192.png' };
    if (reg) reg.showNotification(title, opt); else new Notification(title, opt);
  } catch (e) { /* 미지원 */ }
}

// ---------- 실행기 ----------
let RUN = { on: false };
function startRun(cfg, from, chain) {
  stopAlarm(); // 이전 타이머의 알람·음성 정리
  if (!chain) try { speechSynthesis.cancel(); } catch (e) { /* 미지원 */ }
  unlockAudio();
  const c = JSON.parse(JSON.stringify(cfg));
  RUN = { on: true, cfg: c, phases: buildPhases(c), i: 0, paused: false, remain: 0, end: 0, lastSec: null, from: from || null, work: [], done: false, chain: chain || null, cued: new Set() };
  if (!RUN.phases.length) { RUN.on = false; return; }
  buildRunner();
  if (typeof syncBack === 'function') syncBack();
  beginPhase(performance.now());
  keepAwake();
  bgStart();
  tick();
}
function beginPhase(at) {
  const p = RUN.phases[RUN.i];
  RUN.end = at + p.d * 1000; RUN.lastSec = null;
  const [en, ko] = phaseName(p, RUN.cfg);
  const el = document.getElementById('runner');
  el.className = `runner ph-${p.t}${RUN.paused ? ' paused' : ''}`;
  setText('rPhase', en); setText('rSub', ko);
  const c = RUN.cfg, single = c.kind === 'rest';
  setText('rSet', single ? '' : `${p.set}/${c.sets}`);
  setText('rRep', single ? '' : `${p.rep}/${c.reps}`);
  const grip = c.kind === 'tempo' ? ([p.part, p.side].filter(Boolean).join(' · ') || c.title || '') : c.kind === 'hang' ? [c.grips[(p.t === 'setrest' ? p.set : p.set - 1)] || '', c.load].filter(Boolean).join(' · ') : (c.title || '');
  setText('rGrip', c.chainRest ? '다음 · ' + c.next : p.t === 'setrest' && c.kind === 'hang' ? '다음 세트 · ' + grip : grip);
  const rb = c.kind === 'hang' && document.getElementById('rBoard');
  if (rb) { const g = c.grips[(p.t === 'setrest' ? p.set : p.set - 1)] || ''; if (rb.dataset.g !== g) { rb.dataset.g = g; rb.innerHTML = boardSvg(board(), [g]); } }
  const nx = RUN.phases[RUN.i + 1];
  setText('rNext', c.chainRest ? (c.nextD || '') : nx ? `다음 · ${phaseName(nx, c)[1]} ${durText(nx.d)}` : single ? '' : '마지막');
  document.getElementById('rPlus').hidden = p.t === 'work' || p.t === 'prep';
  // 신호
  const prev = RUN.phases[RUN.i - 1];
  // 잠금화면 정보(이미지 포함)는 무거워서: 템포는 세트가 시작될 때만, 화면이 꺼져 있으면 매번
  if (document.hidden || !(c.kind === 'tempo' && p.t === 'work' && !(p.seg === 0 && p.rep === 1))) lockInfo(at);
  if (p.t === 'work' && prev && (prev.t === 'setrest' || (prev.t === 'rest' && prev.d >= 20))) notify(c.kind === 'hang' ? '매달려!' : '시작!', `${c.title || '타이머'} · ${p.set}/${c.sets}세트`);
  else if (p.t === 'setrest') notify(`${c.kind === 'hang' || c.kind === 'tempo' ? '세트' : '라운드'} 휴식 ${durText(p.d)}`, `${c.title || '타이머'} · ${p.set}/${c.sets} 끝`);
  if (c.kind === 'tempo') return tempoSignal(p, prev, c);
  if (prev && (prev.t === 'rest' || prev.t === 'setrest') && p.t === 'work' && prev.d >= 20) { endAlarm(T().endAlert === 'repeat' ? 2 : 1); }
  else if (RUN.i > 0) flashScreen();
  if (p.t === 'work') { beep(1046, 0.4, 0.35); buzz(250); say(c.kind === 'hang' ? '매달려' : RUN.chain && c.workLabel ? c.workLabel + ' 시작' : '시작'); }
  else if (p.t === 'rest' && c.chainRest) { beep(587, 0.3); buzz([80, 60, 80]); say(`잘했어요. 휴식 ${durSpeak(p.d)}. 다음은 ${speakName(c.nextName || c.next)}`); }
  else if (p.t === 'rest') { beep(587, 0.3); buzz([80, 60, 80]); if (p.d >= 5 || c.kind === 'rest') say('휴식'); }
  else if (p.t === 'setrest') { beep(587, 0.3); buzz([80, 60, 80]); say(`${c.kind === 'hang' ? '세트' : '라운드'} 휴식 ${durSpeak(p.d)}`); }
  else if (p.t === 'prep') say('준비');
}
function tempoSignal(p, prev, c) {
  document.querySelectorAll('#rTempo i').forEach(e => e.classList.toggle('on', p.t === 'work' && +e.dataset.k === p.seg));
  if (p.t === 'work') {
    if (prev && prev.t === 'setrest' && prev.d >= 20) endAlarm(1);
    if (p.seg === 0) buzz(60);
    if (T().voice) cueOnce(RUN.i, 0); // 보통은 이미 0.18초 일찍 말했음 → 안 했을 때만
    else if (p.seg === 0) beep(1046, 0.12, 0.3);
    else beep(/정지/.test(p.lab) ? 660 : 880, 0.1, 0.25);
    if (p.rep === c.reps && p.seg === c.tempo.length - 1) flashScreen();
  } else if (p.t === 'rest') { beep(587, 0.25); buzz([80, 60, 80]); say(p.note || '전환'); }
  else if (p.t === 'setrest') { beep(587, 0.3); buzz([80, 60, 80]); say(`${p.set}세트 끝. 휴식 ${durSpeak(p.d)}`); }
  else if (p.t === 'prep') say(`준비. ${c.tempo.map(([l, d]) => `${l} ${d}초`).join(', ')}`);
}
function setText(id, v) { const e = document.getElementById(id); if (e) e.textContent = v; }
function remainingTotal(now) {
  let s = Math.max(0, (RUN.paused ? RUN.remain : RUN.end - now) / 1000);
  for (let k = RUN.i + 1; k < RUN.phases.length; k++) s += RUN.phases[k].d;
  return s;
}
// 화면이 켜져 있으면 매 프레임, 꺼져 있으면 0.5초마다 bgTimer가 tickCore를 부름
function tick() { if (tickCore()) requestAnimationFrame(tick); }
function tickCore() {
  if (!RUN.on || RUN.done) return false;
  const now = performance.now();
  if (!RUN.paused) {
    // 화면이 오래 꺼져 있다 켜지면 지나간 단계를 조용히 건너뛰고, 신호·알림은 지금 단계에서 한 번만
    let advanced = false, phaseStart = RUN.end;
    while (RUN.end - now <= 0) {
      const p = RUN.phases[RUN.i];
      if (p.t === 'work') RUN.work.push(p);
      RUN.i++;
      if (RUN.i >= RUN.phases.length) { finishRun(false); return false; }
      phaseStart = RUN.end;
      RUN.end = phaseStart + RUN.phases[RUN.i].d * 1000;
      advanced = true;
    }
    if (advanced) beginPhase(phaseStart);
  }
  const p = RUN.phases[RUN.i];
  const rem = RUN.paused ? RUN.remain : RUN.end - now;
  const sec = Math.ceil(rem / 1000);
  // 템포 음성: 이 구간의 2초째부터 "둘, 셋" · 다음 구간 첫마디는 조금 일찍
  if (RUN.cfg.kind === 'tempo' && !RUN.paused && T().voice) {
    if (p.t === 'work') { const k = Math.floor((p.d * 1000 - rem + speakLead()) / 1000); if (k >= 1 && k < p.d) cueOnce(RUN.i, k); }
    const nx = RUN.phases[RUN.i + 1];
    if (nx && nx.t === 'work' && rem <= speakLead()) cueOnce(RUN.i + 1, 0);
  }
  if (sec !== RUN.lastSec) {
    RUN.lastSec = sec;
    if (document.hidden) lockInfo(now); // 잠금화면 정보는 화면이 꺼졌을 때만 매초 (켜져 있을 땐 단계가 바뀔 때만 → 아이폰 끊김 줄임)
    const tw = RUN.cfg.kind === 'tempo' && p.t === 'work';
    setText('rNum', tw ? String(p.rep) : p.d >= 60 && sec >= 60 ? mmss(sec) : String(Math.max(0, sec)));
    if (tw) setText('rSub', `${p.lab} · ${Math.max(0, sec)}초`);
    document.getElementById('rNum').classList.toggle('long', !tw && p.d >= 60 && sec >= 60);
    setText('rTotal', mmss(remainingTotal(now)));
    if (!RUN.paused && sec === 10 && p.d >= 30 && p.t !== 'work') say('10초 남았어요');
    if (tw) { if (!RUN.paused && !T().voice && sec > 0 && sec < p.d) beep(1500, 0.03, 0.12); }
    else if (!RUN.paused && p.t === 'work' && RUN.cfg.kind === 'interval' && p.d >= 20 && sec === Math.floor(p.d / 2) && sec > 3) say('절반');
    if (!tw && !RUN.paused && sec <= 3 && sec > 0 && p.d > 3) { beep(880, 0.09); if (sec === 3 && RUN.phases[RUN.i + 1] && RUN.phases[RUN.i + 1].t === 'work' && p.t !== 'prep') say('셋'); }
  }
  const arc = document.getElementById('rArc');
  if (arc) arc.style.strokeDashoffset = String(ARC_C * (1 - Math.max(0, Math.min(1, rem / (p.d * 1000)))));
  return true;
}
const ARC_R = 136, ARC_C = 2 * Math.PI * ARC_R;
function togglePause() {
  const now = performance.now();
  if (RUN.paused) { RUN.paused = false; RUN.end = now + RUN.remain; }
  else { RUN.paused = true; RUN.remain = Math.max(0, RUN.end - now); }
  document.getElementById('runner').classList.toggle('paused', RUN.paused);
  document.getElementById('rPause').innerHTML = RUN.paused ? ic('play', 'fill') : PAUSE_IC;
  RUN.lastSec = null;
  lockInfo(now);
  if (RUN.paused) say('일시정지');
}
function jump(delta) {
  const now = performance.now();
  const cur = RUN.phases[RUN.i];
  if (delta > 0 && cur.t === 'work') RUN.work.push(cur);
  RUN.i = Math.max(0, RUN.i + delta);
  if (RUN.i >= RUN.phases.length) return finishRun(false);
  if (RUN.paused) { RUN.remain = RUN.phases[RUN.i].d * 1000; }
  beginPhase(now);
  if (RUN.paused) RUN.end = now + RUN.remain;
}
function addTime(sec) {
  if (RUN.paused) RUN.remain += sec * 1000; else RUN.end += sec * 1000;
  RUN.phases[RUN.i].d += sec;
  RUN.lastSec = null;
}
const PAUSE_IC = '<svg class="ic fill" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5h3.5v15H7zM13.5 4.5H17v15h-3.5z"/></svg>';

function buildRunner() {
  const el = document.getElementById('runner'), c = RUN.cfg;
  el.hidden = false;
  document.body.classList.add('lock');
  el.innerHTML = `
    <div class="r-top"><button class="r-icon" data-act="r-stop" aria-label="그만하기">${ic('close')}</button><div class="r-title">${esc(c.title || '타이머')}${RUN.chain ? `<small class="r-chain">연속 진행 · ${RUN.chain.i + 1}/${RUN.chain.n} 단계</small>` : ''}</div><div class="r-total"><small>남은</small><span id="rTotal">0:00</span></div></div>
    <div class="r-meta" ${c.kind === 'rest' ? 'hidden' : ''}><div><span>${c.kind === 'interval' ? 'ROUND' : 'SET'}</span><b id="rSet"></b></div><div><span>REP</span><b id="rRep"></b></div></div>
    <div class="r-ring">
      <svg viewBox="0 0 300 300" aria-hidden="true"><circle cx="150" cy="150" r="${ARC_R}" class="r-bg"/><circle id="rArc" cx="150" cy="150" r="${ARC_R}" class="r-arc" stroke-dasharray="${ARC_C.toFixed(1)}" transform="rotate(-90 150 150)"/></svg>
      <div class="r-center"><div class="r-phase" id="rPhase"></div><div class="r-num" id="rNum" role="timer" aria-live="off"></div><div class="r-sub" id="rSub"></div></div>
    </div>
    <div class="r-grip" id="rGrip"></div>
    ${c.kind === 'hang' && board().holds ? '<div class="r-board" id="rBoard"></div>' : ''}
    ${c.kind === 'tempo' ? `<div class="r-tempo" id="rTempo">${c.tempo.map(([l, d], k) => `<i data-k="${k}">${esc(l)} ${d}초</i>`).join('')}</div>` : ''}
    <div class="r-next" id="rNext"></div>
    <div class="r-ctrl">
      <button class="r-icon lg" data-act="r-prev" aria-label="이전 단계">${ic('chevL')}</button>
      <button class="r-play" id="rPause" data-act="r-pause" aria-label="일시정지/재개">${PAUSE_IC}</button>
      <button class="r-icon lg" data-act="r-next" aria-label="다음 단계">${ic('chevR')}</button>
    </div>
    <button class="r-plus" id="rPlus" data-act="r-plus">+15초</button>`;
}
// ---------- 연속 진행: 운동 → 휴식 → 다음 운동을 자동으로 ----------
// 단계 하나를 타이머 설정으로. 타이머가 없는 단계(워밍업 5분·정리 3분)는 연속 진행에서 제목의 분만큼 카운트다운
function stepRunCfg(d, st, inChain) {
  if (!st || st.skip) return null;
  if (st.tm) {
    if (st.tm.kind === 'hang') { const c = hangTodayCfg(d, st.tm.sets); c.title = st.t; c.grips = T().hang.grips.slice(); fixGrips(c); return c; }
    if (st.tm.kind === 'rest') return inChain ? null : { kind: 'rest', work: st.tm.work, title: st.tm.title || '휴식' }; // 세트를 직접 하는 단계 → 연속 진행은 여기서 멈춤
    return Object.assign({ prep: 5, rest: 0, reps: 1, sets: 1, setRest: 0 }, st.tm, { title: st.tm.title || st.t });
  }
  const m = inChain && (st.t || '').match(/(\d+)(?:~\d+)?\s*분/);
  if (m) return { kind: 'interval', title: st.t, workLabel: st.t.replace(/\s*\d+(?:~\d+)?\s*분.*$/, '').trim() || '진행', prep: 3, work: +m[1] * 60, rest: 0, reps: 1, sets: 1, setRest: 0 };
  return null;
}
function chainNextIndex(d, after) {
  const x = day(d), ch = x.checks || {}, steps = getSteps(x.session, d);
  for (let k = after + 1; k < steps.length; k++) if (!steps[k].skip && !ch[steps[k].id]) return k;
  return -1;
}
function startChain(d, from) {
  const x = day(d), steps = getSteps(x.session, d), ch = x.checks || {};
  let i = from;
  while (i < steps.length && (steps[i].skip || ch[steps[i].id])) i++;
  if (i >= steps.length) return toast('남은 단계가 없습니다');
  const c = stepRunCfg(d, steps[i], true);
  if (!c) { ui.focus = { date: d, i }; renderFocus(); return toast('이 단계는 직접 하고 "완료하고 다음"을 누르세요'); }
  startRun(c, { date: d, id: steps[i].id }, { date: d, i, n: steps.length });
}
// 운동 하나가 끝나면 → 그 운동의 휴식 시간만큼 쉬고 → 다음 운동 타이머를 바로 시작
function chainAdvance() {
  const ch = RUN.chain, c = RUN.cfg, d = ch.date, steps = getSteps(day(d).session, d);
  if (c.chainRest) {
    const st = steps[ch.i], nc = stepRunCfg(d, st, true);
    if (!nc) { // 타이머로 할 수 없는 단계: 화면에 띄우고 멈춤
      closeRunner(); ui.focus = { date: d, i: ch.i }; renderFocus();
      chime(); say(`다음은 ${speakName(st.name || st.t)}. 직접 하고 완료를 누르세요`);
      return;
    }
    chime();
    return startRun(nc, { date: d, id: st.id }, { date: d, i: ch.i, n: ch.n });
  }
  const j = chainNextIndex(d, ch.i), cur = steps[ch.i], nx = steps[j];
  const rs = cur && cur.rest ? Math.min(180, Math.max(30, cur.rest)) : 20; // 운동 사이 휴식: 그 운동의 휴식 시간 (없으면 20초 준비)
  const nextName = nx.name || nx.t.replace(/\s*\d+(?:~\d+)?\s*분.*$/, '');
  startRun({ kind: 'rest', work: rs, title: '휴식 · 다음 운동 준비', chainRest: true, next: nx.t, nextName, nextD: nx.d || '' }, null, { date: d, i: j, n: ch.n });
}
function finishRun(stopped) {
  stopAlarm();
  // 연속 진행 중이면: 이 단계를 완료로 표시하고 다음으로 (끝 알림·완료 화면 없이)
  if (RUN.chain && !stopped) {
    const c0 = RUN.cfg;
    if (RUN.from) { const x = dayW(RUN.from.date); x.checks = x.checks || {}; x.checks[RUN.from.id] = true; save(); }
    if (c0.chainRest || chainNextIndex(RUN.chain.date, RUN.chain.i) >= 0) { RUN.done = true; return chainAdvance(); }
    RUN.chainDone = true;
  }
  RUN.done = true;
  releaseAwake();
  bgStop();
  const c = RUN.cfg;
  if (!stopped) {
    notify(c.kind === 'rest' ? '휴식 끝 · 다시 시작!' : '완료!', c.title || '타이머');
    const rep = T().endAlert === 'repeat';
    endAlarm(rep ? 8 : 1);
    say(RUN.chainDone ? '세션 완료. 수고했어요' : c.kind === 'rest' ? '휴식 끝. 다시 시작하세요' : '완료. 수고했어요');
  }
  const setsDone = new Set(RUN.work.filter(p => p.rep === c.reps).map(p => p.set)).size;
  const hangSec = RUN.work.reduce((a, p) => a + p.d, 0);
  let saved = '';
  const date = (RUN.from && RUN.from.date) || todayStr();
  if (RUN.work.length && (c.kind === 'hang' || RUN.from)) {
    const x = dayW(date);
    if (c.kind === 'hang') {
      x.hangLog = x.hangLog || [];
      const now = new Date();
      x.hangLog.push({ at: `${pad(now.getHours())}:${pad(now.getMinutes())}`, title: c.title || '행보드', work: c.work, reps: c.reps, sets: c.sets, setsDone, board: board().short, grip: [...new Set(c.grips)].join('/'), load: c.load || '' });
      if (!x.hang && c.load && tier().hangLevels.includes(c.load)) x.hang = c.load;
      saved = `${md(date)} 기록에 저장했어요`;
    }
    if (RUN.from && !stopped) { x.checks = x.checks || {}; x.checks[RUN.from.id] = true; saved = saved || '세션 단계를 완료로 표시했어요'; }
    save();
  }
  const el = document.getElementById('runner');
  el.className = 'runner ph-done';
  el.innerHTML = `
    <div class="r-top"><span class="r-icon ghost"></span><div class="r-title">${esc(c.title || '타이머')}</div><span class="r-icon ghost"></span></div>
    <div class="r-done">
      <div class="r-badge">${ic(stopped ? 'close' : 'check')}</div>
      <h2>${stopped ? '중단했어요' : RUN.chainDone ? '세션 완료!' : '완료!'}</h2>
      <div class="r-sum">
        ${c.kind === 'rest' ? `<div><b>${durText(c.work)}</b><span>휴식</span></div>` : `
        <div><b>${setsDone}<small>/${c.sets}</small></b><span>${c.kind === 'interval' ? '라운드' : '세트'}</span></div>
        <div><b>${hangSec}<small>초</small></b><span>${c.kind === 'hang' ? '매달린 시간' : '운동 시간'}</span></div>`}
      </div>
      ${saved ? `<p class="r-saved">${ic('check')}${saved}</p>` : ''}
      ${!stopped && T().endAlert === 'repeat' ? `<button class="alarm-stop" data-act="r-alarm-stop">알림 끄기</button>` : ''}
      <button class="btn-xl" data-act="r-close">닫기</button>
      ${stopped || RUN.chain ? '' : `<button class="r-again" data-act="r-again">${ic('swap')}한 번 더</button>`}
    </div>`;
  if (typeof render === 'function') { const keep = ui.focus; render(); ui.focus = keep; renderFocus(); }
}
function closeRunner() {
  stopAlarm();
  bgStop();
  // 연속 진행이 끝났으면 세션 완료 화면(운동 시간·RPE 입력)으로
  if (RUN.chainDone && RUN.chain) { const d = RUN.chain.date; ui.focus = { date: d, i: getSteps(day(d).session, d).length }; }
  else if (RUN.chain && RUN.from) { const d = RUN.chain.date; ui.focus = { date: d, i: RUN.chain.i }; }
  RUN = { on: false };
  releaseAwake();
  try { speechSynthesis.cancel(); } catch (e) { /* 무시 */ } if (typeof stopClips === 'function') stopClips();
  const el = document.getElementById('runner');
  el.hidden = true; el.innerHTML = '';
  if (ui.focus == null) document.body.classList.remove('lock');
  render();
}

// ---------- 타이머 탭 ----------
function tRow(cfgKey, k, label, show = true) {
  if (!show) return '';
  const c = T()[cfgKey], v = c[k];
  const unit = k === 'reps' || k === 'sets' ? (k === 'reps' ? '회' : cfgKey === 'interval' ? '라운드' : '세트') : '';
  return `<div class="trow"><span class="tr-k">${label}</span><div class="tstep">
    <button class="mt-btn" data-act="t-adj" data-cfg="${cfgKey}" data-k="${k}" data-delta="-1" aria-label="${label} 줄이기">${ic('minus')}</button>
    <b>${unit ? v + `<small>${unit}</small>` : durText(v)}</b>
    <button class="mt-btn" data-act="t-adj" data-cfg="${cfgKey}" data-k="${k}" data-delta="1" aria-label="${label} 늘리기">${ic('plus')}</button></div></div>`;
}
function presetCards(list, cur, act) {
  return `<div class="presets">${list.map(p => `<button class="preset ${cur === p.id ? 'on' : ''}" data-act="${act}" data-id="${p.id}"><b>${p.name}</b><small>${p.sub}</small></button>`).join('')}</div>`;
}
function viewTimer() {
  const t = T();
  const seg = `<div class="seg wide" role="tablist">${[['hang', '행보드'], ['rest', '휴식'], ['interval', '인터벌']].map(([k, l]) => `<button class="${t.mode === k ? 'on' : ''}" data-act="t-mode" data-v="${k}" role="tab" aria-selected="${t.mode === k}">${l}</button>`).join('')}</div>`;
  let body = '';
  if (t.mode === 'hang') {
    const c = t.hang, h = hangFor(todayStr());
    const today = { id: 'today', name: '오늘 권장', sub: h.skip ? '이번 주 행보드 생략' : `${tier().hangSeconds[h.lvl]}초 × ${tier().hangSets || 5} · ${h.short}` };
    const tot = totalSec(c), hangT = c.work * c.reps * c.sets;
    body = `${h.skip ? `<p class="warn">${ic('alert')}${h.skip}. 그래도 쓰려면 강도를 낮게 잡으세요.</p>` : ''}
      ${liveFlags(todayStr()).fingerWeek >= 2 ? `<p class="warn">${ic('finger')}이번 주 손가락 통증(${lvName(liveFlags(todayStr()).fingerWeek)}) 기록이 있습니다. 행보드는 쉬는 걸 권합니다.</p>` : liveFlags(todayStr()).fingerWeek === 1 ? `<p class="warn">${ic('finger')}이번 주 손가락 통증(조금) 기록이 있습니다. 행보드는 한 단계 낮춰서, 아프면 바로 멈추세요.</p>` : ''}
      <div class="seg board" role="group" aria-label="행보드 종류">${Object.entries(PLAN.boards).map(([id, b]) => `<button class="${board() === b ? 'on' : ''}" data-act="t-board" data-v="${id}">${b.short}</button>`).join('')}</div>
      ${board().holds ? `<section class="card bd-card">${boardSvg(board(), c.grips)}
        <ul class="plain bd-list">${gripGroups(c.grips)}</ul>
        <p class="hint">숫자는 깊이(mm)·각도. 실선은 비스트메이커 공식 앱 값, 점선은 공식 값이 없어 사용자 실측값(±1~2mm)입니다.</p></section>` : ''}
      ${presetCards([today, ...PLAN.hangPresets.slice(1)], t.hangPreset, 't-preset')}
      <section class="card">
        <div class="card-h"><h2>설정</h2><span class="muted">총 ${mmss(tot)} · 매달리기 ${hangT}초</span></div>
        ${tRow('hang', 'prep', '준비')}${tRow('hang', 'work', '매달리기')}${tRow('hang', 'reps', '반복')}${tRow('hang', 'rest', '반복 사이 휴식', c.reps > 1)}${tRow('hang', 'sets', '세트')}${tRow('hang', 'setRest', '세트 휴식', c.sets > 1)}
        <label class="field"><span>무게 · 보조</span><input type="text" placeholder="예: 발 지지 / -10kg / +2.5kg" data-field="t:load" value="${esc(c.load)}"></label>
        <div class="field"><span>세트별 그립 · ${board().name}</span><div class="grips">${c.grips.map((g, i) => `<label class="grip"><em>${i + 1}세트</em><select data-field="t:grip:${i}" aria-label="${i + 1}세트 그립">${board().grips.map(o => `<option ${o === g ? 'selected' : ''}>${o}</option>`).join('')}</select></label>`).join('')}</div>
          <button class="link-sm" data-act="t-gripall">1세트 그립을 모든 세트에 적용</button></div>
      </section>
      <button class="btn-start" data-act="t-start">${ic('play', 'fill')}<span>시작</span><small>${mmss(tot)}</small></button>`;
  } else if (t.mode === 'rest') {
    body = `<section class="card"><div class="card-h"><h2>바로 시작</h2><span class="muted">누르면 바로 카운트다운</span></div>
      <div class="restgrid">${PLAN.restPresets.map(s => `<button class="restbtn" data-act="t-rest" data-sec="${s}"><b>${mmss(s)}</b><small>${s === 180 ? '시도 간' : s === 150 ? '풀업 세트' : s === 240 ? '라운드' : ''}</small></button>`).join('')}</div></section>
      <section class="card"><div class="card-h"><h2>직접 설정</h2></div>
        <div class="trow"><span class="tr-k">휴식</span><div class="tstep"><button class="mt-btn" data-act="t-restadj" data-delta="-15" aria-label="15초 줄이기">${ic('minus')}</button><b>${mmss(t.rest)}</b><button class="mt-btn" data-act="t-restadj" data-delta="15" aria-label="15초 늘리기">${ic('plus')}</button></div></div>
      </section>
      <button class="btn-start" data-act="t-rest" data-sec="${t.rest}">${ic('play', 'fill')}<span>휴식 시작</span><small>${mmss(t.rest)}</small></button>`;
  } else {
    const c = t.interval, tot = totalSec(c);
    body = `${presetCards(PLAN.intervalPresets, t.intPreset, 't-ipreset')}
      <section class="card"><div class="card-h"><h2>설정</h2><span class="muted">총 ${mmss(tot)}</span></div>
        ${tRow('interval', 'prep', '준비')}${tRow('interval', 'work', c.workLabel || '운동')}${tRow('interval', 'reps', '반복')}${tRow('interval', 'rest', '반복 사이 휴식', c.reps > 1 || c.sets > 1)}${tRow('interval', 'sets', '라운드')}${tRow('interval', 'setRest', '라운드 휴식', c.sets > 1)}
      </section>
      <button class="btn-start" data-act="t-start">${ic('play', 'fill')}<span>시작</span><small>${mmss(tot)}</small></button>`;
  }
  const opt = (k, l) => `<button class="chipbtn ${t[k] ? 'on' : ''}" data-act="t-opt" data-k="${k}" aria-pressed="${!!t[k]}">${l}</button>`;
  const seg2 = (k, opts) => `<div class="seg theme-seg">${opts.map(([v, l]) => `<button class="${t[k] === v ? 'on' : ''}" data-act="t-set" data-k="${k}" data-v="${v}" aria-pressed="${t[k] === v}">${l}</button>`).join('')}</div>`;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  return appbar('<span class="eb-tag">TIMER</span> 행보드 · 휴식 · 인터벌', '타이머', null) + seg + body +
    `<section class="card"><div class="card-h"><h2>알림</h2><button class="sa-btn" data-act="t-test">${ic('play', 'fill')}알림 테스트</button></div>
      <div class="chips">${opt('sound', '소리')}${opt('voice', '음성 안내')}${opt('vibrate', '진동')}${opt('flash', '화면 깜빡임')}</div>
      ${t.voice ? voiceSettings() : ''}
      <h3 class="h3">소리 크기</h3>${seg2('vol', [['normal', '보통'], ['loud', '크게']])}
      <h3 class="h3">끝날 때 알림</h3>${seg2('endAlert', [['once', '한 번'], ['repeat', '여러 번 반복']])}
      <p class="hint">휴식이 끝나 다시 운동할 때와 타이머가 완전히 끝날 때 크게 알려줍니다. 휴식 10초 전에는 음성으로 미리 알려줍니다.${!ios ? ' <b>갤럭시:</b> 알림음은 <b>미디어 음량</b>으로 나옵니다. 볼륨 버튼을 누른 뒤 미디어 음량을 올려두세요.' : ''}${ios ? ' <b>아이폰:</b> 옆의 무음 스위치가 켜져 있으면 소리가 나지 않고, 진동은 브라우저에서 지원되지 않습니다. 무음을 끄고 화면 깜빡임을 켜 두세요.' : ''}</p></section>`;
}
VIEWS.timer = viewTimer;

// ---------- 타이머 이벤트 ----------
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const a = b.dataset.act;
  if (!a.startsWith('t-') && !a.startsWith('r-')) return;
  const t = T();
  switch (a) {
    case 't-mode': t.mode = b.dataset.v; return commit();
    case 't-preset': {
      t.hangPreset = b.dataset.id;
      if (b.dataset.id === 'today') t.hang = hangTodayCfg(todayStr());
      else { const p = PLAN.hangPresets.find(x => x.id === b.dataset.id); t.hang = Object.assign({ kind: 'hang', title: '행보드 · ' + p.name, load: t.hang.load, grips: t.hang.grips }, p.cfg); fixGrips(t.hang); }
      return commit();
    }
    case 't-ipreset': {
      t.intPreset = b.dataset.id;
      const p = PLAN.intervalPresets.find(x => x.id === b.dataset.id);
      t.interval = Object.assign({ kind: 'interval', title: p.name }, p.cfg);
      return commit();
    }
    case 't-adj': {
      const c = t[b.dataset.cfg], k = b.dataset.k, [lo, hi] = LIMITS[k];
      c[k] = Math.max(lo, Math.min(hi, c[k] + STEP[k] * +b.dataset.delta));
      if (b.dataset.cfg === 'hang') { fixGrips(c); t.hangPreset = 'custom'; c.title = '행보드 · 내 설정'; }
      else { t.intPreset = 'custom'; c.title = c.title || '인터벌'; }
      return commit();
    }
    case 't-board': t.board = b.dataset.v; t.hang.grips = []; fixGrips(t.hang); return commit();
    case 't-gripall': t.hang.grips = t.hang.grips.map(() => t.hang.grips[0]); return commit();
    case 't-restadj': t.rest = Math.max(15, Math.min(900, t.rest + +b.dataset.delta)); return commit();
    case 't-opt': t[b.dataset.k] = !t[b.dataset.k]; return commit();
    case 't-set': {
      const k = b.dataset.k;
      t[k] = k === 'voiceRate' ? +b.dataset.v : b.dataset.v;
      save(); render(); unlockAudio();
      if (k === 'vol') chime();
      if (k === 'voiceMode' || k === 'clipVoice' || k === 'voiceRate') voiceTest();
      return;
    }
    case 't-vtest': return voiceTest();
    case 't-test': unlockAudio(); chime(); buzz([400, 150, 400, 150, 600]); say('휴식 끝. 다시 시작하세요'); toast('소리가 안 들리면 폰의 미디어 음량을 올려주세요'); return;
    case 'r-alarm-stop': stopAlarm(); try { speechSynthesis.cancel(); } catch (err) { /* 무시 */ } if (typeof stopClips === 'function') stopClips(); b.remove(); return;
    case 't-start': {
      const c = t.mode === 'hang' ? Object.assign({ kind: 'hang' }, t.hang) : Object.assign({ kind: 'interval', title: '인터벌' }, t.interval);
      return startRun(c);
    }
    case 't-rest': return startRun({ kind: 'rest', work: +b.dataset.sec, title: `휴식 ${durText(+b.dataset.sec)}` });
    case 't-step': {
      const d = b.dataset.date, st = getSteps(sessOn(d), d).find(x => x.id === b.dataset.id);
      const c = st && st.tm ? stepRunCfg(d, st, false) : null;
      if (!c) return;
      return startRun(c, { date: d, id: st.id });
    }
    case 't-chain': return startChain(b.dataset.date, +b.dataset.i);
    case 'r-pause': return togglePause();
    case 'r-next': return jump(1);
    case 'r-prev': return jump(-1);
    case 'r-plus': return addTime(15);
    case 'r-stop':
      if (RUN.done) return closeRunner();
      if (!RUN.paused) togglePause();
      if (confirm(RUN.chain ? '연속 진행을 그만할까요? 끝낸 운동은 완료로 남습니다.' : RUN.work.length && RUN.cfg.kind === 'hang' ? '그만할까요? 여기까지 한 세트는 기록에 남깁니다.' : '타이머를 그만할까요?')) return finishRun(true);
      return togglePause();
    case 'r-close': return closeRunner();
    case 'r-again': { const c = RUN.cfg, f = RUN.from; return startRun(c, f); }
  }
});
document.addEventListener('change', e => {
  const f = e.target.dataset && e.target.dataset.field;
  if (!f || !f.startsWith('t:')) return;
  const t = T();
  if (f === 't:voice') { t.deviceVoice = e.target.value; save(); return voiceTest(); }
  if (f === 't:load') t.hang.load = e.target.value.trim();
  else if (f.startsWith('t:grip:')) t.hang.grips[+f.split(':')[2]] = e.target.value;
  commit();
});
document.addEventListener('keydown', e => {
  if (!RUN.on || RUN.done) return;
  if (e.code === 'Space') { e.preventDefault(); togglePause(); }
  else if (e.key === 'ArrowRight') jump(1);
  else if (e.key === 'ArrowLeft') jump(-1);
});
