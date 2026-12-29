// ---------- 웨락 셋팅: 웨이브락 3개 지점의 셋팅 일정 ----------
// 일정은 gym.json에 따로 둡니다. 앱 버전과 상관없이 바뀌므로 탭을 열 때마다 새로 읽습니다(sw.js도 이 파일만 인터넷 먼저).
const GYMS = {
  namcheon: { n: '남천점', k: '남천', h: '평일 10:00–22:30, 주말·공휴일 10:00–21:00', tel: '0507-1378-4226' },
  seomyeon: { n: '서면점', k: '서면', h: '평일 10:00–22:30, 주말·공휴일 10:00–21:00', tel: '051-728-7170' },
  pnu: { n: '부산대점', k: '부산대', h: '평일 12:00–22:30, 주말·공휴일 10:00–21:00', tel: '051-513-0231' },
};
// 지점 공지의 평면도를 보고 간단히 그린 윤곽. v: 보기 범위, f: 바닥, w: 벽 이름 → [색, 모양]
const GYM_MAP = {
  namcheon: { v: '0 115 302 500', f: 'M34 119L245 277 297 320 215 437 178 437 135 610 35 577 85 345 0 283 0 143Z', w: {
    레드: ['#e04a42', 'M82 155L243 276 188 301 170 290 155 262 130 268 105 238 100 215 80 200 62 180Z'],
    화이트: ['#fff', 'M273 303L297 320 215 430 178 437 190 412 212 398 210 375 222 340 248 330Z'],
    브라운1: ['#c08045', 'M128 320L169 352 157 392 137 403 129 450 85 450 96 385 85 345Z'],
    브라운2: ['#c08045', 'M85 450L129 450 122 497 133 516 126 545 100 557 74 550 71 562 45 554 56 502 76 505Z'] } },
  seomyeon: { v: '256 142 302 453', f: 'M290 147L434 178 552 172 552 385 541 590 500 590 380 540 378 487 405 483 405 460 447 455 452 313 415 305 261 270Z', w: {
    해피: ['#f7d24a', 'M290 147L434 178 412 202 385 200 345 210 281 190Z'],
    미드나잇: ['#f5e09a', 'M268 237L313 248 337 230 370 242 380 262 414 285 414 307 261 271Z'],
    락랜드: ['#f0993f', 'M543 180L543 368 507 345 500 270 479 255 479 234 515 213 526 185Z'],
    캐슬: ['#c9c9c9', 'M542 387L542 523 497 500 497 480 507 455 497 440 497 403 512 402Z'] } },
  pnu: { v: '48 234 474 298', f: 'M52 240L516 240 516 528 52 528Z', w: {
    버터밀크: ['#eb9c3c', 'M172 240L453 240 432 262 382 268 357 325 303 341 240 337 212 304 172 301Z'],
    아이스버그: ['#fff', 'M258 378L295 374 357 387 379 431 360 470 245 490 205 460 202 422 240 410Z'],
    비숍: ['#f7e3a4', 'M501 262L516 262 516 514 502 514 502 480 467 463 455 420 468 390 450 357 460 325 501 297Z'] } },
};
let gym = null, gymErr = false, gymPick = 'all';

