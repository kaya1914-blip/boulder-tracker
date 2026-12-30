// 오프라인용 서비스 워커
// · 앱 파일: 설치할 때 한 벌을 통째로 받아 두고 거기서 바로 엶 → 지하 암장처럼 신호가 약해도 바로 뜨고, 새 버전과 옛 버전 파일이 섞이지 않음
//   새 버전은 뒤에서 받아 두었다가 "새 버전이 있어요 · 적용"을 누르면 바뀜
// · 녹음 음성: 파일 이름에 내용 지문이 있어 한 번 받으면 계속 씀 (앱 버전이 올라가도 다시 받지 않음)
// · 셋팅 일정(gym.json): 앱 버전과 따로 바뀌므로 인터넷에서 먼저 받고, 안 되면 저장해 둔 것
// · 글꼴: 저장해 둔 것을 먼저 쓰고 뒤에서 새로 받음
const CACHE = 'bt-v67', VOICE = 'bt-voice', FONT = 'bt-font';
const FILES = ['./', './index.html', './style.css', './boot.js', './plan.js', './foods.js', './app.js', './engine.js', './pro.js', './food.js', './guide.js', './timer.js', './voice.js', './gym.js', './gym.json', './voice/index.json', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
// 같은 주소를 쓰는 다른 앱의 저장분은 건드리지 않음 (이 앱 것은 전부 bt-로 시작)
self.addEventListener('activate', e => {
  const keep = [CACHE, VOICE, FONT];
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('bt-') && !keep.includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// 타이머 알림을 누르면 앱으로 돌아감
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => (cs.length ? cs[0].focus() : self.clients.openWindow('./'))));
});
async function voiceFile(req) {
  const c = await caches.open(VOICE), hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.status === 200) {
    // 지금 앱에 없는 옛 녹음은 폰에서 지움 (하나에 2~5MB)
    const name = u => new URL(u).pathname.split('/').pop(), ix = await (await caches.open(CACHE)).match('./voice/index.json');
    const now = ix ? Object.values((await ix.json()).voices || {}).map(v => v.file) : null;
    if (now && now.includes(name(req.url))) for (const k of await c.keys()) if (!now.includes(name(k.url))) await c.delete(k);
    await c.put(req, res.clone());
  }
  return res;
}
async function gymFile(req) {
  const c = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) await c.put('./gym.json', res.clone());
    return res;
  } catch (err) { const hit = await c.match('./gym.json'); if (hit) return hit; throw err; }
}
async function fontFile(e) {
  const c = await caches.open(FONT), hit = await c.match(e.request);
  const net = fetch(e.request).then(res => { if (res.ok || res.type === 'opaque') c.put(e.request, res.clone()); return res; });
  if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
  return net;
}
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (/^(fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)$/.test(url.hostname)) return e.respondWith(fontFile(e));
  if (url.origin !== location.origin) return;
  if (/\/voice\/.+\.mp3$/.test(url.pathname)) return e.respondWith(voiceFile(e.request));
  if (/\/gym\.json$/.test(url.pathname)) return e.respondWith(gymFile(e.request));
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(hit => hit || fetch(e.request).catch(err => {
    if (e.request.mode === 'navigate') return caches.match('./index.html');
    throw err;
  })));
});
