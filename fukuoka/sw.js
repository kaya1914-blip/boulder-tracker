/* 후쿠오카 여행 — 오프라인 캐시 */
var CACHE = "fukuoka-1cb7d30a0e";
var ASSETS = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png", "./apple-touch-icon.png"];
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
