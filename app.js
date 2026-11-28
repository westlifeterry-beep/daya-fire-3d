(function () {
  "use strict";

  var STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
  var CENTER = [120.6475, 24.2285]; // 大雅市區高層建物集中區
  var HEIGHT_CENTER = [120.6364, 24.2038]; // 中科陸橋限高集中區
  var DISTRICT_BOUNDS = [[120.59632, 24.20157], [120.68273, 24.25927]];
  var VEH_KEY = "daya-map-3d-vehicle";
  var MODE_3D = { pitch: 60, bearing: 20, zoom: 16.3 };
  var MODE_2D = { pitch: 0, bearing: 0 };

  var VEHICLES = [
    { id: "ambulance", label: "救護車", height: 2.6, width: 2.1 },
    { id: "tanker", label: "水箱車", height: 3.3, width: 2.5 },
    { id: "ladder", label: "雲梯車", height: 3.8, width: 2.5 }
  ];

  var GROUP_COLORS = {
    "消防栓 A 區": "#d62728",
    "消防栓 B 區": "#ff7f0e",
    "消防栓 C 區": "#bcbd22",
    "消防栓 D 區": "#2ca02c",
    "消防栓 E 區": "#17becf",
    "消防栓 F 區": "#1f77b4",
    "消防栓 G 區": "#9467bd",
    "消防栓 H 區": "#8c564b",
    "消防栓 J 區": "#e377c2"
  };

  var WIDTH_COLOR = [
    "match", ["get", "width_class"],
    "lt4", "#dc2626",
    "4to6", "#f59e0b",
    "6to8", "#facc15",
    "gte8", "#16a34a",
    "#94a3b8"
  ];

  var LAYERS = [
    { id: "roads", label: "路寬分色", checked: true },
    { id: "height", label: "限高立體標示", checked: true },
    { id: "hydrants", label: "消防栓", checked: false },
    { id: "water", label: "其他水源", checked: true },
    { id: "buildings", label: "立體建築（國土測繪中心，含高度）", checked: true },
    { id: "highrise", label: "只顯示高層建物（≥24 公尺）", checked: false },
    { id: "osm", label: "底圖原有建築（OSM，不完整）", checked: false },
    { id: "boundary", label: "區界／里界", checked: true },
    { id: "unknown", label: "寬度未確認（候選窄路）", checked: false }
  ];
  var HI_M = 24;

  var map, popup, is3d = true, geoWatch = null, geoMarker = null, following = false;
  var hydrantIndex = [];
  var styleIsVector = true;
  var stats = null;
  var dataCache = {};

  function $(id) { return document.getElementById(id); }

  function fitApp() {
    var h = window.innerHeight;
    if (window.visualViewport && window.visualViewport.height) h = window.visualViewport.height;
    $("app").style.height = h + "px";
    if (map) map.resize();
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function link(url, text) {
    if (!url) return esc(text || "");
    return "<a href=\"" + esc(url) + "\" target=\"_blank\" rel=\"noopener\">" + esc(text || url) + "</a>";
  }

  function osmFallbackStyle() {
    return {
      version: 8,
      sources: {
        osm: {
          type: "raster",
          tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
          tileSize: 256,
          attribution: "© OpenStreetMap 貢獻者",
          maxzoom: 19
        }
      },
      layers: [{ id: "osm", type: "raster", source: "osm" }],
      glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf"
    };
  }

  function showBanner(id, text, on) {
    var el = $(id);
    if (!el) return;
    if (text) el.innerHTML = text;
    el.classList.toggle("show", !!on);
  }

  function detectInApp() {
    var ua = navigator.userAgent || "";
    var isLine = /Line\//i.test(ua);
    var isFB = /FBAN|FBAV|Instagram/i.test(ua);
    if (!isLine && !isFB) return;
    var name = isLine ? "LINE" : "應用程式內建瀏覽器";
    var href = location.href;
    showBanner("inAppBanner",
      "你目前在" + name + "裡開啟。若地圖或定位不正常，請用系統瀏覽器打開此頁。", true);
  }

  function getVehicle() {
    var h = parseFloat($("vehHeight").value);
    var w = parseFloat($("vehWidth").value);
    var m = parseFloat($("vehMargin").value);
    return {
      height: isFinite(h) && h > 0 ? h : null,
      width: isFinite(w) && w > 0 ? w : null,
      margin: isFinite(m) && m >= 0 ? m : 0.5
    };
  }

  function neededWidth(v) {
    if (!v.width) return null;
    return v.width + (v.margin || 0);
  }

  function heightColor(v) {
    if (!v || !v.height) return "#7c3aed";
    return [
      "case",
      ["<", ["to-number", ["get", "value_m"]], v.height],
      "#dc2626",
      "#16a34a"
    ];
  }

  function openPanel(id) {
    var already = $(id).classList.contains("open");
    ["vehiclePanel", "layerPanel", "infoPanel"].forEach(function (pid) {
      $(pid).classList.toggle("open", pid === id && !already);
    });
    $("btnVehicle").setAttribute("aria-pressed", $("vehiclePanel").classList.contains("open") ? "true" : "false");
    $("btnLayers").setAttribute("aria-pressed", $("layerPanel").classList.contains("open") ? "true" : "false");
    $("btnInfo").setAttribute("aria-pressed", $("infoPanel").classList.contains("open") ? "true" : "false");
  }

  function renderPresets() {
    var box = $("vehPresets");
    box.innerHTML = "";
    VEHICLES.forEach(function (veh) {
      var b = document.createElement("button");
      b.type = "button";
      b.dataset.id = veh.id;
      b.textContent = veh.label + " " + veh.height + " m";
      b.addEventListener("click", function () {
        $("vehHeight").value = String(veh.height);
        $("vehWidth").value = String(veh.width);
        highlightPreset(veh.id);
        applyVehicle();
        saveVehicle(veh.id);
      });
      box.appendChild(b);
    });
  }

  function highlightPreset(id) {
    $("vehPresets").querySelectorAll("button").forEach(function (b) {
      b.setAttribute("aria-pressed", b.dataset.id === id ? "true" : "false");
    });
  }

  function matchPreset(v) {
    var found = VEHICLES.find(function (veh) {
      return Math.abs(veh.height - (v.height || -1)) < 0.001 && Math.abs(veh.width - (v.width || -1)) < 0.001;
    });
    highlightPreset(found ? found.id : "");
  }

  function saveVehicle(presetId) {
    try {
      var v = getVehicle();
      localStorage.setItem(VEH_KEY, JSON.stringify({
        preset: presetId || null,
        height: v.height, width: v.width, margin: v.margin
      }));
    } catch (e) {}
  }

  function loadVehicle() {
    var def = VEHICLES[2]; // 雲梯車，較能看出限高差異
    $("vehHeight").value = String(def.height);
    $("vehWidth").value = String(def.width);
    $("vehMargin").value = "0.5";
    highlightPreset(def.id);
    try {
      var raw = localStorage.getItem(VEH_KEY);
      if (!raw) return;
      var o = JSON.parse(raw);
      if (o.height) $("vehHeight").value = String(o.height);
      if (o.width) $("vehWidth").value = String(o.width);
      if (o.margin != null) $("vehMargin").value = String(o.margin);
      matchPreset(getVehicle());
    } catch (e) {}
  }

  function applyVehicle() {
    if (!map || !map.getLayer("height-extrusion")) return;
    var v = getVehicle();
    var color = heightColor(v);
    map.setPaintProperty("height-extrusion", "fill-extrusion-color", color);
    map.setPaintProperty("height-anchors", "circle-color", color);
    map.setPaintProperty("height-lines", "line-color", color);
    if (map.getLayer("height-labels")) {
      map.setPaintProperty("height-labels", "text-color", color);
    }
    var need = neededWidth(v);
    if (map.getLayer("roads-narrow")) {
      if (need) {
        map.setFilter("roads-narrow", ["<", ["to-number", ["get", "value_m"]], need]);
        map.setLayoutProperty("roads-narrow", "visibility",
          map.getLayoutProperty("roads-line", "visibility") === "none" ? "none" : "visible");
      } else {
        map.setFilter("roads-narrow", ["==", ["get", "width_class"], "__none__"]);
      }
    }
    updateSummary(v);
  }

  function updateSummary(v) {
    var el = $("vehSummary");
    if (!v.height) {
      el.textContent = "尚未輸入車高，限高先以紫色顯示。";
      el.style.color = "#334155";
      return;
    }
    var blocked = 0, total = 0, narrow = 0, roads = 0;
    var feats = (dataCache.anchors && dataCache.anchors.features) || [];
    total = feats.length;
    blocked = feats.filter(function (f) { return Number(f.properties.value_m) < v.height; }).length;
    var need = neededWidth(v);
    if (need) {
      var rfeats = (dataCache.roads && dataCache.roads.features) || [];
      roads = rfeats.length;
      narrow = rfeats.filter(function (f) { return Number(f.properties.value_m) < need; }).length;
    }
    var parts = ["車高 " + v.height + " 公尺：限高無法通行 " + blocked + "／" + total + " 處"];
    if (need) parts.push("路寬小於 " + need.toFixed(1) + " 公尺（含裕度）約 " + narrow + " 條");
    el.textContent = parts.join("。");
    el.style.color = blocked || narrow ? "#7f1d1d" : "#166534";
  }

  function rasterFallback(reason) {
    if (!styleIsVector) return;
    styleIsVector = false;
    showBanner("tileNotice", "底圖載入失敗，已改用 OpenStreetMap 平面圖磚。限高與路寬資料仍會顯示。", true);
    map.setStyle(osmFallbackStyle(), { diff: false });
  }

  function loadJSON(url) {
    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error(url + " " + res.status);
      return res.json();
    });
  }

  function addDataLayers(data) {
    map.addSource("boundary", { type: "geojson", data: data.boundary });
    map.addSource("villages", { type: "geojson", data: data.villages });
    map.addSource("roads", { type: "geojson", data: data.roads });
    map.addSource("unknown", { type: "geojson", data: data.unknown });
    map.addSource("height-extrusions", { type: "geojson", data: data.extrusions });
    map.addSource("height-anchors", { type: "geojson", data: data.anchors });
    map.addSource("height-lines", { type: "geojson", data: data.lines });
    map.addSource("hydrants", { type: "geojson", data: data.hydrants });
    map.addSource("water", { type: "geojson", data: data.water });
    map.addSource("geo", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    dataCache = data;

    var beforeId = map.getLayer("building-3d") ? "building-3d" : undefined;

    function add(layer, before) {
      if (before && map.getLayer(before)) map.addLayer(layer, before);
      else map.addLayer(layer);
    }

    add({
      id: "boundary-fill", type: "fill", source: "boundary",
      paint: { "fill-color": "#9f1239", "fill-opacity": 0.04 }
    }, beforeId);
    add({
      id: "boundary-line", type: "line", source: "boundary",
      paint: { "line-color": "#9f1239", "line-width": 2, "line-opacity": 0.85 }
    }, beforeId);
    add({
      id: "villages-line", type: "line", source: "villages",
      paint: { "line-color": "#9f1239", "line-width": 1, "line-dasharray": [2, 2], "line-opacity": 0.55 }
    }, beforeId);
    add({
      id: "unknown-line", type: "line", source: "unknown",
      layout: { visibility: "none" },
      paint: {
        "line-color": "#64748b",
        "line-width": ["interpolate", ["linear"], ["zoom"], 12, 0.8, 16, 2],
        "line-dasharray": [2, 1.5],
        "line-opacity": 0.7
      }
    }, beforeId);
    add({
      id: "roads-line", type: "line", source: "roads",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": WIDTH_COLOR,
        "line-width": ["interpolate", ["linear"], ["zoom"], 11, 1.2, 14, 2.6, 17, 5],
        "line-opacity": 0.92
      }
    }, beforeId);
    add({
      id: "roads-narrow", type: "line", source: "roads",
      layout: { "line-cap": "round", "line-join": "round" },
      filter: ["==", ["get", "width_class"], "__none__"],
      paint: {
        "line-color": "#7f1d1d",
        "line-width": ["interpolate", ["linear"], ["zoom"], 11, 3, 14, 6, 17, 10],
        "line-opacity": 0.35
      }
    }, beforeId);

    map.addLayer({
      id: "height-lines", type: "line", source: "height-lines",
      paint: { "line-color": "#7c3aed", "line-width": 3, "line-opacity": 0.9 }
    });
    map.addLayer({
      id: "height-extrusion", type: "fill-extrusion", source: "height-extrusions",
      paint: {
        "fill-extrusion-color": "#7c3aed",
        "fill-extrusion-height": ["to-number", ["get", "height_m"]],
        "fill-extrusion-base": 0,
        "fill-extrusion-opacity": 0.78
      }
    });
    map.addLayer({
      id: "height-anchors", type: "circle", source: "height-anchors",
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 4, 16, 7],
        "circle-color": "#7c3aed",
        "circle-stroke-width": 1.5,
        "circle-stroke-color": "#fff"
      }
    });
    map.addLayer({
      id: "height-labels", type: "symbol", source: "height-anchors",
      minzoom: 14,
      layout: {
        "text-field": ["concat", ["to-string", ["get", "value_m"]], " m"],
        "text-size": 12,
        "text-offset": [0, 1.1],
        "text-font": ["Noto Sans Regular"],
        "text-allow-overlap": true
      },
      paint: {
        "text-color": "#7c3aed",
        "text-halo-color": "#fff",
        "text-halo-width": 1.2
      }
    });

    var hydrantColor = ["match", ["get", "分區"]];
    Object.keys(GROUP_COLORS).forEach(function (k) {
      hydrantColor.push(k, GROUP_COLORS[k]);
    });
    hydrantColor.push("#2563eb");

    map.addLayer({
      id: "hydrants-circle", type: "circle", source: "hydrants",
      minzoom: 13,
      layout: { visibility: "none" },
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, 3.2, 16, 5.5],
        "circle-color": hydrantColor,
        "circle-stroke-width": 1,
        "circle-stroke-color": "#fff",
        "circle-opacity": 0.95
      }
    });
    map.addLayer({
      id: "water-circle", type: "circle", source: "water",
      minzoom: 13,
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, 3.5, 16, 6],
        "circle-color": "#0d9488",
        "circle-stroke-width": 1,
        "circle-stroke-color": "#fff"
      }
    });
    map.addLayer({
      id: "geo-accuracy", type: "circle", source: "geo",
      filter: ["==", ["get", "kind"], "accuracy"],
      paint: { "circle-radius": ["get", "radius_px"], "circle-color": "#0ea5e9", "circle-opacity": 0.15 }
    });
    map.addLayer({
      id: "geo-dot", type: "circle", source: "geo",
      filter: ["==", ["get", "kind"], "you"],
      paint: {
        "circle-radius": 7,
        "circle-color": "#0284c7",
        "circle-stroke-width": 2,
        "circle-stroke-color": "#fff"
      }
    });

    indexHydrants(data.hydrants);
    applyVehicle();
    bindClicks();
    addNlscLayers();
  }


  function applyHighriseFilter(on) {
    ["nlsc-3d-west", "nlsc-3d-east"].forEach(function (id) {
      if (!map.getLayer(id)) return;
      map.setFilter(id, on ? [">=", ["to-number", ["get", "h"]], HI_M] : null);
    });
  }

  function addNlscLayers() {
    var colour = ["step", ["to-number", ["get", "h"]], "#cbd5e1", 12, "#60a5fa", HI_M, "#c026d3"];
    ["west", "east"].forEach(function (part) {
      var sid = "nlsc-" + part;
      map.addSource(sid, {
        type: "vector",
        url: "pmtiles://" + new URL("data/nlsc-daya-" + part + ".pmtiles", location.href).href,
        attribution: "建物：內政部國土測繪中心三維建物模型（非官方轉檔，授權待確認）"
      });
      map.addLayer({
        id: "nlsc-3d-" + part,
        type: "fill-extrusion",
        source: sid,
        "source-layer": "building",
        minzoom: 12,
        paint: {
          "fill-extrusion-color": colour,
          "fill-extrusion-height": ["to-number", ["get", "h"]],
          "fill-extrusion-base": 0,
          "fill-extrusion-opacity": 0.86
        }
      }, map.getLayer("height-lines") ? "height-lines" : undefined);
    });
    ["nlsc-3d-west", "nlsc-3d-east"].forEach(function (id) {
      map.on("click", id, function (e) {
        if (!e.features || !e.features[0]) return;
        var p = e.features[0].properties || {};
        var hh = Number(p.h);
        var fl = parseInt(p.fl, 10);
        var hi = hh >= HI_M;
        popup.setLngLat(e.lngLat).setHTML(
          "<h4>建物" + (hi ? "（高層）" : "") + "</h4>" +
          "<div>高度約 <span class='val'>" + (isFinite(hh) ? hh.toFixed(1) : "？") + " 公尺</span>" +
          (isFinite(fl) ? "　約 " + fl + " 層" : "") + "</div>" +
          "<div class='kv'>層數＝高度 ÷ 3.3 公尺的換算值，不是建照登記層數。</div>" +
          "<div class='src'>來源：內政部國土測繪中心 3D 建物模型（LOD1，yhzkiki/taiwan-nlsc-buildings 轉檔）</div>"
        ).addTo(map);
      });
      map.on("mouseenter", id, function () { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", id, function () { map.getCanvas().style.cursor = ""; });
    });
  }

  function fillBuildingNote() {
    loadJSON("data/nlsc-meta.json").then(function (m) {
      var el = $("buildingNote");
      if (!el || !m) return;
      var harvested = m.harvested || m.createdAt || "2026-10";
      var count = m.count != null ? m.count.toLocaleString("zh-Hant") : "—";
      var hi = m.count_ge_24m != null ? m.count_ge_24m.toLocaleString("zh-Hant") : "—";
      el.innerHTML = "立體建築來源：內政部國土測繪中心 3D 建物模型（由 " +
        "<a href='https://huggingface.co/datasets/yhzkiki/taiwan-nlsc-buildings' target='_blank' rel='noopener'>yhzkiki/taiwan-nlsc-buildings</a> 轉檔，資料擷取 " +
        harvested.replace("-", " 年 ") + " 月）。大雅區約 " + count + " 棟，其中 ≥24 公尺 " + hi +
        " 棟。層數為高度÷3.3 的估算，不是建照登記層數。新建高樓可能尚未收入，請以現場為準。";
    }).catch(function () {});
  }

  function indexHydrants(gj) {
    hydrantIndex = (gj.features || []).map(function (f) {
      var p = f.properties || {};
      var c = f.geometry && f.geometry.coordinates;
      return {
        keys: [p["編號"], p.name, p["位置"], p["分區"]].filter(Boolean).join(" ").toUpperCase(),
        id: String(p["編號"] || p.name || "").toUpperCase(),
        coord: c,
        props: p
      };
    });
  }

  function propsTable(p, keys) {
    return keys.map(function (k) {
      if (p[k] == null || p[k] === "") return "";
      return "<div class='kv'>" + esc(k) + "：" + esc(p[k]) + "</div>";
    }).join("");
  }

  function roadPopup(p) {
    var v = getVehicle();
    var need = neededWidth(v);
    var narrow = need && Number(p.value_m) < need;
    return "<h4>" + esc(p.name || p.road || "道路") + "</h4>" +
      "<div>路寬：<span class='val'>" + esc(p.value_label || (p.value_m + " 公尺")) + "</span>　" +
      esc(p.width_class_label || "") + "</div>" +
      (narrow ? "<div class='val blocked'>窄於目前車輛所需 " + need.toFixed(1) + " 公尺（含裕度）</div>" : "") +
      (p.kind ? "<div class='kv'>" + esc(p.kind) + (p["資料年度"] ? "　" + esc(p["資料年度"]) : "") + "</div>" : "") +
      (p.note ? "<div class='kv'>" + esc(p.note) + "</div>" : "") +
      "<div class='src'>來源：" + link(p.source_url, p.source_dataset || p.source) + "</div>";
  }

  function heightPopup(p) {
    var v = getVehicle();
    var blocked = v.height && Number(p.value_m) < v.height;
    var status = !v.height ? "尚未設定車高" :
      (blocked ? "無法通行（限高低於車高 " + v.height + " 公尺）" : "可通行（依目前車高）");
    return "<h4>" + esc(p.name || "限高") + "</h4>" +
      "<div>限高：<span class='val " + (blocked ? "blocked" : "ok") + "'>" +
      esc(p.value_label || (p.value_m + " 公尺")) + "</span></div>" +
      "<div class='val " + (blocked ? "blocked" : "ok") + "'>" + status + "</div>" +
      (p.kind ? "<div class='kv'>" + esc(p.kind) + "</div>" : "") +
      (p["村里"] ? "<div class='kv'>村里：" + esc(p["村里"]) + "</div>" : "") +
      (p["樁號"] ? "<div class='kv'>樁號：" + esc(p["樁號"]) + "　" + esc(p["設置位置"] || "") + "</div>" : "") +
      "<div class='src'>來源：" + link(p.source_url, p.source || p.source_dataset) + "</div>";
  }

  function pointPopup(p, title) {
    var head = p["編號"] || p.name || title || "點位";
    return "<h4>" + esc(head) + "</h4>" +
      propsTable(p, ["分區", "里", "位置", "種類", "出水口型式", "開關型式", "管徑", "水壓", "出水量", "是否停用", "備註"]) +
      (p.source ? "<div class='src'>來源：" + esc(p.source) + "</div>" : "");
  }

  function bindClicks() {
    popup = new maplibregl.Popup({ closeButton: true, maxWidth: "280px", offset: 12 });
    function onFeat(layer, htmlFn) {
      map.on("click", layer, function (e) {
        if (!e.features || !e.features[0]) return;
        var f = e.features[0];
        popup.setLngLat(e.lngLat).setHTML(htmlFn(f.properties || {})).addTo(map);
      });
      map.on("mouseenter", layer, function () { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", layer, function () { map.getCanvas().style.cursor = ""; });
    }
    onFeat("roads-line", roadPopup);
    onFeat("roads-narrow", roadPopup);
    onFeat("height-extrusion", heightPopup);
    onFeat("height-anchors", heightPopup);
    onFeat("height-lines", heightPopup);
    onFeat("hydrants-circle", function (p) { return pointPopup(p, "消防栓"); });
    onFeat("water-circle", function (p) { return pointPopup(p, "水源"); });
    onFeat("unknown-line", function (p) {
      return "<h4>" + esc(p.name || "候選窄路") + "</h4><div class='kv'>" +
        esc(p.value_label || "寬度未確認") + "</div>" +
        (p.note ? "<div class='kv'>" + esc(p.note) + "</div>" : "") +
        "<div class='src'>來源：" + link(p.source_url, p.source) + "</div>";
    });
  }

  function setGroupVisibility(group, visible) {
    if (group === "highrise") {
      applyHighriseFilter(visible);
      return;
    }
    var vis = visible ? "visible" : "none";
    var ids = {
      roads: ["roads-line", "roads-narrow"],
      height: ["height-extrusion", "height-anchors", "height-lines", "height-labels"],
      hydrants: ["hydrants-circle"],
      water: ["water-circle"],
      buildings: ["nlsc-3d-west", "nlsc-3d-east"],
      osm: ["building-3d", "building"],
      boundary: ["boundary-fill", "boundary-line", "villages-line"],
      unknown: ["unknown-line"]
    }[group] || [];
    ids.forEach(function (id) {
      if (map.getLayer(id)) {
        if (group === "osm" && id === "building-3d" && !is3d) {
          map.setLayoutProperty(id, "visibility", "none");
        } else if (group === "osm" && id === "building" && is3d && styleIsVector) {
          map.setLayoutProperty(id, "visibility", "none");
        } else {
          map.setLayoutProperty(id, "visibility", vis);
        }
      }
    });
    if (group === "buildings" && visible) {
      var hi = LAYERS.find(function (l) { return l.id === "highrise"; });
      applyHighriseFilter(!!(hi && hi.checked));
    }
  }

  function renderLayerToggles() {
    var box = $("layerToggles");
    box.innerHTML = "";
    LAYERS.forEach(function (ly) {
      var row = document.createElement("div");
      row.className = "layer-row";
      row.innerHTML = "<input type='checkbox' id='ly-" + ly.id + "'" + (ly.checked ? " checked" : "") + ">" +
        "<label for='ly-" + ly.id + "'>" + esc(ly.label) + "</label>";
      box.appendChild(row);
      row.querySelector("input").addEventListener("change", function (e) {
        ly.checked = e.target.checked;
        setGroupVisibility(ly.id, ly.checked);
      });
    });
  }

  function applyLayerChecks() {
    LAYERS.forEach(function (ly) { setGroupVisibility(ly.id, ly.checked); });
  }

  function set3d(on) {
    is3d = on;
    $("btn3d").textContent = on ? "3D" : "2D";
    $("btn3d").setAttribute("aria-pressed", on ? "true" : "false");
    var cam = on ? { pitch: MODE_3D.pitch, bearing: map.getBearing() || MODE_3D.bearing } : MODE_2D;
    map.easeTo({ pitch: cam.pitch, bearing: cam.bearing, duration: 600 });
    var buildingsOn = LAYERS.find(function (l) { return l.id === "osm"; }).checked;
    if (map.getLayer("building-3d")) {
      map.setLayoutProperty("building-3d", "visibility", on && buildingsOn ? "visible" : "none");
    }
    if (map.getLayer("building")) {
      map.setLayoutProperty("building", "visibility", !on && buildingsOn && styleIsVector ? "visible" : "none");
    }
  }

  function updateGeo(lng, lat, acc) {
    var feats = [{
      type: "Feature",
      geometry: { type: "Point", coordinates: [lng, lat] },
      properties: { kind: "you" }
    }];
    if (map.getSource("geo")) map.getSource("geo").setData({ type: "FeatureCollection", features: feats });
  }

  function startLocate() {
    if (!navigator.geolocation) {
      showBanner("geoNotice", "這個瀏覽器不支援定位。", true);
      return;
    }
    showBanner("geoNotice", "", false);
    $("btnLocate").setAttribute("aria-pressed", "true");
    following = true;
    $("locateChip").classList.add("show");
    geoWatch = navigator.geolocation.watchPosition(function (pos) {
      var lng = pos.coords.longitude, lat = pos.coords.latitude;
      updateGeo(lng, lat, pos.coords.accuracy);
      if (following) map.easeTo({ center: [lng, lat], duration: 600, zoom: Math.max(map.getZoom(), 15) });
    }, function (err) {
      showBanner("geoNotice", "無法取得定位：" + (err && err.message ? esc(err.message) : "權限被拒絕或訊號不佳") + "。請改用系統瀏覽器並允許定位。", true);
      stopLocate();
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 });
  }

  function stopLocate() {
    if (geoWatch != null && navigator.geolocation) {
      navigator.geolocation.clearWatch(geoWatch);
    }
    geoWatch = null;
    following = false;
    $("btnLocate").setAttribute("aria-pressed", "false");
    $("locateChip").classList.remove("show");
  }

  function searchHydrant(q) {
    var miss = $("searchMiss");
    q = (q || "").trim().toUpperCase();
    if (!q) { miss.textContent = ""; return; }
    var hit = hydrantIndex.find(function (it) { return it.id === q; }) ||
      hydrantIndex.find(function (it) { return it.keys.indexOf(q) !== -1; });
    if (!hit || !hit.coord) {
      miss.textContent = "找不到「" + q + "」";
      return;
    }
    miss.textContent = "";
    map.easeTo({ center: hit.coord, zoom: 17, pitch: is3d ? 55 : 0, duration: 800 });
    popup.setLngLat(hit.coord).setHTML(pointPopup(hit.props, "消防栓")).addTo(map);
    if (!LAYERS.find(function (l) { return l.id === "hydrants"; }).checked) {
      var box = $("ly-hydrants");
      if (box) { box.checked = true; box.dispatchEvent(new Event("change")); }
    }
  }

  function initMap(style, vector) {
    styleIsVector = vector;
    if (window.pmtiles && !window.__PMT) {
      window.__PMT = new pmtiles.Protocol();
      maplibregl.addProtocol("pmtiles", window.__PMT.tile);
    }
    map = new maplibregl.Map({
      container: "map",
      style: style,
      center: CENTER,
      zoom: MODE_3D.zoom,
      pitch: MODE_3D.pitch,
      bearing: MODE_3D.bearing,
      maxPitch: 75,
      minZoom: 11,
      maxZoom: 19,
      maxBounds: [
        [DISTRICT_BOUNDS[0][0] - 0.04, DISTRICT_BOUNDS[0][1] - 0.04],
        [DISTRICT_BOUNDS[1][0] + 0.04, DISTRICT_BOUNDS[1][1] + 0.04]
      ],
      attributionControl: false,
      locale: { "AttributionControl.ToggleAttribution": "圖資來源" }
    });
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true, showCompass: true }), "bottom-right");
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 100, unit: "metric" }), "bottom-left");
    map.addControl(new maplibregl.AttributionControl({
      compact: true,
      customAttribution: "路寬：臺中市政府開放資料。限高：交通部公路局、OpenStreetMap。消防栓與水源：大雅分隊。底圖：OpenFreeMap、OpenMapTiles、© OpenStreetMap 貢獻者。"
    }), "bottom-right");
    function collapseAttrib() {
      var el = map.getContainer().querySelector(".maplibregl-ctrl-attrib");
      if (el) el.classList.remove("maplibregl-compact-show");
    }
    map.on("load", collapseAttrib);
    setTimeout(collapseAttrib, 0);

    var styleTimeout = setTimeout(function () {
      if (!map.loaded()) rasterFallback("timeout");
    }, 8000);

    map.on("error", function (e) {
      var msg = (e && e.error && (e.error.message || e.error.status)) || "";
      if (styleIsVector && /style|tiles\.openfreemap|failed to fetch|network/i.test(String(msg))) {
        rasterFallback(msg);
      }
    });

    map.once("load", function () {
      clearTimeout(styleTimeout);
      Promise.all([
        loadJSON("data/boundary.geojson"),
        loadJSON("data/villages.geojson"),
        loadJSON("data/roads.geojson"),
        loadJSON("data/width-unknown.geojson"),
        loadJSON("data/height-extrusions.geojson"),
        loadJSON("data/height-anchors.geojson"),
        loadJSON("data/height-lines.geojson"),
        loadJSON("data/hydrants.geojson"),
        loadJSON("data/water-sources.geojson"),
        loadJSON("data/stats.json")
      ]).then(function (arr) {
        stats = arr[9];
        addDataLayers({
          boundary: arr[0], villages: arr[1], roads: arr[2], unknown: arr[3],
          extrusions: arr[4], anchors: arr[5], lines: arr[6],
          hydrants: arr[7], water: arr[8]
        });
        applyLayerChecks();
        set3d(true);
        fillBuildingNote();
        window.__DAYA_MAP_READY = true;
        window.__DAYA_MAP_STATS = stats;
        window.__MAP = map;
      }).catch(function (err) {
        showBanner("tileNotice", "地圖資料載入失敗：" + esc(err && err.message ? err.message : err), true);
        window.__DAYA_MAP_ERROR = String(err);
      });
    });
  }


  function isStandalone() {
    return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
      window.navigator.standalone === true;
  }

  function isIos() {
    var ua = navigator.userAgent || "";
    return /iPhone|iPad|iPod/i.test(ua) && !/Windows/.test(ua);
  }

  function setupInstallPrompt() {
    var bar = $("installBar");
    var text = $("installText");
    var btn = $("btnInstall");
    var close = $("btnInstallClose");
    if (!bar) return;
    if (isStandalone()) {
      bar.hidden = true;
      return;
    }
    try {
      if (sessionStorage.getItem("daya-3d-install-dismissed") === "1") {
        bar.hidden = true;
        return;
      }
    } catch (e) {}

    var deferred = null;
    function showAndroid() {
      text.textContent = "把地圖加到主畫面，之後可像 App 一樣打開。";
      btn.hidden = false;
      bar.hidden = false;
    }
    function showIos() {
      text.textContent = "iPhone：用 Safari 打開，點底列「分享」，再選「加入主畫面」。";
      btn.hidden = true;
      bar.hidden = false;
    }

    window.addEventListener("beforeinstallprompt", function (e) {
      e.preventDefault();
      deferred = e;
      showAndroid();
    });
    window.addEventListener("appinstalled", function () {
      bar.hidden = true;
      deferred = null;
    });
    btn.addEventListener("click", function () {
      if (!deferred) return;
      deferred.prompt();
      deferred.userChoice.finally(function () {
        deferred = null;
        bar.hidden = true;
      });
    });
    close.addEventListener("click", function () {
      bar.hidden = true;
      try { sessionStorage.setItem("daya-3d-install-dismissed", "1"); } catch (e) {}
    });

    if (isIos()) showIos();
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("sw.js").then(function (reg) {
      window.__DAYA_SW_READY = true;
      window.__DAYA_SW_SCOPE = reg.scope;
    }).catch(function (err) {
      window.__DAYA_SW_ERROR = String(err && err.message ? err.message : err);
    });
  }

  function bindUI() {
    renderPresets();
    renderLayerToggles();
    loadVehicle();
    $("btn3d").addEventListener("click", function () { set3d(!is3d); });
    $("btnVehicle").addEventListener("click", function () { openPanel("vehiclePanel"); });
    $("btnLayers").addEventListener("click", function () { openPanel("layerPanel"); });
    $("btnInfo").addEventListener("click", function () { openPanel("infoPanel"); });
    $("btnCloseLayers").addEventListener("click", function () { openPanel("layerPanel"); });
    $("btnLocate").addEventListener("click", function () {
      if (geoWatch != null) stopLocate(); else startLocate();
    });
    $("btnRecenter").addEventListener("click", function () { following = true; });
    $("btnStopLocate").addEventListener("click", function () { stopLocate(); });
    $("btnFitHeight").addEventListener("click", function () {
      map.easeTo({ center: HEIGHT_CENTER, zoom: 16.2, pitch: is3d ? 60 : 0, bearing: is3d ? 28 : 0, duration: 800 });
    });
    $("btnFitAll").addEventListener("click", function () {
      map.fitBounds(DISTRICT_BOUNDS, { padding: 40, pitch: is3d ? 45 : 0, bearing: is3d ? 10 : 0, duration: 800 });
    });
    ["vehHeight", "vehWidth", "vehMargin"].forEach(function (id) {
      $(id).addEventListener("change", function () { matchPreset(getVehicle()); applyVehicle(); saveVehicle(); });
      $(id).addEventListener("input", function () { applyVehicle(); });
    });
    $("hydrantSearch").addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); searchHydrant(e.target.value); }
    });
    $("hydrantSearch").addEventListener("change", function (e) { searchHydrant(e.target.value); });
  }

  fitApp();
  window.addEventListener("resize", fitApp);
  if (window.visualViewport) window.visualViewport.addEventListener("resize", fitApp);
  detectInApp();
  bindUI();
  setupInstallPrompt();
  registerServiceWorker();

  // Try vector style first; fall back if the style document itself fails to load.
  fetch(STYLE_URL, { mode: "cors" }).then(function (res) {
    if (!res.ok) throw new Error("style " + res.status);
    return res.json();
  }).then(function (style) {
    initMap(style, true);
  }).catch(function () {
    showBanner("tileNotice", "無法載入 OpenFreeMap 樣式，已改用 OpenStreetMap 平面圖磚。", true);
    initMap(osmFallbackStyle(), false);
  });
})();
