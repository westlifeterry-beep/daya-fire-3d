# 大雅分隊 3D 限高與路寬地圖（試作）

正式網址：https://daya-fire-3d.web.app/

以 [MapLibre GL JS](https://maplibre.org/) 把大雅分隊既有的限高、路寬、水源資料，以及國土測繪中心 3D 建物，套在可傾斜的 3D 地圖上。可加到 iPhone 與安卓主畫面（PWA）。

舊網址 https://westlifeterry-beep.github.io/daya-fire-3d/ 會自動跳到上面的新網址。

- 底圖：OpenFreeMap Liberty（無需 API key）。若載入失敗會改用 OpenStreetMap 圖磚。
- 立體建築：內政部國土測繪中心 3D 建物模型（由 [yhzkiki/taiwan-nlsc-buildings](https://huggingface.co/datasets/yhzkiki/taiwan-nlsc-buildings) 轉檔）。紫色為高度 ≥24 公尺的高層建物。層數為高度÷3.3 的估算。新建高樓可能尚未收入。此轉檔授權適用尚未向國土測繪中心確認，僅供非商用參考；建物圖磚檔不放進公開 Git 倉庫。
- 消防栓圖層預設關閉，由使用者自行打開。其他水源仍預設開啟，兩者是分開的開關。
- 路寬顏色來自臺中市政府「臺中市道路寬度」大雅區全部有寬度的路段。
- 限高立體柱體高度等於限高公尺數，並依可編輯的車高判斷能否通過。預設車高：救護車 2.6 m、水箱車 3.3 m、雲梯車 3.8 m。
- 這是試作版，通行請以現場狀況為準。

## 每半年更新 3D 建物

預計每半年跑一次下列腳本，把最新轉檔裁切成大雅區資料，並印出棟數與上一版的差異。腳本**不會**自動部署。

```bash
/workspace/daya-map-3d/research/update-buildings.sh
```

若環境沒有現成的 Python 套件（`pmtiles`、`mercantile`、`mapbox-vector-tile`、`shapely`），可用 `/tmp/daya-3d-venv/bin/python`，或先建立虛擬環境再執行。也可指定：

```bash
DAYA_PYTHON=/path/to/python /workspace/daya-map-3d/research/update-buildings.sh
```

檢查地圖無誤後再部署（只更新 `daya-fire-3d` 這個 Hosting 站）：

```bash
cd /workspace/daya-map-3d
firebase deploy --only hosting:daya-fire-3d --project taichung-fire-rehab
```

建物圖磚（`data/nlsc-daya-*.pmtiles`）只放在部署目錄，不要提交到公開 GitHub 倉庫。統計摘要在 `data/nlsc-meta.json`，可以提交。
