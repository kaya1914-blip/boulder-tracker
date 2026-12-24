// 화면이 그려지기 전에: 고른 테마 적용 · 글꼴은 화면을 막지 않게 뒤에서 (신호가 약하면 기본 글꼴로 먼저 뜸)
try {
  var t = JSON.parse(localStorage.getItem('bt.v1')).meta.theme;
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
} catch (e) { /* 저장된 기록 없음 */ }
['https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;600;700;800&display=swap',
  'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css'].forEach(function (href) {
  var l = document.createElement('link');
  l.rel = 'stylesheet'; l.crossOrigin = 'anonymous'; l.media = 'print'; l.href = href;
  l.onload = function () { l.media = 'all'; };
  document.head.appendChild(l);
});
