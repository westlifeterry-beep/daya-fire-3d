import { chromium } from "/tmp/daya-pwa-test/node_modules/playwright-core/index.mjs";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const root = "/workspace/daya-map-3d";
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".geojson": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".pmtiles": "application/octet-stream",
};
const server = http.createServer((req, res) => {
  let u = decodeURIComponent((req.url || "/").split("?")[0]);
  if (u === "/") u = "/index.html";
  const f = path.normalize(path.join(root, u));
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    res.writeHead(404); res.end(); return;
  }
  const st = fs.statSync(f), type = MIME[path.extname(f)] || "application/octet-stream";
  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d+)-(\d*)/.exec(range);
    const s = +m[1], e = m[2] ? +m[2] : st.size - 1;
    res.writeHead(206, {
      "content-type": type,
      "content-range": `bytes ${s}-${e}/${st.size}`,
      "accept-ranges": "bytes",
      "content-length": e - s + 1,
    });
    fs.createReadStream(f, { start: s, end: e }).pipe(res);
  } else {
    res.writeHead(200, { "content-type": type, "accept-ranges": "bytes", "content-length": st.size });
    fs.createReadStream(f).pipe(res);
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const errors = [];
const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome-stable",
  headless: true,
  args: ["--use-gl=swiftshader", "--ignore-gpu-blocklist", "--enable-webgl", "--no-sandbox"],
});
const page = await browser.newPage({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  locale: "zh-TW",
});
page.on("pageerror", (e) => { errors.push("pageerror: " + e.message); console.log("PAGEERROR", e.message); });
page.on("console", (m) => { if (m.type() === "error") { errors.push(m.text()); console.log("CONSOLE.error", m.text()); } });
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__DAYA_MAP_READY === true || !!window.__DAYA_MAP_ERROR, { timeout: 60000 });
await page.waitForTimeout(7000);
const info = await page.evaluate(() => {
  const m = window.__MAP;
  const b = m.queryRenderedFeatures({ layers: ["nlsc-3d-west", "nlsc-3d-east"] });
  const hs = b.map((f) => Number(f.properties.h));
  const hyd = m.queryRenderedFeatures({ layers: ["hydrants-circle"] });
  const water = m.queryRenderedFeatures({ layers: ["water-circle"] });
  return {
    ready: window.__DAYA_MAP_READY === true,
    layers: ["nlsc-3d-west", "nlsc-3d-east"].every((id) => !!m.getLayer(id)),
    buildings: b.length,
    hi: hs.filter((h) => h >= 24).length,
    maxH: Math.max(0, ...hs),
    hydrantVis: m.getLayoutProperty("hydrants-circle", "visibility"),
    hydrantRendered: hyd.length,
    hydrantChecked: document.getElementById("ly-hydrants")?.checked === true,
    waterVis: m.getLayoutProperty("water-circle", "visibility"),
    waterRendered: water.length,
    osmVis: m.getLayer("building-3d") ? m.getLayoutProperty("building-3d", "visibility") : "missing",
  };
});
console.log("DEFAULT", JSON.stringify(info));
// toggle hydrants on
await page.evaluate(() => {
  const cb = document.getElementById("ly-hydrants");
  cb.checked = true;
  cb.dispatchEvent(new Event("change"));
});
await page.waitForTimeout(1500);
const after = await page.evaluate(() => {
  const m = window.__MAP;
  return {
    hydrantVis: m.getLayoutProperty("hydrants-circle", "visibility"),
    hydrantRendered: m.queryRenderedFeatures({ layers: ["hydrants-circle"] }).length,
  };
});
console.log("HYDRANTS ON", JSON.stringify(after));
await browser.close();
server.close();
const fatal = errors.filter((e) => !/Failed to load resource/i.test(e) && !/favicon/i.test(e));
let fail = false;
if (!info.ready || !info.layers || info.buildings < 10) { console.error("FAIL buildings"); fail = true; }
if (info.hydrantVis !== "none" || info.hydrantChecked || info.hydrantRendered !== 0) { console.error("FAIL hydrants should be off"); fail = true; }
if (after.hydrantVis !== "visible" || after.hydrantRendered < 1) { console.error("FAIL hydrant toggle"); fail = true; }
if (fatal.length) { console.error(fatal.join("\n")); fail = true; }
if (fail) process.exit(1);
console.log("LOCAL OK");
