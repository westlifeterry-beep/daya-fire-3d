#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Re-download NLSC 3D buildings, clip to Daya, and refresh data/nlsc-daya-*.pmtiles.

Typical use (from any directory):

    /workspace/daya-map-3d/research/update-buildings.sh

Then deploy (does not happen in this script):

    cd /workspace/daya-map-3d
    firebase deploy --only hosting:daya-fire-3d --project taichung-fire-rehab
"""
from __future__ import annotations

import json
import sys
import tempfile
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
CACHE = Path(__file__).resolve().parent / "nlsc"
BOUNDARY = DATA / "boundary.geojson"
META_PATH = DATA / "nlsc-meta.json"
HF_API = "https://huggingface.co/api/datasets/yhzkiki/taiwan-nlsc-buildings/tree/main"
HF_RESOLVE = "https://huggingface.co/datasets/yhzkiki/taiwan-nlsc-buildings/resolve/main"
MANIFEST_URL = HF_RESOLVE + "/manifest.json"

try:
    import gzip
    import mercantile
    import mapbox_vector_tile
    from pmtiles.reader import MmapSource, Reader
    from pmtiles.writer import write
    from pmtiles.tile import Compression, TileType, zxy_to_tileid
    from shapely.geometry import box, shape
    from shapely.prepared import prep
except ImportError as e:
    sys.stderr.write(
        "缺少套件：%s\n請使用 /tmp/daya-3d-venv/bin/python，或安裝 "
        "pmtiles mercantile mapbox-vector-tile shapely\n" % e
    )
    sys.exit(2)


def taipei_today() -> str:
    return datetime.now(ZoneInfo("Asia/Taipei")).strftime("%Y-%m-%d")


def http_json(url: str):
    req = urllib.request.Request(url, headers={"User-Agent": "daya-fire-3d-update/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode("utf-8"))


def download(url: str, dest: Path) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    print("下載", url)
    req = urllib.request.Request(url, headers={"User-Agent": "daya-fire-3d-update/1.0"})
    with urllib.request.urlopen(req, timeout=300) as r, open(tmp, "wb") as f:
        while True:
            chunk = r.read(1024 * 256)
            if not chunk:
                break
            f.write(chunk)
    tmp.replace(dest)
    print("  ->", dest, dest.stat().st_size, "bytes")
    return dest


def latest_slim_prefix() -> str:
    """Return e.g. 'slim/2026-11-15' if that folder exists, else ''."""
    try:
        entries = http_json(HF_API + "/slim")
        dates = sorted(
            e["path"].split("/")[-1]
            for e in entries
            if e.get("type") == "directory"
        )
        if dates:
            prefix = "slim/" + dates[-1]
            print("最新 slim 資料夾：", prefix)
            return prefix
    except Exception as e:
        print("無法列出 slim 資料夾：", e)
    return ""


def source_urls() -> tuple[str, str, str, dict]:
    manifest = {}
    try:
        manifest = http_json(MANIFEST_URL)
        print("manifest createdAt=", manifest.get("createdAt"))
    except Exception as e:
        print("無法讀 manifest：", e)
    prefix = latest_slim_prefix() or "slim/2026-11-15"
    east = HF_RESOLVE + f"/{prefix}/nlsc-taichung-east.pmtiles"
    west = HF_RESOLVE + f"/{prefix}/nlsc-taichung-west.pmtiles"
    return west, east, prefix, manifest


def clip_part(src: Path, dest: Path, tiles, bounds) -> int:
    W, S, E, N = bounds
    n = 0
    with open(src, "rb") as f:
        reader = Reader(MmapSource(f))
        entries = []
        for t in tiles:
            d = reader.get(t.z, t.x, t.y)
            if d:
                entries.append((zxy_to_tileid(t.z, t.x, t.y), d))
        entries.sort(key=lambda e: e[0])
        dest.parent.mkdir(parents=True, exist_ok=True)
        with write(str(dest)) as w:
            for tid, d in entries:
                w.write_tile(tid, d)
                n += 1
            hdr = {
                "tile_type": TileType.MVT,
                "tile_compression": Compression.GZIP,
                "min_zoom": 14,
                "max_zoom": 14,
                "min_lon_e7": int(W * 1e7),
                "min_lat_e7": int(S * 1e7),
                "max_lon_e7": int(E * 1e7),
                "max_lat_e7": int(N * 1e7),
                "center_zoom": 14,
                "center_lon_e7": int((W + E) / 2 * 1e7),
                "center_lat_e7": int((S + N) / 2 * 1e7),
            }
            md = {
                "name": f"NLSC 3D buildings Daya ({dest.stem})",
                "attribution": "內政部國土測繪中心 三維建物模型",
                "vector_layers": [
                    {
                        "id": "building",
                        "fields": {"h": "Number", "fl": "String"},
                        "minzoom": 14,
                        "maxzoom": 14,
                    }
                ],
            }
            w.finalize(hdr, md)
    print("裁切", src.name, "->", dest.name, "tiles=", n, "bytes=", dest.stat().st_size)
    return n


def rec_coords(obj, transform):
    if not obj:
        return obj
    if isinstance(obj[0], (int, float)):
        return transform(obj)
    return [rec_coords(x, transform) for x in obj]


def count_in_daya(west: Path, east: Path, poly) -> dict:
    pp = prep(poly)
    W, S, E, N = poly.bounds
    feats = {}
    for path in (west, east):
        with open(path, "rb") as f:
            reader = Reader(MmapSource(f))
            for t in mercantile.tiles(W, S, E, N, 14):
                raw = reader.get(t.z, t.x, t.y)
                if not raw:
                    continue
                try:
                    raw = gzip.decompress(raw)
                except Exception:
                    pass
                dec = mapbox_vector_tile.decode(raw)
                lyr = dec.get("building")
                if not lyr:
                    continue
                ext = lyr.get("extent", 4096)
                b = mercantile.bounds(t)

                def tr(c, b=b, ext=ext):
                    return [
                        b.west + c[0] / ext * (b.east - b.west),
                        b.south + c[1] / ext * (b.north - b.south),
                    ]

                for ft in lyr["features"]:
                    g = ft["geometry"]
                    gj = {
                        "type": g["type"],
                        "coordinates": rec_coords(g.get("coordinates") or [], tr),
                    }
                    try:
                        sh = shape(gj)
                    except Exception:
                        continue
                    if sh.is_empty:
                        continue
                    if not sh.is_valid:
                        sh = sh.buffer(0)
                    rp = sh.representative_point()
                    if not pp.contains(rp):
                        continue
                    key = (round(rp.x, 6), round(rp.y, 6))
                    feats[key] = ft.get("properties") or {}
    hs, fls = [], []
    for pr in feats.values():
        try:
            h = float(pr.get("h"))
            hs.append(h)
        except (TypeError, ValueError):
            pass
        try:
            fls.append(int(float(pr.get("fl"))))
        except (TypeError, ValueError):
            pass
    return {
        "count": len(feats),
        "count_with_height": len(hs),
        "count_ge_24m": sum(1 for h in hs if h >= 24),
        "count_ge_21m": sum(1 for h in hs if h >= 21),
        "count_fl_ge_7": sum(1 for n in fls if n >= 7),
        "max_height_m": round(max(hs), 2) if hs else None,
    }


def fmt_diff(label, old, new):
    if old is None:
        return f"{label}: {new}（無上一版可比較）"
    delta = new - old
    sign = f"+{delta}" if delta > 0 else str(delta)
    return f"{label}: {old} → {new}（{sign}）"


def main() -> int:
    if not BOUNDARY.exists():
        sys.stderr.write("找不到區界 %s\n" % BOUNDARY)
        return 1
    poly = shape(json.loads(BOUNDARY.read_text(encoding="utf-8"))["features"][0]["geometry"])
    bounds = poly.bounds
    tiles = [
        t
        for t in mercantile.tiles(*bounds, 14)
        if box(*mercantile.bounds(t)).intersects(poly)
    ]
    print("與大雅區相交的 z14 圖磚：", len(tiles))

    prev = {}
    if META_PATH.exists():
        prev = json.loads(META_PATH.read_text(encoding="utf-8"))

    west_url, east_url, slim_path, manifest = source_urls()
    CACHE.mkdir(parents=True, exist_ok=True)
    west_src = download(west_url, CACHE / "nlsc-taichung-west.pmtiles")
    east_src = download(east_url, CACHE / "nlsc-taichung-east.pmtiles")

    west_out = DATA / "nlsc-daya-west.pmtiles"
    east_out = DATA / "nlsc-daya-east.pmtiles"
    # write to temp then replace, so a failed run does not leave half files
    with tempfile.TemporaryDirectory(prefix="nlsc-clip-") as td:
        tw = Path(td) / "nlsc-daya-west.pmtiles"
        te = Path(td) / "nlsc-daya-east.pmtiles"
        clip_part(west_src, tw, tiles, bounds)
        clip_part(east_src, te, tiles, bounds)
        stats = count_in_daya(tw, te, poly)
        DATA.mkdir(parents=True, exist_ok=True)
        tw.replace(west_out)
        te.replace(east_out)

    created = (manifest or {}).get("createdAt")
    harvested = created[:7] if created else None
    meta = {
        "source": "內政部國土測繪中心 3D 建物模型",
        "via": "yhzkiki/taiwan-nlsc-buildings",
        "source_url": "https://huggingface.co/datasets/yhzkiki/taiwan-nlsc-buildings",
        "official_url": "https://i3s.nlsc.gov.tw/i3s/Service",
        "harvested": harvested or prev.get("harvested") or "未知",
        "createdAt": created,
        "slim_path": slim_path,
        "updated_at_taipei": taipei_today(),
        "license_note": "政府資料開放授權條款第1版之適用尚未向國土測繪中心確認；轉檔作者註明僅限非商用並需標示來源。",
        **stats,
    }
    META_PATH.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("寫入", META_PATH)

    print("======== 統計 ========")
    print(fmt_diff("大雅建物數", prev.get("count"), stats["count"]))
    print(fmt_diff("有高度", prev.get("count_with_height"), stats["count_with_height"]))
    print(fmt_diff("≥24 公尺", prev.get("count_ge_24m"), stats["count_ge_24m"]))
    print(fmt_diff("≥21 公尺", prev.get("count_ge_21m"), stats["count_ge_21m"]))
    print(fmt_diff("換算 ≥7 層", prev.get("count_fl_ge_7"), stats["count_fl_ge_7"]))
    print("最高", prev.get("max_height_m"), "→", stats["max_height_m"])
    print("資料擷取（轉檔 createdAt）", meta["harvested"], meta.get("createdAt"))
    print("完成。請檢查地圖後再部署：")
    print("  cd %s && firebase deploy --only hosting:daya-fire-3d --project taichung-fire-rehab" % ROOT)
    return 0


if __name__ == "__main__":
    sys.exit(main())
