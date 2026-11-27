#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build all-width road GeoJSON and height-limit extrusion polygons for the 3D map."""
from __future__ import annotations

import csv
import json
import shutil
from collections import defaultdict
from pathlib import Path

from pyproj import Transformer
from shapely.geometry import LineString, MultiLineString, Point, mapping, shape
from shapely.ops import linemerge, transform as shp_transform

SRC = Path("/workspace/daya-map")
ROOT = Path("/workspace/daya-map-3d")
OUT = ROOT / "data"
OUT.mkdir(parents=True, exist_ok=True)

TWD97_TO_WGS84 = Transformer.from_crs("EPSG:3826", "EPSG:4326", always_xy=True)
WGS84_TO_TWD97 = Transformer.from_crs("EPSG:4326", "EPSG:3826", always_xy=True)

SRC_WIDTH = "臺中市政府「臺中市道路寬度」"
SRC_WIDTH_URL = "https://data.gov.tw/dataset/83822"

WIDTH_RE = __import__("re").compile(
    r"^\s*(?:default\s*)?(\d+(?:\.\d+)?)\s*(?:m|米|公尺)?\s*$", __import__("re").I
)


def parse_width(raw):
    if raw is None:
        return None, None
    s = str(raw).strip()
    if not s:
        return None, s
    m = WIDTH_RE.match(s.replace(",", "."))
    if m:
        return float(m.group(1)), s
    return None, s


def width_class(w: float) -> str:
    if w < 4:
        return "lt4"
    if w < 6:
        return "4to6"
    if w < 8:
        return "6to8"
    return "gte8"


def width_class_label(cls: str) -> str:
    return {
        "lt4": "未滿 4 公尺",
        "4to6": "4 至未滿 6 公尺",
        "6to8": "6 至未滿 8 公尺",
        "gte8": "8 公尺以上",
    }[cls]


def geom_to_geojson(g, nd=6):
    gj = mapping(g)

    def rec(obj):
        if not isinstance(obj, (list, tuple)):
            return obj
        if obj and isinstance(obj[0], (int, float)):
            if len(obj) >= 2:
                return [round(float(obj[0]), nd), round(float(obj[1]), nd)] + list(obj[2:])
            return list(obj)
        return [rec(x) for x in obj]

    gj["coordinates"] = rec(gj["coordinates"])
    return gj


def feature(geom, props):
    if not isinstance(geom, dict):
        geom = geom_to_geojson(geom)
    return {"type": "Feature", "geometry": geom, "properties": props}


def to_twd(g):
    return shp_transform(lambda x, y, z=None: WGS84_TO_TWD97.transform(x, y), g)


def to_wgs(g):
    return shp_transform(lambda x, y, z=None: TWD97_TO_WGS84.transform(x, y), g)


def midpoint_wgs(g):
    projected = to_twd(g)
    if projected.is_empty:
        return None
    if projected.geom_type == "Point":
        mid = projected
    else:
        mid = projected.interpolate(0.5, normalized=True)
    lon, lat = TWD97_TO_WGS84.transform(mid.x, mid.y)
    return [round(lon, 6), round(lat, 6)]


def extrusion_polygon(g, buffer_m: float, cap_style: int = 2):
    projected = to_twd(g)
    if projected.is_empty:
        return None
    buf = projected.buffer(buffer_m, cap_style=cap_style, join_style=2)
    if buf.is_empty:
        return None
    buf = buf.simplify(0.4)
    if buf.geom_type == "MultiPolygon":
        buf = max(buf.geoms, key=lambda p: p.area)
    if buf.geom_type != "Polygon" or buf.area <= 0:
        return None
    return to_wgs(buf)


