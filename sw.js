const CACHE = 'chessra-v5';
const SHELL = ['./', './index.html', './style.css?v=24', './app.js?v=24', './chess.js', './manifest.webmanifest', './privacy.html'];
const ENGINE = ['./1-sf19.js', './1-sf19.wasm'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL.concat(ENGINE)); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  if (new URL(req.url).origin !== self.location.origin) return;
  var isEngine = req.url.indexOf('1-sf19') >= 0;
  if (isEngine) {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (resp) {
        var cp = resp.clone();
        caches.open(CACHE).then(function (c) { c.put(req, cp); });
        return resp;
      });
    }));
    return;
  }
  e.respondWith(fetch(req).then(function (resp) {
    var cp = resp.clone();
    caches.open(CACHE).then(function (c) { c.put(req, cp); });
    return resp;
  }).catch(function () {
    return caches.match(req, { ignoreSearch: true });
  }));
});
