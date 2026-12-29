"""Lock / unlock the app page. The password is read from the FK_PASS environment variable.

  python3 tools/crypt.py unpack index.html app.html   # decrypt for editing (do not commit app.html)
  python3 tools/crypt.py pack app.html .              # re-encrypt into ./index.html and ./sw.js

Needs: pip install cryptography
"""
import base64, hashlib, os, re, sys
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ITER = 310000
ASSETS = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png',
          './icon-maskable-512.png', './apple-touch-icon.png']

SW = '''/* 후쿠오카 여행 — 오프라인 캐시 */
var CACHE = "__BUILD__";
var ASSETS = __ASSETS__;
self.addEventListener("install", function (e) {
  /* 폰 HTTP 캐시를 건너뛰고 새로 받기. index.html에 이 CACHE 이름이 없으면(옛 판) 설치 실패 → 다음에 재시도 */
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(ASSETS.map(function (u) {
      return fetch(new Request(u, { cache: "reload" })).then(function (res) {
        if (!res.ok) throw new Error(u + " " + res.status);
        if (u !== "./" && u !== "./index.html") return c.put(u, res);
        return res.clone().text().then(function (t) {
          if (t.indexOf(CACHE) < 0) throw new Error("stale " + u);
          return c.put(u, res);
        });
      });
    }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  /* 같은 주소의 다른 앱 캐시는 건드리지 않는다 */
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k.indexOf("fukuoka-") === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener("fetch", function (e) {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(caches.open(CACHE).then(function (c) {
    return c.match(e.request, { ignoreSearch: true }).then(function (r) {
      if (r) return r;
      return fetch(e.request).then(function (res) {
        if (res.ok) c.put(e.request, res.clone());
        return res;
      }).catch(function () { return e.request.mode === "navigate" ? c.match("./index.html") : Response.error(); });
    });
  }));
});
'''


def norm(pw):
    return re.sub(r'[\s-]+', '', pw.lower())


def key_for(pw, salt):
    return hashlib.pbkdf2_hmac('sha256', norm(pw).encode(), salt, ITER, 32)


def old_salt(index_html, pw):
    """Same password as the last build: keep its salt, so phones that remember the key stay unlocked. The IV is always new."""
    try:
        unpack(index_html, pw)
        return base64.b64decode(re.search(r'var SALT = "([^"]+)"', index_html.read_text(encoding='utf-8')).group(1))
    except Exception:
        return None


def pack(app_html, outdir, pw):
    body = re.sub(r'TRIP\.build="[^"]*"', 'TRIP.build="__BUILD__"', app_html)
    build = 'fukuoka-' + hashlib.sha256(body.encode()).hexdigest()[:10]
    body = body.replace('TRIP.build="__BUILD__"', 'TRIP.build="%s"' % build)
    salt, iv = old_salt(Path(outdir) / 'index.html', pw) or os.urandom(16), os.urandom(12)
    ct = AESGCM(key_for(pw, salt)).encrypt(iv, body.encode(), None)
    b64 = lambda b: base64.b64encode(b).decode()
    page = (Path(__file__).parent / 'lock.html').read_text(encoding='utf-8')
    for k, v in (('__BUILD__', build), ('__SALT__', b64(salt)), ('__IV__', b64(iv)), ('__CT__', b64(ct))):
        page = page.replace(k, v)
    out = Path(outdir)
    (out / 'index.html').write_text(page, encoding='utf-8')
    (out / 'sw.js').write_text(SW.replace('__BUILD__', build).replace('__ASSETS__', repr(ASSETS).replace("'", '"')), encoding='utf-8')
    return build


def unpack(index_html, pw):
    s = Path(index_html).read_text(encoding='utf-8')
    salt = base64.b64decode(re.search(r'var SALT = "([^"]+)"', s).group(1))
    iv = base64.b64decode(re.search(r'IV = "([^"]+)"', s).group(1))
    ct = base64.b64decode(re.search(r'<script id="ct" type="text/plain">([^<]+)</script>', s).group(1))
    return AESGCM(key_for(pw, salt)).decrypt(iv, ct, None).decode()


if __name__ == '__main__':
    pw = os.environ.get('FK_PASS')
    if not pw or len(sys.argv) != 4 or sys.argv[1] not in ('pack', 'unpack'):
        sys.exit(__doc__)
    if sys.argv[1] == 'unpack':
        Path(sys.argv[3]).write_text(unpack(sys.argv[2], pw), encoding='utf-8')
    else:
        print(pack(Path(sys.argv[2]).read_text(encoding='utf-8'), sys.argv[3], pw))
