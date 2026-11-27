/* App-shell cache only. Map tiles and third-party basemap assets are never cached. */
var CACHE = "daya-3d-shell-v1";
var SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./manifest.json",
  "./favicon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-192-maskable.png",
  "./icons/icon-512-maskable.png",
  "./icons/apple-touch-icon-180.png",
  "./icons/favicon-32.png"
];

var TILE_HOSTS = [
  "tiles.openfreemap.org",
  "tile.openstreetmap.org",
  "openstreetmap.org",
  "openmaptiles.org"
];

function isTileRequest(url) {
  try {
    var u = new URL(url);
    return TILE_HOSTS.some(function (h) {
      return u.hostname === h || u.hostname.endsWith("." + h);
    });
  } catch (e) {
    return false;
  }
}

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(SHELL);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) {
        return caches.delete(k);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;
  if (isTileRequest(req.url)) {
    // Network only: do not cache basemap tiles.
    return;
  }
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    return; // CDN scripts (MapLibre etc.) stay on the network
  }
  // App shell: stale-while-revalidate. Data GeoJSON: network first, no precache.
  var isShell = SHELL.some(function (p) {
    var abs = new URL(p, self.location.href).pathname;
    return url.pathname === abs || (p === "./" && (url.pathname === "/" || url.pathname.endsWith("/index.html")));
  });
  if (isShell) {
    event.respondWith(
      caches.open(CACHE).then(function (cache) {
        return cache.match(req).then(function (hit) {
          var refreshing = fetch(req).then(function (res) {
            if (res && res.ok) cache.put(req, res.clone());
            return res;
          }).catch(function () { return hit; });
          return hit || refreshing;
        });
      })
    );
    return;
  }
  event.respondWith(
    fetch(req).catch(function () {
      return caches.match(req);
    })
  );
});
