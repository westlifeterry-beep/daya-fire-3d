import { chromium } from "playwright-core";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outShot = path.join(root, "preview.png");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".geojson": "application/geo+json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
  if (urlPath === "/") urlPath = "/index.html";
  const file = path.normalize(path.join(root, urlPath));
  if (!file.startsWith(root)) { res.writeHead(403); res.end("forbidden"); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end("not found"); return; }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
});

const errors = [];
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const url = `http://127.0.0.1:${port}/`;
console.log("serving", url);

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome-stable",
  headless: true,
  args: [
    "--use-gl=swiftshader",
    "--ignore-gpu-blocklist",
    "--enable-webgl",
    "--disable-gpu-sandbox",
    "--no-sandbox",
  ],
});

const page = await browser.newPage({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  locale: "zh-TW",
  userAgent:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
});

page.on("pageerror", (err) => {
  errors.push("pageerror: " + err.message);
  console.log("PAGEERROR", err.message);
});
page.on("console", (msg) => {
  if (msg.type() === "error") {
    const t = msg.text();
    errors.push("console.error: " + t);
    console.log("CONSOLE.error", t);
  }
});

await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
try {
  await page.waitForFunction(() => window.__DAYA_MAP_READY === true || !!window.__DAYA_MAP_ERROR, { timeout: 45000 });
} catch (e) {
  errors.push("timeout waiting for map ready: " + e.message);
}
const ready = await page.evaluate(() => ({
  ready: window.__DAYA_MAP_READY === true,
  error: window.__DAYA_MAP_ERROR || null,
  canvas: !!document.querySelector("#map canvas"),
  webgl: (function () {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  })(),
}));
console.log("ready state", JSON.stringify(ready));

// Give tiles / extrusions a moment to render
await page.waitForTimeout(4000);
await page.screenshot({ path: outShot, fullPage: false });
console.log("wrote", outShot, fs.existsSync(outShot) ? fs.statSync(outShot).size : 0);

await browser.close();
server.close();

const fatal = errors.filter((e) =>
  !/Failed to load resource/i.test(e) &&
  !/favicon/i.test(e)
);
if (!ready.ready) {
  console.error("MAP NOT READY", ready, fatal);
  process.exit(1);
}
if (fatal.length) {
  console.error("JS errors:\n" + fatal.join("\n"));
  process.exit(1);
}
console.log("OK no JS errors");
process.exit(0);