function gymMap(b, wall, label) {
  const m = GYM_MAP[b];
  if (!m || !Object.hasOwn(m.w, wall)) return '';
  const others = Object.keys(m.w).filter(k => k !== wall).map(k => `<path d="${m.w[k][1]}" fill="currentColor" opacity=".35"/>`).join('');
  return `<svg class="gm" viewBox="${m.v}" ${label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"'}><path d="${m.f}" fill="currentColor" opacity=".2"/>${others}<path d="${m.w[wall][1]}" fill="${m.w[wall][0]}" stroke="currentColor" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}
// 받은 파일은 모양을 확인하고 씀: 모르는 지점·이상한 날짜는 버림
function gymParse(j) {
  const D = /^\d{4}-\d\d-\d\d$/;
  const sets = j.sets.filter(s => Object.hasOwn(GYMS, s[0]) && D.test(s[2]) && D.test(s[3]) && s[2] <= s[3])
    .map(([b, wall, start, end]) => ({ b, wall: String(wall), start, end })).sort((x, y) => (x.start < y.start ? -1 : 1));
  if (!sets.length) throw new Error('일정 없음');
  return { sets, checkedAt: j.checkedAt, posts: j.posts || {}, reels: j.reels || {}, notes: j.notes || [] };
}
async function loadGym() {
  try {
    const r = await fetch('./gym.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    gym = gymParse(await r.json()); gymErr = false;
  } catch (e) { gymErr = true; }
  if (ui.tab === 'gym') render();
}
const gymDay = s => `${md(s)}(${DOW[dow(s)]})`;
const gymSpan = s => (s.start === s.end ? gymDay(s.start) : `${gymDay(s.start)}–${gymDay(s.end)}`);
const gymLink = (u, t) => (/^https:\/\/www\.instagram\.com\//.test(u || '') ? `<a href="${esc(u)}" target="_blank" rel="noopener">${t}</a>` : t);
function gymNow(s) {
  if (new Date().getHours() >= 18) return `${GYMS[s.b].n} ${esc(s.wall)} 셋팅이 끝났어요`;
  return `${GYMS[s.b].n} ${esc(s.wall)} 셋팅 중<br>${s.b === 'pnu' ? '18시에 열어요' : '다른 벽은 이용 가능'}`;
}
function gymChecked() {
  const c = new Date(gym.checkedAt || NaN);
  return isNaN(c) ? '' : `인스타 확인 ${c.getMonth() + 1}/${c.getDate()} ${pad(c.getHours())}:${pad(c.getMinutes())}`;
}
function gymCalendar(list, t) {
  const first = mondayOf(t);
  let h = `<div class="gc-w gc-h">${weekDates(first).map(d => `<span>${DOW[dow(d)]}</span>`).join('')}</div>`;
  for (let w = 0; w < 6; w++) {
    const days = weekDates(addDays(first, w * 7)), a = days[0], z = days[6], lanes = [];
    const bars = list.filter(s => s.start <= z && s.end >= a).map(s => {
      const c = Math.max(0, diffDays(s.start, a)), e = Math.min(6, diffDays(s.end, a));
      let l = lanes.findIndex(x => x < c); if (l < 0) l = lanes.length; lanes[l] = e;
      return `<div class="gc-s g-${s.b}${s.end < t ? ' past' : ''}" style="grid-column:${c + 1}/${e + 2};grid-row:${l + 2}"><small>${GYMS[s.b].k}</small><b>${esc(s.wall)}</b>${gymMap(s.b, s.wall)}</div>`;
    }).join('');
    h += `<div class="gc-w">${days.map((d, i) => `<span class="gc-d${d === t ? ' today' : d < t ? ' past' : ''}" style="grid-column:${i + 1}">${d === t ? '오늘' : md(d)}</span>`).join('')}${bars}</div>`;
  }
  return `<div class="gc">${h}</div>`;
}
function viewGym() {
  const t = todayStr();
  if (!gym) return appbar('<span class="eb-tag">웨이브락</span>', '셋팅 일정') + `<section class="card"><p>${gymErr ? '일정을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.' : '일정을 불러오는 중이에요'}</p>${gymErr ? '<button class="btn wide" data-act="gym-load">다시 불러오기</button>' : ''}</section>`;
  const on = gym.sets.filter(s => s.start <= t && t <= s.end), up = gym.sets.filter(s => s.start > t), hero = on[0] || up[0];
  const mine = s => gymPick === 'all' || s.b === gymPick;
  const wall = s => gymLink((gym.reels[s.b] || {})[s.wall], esc(s.wall));
  const row = (s, note) => `<li><span class="gl-m g-${s.b}">${gymMap(s.b, s.wall)}</span><div><b>${GYMS[s.b].k} ${wall(s)}</b><small>${gymSpan(s)}</small></div><em>${note}</em></li>`;
  const last = Object.keys(GYMS).map(b => gym.sets.filter(s => s.b === b && s.end < t).pop()).filter(s => s && mine(s));
  const next = up.filter(mine);
  return appbar(`<span class="eb-tag">웨이브락</span> ${gymChecked()}`, '셋팅 일정') +
    `<section class="card g-hero"><div>${on.length ? on.map(s => `<h2>${gymNow(s)}</h2>`).join('') : '<h2>오늘은 셋팅하는 지점이 없어요</h2>'}
      <p>${up.length ? `다음은 ${diffDays(up[0].start, t) === 1 ? '내일' : diffDays(up[0].start, t) + '일 뒤'} ${gymDay(up[0].start)} ${GYMS[up[0].b].n} ${esc(up[0].wall)}` : '올라온 다음 일정이 아직 없어요'}</p></div>${hero ? gymMap(hero.b, hero.wall, `${GYMS[hero.b].n}에서 ${hero.wall} 벽의 위치`) : ''}</section>` +
    gym.notes.filter(n => !n.until || n.until >= t).map(n => `<section class="card"><div class="card-h"><h2>확인 필요</h2></div><p class="g-info">${esc(n.text)}</p></section>`).join('') +
    `<div class="seg wide" role="group" aria-label="지점 고르기">${[['all', '전체'], ...Object.keys(GYMS).map(b => [b, GYMS[b].k])].map(([k, n]) => `<button class="${gymPick === k ? 'on' : ''}" data-act="gym-pick" data-v="${k}" aria-pressed="${gymPick === k}">${n}</button>`).join('')}</div>` +
    `<section class="card gc-card">${gymCalendar(gym.sets.filter(mine), t)}</section>` +
    gymAskCard() +
    `<section class="card"><div class="card-h"><h2>다가오는 셋팅</h2></div>${next.length ? `<ul class="gl">${next.map(s => row(s, 'D-' + diffDays(s.start, t))).join('')}</ul>` : '<p class="hint">아직 공지된 일정이 없어요</p>'}
      ${last.length ? `<h3 class="h3">최근에 바뀐 벽</h3><ul class="gl">${last.map(s => row(s, diffDays(t, s.end) + '일 전')).join('')}</ul>` : ''}
      <p class="hint">밑줄 친 벽 이름을 누르면 지난 셋팅 영상이 인스타그램에서 열려요.</p></section>` +
    `<section class="card"><div class="card-h"><h2>지점 안내</h2></div>${Object.keys(GYMS).filter(b => mine({ b })).map(b => `<h3 class="h3">${GYMS[b].n}</h3><p class="g-info">${GYMS[b].h}<br>${GYMS[b].tel}${gym.posts[b] ? ' · ' + gymLink(gym.posts[b], '인스타 공지') : ''}</p>`).join('')}
      <p class="hint">셋팅 시간은 08:00–18:00이에요. 남천점·서면점은 셋팅하는 벽만 막고, 부산대점은 18시에 문을 열어요. 웨이브락 공식 화면이 아니라 지점 공지를 옮겨 적은 것이에요. 벽 그림은 공지 평면도를 보고 간단히 그렸고, 브라운1·2 경계는 대략이에요.</p></section>`;
}
// 인스타그램은 앱·깃허브 서버의 접속을 막음 → 새 공지 확인은 Claude에게 부탁하고, 결과(gym.json)만 여기서 다시 읽음
const GYM_ASK_PAGE = 'https://claude.ai/artifact/1ivs69NKRapmc9SWwvTqAC';
const GYM_ASK = '웨락 셋팅 일정 확인해 줘. 웨이브락 남천점·서면점·부산대점 인스타 공개 공지를 로그인 없이 보고, 새 일정이나 바뀐 날짜가 있으면 볼더링 트래커 앱의 gym.json과 셋팅 일정 페이지에 반영해 줘.';
const gymAskCard = () => `<section class="card"><div class="card-h"><h2>새 공지 확인</h2></div>
  <p class="g-info">인스타 공지는 Claude가 확인해요. 부탁하면 몇 분 뒤 이 탭의 일정이 바뀌어요.</p>
  <div class="btn-row" style="margin-top:12px"><a class="btn primary" href="${GYM_ASK_PAGE}" target="_blank" rel="noopener">Claude에 부탁하기</a><button class="btn" data-act="gym-copy">요청 문장 복사</button></div>
  <p class="hint">열린 페이지에서 "인스타 새로 확인"을 눌러 주세요. 이 앱 주인의 Claude 계정에서만 열리고, PC의 Claude 앱이 켜져 있어야 해요.</p></section>`;
VIEWS.gym = viewGym;

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  if (b.dataset.tab === 'gym' || b.dataset.act === 'gym-load') return void loadGym();
  if (b.dataset.act === 'gym-pick') { gymPick = b.dataset.v; render(); }
  if (b.dataset.act === 'gym-copy') navigator.clipboard.writeText(GYM_ASK).then(() => toast('복사했어요. Claude 대화창에 붙여넣으세요'), () => toast('복사하지 못했어요'));
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ui.tab === 'gym') loadGym(); });