def save_fc(path: Path, name: str, features):
    fc = {"type": "FeatureCollection", "name": name, "features": features}
    path.write_text(json.dumps(fc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {path} features={len(features)} bytes={path.stat().st_size}")
    return fc


# ---------- copy layers that stay the same ----------
shutil.copy2(SRC / "data" / "boundary.geojson", OUT / "boundary.geojson")
shutil.copy2(SRC / "data" / "villages.geojson", OUT / "villages.geojson")
shutil.copy2(SRC / "data" / "height.geojson", OUT / "height.geojson")
shutil.copy2(SRC / "data" / "width_unknown.geojson", OUT / "width-unknown.geojson")
shutil.copy2(SRC / "daya-hydrants.geojson", OUT / "hydrants.geojson")
shutil.copy2(SRC / "daya-water-sources.geojson", OUT / "water-sources.geojson")

# ---------- all government road widths in Daya ----------
seg_groups = defaultdict(list)
daya_width_rows = 0
skipped = 0
class_row_counts = defaultdict(int)

with open(SRC / "raw" / "tc_roadwidth.csv", encoding="utf-8-sig", newline="") as f:
    for r in csv.DictReader(f):
        if (r.get("地區") or "").strip() != "大雅區":
            continue
        daya_width_rows += 1
        wval, wraw = parse_width(r.get("路寬"))
        if wval is None:
            skipped += 1
            continue
        try:
            x1 = float(r["TM2度分帶97X坐標"])
            y1 = float(r["TM2度分帶97Y坐標"])
            x2 = float(r["EndX坐標"])
            y2 = float(r["EndY坐標"])
        except (ValueError, KeyError, TypeError):
            skipped += 1
            continue
        lon1, lat1 = TWD97_TO_WGS84.transform(x1, y1)
        lon2, lat2 = TWD97_TO_WGS84.transform(x2, y2)
        if (lon1, lat1) == (lon2, lat2):
            skipped += 1
            continue
        ls = LineString([(lon1, lat1), (lon2, lat2)])
        name = (r.get("路名") or "").strip() or "未命名道路"
        lane = (r.get("巷") or "").strip()
        alley = (r.get("弄") or "").strip()
        typ = (r.get("道路型態分類") or "").strip()
        year = (r.get("民國年") or "").strip()
        rid = (r.get("編號") or "").strip()
        length = (r.get("長度") or "").strip()
        road_label = name
        if lane:
            road_label += lane if ("巷" in lane) else f"{lane}巷"
        if alley:
            road_label += alley if ("弄" in alley) else f"{alley}弄"
        cls = width_class(wval)
        class_row_counts[cls] += 1
        key = (name, lane, alley, wval, typ, year)
        seg_groups[key].append(
            {
                "line": ls,
                "id": rid,
                "length": length,
                "road_label": road_label,
                "width": wval,
                "typ": typ,
                "year": year,
                "cls": cls,
            }
        )

road_features = []
class_feat_counts = defaultdict(int)
for segs in seg_groups.values():
    lines = [s["line"] for s in segs]
    merged = linemerge(lines) if len(lines) > 1 else lines[0]
    if merged.is_empty:
        continue
    if merged.geom_type == "GeometryCollection":
        parts = [p for p in merged.geoms if p.geom_type in {"LineString", "MultiLineString"}]
        merged = linemerge(parts) if parts else None
        if merged is None or merged.is_empty:
            continue
    s0 = segs[0]
    ids = [s["id"] for s in segs]
    year_label = f"民國{s0['year']}年" if s0["year"] else ""
    cls = s0["cls"]
    class_feat_counts[cls] += 1
    road_features.append(
        feature(
            merged,
            {
                "name": s0["road_label"],
                "road": s0["road_label"],
                "value_m": s0["width"],
                "value_label": f"{s0['width']} 公尺",
                "width_class": cls,
                "width_class_label": width_class_label(cls),
                "kind": s0["typ"] or "道路",
                "layer": "roads",
                "source": f"{SRC_WIDTH}，編號 {', '.join(ids[:8])}" + ("…" if len(ids) > 8 else ""),
                "source_url": SRC_WIDTH_URL,
                "source_dataset": SRC_WIDTH,
                "segment_count": len(segs),
                "segment_ids": ", ".join(ids),
                "資料年度_民國": s0["year"],
                "資料年度": year_label,
                "note": "資料摘自道路中心線，使用時需以現場狀況為準。",
            },
        )
    )

save_fc(OUT / "roads.geojson", "大雅區道路寬度（全路寬）", road_features)

# ---------- height extrusions from existing height layer ----------
height_fc = json.loads((SRC / "data" / "height.geojson").read_text(encoding="utf-8"))
extrusions = []
anchors = []
lines = []
for i, feat in enumerate(height_fc["features"]):
    props = dict(feat["properties"])
    val = props.get("value_m")
    if val is None:
        continue
    geom = shape(feat["geometry"])
    if geom.is_empty:
        continue
    # Lines get a short-wall / gantry (4 m half-width); points get a 6 m footprint.
    is_point = geom.geom_type == "Point"
    buf_m = 6.0 if is_point else 4.0
    cap = 1 if is_point else 2
    poly = extrusion_polygon(geom, buf_m, cap_style=cap)
    if poly is None:
        continue
    mid = midpoint_wgs(geom)
    extra = {
        "id": f"h{i}",
        "value_m": float(val),
        "height_m": float(val),
        "base_m": 0,
        "label": f"限高 {val} 公尺",
    }
    eprops = {**props, **extra}
    extrusions.append(feature(poly, eprops))
    if mid:
        anchors.append(feature({"type": "Point", "coordinates": mid}, eprops))
    if geom.geom_type != "Point":
        lines.append(feature(geom, eprops))

save_fc(OUT / "height-extrusions.geojson", "限高立體量體", extrusions)
save_fc(OUT / "height-anchors.geojson", "限高標示點", anchors)
save_fc(OUT / "height-lines.geojson", "限高路段", lines)

# bounds from boundary
b = json.loads((SRC / "data" / "boundary.geojson").read_text(encoding="utf-8"))
xs, ys = [], []

def walk(c):
    if c and isinstance(c[0], (int, float)):
        xs.append(c[0])
        ys.append(c[1])
        return
    for x in c:
        walk(x)

walk(b["features"][0]["geometry"]["coordinates"])

old_stats = json.loads((SRC / "data" / "stats.json").read_text(encoding="utf-8"))
stats = {
    "generated_at_taipei": "2026-11-27",
    "center": [round((min(xs) + max(xs)) / 2, 6), round((min(ys) + max(ys)) / 2, 6)],
    "bounds": [min(xs), min(ys), max(xs), max(ys)],
    "jurisdiction_proxy": old_stats.get("jurisdiction_proxy"),
    "villages": old_stats.get("villages"),
    "village_names": old_stats.get("village_names"),
    "height_total": len(height_fc["features"]),
    "height_extrusions": len(extrusions),
    "height_with_value": sum(1 for f in height_fc["features"] if f["properties"].get("value_m") is not None),
    "daya_gov_width_rows": daya_width_rows,
    "roads_merged_features": len(road_features),
    "roads_skipped": skipped,
    "roads_row_counts_by_class": dict(class_row_counts),
    "roads_feature_counts_by_class": dict(class_feat_counts),
    "hydrants": len(json.loads((OUT / "hydrants.geojson").read_text())["features"]),
    "water_sources": len(json.loads((OUT / "water-sources.geojson").read_text())["features"]),
    "width_unknown_candidates": old_stats.get("width_unknown_candidates"),
    "vehicle_height_defaults_m": {
        "救護車": 2.6,
        "水箱車": 3.3,
        "雲梯車": 3.8,
        "note": "可在畫面中修改。2D 版預設曾為 2.8／3.5／3.9 公尺。",
    },
    "sources_used": old_stats.get("sources_used"),
    "sources_checked_no_usable_daya_height": old_stats.get("sources_checked_no_usable_daya_height"),
}
(OUT / "stats.json").write_text(json.dumps(stats, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(stats, ensure_ascii=False, indent=2))
